import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function fixture(t) {
    const profile = mkdtempSync(join(tmpdir(), 'icp-area-'));
    t.after(() => rmSync(profile, { recursive: true, force: true }));
    const read = name => readFileSync(join(profile, name), 'utf8');
    const run = (script, scenario, ...extra) => {
        const preload = new URL('./fixtures/icp-offline.mjs', import.meta.url);
        const result = spawnSync(process.execPath, [
            'scripts/icp-' + script + '-run.mjs', '--profile', profile,
            ...(script === 'area' ? ['--swLog', join(profile, 'sw.log')] : []),
            '--maxMinutes', '1', '--out', join(profile, 'end.csv'), ...extra
        ], {
            cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 10000,
            env: { ...process.env, NODE_OPTIONS: '--import=' + preload, AREA_CASE: scenario }
        });
        assert.ifError(result.error);
        assert.ok([0, 3].includes(result.status), result.stdout + result.stderr);
        assert.equal(read('end.csv'), 'Title\nFixture\n');
        return result;
    };
    return { run, read, profile };
}

for (const scenario of ['stopped', 'aborted', 'no_results', 'stale', 'missing', 'unknownCoverage', 'saturatedWithLoss']) {
    test(scenario + ' leaves a partial CSV', t => {
        const { run } = fixture(t);
        const result = run('area', scenario, '--scrapeSites', '0');
        assert.equal(result.status, 3);
        assert.match(result.stdout, /PARTIAL/);
    });
}

for (const scenario of ['miss', 'timeout', 'completed', 'saturated']) {
    test('campaign resume after ' + scenario, t => {
        const { run, read, profile } = fixture(t);
        // R7 runs two groups in one province. Only the first loses a cell.
        const groups = scenario === 'miss' ? 2 : 1;
        const campaign = (mode, ...extra) => run('campaign', mode, '--only', 'Rimini',
            '--tier', 'T1', '--keywordsPerRun', groups === 2 ? '5' : '9', ...extra);
        const first = campaign(scenario);
        const checkpoint = read('campaign-state.json');
        const state = JSON.parse(checkpoint);
        assert.equal(read('checkpoint-Rimini.csv'), 'Title\nFixture\n');
        const dry = campaign('completed', '--dryRun', '1');
        assert.equal(read('campaign-state.json'), checkpoint);
        if (scenario === 'miss') linkSync(join(profile, 'campaign-state.json'), join(profile, 'old.json'));
        const retry = campaign('completed');
        const starts = r => [...r.stdout.matchAll(/OFFLINE START (.+)/g)].map(m => m[1]);
        console.log(JSON.stringify({ scenario, exit: first.status, done: state.done.length,
            starts: starts(first), dry: dry.stdout.match(/\d+ to run of \d+/)?.[0], retry: starts(retry) }));
        const partial = scenario === 'miss' || scenario === 'timeout';
        if (scenario === 'miss') {
            const cell = JSON.parse(first.stdout.match(/OFFLINE CELL (.+)/)[1]);
            assert.equal(cell.attempts, 1);
            assert.equal(cell.scans, 1);
            assert.match(first.stdout, /OFFLINE END .*"cellsNotSearched":1/);
            assert.equal(cell.st.outcome?.cellsNotSearched, 1);
            assert.deepEqual(cell.st.outcome, cell.stored);
            assert.equal(read('old.json'), checkpoint, 'replace the checkpoint without rewriting its old contents');
        }
        assert.equal(first.status, partial ? 3 : 0);
        assert.equal(starts(first).length, groups);
        assert.equal(state.done.length, groups - Number(partial));
        assert.deepEqual(Object.values(state.provinces).map(p => p.exitCode),
            scenario === 'miss' ? [3, 0] : [partial ? 3 : 0]);
        assert.equal(state.finalExport.partial ?? false, partial);
        assert.ok(dry.stdout.includes(Number(partial) + ' to run of ' + groups));
        assert.deepEqual(starts(dry), []);
        assert.deepEqual(starts(retry), partial ? ['fotovoltaico'] : []);
        assert.equal(retry.status, 0);
        const resumed = JSON.parse(read('campaign-state.json'));
        assert.equal(resumed.done.length, groups);
        assert.equal(resumed.finalExport.partial ?? false, false);
    });
}

test('the panel reports eight empty batches and incomplete coverage without a success title', () => {
    const modal = readFileSync(new URL('../ui/area-search-modal.js', import.meta.url), 'utf8');
    let message;
    const complete = runInNewContext(modal + '\nhandleComplete', {
        window: {}, document: { readyState: 'loading', addEventListener() {}, getElementById: () => ({ style: {} }) },
        alert: text => { message = text; }
    });
    for (const [reason, cellsNotSearched, ok] of [
        ['completed', 0, true], ['saturated', 0, true], ['completed', 1, false],
        ['saturated', 1, false], ['no_results', 0, false], [undefined, 0, false]
    ]) {
        complete({ reason, stats: { cellsNotSearched } });
        assert.equal(message.includes('Area Search Complete!'), ok, message);
        if (reason === 'no_results') assert.match(message, /(?:8|otto) lotti/i);
    }
});

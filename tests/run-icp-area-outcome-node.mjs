import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { linkSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function fixture(t, phase) {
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
            env: { ...process.env, NODE_OPTIONS: '--import=' + preload, AREA_CASE: scenario, ICP_PHASE: JSON.stringify(phase) }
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

for (const scenario of ['miss', 'timeout', 'completed', 'saturated', 'quotaFailures', 'dlqDropped', 'saved']) {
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
        const saveCase = ['quotaFailures', 'dlqDropped', 'saved'].includes(scenario);
        const retry = campaign(saveCase ? 'saved' : 'completed');
        const starts = r => [...r.stdout.matchAll(/OFFLINE START (.+)/g)].map(m => m[1]);
        console.log(JSON.stringify({ scenario, exit: first.status, done: state.done.length,
            starts: starts(first), dry: dry.stdout.match(/\d+ to run of \d+/)?.[0], retry: starts(retry) }));
        const partial = ['miss', 'timeout', 'quotaFailures', 'dlqDropped'].includes(scenario);
        if (saveCase) {
            const { stats } = JSON.parse(first.stdout.match(/OFFLINE END (.+)/)[1]);
            const cell = JSON.parse(first.stdout.match(/OFFLINE CELL (.+)/)[1]);
            assert.equal(cell.attempts, 1);
            assert.equal(cell.scans, 1);
            assert.equal(stats.cellsNotSearched, 0);
            assert.equal(stats.newBusinessesThisRun, partial ? 0 : 1);
            assert.equal(stats.quotaFailures, Number(scenario === 'quotaFailures'));
            assert.equal(stats.dlqDropped, Number(scenario === 'dlqDropped'));
            assert.equal(cell.st.outcome.reason, 'completed');
            assert.equal(cell.st.outcome.cellsNotSearched, 0);
            assert.deepEqual(cell.st.outcome, cell.stored);
            assert.equal(cell.stored.quotaFailures, stats.quotaFailures);
            assert.equal(cell.stored.dlqDropped, stats.dlqDropped);
            if (partial) assert.match(retry.stdout, /OFFLINE END .*"newBusinessesThisRun":1/);
        }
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

const idle = { pending: 0, active: 0, backoff: 0, isPaused: false, circuitOpen: false, pauseReason: null };
const complete = { ...idle, batchId: 'current', status: 'completed', total: 1, processed: 1,
    remaining: 0, failed: 0, producerClosed: true, finished: true, stats: { failed: 8 } };
const cooling = { ...idle, pending: 2, isPaused: true, circuitOpen: true, pauseReason: 'circuit' };
const pending = { pending: 1, queue: 0 };
const drained = { pending: 0, queue: 0 };

function exportTrace(result) {
    return JSON.parse(result.stdout.match(/OFFLINE EXPORT (.+)/g).at(-1).slice('OFFLINE EXPORT '.length));
}

function controls(result) {
    return [...result.stdout.matchAll(/OFFLINE CONTROL (.+)/g)].map(m => JSON.parse(m[1]));
}

function phaseRun(t, phase, exitCode, ...args) {
    const { run } = fixture(t, phase);
    const result = run('area', 'completed', '--skipSourcing', '1', '--scrapeMinutes', '5', '--websiteMinutes', '1', ...args);
    const trace = exportTrace(result);
    assert.equal(result.status, exitCode, JSON.stringify(trace));
    assert.equal(result.stdout.includes('PARTIAL'), exitCode === 3);
    return { ...trace, controls: controls(result) };
}

test('BH12: a rejected email pass preserves the CSV and completed areas on resume', t => {
    const { run, read } = fixture(t, {
        get_queue_status: [idle], get_stats: [pending], start_email_scraping: [{ status: 'circuit_open' }]
    });
    const campaign = (...args) => run('campaign', 'completed', '--only', 'Rimini', '--tier', 'T1',
        '--keywordsPerRun', '9', '--scrapeMinutes', '5', ...args);
    const first = campaign();
    const checkpoint = read('campaign-state.json');
    const state = JSON.parse(checkpoint);
    const dry = campaign('--dryRun', '1');
    assert.match(dry.stdout, /0 to run of 1/);
    assert.doesNotMatch(dry.stdout, /OFFLINE START/);
    assert.equal(read('campaign-state.json'), checkpoint);
    assert.equal(state.done.length, 1);
    assert.equal(exportTrace(first).calls.start_email_scraping, 1);
    assert.equal(first.status, 3);
    assert.match(first.stdout, /PARTIAL.*circuit_open/);
    assert.equal(state.finalExport.exitCode, 3);
    assert.equal(state.finalExport.partial, true);
});

test('R6: auto-recovery at 62 seconds drains the queue without another start', t => {
    const { now, calls } = phaseRun(t, {
        until: 62000, during: { get_queue_status: [cooling], get_stats: [pending] },
        get_queue_status: [idle], get_stats: [drained]
    }, 0);
    assert.ok(now >= 62000 && now <= 67000);
    assert.ok(calls.get_queue_status <= 14);
    assert.equal(calls.start_email_scraping, undefined);
    assert.equal(calls.stop_email_scraping, undefined);
});

test('a user pause during cooldown takes precedence over automatic recovery', t => {
    const { now, calls } = phaseRun(t, { get_queue_status: [{ ...cooling, pauseReason: 'user' }],
        stop_email_scraping: [{}] }, 3);
    assert.ok(now <= 5000);
    assert.equal(calls.stop_email_scraping, undefined);
});

test('an open circuit cannot extend the cap or start another round', t => {
    const { now, calls } = phaseRun(t, { get_queue_status: [cooling], get_stats: [pending],
        start_email_scraping: [{ status: 'circuit_open' }], stop_email_scraping: [{}] }, 3);
    assert.ok(now >= 300000 && now <= 305000);
    assert.equal(calls.start_email_scraping, undefined);
});

for (const [name, end, left, code] of [
    ['completed despite historical failures', complete, drained, 0],
    ['permanent failure already accounted for', { ...complete, failed: 1 }, drained, 0],
    ['no targets', { ...complete, status: 'no_targets', total: 0, processed: 0 }, drained, 0],
    ['wrong batch', { ...complete, batchId: 'old' }, drained, 3],
    ['missing outcome', idle, drained, 3],
    ['no targets with pending rows', { ...complete, status: 'no_targets', total: 0, processed: 0 }, pending, 3],
    ['failed skip', { ...complete, status: 'incomplete', skipErrors: 1 }, drained, 3],
    ['permanent failure still pending', { ...complete, failed: 1 }, pending, 3],
    ['unknown stats', complete, { status: 'error' }, 3],
    ['unavailable queue', { status: 'error' }, drained, 3],
    ['retry outstanding', { ...complete, backoff: 1 }, drained, 3],
    ['producer still open', { ...complete, producerClosed: false, finished: false }, drained, 3],
    ['unprocessed targets', { ...complete, remaining: 1, processed: 0 }, drained, 3]
]) {
    test('email phase: ' + name, t => {
        const { now, calls } = phaseRun(t, {
            get_queue_status: [idle, end], get_stats: [pending, left],
            start_email_scraping: [{ status: end.status === 'no_targets' ? 'no_targets' : 'started', batchId: 'current' }],
            stop_email_scraping: [{}]
        }, code);
        assert.equal(calls.start_email_scraping, 1);
        assert.ok(now <= 305000);
    });
}

test('the current batch survives a circuit pause without a second start', t => {
    const { now, calls } = phaseRun(t, {
        until: 62000, during: {
            get_queue_status: [idle, { ...cooling, batchId: 'current', pending: 1, finished: false }],
            get_stats: [pending]
        },
        start_email_scraping: [{ status: 'started', batchId: 'current' }],
        get_queue_status: [complete], get_stats: [drained]
    }, 0);
    assert.ok(now >= 62000 && now <= 67000);
    assert.equal(calls.start_email_scraping, 1);
});

test('a retry with no pending or active jobs must finish before export', t => {
    const { calls } = phaseRun(t, {
        get_queue_status: [idle, { ...complete, backoff: 1, finished: false, status: 'running' }, complete],
        get_stats: [pending, drained], start_email_scraping: [{ status: 'started', batchId: 'current' }]
    }, 0);
    assert.equal(calls.get_queue_status, 3);
    assert.equal(calls.start_email_scraping, 1);
});

const website = { isRunning: false, isPaused: false, runId: 'caller', outcome: 'completed', remaining: 0 };
const timeout = { status: 'timeout', error: 'Handler timeout after 25s' };
for (const [name, reply, status, code] of [
    ['R10 refused', { status: 'error', error: 'cannot write' }, { isRunning: false }, 3],
    ['concurrent', { status: 'already_running' }, website, 3],
    ['channel timeout', timeout, website, 0],
    ['late response', 'unanswered', website, 0],
    ['empty', { processed: 0, found: 0, errors: 0, blocked: 0 }, { ...website, outcome: 'empty' }, 0],
    ['old confirmation', timeout, { ...website, runId: 'old' }, 3],
    ['unknown', timeout, { isRunning: false }, 3],
    ['paused', timeout, { ...website, isRunning: true, isPaused: true, outcome: null }, 3],
    ...['error', 'partial', 'stopped'].map(outcome => [outcome, timeout, { ...website, outcome }, 3])
]) {
    test('website phase: ' + name, t => {
        const { calls, now, runId } = phaseRun(t, {
            extract_missing_websites: [reply], get_website_extraction_status: [status], pause_website_extraction: [{}]
        }, code, '--extractWebsites', '1', '--scrapeSites', '0');
        assert.equal(calls.extract_missing_websites, 1);
        assert.match(runId || '', /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
        assert.equal(calls.pause_website_extraction, undefined);
        assert.ok(now <= 75000);
    });
}

test('a website refusal stays partial after successful sourcing and an empty email phase', t => {
    const { run } = fixture(t, {
        extract_missing_websites: [{ status: 'error' }], get_website_extraction_status: [{ isRunning: false }],
        get_queue_status: [idle], get_stats: [drained]
    });
    const result = run('area', 'completed', '--extractWebsites', '1');
    assert.equal(result.status, 3);
    assert.match(result.stdout, /PARTIAL/);
});

for (const status of ['paused', 'error', 'timeout', 'already_running', 'started']) {
    test('a start without an accepted email batch stays partial: ' + status, t => {
        const { calls } = phaseRun(t, {
            get_queue_status: [idle, complete], get_stats: [pending, drained],
            start_email_scraping: [{ status }]
        }, 3);
        assert.equal(calls.start_email_scraping, 1);
    });
}

test('the last database read catches work queued just before export', t => {
    phaseRun(t, { get_queue_status: [idle], get_stats: [drained, { ...drained, queue: 1 }] }, 3);
});

test('the website cap pauses only the current run', t => {
    const { now, calls, runId, controls } = phaseRun(t, {
        extract_missing_websites: [timeout],
        get_website_extraction_status: [{ ...website, isRunning: true, outcome: null }],
        pause_website_extraction: [{ status: 'paused' }]
    }, 3, '--extractWebsites', '1', '--scrapeSites', '0');
    assert.ok(now >= 60000 && now <= 75000);
    assert.equal(calls.pause_website_extraction, 1);
    assert.deepEqual(controls, [{ action: 'pause_website_extraction', payload: { runId } }]);
});

test('a late area stop addresses the run that reached its cap', t => {
    const { run } = fixture(t, { stop_area_search: [{ status: 'run_mismatch' }] });
    const result = run('area', 'timeout', '--scrapeSites', '0');
    assert.equal(result.status, 3);
    assert.deepEqual(controls(result), [{ action: 'stop_area_search', payload: { runId: 'current' } }]);
});

test('a late sourcing-only stop addresses the email batch seen at startup', t => {
    const { run } = fixture(t, {
        get_queue_status: [{ ...idle, pending: 1, batchId: 'at-startup' }],
        stop_email_scraping: [{ status: 'batch_mismatch' }]
    });
    const result = run('area', 'completed', '--scrapeSites', '0');
    assert.equal(result.status, 0);
    assert.deepEqual(controls(result), [{ action: 'stop_email_scraping', payload: { batchId: 'at-startup' } }]);
    assert.doesNotMatch(result.stdout, /paused an auto-resumed/);
});

test('a zero website budget cannot start a background run', t => {
    const { calls } = phaseRun(t, {
        extract_missing_websites: [timeout], get_website_extraction_status: [website]
    }, 3, '--extractWebsites', '1', '--websiteMinutes', '0', '--scrapeSites', '0');
    assert.equal(calls.extract_missing_websites, undefined);
});

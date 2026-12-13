/**
 * scripts/icp-region-filter.mjs — provincial segmentation and border exclusion.
 * Run: node tests/icp-region-filter.test.mjs
 *
 * The values below are shapes taken from real exports: the long province form
 * from the JSPB capture ("Città Metropolitana di Bologna"), the bare 2-letter
 * code that some rows carry instead ("RN", "BO"), the "Comune PR" pattern
 * ("Rimini RN"), and the San Marino rows the Rimini radius pulled in — 29 of
 * 432, all answering Country Code 'SM'.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    accessSync, chmodSync, constants, linkSync, mkdirSync, mkdtempSync, readFileSync,
    readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { ER_PROVINCES, partition, parseArgs, resolveProvince } from '../scripts/icp-region-filter.mjs';

const HEADER = ['Title', 'Country Code', 'Province', 'Comune', 'Postcode', 'Address (Formatted)'];
const row = (o = {}) => HEADER.map(c => o[c] ?? '');

// ─── province resolution, and the two formats in one column ───────────────

test('the long JSPB form resolves', () => {
    const r = resolveProvince(row({ 'Province': 'Città Metropolitana di Bologna' }), HEADER);
    assert.equal(r.province.code, 'BO');
    assert.equal(r.via, 'Province');
});

test('the bare 2-letter code resolves too — both appear in the same column', () => {
    const r = resolveProvince(row({ 'Province': 'RN' }), HEADER);
    assert.equal(r.province.code, 'RN');
    assert.equal(r.via, 'Province (code)');
});

test('accents and case do not matter', () => {
    for (const v of ['Provincia di Forlì-Cesena', 'provincia di forli cesena', 'FORLÌ-CESENA', 'Forli Cesena']) {
        assert.equal(resolveProvince(row({ 'Province': v }), HEADER).province?.code, 'FC', v);
    }
});

test("Reggio nell'Emilia resolves to Reggio Emilia", () => {
    assert.equal(resolveProvince(row({ 'Province': "Reggio nell'Emilia" }), HEADER).province.code, 'RE');
    assert.equal(resolveProvince(row({ 'Province': 'Provincia di Reggio Emilia' }), HEADER).province.code, 'RE');
});

test('all nine provinces resolve from their own long form and code', () => {
    for (const p of ER_PROVINCES) {
        assert.equal(resolveProvince(row({ 'Province': p.long }), HEADER).province?.code, p.code, p.long);
        assert.equal(resolveProvince(row({ 'Province': p.code }), HEADER).province?.code, p.code, p.code);
    }
});

test('a province outside the nine is a real answer, not an unresolved one', () => {
    const r = resolveProvince(row({ 'Province': 'Provincia di Pesaro e Urbino' }), HEADER);
    assert.equal(r.province, null);
    assert.equal(r.via, 'Province (foreign)');
});

// ─── the fallback chain ───────────────────────────────────────────────────

test('an empty Province falls back to the trailing code in Comune', () => {
    const r = resolveProvince(row({ 'Comune': 'Rimini RN' }), HEADER);
    assert.equal(r.province.code, 'RN');
    assert.equal(r.via, 'Comune');
});

test('then to the trailing code in the formatted address', () => {
    const r = resolveProvince(row({ 'Address (Formatted)': 'Via della Barca, 24/3, 40133 Bologna BO' }), HEADER);
    assert.equal(r.province.code, 'BO');
    assert.equal(r.via, 'Address');
});

test('then to the CAP band', () => {
    assert.equal(resolveProvince(row({ 'Postcode': '40133' }), HEADER).province.code, 'BO');
    assert.equal(resolveProvince(row({ 'Postcode': '29010' }), HEADER).province.code, 'PC');
    assert.equal(resolveProvince(row({ 'Postcode': '47042' }), HEADER).province.code, 'FC');
    assert.equal(resolveProvince(row({ 'Postcode': '47921' }), HEADER).province.code, 'RN');
});

test('the CAP bands of Forlì-Cesena and Rimini do not overlap', () => {
    const fc = ER_PROVINCES.find(p => p.code === 'FC');
    const rn = ER_PROVINCES.find(p => p.code === 'RN');
    for (const [lo, hi] of fc.caps) {
        for (const [lo2, hi2] of rn.caps) {
            assert.ok(hi < lo2 || hi2 < lo, `FC ${lo}-${hi} overlaps RN ${lo2}-${hi2}`);
        }
    }
});

test('nothing resolvable at all is "unresolved", not "foreign"', () => {
    const r = resolveProvince(row({ 'Title': 'X' }), HEADER);
    assert.equal(r.province, null);
    assert.equal(r.via, 'unresolved');
});

test('a foreign trailing code short-circuits rather than falling through to CAP', () => {
    // San Marino: no Italian province code, and its CAP sits in the Rimini band.
    const r = resolveProvince(row({ 'Comune': 'Serravalle SM', 'Postcode': '47899' }), HEADER);
    assert.equal(r.province, null);
    assert.match(r.via, /foreign/);
});

// ─── partitioning ─────────────────────────────────────────────────────────

test('a foreign Country Code excludes the row on the strongest signal available', () => {
    const rows = [
        row({ 'Country Code': 'SM', 'Comune': 'Serravalle', 'Postcode': '47899' }),
        row({ 'Country Code': 'IT', 'Province': 'Provincia di Rimini' })
    ];
    const res = partition(HEADER, rows);
    assert.equal(res.kept.length, 1);
    assert.equal(res.excluded.length, 1);
    assert.match(res.excluded[0].at(-1), /foreign country: SM/);
    assert.equal(res.reasons['country SM'], 1);
});

test('San Marino is caught even when its CAP would resolve to Rimini', () => {
    // This is the trap: 47899 is inside the RN band. Country Code runs first.
    const rows = [row({ 'Country Code': 'SM', 'Postcode': '47899' })];
    const res = partition(HEADER, rows);
    assert.equal(res.kept.length, 0);
});

test('unresolved rows are excluded with their own reason, not lumped in with foreign', () => {
    const res = partition(HEADER, [row({ 'Title': 'Ditta senza indirizzo' })]);
    assert.equal(res.kept.length, 0);
    assert.equal(res.excluded[0].at(-1), 'province unresolved');
    assert.equal(res.reasons['unresolved'], 1);
    assert.equal(res.reasons['outside region'], undefined);
});

test('--keep-unresolved keeps them in the main output but still reports them', () => {
    const res = partition(HEADER, [row({ 'Title': 'X' })], { keepUnresolved: true });
    assert.equal(res.kept.length, 1);
    assert.equal(res.excluded.length, 0);
    assert.equal(res.reasons['unresolved'], 1);
});

test('the excluded CSV gains exactly one column, the reason', () => {
    const res = partition(HEADER, [row({ 'Country Code': 'SM' })]);
    assert.equal(res.excluded[0].length, HEADER.length + 1);
});

test('byProvince buckets carry the rows and sum to the kept count', () => {
    const rows = [
        row({ 'Country Code': 'IT', 'Province': 'BO' }),
        row({ 'Country Code': 'IT', 'Province': 'Città Metropolitana di Bologna' }),
        row({ 'Country Code': 'IT', 'Province': 'Provincia di Modena' })
    ];
    const res = partition(HEADER, rows);
    assert.equal(res.kept.length, 3);
    // Both Bologna formats land in the SAME bucket — that is the point.
    assert.equal(res.byProvince.get('BO').rows.length, 2);
    assert.equal(res.byProvince.get('MO').rows.length, 1);
    const summed = [...res.byProvince.values()].reduce((n, b) => n + b.rows.length, 0);
    assert.equal(summed, res.kept.length);
});

test('an empty Country Code does not exclude — absence is not foreignness', () => {
    const res = partition(HEADER, [row({ 'Country Code': '', 'Province': 'Provincia di Parma' })]);
    assert.equal(res.kept.length, 1);
});

test('a missing Country Code column does not break the partition', () => {
    const header = ['Title', 'Province'];
    const res = partition(header, [['X', 'Provincia di Ravenna']]);
    assert.equal(res.kept.length, 1);
    assert.equal(res.byProvince.get('RA').rows.length, 1);
});

test('the via tally accounts for every non-foreign-country row', () => {
    const rows = [
        row({ 'Country Code': 'IT', 'Province': 'BO' }),
        row({ 'Country Code': 'IT', 'Comune': 'Rimini RN' }),
        row({ 'Country Code': 'IT', 'Postcode': '43100' }),
        row({ 'Country Code': 'SM' })
    ];
    const res = partition(HEADER, rows);
    const total = Object.values(res.via).reduce((a, b) => a + b, 0);
    assert.equal(total, 3);
});

// ─── argument parsing ─────────────────────────────────────────────────────

test('parseArgs requires --in and --out and derives the excluded path', () => {
    const cfg = parseArgs(['--in', 'a.csv', '--out', 'b.csv']);
    assert.equal(cfg.excluded, 'b.csv.excluded.csv');
    assert.throws(() => parseArgs(['--in', 'a.csv']), /--in and --out are required/);
    assert.throws(() => parseArgs(['--in', 'a', '--out', 'b', '--zzz', '1']), /unknown flag --zzz/);
});

test('parseArgs accepts the kebab-case split-dir and keep-unresolved', () => {
    const cfg = parseArgs(['--in', 'a', '--out', 'b', '--split-dir', 'd', '--keep-unresolved', '1']);
    assert.equal(cfg.splitDir, 'd');
    assert.equal(cfg.keepUnresolved, 1);
});

test('Excel-empty Province and blank Province both fall back to Comune, but MI wins over Comune', () => {
    const rows = ['', '=""', 'MI'].map(Province => row({
        'Country Code': 'IT', Province, Comune: 'Alpha BO', Postcode: '40024'
    }));
    const result = partition(HEADER, rows);
    assert.deepEqual(result.byProvince.get('BO').rows, rows.slice(0, 2));
    assert.deepEqual(result.via, { Comune: 2, 'Province (foreign)': 1 });
});

const BO = 'split/BO-Bologna.csv';
const RN = 'split/RN-Rimini.csv';

function fixture(t, data = 'A,BO\nB,RN\n') {
    const dir = mkdtempSync(join(tmpdir(), 'region-filter-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = name => join(dir, name);
    const put = (name, value) => writeFileSync(file(name), value);
    const read = name => readFileSync(file(name), 'utf8');
    const hash = name => createHash('sha256').update(readFileSync(file(name))).digest('hex');
    const snapshot = () => Object.fromEntries(readdirSync(dir, { recursive: true })
        .map(name => [name, statSync(file(name)).isFile() ? hash(name) : null]));
    const invoke = (options, args) => spawnSync(process.execPath, [
        ...options,
        join(import.meta.dirname, '../scripts/icp-region-filter.mjs'),
        '--in', 'input.csv', '--out', 'region.csv', '--split-dir', 'split', ...args
    ], { cwd: dir, encoding: 'utf8' });
    const run = (...args) => invoke([], args);
    const interrupt = operation => {
        put('fault.mjs', `
            import fs from 'node:fs';
            import { syncBuiltinESMExports } from 'node:module';
            const original = fs.${operation};
            fs.${operation} = (...args) => {
                if (String(args[${operation === 'renameSync' ? 1 : 0}]).endsWith('RN-Rimini.csv')) {
                    throw new Error('simulated RN failure');
                }
                return original(...args);
            };
            syncBuiltinESMExports();
        `);
        const result = invoke(['--import', './fault.mjs'], []);
        assert.equal(result.status, 2, result.stderr);
        assert.match(result.stderr, /simulated RN failure/);
    };
    put('input.csv', 'Title,Province\n' + data);
    return { file, put, read, hash, snapshot, run, interrupt, invoke };
}

test('a concurrent export cannot mix the aggregate, exclusions and province splits', t => {
    const { run, invoke, put, read } = fixture(t, 'First,BO\n');
    assert.equal(run().status, 0);
    put('input.csv', 'Title,Province\nSlow,BO\nSlow,MI\n');
    put('fast.csv', 'Title,Province\nFast,BO\nFast,MI\n');
    put('race.mjs', `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        import { spawnSync } from 'node:child_process';
        const write = fs.writeFileSync;
        fs.writeFileSync = (file, ...args) => {
            if (file === 'region.csv') {
                const fast = spawnSync(process.execPath, [
                    process.argv[1], '--in', 'fast.csv', '--out', './region.csv', '--split-dir', 'split/'
                ], { timeout: 5000 });
                write('fast.status', String(fast.status));
            }
            return write(file, ...args);
        };
        syncBuiltinESMExports();
    `);
    const slow = invoke(['--import', './race.mjs'], []);
    assert.equal(read('region.csv'), read(BO));
    assert.equal(read('fast.status'), '2');
    assert.equal(slow.status, 0, slow.stderr);
    assert.equal(read(BO), 'Title,Province\nSlow,BO\n');
    assert.match(read('region.csv.excluded.csv'), /Slow,MI,/);
    assert.equal(run('--in', 'fast.csv').status, 0);
    assert.equal(read(BO), 'Title,Province\nFast,BO\n');
});

for (const operation of ['writeFileSync', 'renameSync']) {
    test(`retry after RN ${operation} failure updates both splits in the same directory`, t => {
        const { run, interrupt, put, read } = fixture(t);
        assert.equal(run().status, 0);
        put('input.csv', 'Title,Province\nA2,BO\nB2,RN\n');
        interrupt(operation);
        assert.equal(read(RN), 'Title,Province\nB,RN\n');
        const retry = run();
        assert.equal(retry.status, 0, retry.stderr);
        assert.equal(read(BO), 'Title,Province\nA2,BO\n');
        assert.equal(read(RN), 'Title,Province\nB2,RN\n');
    });
}

test('retry refuses a replacement with identical bytes after a partial publish', t => {
    const { run, interrupt, put, read, file, snapshot } = fixture(t);
    assert.equal(run().status, 0);
    put('input.csv', 'Title,Province\nA2,BO\nB2,RN\n');
    interrupt('renameSync');
    assert.equal(read(BO), 'Title,Province\nA2,BO\n');
    put('replacement.csv', read(RN));
    renameSync(file('replacement.csv'), file(RN));
    const before = snapshot();
    assert.equal(run().status, 2);
    assert.deepEqual(snapshot(), before);
});

test('reusing a split directory reports stale RN separately and publishes only current BO', t => {
    const { run, read, put, hash } = fixture(t);
    const first = run('--split-dir', 'split/');
    assert.equal(first.status, 0, first.stderr);
    assert.equal(read(BO), 'Title,Province\nA,BO\n');
    assert.equal(read(RN), 'Title,Province\nB,RN\n');
    const original = hash(RN);

    put('input.csv', 'Title,Province\nA2,BO\nB,MI\n');
    const second = run();
    assert.equal(second.status, 3, second.stderr);
    assert.match(second.stderr, /stale.*RN-Rimini\.csv/i);
    assert.match(second.stdout, /wrote.*BO-Bologna\.csv/);
    assert.doesNotMatch(second.stdout, /RN-Rimini\.csv/);
    assert.equal(read(BO), 'Title,Province\nA2,BO\n');
    assert.equal(read('region.csv'), read(BO));
    assert.match(read('region.csv.excluded.csv'), /B,MI,outside Emilia-Romagna/);
    assert.equal(hash(RN), original);
});

test('R3: an inactive split with the same header and a hard link to input both survive', t => {
    const { file, put, hash, run, read } = fixture(t, 'A,BO\n');
    mkdirSync(file('split'));
    put(RN, 'Title,Province\nIndependent,RN\n');
    const original = hash(RN);
    run();
    assert.equal(read(BO), 'Title,Province\nA,BO\n');
    assert.equal(hash(RN), original);
    const source = hash('input.csv');
    linkSync(file('input.csv'), file('split/FC-Forl_-Cesena.csv'));
    run();
    assert.equal(hash('input.csv'), source);
});

for (const [label, prepare] of [
    ['hard link to input', f => linkSync(f.file('input.csv'), f.file(RN))],
    ['inactive hard link to input', f => linkSync(f.file('input.csv'), f.file('split/FC-Forl_-Cesena.csv'))],
    ['symbolic link to input', f => symlinkSync('../input.csv', f.file(RN))],
    ['hard link to another file', f => {
        f.put('other.csv', 'private');
        linkSync(f.file('other.csv'), f.file('region.csv'));
    }],
    ['independent active split with matching header', f => f.put(RN, 'Title,Province\nIndependent,RN\n')],
    ['directory at the final split', f => mkdirSync(f.file(RN))],
    ['hard link to the split registry', f => linkSync(f.file('input.csv'), f.file('split/.icp-region-filter.json'))],
    ['unrelated split registry', f => f.put('split/.icp-region-filter.json', '{"unrelated":true}')],
    ['input as output', () => ['--out', 'input.csv']],
    ['same missing aggregates', () => ['--excluded', './region.csv']],
    ['excluded as inactive split', () => ['--excluded', 'split/FC-Forl_-Cesena.csv']],
    ['missing split through a directory alias', f => {
        symlinkSync('split', f.file('alias'));
        return ['--excluded', 'alias/RN-Rimini.csv'];
    }]
]) {
    test(`rejects ${label} before changing any output`, t => {
        const f = fixture(t);
        mkdirSync(f.file('split'));
        const args = prepare(f) ?? [];
        const before = f.snapshot();
        const result = f.run(...args);
        assert.deepEqual(f.snapshot(), before);
        assert.equal(result.status, 2, result.stderr);
    });
}

test('a later run leaves edited splits and all other outputs untouched', t => {
    const { run, put, snapshot } = fixture(t);
    assert.equal(run().status, 0);
    put(RN, 'Title,Province\nEdited,RN\n');
    put('input.csv', 'Title,Province\nA2,BO\nB2,RN\n');
    const before = snapshot();
    const result = run();
    assert.deepEqual(snapshot(), before);
    assert.equal(result.status, 2);
});

test('a read-only excluded CSV prevents the aggregate write', t => {
    const { file, put, snapshot, run } = fixture(t);
    const excluded = 'region.csv.excluded.csv';
    put(excluded, 'private');
    chmodSync(file(excluded), 0o444);
    try {
        accessSync(file(excluded), constants.W_OK);
        return t.skip('the current user can write read-only files');
    } catch (error) {
        assert.equal(error.code, 'EACCES');
    }
    const before = snapshot();
    const result = run();
    assert.deepEqual(snapshot(), before);
    assert.equal(result.status, 2);
});

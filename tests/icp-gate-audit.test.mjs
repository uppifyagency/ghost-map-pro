import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const CLI = path.resolve('scripts/icp-gate-audit.mjs');
const GATE_HEADERS = [
    'Place ID',
    'Latitude',
    'Longitude',
    'Comune',
    'Province',
    'Postcode',
    'Category Names'
];

function run(args) {
    return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

function runCsv(csv, args = []) {
    const dir = mkdtempSync(path.join(tmpdir(), 'icp-gate-audit-'));
    const file = path.join(dir, 'input.csv');
    writeFileSync(file, csv, 'utf8');
    return run([file, ...args]);
}

test('quoted commas and embedded newlines count as one logical row', () => {
    const headers = ['Title', ...GATE_HEADERS].join(',');
    const csv = `${headers}\n"Alpha, Inc.\nNorth",id1,1,2,Rimini,RN,47921,Solar\nBeta,id2,3,4,Rimini,RN,47922,Solar\n`;
    const result = runCsv(csv, ['--json']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).rows, 2);
});

test('doubled quotes decode before exact empty-sentinel detection', () => {
    const headers = ['Title', ...GATE_HEADERS].join(',');
    const result = runCsv(`${headers}\n"=""""",id,1,2,Rimini,RN,47921,Solar\n`, ['--json']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).columns.Title, 0);
});

test('an initial UTF-8 BOM is removed from the first header', () => {
    const headers = ['\uFEFFTitle', ...GATE_HEADERS].join(',');
    const result = runCsv(`${headers}\nAlpha,id,1,2,Rimini,RN,47921,Solar\n`, ['--json']);

    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.columns.Title, 100);
    assert.equal(Object.hasOwn(report.columns, '\uFEFFTitle'), false);
});

test('an initial BOM before a quoted first header is removed before parsing', () => {
    const headers = ['\uFEFF"Title"', ...GATE_HEADERS].join(',');
    const result = runCsv(`${headers}\nAlpha,id,1,2,Rimini,RN,47921,Solar\n`, ['--json']);

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).columns, {
        Title: 100,
        ...Object.fromEntries(GATE_HEADERS.map(header => [header, 100]))
    });
});

test('whitespace and exact ="" cells are empty without normalizing other text', () => {
    const headers = ['Title', ...GATE_HEADERS].join(',');
    const rows = [
        '   ,id1,1,2,Rimini,RN,47921,Solar',
        '="",id2,1,2,Rimini,RN,47921,Solar',
        ' ="" ,id3,1,2,Rimini,RN,47921,Solar'
    ];
    const result = runCsv(`${headers}\n${rows.join('\n')}\n`, ['--json']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).columns.Title, 33);
});

test('normal mode sorts every column by descending fill rate and exits 1 on gate failure', () => {
    const headers = ['Title', 'Website', ...GATE_HEADERS].join(',');
    const csv = [
        headers,
        'Alpha,https://alpha.example,id,1,2,Rimini,RN,47921,Solar',
        'Beta,,,,,,,,',
        ''
    ].join('\n');
    const result = runCsv(csv);

    assert.equal(result.status, 1, result.stderr);
    const lines = result.stdout.trim().split('\n');
    assert.deepEqual(lines.slice(0, 12), [
        'Rows: 2',
        'Fill rates:',
        'Title: 100%',
        'Website: 50%',
        ...GATE_HEADERS.map(header => `${header}: 50%`),
        'GATE: FAIL'
    ]);
    assert.deepEqual(lines.slice(12), GATE_HEADERS.map(header => `${header}: 50%`));
});

test('--min-geo override passes when every gate column equals the threshold', () => {
    const headers = GATE_HEADERS.join(',');
    const csv = `${headers}\nid,1,2,Rimini,RN,47921,Solar\n,,,,,,\n`;
    const result = runCsv(csv, ['--min-geo', '50']);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /GATE: PASS/);
});

test('JSON mode emits only the exact report shape for pass and fail', () => {
    const passCsv = `${GATE_HEADERS.join(',')}\nid,1,2,Rimini,RN,47921,Solar\n`;
    const passed = runCsv(passCsv, ['--json']);

    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(passed.stdout.trim().split('\n').length, 1);
    const passReport = JSON.parse(passed.stdout);
    assert.deepEqual(Object.keys(passReport), ['rows', 'columns', 'gate']);
    assert.deepEqual(Object.keys(passReport.gate), ['pass', 'minGeo', 'failing']);
    assert.deepEqual(passReport.gate, { pass: true, minGeo: 90, failing: [] });
    assert.doesNotMatch(passed.stdout, /Rows:|Fill rates:|GATE:/);

    const failed = runCsv('Title\nAlpha\n', ['--json']);
    assert.equal(failed.status, 1, failed.stderr);
    assert.equal(failed.stdout.trim().split('\n').length, 1);
    const failReport = JSON.parse(failed.stdout);
    assert.deepEqual(failReport, {
        rows: 1,
        columns: { Title: 100 },
        gate: {
            pass: false,
            minGeo: 90,
            failing: GATE_HEADERS.map(column => ({ column, pct: 0 }))
        }
    });
    assert.doesNotMatch(failed.stdout, /Rows:|Fill rates:|GATE:/);
});

test('malformed quote states exit 2 without auditing', () => {
    for (const csv of ['Title\n"unterminated\n', 'Title\n"closed"x\n', 'Title\nab"cd\n']) {
        const result = runCsv(csv);
        assert.equal(result.status, 2, `${csv}\n${result.stderr}`);
        assert.equal(result.stdout, '');
        assert.match(result.stderr, /Malformed CSV/);
    }
});

test('an unreadable path exits 2 without auditing', () => {
    const missing = path.join(tmpdir(), `icp-gate-missing-${process.pid}-${Date.now()}.csv`);
    const result = run([missing]);

    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.notEqual(result.stderr, '');
});

test('invalid usage exits 2 with the documented usage line', () => {
    const usage = 'Usage: node scripts/icp-gate-audit.mjs <csv-path> [--min-geo 90] [--json]';
    const cases = [
        [],
        ['input.csv', '--unknown'],
        ['input.csv', '--min-geo'],
        ['input.csv', '--min-geo', 'not-a-number'],
        ['input.csv', '--min-geo', '101'],
        ['input.csv', '--json', '--json'],
        ['input.csv', '--min-geo', '90', '--min-geo', '80']
    ];

    for (const args of cases) {
        const result = run(args);
        assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}`);
        assert.equal(result.stdout, '');
        assert.equal(result.stderr.trim(), usage);
    }
});

test('a header-only CRLF file exits 2 without division by zero', () => {
    const result = runCsv(`${GATE_HEADERS.join(',')}\r\n`, ['--json']);

    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /zero data rows/);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /NaN|Infinity/);
});

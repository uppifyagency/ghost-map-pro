import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
    PROVINCES,
    TIER_KEYWORDS,
    buildConfigurations,
    evaluateConfiguration,
    parseLimits,
    runCli
} from '../scripts/icp-province-matrix.mjs';

const CLI = fileURLToPath(new URL('../scripts/icp-province-matrix.mjs', import.meta.url));
const AREA_SEARCH_SOURCE = new URL('../background/area-search.js', import.meta.url);
const JSON_KEYS = [
    'city',
    'radiusKm',
    'keywords',
    'spacingKm',
    'province',
    'tier',
    'estimatedPoints',
    'estimatedSearches',
    'verdict'
];
const EXPECTED_PROVINCES = [
    { province: 'Piacenza', radiusKm: 45 },
    { province: 'Parma', radiusKm: 50 },
    { province: 'Reggio Emilia', radiusKm: 40 },
    { province: 'Modena', radiusKm: 45 },
    { province: 'Bologna', radiusKm: 45 },
    { province: 'Ferrara', radiusKm: 40 },
    { province: 'Ravenna', radiusKm: 35 },
    { province: 'Forli-Cesena', radiusKm: 35 },
    { province: 'Rimini', radiusKm: 25 }
];
const EXPECTED_T1 = [
    'fotovoltaico',
    'impianti elettrici',
    'serramenti',
    'infissi',
    'ristrutturazioni',
    'impianti termoidraulici',
    'formazione professionale',
    'piscine',
    'arredamento su misura'
];
const EXPECTED_T2 = [
    'studio dentistico',
    'medicina estetica',
    'palestra',
    'agenzia immobiliare',
    'agenzia per il lavoro',
    'consulenza aziendale'
];

function run(args = [], options = {}) {
    return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...options });
}

function limitsSource(overrides = {}) {
    const values = {
        MAX_RADIUS_KM: 100,
        MIN_SPACING_KM: 2,
        MAX_KEYWORDS: 20,
        MAX_GRID_POINTS: 1000,
        MAX_TOTAL_SEARCHES: 5000,
        MAX_PARALLEL_TABS: 12,
        MIN_OPTIMAL_SPACING: 3,
        ...overrides
    };
    return `
        const SECURITY_LIMITS = {
            MAX_RADIUS_KM: ${values.MAX_RADIUS_KM},
            MIN_SPACING_KM: ${values.MIN_SPACING_KM},
            MAX_KEYWORDS: ${values.MAX_KEYWORDS},
            MAX_GRID_POINTS: ${values.MAX_GRID_POINTS},
            MAX_TOTAL_SEARCHES: ${values.MAX_TOTAL_SEARCHES},
            MAX_PARALLEL_TABS: ${values.MAX_PARALLEL_TABS}
        };
        const GRID_OPTIMIZER = { MIN_OPTIMAL_SPACING: ${values.MIN_OPTIMAL_SPACING} };
    `;
}

function memoryStream() {
    let text = '';
    return {
        stream: { write(chunk) { text += chunk; } },
        read() { return text; }
    };
}

test('parses all six SECURITY_LIMITS values and MIN_OPTIMAL_SPACING from the real source', async () => {
    const source = await readFile(AREA_SEARCH_SOURCE, 'utf8');

    assert.deepEqual(parseLimits(source), {
        MAX_RADIUS_KM: 200,
        MIN_SPACING_KM: 5,
        MAX_KEYWORDS: 20,
        MAX_GRID_POINTS: 1000,
        MAX_TOTAL_SEARCHES: 5000,
        MAX_PARALLEL_TABS: 12,
        MIN_OPTIMAL_SPACING: 6.9
    });
});

test('missing objects or properties produce status 2 and name every missing constant', async () => {
    const stdout = memoryStream();
    const stderr = memoryStream();
    const status = await runCli(['--json'], {
        sourceText: '',
        stdout: stdout.stream,
        stderr: stderr.stream
    });

    assert.equal(status, 2);
    assert.equal(stdout.read(), '');
    for (const name of [
        'MAX_RADIUS_KM',
        'MIN_SPACING_KM',
        'MAX_KEYWORDS',
        'MAX_GRID_POINTS',
        'MAX_TOTAL_SEARCHES',
        'MAX_PARALLEL_TABS',
        'MIN_OPTIMAL_SPACING'
    ]) {
        assert.match(stderr.read(), new RegExp(`\\b${name}\\b`));
    }
});

test('an expression in place of a required numeric literal is reported as missing', async () => {
    const stdout = memoryStream();
    const stderr = memoryStream();
    const sourceText = limitsSource().replace('MAX_GRID_POINTS: 1000', 'MAX_GRID_POINTS: 100 * 10');
    const status = await runCli([], { sourceText, stdout: stdout.stream, stderr: stderr.stream });

    assert.equal(status, 2);
    assert.equal(stdout.read(), '');
    assert.match(stderr.read(), /MAX_GRID_POINTS/);
    assert.doesNotMatch(stderr.read(), /MAX_RADIUS_KM/);
});

test('province, radius, tier keyword, and combined order are exact', () => {
    assert.deepEqual(PROVINCES, EXPECTED_PROVINCES);
    assert.deepEqual(TIER_KEYWORDS.T1, EXPECTED_T1);
    assert.deepEqual(TIER_KEYWORDS.T2, EXPECTED_T2);

    const t1 = buildConfigurations('T1', 5);
    const t2 = buildConfigurations('T2', 5);
    const all = buildConfigurations('all', 5);
    assert.equal(t1.length, 9);
    assert.equal(t2.length, 9);
    assert.equal(all.length, 9);
    assert.deepEqual(t1.map(({ province, radiusKm }) => ({ province, radiusKm })), EXPECTED_PROVINCES);
    assert.deepEqual(t1[0].keywords, EXPECTED_T1);
    assert.deepEqual(t2[0].keywords, EXPECTED_T2);
    assert.deepEqual(all[0].keywords, [...EXPECTED_T1, ...EXPECTED_T2]);
    assert.deepEqual(all.map(({ city, province, tier }) => ({ city, province, tier })),
        EXPECTED_PROVINCES.map(({ province }) => ({ city: province, province, tier: 'all' })));
});

test('effective spacing raises a below-optimal request and formulas use exact 3.14 arithmetic', () => {
    const configuration = {
        city: 'Synthetic',
        radiusKm: 10,
        keywords: ['one', 'one', 'two'],
        spacingKm: 2,
        province: 'Synthetic',
        tier: 'T1'
    };
    const limits = parseLimits(limitsSource({ MIN_OPTIMAL_SPACING: 4 }));
    const result = evaluateConfiguration(configuration, limits);

    assert.equal(result.spacingKm, 4);
    assert.equal(result.estimatedPoints, (10 / 4) ** 2 * 3.14);
    assert.equal(result.estimatedSearches, (10 / 4) ** 2 * 3.14 * 3);
    assert.deepEqual(result.keywords, ['one', 'one', 'two']);
});

test('strict per-configuration limits keep equality OK and report every exceeded reason', () => {
    const configuration = {
        city: 'Boundary',
        radiusKm: 1,
        keywords: ['one', 'two'],
        spacingKm: 1,
        province: 'Boundary',
        tier: 'T1'
    };
    const equalityLimits = parseLimits(limitsSource({
        MAX_RADIUS_KM: 1,
        MIN_SPACING_KM: 1,
        MAX_KEYWORDS: 2,
        MAX_GRID_POINTS: 3.14,
        MAX_TOTAL_SEARCHES: 6.28,
        MIN_OPTIMAL_SPACING: 1
    }));
    assert.equal(evaluateConfiguration(configuration, equalityLimits).verdict, 'OK');

    const rejected = evaluateConfiguration(configuration, {
        ...equalityLimits,
        MAX_RADIUS_KM: 0,
        MAX_KEYWORDS: 1,
        MAX_GRID_POINTS: 1,
        MAX_TOTAL_SEARCHES: 1
    });
    assert.match(rejected.verdict, /^REJECTED:/);
    for (const name of ['MAX_GRID_POINTS', 'MAX_TOTAL_SEARCHES', 'MAX_KEYWORDS', 'MAX_RADIUS_KM']) {
        assert.match(rejected.verdict, new RegExp(name));
    }
});

test('synthetic above-grid configuration is REJECTED and the testable CLI path returns status 1', async () => {
    const stdout = memoryStream();
    const stderr = memoryStream();
    const configuration = {
        city: 'Synthetic',
        radiusKm: 10,
        keywords: ['keyword'],
        spacingKm: 1,
        province: 'Synthetic',
        tier: 'T1'
    };
    const status = await runCli(['--json'], {
        sourceText: limitsSource({ MAX_GRID_POINTS: 100, MIN_OPTIMAL_SPACING: 1 }),
        configurations: [configuration],
        stdout: stdout.stream,
        stderr: stderr.stream
    });

    assert.equal(status, 1);
    assert.equal(stderr.read(), '');
    const output = JSON.parse(stdout.read());
    assert.equal(output.length, 1);
    assert.match(output[0].verdict, /^REJECTED:.*MAX_GRID_POINTS/);
});

test('--tier all validates provinces independently even when campaign totals exceed the per-run limit', async () => {
    const limits = parseLimits(await readFile(AREA_SEARCH_SOURCE, 'utf8'));
    const results = buildConfigurations('all', limits.MIN_SPACING_KM)
        .map(configuration => evaluateConfiguration(configuration, limits));

    assert.equal(results.length, 9);
    assert.ok(results.every(result => result.estimatedSearches < limits.MAX_TOTAL_SEARCHES));
    assert.ok(results.reduce((sum, result) => sum + result.estimatedSearches, 0) > limits.MAX_TOTAL_SEARCHES);
    assert.ok(results.every(result => result.verdict === 'OK'));
});

test('real JSON mode emits only a valid array with the exact required keys', () => {
    const result = run(['--tier', 'all', '--json']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout.trim().split('\n').length, 1);
    const output = JSON.parse(result.stdout);
    assert.equal(output.length, 9);
    for (const configuration of output) assert.deepEqual(Object.keys(configuration), JSON_KEYS);
    assert.deepEqual(output[0].keywords, [...EXPECTED_T1, ...EXPECTED_T2]);
    assert.equal(output[0].province, 'Piacenza');
    assert.equal(output[8].province, 'Rimini');
    assert.doesNotMatch(result.stdout, /Total estimated|parallel time|Rimini run/);
});

test('default, T1, and T2 modes each emit nine configurations with the selected tier', () => {
    for (const { args, tier, keywordCount } of [
        { args: ['--json'], tier: 'all', keywordCount: 15 },
        { args: ['--tier', 'T1', '--json'], tier: 'T1', keywordCount: 9 },
        { args: ['--json', '--tier', 'T2'], tier: 'T2', keywordCount: 6 }
    ]) {
        const result = run(args);
        assert.equal(result.status, 0, result.stderr);
        const output = JSON.parse(result.stdout);
        assert.equal(output.length, 9);
        assert.ok(output.every(item => item.tier === tier && item.keywords.length === keywordCount));
    }
});

test('normal output contains all table fields, totals, and the measured per-batch timing', () => {
    const result = run(['--tier', 'all']);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^Province\tRadius \(km\)\tEffective spacing \(km\)\tEstimated points\tEstimated searches\tVerdict$/m);
    for (const { province } of EXPECTED_PROVINCES) assert.match(result.stdout, new RegExp(`^${province}\\t`, 'm'));
    assert.match(result.stdout, /^Total estimated points: /m);
    assert.match(result.stdout, /^Total estimated searches: /m);
    assert.match(result.stdout, /^6-tab parallel time estimate: .*one batch is 6 searches.*$/m);
    // Pinned so the estimate cannot quietly drift back to a figure nobody measured:
    // the previous constant (32 s) understated the campaign by 6.4x.
    assert.match(result.stdout, /^205 seconds per batch is the timing measured on the Parma run of 2026-08-27\.$/m);
    assert.match(result.stdout, /x 205 seconds = \d+ seconds \(\d+\.\d hours; one batch is 6 searches\)\./m);
    assert.doesNotMatch(result.stdout, /REJECTED/);
});

test('invalid usage exits 2, writes only stderr, and accepts no duplicate options', () => {
    for (const args of [
        ['--tier'],
        ['--tier', 'T3'],
        ['--unknown'],
        ['all'],
        ['--json', '--json'],
        ['--tier', 'T1', '--tier', 'T2']
    ]) {
        const result = run(args);
        assert.equal(result.status, 2, `${args.join(' ')}\n${result.stderr}`);
        assert.equal(result.stdout, '');
        assert.equal(result.stderr.trim(), 'Usage: node scripts/icp-province-matrix.mjs [--tier T1|T2|all] [--json]');
    }
});

test('source lookup remains script-relative when the caller uses another working directory', () => {
    const result = run(['--tier', 'T2', '--json'], { cwd: tmpdir() });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).length, 9);
});

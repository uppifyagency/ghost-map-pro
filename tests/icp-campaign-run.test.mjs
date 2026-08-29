/**
 * scripts/icp-campaign-run.mjs — the work-unit decomposition.
 * Run: node --test tests/icp-campaign-run.test.mjs
 *
 * ─── WHY THIS SUITE EXISTS ────────────────────────────────────────────────
 * The campaign used to run one driver per province. Measured on Piacenza
 * (2026-08-27) a single long run degrades 7x — batches from ~200 s to 1446 s —
 * because the service worker falls into a `business_found` backlog it never
 * recovers from (32,886 messages for 3,941 distinct businesses, 8,400 message
 * channel timeouts, none in the first fifth of the run). A fresh browser is
 * fast again, so the unit of work has to be small.
 *
 * The unit had to be the KEYWORD and not TIME: the grid has no resume, so a
 * time-sliced second run re-searches the same points from the start. What these
 * tests guard is therefore not arithmetic but two properties that decide whether
 * 80 hours of sourcing is wasted: every (province, keyword) pair is covered
 * EXACTLY once, and a resumed campaign skips precisely the units already done.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { chunk, parseArgs, workUnits } from '../scripts/icp-campaign-run.mjs';

const PROVINCES = [
    { province: 'Piacenza', radiusKm: 45 },
    { province: 'Parma', radiusKm: 50 },
    { province: 'Rimini', radiusKm: 25 }
];
const KEYWORDS = ['fotovoltaico', 'serramenti', 'piscine', 'palestra', 'infissi'];

test('chunk splits without losing or duplicating anything', () => {
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([1, 2, 3], 1), [[1], [2], [3]]);
    assert.deepEqual(chunk([1, 2, 3], 10), [[1, 2, 3]]);
    assert.deepEqual(chunk([], 3), []);
});

test('one keyword per run gives province x keyword units', () => {
    const units = workUnits(PROVINCES, KEYWORDS, 1);
    assert.equal(units.length, PROVINCES.length * KEYWORDS.length);
    assert.equal(units[0].key, 'Piacenza::fotovoltaico');
    assert.deepEqual(units[0].keywords, ['fotovoltaico']);
    assert.equal(units[0].province.radiusKm, 45);
});

test('every province x keyword pair is covered exactly once, at any group size', () => {
    for (const size of [1, 2, 3, 5, 7]) {
        const seen = new Map();
        for (const u of workUnits(PROVINCES, KEYWORDS, size)) {
            for (const k of u.keywords) {
                const pair = `${u.province.province}|${k}`;
                seen.set(pair, (seen.get(pair) || 0) + 1);
            }
        }
        assert.equal(seen.size, PROVINCES.length * KEYWORDS.length, `size ${size}: pairs covered`);
        for (const [pair, n] of seen) assert.equal(n, 1, `size ${size}: ${pair} covered ${n} times`);
    }
});

test('keys are unique — the state file uses them as identity', () => {
    for (const size of [1, 2, 5]) {
        const keys = workUnits(PROVINCES, KEYWORDS, size).map(u => u.key);
        assert.equal(new Set(keys).size, keys.length, `size ${size}`);
    }
});

test('a resumed campaign skips exactly the done units and nothing else', () => {
    const units = workUnits(PROVINCES, KEYWORDS, 1);
    const done = ['Piacenza::fotovoltaico', 'Piacenza::serramenti', 'Rimini::piscine'];
    const remaining = units.filter(u => !done.includes(u.key));
    assert.equal(remaining.length, units.length - done.length);
    for (const d of done) assert.ok(!remaining.some(u => u.key === d), d);
    // And the province is not skipped wholesale just because one unit finished.
    assert.ok(remaining.some(u => u.province.province === 'Piacenza'));
});

test('units are grouped by province so the browser stays on one city at a time', () => {
    const units = workUnits(PROVINCES, KEYWORDS, 1);
    const order = units.map(u => u.province.province);
    const firstIndex = new Map();
    order.forEach((p, i) => { if (!firstIndex.has(p)) firstIndex.set(p, i); });
    for (const [p, start] of firstIndex) {
        const idx = order.map((q, i) => q === p ? i : -1).filter(i => i >= 0);
        assert.deepEqual(idx, idx.map((_, k) => start + k), `${p} runs are contiguous`);
    }
});

test('index and total describe the keyword groups, not the provinces', () => {
    const units = workUnits(PROVINCES, KEYWORDS, 2);
    assert.equal(units[0].total, 3);          // 5 keywords in groups of 2
    assert.deepEqual(units.slice(0, 3).map(u => u.index), [0, 1, 2]);
});

test('parseArgs defaults keywordsPerRun to 1 and rejects nonsense', () => {
    const cfg = parseArgs(['--profile', '/tmp/x']);
    assert.equal(cfg.keywordsPerRun, 1);
    assert.equal(parseArgs(['--profile', '/tmp/x', '--keywordsPerRun', '3']).keywordsPerRun, 3);
    assert.throws(() => parseArgs(['--profile', '/tmp/x', '--keywordsPerRun', '0']), /positive integer/);
    assert.throws(() => parseArgs(['--profile', '/tmp/x', '--keywordsPerRun', '1.5']), /positive integer/);
});

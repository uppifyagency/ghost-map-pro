/**
 * scripts/icp-geo-enrich.mjs — offline geo enrichment from the CID.
 * Run: node tests/icp-geo-enrich.test.mjs
 *
 * The JSPB fixtures below are the SHAPE of three real `/maps/preview/place`
 * responses captured on 2026-08-27 (Cesenatico FC, Cesena FC, Bologna BO),
 * trimmed to the indices this script reads. The Bologna sample is the reason
 * the countryCode fallback chain exists: [243] was ABSENT on the two
 * Forlì-Cesena places and PRESENT on the Bologna one, while [183][1][6] was
 * present on all three.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
    GEO_COLUMNS, buildPreviewUrl, escapeField, extractGeo, fetchGeo, fillRates,
    isEmptyCell, mergeRow, parseArgs, parseCid, parseCsv, toCsv
} from '../scripts/icp-geo-enrich.mjs';

/** Build a sparse array so fixture indices match the real JSPB tags. */
function sparse(pairs) {
    const a = [];
    for (const [i, v] of pairs) a[i] = v;
    return a;
}

const CESENATICO = [null, null, null, null, null, null, sparse([
    [9, sparse([[2, 44.2096455], [3, 12.3852504]])],
    [11, '2g Infissi Cesenatico'],
    [13, ['Fornitore di porte', 'Fornitore di tende']],
    [30, 'Europe/Rome'],
    [39, 'Viale Ferdinando Magellano, 2, 47042 Cesenatico FC'],
    [78, 'ChIJCxPH7AO3LBMRmpMri9PW2z0'],
    [89, '/g/1tg09z92'],
    [166, 'Cesenatico FC'],
    [183, [null, sparse([[3, 'Cesenatico'], [4, '47042'], [5, 'Provincia di Forlì-Cesena'], [6, 'IT']])]]
])];

const BOLOGNA = [null, null, null, null, null, null, sparse([
    [9, sparse([[2, 44.4936851], [3, 11.2972304]])],
    [13, ['Consulente ingegneristico', 'Architetto', 'Geometra']],
    [30, 'Europe/Rome'],
    [39, 'Via della Barca, 24/3, 40133 Bologna BO'],
    [78, 'ChIJ7RgCTDjUf0cRdvQhyboMslo'],
    [89, '/g/1tdb7pfl'],
    [166, 'Bologna BO'],
    [183, [null, sparse([[4, '40133'], [5, 'Città Metropolitana di Bologna'], [6, 'IT']])]],
    [243, 'IT']
])];

// ─── extraction ───────────────────────────────────────────────────────────

test('extractGeo pulls every column from a real response shape', () => {
    assert.deepEqual(extractGeo(CESENATICO), {
        'Comune': 'Cesenatico FC',
        'Postcode': '47042',
        'Province': 'Provincia di Forlì-Cesena',
        'Country Code': 'IT',
        'Latitude': '44.2096455',
        'Longitude': '12.3852504',
        'Place ID': 'ChIJCxPH7AO3LBMRmpMri9PW2z0',
        'Knowledge Graph ID': '/g/1tg09z92',
        'Address (Formatted)': 'Viale Ferdinando Magellano, 2, 47042 Cesenatico FC',
        'Timezone': 'Europe/Rome',
        'Category Names': 'Fornitore di porte | Fornitore di tende'
    });
});

test('countryCode survives the absence of the watcher path [243]', () => {
    // The measured difference between the two response shapes.
    assert.equal(extractGeo(CESENATICO)['Country Code'], 'IT');
    assert.equal(extractGeo(BOLOGNA)['Country Code'], 'IT');
});

test('coordinates are serialized exactly as data-exporter.js does (toFixed 7)', () => {
    assert.equal(extractGeo(BOLOGNA)['Latitude'], '44.4936851');
    // 11.2972304 has 7 decimals already; a shorter value must still pad.
    const short = [null, null, null, null, null, null, sparse([[9, sparse([[2, 44.5], [3, 11.25]])]])];
    assert.equal(extractGeo(short)['Latitude'], '44.5000000');
    assert.equal(extractGeo(short)['Longitude'], '11.2500000');
});

test('Category Names joins with " | " and neutralizes embedded pipes', () => {
    const withPipe = [null, null, null, null, null, null, sparse([[13, ['A|B', 'C']]])];
    assert.equal(extractGeo(withPipe)['Category Names'], 'A/B | C');
});

test('Admin Regions is never written — that subtree is absent from this response', () => {
    for (const fixture of [CESENATICO, BOLOGNA]) {
        assert.equal('Admin Regions' in extractGeo(fixture), false);
    }
});

test('a drifted index yields no field rather than a wrong one', () => {
    const drifted = [null, null, null, null, null, null, sparse([
        [166, 12345],                 // wrong type where a string is expected
        [78, 'not a place id!!'],      // fails the charset predicate
        [9, sparse([[2, 999], [3, 12.3]])], // out-of-range latitude
        [183, [null, sparse([[6, 'ITALY']])]] // not ISO-3166 alpha-2
    ])];
    assert.deepEqual(extractGeo(drifted), {});
});

test('coordinates are all-or-nothing: a missing longitude drops both', () => {
    const half = [null, null, null, null, null, null, sparse([[9, sparse([[2, 44.5]])]])];
    const geo = extractGeo(half);
    assert.equal('Latitude' in geo, false);
    assert.equal('Longitude' in geo, false);
});

test('extractGeo tolerates a body with no [6] at all', () => {
    assert.deepEqual(extractGeo(null), {});
    assert.deepEqual(extractGeo([1, 2, 3]), {});
    assert.deepEqual(extractGeo({}), {});
});

// ─── the CID ──────────────────────────────────────────────────────────────

test('parseCid reads the short ?cid= form Area Search actually stores', () => {
    assert.equal(
        parseCid('https://www.google.com/maps/place/2g+Infissi?cid=0x132cb703ecc7130b%3A0x3ddbd6d38b2b939a'),
        '0x132cb703ecc7130b:0x3ddbd6d38b2b939a'
    );
});

test('parseCid also reads the long !1s form, and a literal colon', () => {
    assert.equal(parseCid('https://www.google.com/maps/place/X/@1,2,15z/data=!3m1!4b1!1s0xaaa:0xbbb!8m2'),
        '0xaaa:0xbbb');
    assert.equal(parseCid('https://www.google.com/maps/place/X?cid=0xAAA:0xBBB'), '0xaaa:0xbbb');
});

test('parseCid returns null rather than a partial id', () => {
    for (const bad of ['', null, undefined, 42, 'https://www.google.com/maps/place/X',
        'https://www.google.com/maps/place/X?cid=notahexvalue']) {
        assert.equal(parseCid(bad), null);
    }
});

test('buildPreviewUrl keeps the full pb shape — abbreviated forms return 400', () => {
    const url = buildPreviewUrl('0xaaa:0xbbb');
    // The two blocks whose absence was measured to produce HTTP 400.
    assert.match(url, /!3m9!1m3!1d11022/);
    assert.match(url, /!15m6!1m5/);
    // The cid appears twice, url-encoded, and lat/lng/fid/placeId are blank.
    assert.equal((url.match(/0xaaa%3A0xbbb/g) || []).length, 2);
    assert.match(url, /!4m2!3d0!4d0/);
    assert.match(url, /!4s!5s!6s0!7s0/);
});

// ─── merging ──────────────────────────────────────────────────────────────

const HEADER = ['Title', 'Google Maps URL', 'Comune', 'Province', 'Latitude', 'Phone'];

test('mergeRow fills empty cells and leaves populated ones alone', () => {
    const row = ['X', 'u', '', 'Provincia di Rimini', '', '="0541 1"'];
    const res = mergeRow(row, HEADER, {
        'Comune': 'Rimini RN', 'Province': 'Provincia di Forlì-Cesena', 'Latitude': '44.0'
    });
    assert.deepEqual(row, ['X', 'u', 'Rimini RN', 'Provincia di Rimini', '44.0', '="0541 1"']);
    assert.deepEqual(res.filled.sort(), ['Comune', 'Latitude']);
    assert.deepEqual(res.conflicts, ['Province']);
});

test('a bare Excel guard counts as empty and gets filled', () => {
    assert.equal(isEmptyCell('=""'), true);
    assert.equal(isEmptyCell('   '), true);
    assert.equal(isEmptyCell('="0541 1"'), false);
    const row = ['X', 'u', '=""', '', '', ''];
    mergeRow(row, HEADER, { 'Comune': 'Rimini RN' });
    assert.equal(row[2], 'Rimini RN');
});

test('--overwrite replaces a conflicting cell, and still reports the conflict', () => {
    const row = ['X', 'u', 'Vecchio', '', '', ''];
    const res = mergeRow(row, HEADER, { 'Comune': 'Nuovo' }, { overwrite: true });
    assert.equal(row[2], 'Nuovo');
    assert.deepEqual(res.conflicts, ['Comune']);
    assert.deepEqual(res.filled, ['Comune']);
});

test('an identical value is neither a fill nor a conflict', () => {
    const row = ['X', 'u', 'Rimini RN', '', '', ''];
    const res = mergeRow(row, HEADER, { 'Comune': ' Rimini RN ' });
    assert.deepEqual(res.filled, []);
    assert.deepEqual(res.conflicts, []);
});

test('a column absent from the header is skipped, not appended', () => {
    const row = ['X', 'u', '', '', '', ''];
    const res = mergeRow(row, HEADER, { 'Timezone': 'Europe/Rome', 'Comune': 'Rimini RN' });
    assert.equal(row.length, 6);
    assert.deepEqual(res.filled, ['Comune']);
});

// ─── CSV round-trip ───────────────────────────────────────────────────────

test('the Excel guard on Phone / Partita IVA survives a parse → write cycle', () => {
    const src = 'Title,Phone,Partita IVA\n"Ditta, Srl","=""0547 675729""","=""02661150405"""\n';
    const { header, rows } = parseCsv(src);
    assert.deepEqual(header, ['Title', 'Phone', 'Partita IVA']);
    assert.deepEqual(rows[0], ['Ditta, Srl', '="0547 675729"', '="02661150405"']);
    assert.equal(toCsv(header, rows), src);
});

test('quoted fields with newlines and doubled quotes round-trip', () => {
    const rows = [['a\nb', 'say "hi"', 'plain', '']];
    const header = ['w', 'x', 'y', 'z'];
    const reparsed = parseCsv(toCsv(header, rows));
    assert.deepEqual(reparsed.rows[0], rows[0]);
});

test('a UTF-8 BOM is stripped from the header', () => {
    const { header } = parseCsv('﻿Title,Phone\nA,B\n');
    assert.deepEqual(header, ['Title', 'Phone']);
});

test('escapeField quotes only when it must', () => {
    assert.equal(escapeField('plain'), 'plain');
    assert.equal(escapeField('a,b'), '"a,b"');
    assert.equal(escapeField('a"b'), '"a""b"');
    assert.equal(escapeField(''), '');
    assert.equal(escapeField(null), '');
});

test('a trailing newline does not produce a phantom row', () => {
    assert.equal(parseCsv('a,b\n1,2\n').rows.length, 1);
    assert.equal(parseCsv('a,b\n1,2').rows.length, 1);
});

// ─── reporting ────────────────────────────────────────────────────────────

test('fillRates counts empty, whitespace and bare-guard cells as unfilled', () => {
    const header = ['Comune', 'Province'];
    const rows = [['Rimini RN', ''], ['', '  '], ['Cesena FC', '=""']];
    const rates = fillRates(header, rows, ['Comune', 'Province']);
    assert.deepEqual(rates['Comune'], { filled: 2, total: 3, pct: 200 / 3 });
    assert.deepEqual(rates['Province'], { filled: 0, total: 3, pct: 0 });
});

test('fillRates skips columns the CSV does not have', () => {
    assert.deepEqual(Object.keys(fillRates(['Comune'], [['x']], GEO_COLUMNS)), ['Comune']);
});

// ─── fetch classification ─────────────────────────────────────────────────

test('a 400 is permanent and is not retried', async () => {
    let calls = 0;
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 100, retries: 3,
        fetchImpl: async () => { calls++; return { ok: false, status: 400, text: async () => 'bad' }; }
    });
    assert.deepEqual(res, { ok: false, error: 'http_400', permanent: true });
    assert.equal(calls, 1);
});

test('a 429 is transient and is retried up to the budget', async () => {
    let calls = 0;
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 100, retries: 2,
        fetchImpl: async () => { calls++; return { ok: false, status: 429, text: async () => '' }; }
    });
    assert.equal(calls, 3);
    assert.equal(res.ok, false);
    assert.equal(res.permanent, false);
});

test('a 500 that recovers on retry returns the geo', async () => {
    let calls = 0;
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 500, retries: 2,
        fetchImpl: async () => {
            calls++;
            if (calls === 1) return { ok: false, status: 503, text: async () => '' };
            return { ok: true, status: 200, text: async () => `)]}'\n${JSON.stringify(CESENATICO)}` };
        }
    });
    assert.equal(res.ok, true);
    assert.equal(res.geo['Comune'], 'Cesenatico FC');
});

test('the XSSI prefix is stripped before parsing', async () => {
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 500, retries: 0,
        fetchImpl: async () => ({ ok: true, status: 200, text: async () => `)]}'\n${JSON.stringify(BOLOGNA)}` })
    });
    assert.equal(res.ok, true);
    assert.equal(res.geo['Province'], 'Città Metropolitana di Bologna');
});

test('a 200 carrying no geo is a permanent miss, not an error to retry forever', async () => {
    let calls = 0;
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 500, retries: 3,
        fetchImpl: async () => { calls++; return { ok: true, status: 200, text: async () => ')]}\'\n[1,2,3]' }; }
    });
    assert.deepEqual(res, { ok: false, error: 'no_geo_in_response', permanent: true });
    assert.equal(calls, 1);
});

test('an unparseable body is permanent — retrying repeats the same miss', async () => {
    const res = await fetchGeo('0xa:0xb', {
        timeoutMs: 500, retries: 3,
        fetchImpl: async () => ({ ok: true, status: 200, text: async () => '<html>nope' })
    });
    assert.deepEqual(res, { ok: false, error: 'unparseable_body', permanent: true });
});

// ─── argument parsing ─────────────────────────────────────────────────────

test('parseArgs requires --in and --out, and derives the cache path', () => {
    const cfg = parseArgs(['--in', 'a.csv', '--out', 'b.csv']);
    assert.equal(cfg.cache, 'a.csv.geocache.jsonl');
    assert.equal(cfg.concurrency, 4);
    assert.throws(() => parseArgs(['--in', 'a.csv']), /--in and --out are required/);
    assert.throws(() => parseArgs([]), /--in and --out are required/);
});

test('parseArgs rejects unknown flags and non-numeric numbers', () => {
    assert.throws(() => parseArgs(['--in', 'a', '--out', 'b', '--nope', '1']), /unknown flag --nope/);
    assert.throws(() => parseArgs(['--in', 'a', '--out', 'b', '--concurrency', 'x']), /expects a number/);
    assert.throws(() => parseArgs(['--in', 'a', '--out', 'b', '--concurrency', '0']), /at least 1/);
    assert.throws(() => parseArgs(['--in', 'a', '--out']), /missing value for --out/);
});

test('parseArgs accepts the kebab-case form of report-only', () => {
    assert.equal(parseArgs(['--in', 'a', '--out', 'b', '--report-only', '1']).reportOnly, 1);
});

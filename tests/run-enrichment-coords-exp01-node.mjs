/**
 * EXP-01 regression — latitude/longitude must propagate through the
 * enrichment pipeline so the export radius filter (DISCARD_OUT_OF_RADIUS,
 * which reads b.latitude/b.longitude) stops running fail-open on ~79% of rows.
 *
 * Pipeline under test:
 *   observer.js  _maybeFireDetailFetch  → fields.latitude/longitude from ids
 *   observer.js  _tryEnrichDetail       → coords from the panel URL (after gate)
 *   index.js     _doEnrichmentMerge     → fill-holes merge with range checks
 *
 * The merge test executes the REAL production source extracted from
 * background/index.js (new Function with injected deps — same technique as
 * the SEC-01 IIFE test), NOT a replica.
 *
 * Run: node tests/run-enrichment-coords-exp01-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

// ─── Extract the REAL _doEnrichmentMerge from background/index.js ───────────
const bgSrc = readFileSync(join(ROOT, 'background/index.js'), 'utf8');
const fnMatch = bgSrc.match(/async function _doEnrichmentMerge\(existing, fields, dbKey\) \{[\s\S]*?\n\}/);
ok('_doEnrichmentMerge source extracted from index.js', !!fnMatch);

const saved = [];
const factory = new Function(
    'saveBusiness', 'logger', 'enrichmentTelemetry',
    fnMatch[0] + '\nreturn _doEnrichmentMerge;'
);
const doMerge = factory(
    async (b) => { saved.push(b); },
    { info: () => {}, debug: () => {}, warn: () => {} },
    { hoursFound: 0, hoursMissing: 0, hoursDaysFoundSum: 0 }
);

console.log('\n=== EXP-01: coords fill holes (real merge source) ===');
await doMerge({ title: 'Bar Roma', latitude: null, longitude: null },
    { latitude: 41.9028, longitude: 12.4964 }, 'k1');
ok('latitude filled when absent', saved[0].latitude === 41.9028);
ok('longitude filled when absent', saved[0].longitude === 12.4964);

await doMerge({ title: 'Bar Roma' }, { latitude: 41.9, longitude: 12.5 }, 'k1b');
ok('coords filled when keys entirely missing (== null covers undefined)', saved[1].latitude === 41.9 && saved[1].longitude === 12.5);

console.log('\n=== EXP-01: existing coords are NEVER overwritten (fill-holes) ===');
await doMerge({ title: 'Bar Roma', latitude: 45.4642, longitude: 9.19 },
    { latitude: 41.9028, longitude: 12.4964 }, 'k2');
ok('existing latitude preserved', saved[2].latitude === 45.4642);
ok('existing longitude preserved', saved[2].longitude === 9.19);

console.log('\n=== EXP-01: invalid coords rejected at the SW trust boundary ===');
await doMerge({ title: 'X' }, { latitude: '41.9', longitude: '12.4' }, 'k3');
ok('string coords rejected', saved[3].latitude === undefined && saved[3].longitude === undefined);
await doMerge({ title: 'X' }, { latitude: NaN, longitude: 12 }, 'k4');
ok('NaN latitude rejected', saved[4].latitude === undefined);
await doMerge({ title: 'X' }, { latitude: 999, longitude: -999 }, 'k5');
ok('out-of-range coords rejected', saved[5].latitude === undefined && saved[5].longitude === undefined);

// ─── Static wiring: both observer paths propagate coords ────────────────────
console.log('\n=== EXP-01: observer propagates coords on both enrichment paths ===');
const obsSrc = readFileSync(join(ROOT, 'content/gmb/observer.js'), 'utf8');

// (1) detail-fetch auto-fire path: ids.lat/lng → fields.latitude/longitude
ok('detail-fetch path maps ids.lat → fields.latitude',
    /fields\.latitude = ids\.lat;\s*\n\s*fields\.longitude = ids\.lng;/.test(obsSrc));

// (2) detail-panel path: URL coords added AFTER the panel-populated gate
const gateIdx = obsSrc.indexOf("'[R-DETAIL] panel not populated; deferring'");
const urlCoordsIdx = obsSrc.indexOf('payload.fields.latitude = urlIds.lat');
ok('detail-panel path adds URL coords', urlCoordsIdx !== -1);
ok('panel coords added AFTER the not-populated gate (defer semantics intact)',
    gateIdx !== -1 && urlCoordsIdx > gateIdx);

// (3) exporter contract: radius filter reads the same field names
const expSrc = readFileSync(join(ROOT, 'background/data-exporter.js'), 'utf8');
ok('exporter radius filter consumes b.latitude/b.longitude (name contract)',
    expSrc.includes('b.latitude, b.longitude'));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

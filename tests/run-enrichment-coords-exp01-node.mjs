/**
 * EXP-01 regression — latitude/longitude must propagate through the
 * enrichment pipeline so the export radius filter (DISCARD_OUT_OF_RADIUS,
 * which reads b.latitude/b.longitude) stops running fail-open on ~79% of rows.
 *
 * Pipeline under test:
 *   observer.js  _maybeFireDetailFetch  → fields.latitude/longitude from ids
 *   observer.js  _tryEnrichDetail       → coords from the panel URL (after gate)
 *   lib/enrichmentMerge.js computeEnrichmentPatch → fill-holes merge + range checks
 *   index.js     _doEnrichmentMerge     → applies that patch ATOMICALLY via
 *                                         db.updateExistingBusiness (BUG-4 inverse)
 *
 * The merge test exercises the REAL production merge policy — the pure
 * `computeEnrichmentPatch` that `_doEnrichmentMerge` now runs INSIDE the
 * updateExistingBusiness readwrite tx — plus a static check that index.js is
 * actually wired to it (BUG-4 inverse fix, 2026-07-07). Applying the sparse
 * patch as `{...existing, ...patch}` reproduces the persisted record.
 *
 * Run: node tests/run-enrichment-coords-exp01-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeEnrichmentPatch } from '../lib/enrichmentMerge.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

// ─── Static wiring: _doEnrichmentMerge applies computeEnrichmentPatch atomically ─
const bgSrc = readFileSync(join(ROOT, 'background/index.js'), 'utf8');
const fnMatch = bgSrc.match(/async function _doEnrichmentMerge\(existing, fields, dbKey\) \{[\s\S]*?\n\}/);
ok('_doEnrichmentMerge source extracted from index.js', !!fnMatch);
ok('_doEnrichmentMerge applies computeEnrichmentPatch inside updateExistingBusiness (atomic, BUG-4 inverse)',
    !!fnMatch && /updateExistingBusiness\(\s*[\s\S]*computeEnrichmentPatch\(current, f\)/.test(fnMatch[0]));

// The persisted record is `{...current, ...computeEnrichmentPatch(current, f)}`.
const merge = (existing, fields) => ({ ...existing, ...computeEnrichmentPatch(existing, fields) });

console.log('\n=== EXP-01: coords fill holes (real merge policy) ===');
const s0 = merge({ title: 'Bar Roma', latitude: null, longitude: null }, { latitude: 41.9028, longitude: 12.4964 });
ok('latitude filled when absent', s0.latitude === 41.9028);
ok('longitude filled when absent', s0.longitude === 12.4964);

const s1 = merge({ title: 'Bar Roma' }, { latitude: 41.9, longitude: 12.5 });
ok('coords filled when keys entirely missing (== null covers undefined)', s1.latitude === 41.9 && s1.longitude === 12.5);

console.log('\n=== EXP-01: existing coords are NEVER overwritten (fill-holes) ===');
const s2 = merge({ title: 'Bar Roma', latitude: 45.4642, longitude: 9.19 }, { latitude: 41.9028, longitude: 12.4964 });
ok('existing latitude preserved', s2.latitude === 45.4642);
ok('existing longitude preserved', s2.longitude === 9.19);

console.log('\n=== EXP-01: invalid coords rejected at the SW trust boundary ===');
const s3 = merge({ title: 'X' }, { latitude: '41.9', longitude: '12.4' });
ok('string coords rejected', s3.latitude === undefined && s3.longitude === undefined);
const s4 = merge({ title: 'X' }, { latitude: NaN, longitude: 12 });
ok('NaN latitude rejected', s4.latitude === undefined);
const s5 = merge({ title: 'X' }, { latitude: 999, longitude: -999 });
ok('out-of-range coords rejected', s5.latitude === undefined && s5.longitude === undefined);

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

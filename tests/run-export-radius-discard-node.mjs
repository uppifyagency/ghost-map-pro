/**
 * Root Cause B regression — out-of-radius row discard in the CSV exporter.
 *
 * Run: node tests/run-export-radius-discard-node.mjs
 *
 * Bug (RCA Root Cause B, P2): background/data-exporter.js generateCSV() builds
 * a row for EVERY business. radiusColumns() computes Distance From Center and
 * flags 'Out Of Radius'='Yes'/'No' but the row is STILL EXPORTED. Radius is
 * advisory-only. Even after Fix A centers correctly, Google Maps returns
 * businesses beyond the tile (it ignores the ,14z viewport hint), so
 * out-of-radius rows leak into the CSV.
 *
 * Fix B: generateCSV discards a row (by default, flag-gated ON) when the business
 * has valid numeric coords (latitude+longitude) AND a valid numeric
 * searchRadiusKm AND haversine(center, coords) > searchRadiusKm.
 *
 * CF4 GUARD (critical): rows WITHOUT valid coords (or without a stamped
 * center/radius) are NEVER dropped — ~81% of rows lack coords and must pass
 * through unchanged. Only rows that are provably out-of-radius get dropped.
 *
 * Port-to-port: this test enters through the exported builder generateCSV()
 * (the driving port for CSV assembly) and asserts on its observable output
 * (the emitted rows). It does NOT touch the internal radiusColumns helper.
 *
 * LAST-SYNCED: 2026-05-28 with background/data-exporter.js generateCSV
 *   (~line 247 builder, ~line 316 row map, ~line 240 radiusColumns).
 */

import { generateCSV } from '../background/data-exporter.js';

let passed = 0, failed = 0;
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── Fixture rows ───────────────────────────────────────────────────────────
// Shared search context: Salerno city, 10 km radius.
const CENTER = { searchCenterLat: 40.68, searchCenterLon: 14.77, searchRadiusKm: 10 };

// IN-RADIUS w/coords: ~1.4 km from center → KEPT.
const inRadius = {
    title: 'IN_RADIUS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/in-radius',
    latitude: 40.69, longitude: 14.78,
    ...CENTER,
};

// OUT-OF-RADIUS w/coords: ~54 km from center → DROPPED.
const outOfRadius = {
    title: 'OUT_OF_RADIUS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/out-of-radius',
    latitude: 40.44, longitude: 15.23,
    ...CENTER,
};

// NO-COORDS row: latitude/longitude missing, center+radius present → KEPT (CF4).
const noCoords = {
    title: 'NO_COORDS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/no-coords',
    // no latitude / longitude
    ...CENTER,
};

const businesses = [inRadius, outOfRadius, noCoords];

// ─── Act: build the CSV through the driving port ─────────────────────────────
console.log('\n━━━ generateCSV out-of-radius discard ━━━');
const csv = generateCSV(businesses);
const lines = csv.split('\n');
const header = lines[0];
const dataLines = lines.slice(1);

// Observable outcome: which businesses survived as rows. We identify a row by
// its unique title (first CSV column), which is escaped verbatim here.
const has = (title) => dataLines.some(line => line.startsWith(title + ','));

// ─── Assert: observable row set ──────────────────────────────────────────────
checkTrue('header retains Out Of Radius column (annotation kept)',
    /Out Of Radius/.test(header));
checkTrue('header retains Distance From Center (km) column',
    /Distance From Center \(km\)/.test(header));

checkTrue('IN-RADIUS row is KEPT', has('IN_RADIUS_BIZ'));
checkTrue('NO-COORDS row is KEPT (CF4 guard)', has('NO_COORDS_BIZ'),
    'coordless rows must never be dropped — they cannot be judged');
checkTrue('OUT-OF-RADIUS row is OMITTED', !has('OUT_OF_RADIUS_BIZ'),
    'out-of-radius row with valid coords + center + radius must be discarded');

checkTrue('exactly 2 data rows emitted (in-radius + no-coords)',
    dataLines.filter(l => l.length > 0).length === 2,
    `got ${dataLines.filter(l => l.length > 0).length}`);

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

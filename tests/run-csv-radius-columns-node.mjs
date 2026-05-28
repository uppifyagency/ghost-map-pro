/**
 * Area-search radius export columns — focused test.
 *
 * Validates the two CSV columns added for the area-search out-of-radius
 * bug: "Distance From Center (km)" and "Out Of Radius". A business carries
 * its search center + radius (stamped at scrape time by area-search.js);
 * the exporter computes the great-circle distance to its own coordinates.
 *
 * Run: node tests/run-csv-radius-columns-node.mjs
 */

import { generateCSV } from '../background/data-exporter.js';

let passed = 0, failed = 0;
const fails = [];
function assert(cond, desc) {
    if (cond) { passed++; console.log(`  PASS: ${desc}`); }
    else { failed++; const m = `  FAIL: ${desc}`; console.log(m); fails.push(m); }
}

// Salerno center, 20 km radius (the bug's reproduction case).
const CENTER = { searchCenterLat: 40.6824, searchCenterLon: 14.7681, searchRadiusKm: 20 };
const base = { category: '', phone: '', website: '', email: '', address: '', social: {} };

const inRadius  = { ...base, ...CENTER, title: 'InRadius',  googleMapsUrl: 'https://maps.google.com/?cid=1', latitude: 40.69,     longitude: 14.78 };   // ~1 km
const outRadius = { ...base, ...CENTER, title: 'OutRadius', googleMapsUrl: 'https://maps.google.com/?cid=2', latitude: 40.388,    longitude: 15.601 };  // Sala Consilina, ~78 km
const noCenter  = { ...base,            title: 'NoCenter',  googleMapsUrl: 'https://maps.google.com/?cid=3', latitude: 40.69,     longitude: 14.78 };   // coords but no search center
const noCoords  = { ...base, ...CENTER, title: 'NoCoords',  googleMapsUrl: 'https://maps.google.com/?cid=4' };                                          // center but no coords

const csv = generateCSV([inRadius, outRadius, noCenter, noCoords]);
const lines = csv.split('\n');
const header = lines[0].split(',');
const colCount = header.length;
const distIdx = header.indexOf('Distance From Center (km)');
const flagIdx = header.indexOf('Out Of Radius');

// Structural: the two columns exist and are the last two.
assert(distIdx !== -1 && flagIdx !== -1, 'both radius headers present');
assert(flagIdx === colCount - 1 && distIdx === colCount - 2, 'radius columns are the last two (append-only)');

// Fixtures have no commas in any value, so split(',') is safe here.
const cells = i => lines[i].split(',');
const dist = i => parseFloat(cells(i)[distIdx]);
const flag = i => cells(i)[flagIdx];

// Row 1: in radius.
assert(cells(1).length === colCount, 'in-radius row column count matches header');
assert(dist(1) >= 0 && dist(1) < 20, `in-radius distance < radius (got ${cells(1)[distIdx]})`);
assert(flag(1) === 'No', `in-radius flagged "No" (got "${flag(1)}")`);

// Row 2: out of radius.
assert(dist(2) > 20, `out-of-radius distance > radius (got ${cells(2)[distIdx]})`);
assert(flag(2) === 'Yes', `out-of-radius flagged "Yes" (got "${flag(2)}")`);
assert(dist(2) > 60 && dist(2) < 90, `Sala Consilina distance in plausible band (got ${cells(2)[distIdx]})`);

// Row 3: coords but no search center → both blank (don't judge non-area-search rows).
assert(cells(3)[distIdx] === '' && cells(3)[flagIdx] === '', 'no-center row leaves both columns blank');

// Row 4: center but no coords → both blank (can't compute).
assert(cells(4)[distIdx] === '' && cells(4)[flagIdx] === '', 'no-coords row leaves both columns blank');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) { console.error('\nFailures:\n' + fails.join('\n')); process.exit(1); }

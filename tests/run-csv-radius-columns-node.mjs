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

// Structural: the two radius columns exist and are adjacent (distance then flag).
// BUG-8 (2026-07-07): they are NO LONGER the last two columns — a dedicated
// "Partita IVA (Raw/Unvalidated)" column was appended AFTER them.
// W2 (gosom-hardening 2026-07-22): three more columns (Order Online URL / Source /
// Credit Cards) were appended AFTER the raw-P.IVA column. Append-only, so every
// prior index is preserved: the radius pair still sits immediately before the
// raw-P.IVA column, which now sits 3 columns before the end.
const rawIdx = header.indexOf('Partita IVA (Raw/Unvalidated)');
assert(distIdx !== -1 && flagIdx !== -1, 'both radius headers present');
assert(flagIdx === distIdx + 1, 'radius columns adjacent (distance then flag)');
assert(rawIdx === colCount - 4, 'raw-P.IVA column sits before the 3 W2 columns (append-only, no index shift)');
assert(header[colCount - 1] === 'Credit Cards', 'Credit Cards is the last column (W2 tail)');
assert(flagIdx === rawIdx - 1 && distIdx === rawIdx - 2, 'radius columns are the two immediately BEFORE the raw-P.IVA column');

// Fixtures have no commas in any value, so split(',') is safe here.
// Step 02-01 (Root Cause B): out-of-radius rows are now DISCARDED by default,
// so we locate surviving rows by title instead of by absolute position.
const rowByTitle = (t) => lines.slice(1).find(l => l.startsWith(t + ','));
const cellsOf = (t) => { const l = rowByTitle(t); return l ? l.split(',') : null; };
const distOf = (t) => parseFloat(cellsOf(t)[distIdx]);
const flagOf = (t) => cellsOf(t)[flagIdx];

// InRadius: kept, distance computed, flagged "No".
assert(cellsOf('InRadius') !== null && cellsOf('InRadius').length === colCount, 'in-radius row present + column count matches header');
assert(distOf('InRadius') >= 0 && distOf('InRadius') < 20, `in-radius distance < radius (got ${cellsOf('InRadius')[distIdx]})`);
assert(flagOf('InRadius') === 'No', `in-radius flagged "No" (got "${flagOf('InRadius')}")`);

// OutRadius (Sala Consilina, ~78 km > 20 km radius): now DISCARDED (Root Cause B fix).
// Anything that would be flagged "Yes" is dropped, so the row must be absent.
assert(rowByTitle('OutRadius') === undefined || rowByTitle('OutRadius') === null,
    'out-of-radius row is discarded (Root Cause B: not exported)');

// NoCenter: coords but no search center → kept, both columns blank (don't judge non-area-search rows).
assert(cellsOf('NoCenter') !== null && cellsOf('NoCenter')[distIdx] === '' && cellsOf('NoCenter')[flagIdx] === '',
    'no-center row kept with both columns blank');

// NoCoords: center but no coords → kept (CF4), both columns blank (can't compute).
assert(cellsOf('NoCoords') !== null && cellsOf('NoCoords')[distIdx] === '' && cellsOf('NoCoords')[flagIdx] === '',
    'no-coords row kept with both columns blank');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) { console.error('\nFailures:\n' + fails.join('\n')); process.exit(1); }

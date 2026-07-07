/**
 * BUG-6 regression — truthful export count + reported out-of-radius discards.
 *
 * Run: node tests/run-out-of-radius-count-bug6-node.mjs
 *
 * Bug (BUG-6, confirmed by adversarial probe): when DISCARD_OUT_OF_RADIUS=true,
 * generateCSV() drops provably out-of-radius rows (background/data-exporter.js
 * ~:345), but exportData() reports `count: businesses.length` — the PRE-filter
 * total (data-exporter.js:39). That number rides unchanged through
 * background/index.js to the toast in ui/sidepanel.js:1114 ("Exported N
 * records"), so the user is told MORE rows than the CSV actually contains, and
 * is never told any rows were discarded.
 *
 * Fix (BUG-6): a single shared partition helper `selectExportRows(businesses)`
 * returns `{ emitted, discarded }`. generateCSV emits `emitted`; exportData
 * reports `count = emitted.length` (post-filter, truthful) plus `discarded`
 * (the out-of-radius drop count). No drift possible — one source of truth.
 *
 * Port-to-port: this test enters through the exported pure port
 * `selectExportRows` (the seam where the reported count is born) and
 * cross-checks its `emitted.length` against the actual data-row count of
 * `generateCSV` — proving the reported count equals rows really written.
 *
 * CF4 / P7 guard (critical): rows WITHOUT valid coords (or without a stamped
 * center/radius) are NEVER counted as discarded — they cannot be judged and
 * must pass through unchanged. Only provably out-of-radius rows are dropped.
 *
 * LAST-SYNCED: 2026-07-07 with background/data-exporter.js selectExportRows
 *   + generateCSV discard filter.
 */

// Dynamic import so a missing `selectExportRows` export surfaces as a clean
// assertion failure (RED) rather than a module-load SyntaxError crash.
const mod = await import('../background/data-exporter.js');
const { generateCSV, selectExportRows } = mod;

let passed = 0, failed = 0;
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── Fixtures ────────────────────────────────────────────────────────────────
// Shared search context: Salerno city, 10 km radius (same as radius-discard test).
const CENTER = { searchCenterLat: 40.68, searchCenterLon: 14.77, searchRadiusKm: 10 };

// IN-RADIUS w/coords: ~1.4 km → KEPT.
const inRadius = {
    title: 'IN_RADIUS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/in-radius',
    latitude: 40.69, longitude: 14.78, ...CENTER,
};
// OUT-OF-RADIUS w/coords: ~54 km → DROPPED.
const outOfRadius = {
    title: 'OUT_OF_RADIUS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/out-of-radius',
    latitude: 40.44, longitude: 15.23, ...CENTER,
};
// NO-COORDS row: center+radius present, no lat/lon → KEPT (CF4/P7).
const noCoords = {
    title: 'NO_COORDS_BIZ',
    googleMapsUrl: 'https://www.google.com/maps/place/no-coords',
    ...CENTER,
};

// Count of real data rows produced by generateCSV (header excluded).
const dataRowCount = (businesses) =>
    generateCSV(businesses).split('\n').slice(1).filter(l => l.length > 0).length;

console.log('\n━━━ BUG-6: truthful export count + reported discards ━━━');

// The fix must expose the shared partition port. On the current (buggy) code
// this import is `undefined` → the test fails here (RED), which is intended.
checkTrue('selectExportRows is exported as a function',
    typeof selectExportRows === 'function',
    'BUG-6 fix must expose the shared partition helper');

if (typeof selectExportRows === 'function') {
    // ── Mixed set: 3 businesses, 1 provably out-of-radius ──
    const mixed = [inRadius, outOfRadius, noCoords];
    const { emitted, discarded } = selectExportRows(mixed);

    checkTrue('(a) count = post-filter rows written (2, NOT the pre-filter 3)',
        emitted.length === 2,
        `emitted.length=${emitted.length}`);
    checkTrue('(a) reported count differs from pre-filter total — proves old count was a lie',
        emitted.length !== mixed.length);
    checkTrue('(a) count equals the actual generateCSV data-row count (end-to-end truthful)',
        emitted.length === dataRowCount(mixed),
        `emitted=${emitted.length} vs csvRows=${dataRowCount(mixed)}`);
    checkTrue('(b) discarded out-of-radius count is reported (=1)',
        discarded === 1,
        `discarded=${discarded}`);

    // ── Steelman: nothing out-of-radius → discarded=0 (no extra message) ──
    const allIn = [inRadius, noCoords];
    const clean = selectExportRows(allIn);
    checkTrue('steelman: 0 discarded when no row is out-of-radius',
        clean.discarded === 0 && clean.emitted.length === 2,
        `discarded=${clean.discarded}, emitted=${clean.emitted.length}`);

    // ── Steelman: no coords at all (no area-search) → NEVER discarded (P7) ──
    const noArea = [{ title: 'A', googleMapsUrl: 'x' }, { title: 'B', googleMapsUrl: 'y' }];
    const p7 = selectExportRows(noArea);
    checkTrue('P7: coord-less / non-area-search rows are never discarded',
        p7.discarded === 0 && p7.emitted.length === 2,
        `discarded=${p7.discarded}, emitted=${p7.emitted.length}`);

    // ── Steelman: ALL rows out-of-radius → count=0, discarded=N ──
    const allOut = [outOfRadius, { ...outOfRadius, title: 'OUT_2' }];
    const wiped = selectExportRows(allOut);
    checkTrue('steelman: all-discarded → count=0, discarded=N (toast must show 0, not fall back)',
        wiped.emitted.length === 0 && wiped.discarded === 2,
        `emitted=${wiped.emitted.length}, discarded=${wiped.discarded}`);
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

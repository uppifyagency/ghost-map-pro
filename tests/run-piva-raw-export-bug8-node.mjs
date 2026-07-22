/**
 * BUG-8 (2026-07-07) — node runner: the unvalidated raw P.IVA must not vanish
 * silently from the CSV export.
 * Run: node tests/run-piva-raw-export-bug8-node.mjs
 *
 * Root cause: at ingest (lib/sanitize.js:280-289) a P.IVA that fails the
 * checksum is moved to `partitaIvaRaw` and `partitaIva` is set to null. But
 * `partitaIvaRaw` was NOT one of the 53 CSV columns, so a checksum false
 * negative (real P.IVA with an OCR/typo, or a foreign-format VAT) EMPTIED the
 * "Partita IVA" column with no trace at all — silent data loss.
 *
 * Fix (Option A): a dedicated LAST column "Partita IVA (Raw/Unvalidated)" that
 * surfaces `partitaIvaRaw` (escaped via escapeCsv, like every other free-text
 * column), so:
 *   (a) partitaIva=null + partitaIvaRaw present  → raw appears (NOT empty)
 *   (b) partitaIva valid                          → validated shown, raw empty
 *       (validated is never confused with unvalidated — separate columns)
 *   (c) a raw carrying Excel-injection / quotes / commas is escaped → no
 *       column-shift, no formula execution (F8 regression guard)
 *   (d) the column count is coherent and stable across rows.
 *
 * Appended at the END so no existing column index shifts (the CORE block is
 * explicitly index-stable for downstream consumers).
 */

// chrome.runtime stub for config.js
globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const dataExporter = (await import('../background/data-exporter.js')).default;
const { generateCSV } = dataExporter;

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        const msg = `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
        failures.push(msg);
        console.log(`  ❌ ${msg}`);
    }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: expected truthy, got ${actual}`); console.log(`  ❌ ${label}: expected truthy, got ${actual}`); }
}

// RFC-4180-aware splitter: split a single CSV LINE into cells, honoring quoted
// fields and doubled quotes. Fixtures here have no embedded newlines (escapeCsv
// strips them), so per-line splitting is sound.
function splitCsvLine(line) {
    const cells = [];
    let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) {
            if (c === '"') {
                if (line[i + 1] === '"') { cur += '"'; i++; }
                else { inQ = false; }
            } else { cur += c; }
        } else {
            if (c === '"') { inQ = true; }
            else if (c === ',') { cells.push(cur); cur = ''; }
            else { cur += c; }
        }
    }
    cells.push(cur);
    return cells;
}

console.log('\n=== BUG-8: raw (unvalidated) P.IVA in CSV export ===\n');

// ─────────────────────────────────────────────────────────────────────────────
// Header shape: dedicated column present at its stable index, count bumped
// 53 → 54 (BUG-8) → 57 (W2 gosom-hardening appended 3 more columns after it).
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('Test 1: header presence + placement + count');
    const csv = generateCSV([{ googleMapsUrl: 'x' }]);
    const headers = splitCsvLine(csv.split('\n')[0]);

    const RAW_HEADER = 'Partita IVA (Raw/Unvalidated)';
    checkTruthy('header contains "Partita IVA (Raw/Unvalidated)"', headers.includes(RAW_HEADER));
    // W2 (2026-07-22): raw-P.IVA is no longer LAST (3 columns appended after it)
    // but keeps its stable index 53 — append-only preserves every prior index.
    check('raw column keeps its stable index 53 (append-only, no index shift)', headers[53], RAW_HEADER);
    check('last column = Credit Cards (W2 tail)', headers[headers.length - 1], 'Credit Cards');
    // Existing index-stable anchors are untouched by the append.
    check('col[6] still = Partita IVA (validated)', headers[6], 'Partita IVA');
    check('col[7] still = Codice Fiscale', headers[7], 'Codice Fiscale');
    check('header column count = 57 (53 + BUG-8 raw + 3 W2 columns)', headers.length, 57);
}

const RAW_IDX = 53;   // stable index of the raw-P.IVA column (unchanged by the W2 append)
const PIVA_IDX = 6;   // validated "Partita IVA" column

// ─────────────────────────────────────────────────────────────────────────────
// (a) partitaIva=null + partitaIvaRaw present → raw surfaces, not empty
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 2: (a) invalid-checksum raw is surfaced, not lost');
    const csv = generateCSV([{ googleMapsUrl: 'x', partitaIva: null, partitaIvaRaw: '12345678901' }]);
    const row = splitCsvLine(csv.split('\n')[1]);
    check('validated Partita IVA cell empty (checksum failed)', row[PIVA_IDX], '');
    check('raw cell carries the grezzo', row[RAW_IDX], '12345678901');
    checkTruthy('grezzo present somewhere in the CSV text', csv.includes('12345678901'));
}

// ─────────────────────────────────────────────────────────────────────────────
// (b) valid P.IVA → validated shown (Excel wrapper preserved), raw empty;
//     validated value is NEVER placed in the raw column (no confusion)
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 3: (b) valid P.IVA shown as validated, raw column empty');
    const csv = generateCSV([{ googleMapsUrl: 'x', partitaIva: '12345678903' }]);
    const line = csv.split('\n')[1];
    const row = splitCsvLine(line);
    // Excel formula wrapper preserved on the validated column (leading-zero safe).
    checkTruthy('validated column keeps the ="…" Excel wrapper', line.includes('"=""12345678903"""'));
    check('raw column empty when P.IVA is validated', row[RAW_IDX], '');
    check('validated value NOT duplicated into the raw column', row[RAW_IDX] !== '12345678903', true);
}

// ─────────────────────────────────────────────────────────────────────────────
// (c) F8 regression: a raw with formula prefix + quotes + commas must be
//     escaped — no column shift, no formula execution
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 4: (c) injection-laden raw is escaped (no column-shift / no formula)');
    const evil = '=cmd|"calc",99';
    const csv = generateCSV([{ googleMapsUrl: 'x', partitaIva: null, partitaIvaRaw: evil }]);
    const headerLine = csv.split('\n')[0];
    const dataLine = csv.split('\n')[1];
    const headerCells = splitCsvLine(headerLine);
    const rowCells = splitCsvLine(dataLine);
    check('row column count == header column count (no shift)', rowCells.length, headerCells.length);
    // The raw round-trips through the quote-aware splitter to the ORIGINAL value,
    // proving the CSV structure is intact and the payload was not smeared across
    // neighbouring cells.
    check('raw cell decodes back to a formula-neutralized value', rowCells[RAW_IDX], "'" + evil);
    checkTruthy('raw cell does NOT start a live formula (leading apostrophe guard)',
        !/^(=|\+|-|@)/.test(rowCells[RAW_IDX]));
}

// ─────────────────────────────────────────────────────────────────────────────
// (d) legacy record without partitaIvaRaw → raw cell empty, never "undefined";
//     multi-row column-count stability
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 5: (d) legacy rows + multi-row column stability');
    const businesses = [
        { googleMapsUrl: 'a', title: 'A' },                                   // legacy, no piva fields
        { googleMapsUrl: 'b', title: 'B', partitaIva: '12345678903' },        // validated
        { googleMapsUrl: 'c', title: 'C', partitaIva: null, partitaIvaRaw: '00000000000' }, // raw only
        { googleMapsUrl: 'd', title: 'D', partitaIva: null, partitaIvaRaw: 'IT 0123, "x"' } // raw with commas/quotes
    ];
    const csv = generateCSV(businesses);
    const lines = csv.split('\n');
    const headerCount = splitCsvLine(lines[0]).length;
    check('header + 4 rows', lines.length, 5);
    check('legacy row raw cell empty (not "undefined")', splitCsvLine(lines[1])[RAW_IDX], '');
    check('validated row raw cell empty', splitCsvLine(lines[2])[RAW_IDX], '');
    check('raw-only row surfaces grezzo', splitCsvLine(lines[3])[RAW_IDX], '00000000000');
    check('raw-with-commas decodes intact', splitCsvLine(lines[4])[RAW_IDX], 'IT 0123, "x"');
    for (let i = 1; i < lines.length; i++) {
        check(`row ${i} column count == ${headerCount}`, splitCsvLine(lines[i]).length, headerCount);
    }
}

console.log(`\n────────────────────────────────────────`);
console.log(`BUG-8: ${passed} passed, ${failed} failed`);
if (failed) {
    console.log('Failures:');
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
}
process.exit(0);

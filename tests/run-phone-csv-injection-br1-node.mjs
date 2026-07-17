/**
 * BR-1 🔴 — CSV cell safety: page-forgeable phone + quote-unsafe Excel wrapper.
 *
 * Run: node tests/run-phone-csv-injection-br1-node.mjs
 *
 * TWO defects, ONE class (F8 asymmetry, Position/Algorithm connascence):
 *
 *  (a) SOURCE — computeEnrichmentPatch (lib/enrichmentMerge.js:67) hole-fills
 *      `phone` from the detail-fetch payload with NO validity guard
 *      (`if (!cur.phone && f.phone) patch.phone = f.phone;`), while its sibling
 *      scalars rating/reviewCount ARE guarded (F8/BUG-2). The detail bridge is a
 *      declared page-forgeable MAIN-world surface (observer.js:540 relays raw),
 *      so a hostile `fields.phone` lands verbatim in the DB → the CSV Phone cell.
 *
 *  (b) MOUTH — formatPhoneForCsv (lib/phone-normalizer.js:111) and
 *      formatPartitaIvaForCsv (:133) build the Excel wrapper as
 *      `'"=""' + value + '"""'` WITHOUT doubling the value's internal quotes —
 *      the JSDoc says "internal quotes doubled" but the code never does it. A
 *      value containing a `"` closes the CSV field early → the following `,`
 *      becomes a delimiter → column-shift + a live `=cmd|…` formula cell.
 *
 * FIX: (a) mirror isValidPhone into the enrichment guard; (b) a single
 * quote-safe SSOT wrapper `formatExcelTextCsv` used by BOTH formatters.
 *
 * RED (pre-fix): the forged phone enters patch.phone; the hostile wrapper splits
 * into >1 CSV cell; the generateCSV row column-shifts. GREEN (post-fix): forged
 * phone dropped; hostile value stays ONE cell; row keeps the header column count.
 *
 * LAST-SYNCED: 2026-07-17 with phone-normalizer.js formatPhoneForCsv/
 *   formatPartitaIvaForCsv, enrichmentMerge.js computeEnrichmentPatch, and
 *   background/data-exporter.js generateCSV.
 */
globalThis.chrome = globalThis.chrome || { runtime: { getManifest: () => ({ version: '1.0.0-test', name: 'test' }) } };

const phoneNormalizer = await import('../lib/phone-normalizer.js');
const { computeEnrichmentPatch } = await import('../lib/enrichmentMerge.js');
const { generateCSV } = await import('../background/data-exporter.js');
const { formatPhoneForCsv, formatPartitaIvaForCsv, formatExcelTextCsv } = phoneNormalizer;

let passed = 0, failed = 0;
function check(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// RFC4180-ish single-record splitter (respects doubled quotes) — copied from
// run-rating-reviews-escape-f8b-node.mjs so a properly-escaped cell counts as ONE.
function splitCsvRow(row) {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < row.length; i++) {
        const c = row[i];
        if (inQ) {
            if (c === '"') {
                if (row[i + 1] === '"') { cur += '"'; i++; }
                else inQ = false;
            } else cur += c;
        } else {
            if (c === '"') inQ = true;
            else if (c === ',') { out.push(cur); cur = ''; }
            else cur += c;
        }
    }
    out.push(cur);
    return out;
}

const Q = '"';
// '+'-prefixed so normalizePhone returns it verbatim (phone-normalizer.js:29).
const FORGED_PHONE = '+39' + Q + ',=cmd|calc!A1,x';
const HOSTILE_PIVA = '0123' + Q + ',=cmd|calc!A1';

console.log('\n━━━ BR-1 (b): quote-safe Excel wrapper SSOT (formatExcelTextCsv) ━━━\n');

check('(b) formatExcelTextCsv is exported from phone-normalizer.js (the SSOT wrapper)',
    typeof formatExcelTextCsv === 'function');

const fmtExcel = typeof formatExcelTextCsv === 'function' ? formatExcelTextCsv : () => '__MISSING__';

check('(b) benign value keeps the documented Excel shape',
    fmtExcel('+393001234567') === '"=""+393001234567"""',
    `got ${JSON.stringify(fmtExcel('+393001234567'))}`);

{
    const cells = splitCsvRow(fmtExcel('a' + Q + 'b') + ',SENTINEL');
    check('(b) a value containing a double-quote stays ONE CSV cell (quotes doubled)',
        cells.length === 2 && cells[1] === 'SENTINEL',
        `got ${cells.length} cells: ${JSON.stringify(cells)}`);
}

console.log('\n━━━ BR-1 (b): formatPhoneForCsv / formatPartitaIvaForCsv are quote-safe ━━━\n');

{
    const cells = splitCsvRow(formatPhoneForCsv(FORGED_PHONE) + ',SENTINEL');
    check('(b) hostile phone → single Phone cell, SENTINEL not shifted (no column-shift)',
        cells.length === 2 && cells[1] === 'SENTINEL',
        `got ${cells.length} cells: ${JSON.stringify(cells)}`);
    check('(b) hostile phone does NOT expose a bare =cmd formula field',
        !cells.some(c => c === '=cmd|calc!A1'),
        `cells: ${JSON.stringify(cells)}`);
}
{
    const cells = splitCsvRow(formatPartitaIvaForCsv(HOSTILE_PIVA) + ',SENTINEL');
    check('(b) hostile P.IVA → single cell, SENTINEL not shifted',
        cells.length === 2 && cells[1] === 'SENTINEL',
        `got ${cells.length} cells: ${JSON.stringify(cells)}`);
}

console.log('\n━━━ BR-1 (b): benign values stay byte-identical (no regression) ━━━\n');

check('(b) benign phone unchanged (probe / e2e invariant)',
    formatPhoneForCsv('+39 334 288 7151') === '"=""+39 334 288 7151"""',
    `got ${JSON.stringify(formatPhoneForCsv('+39 334 288 7151'))}`);
check('(b) benign P.IVA unchanged (leading zero preserved)',
    formatPartitaIvaForCsv('01234567890') === '"=""01234567890"""',
    `got ${JSON.stringify(formatPartitaIvaForCsv('01234567890'))}`);

console.log('\n━━━ BR-1 (a): computeEnrichmentPatch phone guard (isValidPhone mirror) ━━━\n');

check('(a) forged bridge phone is DROPPED (not hole-filled)',
    computeEnrichmentPatch({}, { phone: FORGED_PHONE }).phone === undefined,
    `patch.phone = ${JSON.stringify(computeEnrichmentPatch({}, { phone: FORGED_PHONE }).phone)}`);
check('(a) a VALID enrichment landline still hole-fills an empty record',
    computeEnrichmentPatch({}, { phone: '+39 02 8645 3482' }).phone === '+39 02 8645 3482',
    `patch.phone = ${JSON.stringify(computeEnrichmentPatch({}, { phone: '+39 02 8645 3482' }).phone)}`);
check('(a) a VALID mobile still hole-fills',
    computeEnrichmentPatch({}, { phone: '+393401234567' }).phone === '+393401234567');
check('(a) an already-present phone is never overwritten (unchanged policy)',
    !('phone' in computeEnrichmentPatch({ phone: '02 1234567' }, { phone: '+393401234567' })));

console.log('\n━━━ BR-1 end-to-end: generateCSV export mouth is column-shift-safe ━━━\n');

const headerCols = splitCsvRow(generateCSV([]).split('\n')[0]).length;
{
    const rows = generateCSV([{
        title: 'Forged', googleMapsUrl: 'https://www.google.com/maps/place/f',
        phone: FORGED_PHONE,
    }]).split('\n').filter(l => l.length > 0);
    const cells = splitCsvRow(rows[1]);
    check(`(e2e) hostile b.phone row keeps the header column count (${headerCols})`,
        cells.length === headerCols,
        `got ${cells.length} cells`);
    check('(e2e) no cell is a bare =cmd formula (injection neutralised)',
        !cells.some(c => c === '=cmd|calc!A1'),
        `Phone cell = ${JSON.stringify(cells[2])}`);
}

console.log(`\n────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────`);
process.exit(failed === 0 ? 0 : 1);

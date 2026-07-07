/**
 * BUG-8 #8.1 / #8.3 (2026-07-07) — node runner: the REAL extraction/ingest path
 * must carry a rejected (checksum-invalid) P.IVA candidate all the way to the
 * "Partita IVA (Raw/Unvalidated)" CSV column (col 54).
 *
 * Why this test exists (rimanenze.md #8.3): the pre-existing BUG-8 test
 * (run-piva-raw-export-bug8-node.mjs) fabricates `{partitaIva:null,
 * partitaIvaRaw:'…'}` by hand and only proves "GIVEN a populated partitaIvaRaw,
 * the exporter shows it". Production NEVER reached that state: every real P.IVA
 * flows through extractPartitaIva() (lib/partitaIva.js), which returns
 * valid-or-null and DISCARDS the rejected candidate inside the function. The raw
 * field's only writer (lib/sanitize.js) sits on a path that never carries a
 * P.IVA (observer.js does not extract one). So col 54 was structurally always
 * empty and the silent loss BUG-8 was meant to close survived (#8.1, HIGH).
 *
 * This test drives the ACTUAL functions the extractors + ingest builder call —
 * extractPartitaIvaWithRaw() → buildBusinessUpdates() → merge → generateCSV() —
 * feeding a real invalid-checksum P.IVA and asserting the raw surfaces in col 54.
 * It FAILS before the #8.1 fix (extractPartitaIvaWithRaw does not exist and
 * buildBusinessUpdates never emits partitaIvaRaw) and passes after.
 *
 * Run: node tests/run-piva-raw-realpath-bug8-node.mjs
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const { extractPartitaIva, extractPartitaIvaWithRaw } = await import('../lib/partitaIva.js');
const { buildBusinessUpdates } = await import('../lib/businessUpdates.js');
const { validatePartitaIva } = await import('../lib/sanitize.js');
const dataExporter = (await import('../background/data-exporter.js')).default;
const { generateCSV } = dataExporter;

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; const m = `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`; failures.push(m); console.log(`  ❌ ${m}`); }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: truthy, got ${actual}`); console.log(`  ❌ ${label}: expected truthy, got ${actual}`); }
}
function splitCsvLine(line) {
    const cells = []; let cur = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQ) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else { inQ = false; } } else { cur += c; } }
        else { if (c === '"') { inQ = true; } else if (c === ',') { cells.push(cur); cur = ''; } else { cur += c; } }
    }
    cells.push(cur); return cells;
}

const RAW_IDX = 53;   // last CSV column (0-indexed): "Partita IVA (Raw/Unvalidated)"
const PIVA_IDX = 6;   // validated "Partita IVA"

// Realistic footer strings. INVALID = fails the Italian checksum (OCR/typo of a
// real number); VALID = passes it. We assert the checksum status up front so the
// fixtures can't silently drift into the wrong branch.
const INVALID_PIVA = '12345678901';   // last digit off by the checksum
const VALID_PIVA = '12345678903';

console.log('\n=== BUG-8 #8.1/#8.3: rejected raw P.IVA survives the REAL extraction/ingest path ===\n');

console.log('Fixture sanity: checksum verdicts');
check('INVALID_PIVA fails the checksum', validatePartitaIva(INVALID_PIVA), false);
check('VALID_PIVA passes the checksum', validatePartitaIva(VALID_PIVA), true);

// ── Stage 1: extraction SSOT surfaces the rejected candidate ──────────────────
{
    console.log('\nStage 1: extractPartitaIvaWithRaw() surfaces the rejected candidate');
    const footerInvalid = `Contatti — email info@example.it — P.IVA ${INVALID_PIVA} — tutti i diritti riservati`;
    const r1 = extractPartitaIvaWithRaw(footerInvalid);
    check('invalid → partitaIva null', r1.partitaIva, null);
    check('invalid → partitaIvaRaw carries the grezzo', r1.partitaIvaRaw, INVALID_PIVA);

    const footerValid = `P.IVA ${VALID_PIVA}`;
    const r2 = extractPartitaIvaWithRaw(footerValid);
    check('valid → partitaIva returned', r2.partitaIva, VALID_PIVA);
    check('valid → partitaIvaRaw null (no noise when validated)', r2.partitaIvaRaw, null);

    // Backward-compat: the thin wrapper must behave byte-identically to before.
    check('extractPartitaIva() wrapper still returns valid', extractPartitaIva(footerValid), VALID_PIVA);
    check('extractPartitaIva() wrapper still returns null on invalid', extractPartitaIva(footerInvalid), null);
    check('extractPartitaIva() null-safe on non-string', extractPartitaIva(null), null);
    check('extractPartitaIvaWithRaw() null-safe on non-string', extractPartitaIvaWithRaw(null), { partitaIva: null, partitaIvaRaw: null });
}

// ── Stage 2: ingest builder propagates the raw into the DB patch ──────────────
{
    console.log('\nStage 2: buildBusinessUpdates() propagates partitaIvaRaw');
    const invalidTax = extractPartitaIvaWithRaw(`P.IVA ${INVALID_PIVA}`);
    const uInvalid = buildBusinessUpdates({ emailList: [], italianTaxCodes: invalidTax, scrapedFrom: 'homepage' });
    check('invalid run → patch.partitaIvaRaw = grezzo', uInvalid.partitaIvaRaw, INVALID_PIVA);
    check('invalid run → patch does NOT write a (null) partitaIva key', 'partitaIva' in uInvalid, false);

    const validTax = extractPartitaIvaWithRaw(`P.IVA ${VALID_PIVA}`);
    const uValid = buildBusinessUpdates({ emailList: [], italianTaxCodes: validTax, scrapedFrom: 'homepage' });
    check('valid run → patch.partitaIva set', uValid.partitaIva, VALID_PIVA);
    check('valid run → patch clears partitaIvaRaw (validated supersedes)', uValid.partitaIvaRaw, null);
}

// ── Stage 3: end-to-end — merged record exports the raw in col 54 ─────────────
{
    console.log('\nStage 3: merge → generateCSV surfaces the raw in col 54');
    const stored = { googleMapsUrl: 'https://maps.google.com/?cid=1', title: 'Bar Tipo', website: 'https://example.it' };
    const invalidTax = extractPartitaIvaWithRaw(`P.IVA ${INVALID_PIVA}`);
    const patch = buildBusinessUpdates({ emailList: ['info@example.it'], italianTaxCodes: invalidTax, scrapedFrom: 'homepage' });
    const merged = { ...stored, ...patch };   // updateBusinessMerge does {...current, ...patch}

    const csv = generateCSV([merged]);
    const row = splitCsvLine(csv.split('\n')[1]);
    check('validated Partita IVA cell empty (checksum failed)', row[PIVA_IDX], '');
    check('raw cell (col 54) carries the rejected candidate', row[RAW_IDX], INVALID_PIVA);
    checkTruthy('grezzo present in the CSV text', csv.includes(INVALID_PIVA));

    // Contrast: a valid P.IVA through the same path leaves col 54 empty.
    const validTax = extractPartitaIvaWithRaw(`P.IVA ${VALID_PIVA}`);
    const patchV = buildBusinessUpdates({ emailList: [], italianTaxCodes: validTax, scrapedFrom: 'homepage' });
    const mergedV = { ...stored, ...patchV };
    const rowV = splitCsvLine(generateCSV([mergedV]).split('\n')[1]);
    check('valid path → raw col empty', rowV[RAW_IDX], '');
}

console.log(`\n────────────────────────────────────────`);
console.log(`BUG-8 #8.1/#8.3: ${passed} passed, ${failed} failed`);
if (failed) { console.log('Failures:'); for (const f of failures) console.log(`  - ${f}`); process.exit(1); }
process.exit(0);

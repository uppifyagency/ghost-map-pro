/**
 * F8-b — escapeCsv the Rating and Reviews cells (close the vector at the MOUTH).
 *
 * Run: node tests/run-rating-reviews-escape-f8b-node.mjs
 *
 * CONTEXT (residuo #3.2 / F8): F8 closed the SOURCE with a numeric type-guard in
 * lib/enrichmentMerge.js, so the detail-fetcher can only feed a NUMBER into
 * `rating`/`reviews`. But the CSV writer emitted those two cells RAW
 * (`b.rating || ''`, `b.reviews || ''`) — the ONLY two data cells that skipped
 * `escapeCsv`, unlike every neighbour. A single legacy/forged record carrying a
 * STRING like "4,4" (Italian decimal) would splice an extra comma into the row
 * → column-shift: every field after Reviews lands in the wrong column, silently
 * corrupting the export.
 *
 * FIX: wrap both cells with escapeCsv(...). escapeCsv is a no-op on a valid
 * numeric value (String(4.7)==="4.7", String(55)==="55", neither has a
 * dangerous prefix nor a comma), so the CURRENT numeric export stays
 * byte-identical; a hostile "4,4" becomes the single quoted cell "4,4" and the
 * row keeps its exact column count.
 *
 * RED (pre-fix): the hostile-string row has ONE MORE field than the header
 *   (column-shift) → fails. GREEN (post-fix): field count matches the header.
 *
 * LAST-SYNCED: 2026-07-07 with background/data-exporter.js generateCSV
 *   Rating/Reviews cells.
 */

const { generateCSV } = await import('../background/data-exporter.js');

let passed = 0, failed = 0;
function check(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// RFC4180-ish single-record field splitter: respects double-quoted fields so a
// legitimately-quoted cell containing a comma counts as ONE field (which is
// exactly what escapeCsv produces). A raw unquoted "4,4" therefore reads as TWO
// fields → the column-shift the fix must prevent.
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

const headerCols = splitCsvRow(generateCSV([]).split('\n')[0]).length;
console.log(`\n━━━ F8-b: Rating/Reviews escaped at the CSV mouth (header=${headerCols} cols) ━━━\n`);

const RATING_IDX = 9;   // Title,Category,Phone,Website,Email,ScrapeStatus,P.IVA,C.F.,OpeningHours,Rating
const REVIEWS_IDX = 10; // ...,Reviews

// ── (1) HOSTILE STRING: a legacy/forged "4,4" must NOT shift columns ──
{
    const rows = generateCSV([{
        title: 'Hostile', googleMapsUrl: 'https://www.google.com/maps/place/h',
        rating: '4,4', reviews: '1,234',
    }]).split('\n').filter(l => l.length > 0);
    const dataRow = rows[1];
    const cells = splitCsvRow(dataRow);
    check('(1) hostile rating="4,4" + reviews="1,234" → row keeps the header column count (no shift)',
        cells.length === headerCols,
        `got ${cells.length} cells, expected ${headerCols}`);
    check('(1) the hostile "4,4" survives as a SINGLE Rating cell',
        cells[RATING_IDX] === '4,4',
        `Rating cell = ${JSON.stringify(cells[RATING_IDX])}`);
    check('(1) the hostile "1,234" survives as a SINGLE Reviews cell',
        cells[REVIEWS_IDX] === '1,234',
        `Reviews cell = ${JSON.stringify(cells[REVIEWS_IDX])}`);
}

// ── (2) VALID NUMBERS: must stay byte-identical (no regression on real export) ──
{
    const rows = generateCSV([{
        title: 'Numeric', googleMapsUrl: 'https://www.google.com/maps/place/n',
        rating: 4.7, reviews: 55,
    }]).split('\n').filter(l => l.length > 0);
    const cells = splitCsvRow(rows[1]);
    check('(2) numeric rating 4.7 emits exactly "4.7" (unchanged)',
        cells[RATING_IDX] === '4.7', `got ${JSON.stringify(cells[RATING_IDX])}`);
    check('(2) numeric reviews 55 emits exactly "55" (unchanged)',
        cells[REVIEWS_IDX] === '55', `got ${JSON.stringify(cells[REVIEWS_IDX])}`);
    check('(2) numeric row keeps the header column count',
        cells.length === headerCols, `got ${cells.length}`);
}

// ── (3) EMPTY / ABSENT: the empty fallback is preserved ──
{
    const rows = generateCSV([{
        title: 'Empty', googleMapsUrl: 'https://www.google.com/maps/place/e',
    }]).split('\n').filter(l => l.length > 0);
    const cells = splitCsvRow(rows[1]);
    check('(3) absent rating → empty Rating cell', cells[RATING_IDX] === '', `got ${JSON.stringify(cells[RATING_IDX])}`);
    check('(3) absent reviews → empty Reviews cell', cells[REVIEWS_IDX] === '', `got ${JSON.stringify(cells[REVIEWS_IDX])}`);
}

for (const reviews of [0, 17]) {
    const row = generateCSV([{ title: 'Count', reviews }]).split('\n')[1];
    check(`BH33 numeric reviews=${reviews} survives export`, splitCsvRow(row)[REVIEWS_IDX] === String(reviews));
}

// ── (4) FORMULA-INJECTION: a "=cmd" string must be neutralised (F8 defense-in-depth) ──
{
    const rows = generateCSV([{
        title: 'Inject', googleMapsUrl: 'https://www.google.com/maps/place/i',
        rating: '=1+1', reviews: '@SUM(A1)',
    }]).split('\n').filter(l => l.length > 0);
    const cells = splitCsvRow(rows[1]);
    check('(4) formula rating "=1+1" is prefixed with a quote guard',
        cells[RATING_IDX].startsWith("'"), `got ${JSON.stringify(cells[RATING_IDX])}`);
    check('(4) formula reviews "@SUM(A1)" is prefixed with a quote guard',
        cells[REVIEWS_IDX].startsWith("'"), `got ${JSON.stringify(cells[REVIEWS_IDX])}`);
    check('(4) formula row keeps the header column count',
        cells.length === headerCols, `got ${cells.length}`);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed === 0 ? 0 : 1);

/**
 * R-DETAIL (2026-05-05) — node smoke runner for generateCSV with the 6 new
 * CSV-only deep-extraction fields.
 * Run: node tests/run-r-detail-csv-node.mjs
 *
 * Goals:
 *   1. Headers contain the 6 new columns in the documented order.
 *   2. Existing column positions are preserved (regression guard).
 *   3. Values are correctly serialized (themes pipe-separated, distribution
 *      star-prefixed pipe-separated).
 *   4. Empty/missing fields produce empty CSV cells, not "undefined".
 *   5. Formula-injection prevention applies to new fields.
 *   6. Special characters (commas, quotes, newlines) get escaped.
 *   7. Row count + column count are stable across rows.
 */

// chrome.runtime stub for config.js
globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const dataExporter = (await import('../background/data-exporter.js')).default;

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

console.log('\n=== R-DETAIL: generateCSV with 6 new columns ===\n');

// ─────────────────────────────────────────────────────────────────────────────
// Test 1 — Headers contain all 6 new columns at the END, in documented order
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('Test 1: header presence + order');
    const csv = dataExporter.generateCSV([{ googleMapsUrl: 'x' }]);
    const headerLine = csv.split('\n')[0];
    const headers = headerLine.split(',');

    // Existing columns still in their original positions (regression guard).
    check('col[0] = Title', headers[0], 'Title');
    check('col[1] = Category', headers[1], 'Category');
    check('col[16] = Google Maps URL', headers[16], 'Google Maps URL');
    check('col[17] = Scraped At', headers[17], 'Scraped At');

    // New columns appended in this exact order
    check('col[18] = Place ID', headers[18], 'Place ID');
    check('col[19] = Description', headers[19], 'Description');
    check('col[20] = Claim Status', headers[20], 'Claim Status');
    check('col[21] = Last Updated By Owner', headers[21], 'Last Updated By Owner');
    check('col[22] = Review Distribution', headers[22], 'Review Distribution');
    check('col[23] = Review Themes', headers[23], 'Review Themes');
    // Count guard: CORE(18) + R-DETAIL(6) + R-STATE-FULL(25) + Comune(1) + Address(Formatted)(1)
    //            + area-search radius(2: Distance From Center, Out Of Radius) = 53,
    //            + BUG-8 raw P.IVA column(1: Partita IVA (Raw/Unvalidated)) = 54,
    //            + W2 order-online/creditCards(3: Order Online URL, Order Online Source, Credit Cards) = 57.
    // Was stale at 24 (never bumped when R-STATE-FULL landed); 51 → 53 (2026-05-28 radius columns);
    // 53 → 54 (2026-07-07 BUG-8 raw-P.IVA column, appended at END — no index shift);
    // 54 → 57 (2026-07-22 W2 gosom-hardening, appended at END — no index shift).
    check('header column count = 57', headers.length, 57);
    // Raw-P.IVA is no longer last (W2 appended 3 columns after it) but keeps its
    // stable index; Credit Cards is now the tail.
    check('raw-P.IVA column keeps its stable index (4th from end)', headers[headers.length - 4], 'Partita IVA (Raw/Unvalidated)');
    check('last column = Credit Cards (W2 tail)', headers[headers.length - 1], 'Credit Cards');
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 2 — Full row with all new fields populated
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 2: full row serialization');
    const businesses = [{
        googleMapsUrl: 'https://www.google.com/maps/place/Antica',
        title: 'Antica Pizzeria Fiorentina',
        rating: 4.4,
        reviews: 1537,
        placeId: '0x4786c41bb9e249fb:0x94df58be86ed5a88',
        description: 'Piatti classici toscani, bistecche fiorentine e pizza sottile al trancio.',
        claimStatus: 'claimed',
        lastUpdatedByOwner: '6 giorni fa',
        reviewDistribution: { 5: 953, 4: 397, 3: 100, 2: 41, 1: 46 },
        reviewThemes: [
            { theme: 'pizza al trancio', count: 187 },
            { theme: 'croccante', count: 34 },
            { theme: 'storica', count: 16 }
        ]
    }];
    const csv = dataExporter.generateCSV(businesses);
    const lines = csv.split('\n');
    check('row count = 2 (header + 1 row)', lines.length, 2);

    const dataLine = lines[1];
    checkTruthy('contains placeId', dataLine.includes('0x4786c41bb9e249fb:0x94df58be86ed5a88'));
    checkTruthy('contains description (escaped quotes)', dataLine.includes('Piatti classici toscani'));
    checkTruthy('contains claimStatus', dataLine.includes('claimed'));
    checkTruthy('contains lastUpdatedByOwner', dataLine.includes('6 giorni fa'));
    checkTruthy('contains review distribution serialization', dataLine.includes('5★:953|4★:397|3★:100|2★:41|1★:46'));
    checkTruthy('contains review themes serialization', dataLine.includes('pizza al trancio: 187'));
    checkTruthy('themes joined with | separator', dataLine.includes('pizza al trancio: 187 | croccante: 34'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 3 — Missing/null new fields produce empty cells, no "undefined"
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 3: missing fields → empty cells');
    const csv = dataExporter.generateCSV([{
        googleMapsUrl: 'x',
        title: 'No Detail Place'
    }]);
    checkTruthy('CSV does not leak undefined', !csv.includes('undefined'));
    checkTruthy('CSV does not leak [object Object]', !csv.includes('[object Object]'));
    // 23 commas = 24 columns (header) and same on data row
    const lines = csv.split('\n');
    const headerCommas = (lines[0].match(/,/g) || []).length;
    const dataCommas = (lines[1].match(/,/g) || []).length;
    check('column count parity', dataCommas, headerCommas);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 4 — Formula injection prevention on new fields
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 4: formula-injection prevention');
    const businesses = [{
        googleMapsUrl: 'x',
        placeId: '=SUM(1+1)',
        description: '+cmd|/C calc',
        claimStatus: '@DANGEROUS',
        lastUpdatedByOwner: '-1+SUM(A1:A10)'
    }];
    const csv = dataExporter.generateCSV(businesses);
    checkTruthy('placeId =SUM escaped', csv.includes("'=SUM(1+1)"));
    checkTruthy('description +cmd escaped', csv.includes("'+cmd|/C calc"));
    checkTruthy('claimStatus @ escaped', csv.includes("'@DANGEROUS"));
    checkTruthy('lastUpdated - escaped', csv.includes("'-1+SUM(A1:A10)"));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 5 — Special characters in description/themes (commas, quotes, newlines)
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 5: special character escaping');
    const businesses = [{
        googleMapsUrl: 'x',
        description: 'Pizza, burger, "best in town"\nwith newline',
        reviewThemes: [
            { theme: 'pizza, with comma', count: 50 },
            { theme: 'has "quotes"', count: 30 }
        ]
    }];
    const csv = dataExporter.generateCSV(businesses);
    // Commas inside the description must be enclosed in double-quotes
    checkTruthy('description with comma is quote-wrapped', /"[^"]*Pizza, burger/.test(csv));
    // Themes pipe sanitization: a theme containing | should be sanitized to / per our serializer
    const businesses2 = [{
        googleMapsUrl: 'x',
        reviewThemes: [{ theme: 'has|pipe', count: 1 }]
    }];
    const csv2 = dataExporter.generateCSV(businesses2);
    checkTruthy('pipe in theme is sanitized to /', csv2.includes('has/pipe: 1'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 6 — reviewDistribution always emits all 5 buckets (zeros included)
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 6: distribution serialization completeness');
    // Partial distribution (only 5★ populated)
    const csv = dataExporter.generateCSV([{
        googleMapsUrl: 'x',
        reviewDistribution: { 5: 100 }
    }]);
    checkTruthy('all 5 buckets present', csv.includes('5★:100|4★:0|3★:0|2★:0|1★:0'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 7 — Empty themes/distribution → empty cell, not "[]" or "{}"
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 7: empty arrays/objects → empty cells');
    const csv = dataExporter.generateCSV([{
        googleMapsUrl: 'x',
        title: 'Test',
        reviewThemes: [],
        reviewDistribution: null
    }]);
    checkTruthy('no [] in CSV', !csv.includes('[]'));
    checkTruthy('no {} in CSV', !csv.includes('{}'));
    checkTruthy('no "null" string', !/,\s*null\s*,/i.test(csv));
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 8 — Multi-row stability
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 8: multi-row column count stability');
    const businesses = [
        { googleMapsUrl: 'a', title: 'A', placeId: 'pid_a' },
        { googleMapsUrl: 'b', title: 'B', description: 'desc B', claimStatus: 'unclaimed' },
        { googleMapsUrl: 'c', title: 'C', reviewThemes: [{ theme: 'x', count: 1 }] },
        { googleMapsUrl: 'd', title: 'D' }
    ];
    const csv = dataExporter.generateCSV(businesses);
    const lines = csv.split('\n');
    check('header + 4 rows', lines.length, 5);
    const firstRowCols = lines[0].split(',').length;
    for (let i = 1; i < lines.length; i++) {
        // We need to count COLUMNS, not commas — but a quote-aware splitter is overkill here.
        // Quick proxy: count top-level commas (ignoring those inside quoted fields).
        const cols = countTopLevelCommas(lines[i]) + 1;
        check(`row ${i} column count`, cols, firstRowCols);
    }
}

function countTopLevelCommas(line) {
    let count = 0, inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') inQ = !inQ;
        else if (c === ',' && !inQ) count++;
    }
    return count;
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 9 — claimStatus values: only 3 valid forms
// ─────────────────────────────────────────────────────────────────────────────
{
    console.log('\nTest 9: claimStatus valid values');
    for (const status of ['claimed', 'unclaimed', 'unknown']) {
        const csv = dataExporter.generateCSV([{ googleMapsUrl: 'x', claimStatus: status }]);
        checkTruthy(`claimStatus="${status}" appears in CSV`, csv.includes(status));
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Summary
// ─────────────────────────────────────────────────────────────────────────────
console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) {
    console.log('Failures:');
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
}
process.exit(0);

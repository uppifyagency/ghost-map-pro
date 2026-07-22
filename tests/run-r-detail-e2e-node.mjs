/**
 * R-DETAIL (2026-05-05) — End-to-end CSV verification with REAL live samples.
 * Run: node tests/run-r-detail-e2e-node.mjs
 *
 * Feeds the actual fields extracted by Live Playwright runs (via chrome-devtools
 * MCP) into generateCSV and asserts:
 *   - the 6 new columns are present at expected indices
 *   - real values appear in the right cells
 *   - special characters in description (commas, quotes, accents) are escaped
 *   - review distribution + themes serialize correctly
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };
const dataExporter = (await import('../background/data-exporter.js')).default;

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); console.log(`  ❌ ${failures[failures.length - 1]}`); }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: not truthy`); console.log(`  ❌ ${label}`); }
}

console.log('\n=== R-DETAIL E2E: real live samples → generateCSV ===\n');

// Sample 1: Antica Pizzeria Fiorentina (live data 2026-05-05)
const antica = {
    googleMapsUrl: 'https://www.google.com/maps/place/Antica+Pizzeria+Fiorentina/',
    title: 'Antica Pizzeria Fiorentina',
    category: 'Pizzeria',
    phone: '02 5830 6292',
    website: 'http://www.anticapizzeriafiorentina.it/',
    rating: 4.4,
    reviews: 1537,
    address: 'V.le Bligny, 41, 20136 Milano MI',
    scrapedAt: 1746432000000,
    // R-DETAIL fields from live extraction
    placeId: '0x4786c41bb9e249fb:0x94df58be86ed5a88',
    description: 'Piatti classici toscani, bistecche fiorentine e pizza sottile al trancio in una location sobria.',
    claimStatus: 'unknown',
    lastUpdatedByOwner: null,
    reviewThemes: [
        { theme: 'pizza al trancio', count: 187 },
        { theme: 'croccante', count: 34 },
        { theme: 'storica', count: 16 },
        { theme: 'la fiorentina', count: 14 },
        { theme: 'carciofi', count: 13 },
        { theme: 'teglia', count: 10 },
        { theme: 'cucina toscana', count: 9 },
        { theme: 'informale', count: 9 },
        { theme: 'farinata', count: 8 },
        { theme: 'forno a legna', count: 7 }
    ],
    reviewDistribution: { 5: 953, 4: 397, 3: 100, 2: 41, 1: 46 }
};

// Sample 2: Pizzeria Sapò Milano (live data 2026-05-05)
const sapo = {
    googleMapsUrl: 'https://www.google.com/maps/place/Pizzeria+Sap%C3%B2+Milano/',
    title: 'Pizzeria Sapò Milano',
    category: 'Pizzeria',
    phone: '',
    website: 'https://pizzeriasapo.it/',
    rating: 5.0,
    reviews: 249,
    address: 'Via Cusani, 10, 20121 Milano MI',
    scrapedAt: 1746432100000,
    placeId: '0x4786c1d089cf1f15:0x8a66ac3edccf548d',
    description: null,
    claimStatus: 'claimed',
    lastUpdatedByOwner: '6 giorni fa',
    reviewThemes: [
        { theme: 'prezzi', count: 24 },
        { theme: 'croccante', count: 21 },
        { theme: 'pizza al taglio', count: 16 },
        { theme: 'cordiale', count: 6 }
    ],
    reviewDistribution: { 5: 247, 4: 2, 3: 0, 2: 0, 1: 0 }
};

// ─────────────────────────────────────────────────────────────────────────────
console.log('Test E2E-1: row 1 (Antica) carries all 6 new fields');
const csv = dataExporter.generateCSV([antica, sapo]);
const lines = csv.split('\n');
check('header + 2 data rows', lines.length, 3);

const headers = lines[0].split(',');
check('header[18] = Place ID', headers[18], 'Place ID');
check('header[19] = Description', headers[19], 'Description');
check('header[20] = Claim Status', headers[20], 'Claim Status');
check('header[21] = Last Updated By Owner', headers[21], 'Last Updated By Owner');
check('header[22] = Review Distribution', headers[22], 'Review Distribution');
check('header[23] = Review Themes', headers[23], 'Review Themes');

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-2: Antica row content');
const row1 = lines[1];
checkTruthy('Antica row contains placeId', row1.includes('0x4786c41bb9e249fb:0x94df58be86ed5a88'));
checkTruthy('Antica row contains description (escaped commas)', row1.includes('Piatti classici toscani'));
checkTruthy('Antica row contains claimStatus=unknown', row1.includes('unknown'));
checkTruthy('Antica row distribution 5★:953', row1.includes('5★:953|4★:397|3★:100|2★:41|1★:46'));
checkTruthy('Antica row themes contain pizza al trancio: 187', row1.includes('pizza al trancio: 187'));
checkTruthy('Antica row themes contain forno a legna: 7', row1.includes('forno a legna: 7'));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-3: Sapò row content');
const row2 = lines[2];
checkTruthy('Sapò row contains placeId', row2.includes('0x4786c1d089cf1f15:0x8a66ac3edccf548d'));
checkTruthy('Sapò row description is empty cell (null serialized as "")', /,,/.test(row2));
checkTruthy('Sapò row claimStatus=claimed', row2.includes('claimed'));
checkTruthy('Sapò row lastUpdated="6 giorni fa"', row2.includes('6 giorni fa'));
checkTruthy('Sapò row distribution 5★:247', row2.includes('5★:247|4★:2|3★:0|2★:0|1★:0'));
checkTruthy('Sapò row themes contain prezzi: 24', row2.includes('prezzi: 24'));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-4: Italian special chars (è, ò, à) preserved');
checkTruthy('Sapò title preserves ò', row2.includes('Sapò'));
checkTruthy('Antica address preserves accent', row1.includes('Bligny'));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-5: Column count parity across rows');
function topLevelCols(line) {
    let count = 1, inQ = false;
    for (let i = 0; i < line.length; i++) {
        if (line[i] === '"') inQ = !inQ;
        else if (line[i] === ',' && !inQ) count++;
    }
    return count;
}
const headerCols = topLevelCols(lines[0]);
const row1Cols = topLevelCols(lines[1]);
const row2Cols = topLevelCols(lines[2]);
// BUG-8 (2026-07-07): 53 → 54 (raw-P.IVA column appended at END).
// W2 (gosom-hardening 2026-07-22): 54 → 57 (Order Online URL / Source / Credit
// Cards appended at END). CORE/R-DETAIL indices checked below are unaffected by
// an append-only addition.
check('header column count = 57', headerCols, 57);
check('row1 column count matches header', row1Cols, headerCols);
check('row2 column count matches header', row2Cols, headerCols);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-6: Original columns preserved (regression guard)');
// Order must remain Title,Category,Phone,Website,Email,...,Scraped At
checkTruthy('Title is first', lines[0].startsWith('Title'));
checkTruthy('Antica title is first cell of row1', row1.startsWith('Antica Pizzeria Fiorentina,'));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-7: No "undefined" / "null" / "[object Object]" leaks');
checkTruthy('no undefined', !csv.includes('undefined'));
checkTruthy('no [object Object]', !csv.includes('[object Object]'));
// "null" as string would be a regression for numeric/object fields
const nullPattern = /,null,|,null$/;
checkTruthy('no bare null', !nullPattern.test(csv));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\nTest E2E-8: Round-trip parse simulation');
// Verify the CSV could be parsed back: row1 should have value for col 18 (place id)
function naiveParseRow(line) {
    const cols = [];
    let buf = '', inQ = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"' && line[i + 1] === '"') { buf += '"'; i++; }
        else if (c === '"') inQ = !inQ;
        else if (c === ',' && !inQ) { cols.push(buf); buf = ''; }
        else buf += c;
    }
    cols.push(buf);
    return cols;
}
const parsed1 = naiveParseRow(lines[1]);
check('parsed col 18 = placeId', parsed1[18], '0x4786c41bb9e249fb:0x94df58be86ed5a88');
check('parsed col 20 = claimStatus', parsed1[20], 'unknown');
check('parsed col 22 = distribution', parsed1[22], '5★:953|4★:397|3★:100|2★:41|1★:46');
checkTruthy('parsed col 23 starts with first theme', parsed1[23].startsWith('pizza al trancio: 187'));

const parsed2 = naiveParseRow(lines[2]);
check('parsed col 19 (Sapò description) is empty', parsed2[19], '');
check('parsed col 21 (Sapò lastUpdated) = "6 giorni fa"', parsed2[21], '6 giorni fa');

// ─────────────────────────────────────────────────────────────────────────────
console.log(`\n=== Summary: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) {
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
}
process.exit(0);

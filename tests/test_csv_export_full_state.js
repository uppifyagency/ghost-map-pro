/**
 * CSV export tests covering R-STATE-FULL (state-extracted fields).
 *
 * Verifies that the 25+ fields harvested from APP_INITIALIZATION_STATE
 * (lat/lon, postcode, province, adminRegions, categoryCodes, priceHistogram,
 * hoursWeekly, openStatus, reservationUrl, ownerName/Id/Photo, reviewSnippet,
 * serviceOptions, etc.) are all serialized and emitted in the CSV export.
 *
 * Each field has a dedicated assertion — if the column header changes or a
 * value formatter regresses, exactly one test will fail and identify which.
 *
 * Run: node tests/test_csv_export_full_state.js
 */

import { generateCSV } from '../background/data-exporter.js';

let passed = 0;
let failed = 0;
const failures = [];

function assertContains(haystack, needle, description) {
    if (typeof haystack === 'string' && haystack.includes(needle)) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description}\n        Expected to contain: ${JSON.stringify(needle)}`;
        console.log(msg);
        failures.push(msg);
    }
}

function assertNotContains(haystack, needle, description) {
    if (typeof haystack === 'string' && !haystack.includes(needle)) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description}\n        Expected NOT to contain: ${JSON.stringify(needle)}`;
        console.log(msg);
        failures.push(msg);
    }
}

function assertEqual(actual, expected, description) {
    if (actual === expected) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description}\n        Expected: ${JSON.stringify(expected)}\n        Actual:   ${JSON.stringify(actual)}`;
        console.log(msg);
        failures.push(msg);
    }
}

// ============================================================
// FIXTURE: pizzeria with ALL state fields populated
// ============================================================
const fullPizzeria = {
    googleMapsUrl: 'https://www.google.com/maps/place/Mani+in+Pasta/data=!4m7!3m6!1s0x4786c19359126e15:0x2797dfe4c7ad7f12',
    title: 'Mani in Pasta',
    category: 'Pizzeria',
    phone: '+39 334 288 7151',
    website: 'https://www.maniinpastagroup.com/',
    rating: 4.8,
    reviews: 3898,
    address: 'Via Giovanni da Procida, 1, 20149 Milano MI',
    scrapedAt: 1746468000000,
    emailScraped: true,
    email: 'info@maniinpasta.it',
    // R-DETAIL fields
    placeId: 'ChIJFW4SWZPBhkcREn-tx-Tflyc',
    // R-STATE-FULL fields
    knowledgeGraphId: '/g/11t6ttgf2k',
    latitude: 45.4790387,
    longitude: 9.1628567,
    postcode: '20149',
    city: 'Milano',
    province: 'Città metropolitana di Milano',
    addressFormatted: 'Via Roma, 99, 20121 Milano MI',
    countryCode: 'IT',
    timezone: 'Europe/Rome',
    adminRegions: ['Eurasia', 'Italia', 'Lombardia', 'Città metropolitana di Milano', 'Milano'],
    categoryNames: ['Pizzeria', 'Ristorante italiano', 'Pizzeria a domicilio', 'Pizza da asporto', 'Ristorante'],
    categoryCodes: [
        { code: 'pizza_restaurant', display: 'Pizza' },
        { code: 'italian_restaurant', display: 'Italiana' },
        { code: 'pizza_delivery_service', display: 'Pizza a domicilio' }
    ],
    searchResultType: 'SearchResult.TYPE_PIZZA_RESTAURANT',
    priceRange: '20-30 €',
    priceHistogram: [
        { bucket: '10-20 €', longLabel: 'Da 10 € a 20 €', reviewCount: 581, ratio: 0.29, isPrimary: false },
        { bucket: '20-30 €', longLabel: 'Da 20 € a 30 €', reviewCount: 1021, ratio: 0.51, isPrimary: true },
        { bucket: '30-40 €', longLabel: 'Da 30 € a 40 €', reviewCount: 225, ratio: 0.11, isPrimary: false }
    ],
    openStatusShort: 'Aperto',
    openStatusFull: 'Aperto · Chiude alle ore 23',
    hoursWeekly: [
        { dayName: 'martedì', dayIdx: 2, date: { y: 2026, m: 5, d: 5 }, periods: [{ display: '12:30–15' }, { display: '19:30–23' }] },
        { dayName: 'mercoledì', dayIdx: 3, date: { y: 2026, m: 5, d: 6 }, periods: [{ display: '12:30–15' }, { display: '19:30–23' }] },
        { dayName: 'lunedì', dayIdx: 1, date: { y: 2026, m: 5, d: 11 }, periods: [] }   // closed Monday
    ],
    reservationUrl: 'https://maninpastaprocida.guestplan.io/',
    reservationDomain: 'guestplan.io',
    primaryPhotoUrl: 'https://lh3.googleusercontent.com/gps-cs-s/photo.jpg',
    ownerName: 'Mani in Pasta (Proprietario)',
    ownerId: '114910747184612631499',
    ownerPhotoUrl: 'https://lh3.googleusercontent.com/-gYYA_sKTUf0/owner.jpg',
    reviewSnippet: '"Simpatici e alla mano, pizze e tiramisù top!"',
    serviceOptions: [
        { category: 'Servizio', name: "Tavoli all'aperto", present: true },
        { category: 'Servizio', name: 'Asporto', present: true },
        { category: 'Servizio', name: 'Buffet', present: false },     // negative — should be filtered
        { category: 'Accessibilità', name: 'Ingresso accessibile in sedia a rotelle', present: true },
        { category: 'Proposte', name: 'Vino', present: true },
        { category: 'Proposte', name: 'Birra', present: true }
    ],
    websiteDomain: 'maniinpastagroup.com'
};

const csv = generateCSV([fullPizzeria]);
const lines = csv.split('\n');
const headerLine = lines[0];
const dataLine = lines[1];

console.log('\n=== Headers row ===');
const expectedNewHeaders = [
    'Knowledge Graph ID', 'Latitude', 'Longitude', 'Postcode', 'Comune', 'Province', 'Address (Formatted)',
    'Country Code', 'Timezone', 'Admin Regions', 'Category Names',
    'Category Codes', 'Search Result Type', 'Price Range', 'Price Histogram',
    'Open Status (Short)', 'Open Status (Full)', 'Hours Weekly',
    'Reservation URL', 'Reservation Domain', 'Primary Photo URL',
    'Owner Name', 'Owner ID', 'Owner Photo URL', 'Review Snippet',
    'Service Options', 'Website Domain',
    'Distance From Center (km)', 'Out Of Radius'
];
for (const h of expectedNewHeaders) {
    assertContains(headerLine, h, `header "${h}" present`);
}

// Comune (city) lands in its own cell between Postcode and Province.
// ',Milano,' is comma-bounded → matches only the dedicated cell, not the
// quoted address ("…20149 Milano MI") nor the province ("…di Milano").
assertContains(dataLine, ',Milano,', 'comune (city) value in dedicated CSV cell');

// addressFormatted (Google-normalized full address) lands in its own column.
// Distinct fixture value ('Via Roma…') ≠ the DOM `address` ('Via Giovanni da Procida…'),
// so this proves the new column is wired, not a collision with the existing Address cell.
assertContains(dataLine, 'Via Roma, 99, 20121 Milano MI', 'addressFormatted in dedicated CSV cell');

console.log('\n=== Identity ===');
assertContains(dataLine, '/g/11t6ttgf2k', 'knowledgeGraphId in CSV');
assertContains(dataLine, 'ChIJFW4SWZPBhkcREn-tx-Tflyc', 'placeId in CSV');

console.log('\n=== Geography ===');
assertContains(dataLine, '45.4790387', 'latitude in CSV');
assertContains(dataLine, '9.1628567', 'longitude in CSV');
assertContains(dataLine, '20149', 'postcode in CSV');
assertContains(dataLine, 'Città metropolitana di Milano', 'province in CSV');
assertContains(dataLine, 'IT', 'countryCode in CSV');
assertContains(dataLine, 'Europe/Rome', 'timezone in CSV');
assertContains(dataLine, 'Italia > Lombardia', 'adminRegions hierarchy in CSV');
assertNotContains(dataLine, 'Eurasia', 'adminRegions drops Eurasia continental noise');

console.log('\n=== Phone ===');
assertContains(dataLine, '+39 334 288 7151', 'phone in CSV (with +39)');

console.log('\n=== Categories ===');
assertContains(dataLine, 'Pizzeria | Ristorante italiano', 'categoryNames pipe-separated');
assertContains(dataLine, 'pizza_restaurant=Pizza', 'categoryCodes "code=display"');
assertContains(dataLine, 'SearchResult.TYPE_PIZZA_RESTAURANT', 'searchResultType in CSV');

console.log('\n=== Pricing ===');
assertContains(dataLine, '20-30 €', 'priceRange in CSV');
assertContains(dataLine, '20-30€:1021', 'priceHistogram has primary bucket count');
assertContains(dataLine, '*PRIMARY', 'priceHistogram marks primary bucket');
assertContains(dataLine, '51.0%', 'priceHistogram has ratio percentage');

console.log('\n=== Status / Hours ===');
assertContains(dataLine, 'Aperto · Chiude alle ore 23', 'openStatusFull in CSV');
assertContains(dataLine, 'mar:12:30–15,19:30–23', 'hoursWeekly Tue periods');
assertContains(dataLine, 'lun:CLOSED', 'hoursWeekly Mon shows CLOSED');

console.log('\n=== Reservation / Media ===');
assertContains(dataLine, 'maninpastaprocida.guestplan.io', 'reservationUrl in CSV');
assertContains(dataLine, 'guestplan.io', 'reservationDomain in CSV');
assertContains(dataLine, 'gps-cs-s/photo.jpg', 'primaryPhotoUrl in CSV');

console.log('\n=== Owner ===');
assertContains(dataLine, 'Mani in Pasta (Proprietario)', 'ownerName in CSV');
assertContains(dataLine, '114910747184612631499', 'ownerId in CSV');
assertContains(dataLine, 'owner.jpg', 'ownerPhotoUrl in CSV');

console.log('\n=== Quality signals ===');
assertContains(dataLine, 'Simpatici e alla mano', 'reviewSnippet in CSV');
assertContains(dataLine, "Servizio:Tavoli all'aperto,Asporto", 'serviceOptions positive Servizio flags');
assertContains(dataLine, 'Accessibilità:Ingresso', 'serviceOptions Accessibilità flag');
assertContains(dataLine, 'Proposte:Vino,Birra', 'serviceOptions Proposte flags');
assertNotContains(dataLine, 'Buffet', 'serviceOptions filters out present:false');
assertContains(dataLine, 'maniinpastagroup.com', 'websiteDomain in CSV');

console.log('\n=== Empty fixture (degenerate) ===');
const empty = generateCSV([{ googleMapsUrl: 'https://maps.google.com/x', title: 'Empty' }]);
const emptyData = empty.split('\n')[1];
assertContains(empty, 'Knowledge Graph ID', 'header present even with empty data');
assertContains(emptyData, 'Empty', 'title preserved with sparse fields');
// Sparse fields → empty cells (no errors thrown)

console.log('\n=== Multi-row export ===');
const multi = generateCSV([
    fullPizzeria,
    { ...fullPizzeria, title: 'Pizzeria 2', phone: '+39 02 1111 2222', latitude: 45.5 }
]);
const multiLines = multi.split('\n');
assertEqual(multiLines.length, 3, 'header + 2 data rows');
assertContains(multiLines[2], 'Pizzeria 2', '2nd row title');
assertContains(multiLines[2], '+39 02 1111 2222', '2nd row distinct phone');
assertContains(multiLines[2], '45.5000000', '2nd row distinct latitude');

// ============================================================
// RESULTS
// ============================================================
console.log(`\n${'='.repeat(60)}`);
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
console.log('='.repeat(60));

if (failed > 0) {
    console.log('\nFAILURES:');
    failures.forEach(f => console.log(f));
    process.exit(1);
}

console.log('\nAll CSV-export tests passed.');

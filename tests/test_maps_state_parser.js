/**
 * Tests for the APP_INITIALIZATION_STATE extractor used by
 * `content/gmb/maps-state-watcher.js`.
 *
 * Two layers verified:
 *   1. Phone-only map (legacy `buildCidPhoneMap`) — kept for backward
 *      compatibility with the first-iteration observer integration.
 *   2. Full business field catalog (`buildBusinessMap`) — 30+ fields per
 *      business including ratingDecimal, reviewsCount, hoursWeekly,
 *      categoryCodes, priceHistogram, serviceOptions, owner info, etc.
 *
 * Field paths were reverse-engineered from a live audit
 * ("pizzerie milano" search, 2026-05-05) and fixtures here mirror that
 * structure exactly.
 *
 * Run: node tests/test_maps_state_parser.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Load the watcher source and extract the helper functions for in-process
 * testing. We side-step the IIFE (which would auto-install poll timers on
 * `window`) by slicing function bodies directly out of the source.
 *
 * Functions extracted: findJspbPayload, get, parseReviewsCount, pickE164,
 * extractPhone, extractServiceOptions, extractPriceHistogram,
 * extractCategoryCodes, extractWeeklyHours, extractAdminRegions,
 * extractBusiness, buildBusinessMap, buildCidPhoneMap.
 */
function loadWatcherFunctions() {
    const src = fs.readFileSync(
        path.join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js'),
        'utf8'
    );

    function sliceFn(name) {
        const start = src.indexOf(`function ${name}(`);
        if (start === -1) throw new Error(`function ${name} not found`);
        // Find matching closing brace by depth counting from the first '{'
        let i = src.indexOf('{', start);
        if (i === -1) throw new Error(`open brace for ${name} not found`);
        let depth = 1;
        i++;
        while (i < src.length && depth > 0) {
            const ch = src[i];
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
            // Skip strings/regex/comments — naive but works for this codebase
            else if (ch === '/' && src[i + 1] === '/') {
                while (i < src.length && src[i] !== '\n') i++;
            } else if (ch === '/' && src[i + 1] === '*') {
                i += 2;
                while (i < src.length - 1 && !(src[i] === '*' && src[i + 1] === '/')) i++;
                i++;
            } else if (ch === '"' || ch === "'" || ch === '`') {
                const quote = ch;
                i++;
                while (i < src.length && src[i] !== quote) {
                    if (src[i] === '\\') i++;
                    i++;
                }
            }
            i++;
        }
        return src.slice(start, i);
    }

    const names = [
        'findJspbPayload',
        'get',
        'parseReviewsCount',
        'pickE164',
        'extractPhone',
        'extractServiceOptions',
        'extractPriceHistogram',
        'extractCategoryCodes',
        'extractWeeklyHours',
        'extractAdminRegions',
        'extractBusiness',
        'buildBusinessMap',
        'buildCidPhoneMap'
    ];

    const context = {
        CID_RE: /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i
    };
    vm.createContext(context);

    for (const name of names) {
        const fnSrc = sliceFn(name);
        vm.runInContext(fnSrc, context);
    }

    const exported = {};
    for (const name of names) exported[name] = vm.runInContext(name, context);
    return exported;
}

const fns = loadWatcherFunctions();

let passed = 0;
let failed = 0;
const failures = [];

function assertEqual(actual, expected, description) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a === e) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description}\n        Expected: ${e}\n        Actual:   ${a}`;
        console.log(msg);
        failures.push(msg);
    }
}

function assertTrue(actual, description) {
    if (actual === true) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description} (got ${JSON.stringify(actual)})`;
        console.log(msg);
        failures.push(msg);
    }
}

/**
 * Build a synthetic business inner array mirroring the live shape captured
 * on 2026-05-05 for "Mani in Pasta". Each named slot mirrors what the
 * extractor reads.
 */
function makeRichInner(overrides = {}) {
    const i = new Array(260).fill(null);
    i[0] = '30r6aZCqNM6N9u8PuMao6AI';
    i[1] = '0ahUKEwjQ...';
    i[2] = ['Via Giovanni da Procida, 1', '20149 Milano MI'];
    i[4] = [
        null, null, '20-30 €',
        ['https://search.google.com/local/reviews?placeid=ChIJX', '3.898 recensioni', null, '0ahU...'],
        null, null, null,
        4.8,        // [7] decimal rating
        3898,       // [8] review count integer
        [           // [9] price histogram
            [
                [['E:EUR_10_TO_20', '10-20 €', 'Da 10 € a 20 €'], [581, 0.29, 0]],
                [['E:EUR_20_TO_30', '20-30 €', 'Da 20 € a 30 €'], [1021, 0.51, 1]],
                [['E:EUR_30_TO_40', '30-40 €', 'Da 30 € a 40 €'], [225, 0.11, 0]]
            ],
            '20-30 €',
            'Da 20 € a 30 €'
        ]
    ];
    i[7] = ['https://www.maniinpastagroup.com/', 'maniinpastagroup.com', null, null, ',AOvV...'];
    i[9] = [null, null, 45.4790387, 9.1628567];
    i[10] = '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    i[11] = 'Mani in Pasta';
    i[13] = ['Pizzeria', 'Ristorante italiano', 'Pizzeria a domicilio', 'Pizza da asporto', 'Ristorante'];
    i[18] = 'Mani in Pasta, Via Giovanni da Procida, 1, 20149 Milano MI';
    i[30] = 'Europe/Rome';
    i[37] = [[[null, null, null, null, null, null, ['https://lh3.googleusercontent.com/photo.jpg']]]];
    i[39] = 'Via Giovanni da Procida, 1, 20149 Milano MI';
    i[46] = [['https://maninpastaprocida.guestplan.io/', 'guestplan.io', null, null, ',AOv...']];
    i[57] = [null, 'Mani in Pasta (Proprietario)', '114910747184612631499'];
    i[76] = [
        ['pizza_restaurant', 'Pizza', 2],
        ['italian_restaurant', 'Italiana', 2],
        ['pizza_delivery_service', 'Pizza a domicilio', 2],
        ['pizzatakeaway', 'Pizza da asporto', 2],
        ['restaurant', null, 2]
    ];
    i[78] = 'ChIJFW4SWZPBhkcREn-tx-Tflyc';
    i[82] = [null, 'Via Giovanni da Procida, 1', 'Via Giovanni da Procida, 1', 'Milano'];
    i[88] = [null, 'SearchResult.TYPE_PIZZA_RESTAURANT', ['SearchResult.TYPE_PIZZA_RESTAURANT', 'IT', 32, 84, 85, 151], 'Mani in Pasta', [null, null, 188, 187, 1166, 186]];
    i[89] = '/g/11t6ttgf2k';
    i[100] = [null, [
        ['service_options', 'Servizio', [
            ['/has_seating_outdoors', "Tavoli all'aperto", [1, [[1, "Tavoli all'aperto"]]]],
            ['/has_delivery', 'Consegna a domicilio', [1, [[1, 'Consegna a domicilio']]]],
            ['/has_takeout', 'Asporto', [1, [[1, 'Asporto']]]]
        ]],
        ['accessibility', 'Accessibilità', [
            ['/has_wheelchair', 'Ingresso accessibile in sedia a rotelle', [1, [[1, 'OK']]]]
        ]]
    ]];
    i[110] = 'it';
    i[142] = [null, [[null, [['"Simpatici e alla mano, pizze e tiramisù top!"', [[24, 29, [[5]]]]]]]]];
    i[157] = 'https://lh3.googleusercontent.com/-gYYA_sKTUf0/owner.jpg';
    i[166] = 'Milano MI';
    i[178] = [['334 288 7151', [['334 288 7151', 1], ['+39 334 288 7151', 2]], null, '3342887151', null, ['tel:3342887151']]];
    i[183] = [null, [null, 'Via Giovanni da Procida, 1', 'Via Giovanni da Procida, 1', 'Milano', '20149', 'Città metropolitana di Milano', 'IT']];
    i[203] = [
        [
            ['martedì', 2, [2026, 5, 5], [['12:30–15', [[12, 30], [15]]], ['19:30–23', [[19, 30], [23]]]], 0, 1],
            ['mercoledì', 3, [2026, 5, 6], [['12:30–15', [[12, 30], [15]]], ['19:30–23', [[19, 30], [23]]]], 0, 1]
        ],
        [
            null, 1, 1, null,
            ['Aperto · Chiude alle ore 23', null],
            ['Aperto · Chiude alle ore 23', null],
            null, [22],
            ['Aperto', null]
        ]
    ];
    i[227] = [['0x4786c19359126e15:0x2797dfe4c7ad7f12', null, null, '/g/11t6ttgf2k', 'ChIJFW4SWZPBhkcREn-tx-Tflyc', '11896320027692609516', '114910747184612631499']];
    i[243] = 'IT';
    i[245] = [[
        [['ID-EU'], 0.75, [['Eurasia']]],
        [['ID-IT'], 0.5, [['Italia']]],
        [['ID-LO'], 0.81, [['Lombardia']]]
    ]];

    Object.assign(i, overrides);
    return i;
}

/**
 * Wrap an inner array in the JSPB payload + APP_INITIALIZATION_STATE shape.
 */
function wrapInState(innerArrays) {
    // Each inner is wrapped as [null, inner] so the walker matches
    const placeholders = innerArrays.map(inner => [null, inner]);
    const outer = [['hdr'], [null, [null, null, null, null, null, null, null, null, null, null, null, [null, ...placeholders]]]];
    const xssi = ")]}'\n" + JSON.stringify(outer);
    return [null, null, null, { Tf: [null, 'short-prefix', xssi] }];
}

// ============================================================
// FIXTURE: ONE COMPLETE BUSINESS
// ============================================================
const inner = makeRichInner();
const state = wrapInState([inner]);
const businessMap = fns.buildBusinessMap(state);
const cidLower = '0x4786c19359126e15:0x2797dfe4c7ad7f12';

console.log('\n=== Fixture: full business map built ===');
assertTrue(!!businessMap, 'buildBusinessMap returns map');
assertEqual(Object.keys(businessMap).length, 1, 'one business mapped');
assertTrue(!!businessMap[cidLower], `business at CID ${cidLower.slice(0, 18)}...`);
const biz = businessMap[cidLower];

// ============================================================
// IDENTITY
// ============================================================
console.log('\n=== Identity ===');
assertEqual(biz.cid, cidLower, 'cid lowercased');
assertEqual(biz.title, 'Mani in Pasta', 'title');
assertEqual(biz.placeId, 'ChIJFW4SWZPBhkcREn-tx-Tflyc', 'placeId');
assertEqual(biz.knowledgeGraphId, '/g/11t6ttgf2k', 'knowledgeGraphId');

// ============================================================
// GEOGRAPHY
// ============================================================
console.log('\n=== Geography ===');
assertEqual(biz.latitude, 45.4790387, 'latitude');
assertEqual(biz.longitude, 9.1628567, 'longitude');
assertEqual(biz.addressFormatted, 'Via Giovanni da Procida, 1, 20149 Milano MI', 'addressFormatted');
assertEqual(biz.addressFull, 'Mani in Pasta, Via Giovanni da Procida, 1, 20149 Milano MI', 'addressFull');
assertEqual(biz.addressLine1, 'Via Giovanni da Procida, 1', 'addressLine1');
assertEqual(biz.addressLine2, '20149 Milano MI', 'addressLine2');
assertEqual(biz.street, 'Via Giovanni da Procida, 1', 'street');
assertEqual(biz.city, 'Milano MI', 'city');
assertEqual(biz.postcode, '20149', 'postcode');
assertEqual(biz.province, 'Città metropolitana di Milano', 'province');
assertEqual(biz.countryCode, 'IT', 'countryCode');
assertEqual(biz.languageCode, 'it', 'languageCode');
assertEqual(biz.timezone, 'Europe/Rome', 'timezone');
assertEqual(biz.adminRegions, ['Eurasia', 'Italia', 'Lombardia'], 'adminRegions');

// ============================================================
// CONTACT
// ============================================================
console.log('\n=== Contact ===');
assertEqual(biz.phone.digits, '3342887151', 'phone.digits');
assertEqual(biz.phone.e164, '+39 334 288 7151', 'phone.e164 (variant tag 2)');
assertEqual(biz.phone.display, '334 288 7151', 'phone.display');
assertEqual(biz.phone.tel, 'tel:3342887151', 'phone.tel');
assertEqual(biz.website, 'https://www.maniinpastagroup.com/', 'website');
assertEqual(biz.websiteDomain, 'maniinpastagroup.com', 'websiteDomain');
assertEqual(biz.reservationUrl, 'https://maninpastaprocida.guestplan.io/', 'reservationUrl');
assertEqual(biz.reservationDomain, 'guestplan.io', 'reservationDomain');

// ============================================================
// BUSINESS / CATEGORIES
// ============================================================
console.log('\n=== Categories ===');
assertEqual(biz.categoryNames, ['Pizzeria', 'Ristorante italiano', 'Pizzeria a domicilio', 'Pizza da asporto', 'Ristorante'], 'categoryNames (5)');
assertEqual(biz.primaryCategory, 'Pizzeria', 'primaryCategory');
assertEqual(biz.categoryCodes.length, 5, 'categoryCodes count = 5');
assertEqual(biz.categoryCodes[0], { code: 'pizza_restaurant', display: 'Pizza' }, 'categoryCodes[0] {code, display}');
assertEqual(biz.searchResultType, 'SearchResult.TYPE_PIZZA_RESTAURANT', 'searchResultType');

// ============================================================
// POPULARITY / PRICE
// ============================================================
console.log('\n=== Popularity / Price ===');
assertEqual(biz.ratingDecimal, 4.8, 'ratingDecimal (4.8)');
assertEqual(biz.reviewsCount, 3898, 'reviewsCount (3898)');
assertEqual(biz.reviewsText, '3.898 recensioni', 'reviewsText');
assertEqual(biz.reviewsUrl, 'https://search.google.com/local/reviews?placeid=ChIJX', 'reviewsUrl');
assertEqual(biz.priceRangeText, '20-30 €', 'priceRangeText');
assertTrue(Array.isArray(biz.priceHistogram) && biz.priceHistogram.length === 3, 'priceHistogram length=3');
assertEqual(biz.priceHistogram[1], { bucket: '20-30 €', longLabel: 'Da 20 € a 30 €', reviewCount: 1021, ratio: 0.51, isPrimary: true }, 'priceHistogram[1] (primary bucket)');
assertEqual(biz.priceHistogram[0].isPrimary, false, 'priceHistogram[0] not primary');
assertEqual(biz.reviewSnippet, '"Simpatici e alla mano, pizze e tiramisù top!"', 'reviewSnippet');

// ============================================================
// STATUS / HOURS
// ============================================================
console.log('\n=== Status / Hours ===');
assertEqual(biz.openStatusShort, 'Aperto', 'openStatusShort');
assertEqual(biz.openStatusFull, 'Aperto · Chiude alle ore 23', 'openStatusFull');
assertTrue(Array.isArray(biz.hoursWeekly) && biz.hoursWeekly.length === 2, 'hoursWeekly length');
assertEqual(biz.hoursWeekly[0].dayName, 'martedì', 'hoursWeekly[0].dayName');
assertEqual(biz.hoursWeekly[0].dayIdx, 2, 'hoursWeekly[0].dayIdx');
assertEqual(biz.hoursWeekly[0].date, { y: 2026, m: 5, d: 5 }, 'hoursWeekly[0].date');
assertEqual(biz.hoursWeekly[0].periods.length, 2, 'hoursWeekly[0].periods (2 — pranzo+cena)');
assertEqual(biz.hoursWeekly[0].periods[0].display, '12:30–15', 'hoursWeekly[0].periods[0].display');

// ============================================================
// MEDIA / OWNER
// ============================================================
console.log('\n=== Media / Owner ===');
assertEqual(biz.primaryPhotoUrl, 'https://lh3.googleusercontent.com/photo.jpg', 'primaryPhotoUrl');
assertEqual(biz.ownerName, 'Mani in Pasta (Proprietario)', 'ownerName');
assertEqual(biz.ownerId, '114910747184612631499', 'ownerId');
assertEqual(biz.ownerPhotoUrl, 'https://lh3.googleusercontent.com/-gYYA_sKTUf0/owner.jpg', 'ownerPhotoUrl');

// ============================================================
// AMENITIES / SERVICE OPTIONS
// ============================================================
console.log('\n=== Service options ===');
assertTrue(Array.isArray(biz.serviceOptions) && biz.serviceOptions.length === 4, 'serviceOptions count = 4');
assertEqual(biz.serviceOptions[0], { category: 'Servizio', name: "Tavoli all'aperto", present: true }, 'serviceOptions[0]');
assertEqual(biz.serviceOptions[3], { category: 'Accessibilità', name: 'Ingresso accessibile in sedia a rotelle', present: true }, 'serviceOptions[3] (last)');

// ============================================================
// LEGACY PHONE-ONLY MAP (back-compat)
// ============================================================
console.log('\n=== Legacy phone-only map ===');
const phoneMap = fns.buildCidPhoneMap(state);
assertTrue(!!phoneMap && Object.keys(phoneMap).length === 1, 'phone map size = 1');
assertEqual(phoneMap[cidLower].formatted, '+39 334 288 7151', 'legacy formatted');
assertEqual(phoneMap[cidLower].canonical, '3342887151', 'legacy canonical');

// ============================================================
// ROBUSTNESS: degenerate / partial inputs
// ============================================================
console.log('\n=== Robustness ===');
assertEqual(fns.buildBusinessMap(null), null, 'null state → null');
assertEqual(fns.buildBusinessMap([]), null, 'empty state → null');

const emptyInner = new Array(260).fill(null);
emptyInner[10] = cidLower;
emptyInner[11] = 'Empty';
const partialMap = fns.buildBusinessMap(wrapInState([emptyInner]));
assertTrue(!!partialMap[cidLower], 'business with only CID+title still extracted');
assertEqual(partialMap[cidLower].phone, null, 'no phone subtree → phone:null');
assertEqual(partialMap[cidLower].ratingDecimal, null, 'no rating → null');
assertEqual(partialMap[cidLower].priceHistogram, null, 'no histogram → null');

// Multi-business state: ensure each is independently extracted
const inner2 = makeRichInner({
    10: '0xaaaa111111111111:0xbbbb222222222222',
    11: 'Pizzeria Demo',
    178: [['02 0000 0000', [['02 0000 0000', 1], ['+39 02 0000 0000', 2]], null, '0200000000', null, ['tel:0200000000']]]
});
const inner3 = makeRichInner({
    10: '0xcccc333333333333:0xdddd444444444444',
    11: 'Bar Test',
    178: [['333 0000 000', [['333 0000 000', 1], ['+39 333 0000 000', 2]], null, '3330000000', null, ['tel:3330000000']]]
});
const multiMap = fns.buildBusinessMap(wrapInState([inner, inner2, inner3]));
assertEqual(Object.keys(multiMap).length, 3, 'multi-business: 3 entries');
assertEqual(multiMap['0xaaaa111111111111:0xbbbb222222222222'].title, 'Pizzeria Demo', '#2 title');
assertEqual(multiMap['0xcccc333333333333:0xdddd444444444444'].phone.digits, '3330000000', '#3 phone digits');

// Bad CID format must be rejected
const badCidInner = makeRichInner({ 10: 'not-a-cid' });
const badMap = fns.buildBusinessMap(wrapInState([badCidInner]));
assertEqual(Object.keys(badMap).length, 0, 'bad CID rejected');

// ============================================================
// HELPER SANITY
// ============================================================
console.log('\n=== Helper sanity ===');
assertEqual(fns.parseReviewsCount('3.898 recensioni'), 3898, 'parseReviewsCount IT');
assertEqual(fns.parseReviewsCount('14,537 reviews'), 14537, 'parseReviewsCount EN');
assertEqual(fns.parseReviewsCount(''), null, 'parseReviewsCount empty');
assertEqual(fns.parseReviewsCount(null), null, 'parseReviewsCount null');
assertEqual(fns.pickE164([['x', [['display', 1], ['+39 X', 2]]]]), '+39 X', 'pickE164 picks variant 2');
assertEqual(fns.pickE164([['x', [['display', 1]]]]), null, 'pickE164 no variant 2 → null');
assertEqual(fns.get({ a: { b: { c: 7 } } }, ['a', 'b', 'c']), 7, 'get nested');
assertEqual(fns.get({ a: null }, ['a', 'b']), null, 'get safe through null');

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

console.log('\nAll tests passed.');

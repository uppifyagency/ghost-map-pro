/**
 * End-to-end pipeline test: from APP_INITIALIZATION_STATE to CSV row.
 *
 * Reproduces the full data flow that runs in production:
 *
 *   1. mock APP_INITIALIZATION_STATE (synthetic, mirrors live shape)
 *   2. extract CID→phone via the watcher's buildCidPhoneMap
 *   3. simulate observer.extractBusinessData merging state phone into business
 *   4. apply sanitizeBusinessData (production sanitizer)
 *   5. apply normalizePhone + isValidPhone (production validators)
 *   6. apply formatPhoneForCsv (production CSV formatter)
 *   7. assert the phone survives intact through the entire chain
 *
 * If ANY step strips/reformats/rejects the phone, this test catches it.
 *
 * Run: node tests/test_phone_e2e_pipeline.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load watcher functions (re-uses pattern from test_maps_state_parser)
function loadWatcherFunctions() {
    const src = fs.readFileSync(
        path.join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js'),
        'utf8'
    );
    function sliceFn(name) {
        const start = src.indexOf(`function ${name}(`);
        let i = src.indexOf('{', start);
        let depth = 1;
        i++;
        while (i < src.length && depth > 0) {
            const ch = src[i];
            if (ch === '{') depth++;
            else if (ch === '}') depth--;
            else if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; }
            else if (ch === '/' && src[i + 1] === '*') { i += 2; while (i < src.length - 1 && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; }
            else if (ch === '"' || ch === "'" || ch === '`') {
                const q = ch; i++;
                while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
            }
            i++;
        }
        return src.slice(start, i);
    }
    const names = ['findJspbPayload', 'get', 'parseReviewsCount', 'pickE164', 'extractPhone', 'extractServiceOptions', 'extractPriceHistogram', 'extractCategoryCodes', 'extractWeeklyHours', 'extractAdminRegions', 'extractBusiness', 'buildBusinessMap', 'buildCidPhoneMap'];
    const ctx = { CID_RE: /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i };
    vm.createContext(ctx);
    for (const n of names) vm.runInContext(sliceFn(n), ctx);
    const out = {};
    for (const n of names) out[n] = vm.runInContext(n, ctx);
    return out;
}

const watcher = loadWatcherFunctions();
const { isValidPhone } = await import('../lib/utils.js');
const { normalizePhone, formatPhoneForCsv } = await import('../lib/phone-normalizer.js');
const { sanitizeBusinessData } = await import('../lib/sanitize.js');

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
    if (actual) {
        passed++;
        console.log(`  PASS: ${description}`);
    } else {
        failed++;
        const msg = `  FAIL: ${description}`;
        console.log(msg);
        failures.push(msg);
    }
}

// ============================================================
// FIXTURE: real-world pizzeria state (Mani in Pasta replica)
// ============================================================

function makeRichInner(opts = {}) {
    const i = new Array(260).fill(null);
    i[2] = ['Via Giovanni da Procida, 1', '20149 Milano MI'];
    i[4] = [null, null, '20-30 €', [null, '3.898 recensioni', null, null], null, null, null, 4.8, 3898];
    i[7] = ['https://www.maniinpastagroup.com/', 'maniinpastagroup.com'];
    i[9] = [null, null, 45.4790387, 9.1628567];
    i[10] = opts.cid || '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    i[11] = opts.title || 'Mani in Pasta';
    i[13] = ['Pizzeria', 'Ristorante italiano'];
    i[39] = 'Via Giovanni da Procida, 1, 20149 Milano MI';
    i[78] = 'ChIJFW4SWZPBhkcREn-tx-Tflyc';
    i[110] = 'it';
    i[166] = 'Milano MI';
    i[178] = opts.phoneSubtree || [['334 288 7151', [['334 288 7151', 1], ['+39 334 288 7151', 2]], null, '3342887151', null, ['tel:3342887151']]];
    i[243] = 'IT';
    Object.assign(i, opts.overrides || {});
    return i;
}

function wrapInState(inners) {
    const placeholders = inners.map(inner => [null, inner]);
    const outer = [['hdr'], [null, [null, null, null, null, null, null, null, null, null, null, null, [null, ...placeholders]]]];
    const xssi = ")]}'\n" + JSON.stringify(outer);
    return [null, null, null, { Tf: [null, 'short', xssi] }];
}

/**
 * Simulate exactly what observer.extractBusinessData does:
 *   - DOM selectorEngine.extractAll → returns null phone for restaurants
 *   - lookupStatePhone(url) → returns formatted state phone
 *   - business.phone = extractedData.phone || statePhone
 *   - normalize: if isValidPhone → normalize; else → null
 *   - sanitize via sanitizeBusinessData
 */
function simulateObserver(stateMap, url, domExtracted = {}) {
    // _cidFromUrl
    const cidMatch = url.match(/!1s(0x[a-f0-9]+:0x[a-f0-9]+)/i);
    const cid = cidMatch ? cidMatch[1].toLowerCase() : null;

    // _lookupStatePhone — returns formatted preferred, canonical fallback
    let statePhone = null;
    if (cid && stateMap[cid]) {
        statePhone = stateMap[cid].formatted || stateMap[cid].canonical || null;
    }

    let business = {
        googleMapsUrl: url,
        timestamp: Date.now(),
        emailScraped: false,
        title: domExtracted.title || 'Unknown',
        rating: domExtracted.rating ? parseFloat(domExtracted.rating) : null,
        reviews: domExtracted.reviews ? parseInt(domExtracted.reviews) : null,
        website: domExtracted.website || null,
        phone: domExtracted.phone || statePhone,
        address: domExtracted.address || null,
        category: domExtracted.category || 'Uncategorized'
    };

    // Production normalize step (observer.js)
    if (business.phone) {
        if (Array.isArray(business.phone)) {
            const validPhones = business.phone.filter(p => isValidPhone(p)).map(p => normalizePhone(p));
            business.phone = [...new Set(validPhones)].join(' / ');
            if (!business.phone) business.phone = null;
        } else {
            if (isValidPhone(business.phone)) {
                business.phone = normalizePhone(business.phone);
            } else {
                business.phone = null;
            }
        }
    }

    return sanitizeBusinessData(business);
}

// ============================================================
// PIPELINE TEST 1: Pizzeria — DOM phone null, state phone present
// ============================================================
console.log('\n=== PIPELINE 1: Pizzeria (DOM null + state phone) ===');
{
    const inner = makeRichInner();
    const state = wrapInState([inner]);
    const stateMap = watcher.buildCidPhoneMap(state);

    assertTrue(!!stateMap['0x4786c19359126e15:0x2797dfe4c7ad7f12'], 'state map has CID entry');
    assertEqual(stateMap['0x4786c19359126e15:0x2797dfe4c7ad7f12'].formatted, '+39 334 288 7151', 'state map formatted phone');

    const url = 'https://www.google.com/maps/place/Mani+in+Pasta/data=!4m7!3m6!1s0x4786c19359126e15:0x2797dfe4c7ad7f12!8m2!3d45.4790387!4d9.1628567';

    // DOM extraction returns NULL phone (the regression case)
    const business = simulateObserver(stateMap, url, {
        title: 'Mani in Pasta',
        rating: '4,8',
        reviews: '3898',
        website: 'https://www.maniinpastagroup.com/',
        address: 'Via Giovanni da Procida, 1, 20149 Milano MI',
        category: 'Pizzeria',
        phone: null   // ← THE REGRESSION: DOM extraction returns null
    });

    assertEqual(business.phone, '+39 334 288 7151', 'phone survives observer pipeline');
    assertEqual(business.title, 'Mani in Pasta', 'title preserved');
    assertEqual(business.category, 'Pizzeria', 'category preserved');

    // Now: CSV export
    const csvCell = formatPhoneForCsv(business.phone);
    assertEqual(csvCell, '"=""+39 334 288 7151"""', 'CSV cell preserves +39 prefix and spaces');

    // Final assertion: a CSV consumer (Excel) seeing this cell would render it as text
    assertTrue(csvCell.includes('+39 334 288 7151'), 'CSV cell contains the phone');
}

// ============================================================
// PIPELINE TEST 2: Public admin (DOM phone present)
// ============================================================
console.log('\n=== PIPELINE 2: Public admin (DOM has phone) ===');
{
    const inner = makeRichInner({
        cid: '0xaaaaaaaaaaaaaaaa:0xbbbbbbbbbbbbbbbb',
        title: 'Comune di Milano',
        phoneSubtree: null  // No state phone for this entry
    });
    const state = wrapInState([inner]);
    const stateMap = watcher.buildCidPhoneMap(state);
    const url = 'https://www.google.com/maps/place/Comune/data=!4m7!3m6!1s0xaaaaaaaaaaaaaaaa:0xbbbbbbbbbbbbbbbb';

    // DOM extraction succeeds (admin cards have phone in text)
    const business = simulateObserver(stateMap, url, {
        title: 'Comune di Milano',
        phone: '02 0202'  // 6 digits — TOO SHORT for isValidPhone min=9
    });

    // Verifies: short admin phone is rejected (matching production behavior)
    assertEqual(business.phone, null, "'02 0202' (6 digits) rejected — production behavior");
}

// ============================================================
// PIPELINE TEST 3: Real long admin phone (10 digits, DOM extracted)
// ============================================================
console.log('\n=== PIPELINE 3: Real admin phone (DOM 10 digits) ===');
{
    const stateMap = {};
    const url = 'https://www.google.com/maps/place/Anagrafe/data=!4m7!3m6!1s0xcccccccccccccccc:0xdddddddddddddddd';
    const business = simulateObserver(stateMap, url, {
        title: 'Anagrafe',
        phone: '02 1234 5678'  // 10 digits — passes
    });
    assertTrue(business.phone && business.phone.includes('1234'), '10-digit admin phone preserved');
    const csvCell = formatPhoneForCsv(business.phone);
    assertTrue(csvCell.includes('5678'), 'CSV cell contains 10-digit admin phone');
}

// ============================================================
// PIPELINE TEST 4: Multiple pizzerias, ALL get phone from state
// ============================================================
console.log('\n=== PIPELINE 4: Multi-pizzeria scrape simulation ===');
{
    const cases = [
        { cid: '0x1111111111111111:0x2222222222222222', title: 'Pizza Mario',   phone: '0286453482', e164: '+39 02 8645 3482' },
        { cid: '0x3333333333333333:0x4444444444444444', title: 'Pizza Luigi',   phone: '3342887151', e164: '+39 334 288 7151' },
        { cid: '0x5555555555555555:0x6666666666666666', title: 'Pizza Sergio',  phone: '0249714985', e164: '+39 02 4971 4985' },
        { cid: '0x7777777777777777:0x8888888888888888', title: 'Pizza Roberto', phone: '0239435143', e164: '+39 02 3943 5143' }
    ];
    const inners = cases.map(c => makeRichInner({
        cid: c.cid,
        title: c.title,
        phoneSubtree: [[c.phone.replace(/(\d{2})(\d{4})(\d{4})/, '$1 $2 $3'), [[c.phone, 1], [c.e164, 2]], null, c.phone, null, [`tel:${c.phone}`]]]
    }));
    const state = wrapInState(inners);
    const stateMap = watcher.buildCidPhoneMap(state);

    assertEqual(Object.keys(stateMap).length, 4, 'state map: 4 entries');

    // Simulate observer scraping each one (DOM phone null for ALL — restaurant case)
    const results = cases.map(c => {
        const url = `https://www.google.com/maps/place/X/data=!4m7!3m6!1s${c.cid}!8m2`;
        const biz = simulateObserver(stateMap, url, { title: c.title, phone: null });
        return { title: c.title, phone: biz.phone, csv: formatPhoneForCsv(biz.phone) };
    });

    for (const r of results) {
        assertTrue(r.phone && r.phone.includes('+39'), `${r.title}: phone has +39`);
        assertTrue(r.csv.includes('+39'), `${r.title}: CSV cell has +39`);
    }

    // Final: simulate the actual CSV row construction (with all the columns)
    const csvLines = results.map(r =>
        [r.title, '', r.csv].join(',')   // simplified [title, category, phone]
    );
    assertTrue(csvLines.every(l => l.includes('+39')), 'all CSV rows contain phone');
}

// ============================================================
// PIPELINE TEST 5: state-watcher race — phone arrives AFTER scrape
// ============================================================
console.log('\n=== PIPELINE 5: state cache empty at scrape time (race) ===');
{
    const stateMap = {};  // empty — watcher hasn't posted yet
    const url = 'https://www.google.com/maps/place/Pizz/data=!4m7!3m6!1s0xeeeeeeeeeeeeeeee:0xffffffffffffffff!8m2';
    const business = simulateObserver(stateMap, url, { title: 'Pizz', phone: null });

    // Without state cache, DOM null → business.phone null. Detail-panel back-fill
    // would later fix this (R-DETAIL handler), but at SCRAPE TIME it's null.
    assertEqual(business.phone, null, 'race: phone null without state cache');
    assertEqual(business.title, 'Pizz', 'title still saved (not blocked by phone null)');
}

// ============================================================
// PIPELINE TEST 6: BUG HUNT — what if isValidPhone strict bound rejects?
// ============================================================
console.log('\n=== PIPELINE 6: isValidPhone tolerance for state-derived formats ===');
{
    // Variants Maps may emit
    const variants = [
        '+39 334 288 7151',     // standard formatted
        '+39 02 8645 3482',     // landline 4+4
        '+39 02 5830 6292',     // landline 4+4
        '02 8645 3482',         // no prefix
        '0286453482',           // compact
        '3342887151',           // mobile compact
        '+39 02 606456'         // short landline (9 digits + 39)
    ];
    for (const v of variants) {
        assertTrue(isValidPhone(v), `isValidPhone accepts "${v}"`);
        const normalized = normalizePhone(v);
        assertTrue(normalized && normalized.length > 0, `normalizePhone preserves "${v}"`);
    }
}

// ============================================================
// PIPELINE TEST 7: regression — sponsored card (in URL but no state)
// ============================================================
console.log('\n=== PIPELINE 7: Sponsored card without state entry ===');
{
    // State is built only for non-sponsored entries
    const stateMap = {
        // Other entries
        '0xaaaa111111111111:0xbbbb222222222222': { formatted: '+39 02 1111 2222', canonical: '0211112222' }
    };
    const sponsoredUrl = 'https://www.google.com/maps/place/Sponsored/data=!4m7!3m6!1s0xcccc333333333333:0xdddd444444444444!8m2';
    const business = simulateObserver(stateMap, sponsoredUrl, {
        title: 'Sponsored Pizz',
        phone: null
    });
    assertEqual(business.phone, null, 'sponsored card without state → phone null (expected; user click triggers detail back-fill)');
}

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

console.log('\nAll pipeline tests passed.');
console.log('\nDIAGNOSTIC: if phones still empty in CSV after scraping pizzerias:');
console.log('  1. Reload extension in chrome://extensions/ (Chrome caches old code)');
console.log('  2. Verify you are using MANUAL scrape (not Area Search — different code path)');
console.log('  3. Check browser console for "[R-STATE] map updated: N phones" message');
console.log('  4. Confirm state-watcher.js loaded: console.log(window.__gmpMapsStateWatcherInstalled)');

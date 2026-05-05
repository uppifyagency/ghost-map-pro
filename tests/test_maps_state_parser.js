/**
 * Tests for the APP_INITIALIZATION_STATE parser used by
 * `content/gmb/maps-state-watcher.js`.
 *
 * The parser is a pure transform: input = `window.APP_INITIALIZATION_STATE`
 * (a deeply nested array containing a JSPB-serialized payload), output =
 * map<CID, {formatted, canonical}>. We verify it on a synthetic structure
 * shaped like the live Maps DOM as observed on 2026-05-05 for an Italian
 * "pizzerie milano" search.
 *
 * Run: node tests/test_maps_state_parser.js
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Load the watcher source and extract just `buildCidPhoneMap` and
 * `findJspbPayload` for in-process testing. We avoid eval'ing the IIFE
 * because it auto-installs polling timers on `window`. Instead we slice
 * the function bodies out and re-define them in a vm context.
 */
function loadWatcherFunctions() {
    const src = fs.readFileSync(
        path.join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js'),
        'utf8'
    );
    // Extract the two helper functions verbatim. They are defined inside
    // the IIFE but their text is stable; we use simple string slicing.
    const findStart = src.indexOf('function findJspbPayload(');
    const findEnd = src.indexOf('return candidate;\n    }', findStart) + 'return candidate;\n    }'.length;
    const findFn = src.slice(findStart, findEnd);

    const buildStart = src.indexOf('function buildCidPhoneMap(');
    const buildEnd = src.indexOf('return map;\n    }', buildStart) + 'return map;\n    }'.length;
    const buildFn = src.slice(buildStart, buildEnd);

    if (!findFn || !buildFn) {
        throw new Error('Failed to extract watcher helper functions; refactor likely needed');
    }

    // Run in a vm context with shared CID_RE
    const context = {
        CID_RE: /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i
    };
    vm.createContext(context);
    vm.runInContext(`${findFn}\n${buildFn}`, context);
    return {
        findJspbPayload: vm.runInContext('findJspbPayload', context),
        buildCidPhoneMap: vm.runInContext('buildCidPhoneMap', context)
    };
}

const { findJspbPayload, buildCidPhoneMap } = loadWatcherFunctions();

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
 * Build a synthetic APP_INITIALIZATION_STATE that mirrors the LIVE shape
 * observed on 2026-05-05:
 *   - Top-level: array
 *   - Somewhere deep: a string starting with ")]}'\n" (XSSI prefix)
 *     followed by a JSON array
 *   - Inside that JSON: arrays whose [1] is a sub-array of length > 178,
 *     with [1][10] = CID, [1][178][0][1][1][0] = formatted phone,
 *     [1][178][0][5][0] = "tel:NNN"
 */
function makeBusinessEntry(cid, formattedPhone, canonicalPhone) {
    // Build the inner array of length 179. Most slots null.
    const inner = new Array(179).fill(null);
    inner[10] = cid;
    inner[178] = [
        [
            null,                                  // [0][0]
            [null, [formattedPhone]],              // [0][1] → [_, ["+39 ..."]]
            null,                                  // [0][2]
            null,                                  // [0][3]
            null,                                  // [0][4]
            [`tel:${canonicalPhone}`]              // [0][5]
        ]
    ];
    return [null, inner];
}

function makeState(businesses) {
    const innerJson = [
        // Some metadata stub
        ['header'],
        // Business list at some path
        [
            null,
            [
                /* placeholder paths */
                null, null, null, null, null, null, null, null, null, null,
                null, // [11]
                ...businesses.map(b => b)
            ]
        ]
    ];
    const xssiPayload = ")]}'\n" + JSON.stringify(innerJson);
    // Wrap in shape similar to APP_INITIALIZATION_STATE — large 4-arrays
    return [
        null,
        null,
        null,
        { Tf: [null, 'short-payload', xssiPayload] }
    ];
}

// ============================================================
// TEST 1: extracts CID→phone for a single pizzeria
// ============================================================
console.log('\n=== Test 1: single pizzeria ===');
{
    const cid = '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    const state = makeState([
        makeBusinessEntry(cid, '+39 02 1234 5678', '0212345678')
    ]);
    const map = buildCidPhoneMap(state);
    assertTrue(map !== null, 'map is non-null');
    assertEqual(Object.keys(map).length, 1, 'one entry');
    assertEqual(map[cid.toLowerCase()].formatted, '+39 02 1234 5678', 'formatted preserved');
    assertEqual(map[cid.toLowerCase()].canonical, '0212345678', 'canonical extracted');
}

// ============================================================
// TEST 2: extracts multiple pizzerias
// ============================================================
console.log('\n=== Test 2: multiple pizzerias ===');
{
    const entries = [
        ['0x4786c19359126e15:0x2797dfe4c7ad7f12', '+39 334 288 7151', '3342887151'],
        ['0x4786c744374f4b43:0x89a8eda3c69dee1a', '+39 334 715 8836', '3347158836'],
        ['0x4786c7ed1e1d3a9f:0xa52b4a98a2bd17c7', '+39 02 3943 5143', '0239435143']
    ];
    const state = makeState(entries.map(([c, f, n]) => makeBusinessEntry(c, f, n)));
    const map = buildCidPhoneMap(state);
    assertEqual(Object.keys(map).length, 3, 'three entries');
    for (const [cid, formatted, canonical] of entries) {
        assertEqual(map[cid.toLowerCase()].formatted, formatted, `${cid.slice(0, 20)}... formatted`);
        assertEqual(map[cid.toLowerCase()].canonical, canonical, `${cid.slice(0, 20)}... canonical`);
    }
}

// ============================================================
// TEST 3: skips entries without CID/phone (sponsored-card analog)
// ============================================================
console.log('\n=== Test 3: skips malformed entries ===');
{
    const valid = makeBusinessEntry('0x1111111111111111:0x2222222222222222', '+39 02 0000 0000', '0200000000');
    // Malformed: inner array too short, no phone subtree
    const malformed = [null, [null, null, null]];
    // Bad CID format
    const badCid = makeBusinessEntry('not-a-cid', '+39 02 0000 0001', '0200000001');
    const state = makeState([valid, malformed, badCid]);
    const map = buildCidPhoneMap(state);
    assertEqual(Object.keys(map).length, 1, 'only valid entry mapped');
    assertEqual(map['0x1111111111111111:0x2222222222222222'].canonical, '0200000000', 'valid extracted');
}

// ============================================================
// TEST 4: returns null for missing/empty state
// ============================================================
console.log('\n=== Test 4: degenerate inputs ===');
{
    assertEqual(buildCidPhoneMap(null), null, 'null state → null');
    assertEqual(buildCidPhoneMap(undefined), null, 'undefined state → null');
    assertEqual(buildCidPhoneMap([]), null, 'empty array → null (no payload found)');
    assertEqual(buildCidPhoneMap([1, 2, 3]), null, 'no XSSI payload → null');
}

// ============================================================
// TEST 5: handles XSSI prefix variants
// ============================================================
console.log('\n=== Test 5: XSSI prefix tolerance ===');
{
    const cid = '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    const inner = new Array(179).fill(null);
    inner[10] = cid;
    inner[178] = [[null, [null, ['+39 02 1234 5678']], null, null, null, ['tel:0212345678']]];

    // Wrap in JSPB outer
    const outer = [['hdr'], [null, [null, null, null, null, null, null, null, null, null, null, null, [null, inner]]]];
    const xssi = ")]}'\n" + JSON.stringify(outer);
    const state = [null, null, null, { Tf: [null, null, xssi] }];

    const map = buildCidPhoneMap(state);
    assertTrue(map !== null && Object.keys(map).length === 1, 'parses standard XSSI prefix');
    assertEqual(map[cid].formatted, '+39 02 1234 5678', 'formatted preserved');
}

// ============================================================
// TEST 6: prefers larger payload when state contains multiple
// ============================================================
console.log('\n=== Test 6: prefers largest XSSI payload ===');
{
    const smallPayload = ")]}'\n" + JSON.stringify([['small'], 'irrelevant']);
    const bigCid = '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    const innerBig = new Array(179).fill(null);
    innerBig[10] = bigCid;
    innerBig[178] = [[null, [null, ['+39 02 9999 9999']], null, null, null, ['tel:0299999999']]];
    const bigPayload = ")]}'\n" + JSON.stringify([['hdr'], [null, [null, null, null, null, null, null, null, null, null, null, null, [null, innerBig]]]]);
    // Pad to ensure it's "largest"
    const padded = bigPayload + ' '.repeat(2000);

    const state = [null, null, null, { Tf: [null, smallPayload, padded] }];
    const map = buildCidPhoneMap(state);
    assertTrue(map && Object.keys(map).length === 1, 'parses largest payload');
    assertEqual(map[bigCid].canonical, '0299999999', 'canonical from largest');
}

// ============================================================
// TEST 7: end-to-end realistic shape (multi-payload, deep nesting)
// ============================================================
console.log('\n=== Test 7: realistic deep-nesting + multi-payload ===');
{
    const businesses = [
        ['0xaaaa111111111111:0xbbbb222222222222', '+39 02 8645 3482', '0286453482'],
        ['0xcccc333333333333:0xdddd444444444444', '+39 334 288 7151', '3342887151'],
        ['0xeeee555555555555:0xffff666666666666', '+39 02 4971 4985', '0249714985']
    ];
    const businessList = businesses.map(([c, f, n]) => makeBusinessEntry(c, f, n));

    // Deeply nested fake state with the businesses at multiple depths
    const inner = [
        [null], [null], [null],
        [null, [null, null, null, null, null, null, null, null, null, null, null,
            [
                null,                                  // pad
                [null, ...businessList.slice(0, 2)],   // two here
                [null, businessList[2]]                // one here
            ]
        ]]
    ];
    const xssi = ")]}'\n" + JSON.stringify(inner);
    const state = [
        null,
        null,
        null,
        { Tf: [null, 'short-payload-' + 'a'.repeat(100), xssi] },
        { unrelated: 'data' }
    ];

    const map = buildCidPhoneMap(state);
    assertEqual(Object.keys(map).length, 3, 'all 3 businesses extracted from deep nesting');
    for (const [cid, formatted, canonical] of businesses) {
        assertEqual(map[cid].formatted, formatted, `${cid.slice(0,18)}... formatted`);
        assertEqual(map[cid].canonical, canonical, `${cid.slice(0,18)}... canonical`);
    }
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

console.log('\nAll tests passed.');

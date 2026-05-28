/**
 * fix-area-search-wrong-center (Step 01-01) — pure-Node harness for
 * selectGeocodeResult(): rank-preserving, settlement-preferring Nominatim
 * result selection.
 *
 * Run: node tests/run-area-search-geocode-node.mjs
 *
 * Locks Root Cause A (rca.md): getCoords blindly took data[0] with limit=1,
 * so for any provincial capital the province/county BOUNDARY relation
 * (higher Nominatim importance) outranks the CITY node, landing the search
 * centroid tens of km off-target (Salerno: 54.9 km inland).
 *
 * selectGeocodeResult is PURE (no network, no side effects): given the parsed
 * Nominatim array it returns the chosen raw result object, or null when the
 * input is empty/invalid. Rank-preserving — iterate in returned order, pick
 * the FIRST that qualifies as a usable search center; fall back to results[0].
 */

import { selectGeocodeResult } from '../background/area-search.js';

let passed = 0, failed = 0;
const failures = [];

function check(label, actual, expected, op = 'eq') {
    let ok;
    if (op === 'eq')             ok = actual === expected;
    else if (op === 'isNull')    ok = actual === null;
    else if (op === 'approx')    ok = typeof actual === 'number' && Math.abs(actual - expected) <= 0.05;
    else if (op === 'same')      ok = actual === expected; // reference identity
    if (ok) { passed++; console.log(`  ok   ${label}`); }
    else    { failed++; failures.push({ label, actual, expected, op }); console.log(`  FAIL ${label}\n        actual:   ${JSON.stringify(actual)}\n        expected: ${op} ${JSON.stringify(expected)}`); }
}

console.log('\n=== selectGeocodeResult — Root Cause A regression lock ===\n');

// --- Salerno: county boundary (rank 0) outranks city node (rank 1) ---
{
    const provinceObj = {
        lat: "40.4194416", lon: "15.3106085",
        class: "boundary", type: "administrative", addresstype: "county",
        importance: 0.7225,
        boundingbox: ["39.9905158", "40.8487482", "14.4282965", "15.8064468"]
    };
    const cityObj = {
        lat: "40.6803601", lon: "14.7594542",
        class: "boundary", type: "administrative", addresstype: "city",
        importance: 0.649,
        boundingbox: ["40.6300", "40.7100", "14.7100", "14.8100"]
    };
    const chosen = selectGeocodeResult([provinceObj, cityObj]);
    console.log(`  Salerno chosen: addresstype=${chosen && chosen.addresstype} lat=${chosen && chosen.lat}`);
    check('Salerno — picks city node, not county centroid (addresstype)', chosen && chosen.addresstype, 'city');
    check('Salerno — lat ≈ 40.68 (city), NOT 40.42 (province)', chosen && parseFloat(chosen.lat), 40.68, 'approx');
    check('Salerno — returns the exact city object (rank-preserving identity)', chosen, cityObj, 'same');
}

// --- Empty array → null ---
{
    check('Empty [] → null', selectGeocodeResult([]), null, 'isNull');
}

// --- Province-only → fallback to results[0] ---
{
    const provinceObj = {
        lat: "40.4194416", lon: "15.3106085",
        class: "boundary", type: "administrative", addresstype: "county",
        importance: 0.7225,
        boundingbox: ["39.9905158", "40.8487482", "14.4282965", "15.8064468"]
    };
    const chosen = selectGeocodeResult([provinceObj]);
    check('Province-only — fallback returns results[0] (never null when non-empty)', chosen, provinceObj, 'same');
}

// --- Modena: city node already ranks first → no regression (returns index 0) ---
{
    const cityObj = {
        lat: "44.6457879", lon: "10.9255476",
        class: "boundary", type: "administrative", addresstype: "city",
        importance: 0.66,
        boundingbox: ["44.5800", "44.7000", "10.8500", "11.0000"]
    };
    const provinceObj = {
        lat: "44.5384", lon: "10.9359",
        class: "boundary", type: "administrative", addresstype: "county",
        importance: 0.70,
        boundingbox: ["44.0000", "44.9000", "10.4000", "11.5000"]
    };
    const chosen = selectGeocodeResult([cityObj, provinceObj]);
    check('Modena — city-first input returns index 0 (no regression)', chosen, cityObj, 'same');
}

// --- London: large settlement (span 0.84°) accepted via settlement type, not span-rejected ---
{
    const londonObj = {
        addresstype: "city", type: "administrative",
        lat: "51.5074", lon: "-0.1278",
        boundingbox: ["51.28", "51.69", "-0.51", "0.33"]
    };
    const chosen = selectGeocodeResult([londonObj]);
    check('London — settlement chosen despite >1.2° span', chosen, londonObj, 'same');
    check('London — lat ≈ 51.5', chosen && parseFloat(chosen.lat), 51.5, 'approx');
}

// --- Invalid input → null ---
{
    check('null input → null', selectGeocodeResult(null), null, 'isNull');
    check('non-array input → null', selectGeocodeResult({ lat: "1", lon: "2" }), null, 'isNull');
}

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
if (failed > 0) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  - ${f.label}`);
    process.exit(1);
}
process.exit(0);

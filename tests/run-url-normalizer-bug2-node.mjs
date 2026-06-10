/**
 * BUG-2 — pure-Node harness for getCanonicalDbKey CID regex strictness.
 *
 * Run: node tests/run-url-normalizer-bug2-node.mjs
 *
 * Covers:
 *   • 4 NEW adversarial regression tests (BUG-2):
 *       T1 — !1s with `x`-literal greedy-truncation
 *       T2 — ?cid= with `xxxx` gibberish
 *       T3 — !1s with missing `0x` prefix in 2nd group
 *       T4 — !1s canonical (backward compat)
 *   • 11 EXISTING snapshot tests from tests/url_canonical.test.js
 *     (validated for zero regression under the new delimiter-lookahead).
 */

import { getCanonicalDbKey, normalizeGoogleMapsUrl } from '../lib/urlNormalizer.js';

let passed = 0, failed = 0;
const failures = [];

function check(label, actual, expected, op = 'eq') {
    let ok;
    if (op === 'eq')          ok = actual === expected;
    else if (op === 'notContain') ok = typeof actual === 'string' && !actual.includes(expected);
    else if (op === 'contain')    ok = typeof actual === 'string' && actual.includes(expected);
    else if (op === 'startsWith') ok = typeof actual === 'string' && actual.startsWith(expected);
    else if (op === 'typeofStr')  ok = typeof actual === 'string';
    else if (op === 'gt0')        ok = typeof actual === 'string' && actual.length > 0;
    if (ok) { passed++; console.log(`  ok   ${label}`); }
    else    { failed++; failures.push({ label, actual, expected, op }); console.log(`  FAIL ${label}\n        actual:   ${JSON.stringify(actual)}\n        expected: ${op} ${JSON.stringify(expected)}`); }
}

console.log('\n=== NEW BUG-2 regression tests (4) ===\n');

// T1
{
    const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xfooxbar';
    const key = getCanonicalDbKey(url);
    console.log(`  T1 input:  ${url}`);
    console.log(`  T1 output: ${key}`);
    check('T1 — !1s 0xfooxbar → no ?cid= in key', key, '?cid=', 'notContain');
}

// T2
{
    const url = 'https://www.google.com/maps/place/X?cid=0xABCDEF:0xxxxxxxxxx';
    const key = getCanonicalDbKey(url);
    console.log(`  T2 input:  ${url}`);
    console.log(`  T2 output: ${key}`);
    check('T2 — ?cid=0xxxxxxxxxx → no `xxxxxxxxxx` in key', key, 'xxxxxxxxxx', 'notContain');
}

// T3
{
    const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:cafebabe';
    const key = getCanonicalDbKey(url);
    console.log(`  T3 input:  ${url}`);
    console.log(`  T3 output: ${key}`);
    check('T3 — !1s no 0x prefix → no cafebabe cid in key', key, '?cid=0xdeadbeef%3Acafebabe', 'notContain');
}

// T4
{
    const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xcafebabe';
    const key = getCanonicalDbKey(url);
    console.log(`  T4 input:  ${url}`);
    console.log(`  T4 output: ${key}`);
    check('T4 — !1s canonical (backward compat) → ?cid=0xdeadbeef%3A0xcafebabe present', key, '?cid=0xdeadbeef%3A0xcafebabe', 'contain');
}

console.log('\n=== EXISTING snapshot tests (11) — regression guard ===\n');

// E1
{
    const url = 'https://www.google.com/maps/place/Pizzeria/?cid=0x123abc:0x456def';
    const key = getCanonicalDbKey(url);
    console.log(`  E1 output: ${key}`);
    check('E1 — raw `:` cid → encoded `%3A`', key, 'https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def');
}

// E2
{
    const url = 'https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def';
    const key = getCanonicalDbKey(url);
    console.log(`  E2 output: ${key}`);
    check('E2 — already-encoded `%3A` cid preserved', key, 'https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def');
}

// E3
{
    const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xfeedface';
    const key = getCanonicalDbKey(url);
    console.log(`  E3 output: ${key}`);
    check('E3 — long-form !1s → short ?cid=', key, '?cid=0xdeadbeef%3A0xfeedface', 'contain');
}

// E4 — degenerate cid `0x:0x` is correctly DISCARDED by the normalizer.
// (Was a born-broken expectation asserting the malformed cid survived; the
//  normalizer deterministically + idempotently drops it — assert the discard.)
{
    const url = 'https://www.google.com/maps/place/X?cid=0x:0x&hl=it&authuser=0';
    const key = getCanonicalDbKey(url);
    console.log(`  E4 output: ${key}`);
    check('E4 — hl/authuser stripped (no hl=)', key, 'hl=', 'notContain');
    check('E4 — hl/authuser stripped (no authuser=)', key, 'authuser=', 'notContain');
    check('E4 — degenerate 0x:0x cid discarded (no cid=)', key, 'cid=', 'notContain');
}

// E5
{
    const url = 'http://www.google.com/maps/place/X?cid=0x1:0x2';
    const key = getCanonicalDbKey(url);
    console.log(`  E5 output: ${key}`);
    check('E5 — http→https forced', key, 'https://', 'startsWith');
}

// E6
{
    const a = getCanonicalDbKey('https://www.google.com/maps/place/X/');
    const b = getCanonicalDbKey('https://www.google.com/maps/place/X');
    console.log(`  E6 a=${a}  b=${b}`);
    check('E6 — trailing slash stripped (a===b)', a, b);
}

// E7
{
    const url = 'https://www.google.com/maps/place/Pizzeria/?cid=0x1:0x2&hl=it';
    const once = getCanonicalDbKey(url);
    const twice = getCanonicalDbKey(once);
    console.log(`  E7 once=${once}  twice=${twice}`);
    check('E7 — idempotent (once===twice)', once, twice);
}

// E8
{
    const url = 'import://bulk/abc123';
    const key = getCanonicalDbKey(url);
    check('E8 — import:// passthrough', key, url);
}

// E9
{
    check('E9a — null → null', getCanonicalDbKey(null), null);
    check('E9b — undefined → undefined', getCanonicalDbKey(undefined), undefined);
    check('E9c — empty → empty', getCanonicalDbKey(''), '');
}

// E10
{
    const key = getCanonicalDbKey('https://www.google.com/search?q=test');
    console.log(`  E10 output: ${key}`);
    check('E10 — non-Maps URL (typeof string)', key, null, 'typeofStr');
    check('E10 — non-Maps URL (length > 0)', key, null, 'gt0');
}

// E11
{
    const key = getCanonicalDbKey('not-a-url');
    console.log(`  E11 output: ${key}`);
    check('E11 — garbage input (typeof string)', key, null, 'typeofStr');
}

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
if (failed > 0) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  - ${f.label}`);
    process.exit(1);
}
process.exit(0);

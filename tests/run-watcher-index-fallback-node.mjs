/**
 * W1 — Index fallback-chains + drift LEDGER (gosom-hardening 2026-07-22).
 *
 *   Run: node tests/run-watcher-index-fallback-node.mjs
 *
 * WHAT THIS GUARDS
 * ────────────────
 * The drift-canary in content/gmb/maps-state-watcher.js used to only
 * *detect + null* an implausible value. W1 upgrades it to *detect → try
 * known alternate index paths → null only if all candidates fail*, and
 * records every fallback recovery in a drift LEDGER (_driftStats.
 * fallbackRecoveries) so a live Google index migration is visible in the
 * console BEFORE it silently empties ~27 export columns.
 *
 * This runner loads the REAL production source verbatim into a Node vm
 * (same technique as tests/runtime/run-watcher-replay-node.mjs) and reaches
 * the IIFE internals through a gated, test-only hook
 * (window.__gmpStateWatcherTestHooks, attached only when
 * window.__gmpStateWatcherExposeInternals is set — never in production).
 *
 * Contract (handoff §3 + task, refined by §11 ADDENDUM empirical probe:
 * [34]/[88] carry NO status/hours in list-state, so every field is
 * single-candidate today — the fallback path is exercised here by injecting
 * a test-only 2nd candidate through the same FIELD_PATHS mechanism):
 *   1. primary present & valid            → value, no ledger increment
 *   2. primary invalid + valid alternate  → alternate, ledger fellback[1]++
 *   3. neither present/valid              → null (parity with today)
 *   4. property: any single-index deletion → recovered OR null, NEVER
 *      a type-wrong value shipped (anti-regression invariant)
 *   5. fault-injection on the REAL fixture: delete [4][7] → rating null,
 *      no crash, other fields intact
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WATCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js');
const FIXTURE = join(__dirname, 'runtime', 'fixtures', 'maps-jspb-pizzerie-milano-2026-05-29.json');
// Private Maps capture, gitignored (real businesses). Sections 0-3 use inline
// synthetic records and always run; 4-5 need the capture and SKIP without it.
const HAS_FIXTURE = existsSync(FIXTURE);

let passed = 0, failed = 0;
const failures = [];
const check = (label, cond) => {
    if (cond) { passed++; console.log(`  PASS: ${label}`); }
    else { failed++; console.log(`  FAIL: ${label}`); failures.push(label); }
};
const checkEq = (label, actual, expected) => {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (!eq) label += ` (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`;
    check(label, eq);
};

// ── Load the REAL source into a Node vm with a minimal browser shim, and
//    request the gated test hook. Fresh instance per call → test isolation
//    (the drift ledger is module-level state inside the IIFE).
function freshWatcher() {
    const sandbox = {};
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console: { log() {}, info() {}, debug() {}, warn() {}, error() {} },
        Date, JSON, Object, Array, WeakSet, Set, Map, Math,
        parseInt, parseFloat, Number, String, Boolean, RegExp, Error, isFinite,
        setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
        Event: class { constructor(t) { this.type = t; } },
        location: {
            origin: 'https://www.google.com',
            href: 'https://www.google.com/maps/search/pizzerie+milano',
            pathname: '/maps/search/pizzerie+milano', hash: '',
            replace() {}, reload() {}
        },
        history: { pushState() {}, replaceState() {} },
        localStorage: { getItem: () => null, setItem() {} },
        sessionStorage: { getItem: () => null, setItem() {} },
        APP_INITIALIZATION_STATE: undefined,
        // Gate: production never sets this, so the hook is never attached there.
        __gmpStateWatcherExposeInternals: true
    });
    sandbox.addEventListener = () => {};
    sandbox.removeEventListener = () => {};
    sandbox.dispatchEvent = () => true;
    sandbox.postMessage = () => {};
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(WATCHER_SRC, 'utf8'), sandbox, { filename: 'maps-state-watcher.js' });
    return sandbox.__gmpStateWatcherTestHooks;
}

// ── A synthetic, valid business `inner` (mirrors the live JSPB shape).
function makeInner(overrides = {}) {
    const i = new Array(260).fill(null);
    i[2] = ['Via Giovanni da Procida, 1', '20149 Milano MI'];
    i[4] = [null, null, '20-30 €', [null, '3.898 recensioni', null, null], null, null, null, 4.8, 3898];
    i[7] = ['https://www.example.com/', 'example.com'];
    i[9] = [null, null, 45.4790387, 9.1628567];
    i[10] = '0x4786c19359126e15:0x2797dfe4c7ad7f12';
    i[11] = 'Test Pizzeria';
    i[13] = ['Pizzeria'];
    i[39] = 'Via Giovanni da Procida, 1, 20149 Milano MI';
    i[78] = 'ChIJFW4SWZPBhkcREn-tx-Tflyc';
    i[110] = 'it';
    i[166] = 'Milano MI';
    i[183] = [null, [null, null, null, null, '20149', 'Milano MI']];
    i[203] = [
        [['martedì', 2, [2026, 5, 29], [['12:30–15', [[12, 30], [15]]]], 0, 1]],
        [null, null, null, null, ['Aperto · Chiude alle ore 23'], null, null, null, ['Aperto']]
    ];
    i[243] = 'IT';
    Object.assign(i, overrides);
    return i;
}

console.log('\n[W1] index fallback-chains + drift ledger — RED contract\n');

// ── 0. Test hook must be reachable (RED marker: absent in pre-W1 code).
{
    const h = freshWatcher();
    check('test hook __gmpStateWatcherTestHooks is exposed under the gate', !!h);
    if (!h) {
        console.log('\n[W1] FATAL: no test hook — W1 not implemented yet (expected RED).');
        console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
        process.exit(1);
    }
    check('hook exposes getFirstValid', typeof h.getFirstValid === 'function');
    check('hook exposes extractBusiness', typeof h.extractBusiness === 'function');
    check('hook exposes FIELD_PATHS table', h.FIELD_PATHS && typeof h.FIELD_PATHS === 'object');
    check('hook exposes driftStats ledger', h.driftStats && typeof h.driftStats === 'object');
    check('ledger has fallbackRecoveries bucket', h.driftStats && typeof h.driftStats.fallbackRecoveries === 'object');
    check('FIELD_PATHS.ratingDecimal is declared', !!(h.FIELD_PATHS && h.FIELD_PATHS.ratingDecimal));
}

// ── 1. Primary present & valid → value, no ledger increment.
{
    const h = freshWatcher();
    const biz = h.extractBusiness(makeInner());
    checkEq('primary rating returned unchanged', biz.ratingDecimal, 4.8);
    checkEq('no fallback recorded for ratingDecimal',
        h.driftStats.fallbackRecoveries['ratingDecimal:fellback[1]'] || 0, 0);
    check('ledger empty on a clean record', Object.keys(h.driftStats.fallbackRecoveries).length === 0);
}

// ── 2. Primary invalid + valid alternate → alternate value + ledger fellback[1]++.
//     Inject a test-only 2nd candidate through the FIELD_PATHS mechanism.
{
    const h = freshWatcher();
    const before = h.driftStats.fallbackRecoveries['ratingDecimal:fellback[1]'] || 0;
    // Point the alternate at a spare top-level slot.
    h.FIELD_PATHS.ratingDecimal.paths = [[4, 7], [250]];
    const inner = makeInner();
    inner[4][7] = 42;   // implausible primary (out of [0,5])
    inner[250] = 4.2;   // plausible alternate
    const biz = h.extractBusiness(inner);
    checkEq('rating recovered from alternate candidate', biz.ratingDecimal, 4.2);
    checkEq('ledger ratingDecimal:fellback[1] incremented',
        h.driftStats.fallbackRecoveries['ratingDecimal:fellback[1]'] || 0, before + 1);
}

// ── 2b. Status also flows through getFirstValid — fallback on a missing primary.
{
    const h = freshWatcher();
    h.FIELD_PATHS.openStatusShort.paths = [[203, 1, 8, 0], [251]];
    const inner = makeInner();
    inner[203][1][8] = null;   // primary openStatusShort now missing
    inner[251] = 'Aperto';     // alternate
    const biz = h.extractBusiness(inner);
    checkEq('openStatusShort recovered from alternate', biz.openStatusShort, 'Aperto');
    checkEq('ledger openStatusShort:fellback[1] incremented',
        h.driftStats.fallbackRecoveries['openStatusShort:fellback[1]'] || 0, 1);
}

// ── 3. Neither present/valid → null (parity with today), no fallback recorded.
{
    const h = freshWatcher();
    const inner = makeInner();
    inner[4][7] = 42;   // implausible, single candidate → no recovery possible
    const biz = h.extractBusiness(inner);
    checkEq('implausible primary with no alternate → null (parity)', biz.ratingDecimal, null);
    checkEq('no fallback recorded when nothing recovers',
        Object.keys(h.driftStats.fallbackRecoveries).length, 0);
}

// ── 3b. IT-gate for postcode is unchanged: a bad IT postcode is nulled by the
//        canary (last line of defense), NOT by getFirstValid, and a foreign
//        non-\d{5} postcode is never dropped.
{
    const h = freshWatcher();
    const badIt = makeInner();
    badIt[183][1][4] = '99';          // 2 digits, claims IT
    const bizIt = h.extractBusiness(badIt);
    checkEq('bad IT postcode nulled by canary', bizIt.postcode, null);

    const foreign = makeInner();
    foreign[243] = 'GB';
    foreign[183][1][4] = 'SW1A 1AA';  // valid UK postcode, not \d{5}
    const bizGb = h.extractBusiness(foreign);
    checkEq('foreign postcode never dropped', bizGb.postcode, 'SW1A 1AA');
}

// ── 4. Property test on the REAL fixture: any single-index deletion recovers
//       or nulls — NEVER ships a type-wrong value.
if (HAS_FIXTURE) {
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    const raw = fixture.jspb;
    const parsed = JSON.parse(raw.slice(raw.indexOf('\n') + 1));
    const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;
    const inners = [];
    (function walk(n) {
        if (!Array.isArray(n)) return;
        const inner = n[1];
        if (Array.isArray(inner) && inner.length > 10 && typeof inner[10] === 'string' && CID_RE.test(inner[10])) {
            inners.push(inner);
        }
        for (const c of n) walk(c);
    })(parsed);
    check('fixture yielded businesses for the property test', inners.length >= 5);

    const h = freshWatcher();
    const typeOk = (biz) =>
        (biz.ratingDecimal == null || (typeof biz.ratingDecimal === 'number' && biz.ratingDecimal >= 0 && biz.ratingDecimal <= 5)) &&
        (biz.countryCode == null || /^[A-Z]{2}$/.test(biz.countryCode)) &&
        (biz.postcode == null || typeof biz.postcode === 'string') &&
        (biz.openStatusShort == null || typeof biz.openStatusShort === 'string') &&
        (biz.openStatusFull == null || typeof biz.openStatusFull === 'string') &&
        (biz.hoursWeekly == null || Array.isArray(biz.hoursWeekly));

    let violations = 0, crashes = 0;
    const indices = [4, 9, 11, 203, 183, 243, 110, 76, 100, 178, 46, 7, 37, 57];
    const base = inners[0];
    for (const idx of indices) {
        const clone = JSON.parse(JSON.stringify(base));
        clone[idx] = undefined;
        try {
            const biz = h.extractBusiness(clone);
            if (biz && !typeOk(biz)) violations++;
        } catch { crashes++; }
    }
    checkEq('no type-wrong value shipped under any single-index deletion', violations, 0);
    checkEq('no crash under any single-index deletion', crashes, 0);
}

// ── 5. Fault-injection on the REAL fixture: delete [4][7] → rating null,
//       no crash, other fields intact.
if (HAS_FIXTURE) {
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    const raw = fixture.jspb;
    const parsed = JSON.parse(raw.slice(raw.indexOf('\n') + 1));
    const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;
    let target = null;
    (function walk(n) {
        if (target || !Array.isArray(n)) return;
        const inner = n[1];
        if (Array.isArray(inner) && inner.length > 10 && typeof inner[10] === 'string' && CID_RE.test(inner[10])) {
            target = inner; return;
        }
        for (const c of n) walk(c);
    })(parsed);

    const h = freshWatcher();
    const good = h.extractBusiness(JSON.parse(JSON.stringify(target)));
    check('baseline fixture record has a numeric rating', typeof good.ratingDecimal === 'number');

    const injured = JSON.parse(JSON.stringify(target));
    injured[4][7] = undefined;   // delete the rating slot
    let biz = null, threw = false;
    try { biz = h.extractBusiness(injured); } catch { threw = true; }
    check('extraction did not crash on deleted [4][7]', !threw && !!biz);
    checkEq('rating is null after [4][7] deletion', biz && biz.ratingDecimal, null);
    checkEq('title intact after fault-injection', biz && biz.title, good.title);
    checkEq('cid intact after fault-injection', biz && biz.cid, good.cid);
    checkEq('website intact after fault-injection', biz && biz.website, good.website);
    checkEq('countryCode intact after fault-injection', biz && biz.countryCode, good.countryCode);
}

console.log(`\n${'='.repeat(60)}`);
console.log(`RESULT: ${passed} passed, ${failed} failed`);
console.log('='.repeat(60));
if (failed > 0) {
    console.log('\nFAILURES:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
if (!HAS_FIXTURE) {
    console.log(`\nSKIP: sections 4-5, private fixture absent (${FIXTURE}); sections 0-3 passed.`);
    process.exit(77);
}
console.log('\nAll W1 fallback-chain + ledger assertions passed.');

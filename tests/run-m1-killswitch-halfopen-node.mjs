/**
 * M1 (reliability, 2026-08-18) — the detail-fetcher kill-switch must recover
 * from TRANSIENT failure bursts via a TEMPORAL HALF-OPEN, not stay dead until
 * page reload.
 *
 * Pre-fix: 3 consecutive fetch failures (wifi flap, momentary Google 5xx)
 * trip the kill-switch and the ONLY recovery is the MAIN-world console hook
 * `__ghostMapDetailFetcherReset()` — the header comment even claimed a
 * "reset() called from ISOLATED side" that never existed. Enrichment stayed
 * dead forever for ordinary users.
 *
 * Fix contract pinned here (temporal half-open circuit breaker, closure-only):
 *   1. 3 consecutive failures still trip the switch (baseline unchanged)
 *   2. WITHIN the cooldown a request is still refused ('kill_switch_tripped',
 *      zero fetch) — the anti-abuse rate-limit survives
 *   3. AFTER the cooldown the next legitimate request is attempted as a
 *      single half-open probe; success => switch fully reset (subsequent
 *      requests flow immediately, no further waiting)
 *   4. probe success re-broadcasts KILL_SWITCH_CHANNEL {tripped:false} so
 *      the UI banner clears (B2-4 parity with the console reset hook)
 *   5. probe failure => exactly ONE fetch spent, immediate re-trip with a
 *      FRESH cooldown (next request refused with zero fetch); a later
 *      healthy probe still recovers
 *   6. only ONE probe slot per cooldown window — a second request racing the
 *      in-flight probe is refused without fetching
 *   7. the console reset hook keeps working (recovery without waiting)
 *   8. the header comment tells the truth: no phantom ISOLATED reset,
 *      half-open documented, cooldown constant in CONFIG
 *
 * THREAT MODEL (honest): NO new page-forgeable reset channel is introduced.
 * A hostile page spamming forged requests at a tripped switch previously got
 * ZERO fetches; now it gets at most ONE probe per cooldown window (>=120s) —
 * negligible next to the continuous 3-concurrent traffic the same page can
 * drive while the switch is NOT tripped. The probe is claimed only after
 * SEC-01 payload validation, so garbage cannot consume the slot.
 *
 * Harness: loads the REAL content/gmb/detail-fetcher.js verbatim in a Node vm
 * (same pattern as tests/run-s2-detail-request-flag-gate-node.mjs) with the
 * network mocked + a controllable Date.now (the cooldown is wall-clock based,
 * so the test time-travels instead of sleeping).
 *
 * Run: node tests/run-m1-killswitch-halfopen-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const FETCHER_PATH = join(ROOT, 'content', 'gmb', 'detail-fetcher.js');
const FETCHER_SRC = readFileSync(FETCHER_PATH, 'utf8');

let passed = 0, failed = 0;
const check = (label, cond) => {
    if (cond) { passed++; console.log(`  PASS: ${label}`); }
    else { failed++; console.log(`  FAIL: ${label}`); }
};

const COOLDOWN_MS = 120_000; // must mirror CONFIG.killSwitchCooldownMs (pinned in M1.8)

// Minimal well-formed /preview/place body (XSSI prefix + JSON) — ok:true path.
const GOOD_BODY = ")]}'\n[[null,\"+39 02 1234567\"]]";

// The EXACT payload shape observer.js:_idsFromUrl emits (mirrors SEC-01/S2).
const LEGIT_PAYLOAD = {
    cid: '0x477fe3c677068569:0xb8581f2aed4fc63',
    fid: '/g/11abc_def',
    placeId: 'ChIJrTLr-GyuEmsRBfy61i59si0',
    lat: 41.9028, lng: 12.4964, query: 'place',
};

const OK_FETCH = () => Promise.resolve({
    status: 200,
    headers: { get: (h) => (/^content-type$/i.test(h) ? 'application/json; charset=UTF-8' : null) },
    text: () => Promise.resolve(GOOD_BODY),
});
// 400 + HTML body => non-retryable (CT-1) => one attempt per request, no backoff sleeps.
const FAIL_FETCH = () => Promise.resolve({
    status: 400,
    headers: { get: (h) => (/^content-type$/i.test(h) ? 'text/html' : null) },
    text: () => Promise.resolve('<html>bad request</html>'),
});

/**
 * vm sandbox running the REAL detail-fetcher with: counting mock fetch,
 * enabled feature flag, controllable Date.now, and a KILL_SWITCH_CHANNEL
 * message capture. Timers stay real (jitter is 50-150ms — cheap).
 */
function makeHarness() {
    const listeners = {};
    const sandbox = {};
    let srcRef = sandbox;
    const state = {
        fetchCalls: 0,
        fetchImpl: OK_FETCH,
        now: 1_000_000_000,           // fake epoch ms — advance() time-travels
        killSwitchMessages: [],       // captured 'gmp:detail:kill-switch' posts
    };
    const advance = (ms) => { state.now += ms; };
    // detail-fetcher only ever calls Date.now() — a now-only stand-in is enough.
    const FakeDate = { now: () => state.now };
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console, JSON, Object, Array, Set, Map, WeakSet, Math,
        parseInt, parseFloat, Number, String, Boolean, RegExp, Error, Promise, Symbol,
        Date: FakeDate,
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t),
        performance: { now: () => state.now },
        AbortController, DOMException,
        fetch: (...args) => { state.fetchCalls++; return state.fetchImpl(...args); },
        location: { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/pizzerie+milano' },
        // Feature enabled — M1 is about the kill-switch, not the S2 gate.
        localStorage: { getItem: (k) => (k === 'gmp.detailFetchEnabled' ? '1' : null), setItem() {} },
    });
    sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
    sandbox.postMessage = (data, origin) => {
        const evt = { source: srcRef, data, origin };
        (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch { /* ignore */ } });
    };
    vm.createContext(sandbox);
    srcRef = vm.runInContext('globalThis', sandbox);
    vm.runInContext(FETCHER_SRC, sandbox, { filename: 'detail-fetcher.js' });

    sandbox.addEventListener('message', (e) => {
        if (e && e.data && e.data.type === 'gmp:detail:kill-switch') {
            state.killSwitchMessages.push(e.data);
        }
    });

    /** Post a gmp:detail:request; resolve with the matching response, or null after graceMs. */
    function sendRequest(payload, { id = `m1_${Math.random().toString(36).slice(2, 8)}`, graceMs = 8000 } = {}) {
        return new Promise((resolve) => {
            const timer = setTimeout(() => { resolve(null); }, graceMs);
            sandbox.addEventListener('message', function onMsg(e) {
                if (e && e.data && e.data.type === 'gmp:detail:response' && e.data.id === id) {
                    clearTimeout(timer);
                    sandbox.removeEventListener('message', onMsg);
                    resolve(e.data);
                }
            });
            sandbox.postMessage({ type: 'gmp:detail:request', id, payload }, sandbox.location.origin);
        });
    }
    /** Fire a request WITHOUT awaiting (race tests) — returns the same promise. */
    const fireRequest = (payload, opts) => sendRequest(payload, opts);

    async function tripSwitch() {
        state.fetchImpl = FAIL_FETCH;
        for (let i = 0; i < 3; i++) await sendRequest(LEGIT_PAYLOAD);
        state.fetchImpl = OK_FETCH;
    }

    return { sandbox, state, sendRequest, fireRequest, advance, tripSwitch };
}

// ═══ M1.1 baseline: 3 consecutive failures still trip the switch ═══
console.log('\n=== M1.1: 3 consecutive failures trip the kill-switch (baseline) ===');
const h = makeHarness();
await h.tripSwitch();
check('3 failed requests consumed 3 fetches', h.state.fetchCalls === 3);
check('trip broadcast emitted (tripped:true)',
    h.state.killSwitchMessages.some(m => m.tripped === true));
check('stats report killSwitch=true', h.sandbox.__ghostMapDetailFetcherStats().killSwitch === true);

// ═══ M1.2 within cooldown: still refused, zero fetch (anti-abuse survives) ═══
console.log('\n=== M1.2: request WITHIN the cooldown is still refused with zero fetch ===');
h.advance(COOLDOWN_MS - 1000); // 119s < 120s
{
    const resp = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check("refused with error 'kill_switch_tripped'",
        !!resp && resp.ok === false && resp.error === 'kill_switch_tripped');
    check('no fetch fired inside the cooldown', h.state.fetchCalls === 3);
}

// ═══ M1.3 CORE (RED pre-fix): after cooldown, half-open probe + full reset on success ═══
console.log('\n=== M1.3: after the cooldown the next request is PROBED; success resets the switch ===');
h.advance(2000); // 121s since trip — cooldown elapsed, network healthy (OK_FETCH)
{
    const probe = await h.sendRequest(LEGIT_PAYLOAD);
    check('half-open probe actually fetched (was: refused forever pre-fix)',
        h.state.fetchCalls === 4);
    check('probe response ok:true', !!probe && probe.ok === true);
    check('switch reset by probe success (stats.killSwitch=false)',
        h.sandbox.__ghostMapDetailFetcherStats().killSwitch === false);
    // Fully closed: the NEXT request flows immediately, no new cooldown wait.
    const next = await h.sendRequest(LEGIT_PAYLOAD);
    check('subsequent request flows immediately after recovery',
        h.state.fetchCalls === 5 && !!next && next.ok === true);
}

// ═══ M1.4 probe success re-broadcasts tripped:false (UI banner clears, B2-4 parity) ═══
console.log('\n=== M1.4: probe success broadcasts KILL_SWITCH_CHANNEL tripped:false ===');
check('reset broadcast emitted after half-open success',
    h.state.killSwitchMessages.some(m => m.tripped === false));

// ═══ M1.5 probe failure: one fetch spent, immediate re-trip with FRESH cooldown ═══
console.log('\n=== M1.5: half-open probe failure re-trips with a fresh cooldown ===');
{
    const h2 = makeHarness();
    await h2.tripSwitch();                    // fetchCalls = 3
    h2.advance(COOLDOWN_MS + 1000);
    h2.state.fetchImpl = FAIL_FETCH;          // network still down at probe time
    const probe = await h2.sendRequest(LEGIT_PAYLOAD);
    check('failed probe spent exactly ONE fetch', h2.state.fetchCalls === 4);
    check('failed probe reported as failure', !!probe && probe.ok === false);
    check('switch re-tripped', h2.sandbox.__ghostMapDetailFetcherStats().killSwitch === true);
    // Fresh cooldown: an immediate follow-up must be refused WITHOUT fetching.
    h2.state.fetchImpl = OK_FETCH;
    const refused = await h2.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check('request right after failed probe refused with zero fetch (cooldown re-armed)',
        h2.state.fetchCalls === 4 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');
    // A later healthy probe still recovers.
    h2.advance(COOLDOWN_MS + 1000);
    const recovered = await h2.sendRequest(LEGIT_PAYLOAD);
    check('next-window healthy probe recovers',
        h2.state.fetchCalls === 5 && !!recovered && recovered.ok === true);
}

// ═══ M1.6 single probe slot: a racing second request cannot piggyback ═══
console.log('\n=== M1.6: only ONE probe per window — racing request refused without fetch ===');
{
    const h3 = makeHarness();
    await h3.tripSwitch();                    // fetchCalls = 3
    h3.advance(COOLDOWN_MS + 1000);
    const pA = h3.fireRequest(LEGIT_PAYLOAD, { id: 'm1_race_a' });
    const pB = h3.fireRequest(LEGIT_PAYLOAD, { id: 'm1_race_b', graceMs: 1500 });
    const [respA, respB] = await Promise.all([pA, pB]);
    check('exactly one probe fetch fired for two racing requests', h3.state.fetchCalls === 4);
    check('first (probe) request succeeded', !!respA && respA.ok === true);
    check("second request refused 'kill_switch_tripped' while probe in flight",
        !!respB && respB.ok === false && respB.error === 'kill_switch_tripped');
}

// ═══ M1.7 console reset hook unchanged: recovery without waiting ═══
console.log('\n=== M1.7: __ghostMapDetailFetcherReset still works inside the cooldown ===');
{
    const h4 = makeHarness();
    await h4.tripSwitch();                    // fetchCalls = 3, cooldown NOT elapsed
    h4.sandbox.__ghostMapDetailFetcherReset();
    const resp = await h4.sendRequest(LEGIT_PAYLOAD);
    check('post-reset request fetches ok with no time travel',
        h4.state.fetchCalls === 4 && !!resp && resp.ok === true);
    check('reset hook broadcast tripped:false (B2-4 unchanged)',
        h4.state.killSwitchMessages.some(m => m.tripped === false));
}

// ═══ M1.8 the comment tells the truth (light static pins) ═══
console.log('\n=== M1.8: header comment corrected + cooldown constant pinned ===');
check('no more phantom "reset() is called from ISOLATED" claim',
    !/reset\(\)\s+is\s+called\s+from\s+ISOLATED/.test(FETCHER_SRC));
check('half-open recovery documented in source', /half-open/i.test(FETCHER_SRC));
check('CONFIG.killSwitchCooldownMs = 120000 (test mirrors this constant)',
    /killSwitchCooldownMs:\s*120000/.test(FETCHER_SRC));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

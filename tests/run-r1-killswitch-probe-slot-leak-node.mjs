/**
 * R1 (reliability, 2026-08-18) — the half-open probe slot must be released
 * on EVERY probe-completion path, not only when the failure counter is
 * still at/above the trip threshold.
 *
 * Pre-fix hole (adversarial review of M1, commit a716518): the re-trip of a
 * FAILED half-open probe relied on the invariant "while tripped,
 * consecutiveFails never drops below the threshold, so a failed probe always
 * lands in the generic trip block". That invariant is FALSE: a request
 * dispatched BEFORE the trip that resolves with SUCCESS after it zeroes
 * `consecutiveFails` (fetchPlaceDetail success path). Fatal sequence:
 *
 *   trip (3 fails) with a 4th PRE-TRIP request still in flight
 *   → the 4th resolves ok → consecutiveFails = 0 (switch stays tripped)
 *   → cooldown elapses → probe starts (halfOpenProbeInflight = true)
 *   → probe FAILS → consecutiveFails = 1 < 3 → generic trip block skipped
 *   → halfOpenProbeInflight leaks true FOREVER → every future request is
 *     refused by the "probe already in flight" guard → enrichment dead
 *     until page reload (the M1 bug reintroduced, in worse form).
 *
 * Fix contract pinned here (probe completion is its OWN path):
 *   R1.1 the fatal sequence above: failed probe with a zeroed counter
 *        re-trips UNCONDITIONALLY (fresh cooldown, slot released) and the
 *        NEXT window probes again and recovers.
 *   R1.2 symmetric late arrival: a PRE-TRIP request resolving with FAILURE
 *        after the trip is harmless — counter rises above threshold, the
 *        cooldown is re-anchored, no slot leak, recovery still works.
 *   R1.3 a probe that THROWS before any fetch (encodeURIComponent URIError
 *        on a lone-surrogate fid — passes SEC-01 validation) must also
 *        release the slot: re-trip, next window recovers.
 *   R1.4 a probe that exhausts its INTERNAL retries on timeout (rejected
 *        fetch, AbortError) is a single final failure: re-trip once, slot
 *        released, next window recovers.
 *
 * Harness: same pattern as tests/run-m1-killswitch-halfopen-node.mjs — the
 * REAL content/gmb/detail-fetcher.js verbatim in a Node vm, mocked network,
 * controllable Date.now (time-travel instead of sleeping the cooldown).
 *
 * Run: node tests/run-r1-killswitch-probe-slot-leak-node.mjs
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

const COOLDOWN_MS = 120_000; // mirrors CONFIG.killSwitchCooldownMs (pinned in M1.8)

const GOOD_BODY = ")]}'\n[[null,\"+39 02 1234567\"]]";
const okResponse = () => ({
    status: 200,
    headers: { get: (h) => (/^content-type$/i.test(h) ? 'application/json; charset=UTF-8' : null) },
    text: () => Promise.resolve(GOOD_BODY),
});
// 400 + HTML body => non-retryable (CT-1) => exactly one fetch per request.
const failResponse = () => ({
    status: 400,
    headers: { get: (h) => (/^content-type$/i.test(h) ? 'text/html' : null) },
    text: () => Promise.resolve('<html>bad request</html>'),
});
const OK_FETCH = () => Promise.resolve(okResponse());
const FAIL_FETCH = () => Promise.resolve(failResponse());

const LEGIT_PAYLOAD = {
    cid: '0x477fe3c677068569:0xb8581f2aed4fc63',
    fid: '/g/11abc_def',
    placeId: 'ChIJrTLr-GyuEmsRBfy61i59si0',
    lat: 41.9028, lng: 12.4964, query: 'place',
};

/** Real-time poll (test-realm Date, NOT the mocked sandbox one). */
async function waitFor(cond, ms = 4000, step = 20) {
    const t0 = Date.now();
    while (!cond()) {
        if (Date.now() - t0 > ms) return false;
        await new Promise(r => setTimeout(r, step));
    }
    return true;
}

function makeHarness() {
    const listeners = {};
    const sandbox = {};
    let srcRef = sandbox;
    const state = {
        fetchCalls: 0,
        fetchImpl: OK_FETCH,
        now: 1_000_000_000,
        killSwitchMessages: [],
    };
    const advance = (ms) => { state.now += ms; };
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
        localStorage: { getItem: (k) => (k === 'gmp.detailFetchEnabled' ? '1' : null), setItem() {} },
        encodeURIComponent, decodeURIComponent,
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

    function sendRequest(payload, { id = `r1_${Math.random().toString(36).slice(2, 8)}`, graceMs = 8000 } = {}) {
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
    const fireRequest = (payload, opts) => sendRequest(payload, opts);
    const stats = () => sandbox.__ghostMapDetailFetcherStats();

    async function tripSwitch() {
        state.fetchImpl = FAIL_FETCH;
        for (let i = 0; i < 3; i++) await sendRequest(LEGIT_PAYLOAD);
        state.fetchImpl = OK_FETCH;
    }

    return { sandbox, state, sendRequest, fireRequest, advance, tripSwitch, stats };
}

// ═══ R1.1 CORE (RED pre-fix): late pre-trip SUCCESS poisons the counter,
//     the failed probe must STILL re-trip and release the slot ═══
console.log('\n=== R1.1: failed probe with zeroed counter re-trips; next window recovers ===');
{
    const h = makeHarness();
    // 4th request dispatched PRE-TRIP: its fetch hangs until we release it.
    let releasePreTrip;
    const preTripGate = new Promise(r => { releasePreTrip = r; });
    h.state.fetchImpl = () => preTripGate;
    const preTrip = h.fireRequest(LEGIT_PAYLOAD, { id: 'r1_pretrip', graceMs: 30000 });
    const started = await waitFor(() => h.state.fetchCalls === 1);
    check('pre-trip request in flight (fetch started before the trip)', started);

    // 3 fast failures trip the switch while the pre-trip request is in flight.
    h.state.fetchImpl = FAIL_FETCH;
    for (let i = 0; i < 3; i++) await h.sendRequest(LEGIT_PAYLOAD);
    check('switch tripped (3 fails, 4 fetches total)',
        h.stats().killSwitch === true && h.state.fetchCalls === 4);
    check('counter at threshold before the late arrival', h.stats().consecutiveFails === 3);

    // The pre-trip request now resolves with SUCCESS: counter drops to 0,
    // switch stays tripped — the exact precondition of the fatal sequence.
    releasePreTrip(okResponse());
    const late = await preTrip;
    check('late pre-trip success reported ok:true', !!late && late.ok === true);
    check('counter poisoned to 0 while still tripped',
        h.stats().consecutiveFails === 0 && h.stats().killSwitch === true);

    // Cooldown elapses; network is down again: the probe FAILS with counter 0→1.
    h.advance(COOLDOWN_MS + 1000);
    h.state.fetchImpl = FAIL_FETCH;
    const probe = await h.sendRequest(LEGIT_PAYLOAD);
    check('failed probe spent exactly one fetch', h.state.fetchCalls === 5 && !!probe && probe.ok === false);
    check('still tripped after failed probe', h.stats().killSwitch === true);

    // Fresh cooldown must be re-armed: immediate follow-up refused, zero fetch.
    h.state.fetchImpl = OK_FETCH;
    const refused = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check('request right after failed probe refused with zero fetch',
        h.state.fetchCalls === 5 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');

    // RED CORE: pre-fix halfOpenProbeInflight leaks true forever — the next
    // window never probes again and enrichment is dead until reload.
    h.advance(COOLDOWN_MS + 1000);
    const recovered = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 4000 });
    check('next-window probe FIRES (slot was released, not leaked)', h.state.fetchCalls === 6);
    check('next-window probe recovers (ok:true)', !!recovered && recovered.ok === true);
    check('breaker fully closed after recovery', h.stats().killSwitch === false);
}

// ═══ R1.2 symmetric pin: late pre-trip FAILURE after the trip is harmless ═══
console.log('\n=== R1.2: late pre-trip FAILURE post-trip — counter above threshold, no anomaly ===');
{
    const h = makeHarness();
    let releasePreTrip;
    const preTripGate = new Promise(r => { releasePreTrip = r; });
    h.state.fetchImpl = () => preTripGate;
    const preTrip = h.fireRequest(LEGIT_PAYLOAD, { id: 'r1_pretrip_fail', graceMs: 30000 });
    await waitFor(() => h.state.fetchCalls === 1);

    h.state.fetchImpl = FAIL_FETCH;
    for (let i = 0; i < 3; i++) await h.sendRequest(LEGIT_PAYLOAD);
    check('switch tripped', h.stats().killSwitch === true && h.state.fetchCalls === 4);

    // Mid-cooldown the pre-trip request resolves with FAILURE (400+HTML,
    // non-retryable — no extra fetch): counter rises ABOVE the threshold.
    h.advance(60_000);
    releasePreTrip(failResponse());
    const late = await preTrip;
    check('late pre-trip failure reported ok:false', !!late && late.ok === false);
    check('counter above threshold, still tripped, no extra fetch',
        h.stats().consecutiveFails === 4 && h.stats().killSwitch === true && h.state.fetchCalls === 4);

    // The late failure re-anchors the cooldown: 119s after the re-anchor a
    // request is still refused with zero fetch...
    h.advance(COOLDOWN_MS - 1000);
    h.state.fetchImpl = OK_FETCH;
    const refused = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check('cooldown re-anchored by the late failure (refused, zero fetch)',
        h.state.fetchCalls === 4 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');

    // ...and once the re-anchored window elapses, a healthy probe recovers.
    h.advance(2000);
    const recovered = await h.sendRequest(LEGIT_PAYLOAD);
    check('healthy probe recovers after re-anchored window (no slot leak)',
        h.state.fetchCalls === 5 && !!recovered && recovered.ok === true && h.stats().killSwitch === false);
}

// ═══ R1.3 (RED pre-fix): probe that THROWS before any fetch releases the slot ═══
console.log('\n=== R1.3: probe throwing synchronously (URIError on lone-surrogate fid) releases the slot ===');
{
    const h = makeHarness();
    await h.tripSwitch(); // fetchCalls = 3
    h.advance(COOLDOWN_MS + 1000);
    h.state.fetchImpl = OK_FETCH;
    // Passes SEC-01 (no control chars, no !?&#) but encodeURIComponent throws
    // URIError on the lone surrogate — the probe dies BEFORE any fetch.
    const badFid = { ...LEGIT_PAYLOAD, fid: '/g/11abc\uD800' };
    const thrown = await h.sendRequest(badFid, { graceMs: 4000 });
    check('throwing probe completes ok:false with ZERO fetch (not invalid_payload)',
        h.state.fetchCalls === 3 && !!thrown && thrown.ok === false && thrown.error !== 'invalid_payload');

    // The throw must count as a completed failed probe: re-trip, slot free.
    const refused = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check('request right after throwing probe refused with zero fetch',
        h.state.fetchCalls === 3 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');

    h.advance(COOLDOWN_MS + 1000);
    const recovered = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 4000 });
    check('next-window probe FIRES after throwing probe (slot not leaked)', h.state.fetchCalls === 4);
    check('recovery after throwing probe', !!recovered && recovered.ok === true && h.stats().killSwitch === false);
}

// ═══ R1.4 pin: probe timeout — final failure AFTER internal retries re-trips once ═══
console.log('\n=== R1.4: probe exhausting internal retries on timeout re-trips and releases the slot ===');
{
    const h = makeHarness();
    await h.tripSwitch(); // fetchCalls = 3
    h.advance(COOLDOWN_MS + 1000);
    // Rejected fetch with AbortError — the same shape fetchWithTimeout
    // produces on timeout. Retryable: the probe burns 1 + maxRetries(2)
    // attempts (backoff 2s + 4s real time) before its FINAL failure.
    h.state.fetchImpl = () => Promise.reject(new DOMException('detail fetch timeout 10000ms', 'AbortError'));
    const probe = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 20000 });
    check('timeout probe exhausted internal retries (3 HTTP attempts, one probe)',
        h.state.fetchCalls === 6 && !!probe && probe.ok === false && probe.error === 'timeout');
    check('re-tripped after timeout probe', h.stats().killSwitch === true);

    h.state.fetchImpl = OK_FETCH;
    const refused = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 1500 });
    check('request right after timeout probe refused with zero fetch (fresh cooldown)',
        h.state.fetchCalls === 6 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');

    h.advance(COOLDOWN_MS + 1000);
    const recovered = await h.sendRequest(LEGIT_PAYLOAD);
    check('next-window healthy probe recovers after timeout probe',
        h.state.fetchCalls === 7 && !!recovered && recovered.ok === true && h.stats().killSwitch === false);
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

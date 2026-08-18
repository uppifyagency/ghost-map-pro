/**
 * S2 (security, 2026-08-18) — the MAIN-world detail-fetcher must re-check the
 * feature flag AND the kill-switch INSIDE the `gmp:detail:request` handler,
 * on every request.
 *
 * Pre-fix: the flag (`gmp.detailFetchEnabled` / `__gmpEnableDetailFetch`) was
 * only consulted by the ISOLATED-world observer before SENDING a request and
 * by broadcastFlagState(); the MAIN-world request handler executed an
 * authenticated fetch to /maps/preview/place for ANY well-formed forged
 * postMessage, even with the feature fully disabled. Any same-page script
 * could therefore drive credentialed requests on the user's behalf, with the
 * concurrency cap (3) and the fail-only kill-switch as the only brakes.
 *
 * Fix contract pinned here (defence-in-depth, honest about MAIN-world limits):
 *   1. flag off everywhere + forged request  => ZERO fetch, error 'feature_disabled'
 *   2. localStorage flag on                  => legit flow unchanged (fetch, ok:true)
 *   3. `gmp:detail:config-state` push from ISOLATED (observer.start() bridges
 *      the MAIN-invisible CONFIG.detailFetch.enabled) => requests allowed;
 *      push {enabled:false} closes the gate again
 *   4. window.__gmpEnableDetailFetch console toggle still honoured
 *   5. kill-switch tripped => ZERO fetch at the handler, error 'kill_switch_tripped';
 *      documented reset hook (__ghostMapDetailFetcherReset, M1) still re-opens
 *   6. malformed payload => 'invalid_payload', no throw, no fetch (SEC-01 regression)
 *   7. observer.js start() actually sends the config-state push (static pin)
 *
 * HONEST THREAT MODEL: in MAIN world a page script can re-enable the gate
 * (window flag, localStorage, or forging the config-state push) — the
 * documented console toggles live in page context BY DESIGN, so a
 * page-unreachable gate is impossible without removing them. What this test
 * guarantees is only: disabled feature => a forged request ALONE causes no
 * authenticated fetch, and the closure-private kill-switch is enforced at the
 * point of action.
 *
 * Harness: loads the REAL content/gmb/detail-fetcher.js verbatim in a Node vm
 * (same pattern as tests/runtime/run-detail-fetcher-replay-node.mjs) with only
 * the network mocked + a fetch-call counter.
 *
 * Run: node tests/run-s2-detail-request-flag-gate-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const FETCHER_SRC = readFileSync(join(ROOT, 'content', 'gmb', 'detail-fetcher.js'), 'utf8');
const OBSERVER_SRC = readFileSync(join(ROOT, 'content', 'gmb', 'observer.js'), 'utf8');

let passed = 0, failed = 0;
const check = (label, cond) => {
    if (cond) { passed++; console.log(`  PASS: ${label}`); }
    else { failed++; console.log(`  FAIL: ${label}`); }
};

// Minimal well-formed /preview/place body (XSSI prefix + JSON) — enough for
// tryFetchOnce to classify the response as ok:true.
const GOOD_BODY = ")]}'\n[[null,\"+39 02 1234567\"]]";

// The EXACT payload shape observer.js:_idsFromUrl emits (mirrors SEC-01 test).
const LEGIT_PAYLOAD = {
    cid: '0x477fe3c677068569:0xb8581f2aed4fc63',
    fid: '/g/11abc_def',
    placeId: 'ChIJrTLr-GyuEmsRBfy61i59si0',
    lat: 41.9028, lng: 12.4964, query: 'place',
};

/**
 * Build a vm sandbox running the REAL detail-fetcher with a counting mock
 * fetch. `lsFlags` seeds the mocked localStorage. Returns handles to drive
 * the public postMessage API and inspect fetch usage.
 */
function makeHarness({ lsFlags = {} } = {}) {
    const listeners = {};
    const sandbox = {};
    let srcRef = sandbox;
    const state = {
        fetchCalls: 0,
        // Default network behaviour: 200 + good XSSI body.
        fetchImpl: () => Promise.resolve({
            status: 200,
            headers: { get: (h) => (/^content-type$/i.test(h) ? 'application/json; charset=UTF-8' : null) },
            text: () => Promise.resolve(GOOD_BODY),
        }),
    };
    const ls = { ...lsFlags };
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console, Date, JSON, Object, Array, Set, Map, WeakSet, Math,
        parseInt, parseFloat, Number, String, Boolean, RegExp, Error, Promise, Symbol,
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t),
        performance: { now: () => Date.now() },
        AbortController, DOMException,
        fetch: (...args) => { state.fetchCalls++; return state.fetchImpl(...args); },
        location: { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/pizzerie+milano' },
        localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem(k, v) { ls[k] = String(v); } },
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

    /** Post a gmp:detail:request; resolve with the matching response, or null after graceMs. */
    function sendRequest(payload, { id = `s2_${Math.random().toString(36).slice(2, 8)}`, graceMs = 1500 } = {}) {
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
    /** Forge any raw message (e.g. the ISOLATED config-state push). */
    const post = (data) => sandbox.postMessage(data, sandbox.location.origin);

    return { sandbox, state, sendRequest, post };
}

// ═══ 1. CORE (RED pre-fix): flag off everywhere => forged request MUST NOT fetch ═══
console.log('\n=== S2.1: feature disabled => forged gmp:detail:request causes ZERO fetch ===');
{
    const h = makeHarness(); // no localStorage flag, no window flag, no config push
    const resp = await h.sendRequest(LEGIT_PAYLOAD);
    check('no authenticated fetch fired (fetchCalls === 0)', h.state.fetchCalls === 0);
    check("responds ok:false error:'feature_disabled' (existing error convention)",
        !!resp && resp.ok === false && resp.error === 'feature_disabled');
}

// ═══ 2. Legit flow: localStorage flag on => unchanged ═══
console.log('\n=== S2.2: localStorage flag on => legitimate request still fetches ===');
{
    const h = makeHarness({ lsFlags: { 'gmp.detailFetchEnabled': '1' } });
    const resp = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 8000 });
    check('fetch fired exactly once', h.state.fetchCalls === 1);
    check('response ok:true', !!resp && resp.ok === true);
}

// ═══ 3. ISOLATED bridge: config-state push opens/closes the gate ═══
console.log('\n=== S2.3: gmp:detail:config-state push (observer bridge for CONFIG.detailFetch.enabled) ===');
{
    const h = makeHarness();
    h.post({ type: 'gmp:detail:config-state', enabled: true });
    const resp1 = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 8000 });
    check('after push enabled:true the request fetches (production default path)',
        h.state.fetchCalls === 1 && !!resp1 && resp1.ok === true);
    h.post({ type: 'gmp:detail:config-state', enabled: false });
    const resp2 = await h.sendRequest(LEGIT_PAYLOAD);
    check('after push enabled:false the gate closes again (no new fetch)',
        h.state.fetchCalls === 1 && !!resp2 && resp2.ok === false && resp2.error === 'feature_disabled');
}

// ═══ 4. Console toggle path still honoured ═══
console.log('\n=== S2.4: window.__gmpEnableDetailFetch console toggle still works ===');
{
    const h = makeHarness();
    h.sandbox.__gmpEnableDetailFetch = true;
    const resp = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 8000 });
    check('fetch fired with window flag on', h.state.fetchCalls === 1 && !!resp && resp.ok === true);
}

// ═══ 5. Kill-switch enforced at the handler; documented reset (M1) unchanged ═══
console.log('\n=== S2.5: kill-switch tripped => zero fetch; __ghostMapDetailFetcherReset re-opens ===');
{
    const h = makeHarness({ lsFlags: { 'gmp.detailFetchEnabled': '1' } });
    // Non-retryable failures (400 + HTML body => break, no backoff wait):
    // 3 consecutive failed requests trip the kill-switch.
    h.state.fetchImpl = () => Promise.resolve({
        status: 400,
        headers: { get: (hn) => (/^content-type$/i.test(hn) ? 'text/html' : null) },
        text: () => Promise.resolve('<html>bad request</html>'),
    });
    for (let i = 0; i < 3; i++) {
        await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 8000 });
    }
    check('3 non-retryable failures consumed 3 fetches', h.state.fetchCalls === 3);
    // Network healthy again — but the kill-switch must refuse BEFORE fetching.
    h.state.fetchImpl = () => Promise.resolve({
        status: 200,
        headers: { get: (hn) => (/^content-type$/i.test(hn) ? 'application/json; charset=UTF-8' : null) },
        text: () => Promise.resolve(GOOD_BODY),
    });
    const refused = await h.sendRequest(LEGIT_PAYLOAD);
    check("tripped kill-switch => zero new fetch + error 'kill_switch_tripped'",
        h.state.fetchCalls === 3 && !!refused && refused.ok === false && refused.error === 'kill_switch_tripped');
    // M1 stays as-is: the documented reset hook re-opens the fetcher.
    h.sandbox.__ghostMapDetailFetcherReset();
    const after = await h.sendRequest(LEGIT_PAYLOAD, { graceMs: 8000 });
    check('after reset the legit flow works again', h.state.fetchCalls === 4 && !!after && after.ok === true);
}

// ═══ 6. Malformed request: ignored without throw, zero fetch (SEC-01 regression) ═══
console.log('\n=== S2.6: malformed requests => no throw, no fetch ===');
{
    const h = makeHarness({ lsFlags: { 'gmp.detailFetchEnabled': '1' } });
    let threw = false;
    try {
        const resp = await h.sendRequest({ cid: 'evil', fid: '\n', placeId: '!!', lat: 'x', lng: null });
        check("garbage payload => 'invalid_payload' response", !!resp && resp.ok === false && resp.error === 'invalid_payload');
        h.post({ type: 'gmp:detail:request' });                    // no id, no payload
        h.post({ type: 'gmp:detail:request', id: 'x' });           // no payload
        h.post({ type: 'gmp:detail:request', id: 'y', payload: 42 }); // non-object payload
    } catch { threw = true; }
    // Give any (buggy) async dispatch a beat to surface.
    await new Promise(r => setTimeout(r, 300));
    check('no fetch fired for any malformed request', h.state.fetchCalls === 0);
    check('handler never threw', threw === false);
}

// ═══ 7. Observer side: start() bridges the MAIN-invisible CONFIG flag ═══
console.log('\n=== S2.7: observer.js start() pushes gmp:detail:config-state to MAIN world (static pin) ===');
{
    check("observer.js posts 'gmp:detail:config-state'",
        /postMessage\(\s*\{\s*type:\s*'gmp:detail:config-state'/.test(OBSERVER_SRC));
    check('push carries the ISOLATED-computed enabled bit (CONFIG.detailFetch.enabled reference present)',
        /gmp:detail:config-state[\s\S]{0,600}enabled/.test(OBSERVER_SRC)
        && /CONFIG\.detailFetch\s*&&\s*CONFIG\.detailFetch\.enabled === true/.test(OBSERVER_SRC));
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

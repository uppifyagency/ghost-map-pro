/**
 * S1 (perf, ATOMIC_DATAFLOW_MAP §3) — the 4 s poll in maps-state-watcher.js
 * must NOT decide "changed?" by JSON.stringify-ing the ENTIRE accumulator
 * every tick. At the 5000-business cap that is a multi-MB serialization every
 * 4 seconds on the Maps page's MAIN thread (user-perceivable jank + CPU).
 *
 * Run: node tests/run-s1-accumulator-version-poll-node.mjs
 *
 * Fix under test: a monotonic `accumulatorVersion` counter bumped at the
 * accumulator's SINGLE mutation point (`accumulatedBusinesses[biz.cid] = biz`
 * inside mergeFromParsedJspb — first-occurrence-wins guard means existing
 * records are never rewritten, so the counter tracks content change exactly).
 * The poll compares the counter (O(1)) instead of serializing.
 *
 * RED expression (perf fix): this runner loads the REAL production source in
 * a Node vm (same technique as tests/runtime/run-watcher-replay-node.mjs) and
 * plants a spy on the sandbox's `JSON.stringify`. Assertions:
 *   1. PERF CORE: no JSON.stringify call EVER receives the live accumulator
 *      (neither bare nor wrapped as {b, m}) — pre-fix every data-bearing tick
 *      does exactly that ⇒ RED today.
 *   2. EQUIVALENCE (must hold pre- AND post-fix):
 *      a. mutation (new business merged from state) ⇒ next tick republishes;
 *      b. no mutation ⇒ next tick does NOT republish (dedup preserved);
 *      c. `gmp:state-map-request` ⇒ forced republish even with identical
 *         content (fresh-observer / B2-1 4-min re-arm semantics preserved).
 *
 * Mutation-point census backing assertion 2a (2026-08-18, this fix):
 *   - line ~726 `accumulatedBusinesses[biz.cid] = biz` — the ONLY write.
 *   - No delete, no in-place update anywhere in the file (guard at ~724).
 *   - XHR interceptor removed in v9.8; detail-fetcher is ISOLATED-world.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WATCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js');

let passed = 0, failed = 0;
const check = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

// ── Synthetic JSPB payloads ────────────────────────────────────────────────
// mergeFromParsedJspb walks arrays looking for node[1] = inner array with
// length > 10 and inner[10] = canonical CID. Minimal valid shape below.
function cidOf(n) {
    const hex = n.toString(16).padStart(16, '0');
    return `0x${hex}:0x${hex}`;
}
function bizEntry(n, title) {
    const inner = [];
    inner[10] = cidOf(n);
    inner[11] = title;
    return [null, inner];
}
function jspbPayload(entries) {
    // findJspbPayload needs a string > 1000 chars starting with ")]}'".
    const tree = [entries.concat([['PAD', 'z'.repeat(1200)]])];
    return ")]}'\n" + JSON.stringify(tree);
}
const stateA = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two')])];
const stateB = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two'), bizEntry(3, 'Biz Three')])];

// ── Sandbox with JSON.stringify spy + setInterval capture ─────────────────
const listeners = {};
const intervals = [];               // { fn, ms }
const stringifyArgs = [];           // first arg of every sandbox JSON.stringify call
const captured = [];                // gmp:state-map payloads

const sandbox = {};
Object.assign(sandbox, {
    window: sandbox, globalThis: sandbox, self: sandbox,
    console, Date, Object, Array, WeakSet, Set, Map, Math, parseInt, parseFloat, Number, String, Boolean, RegExp, Error,
    JSON: {
        parse: (...a) => JSON.parse(...a),
        stringify: (...a) => { stringifyArgs.push(a[0]); return JSON.stringify(...a); }
    },
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    Event: class { constructor(type) { this.type = type; } },
    location: {
        origin: 'https://www.google.com',
        href: 'https://www.google.com/maps/search/pizzerie+milano',
        pathname: '/maps/search/pizzerie+milano', hash: '',
        replace() {}, reload() {}
    },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    APP_INITIALIZATION_STATE: stateA
});
sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
sandbox.dispatchEvent = (evt) => { (listeners[evt.type] || []).forEach(fn => { try { fn(evt); } catch {} }); return true; };
// NOTE (vm quirk): inside the context, `window` resolves to the INNER global
// proxy, whose identity differs from the host `sandbox` object. The watcher's
// `event.source !== window` guard therefore requires evt.source to be that
// inner global — resolved after createContext, below.
let innerWindow = null;
sandbox.postMessage = (data, origin) => {
    const evt = { source: innerWindow || sandbox, data, origin };
    (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch {} });
};
sandbox.addEventListener('message', (e) => {
    if (e && e.data && e.data.type === 'gmp:state-map') captured.push(e.data.payload);
});

vm.createContext(sandbox);
innerWindow = vm.runInContext('window', sandbox);
vm.runInContext(readFileSync(WATCHER_SRC, 'utf8'), sandbox, { filename: 'maps-state-watcher.js' });

console.log('\n━━━ Bootstrap (real source, synthetic 2-business state) ━━━');
check('watcher installed', !!sandbox.__gmpMapsStateWatcherInstalled);
check('bootstrap tick published the initial map', captured.length === 1);
check('initial publish carries 2 businesses', captured[0] && captured[0].size === 2);

// The shim postMessage passes by reference: payload.businesses IS the live
// accumulator object. That identity lets the spy detect any serialization of
// it — bare or wrapped — regardless of the wrapper's exact shape.
const accRef = captured[0] ? captured[0].businesses : null;
check('live accumulator reference captured', !!accRef);

// The poll tick is the interval registered with POLL_INTERVAL_MS = 4000
// (the 5000 ms one is the history-hook integrity check — not the poll).
const poll = intervals.find(i => i.ms === 4000);
check('poll interval (4000 ms) captured', !!poll);

const referencesAccumulator = (v) =>
    v === accRef || (v && typeof v === 'object' && Object.values(v).includes(accRef));

if (!accRef || !poll) {
    console.log(`\nRESULT: ${passed} passed, ${failed} failed (fatal: harness could not attach)`);
    process.exit(1);
}

console.log('\n━━━ Equivalence: dedup + republish-on-mutation ━━━');

// (b) no mutation ⇒ no republish
const before = captured.length;
poll.fn();
check('no-mutation tick does NOT republish', captured.length === before,
    `captured grew ${before} → ${captured.length}`);

// (a) mutation via the census'd write point ⇒ republish on next tick
sandbox.APP_INITIALIZATION_STATE = stateB;
poll.fn();
check('mutation (new business merged) ⇒ next tick republishes', captured.length === before + 1);
const last = captured[captured.length - 1];
check('republished map carries 3 businesses', last && last.size === 3);
check('new CID present in republished map', !!(last && last.businesses && last.businesses[cidOf(3)]));

// (b again) back to quiescent ⇒ silence
const before2 = captured.length;
poll.fn();
poll.fn();
check('subsequent no-mutation ticks stay silent', captured.length === before2);

// (c) explicit request ⇒ forced republish even with identical content
sandbox.postMessage({ type: 'gmp:state-map-request' }, sandbox.location.origin);
check('gmp:state-map-request forces a republish (fresh-observer semantics)',
    captured.length === before2 + 1);
check('forced republish content unchanged (still 3 businesses)',
    captured[captured.length - 1].size === 3);

console.log('\n━━━ PERF CORE (S1): the poll must never serialize the accumulator ━━━');
const violations = stringifyArgs.filter(referencesAccumulator);
check('JSON.stringify never received the full accumulator (O(1) dirty check)',
    violations.length === 0,
    `${violations.length} full-accumulator serialization(s) observed across ${stringifyArgs.length} stringify calls`);

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

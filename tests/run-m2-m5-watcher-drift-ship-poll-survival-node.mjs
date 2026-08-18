/**
 * M2 + M5 (+ M3/M4 doc pins) — ATOMIC_DATAFLOW_MAP §4 findings on
 * content/gmb/maps-state-watcher.js.
 *
 *   Run: node tests/run-m2-m5-watcher-drift-ship-poll-survival-node.mjs
 *
 * M2 — SHIP the fallback-recovery drift ledger.
 *   `_driftStats.fallbackRecoveries` (W1 getFirstValid drift telemetry) lived
 *   only in a MAIN-world console.warn — no operator, ISOLATED consumer, SW or
 *   UI could ever see it. Decision: ship it inside the EXISTING `drift` object
 *   of the `gmp:state-map` payload, symmetric with `canaryFailures` which
 *   already travels there (channel present, cost ~zero). Deliberately NOT
 *   routed into the H7 `selector_telemetry` SW sink: that sink carries
 *   reset-on-ack selector-strategy deltas — injecting a cumulative ledger
 *   there would recreate the M8 double-counting shape (out of scope, must not
 *   worsen).
 *   RED pre-fix: payload.drift has canaryFailures but NO fallbackRecoveries.
 *
 * M5 — the 4 s poll must SURVIVE >5 min without a gmp:state-map-request.
 *   Pre-fix, tick() cleared its own interval after MAX_POLL_MS = 5 min since
 *   the last request. The ISOLATED observer re-arms every 4 min (B2-1), but if
 *   the observer dies or its timers are throttled (background tab: ISOLATED
 *   timers can be clamped to 1/min or worse) the poll died silently and
 *   capture stopped while the user kept navigating. Decision: remove the
 *   self-shutoff (option (a)) — post-S1 the no-change tick is cheap and the
 *   normal case already polls indefinitely via B2-1, so the shutoff only ever
 *   fired in the failure mode it made worse.
 *   RED pre-fix: after >5 min idle the interval is cleared, so a later
 *   accumulator mutation is never published.
 *
 * M3/M4 — doc-only pins (comment truth):
 *   M3: the file must not claim a live XHR/fetch network interceptor feeds the
 *       accumulator (removed in v9.8); APP_INITIALIZATION_STATE + the poll are
 *       the only sources.
 *   M4: the header field-catalog path for reviewSnippet must match the code
 *       (get(inner, [142, 1, 0, 1, 0, 0]) — header said [142][1][0][0][0][0]).
 *
 * Harness: real production source in a Node vm (same technique as
 * tests/run-s1-accumulator-version-poll-node.mjs / runtime replay).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WATCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js');
const src = readFileSync(WATCHER_SRC, 'utf8');

let passed = 0, failed = 0;
const check = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

// ── Synthetic JSPB payloads (same minimal shape as the S1 runner) ─────────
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
    const tree = [entries.concat([['PAD', 'z'.repeat(1200)]])];
    return ")]}'\n" + JSON.stringify(tree);
}
const stateA = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two')])];
const stateB = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two'), bizEntry(3, 'Biz Three')])];

// ── vm sandbox factory: controllable clock + cleared-aware interval stubs ──
function makeWatcherHarness({ exposeInternals = false, state } = {}) {
    const listeners = {};
    const intervals = [];   // { id, fn, ms, cleared }
    const captured = [];    // gmp:state-map payloads
    const clock = { now: 1_000_000 };

    const sandbox = {};
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console, Object, Array, WeakSet, Set, Map, Math, parseInt, parseFloat,
        Number, String, Boolean, RegExp, Error, JSON,
        // Controllable clock: the watcher only ever calls Date.now().
        Date: { now: () => clock.now },
        setInterval: (fn, ms) => {
            const id = intervals.length + 1;
            intervals.push({ id, fn, ms, cleared: false });
            return id;
        },
        clearInterval: (id) => {
            const e = intervals.find(i => i.id === id);
            if (e) e.cleared = true;
        },
        setTimeout: () => 0, clearTimeout: () => {},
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
        APP_INITIALIZATION_STATE: state
    });
    if (exposeInternals) sandbox.__gmpStateWatcherExposeInternals = true;
    sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
    sandbox.dispatchEvent = (evt) => { (listeners[evt.type] || []).forEach(fn => { try { fn(evt); } catch {} }); return true; };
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
    vm.runInContext(src, sandbox, { filename: 'maps-state-watcher.js' });

    // Simulate the real scheduler: an interval only fires while not cleared.
    const poll = intervals.find(i => i.ms === 4000) || null;
    const firePollIfScheduled = () => {
        if (poll && !poll.cleared) { poll.fn(); return true; }
        return false;
    };
    return { sandbox, captured, clock, poll, firePollIfScheduled };
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M2: fallbackRecoveries must reach the gmp:state-map payload ━━━');
{
    const h = makeWatcherHarness({ exposeInternals: true, state: stateA });
    check('bootstrap publish happened', h.captured.length === 1);
    const hooks = h.sandbox.__gmpStateWatcherTestHooks;
    check('test hooks exposed (driftStats reachable)', !!(hooks && hooks.driftStats));

    // Drive a REAL fallback recovery through the production resolver:
    // primary path [0] misses, alternate [1] recovers → ledger fellback[1]++.
    const recovered = hooks.getFirstValid([undefined, 'recovered-value'], [[0], [1]],
        (v) => typeof v === 'string', 'm2Probe');
    check('resolver recovered via alternate candidate', recovered === 'recovered-value');
    check('live ledger recorded the recovery',
        hooks.driftStats.fallbackRecoveries['m2Probe:fellback[1]'] === 1);

    // Force a republish (request semantics: lastPublishedVersion = -1).
    h.sandbox.postMessage({ type: 'gmp:state-map-request' }, h.sandbox.location.origin);
    const last = h.captured[h.captured.length - 1];
    check('forced republish emitted', h.captured.length === 2);
    check('payload.drift present with canaryFailures (non-regression)',
        !!(last && last.drift && last.drift.canaryFailures));
    check('payload.drift.recordsChecked is a number (non-regression)',
        !!(last && last.drift) && typeof last.drift.recordsChecked === 'number');
    const shipped = last && last.drift ? last.drift.fallbackRecoveries : undefined;
    check('M2 CORE: payload.drift.fallbackRecoveries shipped',
        !!shipped && shipped['m2Probe:fellback[1]'] === 1,
        `got ${JSON.stringify(shipped)}`);
    check('shipped ledger is a copy, not the live object (consumer cannot mutate it)',
        !!shipped && shipped !== hooks.driftStats.fallbackRecoveries);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M5: poll must survive >5 min without any gmp:state-map-request ━━━');
{
    const h = makeWatcherHarness({ state: stateA });
    check('bootstrap publish happened', h.captured.length === 1);
    check('poll interval (4000 ms) scheduled at bootstrap', !!h.poll);

    // Idle for >5 min with NO gmp:state-map-request (observer dead/throttled).
    // Fire a few idle ticks along the way, as the real scheduler would.
    for (let i = 0; i < 3; i++) {
        h.clock.now += 2 * 60 * 1000; // +2 min per step → 6 min total
        h.firePollIfScheduled();
    }
    const before = h.captured.length;

    // Now the accumulator mutates (user scrolled / SPA state refreshed).
    h.sandbox.APP_INITIALIZATION_STATE = stateB;
    h.clock.now += 4000;
    const fired = h.firePollIfScheduled();
    check('M5 CORE: poll interval still scheduled after >5 min idle', fired,
        'interval was cleared — the watcher self-killed its poll');
    check('M5 CORE: mutation after >5 min idle is still published',
        h.captured.length === before + 1,
        `captured stayed at ${h.captured.length}`);
    const last = h.captured[h.captured.length - 1];
    check('published map carries the new business',
        !!(last && last.businesses && last.businesses[cidOf(3)]));
    check('poll interval was never cleared during the whole run', h.poll && !h.poll.cleared);

    // Non-regression: request semantics unchanged (forced republish + dedup).
    const b2 = h.captured.length;
    h.sandbox.postMessage({ type: 'gmp:state-map-request' }, h.sandbox.location.origin);
    check('gmp:state-map-request still forces a republish', h.captured.length === b2 + 1);
    h.clock.now += 4000;
    h.firePollIfScheduled();
    check('no-mutation tick after request stays silent (dedup preserved)',
        h.captured.length === b2 + 1);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M3: no lying network-interceptor comments (doc pin) ━━━');
{
    check('M3: no claim that new entries arrive via a network interceptor',
        !/arrive via the network interceptor/.test(src));
    check('M3: no claim that the accumulator merges "every intercepted JSPB response"',
        !/every intercepted JSPB response/.test(src));
    check('M3: truthful source-of-data statement present (state + poll only)',
        /ONLY source feeding this accumulator/.test(src));
    check('M3: v9.8 interceptor-removal post-mortem note retained',
        /REMOVED in v9\.8/.test(src));
}

console.log('\n━━━ M4: header reviewSnippet path matches the code (doc pin) ━━━');
{
    check('M4: header documents reviewSnippet at [142][1][0][1][0][0]',
        /reviewSnippet\s+\[142\]\[1\]\[0\]\[1\]\[0\]\[0\]/.test(src));
    check('M4: stale path [142][1][0][0][0][0] no longer documented',
        !/\[142\]\[1\]\[0\]\[0\]\[0\]\[0\]/.test(src));
    check('M4: code still extracts via get(inner, [142, 1, 0, 1, 0, 0])',
        /get\(inner,\s*\[142,\s*1,\s*0,\s*1,\s*0,\s*0\]\)/.test(src));
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

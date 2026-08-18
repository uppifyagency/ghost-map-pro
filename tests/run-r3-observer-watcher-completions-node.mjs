/**
 * R3 (adversarial review 2026-08-18 of commits 0662cdc M2-M5 + c94f91b M6-M8)
 * — completions on content/gmb/maps-state-watcher.js + content/gmb/observer.js.
 *
 * Run: node tests/run-r3-observer-watcher-completions-node.mjs
 *
 * ── R3-C1 — drift telemetry: de-inflate + give it a real consumer ────────────
 * (a) DE-INFLATION (watcher): pre-fix the 4 s tick re-parsed and re-walked the
 *     SAME payload forever, re-running extractBusiness (and its getFirstValid /
 *     applyDriftCanaries drift bumps) on every already-accumulated record. One
 *     drifted record ⇒ +1 per tick, forever — the counters were quantitatively
 *     meaningless. Post-fix the bumps are per-RECORD events: (1) an unchanged
 *     payload is never re-merged (identity gate, see C2b); (2) a CHANGED payload
 *     skips extraction for CIDs already in the accumulator (first-occurrence-
 *     wins means the result was discarded anyway — only the ledger got dirtied).
 * (b) CONSUMER (observer): pre-fix `payload.drift` shipped on gmp:state-map but
 *     the ISOLATED listener consumed only `map`+`businesses` — the telemetry
 *     moved from one void (MAIN console) to another (an unread field). Post-fix
 *     the observer ingests it: cached `_driftTelemetry`, exposed via getStats()
 *     (programmatically observable, no console needed), growth logged via the
 *     extension logger (rate-limited). Deliberately NOT injected into the M8
 *     selector_telemetry batch: every snapshot entry's hits/attempts feed
 *     Statistics.selectorTotalHits/Attempts — the denominators of the selector-
 *     decay canary (getSelectorDecayReport.classShare) — so drift pseudo-entries
 *     would silently dilute an unrelated metric, and filtering them would need
 *     SW-side changes that are out of this wave's file ownership.
 *
 * ── R3-C2 — M5 residuals (watcher) ───────────────────────────────────────────
 * (a) the request-handler's `if (!pollHandle)` "defensive re-arm" was dead code:
 *     pollHandle is assigned synchronously at install (before any message task
 *     can run) and nothing ever clears it — even an external clearInterval sweep
 *     leaves the id truthy, so the guard could not detect the one scenario it
 *     claimed to cover. Removed (variable included); comments made honest.
 * (b) payload-identity gate: the tick did JSON.parse(~890KB)+full walk every 4 s
 *     forever. findJspbPayload returns a STRING; JS strings are immutable, so
 *     `raw === last` true ⇒ byte-identical content ⇒ skipping the parse can
 *     never lose data (no false negatives; a replaced-but-equal string still
 *     compares equal by content). Parse now happens only when the payload
 *     actually changes.
 *
 * ── R3-C3 — M6 completion (observer) ─────────────────────────────────────────
 * (a) retry reachability: the M6 bounded retry was unreachable in the real
 *     pipeline — every trigger path re-passed the processedUrls LRU gate, which
 *     blocks re-fires for the session (tests bypassed by calling
 *     _maybeFireDetailFetch directly). Post-fix all four gates
 *     (checkForBusinesses ×2, handleIntersection, processQueue, forceCollectAll)
 *     let a URL through when its detail-fetch marker is RETRYABLE (attempts <
 *     max, not done, not inflight, cooldown elapsed); the retry pass re-fires
 *     the fetch but does NOT re-emit onNewBusiness (no duplicate business_batch).
 *     If the re-extraction now has a phone (DOM/state caught up), the phone
 *     ships once as a business_enrichment and the marker closes.
 * (b) taxonomy: 5xx (500/502/504…) are transient by definition and Google 403
 *     is rate-limit/challenge ⇒ transient for bounded-retry purposes. Pre-fix
 *     _isPermanentDetailFailure marked them permanent.
 *
 * ── R3-C4 — stale comments/docs ──────────────────────────────────────────────
 * observer.js B2-1 comment (and 3 spots in observer.md) still described the
 * watcher's removed 5-min MAX_POLL_MS cap as current behavior.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const WATCHER_SRC = join(root, 'content', 'gmb', 'maps-state-watcher.js');
const watcherSrc = readFileSync(WATCHER_SRC, 'utf8');
const observerSrcPath = join(root, 'content', 'gmb', 'observer.js');
const observerSrc = readFileSync(observerSrcPath, 'utf8');

let passed = 0, failed = 0;
const check = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── Watcher vm harness (same technique as run-m2-m5) ─────────────────────────
function cidOf(n) {
    const hex = n.toString(16).padStart(16, '0');
    return `0x${hex}:0x${hex}`;
}
function bizEntry(n, title, country) {
    const inner = [];
    inner[10] = cidOf(n);
    inner[11] = title;
    if (country !== undefined) inner[243] = country;
    return [null, inner];
}
function jspbPayload(entries) {
    const tree = [entries.concat([['PAD', 'z'.repeat(1200)]])];
    return ")]}'\n" + JSON.stringify(tree);
}

function makeWatcherHarness({ state } = {}) {
    const listeners = {};
    const intervals = [];
    const captured = [];
    const clock = { now: 1_000_000 };
    const parseSpy = { count: 0 };

    const sandbox = {};
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console: { ...console, warn: () => {}, info: () => {}, debug: () => {} },
        Object, Array, WeakSet, Set, Map, Math, parseInt, parseFloat,
        Number, String, Boolean, RegExp, Error,
        JSON: {
            parse: (...a) => { parseSpy.count++; return JSON.parse(...a); },
            stringify: (...a) => JSON.stringify(...a),
        },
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
        APP_INITIALIZATION_STATE: state,
        __gmpStateWatcherExposeInternals: true,
    });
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
    vm.runInContext(watcherSrc, sandbox, { filename: 'maps-state-watcher.js' });

    const poll = intervals.find(i => i.ms === 4000) || null;
    const firePoll = () => { if (poll && !poll.cleared) { clock.now += 4000; poll.fn(); return true; } return false; };
    return { sandbox, captured, clock, poll, firePoll, parseSpy, hooks: sandbox.__gmpStateWatcherTestHooks };
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C1a: drift counters bump per RECORD event, not per tick ━━━');
{
    // biz1 has a PRESENT but implausible countryCode ⇒ 1 real canary event.
    const stateA = [jspbPayload([bizEntry(1, 'Drifted', 'ITALIA'), bizEntry(2, 'Clean', 'IT')])];
    const stateB = [jspbPayload([bizEntry(1, 'Drifted', 'ITALIA'), bizEntry(2, 'Clean', 'IT'), bizEntry(3, 'Third', 'IT')])];
    const h = makeWatcherHarness({ state: stateA });
    check('bootstrap published', h.captured.length === 1);
    check('internals hook exposed', !!h.hooks && !!h.hooks.driftStats);
    const ds = h.hooks.driftStats;
    check('bootstrap: exactly 1 canary event for the 1 drifted record',
        ds.canaryFailures.countryCode === 1, `got ${JSON.stringify(ds.canaryFailures)}`);
    check('bootstrap: recordsChecked counts each record once', ds.recordsChecked === 2,
        `got ${ds.recordsChecked}`);

    for (let i = 0; i < 3; i++) h.firePoll();
    check('C1a CORE: 3 idle ticks do NOT inflate the canary counter',
        ds.canaryFailures.countryCode === 1, `got ${ds.canaryFailures.countryCode}`);
    check('C1a CORE: 3 idle ticks do NOT inflate recordsChecked',
        ds.recordsChecked === 2, `got ${ds.recordsChecked}`);

    // Changed payload containing the SAME drifted record + one new record:
    // only the NEW record is extracted (known CIDs are skipped).
    h.sandbox.APP_INITIALIZATION_STATE = stateB;
    h.firePoll();
    check('changed payload: new record merged and published',
        h.captured.length >= 2 && !!h.captured[h.captured.length - 1].businesses[cidOf(3)]);
    check('C1a CORE: re-seen drifted record does NOT re-bump the canary',
        ds.canaryFailures.countryCode === 1, `got ${ds.canaryFailures.countryCode}`);
    check('C1a: recordsChecked grew only by the new record', ds.recordsChecked === 3,
        `got ${ds.recordsChecked}`);
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C2b: payload-identity gate skips the 4 s JSON.parse re-merge ━━━');
{
    const stateA = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two')])];
    const stateB = [jspbPayload([bizEntry(1, 'Biz One'), bizEntry(2, 'Biz Two'), bizEntry(3, 'Biz Three')])];
    const h = makeWatcherHarness({ state: stateA });
    check('bootstrap parsed the payload once', h.parseSpy.count === 1, `got ${h.parseSpy.count}`);

    for (let i = 0; i < 3; i++) h.firePoll();
    check('C2b CORE: unchanged payload ⇒ NO re-parse across 3 ticks',
        h.parseSpy.count === 1, `got ${h.parseSpy.count}`);

    // Request semantics preserved: forced republish WITHOUT a re-parse.
    const before = h.captured.length;
    h.sandbox.postMessage({ type: 'gmp:state-map-request' }, h.sandbox.location.origin);
    check('request still forces a republish', h.captured.length === before + 1);
    check('request does not re-parse an unchanged payload', h.parseSpy.count === 1,
        `got ${h.parseSpy.count}`);

    // Changed payload ⇒ exactly one new parse, new data published.
    h.sandbox.APP_INITIALIZATION_STATE = stateB;
    h.firePoll();
    check('changed payload ⇒ exactly one new parse', h.parseSpy.count === 2, `got ${h.parseSpy.count}`);
    const last = h.captured[h.captured.length - 1];
    check('changed payload still published (no false negative)',
        !!(last && last.businesses && last.businesses[cidOf(3)]));
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C2a: dead defensive re-arm removed (static) ━━━');
{
    // Comment-insensitive (same technique as M7.7): the fix documentation is
    // allowed to NAME the removed guard; the code must not contain it.
    const codeOnly = watcherSrc.split('\n')
        .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*'); })
        .join('\n');
    check('C2a: no `if (!pollHandle)` branch left in code', !/if\s*\(\s*!pollHandle\s*\)/.test(codeOnly));
    check('C2a: pollHandle variable removed from code entirely', !/pollHandle/.test(codeOnly),
        'nothing reads it — write-only state is dishonest');
    check('C2a: request handler comment no longer claims a re-arm',
        !/re-arms the interval/.test(watcherSrc));
}

// ════════════════════════════════════════════════════════════════════════════
// Observer part — real module under mocked globals (same as run-m6-m7-m8).
// ════════════════════════════════════════════════════════════════════════════
const lsStore = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
        setItem: (k, v) => { lsStore.set(k, String(v)); },
        removeItem: (k) => { lsStore.delete(k); },
        clear: () => { lsStore.clear(); },
    },
});
const sentMessages = [];
globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: (msg, cb) => {
            sentMessages.push(msg);
            if (typeof cb === 'function') { cb({ ok: true }); return; }
            return Promise.resolve(undefined);
        },
        getManifest: () => ({ version: '9.99.0', update_url: 'https://clients2.google.com/service/update2/crx' }),
        getURL: (p) => `chrome-extension://test/${p}`,
        onMessage: { addListener: () => {} },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
};
globalThis.document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
};
globalThis.location = {
    origin: 'https://www.google.com',
    href: 'https://www.google.com/maps/search/pizzerie+milano',
};
const winListeners = new Set();
const outgoingPosts = [];
globalThis.window = {
    addEventListener: (type, fn) => { if (type === 'message') winListeners.add(fn); },
    removeEventListener: (type, fn) => { winListeners.delete(fn); },
    postMessage: (data, origin) => { outgoingPosts.push({ data, origin }); },
};
globalThis.window.location = globalThis.location;   // extractBusinessUrl uses new URL(url, window.location.href)
const emitMessage = (event) => { [...winListeners].forEach(fn => fn(event)); };

const { DOMObserver } = await import(pathToFileURL(observerSrcPath).href);
globalThis.window.__gmpEnableDetailFetch = true;

const makeUrl = (n) =>
    `https://www.google.com/maps/place/Biz${n}/data=!4m7!3m6!1s0xaaa${n}:0xbbb${n}!8m2!3d45.4642!4d9.1900!16s%2Fg%2F11x${n}!19sChIJtest${n}`;
const enrichments = () => sentMessages.filter(m => m && m.action === 'business_enrichment');

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C1b: observer consumes payload.drift (getStats-observable) ━━━');
{
    const obs = new DOMObserver({}, () => {});
    obs._setupStateMapListener();
    const driftMsg = (drift) => emitMessage({
        origin: globalThis.location.origin,
        data: { type: 'gmp:state-map', payload: { map: {}, businesses: {}, size: 0, phoneSize: 0, ts: 1, drift } }
    });
    driftMsg({
        canaryFailures: { countryCode: 2 },
        fallbackRecoveries: { 'ratingDecimal:fellback[1]': 3 },
        recordsChecked: 18
    });
    const s1 = obs.getStats();
    check('C1b CORE: getStats() exposes the drift telemetry', !!s1.drift,
        `getStats() = ${JSON.stringify(s1)}`);
    check('C1b: canaryFailures ingested', !!s1.drift && s1.drift.canaryFailures.countryCode === 2);
    check('C1b: fallbackRecoveries ingested',
        !!s1.drift && s1.drift.fallbackRecoveries['ratingDecimal:fellback[1]'] === 3);
    check('C1b: recordsChecked ingested', !!s1.drift && s1.drift.recordsChecked === 18);
    check('C1b: total aggregated', !!s1.drift && s1.drift.total === 5);

    driftMsg({ canaryFailures: { countryCode: 4 }, fallbackRecoveries: { 'ratingDecimal:fellback[1]': 3 }, recordsChecked: 20 });
    const s2 = obs.getStats();
    check('C1b: growth tracked on later payloads', !!s2.drift && s2.drift.total === 7);

    // Malformed drift (page-forgeable bridge) must neither throw nor clobber.
    driftMsg('garbage');
    driftMsg({ canaryFailures: 'x', fallbackRecoveries: null, recordsChecked: 'y' });
    const s3 = obs.getStats();
    check('C1b: malformed drift ignored, last good snapshot kept',
        !!s3.drift && s3.drift.total === 7 && s3.drift.canaryFailures.countryCode === 4,
        `got ${JSON.stringify(s3.drift)}`);
    // Non-numeric counter values are dropped, numeric ones survive.
    driftMsg({ canaryFailures: { countryCode: 5, evil: { x: 1 } }, fallbackRecoveries: {}, recordsChecked: 21 });
    const s4 = obs.getStats();
    check('C1b: non-finite counter values are dropped',
        !!s4.drift && s4.drift.canaryFailures.countryCode === 5 && !('evil' in s4.drift.canaryFailures));
    obs._teardownStateMapListener();
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C3b: 5xx and 403 are TRANSIENT for the bounded retry ━━━');
{
    const obs = new DOMObserver({}, () => {});
    const perm = (r) => obs._isPermanentDetailFailure(r);
    const f = (status, error = null) => ({ ok: false, status, fields: null, latencyMs: 1, error });
    check('C3b CORE: 500 transient', perm(f(500)) === false);
    check('C3b CORE: 502 transient', perm(f(502)) === false);
    check('C3b CORE: 504 transient', perm(f(504)) === false);
    check('C3b CORE: 403 transient (Google rate-limit/challenge)', perm(f(403)) === false);
    check('C3b pin: 429 transient', perm(f(429)) === false);
    check('C3b pin: 503 transient', perm(f(503)) === false);
    check('C3b pin: 200 soft body transient', perm(f(200, 'non_json_body')) === false);
    check('C3b pin: 400 permanent', perm(f(400)) === true);
    check('C3b pin: 404 permanent', perm(f(404)) === true);
    check('C3b pin: invalid_payload permanent', perm(f(null, 'invalid_payload')) === true);
    check('C3b pin: no reply transient', perm(null) === false);
    check('C3b pin: ok:true definitive', perm({ ok: true, status: 200 }) === true);

    // Behavioral: a 500 keeps the card retryable (direct-trigger path).
    const q = [
        { ok: false, status: 500, fields: null, latencyMs: 5, error: 'http_500' },
        { ok: true, status: 200, fields: { phone: '+39 02 1234500' }, latencyMs: 5, error: null },
    ];
    let calls = 0;
    obs.fetchDetailViaNetwork = async () => { calls++; return q.shift(); };
    const biz = { googleMapsUrl: makeUrl(41), title: 'Biz-41', phone: null };
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('C3b behavioral: card re-fired after a 500', calls === 2, `calls=${calls}`);
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C3a: retryable cards pass the processedUrls gates (real pipeline) ━━━');
{
    check('C3a pin: retry cooldown constant exists (default 30 s)',
        DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS === 30000,
        `got ${DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS}`);
    const savedCooldown = DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS;
    DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS = 0;

    // (1) processQueue path: transient failure ⇒ re-enqueued URL re-fires,
    // but the business is NOT re-emitted to the SW.
    {
        let newBusinessCalls = 0;
        const obs = new DOMObserver({}, () => { newBusinessCalls++; });
        const url = makeUrl(51);
        obs.extractBusinessData = async (el, u) => ({ googleMapsUrl: u, title: 'Biz-51', phone: null });
        const q = [
            { ok: false, status: 429, fields: null, latencyMs: 5, error: 'http_429' },
            { ok: true, status: 200, fields: { phone: '+39 02 5151515' }, latencyMs: 5, error: null },
        ];
        let fetchCalls = 0;
        obs.fetchDetailViaNetwork = async () => { fetchCalls++; return q.shift(); };

        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('first pass fired the fetch (429)', fetchCalls === 1, `fetchCalls=${fetchCalls}`);
        check('first pass emitted the business once', newBusinessCalls === 1);

        // The card re-appears (same URL re-enqueued by a later DOM pass).
        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('C3a CORE: retryable URL passed the processQueue gate and re-fired',
            fetchCalls === 2, `fetchCalls=${fetchCalls}`);
        check('C3a CORE: retry pass did NOT duplicate onNewBusiness', newBusinessCalls === 1,
            `got ${newBusinessCalls}`);

        // After the definitive success, further re-encounters stay silent.
        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('C3a: done marker closes the gate again', fetchCalls === 2, `fetchCalls=${fetchCalls}`);
    }

    // (2) checkForBusinesses discovery gate: a retryable URL must re-enter.
    {
        let newBusinessCalls = 0;
        const obs = new DOMObserver({}, () => { newBusinessCalls++; });
        const url = makeUrl(52);
        const link = { getAttribute: (n) => (n === 'href' ? url : null) };
        const container = { querySelectorAll: () => [link] };
        obs.intersectionObserver = { observe: () => {}, unobserve: () => {} };
        obs.extractBusinessData = async (el, u) => ({ googleMapsUrl: u, title: 'Biz-52', phone: null });
        const q = [
            { ok: false, status: 503, fields: null, latencyMs: 5, error: 'http_503' },
            { ok: true, status: 200, fields: { phone: '+39 02 5252525' }, latencyMs: 5, error: null },
        ];
        let fetchCalls = 0;
        obs.fetchDetailViaNetwork = async () => { fetchCalls++; return q.shift(); };

        obs.checkForBusinesses(container);
        await obs.processQueue();
        await sleep(20);
        check('discovery pass fired once (503)', fetchCalls === 1, `fetchCalls=${fetchCalls}`);

        obs.checkForBusinesses(container);   // card re-rendered by Maps
        await obs.processQueue();
        await sleep(20);
        check('C3a CORE: checkForBusinesses lets the retryable URL back in',
            fetchCalls === 2, `fetchCalls=${fetchCalls}`);
        check('C3a: no duplicate business emission from the discovery retry',
            newBusinessCalls === 1, `got ${newBusinessCalls}`);
    }

    // (3) phone recovered by DOM/state on the retry pass ⇒ ships as a
    // hole-filling enrichment ONCE, marker closes, no further fires.
    {
        const obs = new DOMObserver({}, () => {});
        const url = makeUrl(53);
        let pass = 0;
        obs.extractBusinessData = async (el, u) => {
            pass++;
            return { googleMapsUrl: u, title: 'Biz-53', phone: pass === 1 ? null : '+39 02 5353535' };
        };
        let fetchCalls = 0;
        obs.fetchDetailViaNetwork = async () => {
            fetchCalls++;
            return { ok: false, status: null, fields: null, latencyMs: null, error: 'timeout' };
        };
        const beforeEnrich = enrichments().length;

        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('pass 1: fetch fired (timeout ⇒ retryable)', fetchCalls === 1);

        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        const after = enrichments().slice(beforeEnrich);
        check('C3a: recovered phone shipped as business_enrichment',
            after.length === 1 && after[0].payload.fields.phone === '+39 02 5353535',
            JSON.stringify(after.map(m => m.payload && m.payload.fields)));
        check('C3a: no extra fetch when the phone is already recovered', fetchCalls === 1);

        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('C3a: marker closed — enrichment not duplicated',
            enrichments().length - beforeEnrich === 1 && fetchCalls === 1);
    }

    // (4) cooldown really gates pipeline-driven re-fires.
    {
        DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS = 60_000;
        const obs = new DOMObserver({}, () => {});
        const url = makeUrl(54);
        obs.extractBusinessData = async (el, u) => ({ googleMapsUrl: u, title: 'Biz-54', phone: null });
        let fetchCalls = 0;
        obs.fetchDetailViaNetwork = async () => {
            fetchCalls++;
            return { ok: false, status: 429, fields: null, latencyMs: 5, error: 'http_429' };
        };
        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        obs.addToProcessingQueue({}, url);
        await obs.processQueue();
        await sleep(20);
        check('C3a: cooldown blocks an immediate pipeline re-fire', fetchCalls === 1,
            `fetchCalls=${fetchCalls}`);
        DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS = 0;
    }

    DOMObserver.DETAIL_FETCH_RETRY_COOLDOWN_MS = savedCooldown;
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R3-C4: stale MAX_POLL_MS-era comments/doc corrected ━━━');
{
    check('C4: observer.js no longer mentions MAX_POLL_MS', !/MAX_POLL_MS/.test(observerSrc));
    check('C4: observer.js no longer claims the watcher "caps polling"',
        !/caps polling/.test(observerSrc));
    check('C4: observer.js no longer references the removed lastMapJson dedupe',
        !/lastMapJson/.test(observerSrc));
    check('C4: B2-1 marker retained for lineage', /B2-1 FIX/.test(observerSrc));

    const obsMd = readFileSync(join(root, 'docs', 'codebase-map', 'functions', 'content-gmb', 'observer.md'), 'utf8');
    check('C4 doc: observer.md no longer claims a live 5-min poll cap',
        !/caps polling at/.test(obsMd) && !/keep the watcher's poll alive past its 5 min/.test(obsMd)
        && !/to defeat the watcher's 5 min/.test(obsMd));
    const watchMd = readFileSync(join(root, 'docs', 'codebase-map', 'functions', 'content-gmb', 'maps-state-watcher.md'), 'utf8');
    check('C4 doc: maps-state-watcher.md no longer documents pollHandle / the defensive re-arm',
        !/pollHandle/.test(watchMd) && !/defensively re-arms/.test(watchMd));
}

// ─── Summary ─────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

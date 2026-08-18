/**
 * M6+M7+M8 (ATOMIC_DATAFLOW_MAP §4, 2026-08-18) — observer enrichment/telemetry
 * hardening. Drives the REAL content/gmb/observer.js (imported under mocked
 * globals, same technique as run-s3-pending-queue-status-node.mjs) plus the
 * REAL lib/Statistics.js for the SW-side telemetry sink.
 *
 * ── M6 — R-DETAIL-FETCH: no-retry + permanent marker ─────────────────────────
 * Pre-fix: `_detailFetchAttempted` (Set) marked a card as attempted BEFORE the
 * outcome; only `error === 'timeout'` dropped the marker (Forensic #16). Every
 * other transient failure (kill-switch tripped/cooldown M1, 429/503 rate-limit,
 * soft rate-limit body) left the card PERMANENTLY unenrichable for the session.
 * Fix contract pinned here (supersedes the Forensic #16 timeout-only drop,
 * preserving its intent):
 *   - transient failure (timeout, kill_switch_tripped, feature_disabled,
 *     429/503, soft rate-limit body, network error, missing reply)
 *       ⇒ card stays eligible, retried on a later trigger;
 *   - retries are BOUNDED (MAX_DETAIL_FETCH_ATTEMPTS = 3 fired requests/card)
 *     so an unrecoverable card cannot loop;
 *   - kill-switch/feature-flag REFUSALS never consumed network ⇒ they do NOT
 *     burn an attempt (M1 coherence: cards failed during an outage stay fully
 *     retryable after the half-open recovery);
 *   - definitive outcome (success, real non-rate-limit HTTP status such as
 *     400, invalid_payload) ⇒ permanent marker, never re-fired;
 *   - an in-flight request is never duplicated.
 *
 * ── M7 — gmp:detail:response filter incoherent ───────────────────────────────
 * Pre-fix: fetchDetailViaNetwork's response listener used
 * `event.source !== window` — the very identity check the SAME file declares
 * unreliable across the MV3 world boundary (state-map listener comment) — and
 * validated neither origin nor response shape. Fix contract:
 *   - strict same-origin filter (`event.origin !== location.origin`), aligned
 *     with the CT-4 state-map listener;
 *   - response shape validation: malformed envelope (non-boolean ok, non-object
 *     fields, array fields, wrong-typed known field values) is IGNORED without
 *     throwing and WITHOUT disarming the listener (a later valid response or
 *     the timeout still decides the request).
 *   THREAT-MODEL HONESTY: the response arrives from the MAIN world via
 *   postMessage, forgeable by any same-origin page script. The filter cannot
 *   authenticate the fetcher — it only blocks cross-origin frames and keeps
 *   malformed/dirty payloads out of the enrichment pipeline.
 *
 * ── M8 — selector telemetry double count on lost ack ─────────────────────────
 * Pre-fix: observer sent delta counters and reset them ONLY on ack; the SW
 * accumulated additively (deltaMode:false). Ack lost after a successful ingest
 * ⇒ the same deltas were re-sent and counted twice. Fix contract:
 *   - observer: reset-on-snapshot with a SINGLE pending immutable batch
 *     (batchId); the batch is retransmitted VERBATIM until acked; new deltas
 *     keep accumulating in the engine meanwhile (no loss, no unbounded queue);
 *   - SW: idempotent ingest — lib/Statistics.ingestSelectorTelemetryBatch
 *     dedups on batchId, in memory, with the SAME lifetime as the counters it
 *     protects (eviction wipes both; re-ingesting a retransmitted batch into a
 *     fresh Statistics is RECOVERY, not double counting — persisting the
 *     seen-ids without persisting the counters would convert that recovery
 *     into permanent loss, which is why storage is deliberately not used);
 *   - no loss: deltas accumulated while a batch is unacked ship in the NEXT
 *     batch after the ack.
 *
 * Run: node tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─── Global mocks (must exist BEFORE importing observer.js) ─────────────────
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
// Per-scenario responder for selector_telemetry callback-style sends:
// (payload) => ({ response, lastError }) — lastError simulates a lost ack.
let telemetryResponder = null;
globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: (msg, cb) => {
            sentMessages.push(msg);
            if (msg && msg.action === 'selector_telemetry' && telemetryResponder) {
                const { response, lastError } = telemetryResponder(msg.payload);
                if (typeof cb === 'function') {
                    globalThis.chrome.runtime.lastError = lastError;
                    try { cb(response); } finally { globalThis.chrome.runtime.lastError = undefined; }
                }
                return;
            }
            if (typeof cb === 'function') { cb({ ok: true }); return; }
            return Promise.resolve(undefined);
        },
        getManifest: () => ({ version: '9.99.0', update_url: 'https://clients2.google.com/service/update2/crx' }),
        getURL: (p) => `chrome-extension://test/${p}`,
        onMessage: { addListener: () => { } },
    },
    storage: { local: { get: async () => ({}), set: async () => { } } },
};

globalThis.document = {
    visibilityState: 'visible',
    addEventListener: () => { },
    removeEventListener: () => { },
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
const emitMessage = (event) => { [...winListeners].forEach(fn => fn(event)); };

// ─── Import the REAL observer ───────────────────────────────────────────────
const { DOMObserver } = await import(pathToFileURL(resolve(root, 'content/gmb/observer.js')).href);
const observerSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');

// Enable the detail-fetch flag through the documented console-toggle path.
globalThis.window.__gmpEnableDetailFetch = true;

// Long-form card URL parseable by _idsFromUrl (n must stay hex-safe).
const makeUrl = (n) =>
    `https://www.google.com/maps/place/Biz${n}/data=!4m7!3m6!1s0xaaa${n}:0xbbb${n}!8m2!3d45.4642!4d9.1900!16s%2Fg%2F11x${n}!19sChIJtest${n}`;
const makeBiz = (n) => ({ googleMapsUrl: makeUrl(n), title: `Biz-${n}`, phone: null });
const enrichmentCount = () => sentMessages.filter(m => m && m.action === 'business_enrichment').length;

// ════════════════════════════════════════════════════════════════════════════
// M6 — bounded retry on transient detail-fetch failure
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M6: R-DETAIL-FETCH transient failures keep the card retryable (bounded) ━━━');

function makeM6Observer(resultQueue) {
    const obs = new DOMObserver({}, () => { });
    obs._m6FetchCalls = 0;
    obs.fetchDetailViaNetwork = async () => {
        obs._m6FetchCalls++;
        const r = resultQueue.shift();
        return typeof r === 'function' ? r() : r;
    };
    return obs;
}

// M6.1 (RED core): kill-switch refusal ⇒ retry after recovery must be possible
{
    const q = [
        { ok: false, status: null, fields: null, latencyMs: null, error: 'kill_switch_tripped' },
        { ok: true, status: 200, fields: { phone: '+39 02 1234567' }, latencyMs: 12, error: null },
    ];
    const obs = makeM6Observer(q);
    const biz = makeBiz(1);
    const before = enrichmentCount();
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('M6.1 first fire consumed the kill-switch refusal', obs._m6FetchCalls, 1);
    obs._maybeFireDetailFetch(biz);   // post-M1-recovery re-trigger
    await sleep(10);
    check('M6.1 card re-fired after kill-switch recovery (transient ⇒ retryable)', obs._m6FetchCalls, 2);
    check('M6.1 enrichment shipped on the retry', enrichmentCount() - before, 1);
}

// M6.2 (RED): rate-limit (429) ⇒ transient ⇒ retryable
{
    const q = [
        { ok: false, status: 429, fields: null, latencyMs: 5, error: 'http_429' },
        { ok: true, status: 200, fields: { phone: '+39 02 7654321' }, latencyMs: 9, error: null },
    ];
    const obs = makeM6Observer(q);
    const biz = makeBiz(2);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('M6.2 card re-fired after 429 rate-limit (transient ⇒ retryable)', obs._m6FetchCalls, 2);
}

// M6.3 (pin, Forensic #16 intent preserved): timeout ⇒ retryable
{
    const q = [
        { ok: false, status: null, fields: null, latencyMs: null, error: 'timeout' },
        { ok: true, status: 200, fields: { phone: '+39 02 1112223' }, latencyMs: 7, error: null },
    ];
    const obs = makeM6Observer(q);
    const biz = makeBiz(3);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('M6.3 card re-fired after timeout (Forensic #16 intent preserved)', obs._m6FetchCalls, 2);
}

// M6.4 (pin): definitive negative (real non-rate-limit HTTP status) ⇒ never re-fired
{
    const q = [
        { ok: false, status: 400, fields: null, latencyMs: 5, error: 'non_json_body' },
        { ok: true, status: 200, fields: { phone: '+39 02 9998887' }, latencyMs: 5, error: null },
    ];
    const obs = makeM6Observer(q);
    const biz = makeBiz(4);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('M6.4 definitive 400 ⇒ permanent marker, no re-fire', obs._m6FetchCalls, 1);
}

// M6.5 (pin): success ⇒ permanent marker, no re-fire
{
    const q = [
        { ok: true, status: 200, fields: { phone: '+39 02 5556667' }, latencyMs: 5, error: null },
        { ok: true, status: 200, fields: { phone: '+39 02 5556667' }, latencyMs: 5, error: null },
    ];
    const obs = makeM6Observer(q);
    const biz = makeBiz(5);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('M6.5 success ⇒ no re-fire', obs._m6FetchCalls, 1);
}

// M6.6 (RED): bounded retry — a card that always fails transiently fires at
// most MAX_DETAIL_FETCH_ATTEMPTS (3) requests, then goes quiet.
{
    const rate429 = () => ({ ok: false, status: 429, fields: null, latencyMs: 5, error: 'http_429' });
    const q = [rate429, rate429, rate429, rate429, rate429];
    const obs = makeM6Observer(q);
    const biz = makeBiz(6);
    for (let i = 0; i < 5; i++) {
        obs._maybeFireDetailFetch(biz);
        await sleep(10);
    }
    check('M6.6 transient retries are bounded (3 fired requests max)', obs._m6FetchCalls, 3);
}

// M6.7 (RED, M1 coherence): kill-switch REFUSALS burn no attempt budget —
// after N refusals during an outage, the card still has its full retry budget.
{
    const refusal = () => ({ ok: false, status: null, fields: null, latencyMs: null, error: 'kill_switch_tripped' });
    const q = [refusal, refusal, refusal, refusal,
        { ok: true, status: 200, fields: { phone: '+39 02 4443332' }, latencyMs: 5, error: null }];
    const obs = makeM6Observer(q);
    const biz = makeBiz(7);
    const before = enrichmentCount();
    for (let i = 0; i < 5; i++) {
        obs._maybeFireDetailFetch(biz);
        await sleep(10);
    }
    check('M6.7 refusals did not exhaust the budget (all 5 fires happened)', obs._m6FetchCalls, 5);
    check('M6.7 enrichment shipped after the outage', enrichmentCount() - before, 1);
}

// M6.8 (pin): an in-flight request is never duplicated
{
    let release;
    const gate = new Promise(r => { release = r; });
    const q = [() => gate.then(() => ({ ok: true, status: 200, fields: { phone: '+39 02 0001112' }, latencyMs: 5, error: null }))];
    const obs = makeM6Observer(q);
    const biz = makeBiz(8);
    obs._maybeFireDetailFetch(biz);
    obs._maybeFireDetailFetch(biz);   // same card while the first is in flight
    await sleep(5);
    check('M6.8 no duplicate concurrent fire for the same card', obs._m6FetchCalls, 1);
    release();
    await sleep(10);
}

// ════════════════════════════════════════════════════════════════════════════
// M7 — gmp:detail:response filter: origin-based + shape validation
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M7: gmp:detail:response filter (origin + shape) ━━━');

function fireDetailRequest(obs, n, timeoutMs = 250) {
    const before = outgoingPosts.length;
    const p = obs.fetchDetailViaNetwork(makeUrl(n), { timeoutMs });
    const post = outgoingPosts.slice(before).find(x => x.data && x.data.type === 'gmp:detail:request');
    return { p, id: post ? post.data.id : null };
}
const validResponse = (id, phone = '+39 333 1234567') => ({
    type: 'gmp:detail:response', id, ok: true, status: 200,
    fields: { phone }, latencyMs: 4, bodyKB: 10, error: null,
});

const obsM7 = new DOMObserver({}, () => { });

// M7.1 (RED core): legit MAIN-world response whose event.source does NOT
// compare identical to window (the cross-world proxy case the file itself
// documents as unreliable) MUST be accepted — filter is origin-based.
{
    const { p, id } = fireDetailRequest(obsM7, 21);
    checkTrue('M7.1 request posted with an id', !!id);
    emitMessage({ origin: globalThis.location.origin, source: {}, data: validResponse(id) });
    const r = await p;
    check('M7.1 same-origin response accepted regardless of source identity', r.ok, true);
    check('M7.1 fields delivered', r.fields ? r.fields.phone : null, '+39 333 1234567');
}

// M7.2 (RED): cross-origin response MUST be dropped even with a matching id
{
    const { p, id } = fireDetailRequest(obsM7, 22);
    emitMessage({ origin: 'https://evil.example', source: globalThis.window, data: validResponse(id, '+39 666 6666666') });
    const r = await p;
    check('M7.2 cross-origin response rejected (request times out instead)', r.error, 'timeout');
    checkTrue('M7.2 no forged fields delivered', r.fields == null);
}

// M7.3 (RED): malformed envelope ignored WITHOUT disarming the listener —
// a later valid response still wins.
{
    const { p, id } = fireDetailRequest(obsM7, 23);
    emitMessage({ origin: globalThis.location.origin, source: globalThis.window,
        data: { type: 'gmp:detail:response', id, ok: 'yes', fields: 'garbage' } });
    emitMessage({ origin: globalThis.location.origin, source: globalThis.window, data: validResponse(id, '+39 02 3334445') });
    const r = await p;
    check('M7.3 malformed envelope skipped, valid response used', r.fields ? r.fields.phone : null, '+39 02 3334445');
}

// M7.4 (RED): fields as an array is not a valid shape
{
    const { p, id } = fireDetailRequest(obsM7, 24);
    emitMessage({ origin: globalThis.location.origin, source: globalThis.window,
        data: { type: 'gmp:detail:response', id, ok: true, status: 200, fields: ['x'], latencyMs: 1, error: null } });
    const r = await p;
    check('M7.4 array fields rejected (request times out)', r.error, 'timeout');
}

// M7.5 (RED): wrong-typed known enrichment field (object phone) is rejected
{
    const { p, id } = fireDetailRequest(obsM7, 25);
    emitMessage({ origin: globalThis.location.origin, source: globalThis.window,
        data: { type: 'gmp:detail:response', id, ok: true, status: 200, fields: { phone: { $evil: 1 } }, latencyMs: 1, error: null } });
    const r = await p;
    check('M7.5 object-typed phone rejected (request times out)', r.error, 'timeout');
}

// M7.6 (regression): a fully legit failure response still resolves normally
{
    const { p, id } = fireDetailRequest(obsM7, 26);
    emitMessage({ origin: globalThis.location.origin, source: globalThis.window,
        data: { type: 'gmp:detail:response', id, ok: false, status: 400, fields: null, latencyMs: 3, error: 'non_json_body' } });
    const r = await p;
    check('M7.6 legit failure response delivered', r.error, 'non_json_body');
    check('M7.6 status delivered', r.status, 400);
}

// M7.7 (static): the response listener uses the origin filter, not source identity
{
    // Comment-insensitive: the fix documentation itself names the removed check.
    const codeOnly = observerSrc.split('\n')
        .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*'); })
        .join('\n');
    checkTrue('M7.7 observer code no longer uses `event.source !== window` anywhere',
        !/event\.source\s*!==\s*window/.test(codeOnly),
        'the file itself documents source identity as unreliable across MV3 worlds');
    const fdvn = codeOnly.slice(codeOnly.indexOf('fetchDetailViaNetwork(href'), codeOnly.indexOf('_lookupStatePhone('));
    checkTrue('M7.7 fetchDetailViaNetwork uses the strict origin guard',
        /event\.origin\s*!==\s*location\.origin/.test(fdvn));
}

// ════════════════════════════════════════════════════════════════════════════
// M8 — selector telemetry: exactly-once on lost ack, no loss of new deltas
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M8: selector telemetry idempotent on ack loss ━━━');

const { CrawlerStatistics } = await import(pathToFileURL(resolve(root, 'lib/Statistics.js')).href);

function makeFakeEngine() {
    const m = new Map();
    return {
        addHit(sig, hits = 1, attempts = 1) {
            const e = m.get(sig) || { hits: 0, attempts: 0 };
            e.hits += hits; e.attempts += attempts;
            m.set(sig, e);
        },
        getTelemetry() {
            return [...m.entries()].map(([signature, e]) => ({
                signature, hits: e.hits, attempts: e.attempts,
                hitRate: e.attempts > 0 ? e.hits / e.attempts : 0,
                lastHitAt: Date.now(),
            }));
        },
        resetTelemetry() { m.clear(); },
    };
}

// Faithful mirror of the background/index.js `case 'selector_telemetry'` shim
// (statically pinned in M8.6): delegate to the idempotent ingest when present.
function makeSw() {
    const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
    const handle = (payload) => {
        const snapshot = payload && payload.snapshot;
        if (Array.isArray(snapshot) && snapshot.length > 0) {
            if (typeof stats.ingestSelectorTelemetryBatch === 'function') {
                stats.ingestSelectorTelemetryBatch({ batchId: payload && payload.batchId, snapshot });
            } else {
                stats.recordSelectorTelemetry(snapshot, { deltaMode: false }); // pre-M8 SW behavior
            }
        }
        return { ok: true };
    };
    return { stats, handle };
}
const telemetrySends = () => sentMessages.filter(m => m && m.action === 'selector_telemetry').length;

// M8.1 (RED core) + M8.2 (no loss): ingest succeeded, ack lost, retransmission
// must count ONCE; deltas accumulated meanwhile must ship after the ack.
{
    const sw = makeSw();
    const obs = new DOMObserver({}, () => { });
    const engine = makeFakeEngine();
    obs.selectorEngine = engine;

    engine.addHit('title|attribute:aria-label', 3, 5);

    // Flush #1: SW ingests, but the ack is lost (port closed).
    telemetryResponder = (payload) => {
        sw.handle(payload);
        return { response: undefined, lastError: { message: 'The message port closed before a response was received.' } };
    };
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.1 first send ingested (3 hits)', sw.stats.stats.selectorTotalHits, 3);

    // New hits arrive while the batch is unacked.
    engine.addHit('title|attribute:aria-label', 2, 2);

    // Flush #2: retransmission, ack delivered this time.
    telemetryResponder = (payload) => ({ response: sw.handle(payload), lastError: undefined });
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.1 retransmission after lost ack counted ONCE (no double count)',
        sw.stats.stats.selectorTotalHits, 3);
    check('M8.1 attempts not inflated either', sw.stats.stats.selectorTotalAttempts, 5);

    // Flush #3: the deltas accumulated during the outage ship now.
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.2 deltas accumulated while unacked are NOT lost (3+2 hits)',
        sw.stats.stats.selectorTotalHits, 5);
    check('M8.2 attempts complete (5+2)', sw.stats.stats.selectorTotalAttempts, 7);

    // Flush #4: nothing pending, nothing new ⇒ no send at all.
    const sends = telemetrySends();
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.2 idle flush sends nothing (pending cleared, engine empty)', telemetrySends(), sends);
}

// M8.3 (pin): total delivery failure ⇒ nothing recorded, batch retransmitted
// later and recorded exactly once.
{
    const sw = makeSw();
    const obs = new DOMObserver({}, () => { });
    const engine = makeFakeEngine();
    obs.selectorEngine = engine;

    engine.addHit('phone|selector:.qBF1Pd', 4, 4);
    telemetryResponder = () => ({ response: undefined, lastError: { message: 'Receiving end does not exist.' } });
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.3 dropped send recorded nothing', sw.stats.stats.selectorTotalHits, 0);

    telemetryResponder = (payload) => ({ response: sw.handle(payload), lastError: undefined });
    obs._flushSelectorTelemetry();
    await sleep(5);
    check('M8.3 retransmitted batch recorded once', sw.stats.stats.selectorTotalHits, 4);
}

// M8.4 (RED, unit): Statistics-side idempotent ingest API
{
    const sw = makeSw();
    checkTrue('M8.4 Statistics.ingestSelectorTelemetryBatch exists',
        typeof sw.stats.ingestSelectorTelemetryBatch === 'function');
    if (typeof sw.stats.ingestSelectorTelemetryBatch === 'function') {
        const snapshot = [{ signature: 'title|attribute:aria-label', hits: 2, attempts: 3, hitRate: 2 / 3, lastHitAt: Date.now() }];
        sw.stats.ingestSelectorTelemetryBatch({ batchId: 'sender1:1', snapshot });
        sw.stats.ingestSelectorTelemetryBatch({ batchId: 'sender1:1', snapshot });   // replay
        check('M8.4 same batchId ingested once', sw.stats.stats.selectorTotalHits, 2);
        sw.stats.ingestSelectorTelemetryBatch({ batchId: 'sender1:2', snapshot });   // new batch
        check('M8.4 new batchId adds', sw.stats.stats.selectorTotalHits, 4);
        sw.stats.ingestSelectorTelemetryBatch({ snapshot });                          // legacy, no id
        check('M8.4 legacy no-batchId payload still recorded (compat)', sw.stats.stats.selectorTotalHits, 6);
    }
}

// M8.5 (pin, eviction honesty): a fresh Statistics (evicted SW) re-ingests a
// retransmitted batch — that is recovery of wiped counters, not double count.
{
    const snapshot = [{ signature: 'title|attribute:aria-label', hits: 7, attempts: 7, hitRate: 1, lastHitAt: Date.now() }];
    const sw1 = makeSw();
    sw1.handle({ batchId: 'senderE:1', snapshot });
    const sw2 = makeSw();   // SW evicted: counters AND seen-ids both gone
    sw2.handle({ batchId: 'senderE:1', snapshot });
    check('M8.5 post-eviction retransmission recovers the batch', sw2.stats.stats.selectorTotalHits, 7);
}

// M8.6 (static): the real SW shim delegates to the idempotent ingest with the
// batchId, and the observer ships a batchId.
{
    const bgSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
    checkTrue("M8.6 background/index.js 'selector_telemetry' uses ingestSelectorTelemetryBatch",
        /ingestSelectorTelemetryBatch/.test(bgSrc));
    checkTrue('M8.6 background shim forwards payload batchId',
        /ingestSelectorTelemetryBatch\s*\(\s*\{\s*batchId:/.test(bgSrc.replace(/\n\s*/g, ' ')) || /batchId:\s*payload/.test(bgSrc));
    checkTrue('M8.6 observer flush ships a batchId',
        /batchId/.test(observerSrc));
}

telemetryResponder = null;

// ─── Summary ─────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

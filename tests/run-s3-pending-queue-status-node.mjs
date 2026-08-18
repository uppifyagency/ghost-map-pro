/**
 * S3 (ATOMIC_DATAFLOW_MAP §3) — pending-businesses queue must NOT drop
 * entries on application-level transient responses from the SW.
 *
 * Run: node tests/run-s3-pending-queue-status-node.mjs
 *
 * BUG (pre-fix): content/gmb/index.js treated ANY non-exception response
 * to `business_found` as successful delivery:
 *   - flushPendingBusinesses() removed the entry from the localStorage
 *     queue whenever `chrome.runtime.sendMessage` resolved — including
 *     `{status:'init_pending'}` (SW init gate: business NOT saved) and
 *     `{status:'error'}` (handler threw: business NOT saved).
 *   - handleNewBusiness() logged "Business saved" and never queued.
 * Result: business collected and lost forever.
 *
 * STATUS TAXONOMY (decided from background/index.js handleMessage /
 * handleBusinessFound, and asserted here):
 *   DELIVERED (remove from queue):
 *     - 'saved'      → row inserted (background/index.js ~L1556)
 *     - 'duplicate'  → row already exists / fill-holes merged (~L1499-1502)
 *     - 'rejected'   → M2-SEC1 sender validation (~L809). Deterministic:
 *                      same sender ⇒ same refusal, retry can never succeed.
 *                      Removing is the correct call (retry would only burn
 *                      cap-100 slots and evict recoverable entries).
 *   TRANSIENT (keep in queue for retry):
 *     - 'init_pending' → init gate not open after 10s (~L821); business
 *                        NOT saved; MUST be retried later.
 *     - 'error'        → catch-all for a thrown handler (~L1364-1372);
 *                        e.g. IndexedDB failure during SW shutdown —
 *                        plausibly transient; retry.
 *     - undefined / missing status / unknown future statuses → retry.
 *       Safe default because business_found is an idempotent fill-holes
 *       upsert: a re-send of an already-saved business returns 'duplicate'
 *       (self-healing dequeue), while a wrong removal is irreversible loss.
 *   EXCEPTION (sendMessage rejects — SW evicted / port closed):
 *     - keep in queue (pre-existing behavior, preserved).
 *
 * Also covered: on 'init_pending' the flush short-circuits the rest of the
 * queue — each init-gated send blocks up to 10s inside the SW's
 * _waitForInit, so draining a 100-entry queue would stall the single-flight
 * flush for ~16 minutes while holding _flushingPendingBusinesses=true.
 *
 * Technique: the REAL content/gmb/index.js module is imported under mocked
 * globals (chrome, localStorage, document, window). handleNewBusiness is
 * captured via a prototype accessor on DOMObserver.onNewBusiness (the
 * constructor assigns it before anything can throw). Flush is re-triggered
 * through the module's own visibilitychange listener.
 *
 * NOT in scope: cross-tab localStorage RMW races (S4 — separate finding).
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─── Global mocks (must exist BEFORE importing the content script) ─────────
const QUEUE_KEY = 'gmp:pending_businesses';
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

let sendImpl = async () => ({ status: 'saved' });
const businessFoundCalls = [];
globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: async (msg) => {
            if (msg && msg.action === 'business_found') {
                businessFoundCalls.push(msg);
                return sendImpl(msg);
            }
            return undefined; // log_message / telemetry — irrelevant here
        },
        onMessage: { addListener: () => { } },
        getManifest: () => ({ version: '9.99.0', update_url: 'https://clients2.google.com/service/update2/crx' }),
    },
    storage: {
        local: {
            get: async () => ({}),
            set: async () => { },
        },
    },
};

const docListeners = {};
globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
    removeEventListener: () => { },
};
globalThis.window = {
    addEventListener: () => { },
    removeEventListener: () => { },
};

// ─── Capture handleNewBusiness via DOMObserver prototype accessor ──────────
const observerMod = await import(pathToFileURL(resolve(root, 'content/gmb/observer.js')).href);
let capturedHandleNewBusiness = null;
Object.defineProperty(observerMod.DOMObserver.prototype, 'onNewBusiness', {
    configurable: true,
    set(v) { this.__onNewBusiness = v; capturedHandleNewBusiness = v; },
    get() { return this.__onNewBusiness; },
});

// ─── Import the REAL content script ────────────────────────────────────────
await import(pathToFileURL(resolve(root, 'content/gmb/index.js')).href);
await sleep(50); // let the async IIFE (loadConfig → initialize) settle

const readQueue = () => JSON.parse(lsStore.get(QUEUE_KEY) || '[]');
const seedQueue = (items) => lsStore.set(QUEUE_KEY, JSON.stringify(items));
async function triggerFlush() {
    for (const fn of (docListeners['visibilitychange'] || [])) fn();
    await sleep(40); // flush is fire-and-forget; sendImpl resolves same-tick
}
function resetScenario(impl) {
    lsStore.delete(QUEUE_KEY);
    businessFoundCalls.length = 0;
    sendImpl = impl;
}
const entry = (id) => ({ business: { googleMapsUrl: `https://maps.google.com/?cid=${id}`, title: `BIZ-${id}` }, ts: id });

// ─── Flush path: transient statuses MUST stay queued ───────────────────────
console.log('\n━━━ flushPendingBusinesses: status taxonomy ━━━');

// S3 core: init_pending ⇒ business NOT saved ⇒ MUST remain in queue
{
    resetScenario(async () => ({ error: 'Service worker not initialized', status: 'init_pending' }));
    seedQueue([entry(1)]);
    await triggerFlush();
    check('init_pending: entry stays in queue (S3 core)', readQueue().length, 1);
    check('init_pending: queued business intact', readQueue()[0]?.business?.title, 'BIZ-1');
}

// status:'error' (SW handler threw — e.g. transient IndexedDB failure)
{
    resetScenario(async () => ({ error: 'DB write failed', status: 'error', action: 'business_found' }));
    seedQueue([entry(2)]);
    await triggerFlush();
    check("status 'error': entry stays in queue (transient default)", readQueue().length, 1);
}

// undefined response (listener responded with nothing) ⇒ not proof of save ⇒ retry
{
    resetScenario(async () => undefined);
    seedQueue([entry(3)]);
    await triggerFlush();
    check('undefined response: entry stays in queue', readQueue().length, 1);
}

// unknown future status ⇒ safe default = retry (idempotent upsert self-heals)
{
    resetScenario(async () => ({ status: 'some_future_status' }));
    seedQueue([entry(4)]);
    await triggerFlush();
    check('unknown status: entry stays in queue (safe default)', readQueue().length, 1);
}

// ─── Flush path: delivered statuses MUST be removed ────────────────────────
{
    resetScenario(async () => ({ status: 'saved', id: 'x' }));
    seedQueue([entry(5)]);
    await triggerFlush();
    check("'saved': entry removed", readQueue().length, 0);
}
{
    resetScenario(async () => ({ status: 'duplicate', merged: true, id: 'x' }));
    seedQueue([entry(6)]);
    await triggerFlush();
    check("'duplicate': entry removed", readQueue().length, 0);
}
{
    resetScenario(async () => ({ status: 'rejected', error: 'Sender origin not allowed' }));
    seedQueue([entry(7)]);
    await triggerFlush();
    check("'rejected': entry removed (deterministic refusal, retry futile)", readQueue().length, 0);
}

// ─── Flush path: exception (SW evicted) — pre-existing behavior preserved ──
{
    resetScenario(async () => { throw new Error('Could not establish connection. Receiving end does not exist.'); });
    seedQueue([entry(8)]);
    await triggerFlush();
    check('sendMessage rejects: entry stays in queue (preserved)', readQueue().length, 1);
}

// ─── Flush path: init_pending short-circuits the rest of the queue ─────────
// Each init-gated send blocks ~10s in the SW (_waitForInit); draining a full
// queue would hold the single-flight lock for minutes. First init_pending ⇒
// re-queue everything left and stop sending.
{
    resetScenario(async () => ({ status: 'init_pending' }));
    seedQueue([entry(9), entry(10), entry(11)]);
    await triggerFlush();
    check('init_pending short-circuit: only 1 send attempted', businessFoundCalls.length, 1);
    check('init_pending short-circuit: all 3 entries retained in order',
        readQueue().map(e => e.business.title), ['BIZ-9', 'BIZ-10', 'BIZ-11']);
}

// ─── Direct-send path (handleNewBusiness) ──────────────────────────────────
console.log('\n━━━ handleNewBusiness: response-status handling ━━━');
check('handleNewBusiness captured via DOMObserver.onNewBusiness', typeof capturedHandleNewBusiness, 'function');

if (typeof capturedHandleNewBusiness === 'function') {
    // init_pending on the live send ⇒ business must be queued, not dropped
    {
        resetScenario(async () => ({ status: 'init_pending' }));
        capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=direct1', title: 'DIRECT-1' });
        await sleep(40);
        check('direct send init_pending: business queued (S3 core)', readQueue().length, 1);
        check('direct send init_pending: queued business intact', readQueue()[0]?.business?.title, 'DIRECT-1');
    }
    // saved ⇒ nothing queued
    {
        resetScenario(async () => ({ status: 'saved', id: 'x' }));
        capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=direct2', title: 'DIRECT-2' });
        await sleep(40);
        check('direct send saved: nothing queued', readQueue().length, 0);
    }
    // rejected ⇒ permanent refusal ⇒ nothing queued
    {
        resetScenario(async () => ({ status: 'rejected', error: 'Sender origin not allowed' }));
        capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=direct3', title: 'DIRECT-3' });
        await sleep(40);
        check('direct send rejected: nothing queued (permanent)', readQueue().length, 0);
    }
}

// ─── Summary ────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

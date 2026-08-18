/**
 * S4 (ATOMIC_DATAFLOW_MAP §3) — pending-businesses queue must survive
 * cross-tab interleaving on the shared localStorage key.
 *
 * Run: node tests/run-s4-cross-tab-queue-lock-node.mjs
 *
 * BUG (pre-fix): the single-flight guard (_flushingPendingBusinesses) is
 * per-tab only. With 2 Google Maps tabs on the same origin:
 *   - Tab A flushes: reads the queue, sends each entry, then BLINDLY
 *     REWRITES the whole key with `remaining`.
 *   - Tab B appends (_appendPendingBusiness read-modify-write) between
 *     A's read and A's rewrite ⇒ B's entry is erased by A's rewrite
 *     (or vice versa). Silent, permanent data loss.
 *
 * FIX CONTRACT (asserted here):
 *   - Every RMW of the key (append AND flush-final-write) runs under a
 *     cross-tab Web Lock (navigator.locks, exclusive, origin-scoped,
 *     name 'gmp:pending_businesses:lock').
 *   - The lock is NOT held across the sendMessage I/O: sends happen
 *     outside the lock, so a concurrent tab's lock-protected append
 *     completes promptly mid-drain instead of blocking for minutes.
 *     (Enforced structurally: tab B's append below is AWAITED inside
 *     the mocked sendMessage. If the flush held the lock across sends,
 *     that await would deadlock — caught by the watchdog.)
 *   - The final write is a MERGE, not a blind rewrite:
 *     final = remaining ++ (current − flushed-snapshot), so appends that
 *     landed during the send phase survive, FIFO order preserved
 *     (old remaining first, new appends last), cap-100 still enforced.
 *   - No navigator.locks (old Chrome / exotic context) ⇒ graceful
 *     fallback to today's per-tab behavior; nothing throws.
 *
 * Technique: same harness as run-s3-pending-queue-status-node.mjs — the
 * REAL content/gmb/index.js is imported under mocked chrome/localStorage/
 * document/window, plus a functional navigator.locks mock (per-name FIFO
 * queue, exclusive, ownership handoff on release). handleNewBusiness is
 * captured via a DOMObserver.prototype accessor. "Tab B" is simulated by
 * performing the same lock-protected append RMW against the shared
 * localStorage mock from inside the sendMessage mock (i.e. exactly between
 * tab A's queue read and its final write).
 *
 * NOT in scope: max-attempts for poisoned entries (separate finding),
 * S3 status taxonomy (covered by run-s3-pending-queue-status-node.mjs —
 * case 3 here only guards the init_pending short-circuit against merge
 * regressions).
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

// Watchdog: if the fix wrongly holds the Web Lock across the sendMessage
// awaits, tab B's lock-protected append (awaited inside sendImpl) deadlocks
// against tab A's flush. Fail loudly instead of hanging the suite.
const watchdog = setTimeout(() => {
    console.error('❌ WATCHDOG: test hung — is the lock held across sendMessage I/O?');
    process.exit(1);
}, 30000);

// ─── Global mocks (must exist BEFORE importing the content script) ─────────
const QUEUE_KEY = 'gmp:pending_businesses';
const LOCK_NAME = 'gmp:pending_businesses:lock';
const CAP = 100;

const lsStore = new Map(); // shared origin storage (both "tabs" see it)
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
        setItem: (k, v) => { lsStore.set(k, String(v)); },
        removeItem: (k) => { lsStore.delete(k); },
        clear: () => { lsStore.clear(); },
    },
});

// Functional Web Locks mock: exclusive per name, FIFO grant order,
// ownership handed off directly on release (no busy=false gap).
function makeLocksMock() {
    const queues = new Map(); // name -> { busy, waiters: [] }
    const requestLog = [];    // lock names, in request order
    return {
        requestLog,
        request: async (name, optionsOrCb, maybeCb) => {
            const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
            requestLog.push(name);
            let q = queues.get(name);
            if (!q) { q = { busy: false, waiters: [] }; queues.set(name, q); }
            if (q.busy) {
                await new Promise((res) => q.waiters.push(res));
            } else {
                q.busy = true;
            }
            try {
                return await cb({ name, mode: 'exclusive' });
            } finally {
                const next = q.waiters.shift();
                if (next) next(); // hand off ownership, stay busy
                else q.busy = false;
            }
        },
    };
}
let locksMock = makeLocksMock();
Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks: locksMock },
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
    await sleep(80); // fire-and-forget flush; mocks resolve in microtasks
}
function resetScenario(impl) {
    lsStore.delete(QUEUE_KEY);
    businessFoundCalls.length = 0;
    locksMock.requestLog.length = 0;
    sendImpl = impl;
}
const entry = (id) => ({ business: { googleMapsUrl: `https://maps.google.com/?cid=${id}`, title: `BIZ-${id}` }, ts: id });

// "Tab B": same append RMW as production, against the SHARED storage,
// through the SAME cross-tab lock (as the fixed code in another tab would).
async function tabBAppend(title) {
    const doRMW = () => {
        const arr = JSON.parse(lsStore.get(QUEUE_KEY) || '[]');
        arr.push({ business: { googleMapsUrl: `https://maps.google.com/?cid=${title}`, title }, ts: Date.now() });
        const capped = arr.length > CAP ? arr.slice(arr.length - CAP) : arr;
        lsStore.set(QUEUE_KEY, JSON.stringify(capped));
    };
    const locks = globalThis.navigator?.locks;
    if (locks && typeof locks.request === 'function') {
        return locks.request(LOCK_NAME, doRMW);
    }
    doRMW();
}

// ─── 1. Core S4: cross-tab append during flush must survive ────────────────
console.log('\n━━━ S4 core: tab-B append interleaved with tab-A flush ━━━');
{
    let bDone = false;
    resetScenario(async () => {
        if (!bDone) { bDone = true; await tabBAppend('B-1'); } // between A's read and A's write
        return { status: 'saved' };
    });
    seedQueue([entry(1), entry(2)]);
    await triggerFlush();
    check('flushed entries dequeued, tab-B append SURVIVES (S4 core)',
        readQueue().map(e => e.business.title), ['B-1']);
    check('both seeded entries were sent', businessFoundCalls.length, 2);
}

// ─── 2. Merge preserves FIFO: old remaining first, new appends last ────────
console.log('\n━━━ S4 merge: FIFO order (remaining ++ new appends) ━━━');
{
    let call = 0;
    resetScenario(async () => {
        call++;
        if (call === 1) {
            await tabBAppend('B-2');
            return { status: 'error' }; // transient (S3) ⇒ BIZ-3 stays queued
        }
        return { status: 'saved' };     // BIZ-4 dequeued
    });
    seedQueue([entry(3), entry(4)]);
    await triggerFlush();
    check('FIFO after merge: [old-remaining, new-append]',
        readQueue().map(e => e.business.title), ['BIZ-3', 'B-2']);
}

// ─── 3. S3 non-regression: init_pending short-circuit + merge ──────────────
console.log('\n━━━ S4 × S3: init_pending short-circuit keeps queue + new append ━━━');
{
    resetScenario(async () => {
        await tabBAppend('B-3');
        return { status: 'init_pending' };
    });
    seedQueue([entry(5), entry(6), entry(7)]);
    await triggerFlush();
    check('init_pending: only 1 send attempted (S3 short-circuit intact)', businessFoundCalls.length, 1);
    check('init_pending: all 3 retained in order + tab-B append survives',
        readQueue().map(e => e.business.title), ['BIZ-5', 'BIZ-6', 'BIZ-7', 'B-3']);
}

// ─── 4. Cap-100 still enforced after the merge ──────────────────────────────
console.log('\n━━━ S4 merge: cap-100 enforced, oldest dropped, newest kept ━━━');
{
    let bDone = false;
    resetScenario(async () => {
        if (!bDone) { bDone = true; await tabBAppend('B-4'); }
        throw new Error('Could not establish connection. Receiving end does not exist.'); // SW dead ⇒ all re-queued
    });
    seedQueue(Array.from({ length: 100 }, (_, i) => entry(i + 1)));
    await triggerFlush();
    const q = readQueue();
    check('merged queue capped at 100', q.length, 100);
    check('newest entry (tab-B append) kept after cap', q[q.length - 1]?.business?.title, 'B-4');
    check('oldest entry dropped by cap (FIFO)', q[0]?.business?.title, 'BIZ-2');
}

// ─── 5. Append path takes the cross-tab lock too ────────────────────────────
console.log('\n━━━ S4: _appendPendingBusiness RMW runs under the lock ━━━');
check('handleNewBusiness captured via DOMObserver.onNewBusiness', typeof capturedHandleNewBusiness, 'function');
if (typeof capturedHandleNewBusiness === 'function') {
    resetScenario(async () => ({ status: 'error' })); // transient ⇒ append path
    capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=m1', title: 'M-1' });
    await sleep(60);
    check('business queued via append path', readQueue().map(e => e.business.title), ['M-1']);
    check('append RMW requested the cross-tab lock',
        locksMock.requestLog.includes(LOCK_NAME), true);
}

// ─── 6. Flush final write takes the lock (not a lockless blind rewrite) ─────
console.log('\n━━━ S4: flush final write runs under the lock ━━━');
{
    resetScenario(async () => ({ status: 'saved' }));
    seedQueue([entry(8)]);
    await triggerFlush();
    check('entry delivered and dequeued', readQueue().length, 0);
    check('flush write requested the cross-tab lock',
        locksMock.requestLog.includes(LOCK_NAME), true);
}

// ─── 7. Fallback: no navigator.locks ⇒ per-tab behavior, nothing throws ────
console.log('\n━━━ S4 fallback: navigator.locks absent ━━━');
{
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
    resetScenario(async () => ({ status: 'saved' }));
    seedQueue([entry(9)]);
    let threw = false;
    try {
        await triggerFlush();
    } catch { threw = true; }
    check('flush without navigator.locks does not throw', threw, false);
    check('flush without navigator.locks still drains', readQueue().length, 0);

    if (typeof capturedHandleNewBusiness === 'function') {
        resetScenario(async () => ({ status: 'error' })); // append path
        let appendThrew = false;
        try {
            capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=m2', title: 'M-2' });
            await sleep(60);
        } catch { appendThrew = true; }
        check('append without navigator.locks does not throw', appendThrew, false);
        check('append without navigator.locks still persists', readQueue().map(e => e.business.title), ['M-2']);
    }
    // restore for any trailing module timers
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: locksMock } });
}

// ─── Summary ────────────────────────────────────────────────────────────────
clearTimeout(watchdog);
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

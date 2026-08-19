/**
 * R6 (peer adversarial review 2026-08-19) — regression introduced by the S4
 * fix: the durable-queue append lost its SYNCHRONOUS durability.
 *
 * Run: node tests/run-r6-append-sync-durability-node.mjs
 *
 * BUG (post-S4, pre-R6): _appendPendingBusiness became async — the
 * localStorage.setItem now happens inside the navigator.locks callback, i.e.
 * only AFTER the lock is granted, and every call site invokes it
 * fire-and-forget (content/gmb/index.js handleNewBusiness + flush requeue).
 * Pre-S4 the write was synchronous and the entry was on disk the instant the
 * business arrived. So while S4 closed the cross-tab clobber, it opened a new
 * loss window: if the tab is killed (navigation, close, crash) while another
 * tab holds the lock, the business is gone — it was never written at all.
 *
 * FIX CONTRACT (asserted here):
 *   - The append writes the record SYNCHRONOUSLY first: after the call
 *     returns (without awaiting anything), the record is already in
 *     localStorage even if the cross-tab lock is held by someone else.
 *   - It THEN reconciles under the lock: if a concurrent tab's read-modify-
 *     write clobbered the record between the sync write and the lock grant,
 *     the record is re-appended (S4 guarantee preserved).
 *   - A record still present at reconcile time is NOT duplicated.
 *   - No navigator.locks ⇒ still works, nothing throws.
 *
 * Accepted trade-off (documented, not asserted as loss): if the record is
 * legitimately DELIVERED between the sync write and the reconcile, the
 * reconcile re-appends it, so it may be sent twice — benign, because
 * business_found is an idempotent fill-holes upsert that answers 'duplicate'
 * and self-dequeues (same reasoning S4 already applies to two concurrent
 * flushes).
 *
 * Technique: same harness as run-s4-cross-tab-queue-lock-node.mjs — the REAL
 * content/gmb/index.js under mocked chrome/localStorage/document/window and a
 * functional navigator.locks mock, with handleNewBusiness captured via a
 * DOMObserver.prototype accessor. "Tab killed before the lock is granted" is
 * simulated by holding the lock from a foreign holder and then reading
 * localStorage synchronously, before yielding to the microtask queue.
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

const watchdog = setTimeout(() => {
    console.error('❌ WATCHDOG: test hung');
    process.exit(1);
}, 30000);

// ─── Global mocks (must exist BEFORE importing the content script) ─────────
const QUEUE_KEY = 'gmp:pending_businesses';
const LOCK_NAME = 'gmp:pending_businesses:lock';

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

// Functional Web Locks mock: exclusive per name, FIFO, ownership handoff.
function makeLocksMock() {
    const queues = new Map();
    const requestLog = [];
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
                if (next) next();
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
globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: async (msg) => {
            if (msg && msg.action === 'business_found') return sendImpl(msg);
            return undefined;
        },
        onMessage: { addListener: () => { } },
        getManifest: () => ({ version: '9.99.0', update_url: 'https://clients2.google.com/service/update2/crx' }),
    },
    storage: { local: { get: async () => ({}), set: async () => { } } },
};

const docListeners = {};
globalThis.document = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
    removeEventListener: () => { },
};
globalThis.window = { addEventListener: () => { }, removeEventListener: () => { } };

// ─── Capture handleNewBusiness via DOMObserver prototype accessor ──────────
const observerMod = await import(pathToFileURL(resolve(root, 'content/gmb/observer.js')).href);
let capturedHandleNewBusiness = null;
Object.defineProperty(observerMod.DOMObserver.prototype, 'onNewBusiness', {
    configurable: true,
    set(v) { this.__onNewBusiness = v; capturedHandleNewBusiness = v; },
    get() { return this.__onNewBusiness; },
});

await import(pathToFileURL(resolve(root, 'content/gmb/index.js')).href);
await sleep(50);

const readQueue = () => JSON.parse(lsStore.get(QUEUE_KEY) || '[]');
const titles = () => readQueue().map(e => e.business?.title);

// Hold the cross-tab lock from a "foreign tab" until release() is called.
function holdLock() {
    let release;
    const held = new Promise((res) => { release = res; });
    const granted = locksMock.request(LOCK_NAME, () => held);
    return { release, granted };
}

check('handleNewBusiness captured', typeof capturedHandleNewBusiness, 'function');

// ─── 1. CORE R6: append must be on disk before the lock is granted ─────────
console.log('\n━━━ R6 core: sync durability while another tab holds the lock ━━━');
{
    lsStore.delete(QUEUE_KEY);
    // SW unreachable ⇒ handleNewBusiness takes the durable-queue path.
    sendImpl = async () => { throw new Error('SW evicted'); };

    const lock = holdLock();
    await sleep(5); // ensure the foreign holder owns the lock

    // Business arrives. The tab is "killed" right after: we do NOT await
    // anything, we read storage synchronously on the next line.
    capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=R6A', title: 'R6-A' });
    await sleep(30); // sendMessage rejection is async; no lock acquired yet

    const beforeGrant = titles();
    check('record persisted while the lock is still held elsewhere', beforeGrant, ['R6-A']);

    lock.release();
    await lock.granted;
    await sleep(30);
    check('after lock release the record is still there exactly once', titles(), ['R6-A']);
}

// ─── 2. S4 guarantee preserved: clobber during the window is reconciled ────
console.log('\n━━━ R6/S4: concurrent clobber between sync write and lock grant ━━━');
{
    lsStore.delete(QUEUE_KEY);
    sendImpl = async () => { throw new Error('SW evicted'); };

    const lock = holdLock();
    await sleep(5);

    capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=R6B', title: 'R6-B' });
    await sleep(30);
    check('sync write landed', titles(), ['R6-B']);

    // Foreign tab (holding the lock) rewrites the key WITHOUT our record —
    // exactly the S4 clobber. Our reconcile must restore it.
    lsStore.set(QUEUE_KEY, JSON.stringify([
        { business: { googleMapsUrl: 'https://maps.google.com/?cid=OTHER', title: 'OTHER' }, ts: 1 },
    ]));
    lock.release();
    await lock.granted;
    await sleep(50);

    const after = titles();
    check('clobbered record restored by the lock-protected reconcile', after.includes('R6-B'), true);
    check('foreign entry not erased', after.includes('OTHER'), true);
    check('no duplicate of the restored record', after.filter(t => t === 'R6-B').length, 1);
}

// ─── 3. No duplication when the record survived the window ─────────────────
console.log('\n━━━ R6: record intact at reconcile time is not duplicated ━━━');
{
    lsStore.delete(QUEUE_KEY);
    sendImpl = async () => { throw new Error('SW evicted'); };

    capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=R6C', title: 'R6-C' });
    await sleep(60); // full path: sync write + reconcile, uncontended

    check('exactly one copy after an uncontended append', titles(), ['R6-C']);
    check('lock was still requested (S4 cross-tab safety kept)',
        locksMock.requestLog.includes(LOCK_NAME), true);
}

// ─── 4. Fallback: no navigator.locks ⇒ still durable, nothing throws ───────
console.log('\n━━━ R6: fallback without navigator.locks ━━━');
{
    lsStore.delete(QUEUE_KEY);
    sendImpl = async () => { throw new Error('SW evicted'); };
    const savedNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });

    let threw = null;
    try {
        capturedHandleNewBusiness({ googleMapsUrl: 'https://maps.google.com/?cid=R6D', title: 'R6-D' });
        await sleep(40);
    } catch (err) { threw = err?.message || String(err); }

    check('no throw without navigator.locks', threw, null);
    check('record persisted in fallback mode', titles(), ['R6-D']);

    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: savedNavigator });
}

// ─── 5. Structural pin: the sync write precedes the lock in the source ─────
console.log('\n━━━ R6: source-level ordering pin ━━━');
{
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(resolve(root, 'content/gmb/index.js'), 'utf8');
    const fnStart = src.indexOf('function _appendPendingBusiness');
    const fnBody = src.slice(fnStart, src.indexOf('\n}', fnStart));
    const stripped = fnBody.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    const writeIdx = stripped.indexOf('_writePendingBusinesses');
    const lockIdx = stripped.indexOf('_withQueueLock');

    check('_appendPendingBusiness writes before taking the lock',
        writeIdx !== -1 && lockIdx !== -1 && writeIdx < lockIdx, true);
}

clearTimeout(watchdog);
console.log(`\n${'─'.repeat(60)}`);
console.log(`R6 append sync durability: ${passed} passed, ${failed} failed`);
// Explicit exit: importing the real content script leaves its polling timers
// armed, so node would never drain the event loop on its own (same as
// run-s4-cross-tab-queue-lock-node.mjs).
process.exit(failed === 0 ? 0 : 1);

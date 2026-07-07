/**
 * BUG-4 residuo #4.4 — a throwing patch-function must surface the REAL error,
 * NOT a masked AbortError, and must NOT be retried.
 *
 * Run: node tests/run-patch-fn-throw-bug4-node.mjs
 *
 * MECHANISM: updateBusinessMerge(key, fn) computes `patch = fn(base)` INSIDE the
 * readwrite transaction's `getReq.onsuccess` handler (lib/db.js
 * _updateBusinessMergeOnce). Per the IndexedDB spec, if an event handler throws
 * an uncaught exception the transaction is aborted with a freshly-created
 * `AbortError` (Chrome sets transaction.error = AbortError, NOT the thrown
 * error). `AbortError` is in db.js's TRANSIENT_DB_ERRORS set, so the retry
 * wrapper treats it as transient and re-runs the whole get+patch up to
 * MAX_SAVE_ATTEMPTS(=3) times — each re-run throws again — then propagates a
 * generic AbortError. The real bug (message + stack of the patch-fn throw) is
 * LOST, and 3 attempts are burned on a non-transient logic error.
 *
 * FIX (lib/db.js): try/catch around ONLY the patch computation; on throw reject
 * with the REAL error and abort the tx — a throwing patch is a logic error, not
 * a transient IDB fault, so it fast-fails (1 attempt) with the true diagnosis.
 *
 * FIDELITY NOTE: the fake IndexedDB below models Chrome's real
 * onsuccess-throw→AbortError semantics (transaction.error := AbortError). The
 * bug4 race runner's fake simplifies this (it preserves the thrown error), which
 * is why THIS dedicated runner is needed to reproduce the masking faithfully.
 *
 * RED (pre-fix): rejects with AbortError after 3 patch-fn calls.
 * GREEN (post-fix): rejects with the real 'boom' error after exactly 1 call.
 */

// ─── Chrome-faithful fake IndexedDB (subset used by lib/db.js) ───────────────
function clone(v) { return v === undefined ? undefined : structuredClone(v); }
function abortError() { return Object.assign(new DOMException('aborted by throwing handler', 'AbortError')); }

class FakeRequest { constructor() { this.onsuccess = null; this.onerror = null; this.result = undefined; this.error = null; } }
function nameSet() { const s = new Set(); return { contains: (n) => s.has(n), add: (n) => s.add(n) }; }

class FakeObjectStore {
    constructor(name, dataMap, keyPath, tx, indexNames) {
        this.name = name; this._data = dataMap; this.keyPath = keyPath; this._tx = tx;
        this.indexNames = indexNames || nameSet();
    }
    createIndex(name) { this.indexNames.add(name); return {}; }
    get(key) {
        const req = new FakeRequest();
        this._tx._enqueue(() => { req.result = clone(this._data.get(key)); if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
    }
    put(value) {
        const req = new FakeRequest();
        this._tx._enqueue(() => {
            const k = value[this.keyPath];
            this._data.set(k, clone(value));
            req.result = k;
            if (req.onsuccess) req.onsuccess({ target: req });
        });
        return req;
    }
    getAll() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = [...this._data.values()].map(clone); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    delete(key) { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.delete(key); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    clear() { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.clear(); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    openCursor() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = null; if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
}

class FakeTransaction {
    constructor(db, mode) { this.db = db; this.mode = mode; this.error = null; this.oncomplete = null; this.onerror = null; this.onabort = null; this._queue = []; this._finished = false; }
    objectStore(name) { return new FakeObjectStore(name, this.db._stores.get(name), this.db._keyPaths.get(name), this, this.db._indexNames.get(name)); }
    abort() { this._abortWith(abortError()); }
    _enqueue(task) { this._queue.push(task); }
    _abortWith(err) {
        if (this._finished) return;
        this._finished = true;
        this.error = err;
        if (this.onabort) this.onabort({ target: this });
        this.db._releaseLock();
    }
    _run() {
        const step = () => {
            if (this._finished) return;
            if (this._queue.length === 0) {
                this._finished = true;
                if (this.oncomplete) this.oncomplete({ target: this });
                this.db._releaseLock();
                return;
            }
            const task = this._queue.shift();
            try { task(); }
            catch {
                // CHROME FIDELITY: a throw inside an event handler aborts the tx
                // with a freshly-created AbortError — the thrown error does NOT
                // become transaction.error. This is what masks the real error.
                if (this._finished) return;
                this._finished = true;
                this.error = abortError();
                if (this.onabort) this.onabort({ target: this });
                this.db._releaseLock();
                return;
            }
            queueMicrotask(step);
        };
        queueMicrotask(step);
    }
}

class FakeDB {
    constructor(name) {
        this.name = name; this._stores = new Map(); this._keyPaths = new Map(); this._indexNames = new Map();
        this.objectStoreNames = nameSet(); this._txQueue = []; this._lockHeld = false; this.rwTxCount = 0;
    }
    createObjectStore(name, { keyPath } = {}) {
        this._stores.set(name, new Map()); this._keyPaths.set(name, keyPath); this._indexNames.set(name, nameSet());
        this.objectStoreNames.add(name);
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), keyPath, upgradeTx, this._indexNames.get(name));
    }
    _storeForUpgrade(name) {
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), upgradeTx, this._indexNames.get(name));
    }
    transaction(_names, mode = 'readonly') { if (mode === 'readwrite') this.rwTxCount++; const tx = new FakeTransaction(this, mode); this._txQueue.push(tx); this._pump(); return tx; }
    _pump() { if (this._lockHeld) return; const tx = this._txQueue.shift(); if (!tx) return; this._lockHeld = true; tx._run(); }
    _releaseLock() { this._lockHeld = false; queueMicrotask(() => this._pump()); }
}

const fakeIndexedDB = {
    _dbs: new Map(),
    open(name, version) {
        const req = new FakeRequest();
        let db = this._dbs.get(name);
        const isNew = !db;
        if (isNew) { db = new FakeDB(name); this._dbs.set(name, db); }
        queueMicrotask(() => {
            if (isNew && req.onupgradeneeded) {
                const upgradeTx = { objectStore: (n) => db._storeForUpgrade(n) };
                req.onupgradeneeded({ target: { result: db, transaction: upgradeTx }, oldVersion: 0, newVersion: version });
            }
            queueMicrotask(() => { req.result = db; if (req.onsuccess) req.onsuccess({ target: req }); });
        });
        return req;
    }
};

// ─── globals db.js needs, installed BEFORE importing it ──────────────────────
const _chromeStore = {};
globalThis.indexedDB = fakeIndexedDB;
globalThis.chrome = {
    storage: {
        local: { get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }), set: async (obj) => { Object.assign(_chromeStore, obj); } },
        session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { sendMessage: () => {}, lastError: null },
};

const db = await import('../lib/db.js');
const dbInstance = db.default;
const { getCanonicalDbKey } = await import('../lib/urlNormalizer.js');

let passed = 0, failed = 0;
function ok(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
async function safe(fn) { try { return { v: await fn(), err: null }; } catch (e) { return { v: undefined, err: e }; } }

console.log('\n━━━ BUG-4 #4.4 — throwing patch-fn surfaces the real error, no retry ━━━\n');

await dbInstance.init();
const raw = 'https://www.google.com/maps/place/PatchThrow/@45.4,9.2,17z';
const key = getCanonicalDbKey(raw);
await db.saveBusiness({ googleMapsUrl: raw, title: 'Trattoria', emailScraped: false });

// A patch-function that throws a distinctive, non-transient logic error.
let calls = 0;
const throwingPatch = () => { calls++; throw new Error('boom: patch logic error'); };

const { err } = await safe(() => db.updateBusinessMerge(key, throwingPatch));

ok('updateBusinessMerge REJECTS when the patch-function throws', !!err, 'expected a rejection');
ok('the rejected error is the REAL error (message contains "boom"), NOT a masked AbortError',
    !!err && /boom/.test(err.message || '') && err.name !== 'AbortError',
    `got name=${err?.name} message=${JSON.stringify(err?.message)}`);
ok('the patch-function is called EXACTLY ONCE (a logic error is not a transient fault → no 3 retries)',
    calls === 1, `patch fn called ${calls} time(s)`);

// The record must be untouched — a throwing patch writes nothing.
const after = await db.getBusiness(key);
ok('the record is left UNCHANGED (no partial write from the aborted tx)',
    after && after.title === 'Trattoria' && after.email === undefined,
    `after=${JSON.stringify(after)}`);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed === 0 ? 0 : 1);

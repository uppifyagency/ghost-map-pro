/**
 * BUG-6 residuo #6.2 — regression-gate the REAL exportData() contract.
 *
 * Run: node tests/run-exportdata-count-bug6-node.mjs
 *
 * WHY THIS EXISTS: run-out-of-radius-count-bug6-node.mjs enters through the pure
 * port `selectExportRows` and cross-checks generateCSV, but it NEVER calls
 * exportData() — the exact function where the bug lived
 * (`count: businesses.length`, the PRE-filter total). A rollback of just that
 * one line would keep the whole suite green. This runner closes that gap: it
 * seeds a REAL lib/db.js (backed by a self-contained fake IndexedDB) with a mix
 * of in-/out-of-radius rows and drives the REAL exportData(), asserting the
 * returned `count` equals the POST-filter rows and `discarded` equals the drop
 * count.
 *
 * RED (if `count: businesses.length` is reintroduced): count would be the
 *   pre-filter total (3) instead of the emitted 2 → fails here.
 *
 * LAST-SYNCED: 2026-07-07 with background/data-exporter.js exportData +
 *   selectExportRows.
 */

// ─── Self-contained fake IndexedDB (subset used by lib/db.js) ────────────────
function clone(v) { return v === undefined ? undefined : structuredClone(v); }
class FakeRequest { constructor() { this.onsuccess = null; this.onerror = null; this.result = undefined; this.error = null; } }
function nameSet() { const s = new Set(); return { contains: (n) => s.has(n), add: (n) => s.add(n) }; }
class FakeObjectStore {
    constructor(name, dataMap, keyPath, tx, indexNames) { this.name = name; this._data = dataMap; this.keyPath = keyPath; this._tx = tx; this.indexNames = indexNames || nameSet(); }
    createIndex(name) { this.indexNames.add(name); return {}; }
    get(key) { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = clone(this._data.get(key)); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    put(value) { const req = new FakeRequest(); this._tx._enqueue(() => { const k = value[this.keyPath]; this._data.set(k, clone(value)); req.result = k; if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    getAll() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = [...this._data.values()].map(clone); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    delete(key) { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.delete(key); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    clear() { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.clear(); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    openCursor() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = null; if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
}
class FakeTransaction {
    constructor(db, mode) { this.db = db; this.mode = mode; this.error = null; this.oncomplete = null; this.onerror = null; this.onabort = null; this._queue = []; this._finished = false; }
    objectStore(name) { return new FakeObjectStore(name, this.db._stores.get(name), this.db._keyPaths.get(name), this, this.db._indexNames.get(name)); }
    _enqueue(task) { this._queue.push(task); }
    _run() {
        const step = () => {
            if (this._finished) return;
            if (this._queue.length === 0) { this._finished = true; if (this.oncomplete) this.oncomplete({ target: this }); this.db._releaseLock(); return; }
            const task = this._queue.shift();
            try { task(); } catch (e) { this._finished = true; this.error = e; if (this.onabort) this.onabort({ target: this }); this.db._releaseLock(); return; }
            queueMicrotask(step);
        };
        queueMicrotask(step);
    }
}
class FakeDB {
    constructor(name) { this.name = name; this._stores = new Map(); this._keyPaths = new Map(); this._indexNames = new Map(); this.objectStoreNames = nameSet(); this._txQueue = []; this._lockHeld = false; }
    createObjectStore(name, { keyPath } = {}) { this._stores.set(name, new Map()); this._keyPaths.set(name, keyPath); this._indexNames.set(name, nameSet()); this.objectStoreNames.add(name); const upgradeTx = { _enqueue: (t) => queueMicrotask(t) }; return new FakeObjectStore(name, this._stores.get(name), keyPath, upgradeTx, this._indexNames.get(name)); }
    _storeForUpgrade(name) { const upgradeTx = { _enqueue: (t) => queueMicrotask(t) }; return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), upgradeTx, this._indexNames.get(name)); }
    transaction(_names, mode = 'readonly') { const tx = new FakeTransaction(this, mode); this._txQueue.push(tx); this._pump(); return tx; }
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
            if (isNew && req.onupgradeneeded) { const upgradeTx = { objectStore: (n) => db._storeForUpgrade(n) }; req.onupgradeneeded({ target: { result: db, transaction: upgradeTx }, oldVersion: 0, newVersion: version }); }
            queueMicrotask(() => { req.result = db; if (req.onsuccess) req.onsuccess({ target: req }); });
        });
        return req;
    }
};

// ─── globals db.js + data-exporter.js need, installed BEFORE importing them ──
const _chromeStore = {};
globalThis.indexedDB = fakeIndexedDB;
globalThis.chrome = {
    storage: {
        local: { get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }), set: async (obj) => { Object.assign(_chromeStore, obj); } },
        session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { sendMessage: () => {}, lastError: null, getManifest: () => ({ version: '9.0.1' }), id: 'test' },
};

// data-exporter's getBusinesses and our seeder MUST resolve the same db.js
// instance → both read/write the one fake store.
const db = await import('../lib/db.js');
const { exportData } = await import('../background/data-exporter.js');

let passed = 0, failed = 0;
function ok(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

console.log('\n━━━ BUG-6 #6.2 — exportData() count/discarded contract (real DB) ━━━\n');

// Shared search context: Salerno, 10 km radius (same fixtures as the sibling test).
const CENTER = { searchCenterLat: 40.68, searchCenterLon: 14.77, searchRadiusKm: 10 };
await db.saveBusiness({ googleMapsUrl: 'https://www.google.com/maps/place/in-radius',  title: 'IN',  latitude: 40.69, longitude: 14.78, ...CENTER }); // ~1.4 km → KEPT
await db.saveBusiness({ googleMapsUrl: 'https://www.google.com/maps/place/out-radius', title: 'OUT', latitude: 40.44, longitude: 15.23, ...CENTER }); // ~54 km → DROPPED
await db.saveBusiness({ googleMapsUrl: 'https://www.google.com/maps/place/no-coords',  title: 'NC',  ...CENTER });                                    // no coords → KEPT (P7)

const total = (await db.getBusinesses()).length;
const result = await exportData();

ok('exportData status is success', result.status === 'success', `status=${result.status}`);
ok('seeded 3 businesses (pre-filter total)', total === 3, `total=${total}`);
// THE REGRESSION GATE: count must be the POST-filter emitted rows (2), NOT the
// pre-filter businesses.length (3). This is the exact line BUG-6 fixed.
ok('exportData.count is the POST-filter row count (2), NOT businesses.length (3)',
    result.count === 2, `count=${result.count} (a rollback to businesses.length gives 3)`);
ok('exportData.count differs from the pre-filter total — proves the old count was a lie',
    result.count !== total);
ok('exportData.discarded reports the out-of-radius drop count (1)',
    result.discarded === 1, `discarded=${result.discarded}`);
// count matches the real CSV data rows exactly (end-to-end truthfulness).
const csvRows = result.csv.split('\n').slice(1).filter(l => l.length > 0).length;
ok('exportData.count equals the actual CSV data-row count', result.count === csvRows,
    `count=${result.count} vs csvRows=${csvRows}`);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed === 0 ? 0 : 1);

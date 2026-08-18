/**
 * S5 — `_openDatabase` senza `onblocked` / `onversionchange`.
 *
 * Run: node tests/run-s5-open-blocked-versionchange-node.mjs
 *
 * MECHANISM (ATOMIC_DATAFLOW_MAP §3, finding S5):
 *   lib/db.js `_openDatabase` wires only onsuccess/onerror/onupgradeneeded on
 *   `indexedDB.open(name, version)`. Two holes:
 *
 *   1. NO `request.onblocked`: if another context holds a connection at an
 *      older version, the upgrade blocks and NO success/error ever fires — the
 *      open promise pends FOREVER → `initPromise` pends forever → every SW
 *      action answers `init_pending` indefinitely (silent, undiagnosable).
 *
 *   2. NO `db.onversionchange` on the opened connection: when ANOTHER context
 *      requests an upgrade or a deleteDatabase (factoryReset in
 *      background/index.js:2661 deletes the very names this connection holds
 *      open), this connection never closes → the OTHER side gets BLOCKED.
 *
 * FIX (lib/db.js `_openDatabase`):
 *   • onblocked → log + grace timer (`blockedGraceMs`, default 3000ms); if the
 *     block hasn't cleared by then, REJECT with a diagnostic `DB_OPEN_BLOCKED`
 *     error (name `DbOpenBlockedError`, message contains "upgrade" so the
 *     existing B8-2 surfacing path picks it up). `init()` already clears
 *     `initPromise` on error, so the next `init()` call retries the open.
 *   • onupgradeneeded cancels the grace timer — the block cleared and the
 *     (possibly slow, legitimate) migration is progressing; the watchdog must
 *     NEVER kill a live upgrade.
 *   • a LATE onsuccess after the blocked-reject closes the zombie connection
 *     (it would otherwise hold the old version open and block the NEXT try).
 *   • onversionchange → close the connection + invalidate the singleton cache
 *     (this.db / this.initPromise, guarded on `this.db === db`, run now AND at
 *     setTimeout(0) to cover the init()-assignment microtask window) so the
 *     next DB access transparently reopens at the new version.
 *
 * RED (pre-fix):  case 1 times out (open promise pends forever on blocked);
 *                 cases 4-6 fail (no onversionchange handler attached).
 * GREEN (post-fix): all cases pass.
 *
 * Exercises the REAL lib/db.js against a self-contained scriptable fake
 * indexedDB (repo convention — see run-fullput-race-bug4-node.mjs; no
 * external fake-indexeddb dependency).
 */

// ─────────────────────────────────────────────────────────────────────────────
// Scriptable fake indexedDB: each open() consumes the next driver function,
// which fires events on the request on its own schedule.
// ─────────────────────────────────────────────────────────────────────────────

/** Minimal IDBDatabase fake with a working businesses store (put/get). */
class FakeConn {
    constructor(name) {
        this.name = name;
        this.closed = false;
        this.onversionchange = null;
        this._data = new Map();
        this.objectStoreNames = { contains: () => true };
    }
    close() { this.closed = true; }
    transaction(_storeNames, _mode) {
        if (this.closed) {
            const e = new Error('The database connection is closing.');
            e.name = 'InvalidStateError';
            throw e;
        }
        const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
        const complete = () => queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete({ target: tx }); });
        tx.objectStore = () => ({
            put: (v) => {
                const req = { onsuccess: null, onerror: null, result: undefined };
                queueMicrotask(() => {
                    this._data.set(v.googleMapsUrl, structuredClone(v));
                    req.result = v.googleMapsUrl;
                    if (req.onsuccess) req.onsuccess({ target: req });
                    complete();
                });
                return req;
            },
            get: (k) => {
                const req = { onsuccess: null, onerror: null, result: undefined };
                queueMicrotask(() => {
                    req.result = structuredClone(this._data.get(k));
                    if (req.onsuccess) req.onsuccess({ target: req });
                    complete();
                });
                return req;
            },
        });
        return tx;
    }
}

const openCalls = [];   // { name, version, req }
const openScript = [];  // driver fns, consumed FIFO, one per open()

globalThis.indexedDB = {
    open(name, version) {
        const req = {
            onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null,
            result: undefined, error: null,
        };
        openCalls.push({ name, version, req });
        const driver = openScript.shift();
        if (driver) queueMicrotask(() => driver(req));
        return req;
    },
};

const _chromeStore = { dbId: 's5test01' };
const _sessionStore = {};
globalThis.chrome = {
    storage: {
        local: {
            get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }),
            set: async (obj) => { Object.assign(_chromeStore, obj); },
        },
        session: {
            get: async () => ({ ..._sessionStore }),
            set: async (obj) => { Object.assign(_sessionStore, obj); },
        },
    },
    runtime: { sendMessage: async () => {}, lastError: null },
};

// ─── import REAL production module ───────────────────────────────────────────
const db = await import('../lib/db.js');
const dbInstance = db.default;

// ─── tiny assert harness (repo convention) ───────────────────────────────────
let passed = 0, failed = 0;
function ok(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
async function safe(fn) { try { return { v: await fn(), err: null }; } catch (e) { return { v: undefined, err: e }; } }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PENDING = Symbol('pending');
/** Resolves PENDING if `p` hasn't settled within ms (leak-free race). */
function settledWithin(p, ms) {
    return Promise.race([p.then(v => ({ v, err: null }), e => ({ v: undefined, err: e })), sleep(ms).then(() => PENDING)]);
}

console.log('\n━━━ S5 — _openDatabase onblocked / onversionchange ━━━\n');

// Shrink the grace so the runner stays fast. Pre-fix the property is unused
// (harmless); post-fix it drives the blocked-reject timer.
dbInstance.blockedGraceMs = 80;

// ── Case 1 (CORE): open BLOCKED forever → must reject, not pend ──────────────
let case1Req = null;
{
    openScript.push((req) => { case1Req = req; if (req.onblocked) req.onblocked({ target: req }); });
    const outcome = await settledWithin(dbInstance.init(), 1000);
    ok('blocked open SETTLES (pre-fix: initPromise pends forever → init_pending forever)',
        outcome !== PENDING, 'init() still pending 1000ms after onblocked');
    const err = outcome !== PENDING ? outcome.err : null;
    ok('blocked open REJECTS with a diagnostic error', !!err, outcome !== PENDING && !err ? 'resolved instead of rejecting' : '');
    ok('error message carries DB_OPEN_BLOCKED', !!err && /DB_OPEN_BLOCKED/.test(err.message), err ? err.message : '');
    ok('error name is DbOpenBlockedError', !!err && err.name === 'DbOpenBlockedError', err ? err.name : '');
    ok('error message contains "upgrade" (triggers existing B8-2 UI surfacing)',
        !!err && /upgrade/i.test(err.message), err ? err.message : '');
}

// ── Case 2: rejected initPromise is NOT cached → next init() retries ─────────
{
    ok('initPromise reset after blocked-reject (retry possible)', dbInstance.initPromise === null);
    const conn2 = new FakeConn('c2');
    openScript.push((req) => { req.result = conn2; if (req.onsuccess) req.onsuccess({ target: req }); });
    const before = openCalls.length;
    const { v, err } = await safe(() => dbInstance.init());
    ok('second init() re-attempts the open and succeeds', !err && v === conn2, err && err.message);
    ok('retry issued a NEW indexedDB.open call', openCalls.length === before + 1);
    // Normal open path still fully functional end-to-end:
    const { err: saveErr } = await safe(() => db.saveBusiness({ googleMapsUrl: 'https://www.google.com/maps/place/A', title: 'Bar A' }));
    const { v: got } = await safe(() => db.getBusiness('https://www.google.com/maps/place/A'));
    ok('normal open remains functional (saveBusiness/getBusiness round-trip)', !saveErr && got && got.title === 'Bar A', saveErr && saveErr.message);
}

// ── Case 3: LATE onsuccess after blocked-reject → zombie connection closed ───
{
    const zombie = new FakeConn('zombie');
    case1Req.result = zombie;
    if (case1Req.onsuccess) case1Req.onsuccess({ target: case1Req });
    await sleep(0);
    ok('late success after blocked-reject CLOSES the connection (no old-version zombie holding future upgrades)',
        zombie.closed === true, 'zombie connection left open');
    ok('late success does not clobber the live connection cache', dbInstance.db && dbInstance.db.name === 'c2');
}

// ── Case 4: onversionchange handler attached on the live connection ──────────
{
    ok('opened connection has an onversionchange handler (pre-fix: none → factoryReset deleteDatabase stays BLOCKED)',
        typeof dbInstance.db?.onversionchange === 'function');
}

// ── Case 5: versionchange → close + cache invalidation ───────────────────────
{
    const conn = dbInstance.db;
    if (conn && typeof conn.onversionchange === 'function') {
        conn.onversionchange({ target: conn });
    }
    await sleep(5); // let the deferred (setTimeout 0) invalidation pass run
    ok('versionchange closes the connection (unblocks the other context\'s upgrade/delete)',
        !!conn && conn.closed === true);
    ok('versionchange invalidates this.db', dbInstance.db === null);
    ok('versionchange invalidates initPromise (next access reopens, not stale-cached)', dbInstance.initPromise === null);
}

// ── Case 6: next DB access after versionchange transparently REOPENS ─────────
{
    const conn3 = new FakeConn('c3');
    openScript.push((req) => { req.result = conn3; if (req.onsuccess) req.onsuccess({ target: req }); });
    const before = openCalls.length;
    const { err } = await safe(() => db.saveBusiness({ googleMapsUrl: 'https://www.google.com/maps/place/B', title: 'Bar B' }));
    const { v: got } = await safe(() => db.getBusiness('https://www.google.com/maps/place/B'));
    ok('saveBusiness after versionchange reopens at the new version and succeeds',
        !err && openCalls.length === before + 1 && got && got.title === 'Bar B', err && err.message);
}

// ── Case 7: blocked → block CLEARS → upgrade progresses → watchdog must NOT kill it ─
{
    dbInstance.close(); // force a fresh open
    const conn4 = new FakeConn('c4');
    openScript.push((req) => {
        // t=0: blocked (grace timer 80ms arms)
        if (req.onblocked) req.onblocked({ target: req });
        // t=40ms: the other connection closed → upgrade starts (must CANCEL the timer)
        setTimeout(() => {
            if (req.onupgradeneeded) {
                // oldVersion 3 → newVersion 4: MIGRATIONS has no entry 4, so the
                // real migration loop runs zero steps (schema already modeled).
                req.onupgradeneeded({ target: { result: conn4, transaction: { objectStore: () => ({}) } }, oldVersion: 3, newVersion: 4 });
            }
        }, 40);
        // t=160ms (PAST the 80ms grace): slow-but-live migration finishes
        setTimeout(() => { req.result = conn4; if (req.onsuccess) req.onsuccess({ target: req }); }, 160);
    });
    const outcome = await settledWithin(dbInstance.init(), 1000);
    ok('a blocked-then-progressing upgrade RESOLVES even past the grace (watchdog never kills a live migration)',
        outcome !== PENDING && !outcome.err && outcome.v === conn4,
        outcome === PENDING ? 'still pending' : (outcome.err ? outcome.err.message : 'wrong connection'));
}

// ── Case 8: versionchange on a STALE connection never clobbers the live cache ─
{
    const live = dbInstance.db; // c4 from case 7
    const stale = new FakeConn('stale');
    stale.onversionchange = null;
    // Simulate a leftover handler from an older connection firing late: the
    // guarded invalidation (this.db === db) must not touch the live cache.
    // (Reuse the real handler shape by borrowing it from the live conn is not
    // possible — the closure binds `db` — so assert via the live conn instead:)
    ok('live connection from case 7 is cached', live === dbInstance.db && !!live);
    // fire versionchange on the LIVE conn to double-check idempotence…
    if (typeof live.onversionchange === 'function') {
        live.onversionchange({ target: live });
        live.onversionchange({ target: live }); // second fire: must be a no-op, no throw
    }
    await sleep(5);
    ok('double versionchange is idempotent (closed once, cache cleared, no throw)',
        live.closed === true && dbInstance.db === null && dbInstance.initPromise === null);
}

console.log(`\n${failed === 0 ? '✅ PASS' : '❌ FAIL'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

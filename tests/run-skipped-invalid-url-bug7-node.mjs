/**
 * BUG-7 — invalid-URL skip = permanent masked EMPTY.
 *
 * MECHANISM (confirmed by adversarial review, post-BUG-4):
 *   background/index.js addJobsInBatches marks every business whose website is
 *   structurally un-scrapable (social/marketplace domain, no host dot, non-http;
 *   see email-scraper-v2.isValidScrapableUrl) as
 *       { emailScraped: true, scrapedFrom: 'skipped_invalid_url' }
 *   via updateBusinessMerge. `emailScraped:true` correctly removes it from
 *   getBusinessesForEmailScraping's candidate set (`website && !emailScraped`)
 *   so it never loops — BUT the marker set NO scrapedAt and nothing the export
 *   understood, so the CSV lied twice:
 *     (1) Scrape Status → deriveScrapeStatus returned 'no_email' (implying we
 *         fetched the site and found none) — we NEVER fetched it.
 *     (2) "Scraped At" → empty, so the row looked never-processed.
 *   Net: a permanent, masked empty that is indistinguishable from a genuine
 *   "scraped, found nothing" row.
 *
 * FIX (Approach A — explicit honest status + timestamp):
 *   - lib/businessUpdates.js: SKIPPED_INVALID_URL constant + buildInvalidUrlSkipUpdate()
 *     which stamps { emailScraped:true, scrapedFrom:SKIPPED_INVALID_URL, scrapedAt:Date.now() }.
 *   - background/index.js: the skip loop uses buildInvalidUrlSkipUpdate().
 *   - background/data-exporter.js deriveScrapeStatus: a row marked
 *     SKIPPED_INVALID_URL (and with no usable email) exports the distinct,
 *     truthful status 'skipped_invalid_url' — never 'no_email'/'success'.
 *
 * This runner exercises the REAL production helpers + generateCSV + the REAL
 * lib/db.js getBusinessesForEmailScraping (against a self-contained fake
 * IndexedDB with a working cursor), so it pins actual behavior.
 *
 * RED (pre-fix): buildInvalidUrlSkipUpdate is not exported (import → undefined →
 *   the (b) cases throw/fail) and deriveScrapeStatus returns 'no_email' for a
 *   skipped row → the (a)/(c) status cases fail.
 * GREEN (post-fix): all cases pass.
 *
 * Run: node tests/run-skipped-invalid-url-bug7-node.mjs
 * Auto-discovered by tests/run-all-node.mjs.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Self-contained fake IndexedDB (subset used by lib/db.js), with a WORKING
// readonly cursor so getBusinessesForEmailScraping's real cursor scan runs.
// Readwrite txs are serialized like the IDB spec (one at a time); requests
// created inside an onsuccess handler join the SAME transaction.
// ─────────────────────────────────────────────────────────────────────────────
function clone(v) { return v === undefined ? undefined : structuredClone(v); }

class FakeRequest { constructor() { this.onsuccess = null; this.onerror = null; this.result = undefined; this.error = null; } }

function nameSet() {
    const s = new Set();
    return { contains: (n) => s.has(n), add: (n) => s.add(n) };
}

class FakeObjectStore {
    constructor(name, dataMap, keyPath, tx, indexNames) {
        this.name = name; this._data = dataMap; this.keyPath = keyPath; this._tx = tx;
        this.indexNames = indexNames || nameSet();
    }
    createIndex(name) { this.indexNames.add(name); return {}; }
    index() { throw new Error('index() not modeled — getBusinessesForEmailScraping uses openCursor'); }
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
    getAll() {
        const req = new FakeRequest();
        this._tx._enqueue(() => { req.result = [...this._data.values()].map(clone); if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
    }
    openCursor() {
        // Snapshot entries at cursor-open time; each continue() yields the next.
        const req = new FakeRequest();
        const entries = [...this._data.entries()];
        let idx = 0;
        const step = () => {
            this._tx._enqueue(() => {
                if (idx >= entries.length) {
                    req.result = null;
                    if (req.onsuccess) req.onsuccess({ target: req });
                    return;
                }
                const [key, value] = entries[idx++];
                req.result = { key, value: clone(value), continue: () => step() };
                if (req.onsuccess) req.onsuccess({ target: req });
            });
        };
        step();
        return req;
    }
}

class FakeTransaction {
    constructor(db, mode) {
        this.db = db; this.mode = mode; this.error = null;
        this.oncomplete = null; this.onerror = null; this.onabort = null;
        this._queue = []; this._finished = false;
    }
    objectStore(name) {
        return new FakeObjectStore(name, this.db._stores.get(name), this.db._keyPaths.get(name), this, this.db._indexNames.get(name));
    }
    _enqueue(task) { this._queue.push(task); }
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
            catch (e) {
                this._finished = true; this.error = e;
                if (this.onabort) this.onabort({ target: this });
                this.db._releaseLock();
                return;
            }
            queueMicrotask(step); // let onsuccess handlers enqueue follow-ups first
        };
        queueMicrotask(step);
    }
}

class FakeDB {
    constructor(name) {
        this.name = name;
        this._stores = new Map();
        this._keyPaths = new Map();
        this._indexNames = new Map();
        this.objectStoreNames = nameSet();
        this._txQueue = [];
        this._lockHeld = false;
    }
    createObjectStore(name, { keyPath } = {}) {
        this._stores.set(name, new Map());
        this._keyPaths.set(name, keyPath);
        this._indexNames.set(name, nameSet());
        this.objectStoreNames.add(name);
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), keyPath, upgradeTx, this._indexNames.get(name));
    }
    _storeForUpgrade(name) {
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), upgradeTx, this._indexNames.get(name));
    }
    transaction(_names, mode = 'readonly') {
        const tx = new FakeTransaction(this, mode);
        this._txQueue.push(tx);
        this._pump();
        return tx;
    }
    _pump() {
        if (this._lockHeld) return;
        const tx = this._txQueue.shift();
        if (!tx) return;
        this._lockHeld = true;
        tx._run();
    }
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
globalThis.IDBKeyRange = { only: (v) => ({ _only: v }) }; // defensive; not exercised here
globalThis.chrome = {
    storage: {
        local: {
            get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }),
            set: async (obj) => { Object.assign(_chromeStore, obj); },
        },
        session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { sendMessage: () => {}, lastError: null },
};

// ─── source-pin helpers (BUG-7 #7.2) ────────────────────────────────────────
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ─── import REAL production modules ──────────────────────────────────────────
const { buildInvalidUrlSkipUpdate, SKIPPED_INVALID_URL } = await import('../lib/businessUpdates.js');
const { generateCSV, deriveScrapeStatus } = await import('../background/data-exporter.js');
const db = await import('../lib/db.js');
const { getCanonicalDbKey } = await import('../lib/urlNormalizer.js');

// ─── tiny assert harness ─────────────────────────────────────────────────────
let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    if (actual === expected) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`); }
};
const ok = (label, cond, hint = '') => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}${hint ? ' — ' + hint : ''}`); }
};

// Column extractor from the REAL generateCSV output (no embedded commas in the
// early columns for these fixtures → naive split is column-accurate).
function cellsFor(business) {
    const csv = generateCSV([business]);
    const [headerLine, rowLine] = csv.split('\n');
    const headers = headerLine.split(',');
    const cells = rowLine.split(',');
    const at = (name) => cells[headers.indexOf(name)];
    return { email: at('Email'), status: at('Scrape Status'), scrapedAt: at('Scraped At') };
}

// Resilient so the RED run (pre-fix, before the export exists) still executes
// the deriveScrapeStatus / CSV assertions instead of crashing at import — this
// makes the RED demonstrate BOTH the missing-scrapedAt gap AND the 'no_email'
// lie, not just the absent export. The fallback mirrors the PRE-fix marker
// shape (no scrapedAt), so those assertions correctly fail on old code.
const MARKER = SKIPPED_INVALID_URL || 'skipped_invalid_url';
const makeSkipMarker = () => (typeof buildInvalidUrlSkipUpdate === 'function')
    ? buildInvalidUrlSkipUpdate()
    : { emailScraped: true, scrapedFrom: MARKER }; // pre-fix shape (no scrapedAt)

// A row exactly as the production skip path now stamps it.
const skipMarker = makeSkipMarker();
const skippedRow = { title: 'Solo Facebook', website: 'https://facebook.com/xyz', ...skipMarker };

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 (b): the skip marker stamps an HONEST "when" (scrapedAt) ===');
ok('buildInvalidUrlSkipUpdate() is exported and callable', typeof buildInvalidUrlSkipUpdate === 'function');
ok('marker sets a finite numeric scrapedAt (export no longer lies about "when")',
    Number.isFinite(skipMarker.scrapedAt) && skipMarker.scrapedAt > 0,
    `scrapedAt=${JSON.stringify(skipMarker.scrapedAt)}`);
eq('marker keeps emailScraped:true (record exits the scraping queue → no loop)', skipMarker.emailScraped, true);
eq('marker carries the shared explicit reason', skipMarker.scrapedFrom, MARKER);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 (a): Scrape Status is truthful — NOT "success", NOT the "no_email" lie ===');
{
    const st = deriveScrapeStatus(skippedRow, '');
    eq('deriveScrapeStatus → distinct honest "skipped_invalid_url"', st, 'skipped_invalid_url');
    ok('status is NOT "success" (we never found an email)', st !== 'success');
    ok('status is NOT "no_email" (we never even fetched the site)', st !== 'no_email');
}
{
    const r = cellsFor(skippedRow);
    eq('CSV Email cell empty (no email was ever scraped)', r.email, '');
    eq('CSV Scrape Status = skipped_invalid_url', r.status, 'skipped_invalid_url');
    ok('CSV "Scraped At" is populated (an ISO timestamp, not empty)',
        typeof r.scrapedAt === 'string' && r.scrapedAt.includes('T') && r.scrapedAt.length >= 20,
        `scrapedAt cell = ${JSON.stringify(r.scrapedAt)}`);
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 (c-1): distinguishable from a REAL success and from genuine no_email ===');
{
    const realSuccess = { title: 'Bar', website: 'https://bar.it', email: 'info@bar.it', emailScraped: true, scrapedFrom: 'homepage', scrapedAt: Date.now() };
    const genuineNoEmail = { title: 'Noemail', website: 'https://x.it', email: '', emailScraped: true, scrapedFrom: 'homepage', scrapedAt: Date.now() };
    const skipStatus = deriveScrapeStatus(skippedRow, '');
    eq('real success → success', deriveScrapeStatus(realSuccess, 'info@bar.it'), 'success');
    eq('genuine scraped-no-email → no_email', deriveScrapeStatus(genuineNoEmail, ''), 'no_email');
    ok('skip status differs from real success', skipStatus !== 'success');
    ok('skip status differs from genuine no_email', skipStatus !== 'no_email');
}

// BUG-5 invariant preserved: a usable email in the (post-clean) cell still wins,
// so status can never claim empty while the Email cell is full — even if the row
// also happens to carry the skip marker (defensive ordering).
{
    const skipButHasEmail = { ...skippedRow, email: 'info@realbar.it' };
    eq('skip marker + usable email → success (coherent with a non-empty Email cell)',
        deriveScrapeStatus(skipButHasEmail, 'info@realbar.it'), 'success');
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 (c-2): a skipped row is EXCLUDED from the real getBusinessesForEmailScraping queue ===');
await db.default.init();
{
    // Seed one still-pending valid target and one skipped row through real db.js.
    const validRaw = 'https://www.google.com/maps/place/Pending/@45.4,9.2,17z';
    const skipRaw = 'https://www.google.com/maps/place/Skipped/@45.5,9.3,17z';
    await db.saveBusiness({ googleMapsUrl: validRaw, title: 'Pending', website: 'https://pending.it', emailScraped: false });
    await db.saveBusiness({ googleMapsUrl: skipRaw, title: 'Skipped', website: 'https://facebook.com/xyz', ...makeSkipMarker() });

    const candidates = await db.getBusinessesForEmailScraping();
    const keys = candidates.map(b => b.googleMapsUrl);
    ok('pending valid-URL business IS a scraping candidate', keys.includes(getCanonicalDbKey(validRaw)) || keys.includes(validRaw),
        `candidates=${JSON.stringify(keys)}`);
    ok('skipped invalid-URL business is NOT re-queued (emailScraped:true excludes it → no loop)',
        !keys.includes(getCanonicalDbKey(skipRaw)) && !keys.includes(skipRaw),
        `candidates=${JSON.stringify(keys)}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// BUG-7 #7.1: the "Retry Failed" ACTION must NOT re-list a skipped-invalid-URL
// row. The COUNT path (getFailedBusinessesFromDB, index.js) already excludes it,
// but the ACTION calls db.getFailedBusinesses() (lib/db.js) whose filter did NOT
// — so retry reset {emailScraped:false, scrapeError:null}, re-queued a fetch on a
// structurally un-scrapable host, and the final save overwrote scrapedFrom,
// DESTROYING the honest 'skipped_invalid_url' label. This pins the real DB method.
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 #7.1: db.getFailedBusinesses() excludes skipped-invalid-URL rows (retry action) ===');
{
    const genuineRaw = 'https://www.google.com/maps/place/GenuineFail/@45.6,9.4,17z';
    const skip2Raw = 'https://www.google.com/maps/place/Skipped2/@45.7,9.5,17z';
    // Genuine failure: fetched, errored, no email → MUST remain retryable.
    await db.saveBusiness({ googleMapsUrl: genuineRaw, title: 'GenuineFail', website: 'https://genuine.it', emailScraped: true, email: '', scrapeError: 'timeout' });
    // Skipped invalid URL: never fetched → MUST NOT be a retry target.
    await db.saveBusiness({ googleMapsUrl: skip2Raw, title: 'Skipped2', website: 'https://instagram.com/xyz', ...makeSkipMarker() });

    const failed = await db.getFailedBusinesses();
    const failedKeys = failed.map(b => b.googleMapsUrl);
    const has = (raw) => failedKeys.includes(getCanonicalDbKey(raw)) || failedKeys.includes(raw);

    ok('genuine scrape failure IS a retry target (still listed)', has(genuineRaw),
        `failed=${JSON.stringify(failedKeys)}`);
    ok('skipped-invalid-URL row is NOT a retry target (honest label preserved)', !has(skip2Raw),
        `failed=${JSON.stringify(failedKeys)}`);
    ok('the earlier skipped row is excluded too (no un-scrapable host re-fetched)',
        !has('https://www.google.com/maps/place/Skipped/@45.5,9.3,17z'),
        `failed=${JSON.stringify(failedKeys)}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// BUG-7 #7.2: SOURCE-PIN — the producer's invalid-target loop must persist the
// skip via the single-source helper buildInvalidUrlSkipUpdate(), NOT an inline
// literal that could silently drift (e.g. drop scrapedAt, re-introducing the
// "when" lie). Reverting index.js:1852 to an inline shape must break this test.
// ─────────────────────────────────────────────────────────────────────────────
console.log('\n=== BUG-7 #7.2: producer persists the skip via buildInvalidUrlSkipUpdate() (source pin) ===');
{
    const src = readFileSync(resolve(repoRoot, 'background/index.js'), 'utf-8');
    ok('index.js calls buildInvalidUrlSkipUpdate() (not an inline marker literal)',
        /updateBusinessMerge\([^)]*buildInvalidUrlSkipUpdate\(\)/.test(src) ||
        src.includes('buildInvalidUrlSkipUpdate()'),
        'producer must route the skip through the shared builder');
    // Negative pin: the producer must not hand-roll the marker inline (which is
    // how the "when" lie crept in pre-fix). Allow the constant/import; forbid an
    // inline object literal that sets scrapedFrom to the skip marker directly.
    ok('producer does NOT inline a { scrapedFrom: <skip> } object literal',
        !/\{\s*emailScraped\s*:\s*true\s*,\s*scrapedFrom\s*:\s*(SKIPPED_INVALID_URL|['"]skipped_invalid_url['"])/.test(src),
        'skip marker must come from buildInvalidUrlSkipUpdate(), not an inline literal');
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

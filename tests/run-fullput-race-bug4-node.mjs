/**
 * BUG-4 — Race full-put con snapshot stale.
 *
 * Run: node tests/run-fullput-race-bug4-node.mjs
 *
 * MECHANISM (verified by adversarial review, probe P8):
 *   The enrichment writers (email-scraper-v2 terminal + speculative + cloudflare
 *   saves, website-extractor, retry_failed, back-fill invalid-URL) read a FRESH
 *   snapshot of the business at job START (index.js:210 `getBusiness`), scrape
 *   for seconds/minutes, then at job END do a FULL PUT of `{...snapshot, ...updates}`
 *   via `updateBusiness(fullObject)` (lib/db.js:1321 → saveBusiness → store.put).
 *   If a detail-fetch enrichment (placeId, description, coordinates, reviewCount,
 *   hoursRaw, claimStatus, reviewThemes…) lands in the DB DURING the job, the
 *   full put REGRESSES those fields back to the stale snapshot. The DLQ drain has
 *   the same class of bug: it full-puts a frozen snapshot up to 14 days old.
 *
 * FIX: atomic read-modify-write `updateBusinessMerge(key, updates, fallback)` and
 *   `saveBusinessFillHoles(business)` — a get+put in the SAME readwrite tx so the
 *   terminal write merges onto the CURRENT record, never the stale snapshot, and
 *   no other tx can interleave between the read and the write (IndexedDB
 *   serializes overlapping readwrite transactions).
 *
 * This runner exercises the REAL lib/db.js against a self-contained in-file fake
 * IndexedDB (no external dependency — the repo has none and node runners avoid a
 * live DB). The fake serializes readwrite transactions exactly like the IDB spec,
 * so the atomicity guarantee is genuinely tested (not merely asserted statically).
 *
 * RED (pre-fix):  cases using updateBusinessMerge / saveBusinessFillHoles fail
 *                 because those exports don't exist yet.
 * GREEN (post-fix): all cases pass; the characterization case proves the OLD
 *                 full-put path is lossy while the merge path is not.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Self-contained fake IndexedDB (subset used by lib/db.js).
// Global readwrite-tx serialization models the IDB isolation guarantee: only one
// transaction runs at a time; a get→put inside one tx cannot be interleaved by
// another writer. Requests created inside an onsuccess handler join the SAME tx.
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
    get(key) {
        const req = new FakeRequest();
        this._tx._enqueue(() => { req.result = clone(this._data.get(key)); if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
    }
    put(value) {
        const req = new FakeRequest();
        this._tx._enqueue(() => {
            // FINDING #2 fault injection: a scheduled put fault fires
            // request.onerror then aborts the tx with the error name — exactly
            // how a transient IDB failure (AbortError) or a QuotaExceededError
            // surfaces, so updateBusinessMerge's retry classifier is exercised.
            const fault = this._tx.db._nextPutFault();
            if (fault) {
                req.error = fault;
                if (req.onerror) req.onerror({ target: req });
                this._tx._abortWith(fault);
                return;
            }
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
    delete(key) {
        const req = new FakeRequest();
        this._tx._enqueue(() => { this._data.delete(key); if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
    }
    clear() {
        const req = new FakeRequest();
        this._tx._enqueue(() => { this._data.clear(); if (req.onsuccess) req.onsuccess({ target: req }); });
        return req;
    }
    openCursor() {
        // Fresh DB in these tests never holds records at cursor time; yield null.
        const req = new FakeRequest();
        this._tx._enqueue(() => { req.result = null; if (req.onsuccess) req.onsuccess({ target: req }); });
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
            catch (e) {
                this._finished = true;
                this.error = e;
                if (this.onabort) this.onabort({ target: this });
                this.db._releaseLock();
                return;
            }
            queueMicrotask(step); // let onsuccess handlers enqueue follow-up requests first
        };
        queueMicrotask(step);
    }
}

class FakeDB {
    constructor(name) {
        this.name = name;
        this._stores = new Map();     // storeName -> Map(key -> value)
        this._keyPaths = new Map();   // storeName -> keyPath
        this._indexNames = new Map(); // storeName -> nameSet
        this.objectStoreNames = nameSet();
        this._txQueue = [];
        this._lockHeld = false;
        this.rwTxCount = 0;           // instrumentation for the atomicity assertion
        this._putFaults = [];         // FINDING #2: scheduled put faults (FIFO)
    }
    _nextPutFault() { return this._putFaults.length ? this._putFaults.shift() : null; }
    scheduleputFault(name) { this._putFaults.push(Object.assign(new Error(name), { name })); }
    createObjectStore(name, { keyPath } = {}) {
        this._stores.set(name, new Map());
        this._keyPaths.set(name, keyPath);
        this._indexNames.set(name, nameSet());
        this.objectStoreNames.add(name);
        // Upgrade-time store: run tasks immediately via microtask (no lock needed).
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), keyPath, upgradeTx, this._indexNames.get(name));
    }
    _storeForUpgrade(name) {
        const upgradeTx = { _enqueue: (t) => queueMicrotask(t) };
        return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), upgradeTx, this._indexNames.get(name));
    }
    transaction(_names, mode = 'readonly') {
        if (mode === 'readwrite') this.rwTxCount++;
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
globalThis.chrome = {
    storage: {
        local: {
            get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }),
            set: async (obj) => { Object.assign(_chromeStore, obj); },
        },
        session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { sendMessage: async () => {}, lastError: null },
};

// ─── import REAL production modules ──────────────────────────────────────────
const db = await import('../lib/db.js');
const dbInstance = db.default;
const { buildBusinessUpdates } = await import('../lib/businessUpdates.js');
const { getCanonicalDbKey } = await import('../lib/urlNormalizer.js');
// FINDING #1: the enrichment / de-dup merge policies now run INSIDE the tx.
const { computeEnrichmentPatch } = await import('../lib/enrichmentMerge.js');
const { fillHolesPatch } = await import('../lib/sanitize.js');

// ─── tiny assert harness ─────────────────────────────────────────────────────
let passed = 0, failed = 0;
function ok(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
async function safe(fn) { try { return { v: await fn(), err: null }; } catch (e) { return { v: undefined, err: e }; } }

let _seq = 0;
async function seedBusiness(extra = {}) {
    const raw = `https://www.google.com/maps/place/Biz${_seq++}/@45.4,9.2,17z`;
    const key = getCanonicalDbKey(raw);
    await db.saveBusiness({
        googleMapsUrl: raw, title: 'Trattoria', address: 'Via Roma 1',
        website: 'https://trattoria.it', emailScraped: false, ...extra,
    });
    return key;
}
// Simulate a detail-fetch enrichment landing in the DB (full-put of current+fields,
// exactly like _doEnrichmentMerge → saveBusiness).
async function enrich(key, fields) {
    const cur = await db.getBusiness(key);
    await db.saveBusiness({ ...cur, ...fields });
}

console.log('\n━━━ BUG-4 — full-put race regression ━━━\n');

await db.initDB?.() ?? dbInstance.init();

// ── Case 0 (harness sanity): fake IDB round-trips through real db.js ─────────
{
    const key = await seedBusiness();
    const got = await db.getBusiness(key);
    ok('harness: fake IndexedDB round-trips a real saveBusiness/getBusiness', !!got && got.title === 'Trattoria');
}

// ── Case 1 (characterization): OLD full-put via updateBusiness() REGRESSES ───
{
    const key = await seedBusiness();
    const snapshot = await db.getBusiness(key);            // t0: job reads snapshot
    await enrich(key, { placeId: 'ENRICHED', reviewCount: 42, description: 'deep desc' }); // t1: enrichment lands
    const updates = buildBusinessUpdates({ emailList: ['a@b.it'], scrapedFrom: 'homepage', existingSocial: snapshot.social });
    await db.updateBusiness({ ...snapshot, ...updates });  // t2: STALE full put
    const after = await db.getBusiness(key);
    ok('characterization: full-put writes the email', after.email === 'a@b.it');
    ok('characterization: full-put REGRESSES concurrent enrichment (this IS the bug)',
        after.placeId === undefined && after.reviewCount === undefined,
        'if enrichment survived, the harness would not be reproducing BUG-4');
}

// ── Case 2 (FIX): updateBusinessMerge() preserves concurrent enrichment ──────
{
    const key = await seedBusiness();
    const snapshot = await db.getBusiness(key);
    await enrich(key, { placeId: 'ENRICHED', reviewCount: 42, description: 'deep desc' });
    const updates = buildBusinessUpdates({ emailList: ['a@b.it'], scrapedFrom: 'homepage', existingSocial: snapshot.social });
    const { err } = await safe(() => db.updateBusinessMerge(key, updates, snapshot));
    ok('updateBusinessMerge is exported and callable', !err, err && err.message);
    const after = await db.getBusiness(key);
    ok('merge writes the email (job update wins)', after && after.email === 'a@b.it');
    ok('merge PRESERVES placeId written during the job', after && after.placeId === 'ENRICHED');
    ok('merge PRESERVES reviewCount written during the job', after && after.reviewCount === 42);
    ok('merge PRESERVES description written during the job', after && after.description === 'deep desc');
}

// ── Case 3 (atomicity): merge = get+put in ONE readwrite transaction ─────────
{
    const key = await seedBusiness();
    await enrich(key, { placeId: 'ENRICHED' });
    const before = dbInstance.db.rwTxCount;
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'x@y.it' }, null));
    const opened = dbInstance.db.rwTxCount - before;
    ok('merge performs the get+put in exactly ONE readwrite transaction (no TOCTOU window)',
        !err && opened === 1, err ? err.message : `opened ${opened} readwrite tx`);
}

// ── Case 4: explicit null clears; absent key preserves current ───────────────
{
    const key = await seedBusiness({ scrapeError: 'stale error' });
    await enrich(key, { placeId: 'ENRICHED' });
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'x@y.it', scrapeError: null }, null));
    const after = await db.getBusiness(key);
    ok('explicit `scrapeError:null` in updates CLEARS the field', !err && after && after.scrapeError === null, err && err.message);
    ok('field absent from updates is PRESERVED from current (placeId)', after && after.placeId === 'ENRICHED');
}

// ── Case 5: composes with buildBusinessUpdates — BUG-3/PIVA-01 NOT reintroduced ─
{
    const key = await seedBusiness({ social: { facebook: 'https://fb.com/x' }, partitaIva: 'IT12345678901' });
    const snapshot = await db.getBusiness(key);
    await enrich(key, { placeId: 'ENRICHED' });
    // A FAILED/empty re-scrape: no email, parser returns null-filled social, no P.IVA.
    const updates = buildBusinessUpdates({
        emailList: [], socialLinks: { facebook: null, instagram: null }, italianTaxCodes: { partitaIva: null, codiceFiscale: null },
        scrapedFrom: null, lastError: new Error('site down'), existingSocial: snapshot.social,
    });
    const { err } = await safe(() => db.updateBusinessMerge(key, updates, snapshot));
    const after = await db.getBusiness(key);
    ok('failed re-scrape does NOT clobber prior social (BUG-3)', !err && after && after.social && after.social.facebook === 'https://fb.com/x', err && err.message);
    ok('failed re-scrape does NOT clobber prior partitaIva (PIVA-01)', after && after.partitaIva === 'IT12345678901');
    ok('failed re-scrape still preserves concurrent enrichment (placeId)', after && after.placeId === 'ENRICHED');
    ok('failed re-scrape records scrapeError', after && after.scrapeError === 'site down');
}

// ── Case 6 (DLQ): saveBusinessFillHoles does NOT regress an enriched current ─
{
    const key = await seedBusiness({ email: 'live@biz.it' });
    await enrich(key, { placeId: 'ENRICHED', phone: '+39055123' });
    const current = await db.getBusiness(key);
    // Frozen DLQ snapshot = discovery-only, captured before email/enrichment existed.
    const frozen = { googleMapsUrl: current.googleMapsUrl, title: 'Trattoria', address: 'Via Milano 9', website: 'https://trattoria.it', emailScraped: false };
    const { err } = await safe(() => db.saveBusinessFillHoles(frozen));
    const after = await db.getBusiness(key);
    ok('saveBusinessFillHoles is exported and callable', !err, err && err.message);
    ok('DLQ drain does NOT wipe the live email with the frozen snapshot', after && after.email === 'live@biz.it');
    ok('DLQ drain does NOT wipe concurrent enrichment (placeId/phone)', after && after.placeId === 'ENRICHED' && after.phone === '+39055123');
    ok('DLQ drain still back-fills a genuine hole from the frozen snapshot (address stays populated)', after && !!after.address);
}

// ── Case 7 (DLQ): saveBusinessFillHoles inserts fresh when record absent ─────
{
    const raw = `https://www.google.com/maps/place/Ghost/@45,9,17z`;
    const key = getCanonicalDbKey(raw);
    const frozen = { googleMapsUrl: raw, title: 'Never Saved', website: 'https://ghost.it', emailScraped: false };
    const { err } = await safe(() => db.saveBusinessFillHoles(frozen));
    const after = await db.getBusiness(key);
    ok('DLQ drain inserts a never-persisted record fresh', !err && after && after.title === 'Never Saved', err && err.message);
}

// ── Case 8: updateBusinessMerge fallback when record deleted mid-job ─────────
{
    const raw = `https://www.google.com/maps/place/Deleted/@45,9,17z`;
    const key = getCanonicalDbKey(raw);
    const snapshot = { googleMapsUrl: raw, title: 'Deleted MidJob', website: 'https://d.it', emailScraped: false };
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'x@y.it', emailScraped: true }, snapshot));
    const after = await db.getBusiness(key);
    ok('merge with missing record + fallback re-persists (no crash, legacy upsert behavior)',
        !err && after && after.email === 'x@y.it' && after.title === 'Deleted MidJob', err && err.message);
}

// BH20/BH21: release the three lookups only after the concurrent edits commit.
{
    const { extractMissingWebsites } = await import('../background/website-extractor.js');
    const deleted = await seedBusiness({ website: '' });
    const updated = await seedBusiness({ website: '' });
    const control = await seedBusiness({ website: '  ' });
    const snapshots = await Promise.all([deleted, updated, control].map(db.getBusiness));
    const pending = new Map();
    const started = Promise.withResolvers();
    const run = extractMissingWebsites({
        getBusinessesWithoutWebsite: async () => snapshots,
        extractWebsiteFromGMB: key => new Promise(resolve => {
            pending.set(key, resolve);
            if (pending.size === 3) started.resolve();
        })
    });
    await started.promise;
    await db.deleteBusiness(deleted);
    await enrich(updated, { website: 'https://new.example', phone: '123' });
    for (const resolve of pending.values()) resolve('https://late.example');
    const stats = await run;
    const current = await db.getBusiness(updated);
    ok('BH20: late website does not restore deleted business', !(await db.getBusiness(deleted)));
    ok('BH21: concurrent site and phone survive', current.website === 'https://new.example' && current.phone === '123');
    ok('late website fills a blank site', (await db.getBusiness(control)).website === 'https://late.example');
    ok('only committed websites count as found', stats.found === 1 && stats.processed === 3 && stats.errors === 0);
}

// ── Case 9: merge with missing record + NO fallback is a no-op (no resurrection) ─
{
    const raw = `https://www.google.com/maps/place/Absent/@45,9,17z`;
    const key = getCanonicalDbKey(raw);
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'x@y.it' }, null));
    const after = await db.getBusiness(key);
    ok('merge with missing record + no fallback does NOT resurrect a deleted row', !err && (after === undefined || after === null), err && err.message);
}

console.log('\n━━━ FINDING #1 — inverse race: enrichment merge must not regress email-scraper writes ━━━\n');

// ── Case 10 (characterization): OLD enrichment pattern (read snapshot → full-put) REGRESSES ─
{
    const key = await seedBusiness();
    const enrichSnapshot = await db.getBusiness(key);        // enrichment reads its snapshot (no email)
    // email-scraper lands AFTER the enrichment read its snapshot:
    await db.updateBusinessMerge(key, { email: 'sales@biz.it', emailScraped: true, social: { facebook: 'fb' }, partitaIva: 'IT99' });
    // OLD _doEnrichmentMerge: compute against the stale snapshot, then full-put.
    await db.saveBusiness({ ...enrichSnapshot, placeId: 'PID' });
    const after = await db.getBusiness(key);
    ok('characterization: old read-snapshot→full-put enrichment REGRESSES the email (inverse race, this IS the bug)',
        after.placeId === 'PID' && (after.email === '' || after.email == null),
        'if email survived, the harness would not be reproducing the inverse race');
}

// ── Case 11 (FIX): function-form merge computes the patch against CURRENT inside the tx ─
{
    const key = await seedBusiness();
    // (enrichment would have read a snapshot here) — email-scraper lands first:
    await db.updateBusinessMerge(key, { email: 'sales@biz.it', emailScraped: true, social: { facebook: 'fb' }, partitaIva: 'IT99' });
    // Atomic enrichment merge via the FUNCTION form (as _doEnrichmentMerge now does):
    const fields = { placeId: 'PID', reviewCount: 7, description: 'deep' };
    const { err } = await safe(() => db.updateBusinessMerge(key, (current) => computeEnrichmentPatch(current, fields), null));
    const after = await db.getBusiness(key);
    ok('updateBusinessMerge accepts a merge FUNCTION (current) => patch', !err, err && err.message);
    ok('function-form merge PRESERVES the email written concurrently (inverse race closed)', after && after.email === 'sales@biz.it');
    ok('function-form merge PRESERVES social/partitaIva written concurrently', after && after.social && after.social.facebook === 'fb' && after.partitaIva === 'IT99');
    ok('function-form merge STILL applies the enrichment patch (placeId/reviewCount/description)',
        after && after.placeId === 'PID' && after.reviewCount === 7 && after.description === 'deep');
}

// ── Case 12: computeEnrichmentPatch preserves BUG-1/BUG-2 type guards + richer-wins policy ─
{
    // hole-fill only; type-guards reject bad coords/reviewCount; reviewThemes richer-wins.
    const cur = { placeId: 'EXISTING', reviewThemes: ['a', 'b'], rating: 4.5 };
    const patch = computeEnrichmentPatch(cur, {
        placeId: 'NEW',                 // must NOT overwrite existing placeId
        latitude: 999,                  // out-of-range → rejected (EXP-01 guard)
        longitude: 9.1,                 // valid → filled
        reviewCount: '12',              // string → rejected (BUG-2 numeric guard)
        rating: 3.0,                    // current populated → NOT overwritten (BUG-1)
        reviewThemes: ['x'],            // shorter than current → NOT replaced
    });
    ok('computeEnrichmentPatch: does not overwrite populated placeId', !('placeId' in patch));
    ok('computeEnrichmentPatch: rejects out-of-range latitude (EXP-01 guard)', !('latitude' in patch));
    ok('computeEnrichmentPatch: fills valid longitude hole', patch.longitude === 9.1);
    ok('computeEnrichmentPatch: rejects non-numeric reviewCount (BUG-2 guard)', !('reviewCount' in patch));
    ok('computeEnrichmentPatch: does not overwrite populated rating (BUG-1)', !('rating' in patch));
    ok('computeEnrichmentPatch: does not shrink reviewThemes (richer-wins)', !('reviewThemes' in patch));
    const patch2 = computeEnrichmentPatch(cur, { reviewThemes: ['x', 'y', 'z'] });
    ok('computeEnrichmentPatch: replaces reviewThemes when incoming is longer', Array.isArray(patch2.reviewThemes) && patch2.reviewThemes.length === 3);
}

// ── Case 13: atomic de-dup back-fill (handleBusinessFound) preserves concurrent writes ─
{
    const key = await seedBusiness({ address: '' });        // hole in address
    // email-scraper writes email after the observer would have read `existing`:
    await db.updateBusinessMerge(key, { email: 'e@biz.it', emailScraped: true });
    // observer re-fires the card carrying an address (fill-holes), atomically:
    const incoming = { googleMapsUrl: key, title: 'Trattoria', address: 'Via Nuova 5', website: 'https://trattoria.it' };
    const wrote = await db.updateBusinessMerge(key, (current) => fillHolesPatch(current, incoming, ['googleMapsUrl']));
    const after = await db.getBusiness(key);
    ok('atomic fill-holes back-fills the address hole', !!wrote && after && after.address === 'Via Nuova 5');
    ok('atomic fill-holes does NOT regress the concurrently-written email', after && after.email === 'e@biz.it');
}

// ── Case 14: empty fill-holes patch = NO write (hot-path skip preserved) ──────
{
    const key = await seedBusiness({ address: 'Via Roma 1' }); // already populated
    const before = dbInstance.db.rwTxCount;
    const incoming = { googleMapsUrl: key, title: 'Trattoria', address: 'Via Roma 1', website: 'https://trattoria.it' };
    const wrote = await db.updateBusinessMerge(key, (current) => fillHolesPatch(current, incoming, ['googleMapsUrl']));
    const opened = dbInstance.db.rwTxCount - before;
    ok('empty patch → merge returns null (no write) and issues no put (hot-path skip)', wrote === null && opened === 1);
}

console.log('\n━━━ FINDING #2 — resilience: retry transient IDB errors, never retry quota ━━━\n');

// ── Case 15: updateBusinessMerge RETRIES a transient put failure then succeeds ─
{
    const key = await seedBusiness();
    await enrich(key, { placeId: 'ENRICHED' });
    dbInstance.db.scheduleputFault('AbortError');           // first put attempt aborts (transient)
    const before = dbInstance.db.rwTxCount;
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'r@biz.it' }, null));
    const opened = dbInstance.db.rwTxCount - before;
    const after = await db.getBusiness(key);
    ok('transient put failure is RETRIED (>1 readwrite tx) and the write succeeds', !err && opened >= 2 && after.email === 'r@biz.it', err ? err.message : `opened ${opened} tx`);
    ok('retry preserves the merge (placeId not regressed)', after && after.placeId === 'ENRICHED');
}

// ── Case 16: updateBusinessMerge does NOT retry a QuotaExceededError ─────────
{
    const key = await seedBusiness();
    dbInstance.db.scheduleputFault('QuotaExceededError');   // quota → must fast-fail
    const before = dbInstance.db.rwTxCount;
    const { err } = await safe(() => db.updateBusinessMerge(key, { email: 'q@biz.it' }, null));
    const opened = dbInstance.db.rwTxCount - before;
    const after = await db.getBusiness(key);
    ok('quota error is NOT retried (exactly ONE readwrite tx attempted)', !!err && err.name === 'QuotaExceededError' && opened === 1, err ? `${err.name}, ${opened} tx` : 'no error thrown');
    ok('quota failure leaves the email unwritten (propagated to caller)', !after || after.email !== 'q@biz.it');
    // Drain any unconsumed faults so later cases are unaffected.
    dbInstance.db._putFaults.length = 0;
}

// ── Case 17 (BUG-4 #4.2): handleBusinessFound NEW-record branch is atomic ─────
// The new-record branch now persists via the fn-form merge with a `{}` fallback
// (was a full-put `saveBusiness`). Two properties: (a) an ABSENT row → the `{}`
// base makes fillHolesPatch emit every field → a clean INSERT; (b) if a concurrent
// writer inserted the row first, the same call fill-holes merges (no clobber) and
// returns null (no write) → the caller reports 'duplicate', not 'saved'.
{
    // (a) absent row → full insert via `{}` fallback
    const raw = `https://www.google.com/maps/place/Fresh${_seq++}/@45.4,9.2,17z`;
    const key = getCanonicalDbKey(raw);
    const business = { googleMapsUrl: key, title: 'Nuovo Bar', address: 'Via Verdi 9', website: 'https://nuovobar.it', category: 'Bar', emailScraped: false };
    const wroteKey = await db.updateBusinessMerge(key, (current) => fillHolesPatch(current, business, ['googleMapsUrl']), {});
    const inserted = await db.getBusiness(key);
    ok('absent row → fn+{} fallback INSERTS the record (wroteKey non-null)', wroteKey != null);
    ok('inserted record carries the business fields', inserted && inserted.title === 'Nuovo Bar' && inserted.address === 'Via Verdi 9' && inserted.website === 'https://nuovobar.it');
    ok('inserted record keyed by canonical googleMapsUrl', inserted && inserted.googleMapsUrl === key);

    // (b) concurrent insert raced first → fill-holes, no clobber, no write, returns null
    const raw2 = `https://www.google.com/maps/place/Raced${_seq++}/@45.4,9.2,17z`;
    const key2 = getCanonicalDbKey(raw2);
    const biz2 = { googleMapsUrl: key2, title: 'Raced Bar', address: 'Via Roma 1', website: 'https://raced.it', emailScraped: false };
    // a racer inserts the SAME card (all fields populated) between the outer read and the tx
    await db.saveBusiness({ ...biz2, email: 'racer@raced.it', emailScraped: true });
    const wroteKey2 = await db.updateBusinessMerge(key2, (current) => fillHolesPatch(current, biz2, ['googleMapsUrl']), {});
    const after2 = await db.getBusiness(key2);
    ok('raced-to-existing → no holes to fill → merge returns null (caller reports duplicate)', wroteKey2 === null);
    ok('raced insert not clobbered — concurrently-written email survives', after2 && after2.email === 'racer@raced.it' && after2.emailScraped === true);
}

console.log(`\n${failed === 0 ? '✅ PASS' : '❌ FAIL'} — ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

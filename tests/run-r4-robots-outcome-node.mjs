/**
 * R4 — robots-disallow è un esito PERMANENTE di policy: mai successo
 * silenzioso, marker onesto sul business, niente cibo per il breaker.
 *
 * Run: node tests/run-r4-robots-outcome-node.mjs
 *
 * CONTESTO (review 2026-08-18, M14-bis):
 *   Il finding M14 originale ("ROBOTS_TXT_DISALLOWED contato come
 *   system-failure per AutoScaler") è REFUTATO: il throw avviene in
 *   fetchWebsiteHTML PRIMA del try (esv2:1175 vs try:1204), quindi non
 *   raggiunge MAI il catch che chiama autoScaler.recordResult(false)
 *   (esv2:1396). Il Test 1 pinna questa refutazione come regression-guard.
 *
 *   Il difetto REALE (M14-bis) è l'opposto: il flusso end-to-end del
 *   ROBOTS_TXT_DISALLOWED finisce in un job COMPLETATO (jobQueue.js:819-823
 *   conta ogni return non-throw come succeeded) con esiti disonesti:
 *     (a) percorso comune: il throw per-pagina è inghiottito dal catch
 *         per-pagina (esv2:1932) → lastError → il marker salvato è la
 *         stringa grezza 'ROBOTS_TXT_DISALLOWED' con scrapedFrom:'failed'
 *         (non la convenzione lowercase tipo cloudflare_protected /
 *         circuit_open / skipped_invalid_url) E il breaker del dominio
 *         riceve recordCircuitFailure (esv2:2145) — una policy permanente
 *         contata come guasto transitorio del dominio (self-feeding:
 *         robots → breaker aperto → CIRCUIT_OPEN → retry futili →
 *         mislabel 'circuit_open').
 *     (b) percorso homepage-only (SILENZIOSO): il robots-throw della
 *         homepage è inghiottito dal .catch del prefetch speculativo
 *         (esv2:1576-1579, return null) senza settare lastError; se il
 *         loop pagine è vuoto (es. il sitemap propone solo la homepage),
 *         il business viene salvato SENZA alcun marker → export
 *         'no_email' (mente: non abbiamo mai fetchato nulla) e il breaker
 *         riceve perfino recordCircuitSuccess.
 *
 * TASSONOMIA (coerente con S8, run-s8-circuit-open-retry-node.mjs):
 *   robots-disallow = PERMANENTE-LEGITTIMO → il job resta completato
 *   (non-throw: il retry è futile, la policy non cambia col backoff), MA
 *   l'esito DEVE essere onesto e visibile:
 *     - scrapeError/scrapedFrom = 'robots_disallowed' (convenzione marker)
 *     - export deriveScrapeStatus → 'scrape_failed' (mai success/no_email)
 *     - breaker del dominio NEUTRO (né failure né success: un disallow non
 *       è evidenza di guasto, e non deve resettare fallimenti reali)
 *     - AutoScaler mai recordResult(false) (non è un problema di sistema)
 *
 * NOTA decisione-prodotto #13 (forensic review 2026-06-10): il tab
 * fallback oggi NON consulta robots.txt (bypass via tab reale). Questo
 * runner NON pinna quel comportamento — è una decisione di prodotto
 * ancora aperta; qui si pinna solo l'ACCOUNTING dell'esito.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Fake IndexedDB autocontenuto (subset usato da lib/db.js) — stesso pattern di
// tests/run-fullput-race-bug4-node.mjs (il repo non ha fake-indexeddb).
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
            queueMicrotask(step);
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

// ─── globals PRIMA degli import dei moduli di produzione ─────────────────────
const localStore = {}, sessionStore = {};
const mkArea = (store) => ({
    async get(key) {
        if (typeof key === 'string') return { [key]: store[key] };
        if (Array.isArray(key)) return Object.fromEntries(key.map(k => [k, store[k]]));
        return { ...store };
    },
    async set(obj) { Object.assign(store, obj); },
    async remove(keys) { (Array.isArray(keys) ? keys : [keys]).forEach(k => delete store[k]); },
});

// Spia sul tab fallback: chrome.tabs.create registra il tentativo e fallisce
// subito (nessun browser in Node). NON asseriamo se il tentativo avviene —
// decisione prodotto #13 — ma teniamo il contatore per diagnosi.
let tabCreateAttempts = 0;

globalThis.indexedDB = fakeIndexedDB;
globalThis.chrome = {
    storage: { local: mkArea(localStore), session: mkArea(sessionStore) },
    runtime: { id: 'test', getManifest: () => ({ version: 'test' }), sendMessage: () => { }, lastError: null },
    alarms: { create: () => { }, clear: () => { }, onAlarm: { addListener: () => { } } },
    tabs: {
        create: () => { tabCreateAttempts++; throw new Error('NO_TABS_IN_NODE'); },
        remove: () => { },
        get: () => { throw new Error('NO_TABS_IN_NODE'); },
    },
    scripting: { executeScript: () => { throw new Error('NO_SCRIPTING_IN_NODE'); } },
};

// ─── fetch mock per-dominio ──────────────────────────────────────────────────
// behavior(url) → Response-like; registra ogni fetch di PAGINA (non robots.txt)
// per dimostrare che il gate robots blocca davvero i fetch.
const fetchLog = [];
const domainBehaviors = new Map(); // hostname → (url) => response-like
function textResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : String(status),
        redirected: false,
        url: '',
        headers: { entries: () => [] },
        text: async () => body,
    };
}
globalThis.fetch = async (url /*, opts */) => {
    const u = new URL(String(url));
    fetchLog.push(u.href);
    const behavior = domainBehaviors.get(u.hostname);
    if (!behavior) return textResponse('', 404);
    return behavior(u);
};

// ─── import moduli REALI di produzione ───────────────────────────────────────
const db = await import('../lib/db.js');
const dbInstance = db.default;
const { getCanonicalDbKey } = await import('../lib/urlNormalizer.js');
const { deriveScrapeStatus } = await import('../lib/exportSanitize.js');
const { createSessionState } = await import('../lib/swState.js');
const { getAutoScaler } = await import('../lib/AutoScaler.js');
const { container } = await import('../lib/ServiceContainer.js');
const { sitemapDiscovery } = await import('../lib/SitemapDiscovery.js');

// SessionPool fake nel container (B4-1: esv2 lo risolve SOLO da qui) — evita
// il pool reale e rende getSessionHeaders deterministico.
const fakePool = {
    getSession: async () => ({ id: 'r4-session', headers: { 'User-Agent': 'R4TestUA/1.0' } }),
    handleStatusCode: () => ({ retired: false }),
    markBad: () => { },
    markGood: () => { },
};
if (!container.has('sessionPool')) container.register('sessionPool', fakePool);

const esv2 = await import('../background/email-scraper-v2.js');

// Spia AutoScaler (stessa istanza singleton risolta da esv2._getAutoScaler).
const autoScaler = getAutoScaler();
const scalerFalseCalls = [];
const realRecordResult = autoScaler.recordResult.bind(autoScaler);
autoScaler.recordResult = (success, meta) => {
    if (success === false) scalerFalseCalls.push(meta);
    return realRecordResult(success, meta);
};

// ─── harness assert ──────────────────────────────────────────────────────────
let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

await dbInstance.init();
const circuitState = createSessionState('email_circuit_breaker.v1', {});

let _seq = 0;
function mkBusiness(domain) {
    const gm = `https://www.google.com/maps/place/R4Biz${_seq++}/@45.4,9.2,17z`;
    return {
        googleMapsUrl: gm,
        title: `R4 Biz ${domain}`,
        website: `https://${domain}`,
        emailScraped: false,
    };
}

async function runScrape(business, parseImpl) {
    return esv2.scrapeEmailForBusiness(
        business,
        business.title,
        parseImpl || (async () => ({ emails: [], socialLinks: {} }))
    );
}

console.log('\n━━━ R4: robots-disallow → esito onesto, mai successo silenzioso ━━━\n');

// ═════════════════════════════════════════════════════════════════════════════
// Test 1 — sito interamente robots-blocked (percorso comune, loop pagine)
// ═════════════════════════════════════════════════════════════════════════════
console.log('Test 1: robots blocca TUTTO → job completato ma marcato robots_disallowed, breaker neutro');
{
    const DOMAIN = 'robots-blocked-r4.example';
    domainBehaviors.set(DOMAIN, (u) => {
        if (u.pathname === '/robots.txt') return textResponse('User-agent: *\nDisallow: /\n');
        // Nessuna pagina deve mai essere fetchata: il gate robots lancia prima.
        return textResponse('<html>should never be fetched</html>', 200);
    });
    // Sitemap: nessuna pagina scoperta (il discovery fetch diretto non ci interessa qui).
    const realDiscover = sitemapDiscovery.discover.bind(sitemapDiscovery);
    sitemapDiscovery.discover = async () => [];

    const business = mkBusiness(DOMAIN);
    const key = getCanonicalDbKey(business.googleMapsUrl);

    scalerFalseCalls.length = 0;
    fetchLog.length = 0;

    let threw = null, result = null;
    try { result = await runScrape(business); } catch (e) { threw = e; }
    sitemapDiscovery.discover = realDiscover;

    // Tassonomia S8: PERMANENTE-LEGITTIMO → il job resta completato (non-throw).
    checkTrue('scrapeEmailForBusiness risolve (job completato, niente retry futili)', threw === null,
        threw ? `threw ${threw.message}` : '');
    check('nessuna email trovata', result?.emails, []);

    // M14 refutation pin: il robots-throw non raggiunge il catch di
    // fetchWebsiteHTML → AutoScaler MAI recordResult(false).
    check('M14 REFUTATO (pin): AutoScaler non riceve system-failure per robots', scalerFalseCalls.length, 0);

    // Il gate robots blocca DAVVERO i fetch di pagina (solo robots.txt passa).
    const pageFetches = fetchLog.filter(u => u.includes(DOMAIN) && !u.endsWith('/robots.txt'));
    check('nessuna pagina del dominio fetchata (solo robots.txt)', pageFetches.length, 0);

    // M14-bis (RED oggi): marker onesto sul business, convenzione lowercase.
    const row = await db.getBusiness(key);
    checkTrue('business salvato (marker presente, non successo silenzioso)', !!row);
    check('emailScraped:true (esce dal candidate set automatico)', row?.emailScraped, true);
    check('scrapeError = robots_disallowed (convenzione marker, non stringa grezza)', row?.scrapeError, 'robots_disallowed');
    check('scrapedFrom = robots_disallowed (non "failed" generico)', row?.scrapedFrom, 'robots_disallowed');
    check('export: status scrape_failed (visibile, mai success/no_email)',
        deriveScrapeStatus(row || {}, ''), 'scrape_failed');

    // M14-bis (RED oggi): la policy robots NON è evidenza di guasto del dominio.
    const st = (await circuitState.get())[DOMAIN];
    checkTrue('breaker del dominio NON alimentato (nessun failure count da robots)',
        !st || !st.failures, `got failures=${st?.failures}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// Test 2 — percorso homepage-only SILENZIOSO (il .catch del prefetch inghiotte)
// ═════════════════════════════════════════════════════════════════════════════
console.log('\nTest 2: robots blocca la homepage e il loop pagine è vuoto → oggi "no_email" (bugia), atteso robots_disallowed');
{
    const DOMAIN = 'robots-home-only-r4.example';
    domainBehaviors.set(DOMAIN, (u) => {
        if (u.pathname === '/robots.txt') return textResponse('User-agent: *\nDisallow: /\n');
        return textResponse('<html>should never be fetched</html>', 200);
    });
    const business = mkBusiness(DOMAIN);
    const key = getCanonicalDbKey(business.googleMapsUrl);

    // Il sitemap propone SOLO la homepage → prioritizePages scarta le guessed
    // pages (useGuessedPages=false) e il filtro anti-duplicato rimuove la
    // homepage → pagesToVisit = [] → il loop non gira mai → l'unico errore
    // robots è quello del prefetch speculativo, inghiottito da `return null`.
    const realDiscover = sitemapDiscovery.discover.bind(sitemapDiscovery);
    sitemapDiscovery.discover = async () => [business.website];

    let threw = null;
    try { await runScrape(business); } catch (e) { threw = e; }
    sitemapDiscovery.discover = realDiscover;

    checkTrue('scrapeEmailForBusiness risolve', threw === null, threw ? `threw ${threw.message}` : '');

    const row = await db.getBusiness(key);
    checkTrue('business salvato', !!row);
    // RED oggi: row.scrapeError è ASSENTE → deriveScrapeStatus dice 'no_email'
    // ("abbiamo scrapato, il sito non ha email") — ma non abbiamo mai fetchato
    // NULLA: robots l'ha vietato. L'esito onesto è robots_disallowed.
    check('scrapeError = robots_disallowed anche nel percorso homepage-only', row?.scrapeError, 'robots_disallowed');
    check('export: scrape_failed, NON il bugiardo no_email',
        deriveScrapeStatus(row || {}, ''), 'scrape_failed');

    const st = (await circuitState.get())[DOMAIN];
    checkTrue('breaker neutro anche qui (né failure né success-reset)',
        !st || !st.failures, `got failures=${st?.failures}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// Test 3 — guardia: robots parziale + email trovata su path consentito
// ═════════════════════════════════════════════════════════════════════════════
console.log('\nTest 3 (guard): robots blocca solo la homepage, /contact consentito trova email → successo pulito');
{
    const DOMAIN = 'robots-partial-r4.example';
    const EMAIL = `info@${DOMAIN}`;
    domainBehaviors.set(DOMAIN, (u) => {
        if (u.pathname === '/robots.txt') {
            // Blocca ESATTAMENTE la homepage; tutto il resto consentito.
            return textResponse('User-agent: *\nDisallow: /$\n');
        }
        return textResponse(`<html><body>Contattaci: <a href="mailto:${EMAIL}">${EMAIL}</a></body></html>`, 200);
    });
    const business = mkBusiness(DOMAIN);
    const key = getCanonicalDbKey(business.googleMapsUrl);

    const realDiscover = sitemapDiscovery.discover.bind(sitemapDiscovery);
    sitemapDiscovery.discover = async () => [];

    let threw = null, result = null;
    try {
        result = await runScrape(business, async (html) => {
            const m = String(html).match(/mailto:([^"]+)"/);
            return { emails: m ? [m[1]] : [], socialLinks: {} };
        });
    } catch (e) { threw = e; }
    sitemapDiscovery.discover = realDiscover;

    checkTrue('scrapeEmailForBusiness risolve', threw === null, threw ? `threw ${threw.message}` : '');
    checkTrue('email trovata sul path consentito', (result?.emails || []).includes(EMAIL));

    const row = await db.getBusiness(key);
    check('email persistita', row?.email, EMAIL);
    checkTrue('nessun marker robots su un successo (il blocco parziale non sovra-marca)',
        row?.scrapeError == null, `got scrapeError=${row?.scrapeError}`);
    check('export: success', deriveScrapeStatus(row || {}, EMAIL), 'success');
}

// ═════════════════════════════════════════════════════════════════════════════
// Test 4 — R5-2 (peer review 2026-08-19): partial-disallow SENZA email trovate
// ═════════════════════════════════════════════════════════════════════════════
console.log('\nTest 4 (R5-2): homepage disallowed ma /contact PERMESSA e fetchata pulita senza email → no_email onesto, NON robots_disallowed');
{
    const DOMAIN = 'robots-partial-noemail-r4.example';
    domainBehaviors.set(DOMAIN, (u) => {
        if (u.pathname === '/robots.txt') {
            // Blocca ESATTAMENTE la homepage; tutto il resto consentito.
            return textResponse('User-agent: *\nDisallow: /$\n');
        }
        // Pagina permessa, fetchata PULITA, ma senza alcuna email.
        // (>100 char: sotto quella soglia fetchWebsiteHTML lancia EMPTY_HTML.)
        return textResponse(`<html><body><main>${'Nessun contatto in questa pagina. '.repeat(10)}</main></body></html>`, 200);
    });
    const business = mkBusiness(DOMAIN);
    const key = getCanonicalDbKey(business.googleMapsUrl);

    // Il sitemap propone una pagina PERMESSA: il prefetch homepage semina il
    // lastError robots (swallow R4/M14-bis), poi il loop fetcha /contact con
    // successo. Il claim del marker robots_disallowed è "non abbiamo potuto
    // fetchare" — FALSO qui: una pagina policy-permessa è stata fetchata.
    const realDiscover = sitemapDiscovery.discover.bind(sitemapDiscovery);
    sitemapDiscovery.discover = async () => [`https://${DOMAIN}/contact`];

    fetchLog.length = 0;
    let threw = null;
    try { await runScrape(business); } catch (e) { threw = e; }
    sitemapDiscovery.discover = realDiscover;

    checkTrue('scrapeEmailForBusiness risolve', threw === null, threw ? `threw ${threw.message}` : '');

    // Guardia di setup: /contact è stata DAVVERO fetchata (policy-permessa).
    const contactFetches = fetchLog.filter(u => u === `https://${DOMAIN}/contact`);
    checkTrue('setup: la pagina permessa è stata fetchata', contactFetches.length >= 1,
        `fetchLog=${JSON.stringify(fetchLog)}`);

    const row = await db.getBusiness(key);
    checkTrue('business salvato', !!row);
    // RED oggi: il lastError robots seminato dal prefetch homepage non viene
    // mai azzerato dal fetch pulito → la riga mente 'robots_disallowed'.
    // Esito onesto: abbiamo scrapato una pagina permessa e non c'erano email
    // → nessun marker robots, deriveScrapeStatus = 'no_email'.
    checkTrue('R5-2 CORE: nessun marker robots su una riga con fetch pulito riuscito',
        row?.scrapeError !== 'robots_disallowed', `got scrapeError=${row?.scrapeError}`);
    check('export: no_email onesto (abbiamo davvero scrapato e non c\'erano email)',
        deriveScrapeStatus(row || {}, ''), 'no_email');

    // Fetch pulito senza errori né email = dominio sano per il breaker (il
    // ramo recordCircuitSuccess): nessun failure count residuo dal robots.
    const st = (await circuitState.get())[DOMAIN];
    checkTrue('breaker: nessun failure count (il robots homepage non è un guasto)',
        !st || !st.failures, `got failures=${st?.failures}`);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: AutoScaler/Statistics/eventuali timer del tab fallback
// lasciano handle vivi (stesso pattern di run-s8-circuit-open-retry-node.mjs).
process.exit(failed > 0 ? 1 : 0);

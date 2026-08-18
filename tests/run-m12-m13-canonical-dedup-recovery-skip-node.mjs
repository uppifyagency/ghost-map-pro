/**
 * M12 + M13 (ATOMIC_DATAFLOW_MAP §4) — dedup canonicalUrl in coda +
 * recovery che non ri-esegue business già arricchiti.
 *
 * Run: node tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs
 *
 * M12 (background/jobQueue.js, addTypedJob + percorsi di uscita):
 *   Nessuna dedup per canonicalUrl: accodare lo stesso business più volte
 *   (start sequenziali ravvicinati, start via api_*, retry-failed che si
 *   sovrappone a uno start) crea N job per lo stesso canonicalUrl. S6 ha
 *   chiuso solo il TOCTOU concorrente sull'entry point startEmailScraping.
 *   FIX atteso: la CODA rifiuta i duplicati — indice canonicalUrl→jobId dei
 *   job in queue+active+backoff; l'enqueue di un canonicalUrl già presente è
 *   no-op loggata (stats.dedupSkipped, ritorna l'id del job esistente).
 *   Invarianti pinnate:
 *     - job senza canonicalUrl (closure/typed generici) NON dedupati;
 *     - il re-add dal backoff NON è un duplicato (stesso job, unshift diretto);
 *     - OGNI uscita del job libera la chiave: successo, fallimento permanente,
 *       domain-budget drop, clear() (indice azzerato), stop() (timer backoff
 *       uccisi → chiave liberata, il ledger S7 resta per il boot successivo);
 *     - post-eviction l'indice si ricostruisce da loadQueue/recovery (e uno
 *       snapshot pre-fix con duplicati viene deduplicato al restore).
 *
 * M13 (background/index.js, factory 'email_scrape' ~216-232):
 *   Al boot _recoverOrphanedActiveJobs re-idrata i job dal ledger; la factory
 *   NON controlla se il business risulta GIÀ arricchito nel DB
 *   (fresh.emailScraped === true) e ri-scrapa a vuoto business completati
 *   (job completato → SW evitto prima dell'unpersist; batch parziale).
 *   FIX atteso: la factory carica il business fresco e se già emailScraped
 *   ⇒ no-op immediato (return null, stessa convenzione del business
 *   cancellato — S8 Test 4 pinna che null conta come succeeded).
 *   Non-regressione S7: business NON ancora scrapato ⇒ recovery lo esegue.
 *
 * VERO JobQueue + chrome shim (pattern S7/S8); per M13 il body REALE della
 * factory è estratto da background/index.js (convenzione SEC-01/S6, non una
 * replica) con getBusiness/scrapeEmailForBusiness mockati.
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js registerJobType('email_scrape').
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(cond)}`); }
}
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
const deferred = () => {
    let res, rej;
    const promise = new Promise((a, b) => { res = a; rej = b; });
    return { promise, resolve: res, reject: rej };
};

// ── chrome shim (stesso pattern di run-s7-retry-backoff-eviction-node.mjs) ──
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
globalThis.chrome = {
    storage: { local: mkArea(localStore), session: mkArea(sessionStore) },
    runtime: { id: 'test', getManifest: () => ({ version: 'test' }), sendMessage: () => {} },
    alarms: { create: () => {}, clear: () => {}, onAlarm: { addListener: () => {} } },
};
function wipeStores() {
    for (const k of Object.keys(localStore)) delete localStore[k];
    for (const k of Object.keys(sessionStore)) delete sessionStore[k];
}

const realSetTimeout = globalThis.setTimeout;
const tick = (ms = 0) => new Promise(r => realSetTimeout(r, ms));

// In testMode calculateBackoff() ritorna ESATTAMENTE 10 (firma affidabile per
// catturare il timer di retry senza farlo scattare — vedi S7).
const BACKOFF_SIGNATURE = 10;
let capturedRetryCb = null;
function interceptRetryTimer() {
    capturedRetryCb = null;
    globalThis.setTimeout = (cb, delay, ...args) => {
        if (delay === BACKOFF_SIGNATURE) { capturedRetryCb = cb; return 987654321; }
        return realSetTimeout(cb, delay, ...args);
    };
}
function restoreSetTimeout() { globalThis.setTimeout = realSetTimeout; }

async function pollUntil(fn, timeoutMs = 3000) {
    const t0 = Date.now();
    while (!fn()) {
        if (Date.now() - t0 > timeoutMs) return false;
        await tick(10);
    }
    return true;
}

const { JobQueue } = await import('../background/jobQueue.js');
const ACTIVE_KEY = 'ghost_map_job_queue.active_jobs';
const QUEUE_KEY = 'ghost_map_job_queue';
const QOPTS = { testMode: true, sameDomainDelayMs: 0 };

const PARAMS_A = { canonicalUrl: 'gm://biz-a', url: 'https://a.example' };

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M12: la coda rifiuta i duplicati per canonicalUrl ━━━\n');

// ── Test 1 (CORE, RED oggi): doppio enqueue stesso canonicalUrl → 1 solo job ─
console.log('Test 1: doppio addTypedJob stesso canonicalUrl (coda in pausa) → 1 job');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', () => async () => 'ok');
    q.pause();

    const id1 = q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    const id2 = q.addTypedJob('email_scrape', { ...PARAMS_A }, {});

    check('un solo job in coda per lo stesso canonicalUrl (M12 CORE)', q.queue.length, 1);
    checkTrue('il duplicato è no-op che ritorna l\'id del job esistente', id2 === id1);
    check('lo skip è contato (skipped, non errore)', q.stats.dedupSkipped, 1);
    checkTrue('nessun failed generato dallo skip', q.stats.failed === 0 && q.failedJobs.length === 0);
}

// ── Test 2: la dedup copre anche i job ATTIVI; il successo libera la chiave ──
console.log('\nTest 2: dedup su job attivo; a successo la chiave torna accodabile');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    const gate = deferred();
    let calls = 0;
    q.registerJobType('email_scrape', () => async () => { calls++; await gate.promise; return 'ok'; });

    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    const active = await pollUntil(() => q.activeJobs.size === 1);
    checkTrue('job dispatchato (attivo, non più in coda)', active);

    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('duplicato respinto mentre il job è ATTIVO', q.queue.length, 0);

    gate.resolve();
    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    checkTrue('job completato a successo', done);
    check('fn eseguita una sola volta (niente doppio scrape)', calls, 1);

    q.pause();
    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('dopo il successo il canonicalUrl è di nuovo accodabile', q.queue.length, 1);
}

// ── Test 3: la dedup copre la finestra di BACKOFF; il re-add dal timer NON è
//    un duplicato (stesso job, una sola ri-esecuzione) ───────────────────────
console.log('\nTest 3: dedup durante il backoff; re-add dal timer = stesso job');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    let calls = 0;
    q.registerJobType('email_scrape', () => async () => {
        calls++;
        if (calls === 1) throw new Error('transient');
        return 'ok';
    });

    interceptRetryTimer();
    try {
        q.addTypedJob('email_scrape', { ...PARAMS_A }, { maxRetries: 3 });
        const drained = await pollUntil(() => q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, retry schedulato (backoff window)', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    // Finestra di backoff: job né in queue né in activeJobs, MA presente.
    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('duplicato respinto durante la finestra di BACKOFF', q.queue.length, 0);

    // Il timer scatta: il re-add dello STESSO job non è un duplicato.
    checkTrue('retry timer catturato', typeof capturedRetryCb === 'function');
    if (typeof capturedRetryCb === 'function') capturedRetryCb();
    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    checkTrue('retry eseguito a successo (re-add non bloccato dalla dedup)', done);
    check('fn eseguita esattamente 2 volte (1 fail + 1 retry)', calls, 2);

    q.pause();
    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('dopo l\'uscita a successo la chiave è di nuovo accodabile', q.queue.length, 1);
}

// ── Test 4: fallimento PERMANENTE libera la chiave (Retry Failed legittimo) ──
console.log('\nTest 4: fallimento permanente → canonicalUrl di nuovo accodabile');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', () => async () => { throw new Error('permanent'); });

    q.addTypedJob('email_scrape', { ...PARAMS_A }, { maxRetries: 0 });
    const done = await pollUntil(() => q.stats.failed === 1, 4000);
    checkTrue('job fallito permanentemente', done);
    await tick(50);

    q.pause();
    const idRetry = q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('re-enqueue post-fallimento ACCETTATO (percorso Retry Failed)', q.queue.length, 1);
    checkTrue('il nuovo job ha un id proprio', typeof idRetry === 'string' && idRetry.length > 0);
}

// ── Test 5: clear() azzera l'indice ──────────────────────────────────────────
console.log('\nTest 5: clear() → indice azzerato, chiave subito riaccodabile');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', () => async () => 'ok');
    q.pause();

    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    q.clear();
    check('coda vuota dopo clear()', q.queue.length, 0);
    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('post-clear il canonicalUrl è accodabile (indice azzerato)', q.queue.length, 1);
}

// ── Test 6: job SENZA canonicalUrl NON vengono dedupati ──────────────────────
console.log('\nTest 6: job senza canonicalUrl (typed generici / closure) mai dedupati');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('generic', () => async () => 'ok');
    q.pause();

    q.addTypedJob('generic', { url: 'https://x.example' }, {});
    q.addTypedJob('generic', { url: 'https://x.example' }, {});
    check('2 typed job senza canonicalUrl accodati entrambi', q.queue.length, 2);

    q.add(async () => 'ok');
    q.add(async () => 'ok');
    check('anche i closure job non sono dedupati', q.queue.length, 4);

    // canonicalUrl DIVERSI: entrambi accodati.
    q.addTypedJob('generic', { canonicalUrl: 'gm://uno' }, {});
    q.addTypedJob('generic', { canonicalUrl: 'gm://due' }, {});
    check('canonicalUrl distinti accodati entrambi', q.queue.length, 6);
}

// ── Test 7: re-idratazione popola l'indice (snapshot + ledger S7) ────────────
console.log('\nTest 7: loadQueue/recovery ricostruiscono l\'indice post-eviction');
{
    // 7a. snapshot queue (storage.local)
    wipeStores();
    localStore[QUEUE_KEY] = {
        version: 1, timestamp: Date.now(), stats: {},
        jobs: [{
            id: 'job_snap_1', type: 'email_scrape', params: { ...PARAMS_A },
            priority: 0, retries: 0, maxRetries: 3, addedAt: Date.now(), domain: null
        }]
    };
    const qa = new JobQueue(QOPTS);
    await tick();
    qa.registerJobType('email_scrape', () => async () => 'ok');
    qa.pause();
    const restoredA = await qa.loadQueue();
    check('snapshot: 1 job restaurato', restoredA, 1);
    qa.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('duplicato respinto contro un job RESTAURATO dallo snapshot', qa.queue.length, 1);

    // 7b. ledger active-jobs S7 (storage.session)
    wipeStores();
    sessionStore[ACTIVE_KEY] = {
        version: 1,
        entries: {
            job_led_1: {
                id: 'job_led_1', type: 'email_scrape', params: { ...PARAMS_A },
                retries: 0, maxRetries: 3, addedAt: Date.now(), domain: null,
                startedAt: Date.now(), persistable: true
            }
        }
    };
    const qb = new JobQueue(QOPTS);
    await tick();
    qb.registerJobType('email_scrape', () => async () => 'ok');
    qb.pause();
    const restoredB = await qb.loadQueue();
    check('ledger: 1 job recuperato (recovery S7 non regredita)', restoredB, 1);
    qb.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('duplicato respinto contro un job RECUPERATO dal ledger', qb.queue.length, 1);

    // 7c. snapshot pre-fix con DUPLICATI (id diversi, stesso canonicalUrl):
    //     il restore stesso deve deduplicare.
    wipeStores();
    localStore[QUEUE_KEY] = {
        version: 1, timestamp: Date.now(), stats: {},
        jobs: [
            { id: 'job_dup_1', type: 'email_scrape', params: { ...PARAMS_A }, priority: 0, retries: 0, maxRetries: 3, addedAt: Date.now(), domain: null },
            { id: 'job_dup_2', type: 'email_scrape', params: { ...PARAMS_A }, priority: 0, retries: 0, maxRetries: 3, addedAt: Date.now(), domain: null },
        ]
    };
    const qc = new JobQueue(QOPTS);
    await tick();
    qc.registerJobType('email_scrape', () => async () => 'ok');
    qc.pause();
    await qc.loadQueue();
    check('snapshot pre-fix con duplicati → un solo job restaurato', qc.queue.length, 1);
}

// ── Test 8: stop() uccide i timer di backoff → chiave liberata in-sessione ──
console.log('\nTest 8: stop() durante il backoff → canonicalUrl riaccodabile in-sessione');
{
    wipeStores();
    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', () => async () => { throw new Error('boom'); });

    interceptRetryTimer();
    try {
        q.addTypedJob('email_scrape', { ...PARAMS_A }, { maxRetries: 3 });
        const drained = await pollUntil(() => q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, retry in backoff', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    // stop() cancella i timer pendenti: il job di backoff non correrà più in
    // questa vita del SW (il ledger S7 resta per il recovery al boot; M13
    // rende innocua l'eventuale doppia esecuzione post-boot).
    await q.stop();
    q.isPaused = true; // restiamo in pausa per ispezionare la coda
    q.addTypedJob('email_scrape', { ...PARAMS_A }, {});
    check('post-stop() il canonicalUrl è di nuovo accodabile (niente leak)', q.queue.length, 1);
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M13: la recovery non ri-esegue business già arricchiti ━━━\n');

// ── Estrazione del sorgente REALE della factory da background/index.js ──────
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
function extractBalanced(src, marker) {
    const start = src.indexOf(marker);
    if (start === -1) return null;
    const open = src.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
    }
    return null;
}
const factorySrc = extractBalanced(idxSrc, "jobQueue.registerJobType('email_scrape'");
checkTrue('sorgente reale della factory email_scrape estratto da background/index.js',
    factorySrc !== null);

const H = {
    logs: [], getBusinessCalls: [], scrapeCalls: [],
    db: new Map(),
};
globalThis.__M13H = H;

const moduleSrc = `
const H = globalThis.__M13H;
const logger = {
    info: () => {}, error: () => {},
    warn: (...a) => H.logs.push(['warn', a.join(' ')]),
    debug: (...a) => H.logs.push(['debug', a.join(' ')]),
};
const getBusiness = async (key) => { H.getBusinessCalls.push(key); return H.db.get(key); };
const scrapeEmailForBusiness = async (b) => { H.scrapeCalls.push(b.googleMapsUrl); return { emails: [] }; };
const jobQueue = { registerJobType: (type, factory) => { H.registered = { type, factory }; } };
${factorySrc});
export const registered = H.registered;
`;
const { registered } = await import(
    'data:text/javascript;base64,' + Buffer.from(moduleSrc).toString('base64')
);
checkTrue('la factory reale si registra come email_scrape', registered?.type === 'email_scrape');

function seedLedger(canonicalUrl, jobId = 'job_m13') {
    sessionStore[ACTIVE_KEY] = {
        version: 1,
        entries: {
            [jobId]: {
                id: jobId, type: 'email_scrape',
                params: { canonicalUrl, url: 'https://m13.example' },
                retries: 0, maxRetries: 3, addedAt: Date.now(), domain: null,
                startedAt: Date.now(), persistable: true
            }
        }
    };
}

// ── Test 9 (CORE, RED oggi): business già emailScraped → recovery = no-op ───
console.log('Test 9: ledger con business GIÀ emailScraped → recovery no-op senza fetch');
{
    wipeStores();
    H.db.clear(); H.scrapeCalls.length = 0; H.getBusinessCalls.length = 0;
    const KEY = 'gm://already-done';
    H.db.set(KEY, { googleMapsUrl: KEY, website: 'https://m13.example', emailScraped: true });
    seedLedger(KEY);

    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', registered.factory);
    const restored = await q.loadQueue();
    check('recovery re-idrata il job dal ledger', restored, 1);

    q.start();
    const done = await pollUntil(() => q.stats.processed === 1, 4000);
    checkTrue('job processato', done);
    check('NESSUN fetch/scrape per il business già arricchito (M13 CORE)',
        H.scrapeCalls.length, 0);
    check('il no-op conta come succeeded (convenzione business-cancellato)',
        q.stats.succeeded, 1);
    check('nessun failed generato dallo skip', q.stats.failed, 0);
}

// ── Test 10 (non-regressione S7): business NON scrapato → recovery esegue ───
console.log('\nTest 10: ledger con business NON scrapato → recovery esegue normalmente');
{
    wipeStores();
    H.db.clear(); H.scrapeCalls.length = 0; H.getBusinessCalls.length = 0;
    const KEY = 'gm://not-yet';
    H.db.set(KEY, { googleMapsUrl: KEY, website: 'https://m13.example', emailScraped: false });
    seedLedger(KEY);

    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', registered.factory);
    const restored = await q.loadQueue();
    check('recovery re-idrata il job dal ledger', restored, 1);

    q.start();
    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    checkTrue('job eseguito a successo', done);
    check('lo scrape VIENE eseguito per il business non ancora arricchito',
        H.scrapeCalls, [KEY]);
}

// ── Test 11 (pin convenzione esistente): business cancellato → no-op null ───
console.log('\nTest 11: business cancellato dal DB → no-op (convenzione esistente)');
{
    wipeStores();
    H.db.clear(); H.scrapeCalls.length = 0; H.getBusinessCalls.length = 0;
    seedLedger('gm://deleted');

    const q = new JobQueue(QOPTS);
    await tick();
    q.registerJobType('email_scrape', registered.factory);
    await q.loadQueue();

    q.start();
    const done = await pollUntil(() => q.stats.processed === 1, 4000);
    checkTrue('job processato', done);
    check('nessuno scrape per il business cancellato', H.scrapeCalls.length, 0);
    check('no-op conta come succeeded', q.stats.succeeded, 1);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: le istanze reali di JobQueue lasciano handle vivi
// (cleanup interval, AutoScaler) che terrebbero il process appeso.
process.exit(failed > 0 ? 1 : 0);

/**
 * S8 — circuit_open è uno skip transitorio-mascherato: NON deve essere
 * contato successo, DEVE essere ritentato, e a budget esaurito DEVE
 * diventare fallimento VISIBILE.
 *
 * Run: node tests/run-s8-circuit-open-retry-node.mjs
 *
 * Bug (ATOMIC_DATAFLOW_MAP §3, email-scraper-v2.js:~1468-1486 +
 * jobQueue.js:~754-769):
 *   Quando il breaker del dominio è aperto, scrapeEmailForBusiness ritorna
 *   { skipped:true, skipReason:'circuit_open' } SENZA salvare nulla sul
 *   business. In _executeJob quel return non-throw viene contato SUCCESSO:
 *   stats.succeeded++, onJobComplete, ledger pulito. Il business non verrà
 *   MAI più arricchito in questa run — silenziosamente.
 *
 * Tassonomia skip (pinnata qui):
 *   TRANSITORI-MASCHERATI (devono ritentare):
 *     - circuit_open (gate d'ingresso esv2) → post-fix: throw CIRCUIT_OPEN
 *       retry-eligible con retryAfterMs = cooldown residuo del breaker.
 *   PERMANENTI-LEGITTIMI (devono restare successo/skip):
 *     - business cancellato dal DB (factory 'email_scrape' → fn ritorna null)
 *     - skipped_invalid_url (BUG-7 — mai fetchato, marcato PRIMA della coda)
 *     - cloudflare_protected (esv2 salva il marker e ritorna: outcome salvato)
 *     - skip del SOLO tab-fallback (interno al job: il risultato principale
 *       viene comunque salvato con lastError → non passa da questo gate)
 *
 * Invarianti guidate:
 *   1. (RED core) breaker aperto → esv2 THROW 'CIRCUIT_OPEN' (flag
 *      circuitOpen, retryAfterMs ≥ cooldown residuo) invece del finto
 *      successo; il gate NON incrementa il failure count del breaker.
 *   2. (RED) JobQueue onora error.retryAfterMs come delay del retry (non il
 *      backoff generico che ribatterebbe sul circuito aperto) e il job resta
 *      nel ledger S7 durante la finestra (eviction-safe). Breaker chiuso al
 *      retry → business arricchito, contato succeeded.
 *   3. (RED) breaker resta aperto oltre maxRetries → fallimento VISIBILE
 *      (stats.failed, failedJobs, onJobFailed) MA senza auto-alimentare i
 *      contatori di sistema: consecutiveFailures (breaker globale coda),
 *      AutoScaler.recordResult(false), domain retry budget.
 *   4. (guard) skip permanenti-legittimi restano successo.
 *   5. (RED) convenzione marcatura permanente: buildCircuitOpenFailureUpdate()
 *      (lib/businessUpdates.js) → { emailScraped:true, scrapedFrom/scrapeError:
 *      'circuit_open', scrapedAt } → export 'scrape_failed' (visibile) e
 *      wiring in index.js onJobFailed.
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

// Intercetta il timer di retry per firma di delay. In testMode il backoff
// generico è ESATTAMENTE 10 (jobQueue.js:1072); i delay dedicati del test
// (7777/5555) non collidono con nessun altro setTimeout della coda.
let capturedRetryCb = null, capturedRetryDelay = null;
function interceptRetryTimer(signatures) {
    capturedRetryCb = null; capturedRetryDelay = null;
    globalThis.setTimeout = (cb, delay, ...args) => {
        if (signatures.includes(delay)) {
            capturedRetryCb = cb; capturedRetryDelay = delay;
            return 987654321;
        }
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
const { createSessionState } = await import('../lib/swState.js');
const ACTIVE_KEY = 'ghost_map_job_queue.active_jobs';
async function ledgerEntries() {
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    return (r[ACTIVE_KEY] && r[ACTIVE_KEY].entries) ? r[ACTIVE_KEY].entries : {};
}

function mkCircuitOpenError(retryAfterMs) {
    const e = new Error('CIRCUIT_OPEN');
    e.circuitOpen = true;
    e.retryAfterMs = retryAfterMs;
    return e;
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ S8: circuit_open non è un successo — retry poi fallimento visibile ━━━\n');

// ── Test 1 (CORE, RED oggi): gate esv2 → throw retry-eligible, non finto skip
console.log('Test 1: breaker aperto → esv2 lancia CIRCUIT_OPEN (no successo silenzioso)');
{
    wipeStores();
    const esv2 = await import('../background/email-scraper-v2.js');
    const circuitState = createSessionState('email_circuit_breaker.v1', {});
    const DOMAIN = 'blocked-s8.example';

    // Apri il breaker: 5 fallimenti HTTP_403 → cooldown 120s, openedAt=now.
    for (let i = 0; i < 5; i++) await esv2.recordCircuitFailure(DOMAIN, 'HTTP_403');
    checkTrue('sanity: circuito aperto per il dominio', await esv2.isCircuitOpen(DOMAIN));

    let threw = null, returned = null;
    try {
        returned = await esv2.scrapeEmailForBusiness(
            { title: 'S8 Biz', website: `https://${DOMAIN}`, googleMapsUrl: 'gm://s8-1' },
            'S8 Biz',
            async () => ({ emails: [], socialLinks: {} })
        );
    } catch (e) { threw = e; }

    checkTrue('gate lancia un errore invece di ritornare skipped-successo (S8 CORE)',
        threw !== null);
    check('messaggio errore = CIRCUIT_OPEN', threw?.message, 'CIRCUIT_OPEN');
    checkTrue('errore flaggato circuitOpen=true (per la JobQueue)', threw?.circuitOpen === true);
    checkTrue('retryAfterMs finito e > 0',
        Number.isFinite(threw?.retryAfterMs) && threw?.retryAfterMs > 0);
    // Delay sensato vs cooldown: HTTP_403 = 120s appena aperto → il retry deve
    // atterrare DOPO la fine del cooldown (finestra half-open), non a 1-30s.
    checkTrue(`retryAfterMs copre il cooldown residuo del breaker (~120s), got ${threw?.retryAfterMs}`,
        (threw?.retryAfterMs ?? 0) >= 110_000 && (threw?.retryAfterMs ?? 0) <= 600_000);
    checkTrue('nessun finto risultato skipped ritornato', returned === null || returned === undefined
        ? true : returned.skipped !== true);

    // Il gate NON deve auto-alimentare il breaker del dominio.
    const st = (await circuitState.get())[DOMAIN];
    check('il gate non incrementa il failure count del breaker', st?.failures, 5);
}

// ── Test 2 (RED oggi): JobQueue onora retryAfterMs; breaker chiuso → arricchito
console.log('\nTest 2: retry col delay del breaker (non backoff generico), poi successo');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();

    let calls = 0;
    q.registerJobType('esv2_sim', () => async () => {
        calls++;
        if (calls === 1) throw mkCircuitOpenError(7777); // breaker aperto al 1° attempt
        return 'enriched';                                // breaker chiuso al retry
    });

    // Intercetta SIA il delay dedicato (7777) SIA il backoff generico testMode
    // (10): oggi la coda usa 10 → capturedRetryDelay=10 → RED sul check.
    interceptRetryTimer([7777, 10]);
    let jobId;
    try {
        jobId = q.addTypedJob('esv2_sim', { biz: 's8' }, { maxRetries: 3 });
        const drained = await pollUntil(() =>
            q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo attempt fallito circuit-open, retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    check('il retry usa error.retryAfterMs (cooldown breaker), NON il backoff generico',
        capturedRetryDelay, 7777);
    check('circuit-open retry-eligible non è contato successo', q.stats.succeeded, 0);

    // Integrazione S7: durante la finestra (anche lunga) il ledger tiene il job.
    await tick(50);
    const during = await ledgerEntries();
    checkTrue(`finestra di attesa breaker: entry ledger S7 presente per ${jobId}`,
        during[jobId] != null);

    // Il breaker "si chiude": il timer scatta, il retry arricchisce.
    checkTrue('retry timer catturato', typeof capturedRetryCb === 'function');
    if (typeof capturedRetryCb === 'function') capturedRetryCb();
    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    checkTrue('al retry (breaker chiuso) il business viene arricchito → succeeded', done);
    check('fn eseguita esattamente 2 volte (gate + retry)', calls, 2);
    check('il retry circuit-open non alimenta consecutiveFailures', q.consecutiveFailures, 0);

    await tick(50);
    const after = await ledgerEntries();
    checkTrue('ledger pulito dopo il successo', after[jobId] === undefined);
}

// ── Test 3 (RED oggi): breaker mai chiuso → fallimento VISIBILE, no self-feed
console.log('\nTest 3: breaker resta aperto oltre maxRetries → failed visibile, niente auto-alimentazione');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();

    // Spia AutoScaler: i fallimenti circuit-open NON devono contare come
    // system-failure (stessa convenzione di esv2:1355-1358 per i blocking).
    const autoScalerFalseCalls = [];
    const realRecordResult = q.autoScaler.recordResult.bind(q.autoScaler);
    q.autoScaler.recordResult = (success, meta) => {
        if (success === false) autoScalerFalseCalls.push(meta);
        return realRecordResult(success, meta);
    };

    let onJobFailedArgs = null;
    q.onJobFailed = (job, error) => { onJobFailedArgs = { job, error }; };

    q.registerJobType('always_circuit_open', () => async () => {
        throw mkCircuitOpenError(5555);
    });

    interceptRetryTimer([5555, 10]);
    try {
        q.addTypedJob('always_circuit_open',
            { url: 'https://blocked-s8.example' }, { maxRetries: 1 });
        const drained = await pollUntil(() =>
            q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo attempt fallito, unico retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    check('anche il retry finale usa il delay dedicato', capturedRetryDelay, 5555);
    if (typeof capturedRetryCb === 'function') capturedRetryCb();

    const done = await pollUntil(() => q.stats.failed === 1, 4000);
    checkTrue('budget esaurito → contato FAILED (mai successo silenzioso)', done);
    check('mai contato succeeded', q.stats.succeeded, 0);
    check('failedJobs registra il fallimento visibile', q.failedJobs.length, 1);
    check('failedJobs porta la ragione CIRCUIT_OPEN', q.failedJobs[0]?.error, 'CIRCUIT_OPEN');
    checkTrue('onJobFailed notificato (fallimento visibile a index.js)',
        onJobFailedArgs !== null && onJobFailedArgs.error?.message === 'CIRCUIT_OPEN');

    // Niente auto-alimentazione dei contatori di sistema:
    check('consecutiveFailures NON incrementato (breaker globale coda non si auto-alimenta)',
        q.consecutiveFailures, 0);
    check('AutoScaler NON riceve system-failure per circuit_open',
        autoScalerFalseCalls.length, 0);
    check('domain retry budget NON incrementato (il dominio è già gated dal breaker)',
        q.domainRetryBudgets.get('blocked-s8.example') === undefined, true);
}

// ── Test 4 (guard): skip permanenti-legittimi restano successo ──────────────
console.log('\nTest 4: skip legittimi (business cancellato / skip esplicito) restano successo');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();

    // Convenzione factory 'email_scrape' (index.js:216-228): business
    // cancellato dal DB → fn ritorna null → job completato, MAI ritentato.
    q.registerJobType('deleted_business', () => async () => null);
    // Skip esplicito con reason DIVERSA da circuit_open: resta completato.
    q.registerJobType('legit_skip', () => async () => (
        { emails: [], skipped: true, skipReason: 'already_scraped' }
    ));

    q.addTypedJob('deleted_business', {}, {});
    q.addTypedJob('legit_skip', {}, {});
    const done = await pollUntil(() => q.stats.processed === 2, 4000);
    checkTrue('entrambi i job processati', done);
    check('skip legittimi contati succeeded', q.stats.succeeded, 2);
    check('nessun failed', q.stats.failed, 0);
    check('nessun retry', q.stats.retried, 0);
}

// ── Test 5 (RED oggi): convenzione di marcatura del fallimento permanente ───
console.log('\nTest 5: marcatura business su fallimento permanente (convenzione BUG-7/cloudflare)');
{
    const bu = await import('../lib/businessUpdates.js');
    checkTrue('buildCircuitOpenFailureUpdate esportata da lib/businessUpdates.js',
        typeof bu.buildCircuitOpenFailureUpdate === 'function');
    check('costante SSOT CIRCUIT_OPEN_MARKER', bu.CIRCUIT_OPEN_MARKER, 'circuit_open');

    const upd = typeof bu.buildCircuitOpenFailureUpdate === 'function'
        ? bu.buildCircuitOpenFailureUpdate() : {};
    check('marca emailScraped:true (esce dal candidate set automatico)', upd.emailScraped, true);
    check('scrapedFrom = circuit_open', upd.scrapedFrom, 'circuit_open');
    check('scrapeError = circuit_open (visibile in export e Retry Failed)', upd.scrapeError, 'circuit_open');
    checkTrue('scrapedAt stampato', typeof upd.scrapedAt === 'number' && upd.scrapedAt > 0);
    checkTrue('NON azzera email (merge preserva enrichment precedente)', !('email' in upd));

    const { deriveScrapeStatus } = await import('../lib/exportSanitize.js');
    check('export: status visibile scrape_failed (mai success/no_email)',
        deriveScrapeStatus({ ...upd }, ''), 'scrape_failed');

    // Wiring index.js: onJobFailed marca il business CIRCUIT_OPEN (pattern
    // statico, come run-save-dead-letter-node.mjs per il routing di index.js).
    const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
    checkTrue('index.js onJobFailed marca il business con buildCircuitOpenFailureUpdate',
        /onJobFailed[\s\S]{0,2500}buildCircuitOpenFailureUpdate\(/.test(idxSrc));
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: JobQueue/AutoScaler lasciano handle vivi.
process.exit(failed > 0 ? 1 : 0);

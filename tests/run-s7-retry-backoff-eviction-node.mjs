/**
 * background/jobQueue.js — S7: retry-backoff window is eviction-safe (RED).
 *
 * Run: node tests/run-s7-retry-backoff-eviction-node.mjs
 *
 * Bug (ATOMIC_DATAFLOW_MAP §3, jobQueue.js:~749-778 + ~817-821):
 *   Quando un job fallisce retry-eligible, _executeJob schedula il retry con
 *   setTimeout(backoff) — ma il finally rimuove il job da activeJobs E dal
 *   ledger session (_unpersistActiveJob) SEMPRE, anche a retry pendente.
 *   Durante la finestra di backoff (fino a ~30s) il job vive SOLO nella
 *   closure del setTimeout: se il SW MV3 viene evitto in quella finestra il
 *   job svanisce in silenzio (la recovery al boot re-idrata solo dal ledger,
 *   dove il job non c'è più; saveQueue serializza union(activeJobs, queue),
 *   e il job non è in nessuna delle due).
 *
 * Invarianti guidate (VERO JobQueue, chrome shim, pattern del test F2):
 *   1. CORE (RED oggi): job fallito retry-eligible → eviction durante il
 *      backoff (timer MAI scattato, istanza scartata) → un'istanza fresca
 *      DEVE recuperare il job via loadQueue()/_recoverOrphanedActiveJobs.
 *   2. SW vivo: il timer scatta → il job viene ri-eseguito UNA sola volta,
 *      nessun duplicato, e a successo il ledger è pulito.
 *   3. Max attempts esauriti → nessuno zombie nel ledger, nessuna
 *      resurrezione alla recovery.
 *   4. clear() durante il backoff → il job NON risorge al boot successivo
 *      (coerenza BG-12: clear esplicito = niente phantom job).
 */

import { CONFIG } from '../lib/config.js';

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

// ── chrome shim (stesso pattern di run-jobqueue-persist-atomic-node.mjs) ──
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

// In testMode calculateBackoff() ritorna ESATTAMENTE 10 (jobQueue.js:1010) e
// nessun altro setTimeout della coda usa delay=10 (sleep: 0/50/100; circuit:
// circuitBreakerTimeout+1000) → il delay è una firma affidabile per catturare
// il timer di retry senza farlo scattare (= simulazione eviction).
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

async function ledgerEntries() {
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    return (r[ACTIVE_KEY] && r[ACTIVE_KEY].entries) ? r[ACTIVE_KEY].entries : {};
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ S7: retry-backoff window sopravvive all\'eviction SW ━━━\n');

// ── Test 1 (CORE, RED oggi): eviction durante il backoff → recovery dal ledger
console.log('Test 1: eviction durante il backoff → job recuperabile dal ledger');
{
    wipeStores();
    const q1 = new JobQueue({ testMode: true });
    await tick(); // lascia esaurire _restoreCircuitOnce

    q1.registerJobType('email_scrape', () => async () => { throw new Error('boom'); });

    interceptRetryTimer();
    let jobId;
    try {
        jobId = q1.addTypedJob('email_scrape', { biz: 1 }, { maxRetries: 3 });
        const drained = await pollUntil(() =>
            q1.stats.retried === 1 && q1.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    checkTrue('retry timer catturato (mai scattato = eviction simulata)',
        typeof capturedRetryCb === 'function');
    await tick(50); // lascia assestare i write fire-and-forget sul ledger

    // Finestra di backoff: il job non è né in queue né in activeJobs...
    check('backoff window: queue vuota', q1.queue.length, 0);
    check('backoff window: nessun job attivo', q1.activeJobs.size, 0);
    // ...quindi il ledger è l'UNICO riferimento che sopravvive all'eviction.
    const entries = await ledgerEntries();
    checkTrue(`backoff window: entry ledger presente per ${jobId} (S7 CORE)`,
        entries[jobId] != null);
    check('entry ledger porta il retry count aggiornato',
        entries[jobId]?.retries, 1);

    // Eviction: l'istanza q1 viene scartata (timer mai scattato). Boot di un
    // SW nuovo: istanza fresca + loadQueue() (stesso percorso di index.js:427).
    const q2 = new JobQueue({ testMode: true });
    await tick();
    q2.registerJobType('email_scrape', () => async () => 'ok');
    const restored = await q2.loadQueue();

    check('recovery post-eviction: 1 job recuperato', restored, 1);
    check('job recuperato con id preservato', q2.queue[0]?.id, jobId);
    check('retry count bumpato dalla recovery (1 live + 1 recovery)',
        q2.queue[0]?.retries, 2);
    checkTrue('fn ricostruita dalla factory', typeof q2.queue[0]?.fn === 'function');
}

// ── Test 2: SW vivo — timer scatta, UNA sola ri-esecuzione, ledger pulito ────
console.log('\nTest 2: SW vivo — timer scatta, una sola ri-esecuzione, niente duplicati');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();

    let calls = 0;
    q.registerJobType('flaky', () => async () => {
        calls++;
        if (calls === 1) throw new Error('transient');
        return 'ok';
    });

    interceptRetryTimer();
    let jobId;
    try {
        jobId = q.addTypedJob('flaky', { biz: 2 }, { maxRetries: 3 });
        const drained = await pollUntil(() =>
            q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    const during = await ledgerEntries();
    check('durante il backoff: ledger ha ESATTAMENTE 1 entry (no duplicati)',
        Object.keys(during).length, 1);

    // Il SW sopravvive: il backoff scade.
    checkTrue('retry timer catturato', typeof capturedRetryCb === 'function');
    if (typeof capturedRetryCb === 'function') capturedRetryCb();

    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    checkTrue('retry eseguito a successo', done);
    check('fn eseguita esattamente 2 volte (1 fail + 1 retry, MAI di più)', calls, 2);
    check('queue vuota a fine run', q.queue.length, 0);

    await tick(50);
    const after = await ledgerEntries();
    checkTrue(`ledger pulito dopo il successo (niente zombie per ${jobId})`,
        after[jobId] === undefined);
}

// ── Test 3: max attempts esauriti → nessuno zombie, nessuna resurrezione ────
console.log('\nTest 3: max attempts esauriti → ledger pulito, nessuna resurrezione');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();
    q.registerJobType('always_fails', () => async () => { throw new Error('permanent'); });

    interceptRetryTimer();
    try {
        q.addTypedJob('always_fails', { biz: 3 }, { maxRetries: 1 });
        const drained = await pollUntil(() =>
            q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, unico retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    checkTrue('retry timer catturato', typeof capturedRetryCb === 'function');
    if (typeof capturedRetryCb === 'function') capturedRetryCb();

    const done = await pollUntil(() => q.stats.failed === 1, 4000);
    checkTrue('secondo tentativo fallito permanentemente', done);
    check('failedJobs registra il fallimento', q.failedJobs.length, 1);

    await tick(50);
    const after = await ledgerEntries();
    check('ledger senza zombie a budget esaurito', Object.keys(after).length, 0);

    const q2 = new JobQueue({ testMode: true });
    await tick();
    q2.registerJobType('always_fails', () => async () => 'ok');
    const restored = await q2.loadQueue();
    check('recovery non risuscita il job esausto', restored, 0);
}

// ── Test 4: clear() durante il backoff → niente phantom job al boot dopo ────
console.log('\nTest 4: clear() durante il backoff → nessuna resurrezione al boot');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();
    q.registerJobType('email_scrape', () => async () => { throw new Error('boom'); });

    interceptRetryTimer();
    try {
        q.addTypedJob('email_scrape', { biz: 4 }, { maxRetries: 3 });
        const drained = await pollUntil(() =>
            q.stats.retried === 1 && q.activeJobs.size === 0);
        checkTrue('primo tentativo fallito, retry schedulato', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    q.clear(); // l'utente svuota la coda: il retry pendente NON deve risorgere
    await tick(50); // lascia assestare lo scrub fire-and-forget del ledger

    const q2 = new JobQueue({ testMode: true });
    await tick();
    q2.registerJobType('email_scrape', () => async () => 'ok');
    const restored = await q2.loadQueue();
    check('nessun job risorto dopo clear() esplicito', restored, 0);
    check('queue del nuovo SW vuota', q2.queue.length, 0);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: le istanze reali di JobQueue lasciano handle vivi
// (cleanup interval, AutoScaler) che terrebbero il process appeso.
process.exit(failed > 0 ? 1 : 0);

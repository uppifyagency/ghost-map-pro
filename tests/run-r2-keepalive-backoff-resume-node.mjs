/**
 * R2 — review 2026-08-18 dei commit fed8051 (M11) e 774e281 (M9/M10):
 * tre buchi CONFERMATI, ciascuno riprodotto qui (RED pre-fix).
 *
 * Run: node tests/run-r2-keepalive-backoff-resume-node.mjs
 *
 * R2-F1 (HIGH, M11-F1) — backoff invisibile alla derivazione keepalive:
 *   Un job in retry-backoff (jobQueue.js ~851-879, S7) non è né `active` né
 *   `pending`: vive solo nella closure del setTimeout + nel ledger S7.
 *   `getStatus()` non lo espone e `_isAnyFlowObservablyActive()`
 *   (background/index.js) non lo vede ⇒ se era l'ultimo job, onQueueEmpty →
 *   stopKeepAlive cancella l'alarm (e il self-heal del tick pure) ⇒ SW evitto
 *   ⇒ il timer di retry muore. Il ledger S7 recupererebbe il job al PROSSIMO
 *   boot, ma senza keepalive non c'è un prossimo boot finché l'utente non
 *   riapre la UI: la run si blocca in silenzio.
 *   FIX atteso: getStatus() espone `backoff` (conteggio finestre di backoff
 *   VIVE) e la derivazione conta `backoff>0 && !isPaused` come attività.
 *   Coerenza: stop() cancella i timer (BGW-H2) ⇒ deve azzerare il conteggio
 *   live (le entry ledger restano per la recovery al boot, e un clear()
 *   successivo deve ancora scrubbarle — niente regressione S7/BG-12).
 *
 * R2-F2 (MED, M11-F2) — pausa+resume perde il keepalive:
 *   'stop_email_scraping' = jobQueue.pause() + stopKeepAlive (pausa utente =
 *   NON observably active BY DESIGN M11: SW libero di dormire in pausa; la
 *   coda persistita si re-idrata + auto-resume al boot successivo, che
 *   avviene alla prossima interazione utente — in pausa è il comportamento
 *   voluto). Ma 'resume_email_scraping' chiamava solo jobQueue.resume():
 *   la run ripartiva SENZA alarm ⇒ eviction a metà run.
 *   FIX atteso: il resume RI-ARMA startKeepAlive('email-scraping') quando la
 *   coda ha lavoro (pending/active/backoff); a coda vuota non arma nulla
 *   (un alarm inutile verrebbe comunque self-healato al primo tick).
 *
 * R2-F3 (MED, residuo M9/M10) — update_config applica raw e mente:
 *   Il case deprecato applicava valori RAW (niente clampSetting: NaN da
 *   60000/'abc', maxConcurrent illimitato) e post-M10 rispondeva
 *   `applied:true` incondizionato. FIX atteso: clampSetting() (M9, single
 *   source of truth), skip dei non-numerici, e risposta onesta:
 *   { status:'updated', applied:{...campi davvero applicati} } oppure
 *   applied:false se nulla è stato applicato.
 *
 * Esercita il SORGENTE REALE: JobQueue vero (pattern run-s7) + estrazione
 * da background/index.js (convenzione SEC-01/S6/M11 — non una replica).
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js (case resume_email_scraping,
 * case update_config, _isAnyFlowObservablyActive, startKeepAlive,
 * stopKeepAlive, listener onAlarm) e background/jobQueue.js (getStatus,
 * stop, clear, retry branch di _executeJob).
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const check = (label, actual, expected) => {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const AsyncFunction = Object.getPrototypeOf(async function () { }).constructor;

// ── chrome shim (stesso pattern di run-s7) ───────────────────────────────────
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
    runtime: { id: 'test', getManifest: () => ({ version: 'test' }), sendMessage: () => { } },
    alarms: { create: () => { }, clear: () => { }, onAlarm: { addListener: () => { } } },
};
function wipeStores() {
    for (const k of Object.keys(localStore)) delete localStore[k];
    for (const k of Object.keys(sessionStore)) delete sessionStore[k];
}

const realSetTimeout = globalThis.setTimeout;
const tick = (ms = 0) => new Promise(r => realSetTimeout(r, ms));
async function pollUntil(fn, timeoutMs = 3000) {
    const t0 = Date.now();
    while (!fn()) {
        if (Date.now() - t0 > timeoutMs) return false;
        await tick(10);
    }
    return true;
}

// In testMode calculateBackoff() ritorna ESATTAMENTE 10 e nessun altro
// setTimeout della coda usa delay=10 → firma affidabile per catturare il
// timer di retry senza farlo scattare (pattern run-s7).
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

const { JobQueue } = await import('../background/jobQueue.js');
const ACTIVE_KEY = 'ghost_map_job_queue.active_jobs';
async function ledgerEntries() {
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    return (r[ACTIVE_KEY] && r[ACTIVE_KEY].entries) ? r[ACTIVE_KEY].entries : {};
}

// ── Estrazione del sorgente REALE di index.js ────────────────────────────────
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
function sliceCase(src, caseMarker, nextCaseMarker) {
    const start = src.indexOf(caseMarker);
    const end = src.indexOf(nextCaseMarker);
    if (start === -1 || end === -1 || end <= start) return null;
    return src.slice(start, end);
}

const holdersDecl = (idxSrc.match(/^const _keepAliveHolders = new Set\(\);$/m) || [null])[0];
const helperSrc = extractBalanced(idxSrc, '\nfunction _isAnyFlowObservablyActive(') || '';
const startSrc = extractBalanced(idxSrc, '\nfunction startKeepAlive(');
const stopSrc = extractBalanced(idxSrc, '\nfunction stopKeepAlive(');
const listenerSrc = extractBalanced(idxSrc, 'chrome.alarms.onAlarm.addListener((alarm) => {');
const resumeCase = sliceCase(idxSrc, "case 'resume_email_scraping':", "case 'drain_save_dead_letter':");
const updConfigCase = sliceCase(idxSrc, "case 'update_config':", "case 'start_email_scraping':");
const limitsDecl = (idxSrc.match(/^const SETTINGS_LIMITS = \{[\s\S]*?\n\};/m) || [''])[0];
const clampDecl = extractBalanced(idxSrc, 'function clampSetting(') || '';
const clampPrelude = `${limitsDecl}\n${clampDecl}\n`;

ok('estratti: holders/helper/start/stop/listener', !!(holdersDecl && helperSrc && startSrc && stopSrc && listenerSrc));
ok('estratti: case resume_email_scraping', resumeCase !== null);
ok('estratti: case update_config + clampSetting/SETTINGS_LIMITS', !!(updConfigCase && limitsDecl && clampDecl));

// ── Harness keepalive (pattern M11: modulo data: sul sorgente reale) ─────────
const H = {
    registry: { alarms: new Map(), handlers: [] },
    platformCalls: 0,
    initialized: true,
    stoppedByCircuit: false,
    queueStatus: () => ({ pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false }),
    areaStatus: () => ({ isRunning: false, isPaused: false, stats: {} }),
};
globalThis.__R2H = H;
Object.defineProperty(globalThis, '_initialized', { get: () => H.initialized, configurable: true });

let _lifeNonce = 0;
async function makeLife() {
    const handlersBefore = H.registry.handlers.length;
    const moduleSrc = `// vita SW r2 #${++_lifeNonce}
const H = globalThis.__R2H;
const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const chrome = {
    alarms: {
        create: (name, cfg) => { H.registry.alarms.set(name, cfg); },
        clear: (name) => { H.registry.alarms.delete(name); return Promise.resolve(true); },
        onAlarm: { addListener: (fn) => { H.registry.handlers.push(fn); } },
    },
    runtime: { getPlatformInfo: () => { H.platformCalls++; return Promise.resolve({ os: 'mac' }); } },
};
const jobQueue = {
    getStatus: () => H.queueStatus(),
    get _stoppedByCircuit() { return H.stoppedByCircuit; },
};
const AreaSearch = { status: () => H.areaStatus() };
${holdersDecl}
${helperSrc}
${startSrc}
${stopSrc}
${listenerSrc});
export { startKeepAlive, stopKeepAlive };
export const _holders = _keepAliveHolders;
`;
    const mod = await import('data:text/javascript;base64,' + Buffer.from(moduleSrc).toString('base64'));
    const handler = H.registry.handlers[handlersBefore];
    return { ...mod, fireTick: async () => { handler({ name: 'keepalive' }); await tick(0); } };
}
const alarmAlive = () => H.registry.alarms.has('keepalive');
const resetWorld = () => {
    H.registry.alarms.clear();
    H.registry.handlers.length = 0;
    H.platformCalls = 0;
    H.initialized = true;
    H.stoppedByCircuit = false;
    H.queueStatus = () => ({ pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false });
    H.areaStatus = () => ({ isRunning: false, isPaused: false, stats: {} });
};

// ════════════════════════════════════════════════════════════════════════════
// R2-F1 — parte jobQueue: getStatus() espone le finestre di backoff VIVE
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R2-F1a: getStatus().backoff = finestre di backoff vive (JobQueue reale) ━━━');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();
    // Flaky-once (pattern run-s7 Test 2): fallisce il primo tentativo, il
    // retry riesce — così dopo il timer NON si apre una nuova finestra.
    let calls = 0;
    q.registerJobType('email_scrape', () => async () => {
        calls++;
        if (calls === 1) throw new Error('boom');
        return 'ok';
    });

    interceptRetryTimer();
    try {
        q.addTypedJob('email_scrape', { biz: 'r2' }, { maxRetries: 3 });
        const drained = await pollUntil(() => q.stats.retried === 1 && q.activeJobs.size === 0);
        ok('setup: primo tentativo fallito, retry in backoff', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    const st = q.getStatus();
    check('finestra di backoff: active=0 e pending=0 (il job è invisibile a M11 pre-fix)',
        [st.active, st.pending], [0, 0]);
    check('R2-F1 CORE: getStatus().backoff conta la finestra di backoff', st.backoff, 1);

    // Il timer scatta → il job re-entra in coda, va a successo → backoff 0.
    ok('retry timer catturato', typeof capturedRetryCb === 'function');
    if (typeof capturedRetryCb === 'function') capturedRetryCb();
    const done = await pollUntil(() => q.stats.succeeded === 1, 4000);
    ok('retry eseguito a successo', done);
    check('finestra chiusa → getStatus().backoff torna 0', q.getStatus().backoff, 0);
    await q.stop(); // teardown
}

console.log('\n━━━ R2-F1b: stop() azzera il conteggio live; clear() dopo stop() scrubba ancora il ledger ━━━');
{
    wipeStores();
    const q = new JobQueue({ testMode: true });
    await tick();
    q.registerJobType('email_scrape', () => async () => { throw new Error('boom'); });

    interceptRetryTimer();
    let jobId;
    try {
        jobId = q.addTypedJob('email_scrape', { biz: 'r2b' }, { maxRetries: 3 });
        const drained = await pollUntil(() => q.stats.retried === 1 && q.activeJobs.size === 0);
        ok('setup: job in finestra di backoff', drained);
    } finally {
        restoreSetTimeout();
    }
    await tick(50);

    // stop() cancella i timer (BGW-H2): la finestra non è più VIVA. Il ledger
    // però resta (recovery al boot, by design S7/M12) finché un clear()
    // esplicito non lo scrubba.
    await q.stop();
    check('dopo stop(): backoff live = 0 (timer morti — niente alarm eterno)', q.getStatus().backoff, 0);
    const entriesAfterStop = await ledgerEntries();
    ok('dopo stop(): entry ledger ANCORA presente (boot recovery by design)',
        entriesAfterStop[jobId] != null);

    q.clear();
    await tick(50);
    const entriesAfterClear = await ledgerEntries();
    ok('clear() dopo stop(): entry ledger scrubbata (niente phantom S7/BG-12)',
        entriesAfterClear[jobId] === undefined);

    const q2 = new JobQueue({ testMode: true });
    await tick();
    q2.registerJobType('email_scrape', () => async () => 'ok');
    const restored = await q2.loadQueue();
    check('boot dopo stop()+clear(): nessuna resurrezione', restored, 0);
}

// ════════════════════════════════════════════════════════════════════════════
// R2-F1 — parte index.js: la derivazione conta il backoff come attività
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R2-F1c: _isAnyFlowObservablyActive vede il backoff (derivazione keepalive) ━━━');
{
    resetWorld();
    const sw = await makeLife();
    // Run attiva con l'ULTIMO job appena entrato in backoff: coda drenata,
    // nessun attivo, backoff=1. onQueueEmpty scatta e chiama stopKeepAlive.
    H.queueStatus = () => ({ pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, backoff: 1 });
    sw.startKeepAlive('email-scraping');
    ok('alarm armato dalla run', alarmAlive());

    sw.stopKeepAlive('email-scraping'); // onQueueEmpty sull'ultimo job → backoff pendente
    ok('R2-F1 CORE: stopKeepAlive con job in backoff → alarm SOPRAVVIVE', alarmAlive());

    await sw.fireTick();
    ok('tick self-heal con job in backoff → alarm SOPRAVVIVE', alarmAlive());

    // Il retry scatta, fallisce definitivamente → onQueueEmpty di nuovo, backoff=0.
    H.queueStatus = () => ({ pending: 0, queued: 0, active: 0, failed: 1, isProcessing: false, isPaused: false, circuitOpen: false, backoff: 0 });
    sw.stopKeepAlive('email-scraping');
    ok('backoff esaurito e coda vuota → alarm CANCELLATO (niente alarm eterno)', !alarmAlive());
}
{
    // Semantica pausa (coerente con M11 Test 7): in pausa UTENTE il backoff
    // NON tiene vivo il SW — pause() non cancella i timer, quindi se il SW
    // sopravvive il timer sposta il job in `pending` (parcheggiato); se viene
    // evitto, il ledger S7 lo recupera al boot della prossima interazione —
    // che in pausa è comunque il prerequisito per riprendere.
    resetWorld();
    const sw = await makeLife();
    H.registry.alarms.set('keepalive', { delayInMinutes: 0.5, periodInMinutes: 0.5 });
    H.queueStatus = () => ({ pending: 2, queued: 2, active: 0, failed: 0, isProcessing: false, isPaused: true, circuitOpen: false, backoff: 1 });
    sw.stopKeepAlive('email-scraping');
    ok('pausa UTENTE con backoff pendente → alarm CANCELLATO (SW libero di dormire, design M11)', !alarmAlive());
}

// ════════════════════════════════════════════════════════════════════════════
// R2-F2 — resume_email_scraping ri-arma il keepalive
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R2-F2: pausa+resume — il resume RI-ARMA il keepalive ━━━');

async function runResumeCase({ status, startKeepAliveSpy }) {
    const jobQueue = {
        resumeCalls: 0,
        resume() { this.resumeCalls++; },
        getStatus: () => status,
    };
    const fn = new AsyncFunction(
        'message', 'jobQueue', 'logger', 'startKeepAlive',
        `switch ('resume_email_scraping') {\n${resumeCase}\n}`
    );
    const resp = await fn({ action: 'resume_email_scraping' }, jobQueue,
        { info() { }, warn() { }, error() { }, debug() { } }, startKeepAliveSpy);
    return { resp, jobQueue };
}

{
    // Scenario reale: pausa utente ha rilasciato l'alarm (design M11), il
    // resume riparte con lavoro pendente → DEVE ri-armare il keepalive.
    const armed = [];
    const { resp, jobQueue } = await runResumeCase({
        status: { pending: 7, queued: 7, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, backoff: 0 },
        startKeepAliveSpy: (h) => armed.push(h),
    });
    check('jobQueue.resume() chiamato (comportamento invariato)', jobQueue.resumeCalls, 1);
    check('R2-F2 CORE: resume con lavoro pendente → startKeepAlive ri-armato', armed, ['email-scraping']);
    check('risposta convenzionale invariata', resp, { status: 'resumed', pending: 7, active: 0 });
}
{
    // Job in backoff al momento del resume: è lavoro anche lui.
    const armed = [];
    await runResumeCase({
        status: { pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, backoff: 1 },
        startKeepAliveSpy: (h) => armed.push(h),
    });
    check('resume con solo un backoff pendente → keepalive comunque armato', armed, ['email-scraping']);
}
{
    // Resume spurio a coda vuota: NON armare un alarm che il primo tick
    // self-healerebbe comunque.
    const armed = [];
    const { resp } = await runResumeCase({
        status: { pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, backoff: 0 },
        startKeepAliveSpy: (h) => armed.push(h),
    });
    check('resume a coda vuota → nessun alarm armato', armed, []);
    check('risposta comunque convenzionale', resp, { status: 'resumed', pending: 0, active: 0 });
}

// ════════════════════════════════════════════════════════════════════════════
// R2-F3 — update_config: clamp M9 + risposta onesta
// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R2-F3: update_config clampa (M9) e risponde quello che ha DAVVERO applicato ━━━');

async function runUpdateConfig({ message, jobQueue, CONFIG, safeMerge }) {
    const fn = new AsyncFunction(
        'message', 'jobQueue', 'logger', 'CONFIG', 'safeMerge',
        `${clampPrelude}\nswitch ('update_config') {\n${updConfigCase}\n}`
    );
    return fn(message, jobQueue, { info() { }, warn() { }, error() { }, debug() { } },
        CONFIG || { selectors: {} },
        safeMerge || ((target, src) => Object.assign(target, src)));
}
const mkQueue = () => ({ maxConcurrent: 3, meanDelayMs: 1500, jitterStdDev: 375 });

{
    // Fuori range: clampati (M9), risposta onesta sui valori EFFETTIVI.
    const jobQueue = mkQueue();
    const resp = await runUpdateConfig({ message: { settings: { maxConcurrent: 99, rateLimit: 1000 } }, jobQueue });
    check('maxConcurrent=99 → clampato a 5 (era applicato RAW)', jobQueue.maxConcurrent, 5);
    check('rateLimit=1000 → clampato a 60/min → meanDelayMs=1000 (era 60ms hammering)', jobQueue.meanDelayMs, 1000);
    check('jitter coerente col mean clampato', jobQueue.jitterStdDev, 250);
    check('risposta onesta: applied riporta i valori clampati davvero applicati',
        resp, { status: 'updated', applied: { maxConcurrent: 5, rateLimit: 60 } });
}
{
    // Non-numerici: skip totale (niente NaN in memoria) + applied:false.
    const jobQueue = mkQueue();
    const resp = await runUpdateConfig({ message: { settings: { maxConcurrent: 'abc', rateLimit: 'abc' } }, jobQueue });
    check('maxConcurrent="abc" → NON applicato (niente NaN)', jobQueue.maxConcurrent, 3);
    check('rateLimit="abc" → meanDelayMs intatto (pre-fix: NaN)', jobQueue.meanDelayMs, 1500);
    check('R2-F3 CORE: nulla applicato → applied:false (pre-fix mentiva applied:true)',
        resp, { status: 'updated', applied: false });
}
{
    // Valido in range: applicato tal quale, risposta onesta.
    const jobQueue = mkQueue();
    const resp = await runUpdateConfig({ message: { settings: { rateLimit: 30 } }, jobQueue });
    check('rateLimit=30 in range → meanDelayMs=2000 (comportamento invariato)', jobQueue.meanDelayMs, 2000);
    check('applied riflette il solo campo applicato', resp, { status: 'updated', applied: { rateLimit: 30 } });
}
{
    // Ramo selectors: safeMerge invariato, conta come applicato.
    const merges = [];
    const CONFIG = { selectors: { existing: 'x' } };
    const resp = await runUpdateConfig({
        message: { config: { selectors: { title: 'h1.new' } } },
        jobQueue: mkQueue(), CONFIG,
        safeMerge: (t, s) => { merges.push(s); Object.assign(t, s); },
    });
    check('safeMerge sui selectors ancora invocato', merges, [{ title: 'h1.new' }]);
    check('selectors contano come applicati', resp, { status: 'updated', applied: { selectors: true } });
}
{
    // Messaggio vuoto: risposta definita (pin M10) ma onesta.
    const resp = await runUpdateConfig({ message: {}, jobQueue: mkQueue() });
    check('messaggio vuoto → { status, applied:false }', resp, { status: 'updated', applied: false });
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed > 0 ? 1 : 0);

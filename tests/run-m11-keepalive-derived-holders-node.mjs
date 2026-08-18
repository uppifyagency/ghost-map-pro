/**
 * M11 — keepalive holder-refcount muore con l'eviction del SW.
 *
 * Il refcount `_keepAliveHolders` (background/index.js) è un Set IN-MEMORY:
 * dopo un'eviction riparte VUOTO mentre l'alarm 'keepalive' (chrome.alarms,
 * persistente) e i flussi che protegge sopravvivono (jobQueue re-idratata da
 * S7/auto-resume, TURBO_STATE session-backed). Il primo stopKeepAlive() della
 * nuova vita trova size 0 e CANCELLA l'alarm mentre l'ALTRO flusso è ancora
 * vivo ⇒ il SW può venire evitto a metà del flusso superstite.
 *
 * Run: node tests/run-m11-keepalive-derived-holders-node.mjs
 *
 * FIX atteso (Opzione B — stato DERIVATO, non contato):
 *   • `_isAnyFlowObservablyActive()` deriva l'attività dallo stato già
 *     eviction-safe: jobQueue.getStatus() (active>0; pending>0 non parcheggiati
 *     dall'UTENTE; halt da circuit-breaker con restart-timer pendente via
 *     `_stoppedByCircuit`) e AreaSearch.status().isRunning (TURBO_STATE).
 *   • stopKeepAlive cancella l'alarm SOLO se nessun holder E nessun flusso
 *     osservabilmente attivo (il Set resta il fast-path della stessa vita).
 *   • Il tick dell'alarm si AUTO-SANA: a init completato (`_initialized`),
 *     se nessun flusso è attivo cancella alarm+holders — copre il flusso
 *     crashato senza stop e l'alarm fantasma post-eviction (niente TTL).
 *
 * Esercita il SORGENTE REALE (estrazione da background/index.js, convenzione
 * SEC-01/S6 — non una replica) con chrome.alarms/jobQueue/AreaSearch mockati.
 * L'eviction è simulata re-importando il modulo (Set fresco) sullo STESSO
 * registro alarms (gli alarm chrome sopravvivono all'eviction).
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js (startKeepAlive,
 * stopKeepAlive, stopKeepAliveAll, listener onAlarm 'keepalive').
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};
const tick0 = () => new Promise(r => setTimeout(r, 0));

// ── Estrazione del sorgente REALE ────────────────────────────────────────────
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

const holdersDecl = (idxSrc.match(/^const _keepAliveHolders = new Set\(\);$/m) || [null])[0];
const startSrc = extractBalanced(idxSrc, '\nfunction startKeepAlive(');
const stopSrc = extractBalanced(idxSrc, '\nfunction stopKeepAlive(');
const stopAllSrc = extractBalanced(idxSrc, '\nfunction stopKeepAliveAll(');
// Il listener keepalive è l'unico addListener NON optional-chained (il B1-3
// gmp-init-retry usa `chrome.alarms?.onAlarm?.addListener?.`).
const listenerSrc = extractBalanced(idxSrc, 'chrome.alarms.onAlarm.addListener((alarm) => {');
// Post-fix: helper derivato. Pre-fix assente → stringa vuota (il modulo compila,
// i test comportamentali vanno RED).
const helperSrc = extractBalanced(idxSrc, '\nfunction _isAnyFlowObservablyActive(') || '';

ok('holders Set estratto (const _keepAliveHolders = new Set())', holdersDecl !== null);
ok('startKeepAlive estratto', startSrc !== null);
ok('stopKeepAlive estratto', stopSrc !== null);
ok('stopKeepAliveAll estratto', stopAllSrc !== null);
ok('listener onAlarm keepalive estratto', listenerSrc !== null);
ok('listener estratto è quello del keepalive (contiene il check sul nome)',
    (listenerSrc || '').includes("alarm.name === 'keepalive'"));

// ── Harness condiviso ────────────────────────────────────────────────────────
const idleQueue = () => ({ pending: 0, queued: 0, active: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false });

const H = {
    registry: { alarms: new Map(), handlers: [] },  // persiste tra le "vite" (chrome.alarms sopravvive)
    platformCalls: 0,
    initialized: true,
    stoppedByCircuit: false,
    queueStatus: idleQueue,
    areaStatus: () => ({ isRunning: false, isPaused: false, stats: {} }),
};
globalThis.__M11H = H;
// `_initialized` è una `let` module-level in index.js; nell'harness è un getter
// globale così i test la commutano senza ri-importare.
Object.defineProperty(globalThis, '_initialized', { get: () => H.initialized, configurable: true });

let _lifeNonce = 0;
async function makeLife() {
    const handlersBefore = H.registry.handlers.length;
    const moduleSrc = `// vita SW #${++_lifeNonce} (eviction = Set holders fresco, alarms condivisi)
const H = globalThis.__M11H;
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
${stopAllSrc}
${listenerSrc});
export { startKeepAlive, stopKeepAlive, stopKeepAliveAll };
export const _holders = _keepAliveHolders;
`;
    const mod = await import('data:text/javascript;base64,' + Buffer.from(moduleSrc).toString('base64'));
    const handler = H.registry.handlers[handlersBefore];
    return {
        ...mod,
        // Il tick reale è sync (la clear non è awaitata); tick0 drena i microtask.
        fireTick: async () => { handler({ name: 'keepalive' }); await tick0(); },
    };
}
const alarmAlive = () => H.registry.alarms.has('keepalive');
const resetWorld = () => {
    H.registry.alarms.clear();
    H.registry.handlers.length = 0;
    H.platformCalls = 0;
    H.initialized = true;
    H.stoppedByCircuit = false;
    H.queueStatus = idleQueue;
    H.areaStatus = () => ({ isRunning: false, isPaused: false, stats: {} });
};

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M11: keepalive holders in-memory vs eviction — stato derivato ━━━');

// ── Test 1 (non-regressione, verde oggi): refcount nella STESSA vita ─────────
console.log('\nTest 1: stessa vita — due flussi, il primo stop non cancella, l\'ultimo sì');
{
    resetWorld();
    const sw = await makeLife();
    H.queueStatus = () => ({ ...idleQueue(), pending: 3, active: 1, isProcessing: true });
    H.areaStatus = () => ({ isRunning: true, isPaused: false, stats: {} });
    sw.startKeepAlive('email-scraping');
    sw.startKeepAlive('area-search');
    ok('alarm creato con due holder attivi', alarmAlive());

    // Email finisce (coda drenata) → onQueueEmpty → stop; l'area corre ancora.
    H.queueStatus = idleQueue;
    sw.stopKeepAlive('email-scraping');
    ok('primo stop con area-search ancora viva → alarm SOPRAVVIVE', alarmAlive());

    // Area finisce (finishTurbo mette isRunning=false PRIMA di onRunFinished).
    H.areaStatus = () => ({ isRunning: false, isPaused: false, stats: {} });
    sw.stopKeepAlive('area-search');
    ok('ultimo stop a flussi spenti → alarm CANCELLATO', !alarmAlive());
}

// ── Test 2 (CORE M11, RED oggi): eviction tra i due stop ─────────────────────
console.log('\nTest 2 (CORE): eviction con due flussi vivi → il primo stop della nuova vita NON deve cancellare');
{
    resetWorld();
    const lifeA = await makeLife();
    H.queueStatus = () => ({ ...idleQueue(), pending: 5, active: 2, isProcessing: true });
    H.areaStatus = () => ({ isRunning: true, isPaused: false, stats: {} });
    lifeA.startKeepAlive('email-scraping');
    lifeA.startKeepAlive('area-search');
    ok('vita A: alarm armato dai due flussi', alarmAlive());

    // ⚡ EVICTION: nuova vita SW. Holders in-memory persi; alarm chrome e stato
    // dei flussi (S7 re-idrata la coda, TURBO_STATE è session-backed) restano.
    const lifeB = await makeLife();
    ok('vita B post-eviction: holders ripartiti vuoti (premessa del bug)', lifeB._holders.size === 0);

    // L'email finisce per prima nella vita B → onQueueEmpty → stopKeepAlive.
    H.queueStatus = idleQueue;
    lifeB.stopKeepAlive('email-scraping');
    ok('M11 CORE: stop del primo flusso post-eviction con area-search VIVA → alarm SOPRAVVIVE',
        alarmAlive());

    // Poi finisce anche l'area → l'alarm deve morire davvero.
    H.areaStatus = () => ({ isRunning: false, isPaused: false, stats: {} });
    lifeB.stopKeepAlive('area-search');
    ok('stop del flusso superstite → alarm CANCELLATO (niente alarm eterno)', !alarmAlive());
}

// ── Test 3: doppio start dello stesso flusso è idempotente (Set, non counter) ─
console.log('\nTest 3: doppio start stesso flusso → UN solo stop basta a rilasciare');
{
    resetWorld();
    const sw = await makeLife();
    sw.startKeepAlive('email-scraping');
    sw.startKeepAlive('email-scraping'); // retry/doppio messaggio: non deve "gonfiare"
    H.queueStatus = idleQueue;           // coda drenata
    sw.stopKeepAlive('email-scraping');
    ok('un solo stop dopo doppio start → alarm CANCELLATO (holder idempotente)', !alarmAlive());
}

// ── Test 4 (RED oggi): ordine reale di stop_area_search ──────────────────────
// index.js:1251-1254 chiama stopKeepAlive('area-search') PRIMA di await
// AreaSearch.stop() → isRunning è ancora true. Post-eviction (holders vuoti)
// quel primo stop oggi cancella l'alarm sotto un run ancora in teardown.
console.log('\nTest 4: stop manuale area-search post-eviction — alarm vivo finché il run non è DAVVERO finito');
{
    resetWorld();
    await makeLife();                       // vita A: arma l'alarm
    H.areaStatus = () => ({ isRunning: true, isPaused: false, stats: {} });
    H.registry.alarms.set('keepalive', { delayInMinutes: 0.5, periodInMinutes: 0.5 });
    const lifeB = await makeLife();         // eviction → holders vuoti

    lifeB.stopKeepAlive('area-search');     // handler 'stop_area_search', PRIMA dello stop reale
    ok('stopKeepAlive con TURBO_STATE.isRunning ancora true → alarm SOPRAVVIVE', alarmAlive());

    // finishTurbo: isRunning=false, POI il hook onRunFinished richiama stopKeepAlive.
    H.areaStatus = () => ({ isRunning: false, isPaused: false, stats: {} });
    lifeB.stopKeepAlive('area-search');
    ok('stop da onRunFinished (isRunning=false) → alarm CANCELLATO', !alarmAlive());
}

// ── Test 5 (RED oggi): flusso crashato senza stop → auto-sanamento al tick ───
console.log('\nTest 5: holder orfano (crash senza stop) → il tick si auto-sana, niente alarm eterno');
{
    resetWorld();
    const sw = await makeLife();
    H.queueStatus = () => ({ ...idleQueue(), pending: 2, active: 1, isProcessing: true });
    sw.startKeepAlive('email-scraping');
    ok('alarm armato', alarmAlive());

    // Crash: la coda si svuota ma NESSUNO chiama stopKeepAlive (onQueueEmpty perso).
    H.queueStatus = idleQueue;
    const callsBefore = H.platformCalls;
    await sw.fireTick();
    ok('tick con nessun flusso attivo → alarm CANCELLATO (self-heal, sostituisce il TTL)', !alarmAlive());
    ok('self-heal svuota anche gli holder orfani', sw._holders.size === 0);
    ok('il tick resetta comunque l\'idle timer (getPlatformInfo chiamato)', H.platformCalls > callsBefore);
}

// ── Test 6: guardie del self-heal (mai cancellare alla cieca) ─────────────────
console.log('\nTest 6: il self-heal NON scatta pre-init né con un flusso attivo');
{
    resetWorld();
    const sw = await makeLife();
    H.registry.alarms.set('keepalive', { delayInMinutes: 0.5, periodInMinutes: 0.5 });

    // (a) tick post-eviction PRIMA che initialize() abbia re-idratato lo stato:
    //     coda/turbo si leggono "vuoti" ma è un blind spot — non cancellare.
    H.initialized = false;
    H.queueStatus = idleQueue;
    await sw.fireTick();
    ok('tick pre-init (stato non ancora re-idratato) → alarm SOPRAVVIVE', alarmAlive());

    // (b) tick con un flusso osservabilmente attivo → nessuna cancellazione.
    H.initialized = true;
    H.queueStatus = () => ({ ...idleQueue(), pending: 4, active: 1, isProcessing: true });
    await sw.fireTick();
    ok('tick con coda attiva → alarm SOPRAVVIVE', alarmAlive());
}

// ── Test 7 (RED oggi): cooldown del circuit breaker tiene vivo il SW ─────────
// Il circuit halt passa da jobQueue.stop() (isPaused=true) con un setTimeout
// di auto-restart che MUORE col SW: pending>0 + _stoppedByCircuit è attività.
// La pausa UTENTE (stesso shape ma _stoppedByCircuit=false) invece NON lo è.
console.log('\nTest 7: circuit-halt pendente = attivo; pausa utente = non attivo');
{
    resetWorld();
    await makeLife();
    H.registry.alarms.set('keepalive', { delayInMinutes: 0.5, periodInMinutes: 0.5 });
    const lifeB = await makeLife();         // eviction → holders vuoti

    H.queueStatus = () => ({ ...idleQueue(), pending: 5, active: 0, isPaused: true, circuitOpen: true });
    H.stoppedByCircuit = true;
    lifeB.stopKeepAlive('email-scraping');
    ok('stop con circuit-halt in cooldown (restart timer pendente) → alarm SOPRAVVIVE', alarmAlive());
    await lifeB.fireTick();
    ok('tick durante il cooldown → alarm SOPRAVVIVE (self-heal non scatta)', alarmAlive());

    // Pausa utente: stessa coda parcheggiata ma per scelta dell'utente.
    H.stoppedByCircuit = false;
    lifeB.stopKeepAlive('email-scraping');
    ok('stop con coda in pausa UTENTE → alarm CANCELLATO (non tenerlo vivo per niente)', !alarmAlive());
}

// ── Test 8: stopKeepAliveAll resta incondizionato (factory reset) ────────────
console.log('\nTest 8: stopKeepAliveAll cancella SEMPRE (teardown globale esplicito)');
{
    resetWorld();
    const sw = await makeLife();
    H.queueStatus = () => ({ ...idleQueue(), pending: 9, active: 3, isProcessing: true });
    H.areaStatus = () => ({ isRunning: true, isPaused: false, stats: {} });
    sw.startKeepAlive('email-scraping');
    sw.startKeepAlive('area-search');
    sw.stopKeepAliveAll();
    ok('stopKeepAliveAll con flussi "attivi" → alarm CANCELLATO comunque', !alarmAlive());
    ok('holders svuotati', sw._holders.size === 0);
}

// ── Test 9 (struttura): il meccanismo derivato esiste nel sorgente reale ─────
console.log('\nTest 9: struttura del fix nel sorgente reale');
{
    ok('helper _isAnyFlowObservablyActive presente in background/index.js', helperSrc.length > 0);
    ok('stopKeepAlive consulta lo stato derivato prima di cancellare',
        (stopSrc || '').includes('_isAnyFlowObservablyActive'));
    ok('il tick keepalive si auto-sana via stato derivato, gated su _initialized',
        (listenerSrc || '').includes('_isAnyFlowObservablyActive')
        && (listenerSrc || '').includes('_initialized'));
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
process.exit(failed > 0 ? 1 : 0);

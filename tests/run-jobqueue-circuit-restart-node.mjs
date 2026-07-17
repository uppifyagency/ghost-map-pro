/**
 * background/jobQueue.js — F1: circuit-breaker auto-recovery (RED).
 *
 * Run: node tests/run-jobqueue-circuit-restart-node.mjs
 *
 * Bug (Review ATP 2026-07-17 §F1, jobQueue.js:278/531/536):
 *   Il ramo circuit-open fa `await this.stop()` (che setta this.isPaused=true)
 *   e poi schedula un timer di restart il cui guard è
 *   `if (this.queue.length > 0 && !this.isPaused)`. Nulla azzera isPaused tra
 *   stop() e lo scatto del timer → guard sempre falso → il circuito non si
 *   richiude mai e la coda resta congelata per sempre dopo il trip.
 *
 * Questo test guida il VERO JobQueue: forza il ramo circuit-open, cattura il
 * timer di restart schedulato, lo fa scattare, e asserisce l'auto-recupero
 * (circuitOpen=false, isPaused=false, isProcessing=true). Sul codice attuale
 * il guard blocca il recupero → asserzioni fallite (RED).
 */

import { CONFIG } from '../lib/config.js';

let passed = 0, failed = 0;
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(cond)}`); }
}

// ── chrome shim so background/jobQueue.js imports under bare Node ──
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

console.log('\n━━━ F1: JobQueue circuit-breaker auto-recovery ━━━\n');

const { JobQueue } = await import('../background/jobQueue.js');
const q = new JobQueue({ testMode: true });

// Lascia che l'async _restoreCircuitOnce() si esaurisca prima di impostare lo
// stato del circuito (rehydrata da storage vuoto → default, ci sovrascriverebbe).
await new Promise(r => setTimeout(r, 0));

// Cattura il timer di restart invece di attendere ~61s reali.
const realSetTimeout = globalThis.setTimeout;
let circuitRestartCb = null;
const CIRCUIT_TIMER_DELAY = CONFIG.errors.circuitBreakerTimeout + 1000;
globalThis.setTimeout = (cb, delay, ...args) => {
    if (delay === CIRCUIT_TIMER_DELAY) { circuitRestartCb = cb; return 987654321; }
    return realSetTimeout(cb, delay, ...args);
};

try {
    // Forza il ramo \"circuit open, cooldown NON ancora scaduto\".
    q.circuitOpen = true;
    q.circuitOpenTime = Date.now();            // diff ~0 < circuitBreakerTimeout
    q.consecutiveFailures = CONFIG.errors.circuitBreakerThreshold;
    q.isPaused = false;
    q.isProcessing = false;
    q.queue.push({ id: 'restart-probe', fn: async () => 'ok', priority: 0, retries: 0, maxRetries: 0, persistable: false });

    await q._processQueue();

    // Pre-condizioni: il trip ha fermato la coda (stop() ha settato isPaused) e
    // ha schedulato il timer di restart.
    checkTrue('circuit trip left isPaused = true (stop())', q.isPaused === true);
    checkTrue('circuit still open before cooldown timer', q.circuitOpen === true);
    checkTrue('restart timer was scheduled', typeof circuitRestartCb === 'function');

    // Fa scattare il timer di cooldown — è il percorso di auto-recupero.
    if (typeof circuitRestartCb === 'function') circuitRestartCb();

    // Dopo il recupero il circuito deve essere chiuso e la coda di nuovo attiva.
    checkTrue('circuit CLOSED after cooldown (auto-recovery)', q.circuitOpen === false);
    checkTrue('queue un-paused after cooldown', q.isPaused === false);
    checkTrue('processing restarted after cooldown', q.isProcessing === true);
} finally {
    globalThis.setTimeout = realSetTimeout;
    // Lascia che l'eventuale dispatch post-restart si esaurisca per un exit pulito.
    await new Promise(r => realSetTimeout(r, 20));
}

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
// Exit esplicito: il restart post-fix (start() → _processQueue) lascia timer
// vivi che terrebbero il process appeso — l'esito è già deciso qui.
process.exit(failed > 0 ? 1 : 0);

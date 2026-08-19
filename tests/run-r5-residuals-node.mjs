/**
 * R5 — residui LOW/NIT confermati dalla peer review di presidio (2026-08-19),
 * post R1-R4/M15-M17/NEW-1.
 *
 * Run: node tests/run-r5-residuals-node.mjs
 *
 * ── R5-1 (LOW-MED, observer.js) — cooldown starvation su flag-off ────────────
 * Se il feature-flag detail-fetch viene SPENTO mentre esistono marker retry
 * APERTI (attempts>0, non done, non inflight), l'early-return flag-off di
 * `_maybeFireDetailFetch` non stampava `lastAttemptAt`: una volta scaduto il
 * cooldown, `_isDetailFetchRetryable` restava true PER SEMPRE e il retry-pass
 * R3-C3a ri-estraeva la card (DOM work) ad OGNI mutation batch fino a
 * stop/reset — CPU churn illimitato. Fix: l'early-return flag-off stampa
 * lastAttemptAt sul marker aperto (riparte il cooldown 30s → churn bounded a
 * 1 estrazione/URL/cooldown) SENZA chiudere il marker né bruciare attempts,
 * così il retry budget sopravvive alla riaccensione del flag.
 * (Steelman: chiudere il marker azzererebbe il churn ma perderebbe il retry
 * post-riaccensione; il bump è bounded e reversibile — scelto il bump.)
 *
 * ── R5-5c (NIT, observer.js) — final-flush perde i delta se c'è un retransmit
 * pendente ──────────────────────────────────────────────────────────────────
 * `_flushSelectorTelemetry` mantiene UN solo batch pendente (M8): se al
 * momento di stop() un batch non-ackato è in retransmit, i delta accumulati
 * nell'engine DOPO la sua creazione (fino a ~60s, l'intervallo di flush) non
 * venivano mai snapshottati — il tab chiude e la telemetria è persa. Fix: la
 * final-flush (stop) invia ANCHE un secondo batch (batchId distinto, dedup
 * SW-side invariata) con i delta residui dell'engine. L'invariante
 * single-pending resta valida per i flush periodici; è rilassata solo al
 * teardown, dove non ci saranno mai altri retransmit.
 *
 * ── R5-F5/F8 (LOW, area-search.js + index.js) — il respawn post-eviction non
 * ri-armava il keepalive ─────────────────────────────────────────────────────
 * Pattern (R2-F2): chi riprende un flusso arma il keepalive. Il respawn del
 * run loop TURBO dopo eviction (`_restoreTurboState().then(...)`) riprendeva
 * runTurboV3 senza ri-armare l'alarm: di norma l'alarm persistito sopravvive
 * all'eviction, MA la finestra F8 (tick self-heal con `_initialized=true`
 * mentre il restore TURBO — fire-and-forget, non sequenziato con initialize()
 * — non è ancora risolto) può cancellarlo proprio prima del respawn. Fix:
 * hook `setOnRunResumed` (simmetrico a setOnRunFinished) invocato dal respawn;
 * index.js lo wira a startKeepAlive('area-search') — idempotente
 * (chrome.alarms.create sovrascrive), chiude anche la finestra F8.
 *
 * ── R5-F6 (LOW, index.js) — l'auto-resume al boot non armava il keepalive ───
 * `initialize()` auto-riprende i job persistiti (`jobQueue.start()`) ma non
 * armava l'alarm. Con l'alarm assente (es. riavvio del browser: la coda in
 * storage.local sopravvive, l'alarm no) la ripresa procedeva senza protezione
 * da eviction e moriva al primo gap idle di 30s; il ledger S7 la recupera solo
 * al boot SUCCESSIVO, che senza interazione utente può non arrivare mai. Fix:
 * startKeepAlive('email-scraping') dopo jobQueue.start() (stesso pattern del
 * resume_email_scraping R2-F2).
 *
 * Tecnica: observer.js importato REALE (pattern run-r3); i blocchi di
 * index.js/area-search.js sono ESTRATTI dal sorgente reale ed eseguiti con
 * mock (pattern run-m11, SEC-01/S6) perché quei moduli non sono importabili
 * sotto Node puro.
 *
 * LAST-SYNCED: 2026-08-19 con content/gmb/observer.js, background/index.js
 * (blocco auto-resume + wiring setOnRunResumed), background/area-search.js
 * (respawn TURBO_STATE).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const observerSrcPath = join(root, 'content', 'gmb', 'observer.js');
const idxSrc = readFileSync(join(root, 'background', 'index.js'), 'utf8');
const areaSrc = readFileSync(join(root, 'background', 'area-search.js'), 'utf8');

let passed = 0, failed = 0;
const check = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── Globals per l'import reale di observer.js (stesso set di run-r3) ─────────
const lsStore = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
        setItem: (k, v) => { lsStore.set(k, String(v)); },
        removeItem: (k) => { lsStore.delete(k); },
        clear: () => { lsStore.clear(); },
    },
});
const sentMessages = [];
// ackMode: 'ok' → cb({ok:true}); 'lost' → cb(undefined) con lastError settato.
let ackMode = 'ok';
globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: (msg, cb) => {
            sentMessages.push(msg);
            if (typeof cb === 'function') {
                if (ackMode === 'lost') {
                    globalThis.chrome.runtime.lastError = { message: 'The message port closed before a response was received.' };
                    cb(undefined);
                    globalThis.chrome.runtime.lastError = undefined;
                } else {
                    cb({ ok: true });
                }
                return;
            }
            return Promise.resolve(undefined);
        },
        getManifest: () => ({ version: '9.99.0' }),
        getURL: (p) => `chrome-extension://test/${p}`,
        onMessage: { addListener: () => {} },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
};
globalThis.document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
};
globalThis.location = {
    origin: 'https://www.google.com',
    href: 'https://www.google.com/maps/search/pizzerie+milano',
};
globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    postMessage: () => {},
};
globalThis.window.location = globalThis.location;

const { CONFIG } = await import(pathToFileURL(join(root, 'lib', 'config.js')).href);
const { DOMObserver } = await import(pathToFileURL(observerSrcPath).href);

const makeUrl = (n) =>
    `https://www.google.com/maps/place/Biz${n}/data=!4m7!3m6!1s0xaaa${n}:0xbbb${n}!8m2!3d45.4642!4d9.1900!16s%2Fg%2F11x${n}!19sChIJtest${n}`;

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R5-1: flag-off con marker retry aperto → cooldown riparte (no starvation) ━━━');
{
    // Flag ON via window (CONFIG resta il default file-based: lo forziamo off
    // per pilotare il toggle dal solo window flag).
    const savedCfg = CONFIG.detailFetch.enabled;
    CONFIG.detailFetch.enabled = false;
    globalThis.window.__gmpEnableDetailFetch = true;

    const obs = new DOMObserver({}, () => {});
    const url = makeUrl(61);
    const biz = { googleMapsUrl: url, title: 'Biz-61', phone: null };
    // Primo fire: fallimento transiente → marker aperto (attempts=1, !done).
    obs.fetchDetailViaNetwork = async () => ({ ok: false, status: 429, fields: null, latencyMs: 1, error: 'http_429' });
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    const m = obs._detailFetchAttempted.get(url);
    check('setup: marker aperto dopo fallimento transiente', !!m && !m.done && !m.inflight && m.attempts === 1,
        `marker=${JSON.stringify(m)}`);

    // L'utente SPEGNE il feature-flag mentre il marker è aperto.
    globalThis.window.__gmpEnableDetailFetch = false;

    // Cooldown scaduto → il gate R3-C3a lascerebbe passare la card (retry pass).
    m.lastAttemptAt = Date.now() - 60_000;
    check('setup: cooldown scaduto → URL retryable (gate aperto)', obs._isDetailFetchRetryable(url) === true);

    // Il retry-pass ri-estrae e chiama _maybeFireDetailFetch → early-return
    // flag-off. CORE: deve stampare lastAttemptAt (cooldown riparte), NON
    // lasciare il marker eternamente retryable.
    obs._maybeFireDetailFetch(biz);
    check('R5-1 CORE: dopo l\'early-return flag-off il cooldown è ripartito (gate chiuso)',
        obs._isDetailFetchRetryable(url) === false,
        `lastAttemptAt=${m.lastAttemptAt}, now=${Date.now()}`);
    check('R5-1: il marker NON è chiuso (done resta false)', m.done === false);
    check('R5-1: il retry budget NON è bruciato (attempts invariato)', m.attempts === 1,
        `attempts=${m.attempts}`);

    // Riaccensione del flag: il budget sopravvissuto permette il retry vero.
    globalThis.window.__gmpEnableDetailFetch = true;
    m.lastAttemptAt = Date.now() - 60_000;
    let calls = 0;
    obs.fetchDetailViaNetwork = async () => { calls++; return { ok: true, status: 200, fields: { phone: '+39 02 616161' }, latencyMs: 1, error: null }; };
    obs._maybeFireDetailFetch(biz);
    await sleep(10);
    check('R5-1: dopo la riaccensione il retry fira davvero (budget preservato)', calls === 1, `calls=${calls}`);
    check('R5-1: successo definitivo chiude il marker', m.done === true);

    CONFIG.detailFetch.enabled = savedCfg;
    globalThis.window.__gmpEnableDetailFetch = undefined;
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R5-5c: final-flush allo stop non perde i delta dietro un retransmit pendente ━━━');
{
    const obs = new DOMObserver({}, () => {});
    let engineCounters = [{ selectorClass: 'a', hits: 3, attempts: 4 }];
    obs.selectorEngine = {
        getTelemetry: () => engineCounters.map(x => ({ ...x })),
        resetTelemetry: () => { engineCounters = []; },
    };

    sentMessages.length = 0;

    // Flush periodico: batch A creato e inviato, ma l'ack va perso → pendente.
    ackMode = 'lost';
    obs._flushSelectorTelemetry();
    const afterFirst = sentMessages.filter(m => m && m.action === 'selector_telemetry');
    check('setup: batch A inviato una volta, ack perso → resta pendente',
        afterFirst.length === 1 && !!obs._pendingTelemetryBatch);
    const batchAId = afterFirst[0]?.payload?.batchId;

    // L'engine accumula NUOVI delta dopo la creazione del batch A.
    engineCounters = [{ selectorClass: 'b', hits: 7, attempts: 9 }];

    // stop() = final flush con retransmit pendente. CORE: i delta 'b' devono
    // uscire (batch extra, batchId distinto), non restare nel void.
    ackMode = 'ok';
    obs.stop();
    const telem = sentMessages.filter(m => m && m.action === 'selector_telemetry');
    const retransmits = telem.filter(m => m.payload?.batchId === batchAId);
    const extras = telem.filter(m => m.payload?.batchId !== batchAId);
    check('final flush ritrasmette il batch A pendente (verbatim)', retransmits.length === 2,
        `retransmits=${retransmits.length}`);
    check('R5-5c CORE: i delta accumulati dietro il retransmit sono spediti al teardown',
        extras.length === 1 && extras[0].payload.snapshot.some(e => e.selectorClass === 'b'),
        `extras=${JSON.stringify(extras.map(e => e.payload))}`);
    check('R5-5c: il batch extra ha un batchId distinto (dedup SW-side intatta)',
        extras.length === 1 && typeof extras[0].payload.batchId === 'string' && extras[0].payload.batchId !== batchAId);
    check('R5-5c: l\'engine è stato resettato (i delta non possono ri-contare)',
        engineCounters.length === 0);
}

// ════════════════════════════════════════════════════════════════════════════
// Estrazione balanced dal sorgente reale (pattern run-m11).
function extractBalanced(src, marker, from = 0) {
    const start = src.indexOf(marker, from);
    if (start === -1) return null;
    const open = src.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
    }
    return null;
}

console.log('\n━━━ R5-F6: l\'auto-resume al boot arma il keepalive (pattern R2-F2) ━━━');
{
    const block = extractBalanced(idxSrc, 'if (_restoredJobCount > 0) {');
    check('setup: blocco auto-resume estratto da background/index.js', block !== null);

    if (block) {
        const runBlock = (restoredCount) => {
            const calls = { start: 0, keepAlive: [] };
            const fn = new Function('_restoredJobCount', 'jobQueue', 'logger', 'startKeepAlive', block);
            fn(restoredCount,
                { start: () => { calls.start++; } },
                { info: () => {}, warn: () => {} },
                (holder) => { calls.keepAlive.push(holder); });
            return calls;
        };
        const withJobs = runBlock(3);
        check('auto-resume: jobQueue.start() chiamato con job ripristinati', withJobs.start === 1);
        check('R5-F6 CORE: startKeepAlive(\'email-scraping\') armato all\'auto-resume',
            withJobs.keepAlive.length === 1 && withJobs.keepAlive[0] === 'email-scraping',
            `keepAlive calls=${JSON.stringify(withJobs.keepAlive)}`);

        const noJobs = runBlock(0);
        check('R5-F6 guard: coda vuota → né start né keepalive (nessun alarm fantasma)',
            noJobs.start === 0 && noJobs.keepAlive.length === 0);
    }
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ R5-F5: il respawn TURBO post-eviction notifica la ripresa (hook → keepalive) ━━━');
{
    // Hook simmetrico a setOnRunFinished, presente e wirato in index.js.
    check('area-search.js espone setOnRunResumed (simmetrico a setOnRunFinished)',
        /function setOnRunResumed\(/.test(areaSrc) && /setOnRunResumed/.test(areaSrc.slice(areaSrc.indexOf('export'))));
    const wiring = extractBalanced(idxSrc, 'AreaSearch.setOnRunResumed(');
    check('index.js wira setOnRunResumed → startKeepAlive(\'area-search\')',
        wiring !== null && wiring.includes("startKeepAlive('area-search')"),
        wiring === null ? 'wiring assente' : `wiring=${wiring}`);

    // Comportamentale: il callback del respawn (sorgente REALE estratto) invoca
    // l'hook quando isRunning && searches.length > 0.
    const anchor = areaSrc.indexOf('_restoreTurboState()\n    .then(');
    const cbRaw = anchor === -1 ? null : extractBalanced(areaSrc, '.then(() => {', anchor);
    check('setup: callback respawn estratto da background/area-search.js', cbRaw !== null);

    if (cbRaw) {
        const body = cbRaw.slice(cbRaw.indexOf('{'));   // '{ ...corpo callback... }'
        const runRespawn = async (turbo) => {
            const calls = { resumed: [], runLoop: 0, orphanSweeps: 0 };
            const fn = new Function(
                '_turboInMemory', '_closeOrphanWindows', 'runTurboV3', '_onRunResumed', 'queueMicrotask', 'console',
                `let _runLoopActive = false; (() => ${body})();`
            );
            fn(turbo,
                async () => { calls.orphanSweeps++; },
                async () => { calls.runLoop++; },
                (reason) => { calls.resumed.push(reason); },
                (f) => f(),
                { log: () => {}, warn: () => {}, error: () => {} });
            await sleep(10);
            return calls;
        };

        const active = await runRespawn({ isRunning: true, searches: [{ q: 'x' }] });
        check('respawn: run loop riattaccato (runTurboV3 chiamato)', active.runLoop === 1);
        check('R5-F5 CORE: il respawn invoca l\'hook onRunResumed (→ keepalive ri-armato)',
            active.resumed.length === 1,
            `resumed=${JSON.stringify(active.resumed)}`);

        const idle = await runRespawn({ isRunning: false, searches: [] });
        check('R5-F5 guard: nessun respawn (stato idle) → hook NON invocato',
            idle.runLoop === 0 && idle.resumed.length === 0);
    }
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
process.exit(failed > 0 ? 1 : 0);

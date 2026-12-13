/**
 * S6 — startEmailScraping TOCTOU: la guardia "already running" legge
 * jobQueue.getStatus() e POI attraversa più await (query DB candidati,
 * setupOffscreenDocument) prima che addJobsInBatches accodi il primo job.
 * Due messaggi `start_email_scraping` ravvicinati (doppio click, UI+API,
 * retry del canale) passano ENTRAMBI la guardia mentre la coda è ancora
 * 0/0 → doppio addJobsInBatches → job duplicati per gli stessi business.
 *
 * Run: node tests/run-s6-email-start-single-flight-node.mjs
 *
 * FIX atteso (convenzione IDX-01, website-extractor.js:157-172): flag
 * single-flight `_emailStartInFlight` module-level, check-and-set SINCRONO
 * prima di QUALSIASI await, rilascio in `finally` su ogni percorso d'uscita
 * (successo, no_targets, throw). Il secondo chiamante riceve la risposta
 * convenzionale { status:'already_running', pending, active } (già gestita
 * da ui/sidepanel.js:687-694). Semantica del ciclo di vita PINNATA qui:
 * il flag copre SOLO la sezione critica di start (guardia → primo batch
 * accodato sincronicamente da addJobsInBatches); la fase "run in corso"
 * resta di proprietà della guardia esistente su jobQueue.getStatus()
 * (pending/active > 0). Il flag è in-memory: due start in due vite diverse
 * del SW NON sono questo finding.
 *
 * Esercita il SORGENTE REALE di startEmailScraping (estratto da
 * background/index.js, non una replica — convenzione SEC-01/probe) con i
 * collaboratori mockati, così la finestra TOCTOU è riproducibile parcheggiando
 * la query DB su una promise controllata.
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js startEmailScraping.
 * Se il body della funzione acquisisce NUOVI identificatori esterni, questo
 * harness fallisce con ReferenceError esplicito: aggiungere il mock qui.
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
const check = (label, actual, expected) => {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
const deferred = () => {
    let res, rej;
    const promise = new Promise((a, b) => { res = a; rej = b; });
    return { promise, resolve: res, reject: rej };
};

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

const fnSrc = extractBalanced(idxSrc, 'async function startEmailScraping()');
ok('sorgente reale di startEmailScraping estratto da background/index.js', fnSrc !== null);

// Post-fix la dichiarazione module-level del flag deve viaggiare col body
// (pre-fix è assente: stringa vuota, il modulo compila comunque).
const flagDecl = (idxSrc.match(/^\s*let _emailStartInFlight[^\n]*$/m) || [''])[0];

// ── Harness: body reale + collaboratori mockati ──────────────────────────────
const H = {
    warns: [], broadcasts: [], addJobsCalls: [], keepAlives: [], heartbeatCalls: 0,
    forceRestartCalls: 0, forceRestartResult: false,
    queueStatus: () => ({ pending: 0, active: 0 }),
    getBusinesses: async () => [],
};
globalThis.__S6H = H;

const moduleSrc = `
const H = globalThis.__S6H;
const logger = { info: () => {}, warn: (...a) => H.warns.push(a.join(' ')), error: () => {} };
const jobQueue = {
    getStatus: () => H.queueStatus(),
    forceRestartWorkers: () => { H.forceRestartCalls++; return H.forceRestartResult; },
};
const decideStartAction = ({ active = 0, pending = 0 }) =>
    active > 0 ? 'reject_running' : pending > 0 ? 'resume_wedged' : 'start';
const getBusinessesForEmailScraping = () => H.getBusinesses();
const broadcastMessage = (m) => H.broadcasts.push(m);
const isValidScrapableUrl = (u) => typeof u === 'string' && /^https?:/.test(u);
let emailBatch = null, currentBusinessName = '';
const stopKeepAlive = () => {};
const _stopPhase2Heartbeat = () => {};
${idxSrc.slice(idxSrc.indexOf('function createEmailBatch('), idxSrc.indexOf('async function startEmailScraping()'))}
const _schedulePersistEmailProgress = () => {};
const startKeepAlive = (holder) => H.keepAlives.push(holder);
const setupOffscreenDocument = async () => {};
const addJobsInBatches = (valid, invalid) => { H.addJobsCalls.push({ valid, invalid }); };
const _startPhase2Heartbeat = () => { H.heartbeatCalls++; };
${flagDecl}
${fnSrc}
export { startEmailScraping };
`;
const { startEmailScraping } = await import(
    'data:text/javascript;base64,' + Buffer.from(moduleSrc).toString('base64')
);

const TARGETS = [
    { title: 'Biz A', website: 'https://a.example', googleMapsUrl: 'gm://a' },
    { title: 'Biz B', website: 'https://b.example', googleMapsUrl: 'gm://b' },
];

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ S6: doppio start_email_scraping nella finestra TOCTOU ━━━\n');

// ── Test 1 (CORE): start concorrenti mentre il primo è parcheggiato
//    sulla query DB → UN SOLO addJobsInBatches, gli altri already_running.
console.log('Test 1: secondo/terzo start durante la query DB del primo → single-flight');
{
    H.addJobsCalls.length = 0;
    const dbGate = deferred();
    H.getBusinesses = () => dbGate.promise;

    const c1 = startEmailScraping();     // passa la guardia, si parcheggia sul DB
    const c2 = startEmailScraping();     // STESSO tick — doppio click / retry canale
    await tick();                        // c1 ancora parcheggiato
    const c3 = startEmailScraping();     // tick successivo, finestra ancora aperta

    dbGate.resolve(TARGETS);
    const [res1, res2, res3] = await Promise.all([c1, c2, c3]);

    check('primo start parte davvero', res1?.status, 'started');
    check('primo start conta i 2 target validi', res1?.count, 2);
    check('secondo start (stesso tick) respinto already_running (S6 CORE)',
        res2?.status, 'already_running');
    check('terzo start (tick dopo, DB ancora in volo) respinto already_running',
        res3?.status, 'already_running');
    ok('risposta already_running porta pending/active numerici (shape convenzionale)',
        Number.isFinite(res2?.pending) && Number.isFinite(res2?.active));
    check('addJobsInBatches chiamato UNA SOLA volta (niente job duplicati)',
        H.addJobsCalls.length, 1);
    check('l\'unica accodata copre entrambi i business', H.addJobsCalls[0]?.valid?.length, 2);
}

// ── Test 2: la fase "run in corso" resta della guardia su queue status;
//    il flag è stato rilasciato a fine start (un nuovo start con coda vuota parte).
console.log('\nTest 2: dopo lo start il testimone passa alla guardia queue-status');
{
    H.addJobsCalls.length = 0;
    H.getBusinesses = async () => TARGETS;

    // Run in corso (job accodati/attivi) → already_running dalla guardia esistente.
    H.queueStatus = () => ({ pending: 5, active: 2 });
    const busy = await startEmailScraping();
    check('coda occupata → already_running (guardia esistente, non regredita)',
        busy?.status, 'already_running');
    check('riporta i pending reali', busy?.pending, 5);

    // Run finita (coda 0/0) → il flag DEVE essere stato rilasciato: nuovo start parte.
    H.queueStatus = () => ({ pending: 0, active: 0 });
    const fresh = await startEmailScraping();
    check('coda svuotata → nuovo start consentito (flag rilasciato dopo il successo)',
        fresh?.status, 'started');
    check('nessun addJobsInBatches dal tentativo respinto', H.addJobsCalls.length, 1);
}

// ── Test 2b: recovery della coda già accodata attraversa il sorgente reale
// senza ri-consultare il DB o duplicare l'accodamento.
console.log('Test 2b: coda pending senza worker → resumed senza query DB');
{
    H.forceRestartCalls = 0;
    H.forceRestartResult = true;
    H.keepAlives.length = 0;
    H.heartbeatCalls = 0;
    H.addJobsCalls.length = 0;
    let dbCalls = 0;
    H.getBusinesses = () => { dbCalls++; throw new Error('DB must not be queried on resume'); };
    H.queueStatus = () => ({
        pending: 142,
        active: 0,
        isProcessing: true,
        isPaused: false,
        circuitOpen: false,
    });

    const resumed = await startEmailScraping();
    check('pending-only queue returns resumed', resumed?.status, 'resumed');
    check('forceRestartWorkers called once', H.forceRestartCalls, 1);
    check('resume does not query businesses', dbCalls, 0);
    check('resume does not enqueue duplicate jobs', H.addJobsCalls.length, 0);
    check('resume re-arms email keepalive', H.keepAlives, ['email-scraping']);
    check('resume re-arms phase-2 heartbeat', H.heartbeatCalls, 1);
}

// ── Test 3: errore a metà start → il flag NON resta armato; errore onesto.
console.log('\nTest 3: DB throw a metà start → throw onesto e flag rilasciato');
{
    H.addJobsCalls.length = 0;
    H.queueStatus = () => ({ pending: 0, active: 0 });
    const dbGate = deferred();
    H.getBusinesses = () => dbGate.promise;

    const c1 = startEmailScraping();
    dbGate.reject(new Error('DB_DOWN'));
    let thrown = null;
    try { await c1; } catch (e) { thrown = e; }
    ok('lo start fallito rilancia l\'errore reale (mai mascherato da already_running)',
        thrown?.message === 'DB_DOWN');

    // Un terzo start post-fallimento deve funzionare (finally ha rilasciato).
    H.getBusinesses = async () => TARGETS;
    const retry = await startEmailScraping();
    check('start successivo al fallimento parte (flag rilasciato dal finally)',
        retry?.status, 'started');
}

// ── Test 4: 0 candidati → no_targets e flag rilasciato.
console.log('\nTest 4: 0 candidati → no_targets, finestra riaperta per lo start dopo');
{
    H.addJobsCalls.length = 0;
    H.broadcasts.length = 0;
    H.getBusinesses = async () => [];
    const none = await startEmailScraping();
    check('0 candidati → status no_targets', none?.status, 'no_targets');
    ok('broadcast email_scraping_finished emesso',
        H.broadcasts.some(m => m?.action === 'email_scraping_finished'));
    check('nessun job accodato', H.addJobsCalls.length, 0);

    H.getBusinesses = async () => TARGETS;
    const after = await startEmailScraping();
    check('start successivo consentito (flag rilasciato sul percorso no_targets)',
        after?.status, 'started');
}

// ── Test 5 (statico, sul file reale): check-and-set SINCRONO prima di ogni
//    await + rilascio in finally — un check asincrono sarebbe teatro (IDX-01).
console.log('\nTest 5: struttura della guardia nel sorgente reale');
{
    ok('dichiarazione module-level `let _emailStartInFlight` presente in index.js',
        flagDecl.length > 0);
    const guardIdx = fnSrc.indexOf('_emailStartInFlight');
    const setIdx = fnSrc.indexOf('_emailStartInFlight = true');
    // Ancora sul PRIMO await reale del body (la query DB candidati) — un
    // indexOf('await') nudo abboccherebbe alla parola nei commenti.
    const firstAwait = fnSrc.indexOf('await getBusinessesForEmailScraping');
    ok('la guardia è testata PRIMA del primo await reale (check sincrono)',
        guardIdx !== -1 && firstAwait !== -1 && guardIdx < firstAwait);
    ok('il flag è armato PRIMA del primo await reale (set sincrono, stesso tick del check)',
        setIdx !== -1 && setIdx < firstAwait);
    ok('rilascio garantito in finally su ogni percorso d\'uscita',
        /finally\s*\{[^}]*_emailStartInFlight = false/.test(fnSrc));
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────────
console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
process.exit(failed > 0 ? 1 : 0);

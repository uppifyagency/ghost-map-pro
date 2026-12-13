/**
 * M9 + M10 (ATOMIC_DATAFLOW_MAP §4.9/§4.10, SERI_FIX_PLAN step 16).
 *
 * M9 — `update_settings` si auto-annulla:
 *   Il handler clampa i valori in ingresso (SETTINGS_LIMITS: maxConcurrent 1-5,
 *   rateLimit 2-60, timeout 5-120) ma poi chiama `await loadSettings()` sotto
 *   un commento FALSO che promette persistenza — loadSettings() invece LEGGE la
 *   chiave legacy `userSettings` e riapplica i RAW persistiti sopra i valori
 *   appena clampati. In più `rateLimit` NON è clampato al load: un raw fuori
 *   range persistito (UI vecchia, console, bug) entra in memoria a ogni boot,
 *   per sempre (es. rateLimit=1000 → meanDelayMs=60 → hammering 16 req/s).
 *
 *   FIX atteso: UNA sola fonte di verità (SETTINGS_LIMITS module-level +
 *   clampSetting(name, raw) pura) applicata a ENTRAMBI i confini di fiducia
 *   (messaggio update_settings E load da storage). Clamp-on-read puro: i raw
 *   in storage restano raw (niente write-on-load: idempotente, zero side
 *   effect al boot), ma NULLA entra in memoria senza passare dal clamp.
 *   La chiamata `await loadSettings()` nel handler viene rimossa (la
 *   persistenza è lato UI: `ghostMapSettings`, ui/sidepanel.js:1537; la chiave
 *   `userSettings` letta da loadSettings non è scritta da nessuno — la
 *   chiamata era no-op nel percorso normale e clobber nel percorso legacy).
 *   Il commento bugiardo censito in §5 viene corretto.
 *
 * M10 — `update_config` risponde `undefined`:
 *   Il case termina con `break;` e la switch non ha codice a valle: il
 *   chiamante che awaita riceve undefined, indistinguibile da SW evitto
 *   (post-S3 il content script tratta undefined come transitorio e ritenta).
 *   FIX atteso: risposta convenzionale { status: 'updated', ... } come il
 *   case gemello `update_settings`. Il case NON va rimosso (raggiungibile
 *   via API/console; censimento codice morto = step 23, fuori scope).
 *
 * Esercita il SORGENTE REALE (estratto da background/index.js, non una
 * replica — convenzione SEC-01/probe) con i collaboratori mockati.
 *
 * Run: node tests/run-m9-m10-settings-clamp-boundaries-node.mjs
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js (loadSettings, case
 * update_settings, case update_config). Se i body acquisiscono NUOVI
 * identificatori esterni, il harness fallisce con ReferenceError esplicito:
 * aggiungere il mock qui.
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

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// ── Estrazione del sorgente REALE ────────────────────────────────────────────
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');

// Strip dei commenti (come run-phantom-config-family-node.mjs): un literal in
// prosa non deve soddisfare un'asserzione di codice.
const code = s => s.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');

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

// Slice di un case della switch di handleMessage: [marker del case, marker del
// case successivo). Entrambi i literal sono unici in index.js (verificato).
function sliceCase(src, caseMarker, nextCaseMarker) {
    const start = src.indexOf(caseMarker);
    const end = src.indexOf(nextCaseMarker);
    if (start === -1 || end === -1 || end <= start) return null;
    return src.slice(start, end);
}

const loadSettingsSrc = extractBalanced(idxSrc, 'async function loadSettings()');
ok('sorgente reale di loadSettings estratto', loadSettingsSrc !== null);

const updSettingsCase = sliceCase(idxSrc, "case 'update_settings':", "case 'clear_data':");
ok('sorgente reale del case update_settings estratto', updSettingsCase !== null);

const updConfigCase = sliceCase(idxSrc, "case 'update_config':", "case 'start_email_scraping':");
ok('sorgente reale del case update_config estratto', updConfigCase !== null);

// Post-fix il clamp condiviso vive a livello modulo e deve viaggiare coi body
// estratti (pre-fix è assente: prelude vuoto, i wrapper compilano comunque).
const limitsDecl = (idxSrc.match(/^const SETTINGS_LIMITS = \{[\s\S]*?\n\};/m) || [''])[0];
const clampDecl = extractBalanced(idxSrc, 'function clampSetting(') || '';
const prelude = `${limitsDecl}\n${clampDecl}\n`;

// ── Harness ──────────────────────────────────────────────────────────────────
const mkLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });
const mkQueue = () => ({ maxConcurrent: 3, meanDelayMs: 0, jitterStdDev: 0 });
const mkScaler = () => {
    const calls = [];
    return { calls, get: () => ({
        setConcurrency: v => calls.push(v),
        reconfigure: options => calls.push(options)
    }) };
};
const mkChrome = userSettings => ({
    storage: { local: { get: async () => (userSettings === undefined ? {} : { userSettings }) } }
});

function buildLoadSettings({ userSettings, jobQueue, scaler }) {
    const fn = new AsyncFunction(
        'chrome', 'jobQueue', 'logger', 'getAutoScaler',
        `${prelude}\n${loadSettingsSrc}\nreturn loadSettings();`
    );
    return () => fn(mkChrome(userSettings), jobQueue, mkLogger(), scaler.get);
}

async function runUpdateSettings({ message, jobQueue, scaler, loadSettingsImpl, CONFIG }) {
    const fn = new AsyncFunction(
        'message', 'jobQueue', 'logger', 'getAutoScaler', 'CONFIG', 'loadSettings',
        `${prelude}\nswitch ('update_settings') {\n${updSettingsCase}\n}`
    );
    return fn(message, jobQueue, mkLogger(), scaler.get,
        CONFIG || { rateLimits: { emailScraping: {} } },
        loadSettingsImpl || (async () => {}));
}

async function runUpdateConfig({ message, jobQueue, CONFIG, safeMerge }) {
    // R2-F3 (2026-08-18): il case update_config ora passa da clampSetting
    // (nuovo identificatore esterno acquisito dal body) → serve il prelude,
    // come da istruzione nel header di questo file. I pin M10 restano validi:
    // rateLimit=30/maxConcurrent=3 sono in range (il clamp è identità) e la
    // risposta resta { status:'updated', applied:<truthy> }.
    const fn = new AsyncFunction(
        'message', 'jobQueue', 'logger', 'CONFIG', 'safeMerge',
        `${prelude}\nswitch ('update_config') {\n${updConfigCase}\n}`
    );
    return fn(message, jobQueue, mkLogger(),
        CONFIG || { selectors: {} },
        safeMerge || ((target, src) => Object.assign(target, src)));
}

// ═══ M9 — confine LOAD: i raw persistiti passano dal clamp ═══════════════════
console.log('\n━━━ M9: loadSettings clampa i raw persistiti (confine load) ━━━');
{
    // rateLimit=1000 (raw legacy fuori range, max=60): oggi entra in memoria
    // raw → meanDelayMs=60ms (hammering). Post-fix: clamp a 60/min → 1000ms.
    const jobQueue = mkQueue(); const scaler = mkScaler();
    await buildLoadSettings({ userSettings: { rateLimit: 1000 }, jobQueue, scaler })();
    check('rateLimit=1000 persistito → meanDelayMs clampato a 1000ms (60/min)', jobQueue.meanDelayMs, 1000);
    check('jitterStdDev coerente col mean clampato (25%)', jobQueue.jitterStdDev, 250);
}
{
    // rateLimit=1 (sotto il min=2): oggi meanDelayMs=60000. Post-fix: 30000.
    const jobQueue = mkQueue(); const scaler = mkScaler();
    await buildLoadSettings({ userSettings: { rateLimit: 1 }, jobQueue, scaler })();
    check('rateLimit=1 persistito → meanDelayMs clampato a 30000ms (2/min)', jobQueue.meanDelayMs, 30000);
}
{
    // Regression pin (già verde): maxConcurrent=99 clampato a 5 e applicato
    // allo scaler (Forensic #10).
    const jobQueue = mkQueue(); const scaler = mkScaler();
    await buildLoadSettings({ userSettings: { maxConcurrent: 99 }, jobQueue, scaler })();
    check('maxConcurrent=99 persistito → clampato a 5', jobQueue.maxConcurrent, 5);
    check('scaler.setConcurrency chiamato col valore clampato', scaler.calls, [5]);
}
{
    // Regression pin (già verde): storage vuoto → nessuna scrittura sul queue.
    const jobQueue = mkQueue(); const scaler = mkScaler();
    await buildLoadSettings({ userSettings: undefined, jobQueue, scaler })();
    check('storage vuoto → jobQueue intatto', [jobQueue.maxConcurrent, jobQueue.meanDelayMs], [3, 0]);
}

// ═══ M9 — auto-annullamento: update clampato NON viene clobberato ════════════
console.log('\n━━━ M9: update_settings non si auto-annulla (niente clobber dai raw) ━━━');
{
    // Sequenza REALE del bug: userSettings legacy raw in storage (rateLimit=
    // 1000) + update_settings con rateLimit=30 valido. Pre-fix: il handler
    // applica 2000ms, poi `await loadSettings()` riapplica il raw → 60ms.
    // Post-fix: resta 2000ms (chiamata rimossa; e comunque il load clampa).
    const jobQueue = mkQueue(); const scaler = mkScaler();
    const legacyLoad = buildLoadSettings({ userSettings: { rateLimit: 1000 }, jobQueue, scaler });
    const resp = await runUpdateSettings({
        message: { settings: { rateLimit: 30 } },
        jobQueue, scaler, loadSettingsImpl: legacyLoad
    });
    check('update rateLimit=30 con raw legacy in storage → meanDelayMs resta 2000ms', jobQueue.meanDelayMs, 2000);
    check('risposta convenzionale invariata', resp, { status: 'updated', applied: true });
}
{
    // Regression pin (già verde): il clamp in ingresso al handler resta.
    const jobQueue = mkQueue(); const scaler = mkScaler();
    await runUpdateSettings({
        message: { settings: { rateLimit: 999, maxConcurrent: 99 } },
        jobQueue, scaler
    });
    check('update rateLimit=999 → clampato a 60/min (1000ms)', jobQueue.meanDelayMs, 1000);
    check('update maxConcurrent=99 → clampato a 5', jobQueue.maxConcurrent, 5);
    check('scaler pilotato col valore clampato (Forensic #10, BH18)', scaler.calls,
        [{ maxConcurrency: 5, desiredConcurrency: 5 }]);
}

// ═══ M9 — statico: un solo clamp, due confini; commento bugiardo corretto ════
console.log('\n━━━ M9 STATIC: clamp condiviso + commento veritiero ━━━');
ok('il commento falso sulla persistenza è stato corretto (§5)',
    !idxSrc.includes('Also persist to storage'),
    'index.js contiene ancora il commento bugiardo');
ok('clamp condiviso: loadSettings usa clampSetting(...)',
    /clampSetting\(/.test(code(loadSettingsSrc)),
    'loadSettings non passa dal clamp condiviso');
ok('clamp condiviso: update_settings usa clampSetting(...)',
    /clampSetting\(/.test(code(updSettingsCase)),
    'update_settings non passa dal clamp condiviso');
ok('SETTINGS_LIMITS è module-level (unica fonte di verità per entrambi i confini)',
    limitsDecl.length > 0,
    'const SETTINGS_LIMITS non trovato a livello modulo');
ok('il handler update_settings NON richiama loadSettings (niente clobber)',
    !/loadSettings\(\)/.test(code(updSettingsCase)),
    'update_settings chiama ancora loadSettings()');

// ═══ M10 — update_config risponde con shape convenzionale ═══════════════════
console.log('\n━━━ M10: update_config risponde (non più undefined) ━━━');
{
    const jobQueue = mkQueue();
    const resp = await runUpdateConfig({
        message: { settings: { rateLimit: 30, maxConcurrent: 3 } },
        jobQueue
    });
    ok('risposta definita (oggi undefined = indistinguibile da SW evitto)',
        resp !== undefined && resp !== null, `got ${JSON.stringify(resp)}`);
    ok('shape convenzionale { status: ... }',
        typeof resp === 'object' && typeof resp?.status === 'string', `got ${JSON.stringify(resp)}`);
    // Il comportamento applicativo del case resta invariato (fix solo risposta).
    check('settings ancora applicati al jobQueue (comportamento invariato)',
        [jobQueue.maxConcurrent, jobQueue.meanDelayMs], [3, 2000]);
}
{
    // Ramo selectors: safeMerge ancora invocato + risposta definita.
    const merges = [];
    const CONFIG = { selectors: { existing: 'x' } };
    const resp = await runUpdateConfig({
        message: { config: { selectors: { title: 'h1.new' } } },
        jobQueue: mkQueue(), CONFIG,
        safeMerge: (target, src) => { merges.push(src); Object.assign(target, src); }
    });
    check('safeMerge sui selectors ancora invocato (comportamento invariato)', merges, [{ title: 'h1.new' }]);
    ok('risposta definita anche sul ramo selectors', resp !== undefined && typeof resp?.status === 'string');
}
ok("il case 'update_config' NON è stato rimosso (censimento morto = step 23, fuori scope)",
    /case 'update_config':/.test(code(idxSrc)));

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

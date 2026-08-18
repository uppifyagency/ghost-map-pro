/**
 * NEW-1 (SERI_FIX_PLAN step 24, scoperto in M9, confermato dal fact-checker).
 *
 * `loadSettings()` (background/index.js) legge la chiave storage `userSettings`
 * — che NESSUNO ha mai scritto in TUTTA la storia git (verificato con
 * `git log --all -S`). La UI persiste i settaggi in `ghostMapSettings`
 * (ui/sidepanel.js saveSettings, :1537) con shape identica:
 * { rateLimit, maxConcurrent, timeout } (stessi nomi campo — zero mapping).
 *
 * Conseguenza: loadSettings è un no-op su qualunque installazione reale ⇒ i
 * settaggi utente NON sopravvivono al riavvio del SW (eviction ~30s idle):
 * tornano ai default finché l'utente non risalva dalla UI.
 *
 * FIX atteso (minimo):
 *   1. loadSettings legge `ghostMapSettings` (chiave reale scritta dalla UI),
 *      con fallback di sola lettura a `userSettings` (una riga: mantiene verdi
 *      i pin clamp-at-load di run-m9-m10 e onora eventuali scritture console;
 *      `ghostMapSettings` ha SEMPRE precedenza).
 *   2. Ogni valore passa da clampSetting() (M9) — il boot ora applica valori
 *      UI prima ignorati, anche assurdi salvati mesi fa: il clamp è la rete.
 *   3. Coerenza col confine runtime (case update_settings): anche `timeout`
 *      viene applicato al load (CONFIG.rateLimits.emailScraping.timeout),
 *      altrimenti il terzo campo resta vittima dello stesso bug.
 *
 * Esercita il SORGENTE REALE (estratto da background/index.js, non una
 * replica — convenzione SEC-01/probe) con i collaboratori mockati.
 *
 * Run: node tests/run-new1-settings-key-node.mjs
 *
 * LAST-SYNCED: 2026-08-18 con background/index.js (loadSettings). Se il body
 * acquisisce NUOVI identificatori esterni, il harness fallisce con
 * ReferenceError esplicito: aggiungere il mock qui.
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

// Strip dei commenti (come run-m9-m10): un literal in prosa non deve
// soddisfare un'asserzione di codice.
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

const loadSettingsSrc = extractBalanced(idxSrc, 'async function loadSettings()');
ok('sorgente reale di loadSettings estratto', loadSettingsSrc !== null);

// Il clamp condiviso M9 vive a livello modulo e deve viaggiare col body.
const limitsDecl = (idxSrc.match(/^const SETTINGS_LIMITS = \{[\s\S]*?\n\};/m) || [''])[0];
const clampDecl = extractBalanced(idxSrc, 'function clampSetting(') || '';
const prelude = `${limitsDecl}\n${clampDecl}\n`;

// ── Harness ──────────────────────────────────────────────────────────────────
const mkLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });
const mkQueue = () => ({ maxConcurrent: 3, meanDelayMs: 0, jitterStdDev: 0 });
const mkScaler = () => {
    const calls = [];
    return { calls, get: () => ({ setConcurrency: v => calls.push(v) }) };
};
const mkConfig = () => ({ rateLimits: { emailScraping: { timeout: 30000 } } });

// Storage fedele all'API chrome: get(keys) restituisce SOLO le chiavi
// richieste presenti nello store — così il test fallisce se loadSettings
// non CHIEDE la chiave giusta (il bug reale), non solo se non la usa.
const mkChrome = store => ({
    storage: {
        local: {
            get: async (keys) => {
                const asked = Array.isArray(keys) ? keys : [keys];
                const out = {};
                for (const k of asked) if (k in store) out[k] = store[k];
                return out;
            }
        }
    }
});

function buildLoadSettings({ store, jobQueue, scaler, CONFIG }) {
    const fn = new AsyncFunction(
        'chrome', 'jobQueue', 'logger', 'getAutoScaler', 'CONFIG',
        `${prelude}\n${loadSettingsSrc}\nreturn loadSettings();`
    );
    return () => fn(mkChrome(store), jobQueue, mkLogger(), scaler.get, CONFIG);
}

// ═══ CORE — la chiave REALE scritta dalla UI viene letta e applicata ═════════
console.log('\n━━━ NEW-1: ghostMapSettings (chiave reale della UI) applicata al boot ━━━');
{
    // Shape ESATTA scritta da ui/sidepanel.js saveSettings (:1515-1537).
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({
        store: { ghostMapSettings: { rateLimit: 30, maxConcurrent: 2, timeout: 45 } },
        jobQueue, scaler, CONFIG
    })();
    check('rateLimit=30 (valido) → meanDelayMs=2000ms', jobQueue.meanDelayMs, 2000);
    check('jitterStdDev = 25% del mean', jobQueue.jitterStdDev, 500);
    check('maxConcurrent=2 (valido) → applicato al queue', jobQueue.maxConcurrent, 2);
    check('scaler pilotato (Forensic #10, come update_settings)', scaler.calls, [2]);
    check('timeout=45 (valido) → CONFIG.rateLimits.emailScraping.timeout=45000 (coerenza con update_settings)',
        CONFIG.rateLimits.emailScraping.timeout, 45000);
}

// ═══ CLAMP — valori assurdi salvati mesi fa (mai applicati al boot!) ═════════
console.log('\n━━━ NEW-1: valori fuori range in ghostMapSettings → clampati (rete M9) ━━━');
{
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({
        store: { ghostMapSettings: { rateLimit: 1000, maxConcurrent: 99, timeout: 9999 } },
        jobQueue, scaler, CONFIG
    })();
    check('rateLimit=1000 → clampato a 60/min (1000ms)', jobQueue.meanDelayMs, 1000);
    check('maxConcurrent=99 → clampato a 5', jobQueue.maxConcurrent, 5);
    check('scaler riceve il valore clampato', scaler.calls, [5]);
    check('timeout=9999 → clampato a 120s (120000ms)', CONFIG.rateLimits.emailScraping.timeout, 120000);
}
{
    // Non-numerici: skip del campo, niente NaN in memoria (contratto clampSetting).
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({
        store: { ghostMapSettings: { rateLimit: 'abc', maxConcurrent: {}, timeout: 'x' } },
        jobQueue, scaler, CONFIG
    })();
    check('valori non numerici → jobQueue intatto (no NaN)',
        [jobQueue.maxConcurrent, jobQueue.meanDelayMs, jobQueue.jitterStdDev], [3, 0, 0]);
    check('CONFIG timeout intatto', CONFIG.rateLimits.emailScraping.timeout, 30000);
    check('scaler mai chiamato', scaler.calls, []);
}

// ═══ NON-REGRESSIONE — chiave assente / fallback legacy ══════════════════════
console.log('\n━━━ NEW-1: chiave assente → default; fallback legacy userSettings ━━━');
{
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({ store: {}, jobQueue, scaler, CONFIG })();
    check('storage vuoto → jobQueue intatto (default)',
        [jobQueue.maxConcurrent, jobQueue.meanDelayMs], [3, 0]);
    check('storage vuoto → CONFIG intatto', CONFIG.rateLimits.emailScraping.timeout, 30000);
}
{
    // Fallback di sola lettura: userSettings onorato SOLO in assenza di
    // ghostMapSettings (mantiene verdi i pin clamp-at-load di run-m9-m10).
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({
        store: { userSettings: { rateLimit: 30 } },
        jobQueue, scaler, CONFIG
    })();
    check('solo userSettings (legacy) → ancora applicato (clampato)', jobQueue.meanDelayMs, 2000);
}
{
    // Precedenza: se entrambe presenti, vince la chiave reale della UI.
    const jobQueue = mkQueue(); const scaler = mkScaler(); const CONFIG = mkConfig();
    await buildLoadSettings({
        store: {
            ghostMapSettings: { rateLimit: 30 },
            userSettings: { rateLimit: 10 }
        },
        jobQueue, scaler, CONFIG
    })();
    check('ghostMapSettings vince su userSettings (2000ms, non 6000ms)', jobQueue.meanDelayMs, 2000);
}

// ═══ STATICO — la chiave giusta è nel sorgente ═══════════════════════════════
console.log('\n━━━ NEW-1 STATIC: loadSettings legge la chiave reale ━━━');
ok("loadSettings referenzia 'ghostMapSettings' (chiave scritta dalla UI)",
    /ghostMapSettings/.test(code(loadSettingsSrc)),
    'loadSettings legge ancora solo la chiave orfana userSettings');
ok('loadSettings applica anche timeout (coerenza col confine runtime update_settings)',
    /timeout/.test(code(loadSettingsSrc)),
    'timeout resta vittima dello stesso bug: non sopravvive alla eviction');

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

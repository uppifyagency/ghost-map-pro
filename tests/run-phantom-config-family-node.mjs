/**
 * Forensic #9-#12 (2026-06-11) — the phantom-config family.
 *
 * Root cause (shared): singleton "first-config-wins" + EAGER getter calls at
 * module load that beat the authoritative initialize(), silently. Result: whole
 * tuning subsystems ran on constructor DEFAULTS instead of configured values.
 *
 * #9  AutoScaler ran defaults (min1/max10/desired3) — a max of 10, DOUBLE the
 *     anti-detection design ceiling of 5 — because email-scraper-v2.js called
 *     getAutoScaler() with no options at module load, before index.js could
 *     configure it.
 * #10 The settings `maxConcurrent` slider was WRITE-ONLY: the run loop reads
 *     autoScaler.getConcurrency(), which nothing connected the slider to.
 * #11 SessionPool ran defaults (3 errors / 3600s) instead of the authoritative
 *     5 / 1800s, because eager getSessionPool() calls won the singleton race
 *     AND initialize() never re-applied the tuning knobs.
 * #12 loadConfig() was never invoked anywhere, so UI selector overrides were
 *     dead. (Now invoked in the content-script realm where CONFIG.selectors is
 *     actually consumed.)
 *
 * REAL behavioral assertions (AutoScaler/SessionPool are importable with a tiny
 * chrome stub) + STATIC wiring assertions for the MV3-bound index.js / content
 * script. Mix mirrors run-autoscaler-pure-logic-node.mjs + run-save-dead-letter.
 *
 * Run: node tests/run-phantom-config-family-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

globalThis.chrome = globalThis.chrome || {
    runtime: { getManifest: () => ({ version: 't', update_url: 'x' }) },
    storage: { local: { get: async () => ({}), set: async () => {} } }
};

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── #9 REAL: configureAutoScaler wins regardless of creation order ─────────
console.log('\n━━━ #9 AutoScaler: authoritative config beats eager default instance ━━━');
{
    const { getAutoScaler, configureAutoScaler, resetAutoScalerForTest } = await import('../lib/AutoScaler.js');
    resetAutoScalerForTest();

    // Simulate the BUG ORDER: an eager no-option getter runs first (this is
    // exactly what email-scraper-v2.js did at module load). Defense-in-depth:
    // the CONSTRUCTOR default ceiling is now 5 (was 10 — the #9 root cause), so
    // even an unconfigured instance can't exceed the anti-detection ceiling.
    const eager = getAutoScaler();
    check('eager getter default ceiling is 5 (was 10 pre-fix — defense-in-depth)', eager.options.maxConcurrency, 5);
    check('eager getter default desired is 3', eager.getConcurrency(), 3);

    // Now the authoritative caller configures (index.js initialize()).
    const authoritative = configureAutoScaler({
        minConcurrency: 1, maxConcurrency: 5, desiredConcurrency: 3
    });
    check('same singleton returned (not a new instance)', authoritative === eager, true);
    check('authoritative max=5 holds', eager.options.maxConcurrency, 5);
    check('authoritative min=1 applied', eager.options.minConcurrency, 1);
    check('desired clamped within new bounds', eager.getConcurrency(), 3);

    // A late plain getter with options must NOT silently override; it warns and
    // is ignored (the instance keeps authoritative values).
    const late = getAutoScaler({ maxConcurrency: 99 });
    check('late getAutoScaler({max:99}) ignored — ceiling holds at 5', late.options.maxConcurrency, 5);
    checkTrue('late conflicting options recorded a warning', !!late._lastConflictWarning);

    resetAutoScalerForTest();
}

// ─── #10 REAL: setConcurrency actually moves the value the run loop reads ────
console.log('\n━━━ #10 maxConcurrent slider drives the live scaler ━━━');
{
    const { configureAutoScaler, resetAutoScalerForTest } = await import('../lib/AutoScaler.js');
    resetAutoScalerForTest();
    const as = configureAutoScaler({ minConcurrency: 1, maxConcurrency: 5, desiredConcurrency: 3 });
    as.setConcurrency(4);
    check('getConcurrency() reflects the slider value (run loop reads this)', as.getConcurrency(), 4);
    as.setConcurrency(99); // above ceiling
    check('setConcurrency clamps to authoritative max (5)', as.getConcurrency(), 5);
    as.setConcurrency(0); // below floor
    check('setConcurrency clamps to authoritative min (1)', as.getConcurrency(), 1);
    resetAutoScalerForTest();
}

// ─── #11 REAL: initialize() re-applies tuning knobs to a pre-created pool ────
console.log('\n━━━ #11 SessionPool: initialize() re-applies authoritative knobs ━━━');
{
    const mod = await import('../lib/SessionPool.js');
    const { getSessionPool, initializeSessionPool, resetSessionPool } = mod;
    if (typeof resetSessionPool === 'function') resetSessionPool();

    // BUG ORDER: eager getter (area-search-style) creates the pool first.
    const eagerPool = getSessionPool();
    check('eager pool starts at default maxErrorScore=3', eagerPool.maxErrorScore, 3);
    check('eager pool starts at default maxAgeSecs=3600', eagerPool.maxAgeSecs, 3600);

    // Authoritative init applies tuning to the SAME instance (no restore/persist
    // to keep the test pure).
    await initializeSessionPool({
        maxErrorScore: 5, maxAgeSecs: 1800,
        restoreFromStorage: false, autoPersistIntervalMs: 0
    });
    check('maxErrorScore now 5 (was silently 3 pre-fix)', eagerPool.maxErrorScore, 5);
    check('maxAgeSecs now 1800 (was silently 3600 pre-fix)', eagerPool.maxAgeSecs, 1800);
    if (typeof resetSessionPool === 'function') resetSessionPool();
}

// ─── STATIC wiring (MV3-bound files) ────────────────────────────────────────
console.log('\n━━━ STATIC: eager getters removed / lazified ━━━');
const v2 = readFileSync(resolve(root, 'background/email-scraper-v2.js'), 'utf8');
const tab = readFileSync(resolve(root, 'background/TabScraperFallback.js'), 'utf8');
const area = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
const idx = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const jq = readFileSync(resolve(root, 'background/jobQueue.js'), 'utf8');
const contentIdx = readFileSync(resolve(root, 'content/gmb/index.js'), 'utf8');

// Strip comments so a literal in prose can't satisfy a code assertion.
const code = s => s.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');

checkTrue('email-scraper-v2: no eager `const autoScaler = getAutoScaler()` at module load',
    !/^const autoScaler = getAutoScaler\(\)/m.test(code(v2)));
checkTrue('email-scraper-v2: uses lazy _getAutoScaler()', /_getAutoScaler\(\)/.test(code(v2)));
checkTrue('TabScraperFallback: dead eager getSessionPool() removed',
    !/getSessionPool/.test(code(tab)));
// S9 (2026-08-18): the former positive pin "uses lazy _getSessionPool()" is
// superseded — area-search's pool usage was pure theater (session acquired,
// never consumed) and was removed entirely. Forensic #11's INTENT ("no eager
// config-bearing pool creation racing index.js authoritative init") is
// satisfied strictly more strongly by zero references. See
// tests/run-s9-area-search-session-theater-node.mjs for the full pin.
checkTrue('area-search: SessionPool usage fully removed (S9, supersedes Forensic #11 lazy pin)',
    !/getSessionPool/.test(code(area)));
checkTrue('jobQueue: uses pure accessor getAutoScaler() (no inline config)',
    /this\.autoScaler = getAutoScaler\(\);/.test(code(jq)));

console.log('\n━━━ STATIC: authoritative wiring present ━━━');
checkTrue('index.js calls configureAutoScaler (authoritative)',
    /configureAutoScaler\(\{/.test(code(idx)));
checkTrue('index.js update_settings drives the scaler: getAutoScaler().setConcurrency(',
    /getAutoScaler\(\)\.setConcurrency\(/.test(code(idx)));
checkTrue('index.js maxConcurrent ceiling lowered to 5 (matches scaler max)',
    /maxConcurrent:\s*\{\s*min:\s*1,\s*max:\s*5\s*\}/.test(code(idx)));

console.log('\n━━━ #12 loadConfig invoked in the consuming (content-script) realm ━━━');
checkTrue('content/gmb/index.js imports loadConfig', /import\s*\{[^}]*loadConfig[^}]*\}\s*from\s*['"]\.\.\/\.\.\/lib\/config\.js['"]/.test(contentIdx));
checkTrue('content/gmb/index.js actually awaits loadConfig() at startup',
    /await loadConfig\(\)/.test(code(contentIdx)));
checkTrue('loadConfig runs BEFORE observer construction (merge then initialize)',
    /await loadConfig\(\)[\s\S]{0,200}initialize\(\)/.test(code(contentIdx)));

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

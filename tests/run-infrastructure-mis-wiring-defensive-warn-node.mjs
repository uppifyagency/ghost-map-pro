/**
 * BUG-3 Step 1: verify shutdownInfrastructure emits a defensive warning
 * when a component is mis-wired (e.g. Map passed instead of wrapper/
 * namespace with stopCleanupTimer/shutdown/stop method).
 *
 * Pre-fix: silent skip (typeof guard absorbs the error, no warn emitted).
 * Post-fix: logger.warn captures the mis-wiring and continues execution.
 *
 * Strategy:
 *   - Source-presence: grep lib/infrastructure.js for `logger.warn` in
 *     all 5 phase branches (jobQueue, systemMonitor, autoScaler,
 *     circuitBreaker, sessionPool).
 *   - Behavioral: stub console.warn (logger.warn fans out to it), call
 *     shutdownInfrastructure with deliberately mis-wired components
 *     (Map for circuitBreaker, plain object for sessionPool, etc.),
 *     assert warn called for each.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(name, actual, expected) {
    const ok = actual === expected;
    if (ok) { passed++; console.log(`  ✅ ${name}`); }
    else { failed++; console.log(`  ❌ ${name}: expected ${expected}, got ${actual}`); }
}

console.log('\n🧪 BUG-3 Step 1: infrastructure.js defensive hardening\n');

const infraSrc = readFileSync(resolve(repoRoot, 'lib/infrastructure.js'), 'utf-8');
const bgSrc = readFileSync(resolve(repoRoot, 'background/index.js'), 'utf-8');

// ━━━ Source-presence: each phase must have logger.warn for missing method ━━━
// We look for `logger.warn` calls within each phase block (heuristic: phase
// boundaries are the `if (componentName)` blocks).

function phaseHasDefensiveWarn(src, componentName, methodName) {
    // Find the phase block: `if (<componentName>) { ... }`
    const startRe = new RegExp(`if\\s*\\(\\s*${componentName}\\s*\\)\\s*\\{`);
    const m = src.match(startRe);
    if (!m) return false;
    const start = m.index + m[0].length;
    let depth = 1, i = start;
    while (i < src.length && depth > 0) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        i++;
    }
    const phaseBody = src.slice(start, i - 1);
    // Verify defensive warn exists in this phase
    return /logger\.warn\s*\(/.test(phaseBody) &&
           new RegExp(methodName).test(phaseBody);
}

check('Phase: jobQueue has defensive warn for missing stop()',
    phaseHasDefensiveWarn(infraSrc, 'jobQueue', 'stop'), true);
check('Phase: systemMonitor has defensive warn for missing shutdown()',
    phaseHasDefensiveWarn(infraSrc, 'systemMonitor', 'shutdown'), true);
check('Phase: autoScaler has defensive warn for missing shutdown()',
    phaseHasDefensiveWarn(infraSrc, 'autoScaler', 'shutdown'), true);
check('Phase: circuitBreaker has defensive warn for missing stopCleanupTimer()',
    phaseHasDefensiveWarn(infraSrc, 'circuitBreaker', 'stopCleanupTimer'), true);
check('Phase: sessionPool has defensive warn for missing shutdown()',
    phaseHasDefensiveWarn(infraSrc, 'sessionPool', 'shutdown'), true);

// ━━━ background/index.js: safe import shape (BUG-3 + DEBT-3) ━━━
// Pre-BUG-3: `import { stopCleanupTimer as stopCircuitBreakerTimer }` —
// callable but easy to mis-wrap.
// BUG-3 Step 1: `import * as circuitBreakerModule` (namespace import; the
// whole module surface is bound to one symbol).
// DEBT-3 (2026-05-27): `import { circuitBreaker }` — the new frozen
// Object.freeze namespace export. Equivalent safety since the raw Map
// is now renamed `_circuitBreakerStateMap` — the BUG-3 trap is
// structurally impossible regardless of import shape, but we still want
// a positive assertion that the import comes from CircuitBreaker.js and
// does NOT grab the renamed Map symbol.
const cbImportRegex = /import\s+(?:\*\s+as\s+\w+|\{\s*circuitBreaker\b[^}]*\})\s+from\s+['"]\.\.\/lib\/CircuitBreaker\.js['"]/;
check('background/index.js imports CircuitBreaker via safe shape (namespace OR `{ circuitBreaker }`)',
    cbImportRegex.test(bgSrc), true);
// Tighter check: scan only ACTUAL import statements from CircuitBreaker.js
// (not comments / not narrative text), and assert none of them grab the
// raw state Map. This is the DEBT-3 invariant in symbol-binding form.
const cbImportLines = (bgSrc.match(/^import\s+.*from\s+['"]\.\.\/lib\/CircuitBreaker\.js['"];?$/gm) || []);
const cbImportsGrabRawMap = cbImportLines.some(line => /_circuitBreakerStateMap/.test(line));
check('background/index.js import statements do NOT bind `_circuitBreakerStateMap` (DEBT-3 trap closed at binding site)',
    !cbImportsGrabRawMap, true);

// ━━━ Behavioral: simulate mis-wiring with stubbed console.warn ━━━

const warnings = [];
const errors = [];

const origWarn = console.warn;
console.warn = (...args) => warnings.push(args.join(' '));
const origError = console.error;
console.error = (...args) => errors.push(args.join(' '));

try {
    // Dynamic import after console patches.
    const infraModuleUrl = 'file://' + resolve(repoRoot, 'lib/infrastructure.js');
    const { shutdownInfrastructure } = await import(infraModuleUrl);

    warnings.length = 0; // reset after import-time noise

    // Test 1: Map passed for circuitBreaker (the canonical mis-wire).
    await shutdownInfrastructure({
        jobQueue: { stop: async () => {} },
        circuitBreaker: new Map(),  // ← mis-wired: Map has no stopCleanupTimer
        sessionPool: { shutdown: async () => {} }
    });
    const cbMisWireWarn = warnings.some(w => /circuitBreaker/i.test(w) && /stopCleanupTimer/i.test(w));
    check('Mis-wired Map for circuitBreaker → defensive warn emitted', cbMisWireWarn, true);

    warnings.length = 0;

    // Test 2: plain object missing shutdown method for sessionPool.
    await shutdownInfrastructure({
        jobQueue: { stop: async () => {} },
        sessionPool: { foo: 'bar' }  // ← no shutdown()
    });
    const spMisWireWarn = warnings.some(w => /sessionPool/i.test(w) && /shutdown/i.test(w));
    check('Mis-wired plain obj for sessionPool → defensive warn emitted', spMisWireWarn, true);

    warnings.length = 0;

    // Test 3: regression — correct wiring should NOT emit warnings.
    let cbCalled = false;
    await shutdownInfrastructure({
        jobQueue: { stop: async () => {} },
        circuitBreaker: { stopCleanupTimer: () => { cbCalled = true; } }
    });
    check('Correctly-wired circuitBreaker wrapper → stopCleanupTimer called', cbCalled, true);
    const noFalsePositive = !warnings.some(w => /stopCleanupTimer/i.test(w) && /missing/i.test(w));
    check('Correctly-wired component → no spurious warn', noFalsePositive, true);

} finally {
    console.warn = origWarn;
    console.error = origError;
}

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

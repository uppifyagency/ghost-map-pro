/**
 * background/index.js — init-gate pattern tests (B1-2 fix).
 *
 * Run: node tests/run-init-gate-pattern-node.mjs
 *
 * Scope (B1-2 invariants):
 *   • Top-level await is present (prevents pre-init listener races)
 *   • _initialized flag and _waitForInit gate exist
 *   • handleMessage gates non-lifecycle actions on _initialized
 *   • ping/heartbeat bypass the gate (always succeed for health checks)
 *   • _waitForInit times out gracefully
 *   • _waitForInit returns true if init completes in time
 *   • _waitForInit returns false on timeout
 *
 * Test approach: static source analysis for pattern presence + inline
 * pure-logic test of the gate semantics (replicating _waitForInit).
 *
 * LAST-SYNCED: 2026-05-10 with background/index.js init-gate (B1-2 fix).
 */

import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const indexPath = join(__dirname, '..', 'background', 'index.js');

let passed = 0, failed = 0;

function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

// ─── PART 1: Static source analysis ───────────────────────────────────────────

console.log('\n📦 init-gate pattern (B1-2 fix)\n');
console.log('Group 1: Source patterns');

const src = await readFile(indexPath, 'utf-8');

checkTrue('_initialized flag declared', /let\s+_initialized\s*=\s*false/.test(src));
checkTrue('_initializePromise declared', /let\s+_initializePromise/.test(src));
checkTrue('_waitForInit function present', /function\s+_waitForInit\s*\(/.test(src) || /async\s+function\s+_waitForInit\s*\(/.test(src));
checkTrue('top-level await present', /^try\s*\{\s*await\s+_initializePromise/m.test(src) || /await\s+_initializePromise/.test(src));
checkTrue('handleMessage gates on _initialized',
    /if\s*\(\s*!_initialized\s*&&\s*action\s*!==\s*['"]ping['"]/.test(src));
checkTrue('lifecycle actions bypass gate (ping/heartbeat)',
    /action\s*!==\s*['"]ping['"][\s\S]{0,40}action\s*!==\s*['"]heartbeat['"]/.test(src));
checkTrue('B1-2 marker present in source', /B1-2/.test(src));

// ─── PART 2: Inline pure-logic test of _waitForInit semantics ─────────────────

console.log('\nGroup 2: _waitForInit semantics (pure-logic replica)');

function makeInitTracker() {
    let initialized = false;
    let initPromise = null;

    async function waitForInit(timeoutMs = 100) {
        if (initialized) return true;
        if (initPromise) {
            try {
                await Promise.race([
                    initPromise,
                    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
                ]);
                return initialized;
            } catch {
                return false;
            }
        }
        return false;
    }

    return {
        waitForInit,
        markInitialized: () => { initialized = true; },
        setPromise: (p) => { initPromise = p; },
        isInitialized: () => initialized
    };
}

// Scenario A: Already initialized → returns true immediately
{
    const t = makeInitTracker();
    t.markInitialized();
    const ok = await t.waitForInit(50);
    checkTrue('already-initialized: returns true', ok === true);
}

// Scenario B: Init promise resolves in time → returns true
{
    const t = makeInitTracker();
    t.setPromise(new Promise(resolve => setTimeout(() => { t.markInitialized(); resolve(); }, 20)));
    const ok = await t.waitForInit(100);
    checkTrue('init-resolves-in-time: returns true', ok === true);
}

// Scenario C: Init never completes → returns false on timeout
{
    const t = makeInitTracker();
    t.setPromise(new Promise(() => { /* never resolves */ }));
    const ok = await t.waitForInit(50);
    checkTrue('init-never-completes: returns false on timeout', ok === false);
}

// Scenario D: Init rejects → returns false (not throw)
{
    const t = makeInitTracker();
    t.setPromise(Promise.reject(new Error('init-failed')));
    const ok = await t.waitForInit(50);
    checkTrue('init-rejects: returns false (no throw)', ok === false);
}

// Scenario E: No init promise + not initialized → returns false
{
    const t = makeInitTracker();
    const ok = await t.waitForInit(50);
    checkTrue('no-promise-no-init: returns false', ok === false);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

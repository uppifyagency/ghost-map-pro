/**
 * BG-16 — TabScraperFallback._trackActiveTab silent fail leaves orphan tabs.
 *
 * Run: node tests/run-bg16-trackactivetab-silent-fail-orphan-node.mjs
 *
 * Bug (pre-fix): `_trackActiveTab` performs an `await _activeTabsState.set(...)`
 * inside a try/catch that swallows any storage failure with a debug-level log
 * and returns void. The caller (`createTab`) ignores the outcome and proceeds
 * to track only the in-memory mirror via `_activeTabsInMemory.add(tabId)`.
 *
 * Failure mode: if storage.session.set() fails (quota, extension context
 * invalidated, transient I/O), the persisted ledger does NOT contain the
 * tabId. `forceCleanupAllTabs` reads ONLY from the persisted ledger, so on
 * the next eviction-rehydrate cycle the orphan tab is invisible to cleanup
 * and lingers as a minimized popup window the user cannot easily find.
 *
 * Fix:
 *   1. `_trackActiveTab` retries the set() once on failure (transient I/O),
 *      then logs at WARN (not debug) and returns false to the caller.
 *   2. `createTab` checks the return value and, on failure, closes the
 *      popup window it just created and returns null — preferring an
 *      aborted extraction over an orphan tab.
 *
 * Coverage:
 *   T1 — STATIC: `_trackActiveTab` is declared with a return value
 *        contract (signature comment mentions Promise<boolean>) AND
 *        contains a return statement that yields boolean.
 *   T2 — STATIC: `createTab` consults the return of `_trackActiveTab`
 *        (no longer a fire-and-forget await).
 *   T3 — STATIC: `createTab` invokes `chrome.windows.remove` on the
 *        track-failure path (orphan-tab rollback).
 *   T4 — PURE LOGIC: retry-once-then-fail returns false; one transient
 *        fail then success returns true.
 *
 * LAST-SYNCED: 2026-05-27 with background/TabScraperFallback.js
 *   (_trackActiveTab ~line 119, createTab ~line 810).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function checkEq(label, a, b) {
    const ok = JSON.stringify(a) === JSON.stringify(b);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
}

console.log('\n━━━ BG-16 STATIC: TabScraperFallback.js ━━━');
const src = readFileSync(resolve(root, 'background/TabScraperFallback.js'), 'utf8');

// ── T1: _trackActiveTab now returns boolean ───────────────────────────
// Slice the function body up to the first matching closing brace at column 0.
const trackFn = src.match(/async function _trackActiveTab\(tabId\) \{[\s\S]*?\n\}/);
checkTrue('_trackActiveTab function extracted', !!trackFn);
if (trackFn) {
    const body = trackFn[0];
    checkTrue('_trackActiveTab returns boolean (true on success path)',
        /return\s+true\s*;/.test(body),
        'BG-16: caller must be able to tell success from silent failure');
    checkTrue('_trackActiveTab returns false on failure path',
        /return\s+false\s*;/.test(body),
        'BG-16: silent fail returns void → caller cannot rollback');
    checkTrue('_trackActiveTab logs at warn level on definitive failure',
        /logger\.warn\(/.test(body),
        'BG-16: pre-fix used debug — invisible in production');
}

// ── T2 + T3: createTab checks return + rolls back on failure ──────────
const createFn = src.match(/async function createTab\(url, config\) \{[\s\S]*?\n\}/);
checkTrue('createTab function extracted', !!createFn);
if (createFn) {
    const body = createFn[0];
    // Pre-fix: `await _trackActiveTab(innerTab.id);` (no result used).
    // Post-fix: `const tracked = await _trackActiveTab(...)` OR equivalent.
    checkTrue('createTab consumes the return of _trackActiveTab',
        /=\s*await\s+_trackActiveTab\(/.test(body),
        'BG-16: pre-fix was fire-and-forget await — rollback never triggers');
    checkTrue('createTab rollback closes popup window on track failure',
        /chrome\.windows\.remove\(/.test(body),
        'BG-16: without rollback, a tracking failure leaves an orphan popup');
}

// ── T4 PURE: retry-then-fail semantics ────────────────────────────────
console.log('\n━━━ T4 PURE: _trackActiveTab retry-then-fail semantics ━━━');

// Replicate the post-fix retry logic with an injected storage mock.
async function trackWithStore(tabId, store) {
    if (typeof tabId !== 'number' || !Number.isFinite(tabId)) return false;
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const current = await store.get();
            const arr = Array.isArray(current) ? current : [];
            if (!arr.includes(tabId)) {
                await store.set([...arr, tabId]);
            }
            return true;
        } catch (e) {
            lastErr = e;
            if (attempt === 0) await new Promise(r => setTimeout(r, 10));
        }
    }
    return false;
}

// Case A: set always fails → returns false after retry
{
    const store = {
        get: async () => [],
        set: async () => { throw new Error('storage-quota-exceeded'); },
    };
    const r = await trackWithStore(42, store);
    checkEq('always-fail → false', r, false);
}
// Case B: first set fails, second succeeds → returns true
{
    let calls = 0;
    let stored = [];
    const store = {
        get: async () => stored,
        set: async (v) => {
            calls++;
            if (calls === 1) throw new Error('transient');
            stored = v;
        },
    };
    const r = await trackWithStore(42, store);
    checkEq('first-fail then success → true', r, true);
    checkEq('stored array contains tabId', stored, [42]);
}
// Case C: clean success on first try → returns true
{
    let stored = [];
    const store = {
        get: async () => stored,
        set: async (v) => { stored = v; },
    };
    const r = await trackWithStore(7, store);
    checkEq('clean success → true', r, true);
    checkEq('stored has the id', stored, [7]);
}
// Case D: non-finite id rejected immediately
{
    const r = await trackWithStore(NaN, { get: async () => [], set: async () => { } });
    checkEq('NaN id rejected', r, false);
}

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

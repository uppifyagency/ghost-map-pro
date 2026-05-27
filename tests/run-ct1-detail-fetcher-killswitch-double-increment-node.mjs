/**
 * CT-1 — detail-fetcher kill-switch double-increment regression test.
 *
 * Run: node tests/run-ct1-detail-fetcher-killswitch-double-increment-node.mjs
 *
 * Bug (pre-fix): inside fetchPlaceDetail(), the non-retryable branch
 * (HTTP 400 && !rateLimited) increments stats.failed and consecutiveFails
 * THEN breaks out of the while loop. The post-loop code unconditionally
 * increments stats.failed and consecutiveFails again. Result: each
 * non-retryable failure counts as TWO failures, so the kill-switch
 * (CONFIG.killSwitchAfterFails = 3) trips after 2 actual failures
 * instead of 3.
 *
 * Fix: remove the increments in the non-retryable branch. Centralise
 * the counting in the post-loop code so every path through the while
 * adds exactly +1.
 *
 * Coverage:
 *   T1 — STATIC: the non-retryable branch source does NOT contain
 *        consecutiveFails++ or stats.failed++ (regression guard).
 *   T2 — PURE LOGIC: 2 non-retryable failures → consecutiveFails === 2
 *        (NOT 4) and kill-switch NOT tripped.
 *   T3 — PURE LOGIC: 3 non-retryable failures → kill-switch tripped
 *        and consecutiveFails === 3.
 *   T4 — PURE LOGIC: rate-limited path (full retry exhaustion) still
 *        counts as 1 failure (no regression on the retry branch).
 *   T5 — PURE LOGIC: success after failures resets consecutiveFails to 0.
 *
 * LAST-SYNCED: 2026-05-27 with content/gmb/detail-fetcher.js
 *   (non-retryable branch ~line 360, post-loop count ~line 372,
 *    kill-switch trip ~line 374).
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
function checkEq(label, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

// ─── T1 STATIC: non-retryable branch must NOT double-count ────────────
console.log('\n━━━ T1 STATIC: detail-fetcher.js non-retryable branch ━━━');
const src = readFileSync(resolve(root, 'content/gmb/detail-fetcher.js'), 'utf8');

// Slice the non-retryable branch: from "// Non-retryable" up to the
// closing `break;` (inclusive) of that if-block.
const branch = src.match(/\/\/ Non-retryable[\s\S]*?break;\s*\n\s*\}/);
checkTrue('non-retryable branch extracted', !!branch);
if (branch) {
    const sec = branch[0];
    checkTrue('non-retryable branch does NOT contain consecutiveFails++',
        !/consecutiveFails\+\+/.test(sec),
        'CT-1: double-increment regression — the post-loop already counts');
    checkTrue('non-retryable branch does NOT contain stats.failed++',
        !/stats\.failed\+\+/.test(sec),
        'CT-1: double-count regression — the post-loop already counts');
}

// ─── PURE LOGIC: replicate fetchPlaceDetail counting semantics ────────
// We deliberately do NOT import detail-fetcher.js (window/DOM-bound IIFE).
// We replicate the while-loop counting structure exactly.

function makeFetcher() {
    const CONFIG = { maxRetries: 2, killSwitchAfterFails: 3, backoffBaseMs: 0 };
    const stats = { failed: 0, succeeded: 0, retried: 0, rateLimited: 0 };
    let killSwitchTripped = false;
    let consecutiveFails = 0;

    async function fetchPlaceDetail(simulatedResults) {
        if (killSwitchTripped) return { ok: false, error: 'kill_switch_tripped' };

        let attempt = 0;
        let lastResult = null;
        let i = 0;
        const nextResult = () => simulatedResults[Math.min(i++, simulatedResults.length - 1)];

        while (attempt <= CONFIG.maxRetries) {
            const result = nextResult();
            lastResult = result;
            if (result.ok) {
                consecutiveFails = 0;
                stats.succeeded++;
                return result;
            }
            // Non-retryable (POST-FIX: no counting here, fall through to post-loop)
            if (result.status === 400 && !result.rateLimited) {
                break;
            }
            if (result.rateLimited) stats.rateLimited++;
            attempt++;
            if (attempt > CONFIG.maxRetries) break;
            stats.retried++;
        }
        consecutiveFails++;
        stats.failed++;
        if (consecutiveFails >= CONFIG.killSwitchAfterFails) {
            killSwitchTripped = true;
        }
        return lastResult || { ok: false, error: 'unknown' };
    }

    return {
        fetchPlaceDetail,
        getState: () => ({ killSwitchTripped, consecutiveFails, stats: { ...stats } }),
    };
}

// ─── T2: 2 non-retryable failures → not yet tripped, count === 2 ───────
console.log('\n━━━ T2 PURE: 2× status-400 → consecutiveFails === 2 (NOT 4) ━━━');
{
    const f = makeFetcher();
    const fail400 = [{ ok: false, status: 400, rateLimited: false }];
    await f.fetchPlaceDetail(fail400);
    await f.fetchPlaceDetail(fail400);
    const s = f.getState();
    checkEq('consecutiveFails after 2 status-400', s.consecutiveFails, 2);
    checkEq('stats.failed after 2 status-400', s.stats.failed, 2);
    checkEq('killSwitchTripped after 2 failures', s.killSwitchTripped, false);
}

// ─── T3: 3 non-retryable failures → tripped, count === 3 ──────────────
console.log('\n━━━ T3 PURE: 3× status-400 → tripped (threshold met) ━━━');
{
    const f = makeFetcher();
    const fail400 = [{ ok: false, status: 400, rateLimited: false }];
    await f.fetchPlaceDetail(fail400);
    await f.fetchPlaceDetail(fail400);
    await f.fetchPlaceDetail(fail400);
    const s = f.getState();
    checkEq('consecutiveFails after 3 status-400', s.consecutiveFails, 3);
    checkEq('killSwitchTripped after 3 failures', s.killSwitchTripped, true);
}

// ─── T4: rate-limited path still counts once ──────────────────────────
console.log('\n━━━ T4 PURE: rate-limited (retry exhaustion) → +1 fail ━━━');
{
    const f = makeFetcher();
    // 3 attempts (maxRetries=2 → attempt counts 0,1,2 = 3 tries), all 429
    const fail429 = [{ ok: false, status: 429, rateLimited: true }];
    await f.fetchPlaceDetail(fail429);
    const s = f.getState();
    checkEq('consecutiveFails after one rate-limited exhaustion', s.consecutiveFails, 1);
    checkEq('stats.failed after rate-limited exhaustion', s.stats.failed, 1);
}

// ─── T5: success resets consecutiveFails ──────────────────────────────
console.log('\n━━━ T5 PURE: success after failures resets consecutiveFails ━━━');
{
    const f = makeFetcher();
    const fail400 = [{ ok: false, status: 400, rateLimited: false }];
    const ok = [{ ok: true, status: 200 }];
    await f.fetchPlaceDetail(fail400);
    await f.fetchPlaceDetail(fail400);
    await f.fetchPlaceDetail(ok);
    const s = f.getState();
    checkEq('consecutiveFails after success', s.consecutiveFails, 0);
    checkEq('killSwitchTripped after recovery', s.killSwitchTripped, false);
}

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

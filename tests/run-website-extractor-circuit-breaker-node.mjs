/**
 * background/website-extractor.js — worker-pool circuit breaker (B5-5 fix).
 *
 * Run: node tests/run-website-extractor-circuit-breaker-node.mjs
 *
 * Scope (B5-5 fix invariants):
 *   • consecutiveFailures counter is shared across workers (single-threaded JS)
 *   • Reset on success (transient errors don't accumulate)
 *   • Hit MAX_CONSECUTIVE_FAILURES (5) → abort batch
 *   • Abort writes shouldStop=true to chrome.storage.session (eviction-safe)
 *   • Abort broadcasts a clear progress message
 *   • Workers drain their loop after abort (don't process more)
 *
 * NOT in scope:
 *   • Importing background/website-extractor.js directly (chrome.* + DB deps).
 *
 * LAST-SYNCED: 2026-05-10 with background/website-extractor.js extractMissingWebsites
 *              after B5-5 fix.
 */

import { installMockChromeStorage, createSessionState } from '../lib/swState.js';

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

// Replicate the worker-pool with circuit breaker inline.
async function runExtraction(scenarios) {
    const stateAPI = createSessionState('website_extraction.state', {
        isRunning: true,
        isPaused: false,
        shouldStop: false
    });
    let stateCache = { isRunning: true, isPaused: false, shouldStop: false };
    const broadcasts = [];
    const stats = { processed: 0, found: 0, errors: 0 };

    const queue = [...scenarios];
    const total = scenarios.length;
    let completed = 0;
    const MAX_CONSECUTIVE_FAILURES = 5;
    let consecutiveFailures = 0;

    async function broadcast(msg) {
        broadcasts.push(msg);
    }

    const worker = async (workerId) => {
        while (queue.length > 0) {
            if (stateCache.shouldStop) break;
            const item = queue.shift();
            if (!item) break;
            try {
                completed++;
                if (item.outcome === 'website') {
                    stats.found++;
                    consecutiveFailures = 0;
                } else if (item.outcome === 'no-website') {
                    consecutiveFailures = 0;
                } else if (item.outcome === 'throw') {
                    throw new Error(item.error || 'simulated error');
                }
                stats.processed++;
            } catch (error) {
                stats.errors++;
                consecutiveFailures++;
                if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
                    await stateAPI.patch({ shouldStop: true });
                    stateCache.shouldStop = true;
                    await broadcast({
                        action: 'website_extraction_progress',
                        payload: {
                            current: completed,
                            total,
                            currentItem: `⚠️ Aborted: ${MAX_CONSECUTIVE_FAILURES} consecutive failures (Maps rate-limit / login / CAPTCHA)`
                        }
                    });
                    break;
                }
            }
        }
    };

    const workers = [worker(1), worker(2), worker(3)];
    await Promise.all(workers);

    return { stats, broadcasts, queueRemaining: queue.length, stateAPI };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 background/website-extractor.js — worker-pool circuit breaker (B5-5)\n');

console.log('Group 1: All success — no abort');
{
    installMockChromeStorage();
    const r = await runExtraction([
        { outcome: 'website' }, { outcome: 'website' }, { outcome: 'website' },
        { outcome: 'website' }, { outcome: 'website' }, { outcome: 'no-website' }
    ]);
    check('processed = 6', r.stats.processed, 6);
    check('found = 5', r.stats.found, 5);
    check('errors = 0', r.stats.errors, 0);
    check('queue drained', r.queueRemaining, 0);
    check('no abort broadcast', r.broadcasts.length, 0);
}

console.log('\nGroup 2: 5 consecutive failures → abort');
{
    installMockChromeStorage();
    const items = [
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'website' }, { outcome: 'website' }, { outcome: 'website' }
    ];
    const r = await runExtraction(items);
    checkTrue('errors >= 5', r.stats.errors >= 5);
    checkTrue('abort broadcast emitted', r.broadcasts.length >= 1);
    check('abort broadcast action',
        r.broadcasts[0]?.action, 'website_extraction_progress');
    checkTrue('abort broadcast carries currentItem with abort message',
        r.broadcasts[0]?.payload?.currentItem?.includes('Aborted'));
    const persisted = await r.stateAPI.get();
    check('shouldStop persisted to storage', persisted.shouldStop, true);
}

console.log('\nGroup 3: Transient failures interspersed with success do NOT abort');
{
    installMockChromeStorage();
    const items = [];
    // Pattern: 4 fails, 1 success, 4 fails, 1 success, 4 fails, 1 success
    // Streak never reaches 5 because success resets.
    for (let cycle = 0; cycle < 3; cycle++) {
        for (let i = 0; i < 4; i++) items.push({ outcome: 'throw' });
        items.push({ outcome: 'website' });
    }
    const r = await runExtraction(items);
    check('all 15 items processed (no abort)', r.stats.processed + r.stats.errors, 15);
    check('no abort broadcast', r.broadcasts.length, 0);
    const persisted = await r.stateAPI.get();
    check('shouldStop NOT persisted', persisted.shouldStop, false);
}

console.log('\nGroup 4: Worker pool concurrency — abort drains all workers');
{
    installMockChromeStorage();
    // 100 items, all failing. Expect the abort to fire after ~5 errors,
    // then all workers drain. Some items may be partially processed because
    // 3 workers may all be in-flight when the 5th failure lands.
    const items = Array.from({ length: 100 }, () => ({ outcome: 'throw' }));
    const r = await runExtraction(items);
    checkTrue('abort fired (errors >= 5)', r.stats.errors >= 5);
    checkTrue('did NOT process all 100 items (queue retained)',
        r.queueRemaining > 0);
    checkTrue('abort processed << 100', r.stats.errors < 50);
}

// ─── REPORT ──────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed · ${failed} failed`);
if (failed > 0) process.exit(1);

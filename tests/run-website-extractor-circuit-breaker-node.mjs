/**
 * background/website-extractor.js — worker-pool circuit breaker (B5-5 fix).
 *
 * Run: node tests/run-website-extractor-circuit-breaker-node.mjs
 *
 * Scope (B5-5 + BUG-5 invariants):
 *   • Each worker has its own consecutive-failure counter
 *   • A successful website/no-website outcome resets only that worker
 *   • A dedicated Google-block error increments stats.blocked, not errors
 *   • Five consecutive blocked/error outcomes on one worker abort the batch
 *   • Abort writes shouldStop=true to chrome.storage.session (eviction-safe)
 *   • Abort broadcasts a clear progress message
 *   • Workers drain their loop after abort (don't process more)
 *
 * NOT in scope:
 *   • Importing background/website-extractor.js directly (chrome.* + DB deps).
 *
 * LAST-SYNCED: 2026-08-28 with background/website-extractor.js extractMissingWebsites
 *              after BUG-5 final-URL/block-stats fix.
 */

import { installMockChromeStorage, createSessionState } from '../lib/swState.js';
import { GOOGLE_BLOCKED_ERROR_CODE } from '../background/websiteExtractionDecision.js';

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

// Replicate the worker-pool outcome accounting inline. The production module
// cannot be imported here because its Chrome and IndexedDB dependencies need
// a browser, so this test keeps the same observable contract and error code.
async function runExtraction(scenarios) {
    const stateAPI = createSessionState('website_extraction.state', {
        isRunning: true,
        isPaused: false,
        shouldStop: false
    });
    let stateCache = { isRunning: true, isPaused: false, shouldStop: false };
    const broadcasts = [];
    const stats = { processed: 0, found: 0, errors: 0, blocked: 0 };

    const queue = [...scenarios];
    const total = scenarios.length;
    let completed = 0;
    const MAX_CONSECUTIVE_FAILURES = 5;
    const workerFailures = new Map();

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
                    workerFailures.set(workerId, 0);
                } else if (item.outcome === 'no-website') {
                    workerFailures.set(workerId, 0);
                } else if (item.outcome === 'blocked') {
                    const error = new Error('Google blocked website extraction');
                    error.code = GOOGLE_BLOCKED_ERROR_CODE;
                    throw error;
                } else if (item.outcome === 'throw') {
                    throw new Error(item.error || 'simulated error');
                }
                stats.processed++;
            } catch (error) {
                if (error?.code === GOOGLE_BLOCKED_ERROR_CODE) stats.blocked++;
                else stats.errors++;
                const count = (workerFailures.get(workerId) || 0) + 1;
                workerFailures.set(workerId, count);
                if (count >= MAX_CONSECUTIVE_FAILURES) {
                    await stateAPI.patch({ shouldStop: true });
                    stateCache.shouldStop = true;
                    await broadcast({
                        action: 'website_extraction_progress',
                        payload: {
                            current: completed,
                            total,
                            currentItem: `⚠️ Aborted: ${MAX_CONSECUTIVE_FAILURES} consecutive failures on Worker ${workerId} (Maps rate-limit / login / CAPTCHA)`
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
    check('blocked = 0', r.stats.blocked, 0);
    check('queue drained', r.queueRemaining, 0);
    check('no abort broadcast', r.broadcasts.length, 0);
}

console.log('\nGroup 2: 5 consecutive Google blocks → abort with distinct stats');
{
    installMockChromeStorage();
    const items = [
        { outcome: 'blocked' },
        { outcome: 'blocked' },
        { outcome: 'blocked' },
        { outcome: 'blocked' },
        { outcome: 'blocked' },
        { outcome: 'website' }, { outcome: 'website' }, { outcome: 'website' }
    ];
    const r = await runExtraction(items);
    checkTrue('blocked >= 5', r.stats.blocked >= 5);
    check('blocked is not counted as errors', r.stats.errors, 0);
    checkTrue('abort broadcast emitted', r.broadcasts.length >= 1);
    check('abort broadcast action',
        r.broadcasts[0]?.action, 'website_extraction_progress');
    checkTrue('abort broadcast carries worker abort message',
        r.broadcasts[0]?.payload?.currentItem?.includes('Aborted')
        && r.broadcasts[0]?.payload?.currentItem?.includes('Worker'));
    const persisted = await r.stateAPI.get();
    check('shouldStop persisted to storage', persisted.shouldStop, true);
}

console.log('\nGroup 3: A same-worker success resets blocked streak');
{
    installMockChromeStorage();
    const items = [];
    // Pattern: four blocks, one success, repeated three times. The streak
    // must reset on that worker; otherwise the fourth block in cycle two
    // would trip the five-failure breaker.
    for (let cycle = 0; cycle < 3; cycle++) {
        for (let i = 0; i < 4; i++) items.push({ outcome: 'blocked' });
        items.push({ outcome: 'website' });
    }
    const r = await runExtraction(items);
    check('all 15 outcomes accounted for',
        r.stats.processed + r.stats.errors + r.stats.blocked, 15);
    check('blocked = 12', r.stats.blocked, 12);
    check('found = 3', r.stats.found, 3);
    check('errors = 0', r.stats.errors, 0);
    check('no abort broadcast', r.broadcasts.length, 0);
    const persisted = await r.stateAPI.get();
    check('shouldStop NOT persisted', persisted.shouldStop, false);
}

console.log('\nGroup 4: Generic failures remain errors');
{
    installMockChromeStorage();
    const r = await runExtraction([
        { outcome: 'throw', error: 'rate-limit' },
        { outcome: 'website' },
    ]);
    check('generic errors = 1', r.stats.errors, 1);
    check('generic blocked = 0', r.stats.blocked, 0);
    check('success still found = 1', r.stats.found, 1);
}

console.log('\nGroup 5: Worker pool concurrency — abort drains all workers');
{
    installMockChromeStorage();
    // 100 blocked outcomes. Expect the abort to fire after ~5 failures on
    // one worker, then all workers drain. Some items may be partially
    // processed because 3 workers may be in flight when the 5th lands.
    const items = Array.from({ length: 100 }, () => ({ outcome: 'blocked' }));
    const r = await runExtraction(items);
    checkTrue('abort fired (blocked >= 5)', r.stats.blocked >= 5);
    check('blocked errors remain separate', r.stats.errors, 0);
    checkTrue('did NOT process all 100 items (queue retained)',
        r.queueRemaining > 0);
    checkTrue('abort processed << 100', r.stats.blocked < 50);
}


// ─── REPORT ──────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed · ${failed} failed`);
if (failed > 0) process.exit(1);

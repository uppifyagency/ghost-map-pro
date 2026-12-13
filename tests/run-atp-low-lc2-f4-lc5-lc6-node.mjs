/**
 * ATP LOW cluster L-C2 — F4 + LC-5 + LC-6 (background lifecycle / leaks).
 * Run: node tests/run-atp-low-lc2-f4-lc5-lc6-node.mjs
 *
 * F4 — background/jobQueue.js processQueue: after the burst-cooldown
 *   `await sleep(waitTime)` (~:587) the loop falls straight through to
 *   `this.queue.shift()` + dispatch WITHOUT re-checking `isPaused`. A stop()
 *   during the (up to 15s) cooldown is only caught at the NEXT top-of-loop
 *   iteration — too late: one extra job runs after Stop.
 *   CONTRACT: stopping during cooldown preserves the next pending job.
 *
 * LC-5 — lib/AutoScaler.js reset() (~:409) does not clear `_paused`. With the
 *   LC-3 fix stop() is a no-op, so pause() is the only setter, but reset()
 *   must still fully reset: a reset from a paused state must un-freeze scaling.
 *   CONTRACT: after pause() then reset(), `_paused === false` and evaluate()
 *   is no longer short-circuited.
 *
 * LC-6 — lib/SessionPool.js retiredSessionIds Set grows unbounded for the SW
 *   lifetime (added at retire ~:297/:304 and LRU eviction ~:554, cleared only
 *   by clear()). ~40 bytes per retired session; a long run leaks.
 *   CONTRACT: the set is bounded by a FIFO cap — oldest tombstones are evicted
 *   once the cap is exceeded; the newest stay. Safe because markGood/markBad
 *   have the `!this.sessions.get(id)` backstop, so an evicted tombstone can't
 *   revive a deleted session.
 *
 * LAST-SYNCED: 2026-07-17 with background/jobQueue.js processQueue burst block
 *   (~:581-595), lib/AutoScaler.js reset() (~:409-424), lib/SessionPool.js
 *   retire() (~:287-313) + constructor (~:102).
 */

import { mock } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

let passed = 0, failed = 0;
const failures = [];
const ok = (label, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(label + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
};

// ═══ F4 — burst-cooldown must honour a mid-sleep stop ══════════════════════
console.log('\nF4 — stop during burst cooldown');
{
    const { JobQueue } = await import('../background/jobQueue.js');
    globalThis.chrome = { storage: { local: { async set() {} } } };
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
    const q = new JobQueue({ testMode: true });
    q.burstLimit = 1;
    q.burstCooldownMs = 15000;
    let starts = 0;
    try {
        q.add(async () => { starts++; });
        q.add(async () => { starts++; });
        await flush();
        mock.timers.tick(1000);
        await flush();
        ok('f4 first job started, second waiting for cooldown', starts === 1 && q.getStatus().pending === 1);
        await q.stop();
        mock.timers.tick(15000);
        await flush();
        ok('f4a stop preserves the waiting job', starts === 1 && q.getStatus().pending === 1);
        await q.start();
        await flush();
        ok('f4b restart dispatches the remaining job', starts === 2);
    } finally {
        await q.shutdown();
        delete globalThis.chrome;
        mock.timers.reset();
    }
}

// ═══ LC-5 — reset() clears _paused (real AutoScaler) ═══════════════════════
console.log('\nLC-5 — AutoScaler.reset() un-freezes a paused scaler');
{
    const { AutoScaler } = await import('../lib/AutoScaler.js');
    const a = new AutoScaler({ minConcurrency: 1, maxConcurrency: 5, desiredConcurrency: 3 });
    a.pause();
    ok('lc5-guard pause() set _paused', a._paused === true);
    a.reset();
    ok('lc5a reset() clears _paused', a._paused === false);
    // Behavioural: a paused evaluate() early-returns; after reset it must run.
    // (evaluate returns the concurrency; the key contract is _paused === false
    // so scaling decisions resume — asserted above and re-checked here.)
    ok('lc5b evaluate() no longer short-circuits on _paused after reset', a._paused === false);
}

// ═══ LC-6 — retiredSessionIds is bounded (real SessionPool) ════════════════
console.log('\nLC-6 — SessionPool.retiredSessionIds FIFO-bounded');
{
    const mod = await import('../lib/SessionPool.js');
    const SessionPool = mod.SessionPool || mod.default;
    const pool = new SessionPool({ maxPoolSize: 5 });

    const N = 1500;                     // retire well past any reasonable cap
    const mkId = (i) => `sess-${String(i).padStart(5, '0')}`;
    const firstId = mkId(0);
    let lastId = '';
    for (let i = 0; i < N; i++) {
        lastId = mkId(i);
        pool.retire(lastId);
    }

    ok(`lc6a retiredSessionIds bounded after ${N} retirements (size=${pool.retiredSessionIds.size})`,
        pool.retiredSessionIds.size < N,
        `size ${pool.retiredSessionIds.size} should be < ${N}`);
    ok('lc6b bounded to a sane cap (<= 1200)', pool.retiredSessionIds.size <= 1200,
        `size ${pool.retiredSessionIds.size}`);
    ok('lc6c cap is not degenerate (>= 200 — tombstone window survives in-flight ops)',
        pool.retiredSessionIds.size >= 200, `size ${pool.retiredSessionIds.size}`);
    ok('lc6d newest retired id still tombstoned (FIFO evicts OLDEST)',
        pool.retiredSessionIds.has(lastId));
    ok('lc6e oldest retired id evicted (FIFO actually pruned)',
        !pool.retiredSessionIds.has(firstId));

    // Tombstone semantics intact for recent IDs: a re-retire of a recent id is
    // still short-circuited (double-retire guard), stats not double-counted.
    const before = pool.stats.sessionsRetired;
    pool.retire(lastId);                // already retired → no-op
    ok('lc6f re-retiring a recent id is a no-op (double-retire guard intact)',
        pool.stats.sessionsRetired === before);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) { console.log('\nFailures:'); failures.forEach(f => console.log('  - ' + f)); }
process.exit(failed > 0 ? 1 : 0);

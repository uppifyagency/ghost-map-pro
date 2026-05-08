/**
 * F-03 (2026-05-08) — node smoke runner for stopTurbo / runTurboV3 race.
 * Run: node tests/run-f03-stop-race-node.mjs
 *
 * Tests the F-03 fix coordinating stopTurbo with runTurboV3's batch finally:
 *   - _makeRunLoopSentinel: primitive correctness
 *   - sentinel-driven serialization: stopTurbo awaits run loop exit BEFORE
 *     resetTurboState (no sleep — completion-driven)
 *   - tabCleanupMutex defense-in-depth: even with the sentinel, mutex
 *     serializes the final cleanup so concurrent cleanup paths don't
 *     double-close tab IDs
 *   - isRunning guard: stat writes from a batch that races stop are
 *     skipped, not corrupted
 *   - sentinel null: stopTurbo with no run in flight does NOT hang
 *
 * BUG FIXED: pre-F-03, runTurboV3's batch finally and stopTurbo ran
 * interleaved. Symptoms: "Failed to close tab N: No tab with id" warnings
 * in console; corrupted final stats; sometimes UI showed "Stopped" but
 * stats counters kept ticking up briefly (per
 * docs/area-search-deep-dive.html §F-03).
 *
 * APPROACH: explicit Promise<void> sentinel, NOT await sleep(100). The
 * handoff offered both; the senior-voice review picked sentinel because
 * sleep masks races with timing magic and ships a permanent latency tax.
 *
 * NOTE on TDD: the sentinel helper IS imported from
 * background/area-search.js? — NO, same duplicate-helper pattern as the
 * other F/H tests. area-search.js has SW side effects that crash node
 * import. Helper duplicated below with LAST-SYNCED marker.
 *
 * The Mutex is imported from lib/mutex.js (pure ESM, zero side effects).
 *
 * LAST-SYNCED: 2026-05-08 with background/area-search.js _makeRunLoopSentinel
 */

import { Mutex } from '../lib/mutex.js';

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(actual)}`); }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// LAST-SYNCED: 2026-05-08 with background/area-search.js _makeRunLoopSentinel
function _makeRunLoopSentinel() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, signal: () => resolve() };
}

console.log('\n🧪 F-03: stop-race coordination\n');

// ─────────────────────────────────────────────────────────────────────────────
// Test 1: sentinel primitive
{
    const s = _makeRunLoopSentinel();
    checkTruthy('sentinel has promise', s.promise && typeof s.promise.then === 'function');
    checkTruthy('sentinel has signal()', typeof s.signal === 'function');

    let resolved = false;
    s.promise.then(() => { resolved = true; });
    await sleep(0);
    check('promise initially pending', resolved, false);

    s.signal();
    await sleep(0);
    check('signal() resolves promise', resolved, true);
}

// Test 2: signal() called twice does not throw (idempotent)
{
    const s = _makeRunLoopSentinel();
    s.signal();
    let threw = false;
    try { s.signal(); } catch (e) { threw = true; }
    check('signal() idempotent', threw, false);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 3: stopTurbo waits for run loop's signal BEFORE reset (the core race)
{
    let _runLoopSentinel = null;
    const order = [];

    async function fakeRunLoop() {
        _runLoopSentinel = _makeRunLoopSentinel();
        try {
            order.push('runLoop:start');
            await sleep(20);
            order.push('runLoop:finally:write-stats');
            order.push('runLoop:finally:cleanup');
        } finally {
            order.push('runLoop:signal');
            _runLoopSentinel?.signal();
            _runLoopSentinel = null;
        }
    }

    async function fakeStopTurbo() {
        order.push('stop:isRunning=false');
        const sentinel = _runLoopSentinel;
        if (sentinel) {
            order.push('stop:await-sentinel');
            await sentinel.promise;
            order.push('stop:sentinel-resolved');
        }
        order.push('stop:resetState');
    }

    const runP = fakeRunLoop();
    await sleep(5);  // let runLoop start
    const stopP = fakeStopTurbo();
    await Promise.all([runP, stopP]);

    // The critical assertion: stop:resetState must come AFTER runLoop:signal.
    const idxResetState = order.indexOf('stop:resetState');
    const idxSignal = order.indexOf('runLoop:signal');
    checkTruthy('stop:resetState happens AFTER runLoop:signal', idxResetState > idxSignal);
    checkTruthy('stop:await-sentinel happened', order.includes('stop:await-sentinel'));
    checkTruthy('runLoop wrote stats before signal', order.indexOf('runLoop:finally:write-stats') < idxSignal);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 4: sentinel null handling — stopTurbo with no run in flight does NOT hang
{
    let _runLoopSentinel = null;  // never set, no run in flight
    let stopCompleted = false;

    async function fakeStopTurbo() {
        const sentinel = _runLoopSentinel;
        if (sentinel) {
            await sentinel.promise;
        }
        stopCompleted = true;
    }

    await Promise.race([
        fakeStopTurbo(),
        sleep(100).then(() => { throw new Error('timeout: stopTurbo hung'); })
    ]);
    check('stopTurbo with null sentinel completes', stopCompleted, true);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 5: isRunning guard — stat writes skipped when isRunning=false
{
    function applyStatsIfRunning(state, batchIncrements, isStillRunning) {
        if (isStillRunning) {
            state.completedSearches += batchIncrements.completed;
            state.detailFetch.requested += batchIncrements.requested;
        }
    }

    {
        const state = { completedSearches: 0, detailFetch: { requested: 0 } };
        applyStatsIfRunning(state, { completed: 5, requested: 30 }, true);
        check('guard true: writes applied (completedSearches)', state.completedSearches, 5);
        check('guard true: writes applied (requested)', state.detailFetch.requested, 30);
    }
    {
        const state = { completedSearches: 0, detailFetch: { requested: 0 } };
        applyStatsIfRunning(state, { completed: 5, requested: 30 }, false);
        check('guard false: writes SKIPPED (completedSearches)', state.completedSearches, 0);
        check('guard false: writes SKIPPED (requested)', state.detailFetch.requested, 0);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 6: tabCleanupMutex defense-in-depth — concurrent cleanups serialize
{
    const mutex = new Mutex();
    const order = [];

    async function cleanupA() {
        const release = await mutex.acquire();
        try {
            order.push('A:enter');
            await sleep(20);
            order.push('A:exit');
        } finally {
            release();
        }
    }

    async function cleanupB() {
        const release = await mutex.acquire();
        try {
            order.push('B:enter');
            await sleep(10);
            order.push('B:exit');
        } finally {
            release();
        }
    }

    // fire both concurrently
    await Promise.all([cleanupA(), cleanupB()]);

    // The sequence must be either A-then-B or B-then-A — never interleaved
    const interleaved = order.indexOf('A:enter') < order.indexOf('B:enter')
        ? order.indexOf('B:enter') < order.indexOf('A:exit')
        : order.indexOf('A:enter') < order.indexOf('B:exit');
    check('mutex prevents interleaving', interleaved, false);
}

// ─────────────────────────────────────────────────────────────────────────────
// Test 7: full integration — sentinel + mutex + isRunning guard
//   Simulates: runLoop running batch finally; stopTurbo arrives mid-finally;
//   batch finally finishes (with isRunning guard skipping stat writes);
//   sentinel signals; stopTurbo's mutex cleanup runs after.
{
    let _runLoopSentinel = null;
    let isRunning = true;
    const mutex = new Mutex();
    const stats = { completed: 0, mutexEntries: [] };

    async function batchFinally() {
        // F-03: snapshot isRunning at entry
        const isStillRunning = isRunning;
        // drain (always — data preservation)
        await sleep(15);
        // stat writes (guarded)
        if (isStillRunning) {
            stats.completed++;
        }
        // cleanup under mutex
        await mutex.runExclusive(async () => {
            stats.mutexEntries.push('finally');
            await sleep(5);
        });
    }

    async function fakeRunLoop() {
        _runLoopSentinel = _makeRunLoopSentinel();
        try {
            await batchFinally();
        } finally {
            _runLoopSentinel?.signal();
            _runLoopSentinel = null;
        }
    }

    async function fakeStopTurbo() {
        isRunning = false;
        const sentinel = _runLoopSentinel;
        if (sentinel) await sentinel.promise;
        await mutex.runExclusive(async () => {
            stats.mutexEntries.push('stop');
            await sleep(5);
        });
        // resetState would go here
    }

    const runP = fakeRunLoop();
    await sleep(5);  // stop arrives mid-finally
    const stopP = fakeStopTurbo();
    await Promise.all([runP, stopP]);

    // batch finally got isRunning=true at entry (snapshot) BEFORE stop set it false?
    // Actually no — stop arrives at t=5, batch finally entered at t=0 with isRunning=true.
    // BUT in our simulation, stop sets isRunning=false WHILE batchFinally is in sleep(15).
    // The snapshot was taken at t=0 (entry). So isStillRunning=true.
    // Expected: stats.completed=1.
    check('integration: stats.completed=1 (snapshot taken at entry, isRunning was true then)', stats.completed, 1);
    check('integration: mutex serialised entries (length 2)', stats.mutexEntries.length, 2);
    // Order: finally first (started before stop), stop second (waited for sentinel)
    check('integration: finally entered mutex before stop', stats.mutexEntries[0], 'finally');
    check('integration: stop entered mutex after', stats.mutexEntries[1], 'stop');
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);

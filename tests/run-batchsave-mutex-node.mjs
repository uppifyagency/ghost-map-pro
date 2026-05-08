/**
 * B.2 audit — node smoke runner for BatchSaveMutex (lib/db.js:65-147).
 *
 * Run: node tests/run-batchsave-mutex-node.mjs
 *
 * Scope: pure mutex logic (no IndexedDB, no DOM). Verifies the SAFETY
 * property (at most one holder at a time) and documents the FAIRNESS
 * characteristics observed.
 *
 * Race-class hypothesis (from handoff §3 Archetype 6 Mutex Starvation):
 *   • The mutex protects batchSave-vs-batchSave concurrent calls
 *   • saveBusiness has NO mutex — saveBusiness-vs-batchSave races possible
 *   • IndexedDB transaction-level atomicity protects against actual data
 *     corruption (single put() is atomic; transaction commits all-or-nothing)
 *   • But check-then-write races (e.g. handleBusinessFound's
 *     getBusiness→saveBusiness pattern) can produce stale-read counts
 *     in result.duplicates without affecting DB state
 *
 * What this runner tests:
 *   1. Single acquire/release (sanity)
 *   2. Sequential acquire/release (sanity, no overlap)
 *   3. 50-way concurrent acquire/release (safety: no overlap)
 *   4. Mutex timeout fires when held longer than timeout
 *   5. Release-without-acquire is safe (no-op)
 *   6. FIFO fairness (waiters wake in order)
 *
 * NOT in scope:
 *   • IndexedDB transaction interleaving (requires fake-indexeddb mock)
 *   • saveBusiness-vs-batchSave cross-method race (same)
 *   • check-then-write atomicity for handleBusinessFound (requires
 *     full SW + DB context)
 *
 * LAST-SYNCED: 2026-05-09 with lib/db.js:65-147 (BatchSaveMutex class).
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got falsy`); }
}

// ─── INLINED COPY of BatchSaveMutex (lib/db.js:65-147) ─────────────────────
// LAST-SYNCED 2026-05-09. Logger replaced with no-op for node-test isolation.
const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

class BatchSaveMutex {
    constructor() {
        this.locked = false;
        this.queue = [];
    }
    async acquire(timeoutMs = 30000) {
        const startTime = Date.now();
        while (this.locked) {
            const elapsed = Date.now() - startTime;
            if (elapsed >= timeoutMs) {
                throw new Error(`MUTEX_TIMEOUT: Lock not acquired within ${timeoutMs}ms (waited ${elapsed}ms)`);
            }
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    const idx = this.queue.indexOf(resolve);
                    if (idx > -1) this.queue.splice(idx, 1);
                    reject(new Error(`MUTEX_TIMEOUT: Lock not acquired within ${timeoutMs}ms`));
                }, timeoutMs - elapsed);
                const wrappedResolve = () => { clearTimeout(timeoutId); resolve(); };
                this.queue.push(wrappedResolve);
            });
        }
        this.locked = true;
        return () => this.release();
    }
    release() {
        this.locked = false;
        const nextWaiter = this.queue.shift();
        if (nextWaiter) nextWaiter();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — Single acquire/release (sanity)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: single acquire/release ===\n');
{
    const m = new BatchSaveMutex();
    const release = await m.acquire();
    check('acquired → locked === true', m.locked, true);
    release();
    check('released → locked === false', m.locked, false);
    check('queue empty after release', m.queue.length, 0);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — Sequential acquire/release with critical section
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: sequential critical sections ===\n');
{
    const m = new BatchSaveMutex();
    const log = [];
    for (let i = 0; i < 5; i++) {
        const release = await m.acquire();
        log.push(`acquire-${i}`);
        await new Promise(r => setTimeout(r, 1));
        log.push(`release-${i}`);
        release();
    }
    check('sequential log alternates acquire/release in order', log, [
        'acquire-0','release-0','acquire-1','release-1','acquire-2','release-2','acquire-3','release-3','acquire-4','release-4'
    ]);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Concurrent: 50-way acquire/release. Safety property: no overlap
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: 50-way concurrent (safety: no overlap) ===\n');
{
    const m = new BatchSaveMutex();
    let holdersAtAnyMoment = 0;
    let maxHolders = 0;
    let safetyViolations = 0;
    const completionOrder = [];

    async function critical(id) {
        const release = await m.acquire();
        holdersAtAnyMoment++;
        if (holdersAtAnyMoment > 1) safetyViolations++;
        if (holdersAtAnyMoment > maxHolders) maxHolders = holdersAtAnyMoment;
        // Hold the lock for 2ms
        await new Promise(r => setTimeout(r, 2));
        completionOrder.push(id);
        holdersAtAnyMoment--;
        release();
    }

    const tasks = [];
    for (let i = 0; i < 50; i++) tasks.push(critical(i));
    await Promise.all(tasks);

    check('SAFETY: maxHolders === 1', maxHolders, 1);
    check('SAFETY: zero safety violations', safetyViolations, 0);
    check('all 50 tasks completed', completionOrder.length, 50);
    check('completionOrder contains 0..49 exactly once', [...completionOrder].sort((a,b)=>a-b), Array.from({length:50},(_,i)=>i));
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — Timeout fires when lock held longer than timeout
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: timeout enforcement ===\n');
{
    const m = new BatchSaveMutex();
    const releaseHolder = await m.acquire(); // hold

    // Try to acquire with very short timeout — must reject
    const start = Date.now();
    let caught = null;
    try {
        await m.acquire(50);
    } catch (e) {
        caught = e.message;
    }
    const elapsed = Date.now() - start;

    checkTrue('acquire with short timeout rejects', caught !== null);
    checkTrue('rejection message contains MUTEX_TIMEOUT', /MUTEX_TIMEOUT/.test(caught || ''));
    checkTrue('rejection happens at ~50ms (40-200ms tolerance)', elapsed >= 40 && elapsed <= 200);
    releaseHolder(); // cleanup
    // After release, acquiring should immediately succeed
    const release2 = await m.acquire(100);
    check('after release, fresh acquire succeeds', m.locked, true);
    release2();
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — Release without acquire (idempotent safe call)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: release without prior acquire ===\n');
{
    const m = new BatchSaveMutex();
    let threw = false;
    try {
        m.release();
    } catch (e) { threw = true; }
    check('release() on un-acquired mutex does NOT throw', threw, false);
    check('locked stays false', m.locked, false);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 6 — Fairness observation: queued waiters generally wake in FIFO order
// (Note: not strictly FIFO under all interleavings — see B.2 audit notes
// about "synchronous-acquirer queue-jump" between release and waiter resume.)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 6: FIFO fairness under sequential queueing ===\n');
{
    const m = new BatchSaveMutex();
    const order = [];
    const releaseFirst = await m.acquire();
    // Queue 3 waiters one after another
    const w1 = (async () => { const r = await m.acquire(); order.push(1); r(); })();
    await new Promise(r => setTimeout(r, 5));
    const w2 = (async () => { const r = await m.acquire(); order.push(2); r(); })();
    await new Promise(r => setTimeout(r, 5));
    const w3 = (async () => { const r = await m.acquire(); order.push(3); r(); })();
    await new Promise(r => setTimeout(r, 5));
    releaseFirst();
    await Promise.all([w1, w2, w3]);
    // Under sequential queueing (one waiter joins, then microtask drains
    // before the next joins), the queue is strict FIFO.
    check('queued waiters wake in FIFO order [1,2,3]', order, [1, 2, 3]);
}

// ─── Coverage summary ────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

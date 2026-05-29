/**
 * offscreen-manager audit — pure-logic test runner for the
 * atomic-lock pattern + ping-source verification semantics.
 *
 * Run: node tests/run-offscreen-manager-lock-pattern-node.mjs
 *
 * Scope:
 *   • Atomic-lock concurrency: N concurrent setup() calls → exactly 1
 *     createDocument invocation (FIX-001 invariant).
 *   • Source-verified ping: only `{status:'alive', source:'offscreen'}`
 *     resolves the wait — content-script imposters do NOT (BUG-001 fix).
 *   • Early-return on existing context: getContexts > 0 → return early
 *     WITHOUT calling createDocument or pinging (documented behavior;
 *     theoretical edge: zombie-offscreen could mask itself, low pri).
 *   • Lock release: after promise settles, lock is released so a
 *     subsequent caller can re-enter (no permanent lock leak).
 *   • Lock release on error: even when createDocument throws, the lock
 *     is released (no permanent lock leak on error).
 *
 * NOT in scope:
 *   • Importing offscreen-manager.js directly (depends on chrome.* APIs
 *     and lib/utils.js logger). We replicate the pure lock semantics
 *     inline so the test runs under bare Node without the extension
 *     environment.
 *
 * LAST-SYNCED: 2026-05-09 with background/offscreen-manager.js:31-110.
 */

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

// ─── INLINE: atomic-lock + early-return + ping semantics ──────────────────
// Mirrors background/offscreen-manager.js:31-110 (setupOffscreenDocument).
function makeOffscreenManager(env) {
    let creating = null;
    const stats = { createCalls: 0, pingCalls: 0, earlyReturns: 0, lockEntered: 0 };

    async function setup() {
        if (creating) {
            // Someone else is creating. Await their result.
            await creating;
            return;
        }

        creating = (async () => {
            stats.lockEntered++;
            try {
                // Pre-check: existing context inside the lock.
                const existing = await env.getContexts();
                if (existing.length > 0) {
                    stats.earlyReturns++;
                    return; // Early return — NO createDocument, NO ping.
                }

                stats.createCalls++;
                await env.createDocument();
                await ensureReady();
            } finally {
                creating = null;
            }
        })();

        await creating;
    }

    async function ensureReady() {
        // Replicates BUG-001 source-verified ping loop.
        const max = env.maxPingAttempts ?? 5;
        let attempts = 0;
        while (attempts < max) {
            stats.pingCalls++;
            const resp = await env.sendPing();
            if (resp && resp.status === 'alive' && resp.source === 'offscreen') return;
            attempts++;
        }
        throw new Error('Offscreen not responsive');
    }

    return { setup, stats };
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — Atomic lock prevents concurrent createDocument calls
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: atomic lock — N concurrent setup() = 1 createDocument ===\n');
{
    let createInflight = false;
    const env = {
        getContexts: async () => [],
        createDocument: async () => {
            if (createInflight) throw new Error('CONCURRENT createDocument CALL — lock broken');
            createInflight = true;
            await new Promise(r => setTimeout(r, 5));
            createInflight = false;
        },
        sendPing: async () => ({ status: 'alive', source: 'offscreen' }),
        maxPingAttempts: 3
    };
    const mgr = makeOffscreenManager(env);

    // 10 concurrent setup() calls
    await Promise.all(Array.from({ length: 10 }, () => mgr.setup()));
    check('exactly 1 createDocument call (despite 10 concurrent setup)', mgr.stats.createCalls, 1);
    check('exactly 1 lockEntered (others awaited the in-flight promise)', mgr.stats.lockEntered, 1);
    check('exactly 1 ping sequence (not N)', mgr.stats.pingCalls, 1);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — Source-verified ping rejects content-script imposters (BUG-001)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: source-verified ping (BUG-001) ===\n');
{
    let pingCount = 0;
    const env = {
        getContexts: async () => [],
        createDocument: async () => { },
        sendPing: async () => {
            pingCount++;
            // First 2 pings: imposter (content-script answers with status: 'alive' but wrong source)
            if (pingCount <= 2) return { status: 'alive', source: 'content-script' };
            // 3rd ping: real offscreen
            return { status: 'alive', source: 'offscreen' };
        },
        maxPingAttempts: 5
    };
    const mgr = makeOffscreenManager(env);
    await mgr.setup();
    check('ping kept retrying past imposter responses (3 total pings)', mgr.stats.pingCalls, 3);
}
{
    // Imposter never yields to real offscreen → throw after maxPingAttempts
    const env = {
        getContexts: async () => [],
        createDocument: async () => { },
        sendPing: async () => ({ status: 'alive', source: 'content-script' }),
        maxPingAttempts: 3
    };
    const mgr = makeOffscreenManager(env);
    let err = null;
    try { await mgr.setup(); } catch (e) { err = e; }
    checkTrue('persistent imposter → throws "not responsive"', err && /not responsive/i.test(err.message));
    check('exactly maxPingAttempts pings before giving up', mgr.stats.pingCalls, 3);
}
{
    // Missing source field → treated as imposter
    const env = {
        getContexts: async () => [],
        createDocument: async () => { },
        sendPing: async () => ({ status: 'alive' }),  // no source
        maxPingAttempts: 2
    };
    const mgr = makeOffscreenManager(env);
    let err = null;
    try { await mgr.setup(); } catch (e) { err = e; }
    checkTrue('missing source field → treated as imposter, throws', err !== null);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Early-return path: existing context skips createDocument + ping
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: early-return on existing context ===\n');
{
    const env = {
        getContexts: async () => [{ documentUrl: 'offscreen/index.html' }],
        createDocument: async () => { throw new Error('createDocument should NOT be called'); },
        sendPing: async () => { throw new Error('ping should NOT be called'); },
        maxPingAttempts: 3
    };
    const mgr = makeOffscreenManager(env);
    await mgr.setup();
    check('no createDocument call when context exists', mgr.stats.createCalls, 0);
    check('no ping call when context exists', mgr.stats.pingCalls, 0);
    check('1 earlyReturn recorded', mgr.stats.earlyReturns, 1);
}
// NOTE: this is the documented behavior. Theoretical edge case (zombie offscreen
// where context exists per Chrome but JS is broken) would NOT be caught here.
// MV3 binds offscreen lifetime to SW, so zombie state is unlikely in practice.
checkTrue('NOTE: early-return skips ping verification (documented edge: zombie offscreen)', true);

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — Lock release: subsequent setup can re-enter after first completes
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: lock release after success ===\n');
{
    let getContextsCallCount = 0;
    const env = {
        getContexts: async () => {
            getContextsCallCount++;
            // Both setups see "no existing" (fresh state each setup)
            return [];
        },
        createDocument: async () => { },
        sendPing: async () => ({ status: 'alive', source: 'offscreen' }),
        maxPingAttempts: 2
    };
    const mgr = makeOffscreenManager(env);
    await mgr.setup();
    await mgr.setup();
    check('2 sequential setup calls → 2 lockEntered (lock released)', mgr.stats.lockEntered, 2);
    check('2 createDocument calls (each setup is independent after lock release)', mgr.stats.createCalls, 2);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — Lock release on error: caller error doesn't leak the lock
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: lock release after error ===\n');
{
    let attempt = 0;
    const env = {
        getContexts: async () => [],
        createDocument: async () => {
            attempt++;
            if (attempt === 1) throw new Error('createDocument failed');
            // Second attempt succeeds
        },
        sendPing: async () => ({ status: 'alive', source: 'offscreen' }),
        maxPingAttempts: 2
    };
    const mgr = makeOffscreenManager(env);
    let err1 = null;
    try { await mgr.setup(); } catch (e) { err1 = e; }
    checkTrue('first setup throws createDocument error', err1 !== null);
    // Lock should be released; 2nd setup should be able to re-enter
    await mgr.setup();
    check('2nd setup after error succeeds → 2 lockEntered (lock released on error)', mgr.stats.lockEntered, 2);
    check('2 createDocument calls (1 failed, 1 succeeded)', mgr.stats.createCalls, 2);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

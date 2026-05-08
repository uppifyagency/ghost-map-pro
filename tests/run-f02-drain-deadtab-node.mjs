/**
 * F-02 (2026-05-08) — node smoke runner for drain dead-tab signal.
 * Run: node tests/run-f02-drain-deadtab-node.mjs
 *
 * Tests the F-02 fix in _waitForDetailFetcherIdle / _collectDetailFetcherStats:
 *   - tab dying mid-drain emits {idle:false, dead:true} instead of {idle:true}
 *   - drainedFully = false when any tab died
 *   - deadTabs / lostInflight surface in the return shape
 *   - lastKnown captures pre-death inflight for postmortem visibility
 *
 * BUG FIXED: pre-F-02, _collectDetailFetcherStats catch branch returned
 *   { idle: true, error: e?.message }
 * which made _waitForDetailFetcherIdle exit with drainedFully=true even
 * when half the tabs died. Caller printed "drained: 0/0 succeeded" cheerfully
 * (per docs/area-search-deep-dive.html §F-02).
 *
 * SPEC: drainedFully encodes DRAIN HONESTY — true only when zero tabs died.
 * deadTabs and lostInflight are additive observability fields.
 *
 * NOTE on TDD: helpers duplicated here (LAST-SYNCED marker) — same pattern
 * as tests/area_search_detail_drain.test.js. Real runtime parity verified
 * by the existing browser-runner test in that file plus real-Chrome QA
 * per docs handoff §6.5.
 *
 * LAST-SYNCED: 2026-05-08 with background/area-search.js
 *              _collectDetailFetcherStats + _waitForDetailFetcherIdle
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
function checkTruthy(label, actual) {
    if (actual) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(actual)}`); }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─────────────────────────────────────────────────────────────────────────────
// LAST-SYNCED: 2026-05-08 with background/area-search.js
// ─────────────────────────────────────────────────────────────────────────────
async function _collectDetailFetcherStats(tabs) {
    const out = [];
    for (const { tab } of tabs) {
        try {
            const [r] = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'MAIN',
                func: () => {
                    if (typeof window.__ghostMapDetailFetcherStats !== 'function') {
                        return { idle: true, missing: true };
                    }
                    const s = window.__ghostMapDetailFetcherStats();
                    return {
                        idle: (s.inflight || 0) === 0 && (s.queued || 0) === 0,
                        inflight: s.inflight || 0,
                        queued: s.queued || 0,
                        requested: s.requested || 0,
                        succeeded: s.succeeded || 0,
                        failed: s.failed || 0,
                        killSwitch: !!s.killSwitch
                    };
                }
            });
            out.push({ tabId: tab.id, ...(r?.result || { idle: true }) });
        } catch (e) {
            out.push({ tabId: tab.id, idle: false, dead: true, error: e?.message });
        }
    }
    return out;
}

async function _waitForDetailFetcherIdle(tabs, timeoutMs, pollMs = 500) {
    const start = Date.now();
    const lastKnown = new Map();
    while (Date.now() - start < timeoutMs) {
        const stats = await _collectDetailFetcherStats(tabs);
        for (const s of stats) {
            if (!s.dead) lastKnown.set(s.tabId, s);
        }
        const allTerminal = stats.every(s => s.idle || s.dead);
        if (allTerminal) {
            const deadTabs = stats.filter(s => s.dead).length;
            const lostInflight = stats
                .filter(s => s.dead)
                .reduce((sum, s) => sum + (lastKnown.get(s.tabId)?.inflight || 0), 0);
            return {
                drainedFully: deadTabs === 0,
                elapsedMs: Date.now() - start,
                stats,
                deadTabs,
                lostInflight
            };
        }
        await sleep(pollMs);
    }
    const finalStats = await _collectDetailFetcherStats(tabs);
    for (const s of finalStats) {
        if (!s.dead) lastKnown.set(s.tabId, s);
    }
    const deadTabs = finalStats.filter(s => s.dead).length;
    const lostInflight = finalStats
        .filter(s => s.dead)
        .reduce((sum, s) => sum + (lastKnown.get(s.tabId)?.inflight || 0), 0);
    return {
        drainedFully: false,
        elapsedMs: Date.now() - start,
        stats: finalStats,
        deadTabs,
        lostInflight
    };
}

// ─────────────────────────────────────────────────────────────────────────────
function installChromeMock(opts = {}) {
    const executeScriptImpl = opts.executeScript || (async () => [{ result: { idle: true } }]);
    globalThis.chrome = {
        scripting: { executeScript: executeScriptImpl }
    };
}

console.log('\n🧪 F-02: drain dead-tab signal\n');

// Test 1: scripting throws → dead:true, idle:false (no longer idle:true)
{
    installChromeMock({
        executeScript: async () => { throw new Error('No tab with id 2'); }
    });
    const stats = await _collectDetailFetcherStats([{ tab: { id: 2 } }]);
    check('catch branch: idle=false', stats[0].idle, false);
    check('catch branch: dead=true', stats[0].dead, true);
    checkTruthy('catch branch: error preserved', stats[0].error);
}

// Test 2: tab dies mid-drain → drainedFully=false, deadTabs=1
{
    let pollCount = 0;
    installChromeMock({
        executeScript: async ({ target }) => {
            pollCount++;
            if (target.tabId === 2) throw new Error('No tab with id 2');
            return [{ result: { idle: true, inflight: 0, queued: 0 } }];
        }
    });
    const r = await _waitForDetailFetcherIdle(
        [{ tab: { id: 1 } }, { tab: { id: 2 } }],
        2000, 50
    );
    check('drainedFully = false when 1 tab dead', r.drainedFully, false);
    check('deadTabs = 1', r.deadTabs, 1);
}

// Test 3: all alive idle → drainedFully=true, deadTabs=0
{
    installChromeMock({
        executeScript: async () => [{ result: { idle: true, inflight: 0, queued: 0 } }]
    });
    const r = await _waitForDetailFetcherIdle(
        [{ tab: { id: 1 } }, { tab: { id: 2 } }],
        2000, 50
    );
    check('drainedFully = true when all clean', r.drainedFully, true);
    check('deadTabs = 0', r.deadTabs, 0);
    check('lostInflight = 0', r.lostInflight, 0);
}

// Test 4: lastKnown captures inflight pre-death (postmortem visibility)
{
    let pollCount = 0;
    installChromeMock({
        executeScript: async ({ target }) => {
            pollCount++;
            if (target.tabId === 2) {
                // First poll: tab alive with 3 inflight. Second poll: dead.
                if (pollCount <= 2) return [{ result: { idle: false, inflight: 3, queued: 0 } }];
                throw new Error('No tab with id 2');
            }
            return [{ result: { idle: true, inflight: 0, queued: 0 } }];
        }
    });
    const r = await _waitForDetailFetcherIdle(
        [{ tab: { id: 1 } }, { tab: { id: 2 } }],
        2000, 50
    );
    check('postmortem: deadTabs=1', r.deadTabs, 1);
    check('postmortem: lostInflight=3 from lastKnown', r.lostInflight, 3);
}

// Test 5: real timeout (no death) → drainedFully=false, deadTabs=0
//   This proves the new code path doesn't conflate timeout with dead-tab.
{
    installChromeMock({
        executeScript: async () => [{ result: { idle: false, inflight: 1, queued: 0 } }]
    });
    const r = await _waitForDetailFetcherIdle(
        [{ tab: { id: 1 } }],
        200, 50
    );
    check('timeout path: drainedFully=false', r.drainedFully, false);
    check('timeout path: deadTabs=0 (NOT a dead-tab failure)', r.deadTabs, 0);
    check('timeout path: lostInflight=0', r.lostInflight, 0);
}

// Test 6: missing fetcher (idle:true, missing:true) is NOT dead → drainedFully=true
//   F-02 must not regress the F-01b "missing" handling — missing tabs are
//   legitimately drainable (no detail-fetcher installed = nothing to drain).
{
    installChromeMock({
        executeScript: async () => [{ result: { idle: true, missing: true } }]
    });
    const r = await _waitForDetailFetcherIdle(
        [{ tab: { id: 1 } }],
        2000, 50
    );
    check('missing fetcher: drainedFully=true (no regression on F-01b)', r.drainedFully, true);
    check('missing fetcher: deadTabs=0', r.deadTabs, 0);
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);

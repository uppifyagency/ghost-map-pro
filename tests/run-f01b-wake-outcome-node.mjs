/**
 * F-01b (2026-05-08) — node smoke runner for _recordWakeOutcome helper.
 * Run: node tests/run-f01b-wake-outcome-node.mjs
 *
 * Tests the F-01b fix in runTurboV3 post-wake block:
 *   - tabsFailedWake counter accumulates per batch
 *   - high-fail-rate (>30%) emits console.warn + chrome.runtime.sendMessage
 *     broadcast on the area_search_warning channel (no UI listener wired
 *     yet — see audit comment at area-search.js:589 — but the broadcast is
 *     a forward-compatible hook)
 *
 * BUG SURFACED: pre-F-01b, observer-wake failures were logged informationally
 * only ("X ack / Y fail"). No counter, no threshold, no broadcast. Tabs that
 * failed to wake silently fell back to legacy DOM-only extraction — 1–5% of
 * records degraded without any signal in the dashboard (per
 * docs/area-search-deep-dive.html §F-01b).
 *
 * NOTE: the {missing:true} discriminator from §F-01b part (1) was already
 * implemented in main HEAD 7946506 at area-search.js:1037-1038 — confirmed
 * during orient phase. This commit only ships parts (2) counter and
 * (3) threshold warning.
 *
 * NOTE on TDD: helper duplicated here (LAST-SYNCED marker).
 *
 * LAST-SYNCED: 2026-05-08 with background/area-search.js _recordWakeOutcome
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

// Capture console.warn & chrome.runtime.sendMessage calls per test
let warnCalls = [];
let broadcastCalls = [];
const origWarn = console.warn;
console.warn = (...args) => { warnCalls.push(args.join(' ')); };

function installChromeMock(opts = {}) {
    globalThis.chrome = {
        runtime: {
            sendMessage: (msg) => {
                broadcastCalls.push(msg);
                return opts.sendMessageRejects
                    ? Promise.reject(new Error('No listener'))
                    : Promise.resolve();
            }
        }
    };
}
function resetCapture() {
    warnCalls = [];
    broadcastCalls = [];
}

// LAST-SYNCED: 2026-05-08 with background/area-search.js _recordWakeOutcome
function _recordWakeOutcome(stats, woken, failedCount, totalTabs) {
    if (!stats.detailFetch) {
        stats.detailFetch = { requested: 0, succeeded: 0, killSwitchTrips: 0, drainTimeouts: 0, tabsDiedDuringDrain: 0, tabsFailedWake: 0 };
    }
    stats.detailFetch.tabsFailedWake = (stats.detailFetch.tabsFailedWake || 0) + failedCount;
    if (totalTabs <= 0) return;
    const failRate = failedCount / totalTabs;
    if (failRate > 0.30) {
        console.warn(`[area-search] HIGH WAKE FAIL RATE: ${failedCount}/${totalTabs} tabs failed observer wake (${Math.round(failRate * 100)}%). Those tabs will fall back to legacy DOM-only extraction.`);
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({
                action: 'area_search_warning',
                payload: {
                    type: 'high_wake_fail_rate',
                    rate: failRate,
                    failed: failedCount,
                    total: totalTabs
                }
            }).catch(() => { });
        }
    }
}

console.log('\n🧪 F-01b: _recordWakeOutcome spec\n');

// Test 1: low fail rate (1/6 = 16%) → counter incremented, NO warning, NO broadcast
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 5, 1, 6);
    check('low rate: tabsFailedWake = 1', stats.detailFetch.tabsFailedWake, 1);
    check('low rate: no warn emitted', warnCalls.length, 0);
    check('low rate: no broadcast', broadcastCalls.length, 0);
}

// Test 2: high fail rate (3/6 = 50%) → warning + broadcast
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 3, 3, 6);
    check('high rate: tabsFailedWake = 3', stats.detailFetch.tabsFailedWake, 3);
    check('high rate: warn count = 1', warnCalls.length, 1);
    checkTruthy('high rate: warn includes "HIGH WAKE FAIL RATE"', warnCalls[0]?.includes('HIGH WAKE FAIL RATE'));
    check('high rate: broadcast count = 1', broadcastCalls.length, 1);
    check('high rate: broadcast action', broadcastCalls[0]?.action, 'area_search_warning');
    check('high rate: broadcast payload type', broadcastCalls[0]?.payload?.type, 'high_wake_fail_rate');
    check('high rate: broadcast rate=0.5', broadcastCalls[0]?.payload?.rate, 0.5);
}

// Test 3: edge — exactly 30% (boundary, not greater than) → NO warning
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 7, 3, 10);  // 30% exactly
    check('30% boundary: no warn (strictly > 0.30)', warnCalls.length, 0);
    check('30% boundary: counter still incremented', stats.detailFetch.tabsFailedWake, 3);
}

// Test 4: edge — 31% → warning
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 69, 31, 100);
    check('31% rate: warn emitted', warnCalls.length, 1);
}

// Test 5: counter accumulates across calls
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 5, 1, 6);
    _recordWakeOutcome(stats, 4, 2, 6);
    check('counter accumulates: 1+2=3', stats.detailFetch.tabsFailedWake, 3);
}

// Test 6: zero tabs (defensive — no division by zero, no crash)
{
    resetCapture();
    installChromeMock();
    const stats = {};
    _recordWakeOutcome(stats, 0, 0, 0);
    check('zero tabs: no warn (defensive)', warnCalls.length, 0);
    check('zero tabs: counter = 0', stats.detailFetch.tabsFailedWake, 0);
}

// Test 7: pre-existing detailFetch counters preserved (no reset)
{
    resetCapture();
    installChromeMock();
    const stats = {
        detailFetch: { requested: 100, succeeded: 80, killSwitchTrips: 2, drainTimeouts: 1, tabsDiedDuringDrain: 0, tabsFailedWake: 5 }
    };
    _recordWakeOutcome(stats, 4, 2, 6);
    check('preserves requested', stats.detailFetch.requested, 100);
    check('preserves succeeded', stats.detailFetch.succeeded, 80);
    check('preserves drainTimeouts', stats.detailFetch.drainTimeouts, 1);
    check('appends tabsFailedWake: 5+2=7', stats.detailFetch.tabsFailedWake, 7);
}

// Test 8: chrome undefined (defensive — broadcast skipped, no crash)
{
    resetCapture();
    delete globalThis.chrome;
    const stats = {};
    _recordWakeOutcome(stats, 3, 3, 6);
    check('chrome undefined: no broadcast', broadcastCalls.length, 0);
    check('chrome undefined: warn still emitted', warnCalls.length, 1);
    check('chrome undefined: counter still incremented', stats.detailFetch.tabsFailedWake, 3);
}

// Test 9: sendMessage rejects (no listener) → caught, no crash
{
    resetCapture();
    installChromeMock({ sendMessageRejects: true });
    const stats = {};
    _recordWakeOutcome(stats, 3, 3, 6);
    // Wait a tick for the .catch to settle
    await new Promise(r => setTimeout(r, 0));
    check('rejected sendMessage: counter still set', stats.detailFetch.tabsFailedWake, 3);
}

console.warn = origWarn;
console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);

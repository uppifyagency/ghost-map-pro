/**
 * background/TabScraperFallback.js — active-tabs ledger persistence (B5-4 fix).
 *
 * Run: node tests/run-tab-fallback-active-tabs-storage-node.mjs
 *
 * Scope (B5-4 fix invariants):
 *   • Track adds tabId to ledger
 *   • Untrack removes tabId from ledger
 *   • Eviction recovery: ledger persists across module reload
 *   • forceCleanupAllTabs reads ledger (NOT in-memory) → closes orphans
 *   • Type guard: only finite numbers accepted as tabId
 *   • Defense against malformed payloads (string, array of objects, etc.)
 *   • Empty ledger: forceCleanup is no-op (no tab kills)
 *
 * NOT in scope:
 *   • Importing background/TabScraperFallback.js directly (chrome.* deps).
 *
 * LAST-SYNCED: 2026-05-10 with background/TabScraperFallback.js:
 *              _trackActiveTab, _untrackActiveTab, _getActiveTabs,
 *              forceCleanupAllTabs (B5-4 fix).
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

// ─── REPLICATE B5-4 logic inline ──────────────────────────────────────────────

function makeActiveTabsLedger() {
    const _state = createSessionState('tab_fallback.active_tabs', []);

    async function _trackActiveTab(tabId) {
        if (typeof tabId !== 'number' || !Number.isFinite(tabId)) return;
        const current = await _state.get();
        const arr = Array.isArray(current) ? current : [];
        if (!arr.includes(tabId)) {
            await _state.set([...arr, tabId]);
        }
    }

    async function _untrackActiveTab(tabId) {
        if (typeof tabId !== 'number') return;
        const current = await _state.get();
        const arr = Array.isArray(current) ? current : [];
        if (!arr.includes(tabId)) return;
        await _state.set(arr.filter(id => id !== tabId));
    }

    async function _getActiveTabs() {
        const arr = await _state.get();
        if (!Array.isArray(arr)) return [];
        return arr.filter(t => typeof t === 'number' && Number.isFinite(t));
    }

    async function clear() {
        await _state.set([]);
    }

    return { _state, _trackActiveTab, _untrackActiveTab, _getActiveTabs, clear };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 TabScraperFallback.js — active-tabs ledger (B5-4 fix)\n');

// Group 1: Track + untrack basic lifecycle
console.log('Group 1: Track + untrack lifecycle');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();

    await l._trackActiveTab(11);
    await l._trackActiveTab(22);
    await l._trackActiveTab(33);

    const ids = await l._getActiveTabs();
    check('3 tabs tracked', ids.sort(), [11, 22, 33]);

    await l._untrackActiveTab(22);
    const ids2 = await l._getActiveTabs();
    check('1 untracked, 2 remain', ids2.sort(), [11, 33]);
}

// Group 2: Idempotent track (no duplicates)
console.log('\nGroup 2: Idempotent track');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();
    await l._trackActiveTab(42);
    await l._trackActiveTab(42);
    await l._trackActiveTab(42);
    const ids = await l._getActiveTabs();
    check('duplicate adds dedup to single entry', ids, [42]);
}

// Group 3: Idempotent untrack (no error on missing)
console.log('\nGroup 3: Idempotent untrack');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();
    await l._untrackActiveTab(99);  // never tracked
    const ids = await l._getActiveTabs();
    check('untrack of unknown is no-op', ids, []);
}

// Group 4: Eviction recovery (CORE INVARIANT)
console.log('\nGroup 4: Eviction recovery (CORE INVARIANT — anti-orphan-leak)');
{
    installMockChromeStorage();

    // Session 1: track 5 tabs (simulate scrape batch in flight)
    const l1 = makeActiveTabsLedger();
    for (const id of [101, 102, 103, 104, 105]) await l1._trackActiveTab(id);
    const idsBeforeEvict = await l1._getActiveTabs();
    check('5 tabs in ledger pre-eviction', idsBeforeEvict.length, 5);

    // Simulate SW eviction: fresh ledger instance, storage retains
    const l2 = makeActiveTabsLedger();
    const idsAfterEvict = await l2._getActiveTabs();
    check('5 orphan tabs visible to fresh instance', idsAfterEvict.sort((a, b) => a - b), [101, 102, 103, 104, 105]);

    // forceCleanupAllTabs simulation: iterates ledger, untracks all
    for (const id of idsAfterEvict) await l2._untrackActiveTab(id);
    await l2.clear();  // belt-and-suspenders wipe
    const idsPostCleanup = await l2._getActiveTabs();
    check('ledger empty post-cleanup', idsPostCleanup, []);
}

// Group 5: Type guard rejects non-finite-number tabIds
console.log('\nGroup 5: Type guard');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();
    await l._trackActiveTab('not_a_number');
    await l._trackActiveTab(null);
    await l._trackActiveTab(undefined);
    await l._trackActiveTab(NaN);
    await l._trackActiveTab(Infinity);
    await l._trackActiveTab({});
    const ids = await l._getActiveTabs();
    check('all non-number/non-finite ids rejected', ids, []);

    await l._trackActiveTab(7);
    const ids2 = await l._getActiveTabs();
    check('valid number id accepted', ids2, [7]);
}

// Group 6: Malformed storage payload doesn't crash
console.log('\nGroup 6: Defense against malformed storage');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();

    // Inject string as ledger value
    await chrome.storage.session.set({ 'tab_fallback.active_tabs': 'not_an_array' });
    const ids1 = await l._getActiveTabs();
    check('string payload returns []', ids1, []);

    // Inject array with mixed types
    await chrome.storage.session.set({ 'tab_fallback.active_tabs': [1, 'two', null, NaN, 4, {}, 5] });
    const ids2 = await l._getActiveTabs();
    check('mixed-type array filtered to finite numbers', ids2, [1, 4, 5]);
}

// Group 7: Cleanup empty ledger is no-op (anti-destructive)
console.log('\nGroup 7: Empty ledger is no-op');
{
    installMockChromeStorage();
    const l = makeActiveTabsLedger();
    const ids = await l._getActiveTabs();
    check('empty ledger', ids, []);
    // forceCleanupAllTabs would iterate empty array → no chrome.tabs.remove calls
    let removeCalls = 0;
    const mockCleanup = async (tabId) => { removeCalls++; };
    await Promise.all(ids.map(mockCleanup));
    check('no cleanup calls on empty ledger', removeCalls, 0);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

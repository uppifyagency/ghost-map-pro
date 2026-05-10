/**
 * background/area-search.js — window marker ledger tests (B3-3 fix).
 *
 * Run: node tests/run-area-search-window-marker-node.mjs
 *
 * Scope (B3-3 fix invariants):
 *   • Marker is stable across calls within a session
 *   • Marker survives SW eviction (chrome.storage.session-backed)
 *   • Track adds windowId → marker entry to ledger
 *   • Untrack removes a windowId from ledger
 *   • _getTrackedWindowIds returns ONLY windows from current session
 *     (filters by marker — prevents cross-session contamination)
 *   • Empty ledger → empty result (no false positives)
 *   • Schema robustness: malformed ledger entries don't crash
 *
 * NOT in scope:
 *   • Importing background/area-search.js directly (chrome.* APIs).
 *     Pattern is replicated inline. LAST-SYNCED tag tracks drift.
 *
 * LAST-SYNCED: 2026-05-10 with background/area-search.js:283-410
 *              (B3-3 fix: HANDOFF_ULTRAREVIEW_BLOCKS.md).
 */

import { installMockChromeStorage } from '../lib/swState.js';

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

// ─── REPLICATE area-search.js B3-3 logic inline ───────────────────────────────

const SESSION_MARKER_KEY = 'area_search.session_marker';
const TRACKED_WINDOWS_KEY = 'area_search.tracked_windows';

function makeMarkerLedger() {
    let _sessionMarkerCache = null;

    async function _getSessionMarker() {
        if (_sessionMarkerCache) return _sessionMarkerCache;
        const r = await chrome.storage.session.get(SESSION_MARKER_KEY);
        if (typeof r[SESSION_MARKER_KEY] === 'string' && r[SESSION_MARKER_KEY].length > 0) {
            _sessionMarkerCache = r[SESSION_MARKER_KEY];
            return _sessionMarkerCache;
        }
        _sessionMarkerCache = 'gmp-' + Math.random().toString(36).slice(2, 14);
        await chrome.storage.session.set({ [SESSION_MARKER_KEY]: _sessionMarkerCache });
        return _sessionMarkerCache;
    }

    async function _trackWindow(windowId) {
        if (typeof windowId !== 'number') return;
        const marker = await _getSessionMarker();
        const r = await chrome.storage.session.get(TRACKED_WINDOWS_KEY);
        const tracked = (r[TRACKED_WINDOWS_KEY] && typeof r[TRACKED_WINDOWS_KEY] === 'object')
            ? r[TRACKED_WINDOWS_KEY] : {};
        tracked[String(windowId)] = marker;
        await chrome.storage.session.set({ [TRACKED_WINDOWS_KEY]: tracked });
    }

    async function _untrackWindow(windowId) {
        if (typeof windowId !== 'number') return;
        const r = await chrome.storage.session.get(TRACKED_WINDOWS_KEY);
        const tracked = r[TRACKED_WINDOWS_KEY];
        if (!tracked || typeof tracked !== 'object') return;
        if (!(String(windowId) in tracked)) return;
        delete tracked[String(windowId)];
        await chrome.storage.session.set({ [TRACKED_WINDOWS_KEY]: tracked });
    }

    async function _getTrackedWindowIds() {
        const marker = await _getSessionMarker();
        const r = await chrome.storage.session.get(TRACKED_WINDOWS_KEY);
        const tracked = r[TRACKED_WINDOWS_KEY];
        if (!tracked || typeof tracked !== 'object') return [];
        const out = [];
        for (const [wIdStr, mark] of Object.entries(tracked)) {
            if (mark === marker) {
                const wId = parseInt(wIdStr, 10);
                if (Number.isFinite(wId)) out.push(wId);
            }
        }
        return out;
    }

    return { _getSessionMarker, _trackWindow, _untrackWindow, _getTrackedWindowIds };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 area-search.js — window marker ledger (B3-3 fix)\n');

// Group 1: Marker stability
console.log('Group 1: Marker stability + persistence');
{
    installMockChromeStorage();
    const l = makeMarkerLedger();

    const m1 = await l._getSessionMarker();
    const m2 = await l._getSessionMarker();
    check('same marker on second call (cache)', m1, m2);

    // Simulate SW eviction (drop in-memory cache, keep storage)
    const l2 = makeMarkerLedger();
    const m3 = await l2._getSessionMarker();
    check('marker survives SW eviction (storage)', m3, m1);
}

// Group 2: Track + untrack lifecycle
console.log('\nGroup 2: Track + untrack lifecycle');
{
    installMockChromeStorage();
    const l = makeMarkerLedger();

    await l._trackWindow(101);
    await l._trackWindow(202);
    await l._trackWindow(303);

    const ids = await l._getTrackedWindowIds();
    check('3 windows tracked', ids.sort(), [101, 202, 303]);

    await l._untrackWindow(202);
    const idsAfter = await l._getTrackedWindowIds();
    check('1 untracked, 2 remain', idsAfter.sort(), [101, 303]);
}

// Group 3: Empty ledger → empty result
console.log('\nGroup 3: Empty ledger semantics');
{
    installMockChromeStorage();
    const l = makeMarkerLedger();
    const ids = await l._getTrackedWindowIds();
    check('empty ledger returns []', ids, []);
}

// Group 4: Cross-session isolation (CORE INVARIANT — prevents user-tab destruction)
console.log('\nGroup 4: Cross-session isolation (anti-destructive-UX)');
{
    installMockChromeStorage();

    // Session A creates a marker and tracks window 555
    const sessionA = makeMarkerLedger();
    await sessionA._trackWindow(555);

    // Inject a stale entry from a fictional past session (different marker)
    // This simulates a previous Chrome session that left orphaned entries.
    await chrome.storage.session.set({
        [TRACKED_WINDOWS_KEY]: {
            '555': await sessionA._getSessionMarker(),
            '999': 'gmp-stale-from-prior-session-DIFFERENT-MARKER'
        }
    });

    const aIds = await sessionA._getTrackedWindowIds();
    check('session A only sees its own window 555', aIds, [555]);
    checkTrue('session A does NOT include stale 999', !aIds.includes(999));
}

// Group 5: Untrack with no entry is a no-op (idempotent)
console.log('\nGroup 5: Untrack idempotency');
{
    installMockChromeStorage();
    const l = makeMarkerLedger();
    await l._untrackWindow(42);  // not yet tracked
    const ids = await l._getTrackedWindowIds();
    check('untrack of unknown id is no-op', ids, []);

    await l._trackWindow(42);
    await l._untrackWindow(42);
    await l._untrackWindow(42);  // double untrack
    const ids2 = await l._getTrackedWindowIds();
    check('double untrack is idempotent', ids2, []);
}

// Group 6: Defensive against malformed payloads
console.log('\nGroup 6: Defensive against malformed ledger');
{
    installMockChromeStorage();

    // Inject array instead of object
    await chrome.storage.session.set({ [TRACKED_WINDOWS_KEY]: [1, 2, 3] });
    const l1 = makeMarkerLedger();
    const ids1 = await l1._getTrackedWindowIds();
    check('array payload returns []', ids1, []);

    // Inject string
    await chrome.storage.session.set({ [TRACKED_WINDOWS_KEY]: 'not_an_object' });
    const l2 = makeMarkerLedger();
    const ids2 = await l2._getTrackedWindowIds();
    check('string payload returns []', ids2, []);

    // Inject object with non-numeric keys
    const m = await l2._getSessionMarker();
    await chrome.storage.session.set({
        [TRACKED_WINDOWS_KEY]: { 'not_a_number': m, '777': m }
    });
    const ids3 = await l2._getTrackedWindowIds();
    check('non-numeric keys filtered out', ids3, [777]);
}

// Group 7: Track ignores non-number windowId (defensive)
console.log('\nGroup 7: Defensive track input validation');
{
    installMockChromeStorage();
    const l = makeMarkerLedger();
    await l._trackWindow('not_a_number');
    await l._trackWindow(null);
    await l._trackWindow(undefined);
    await l._trackWindow({});
    const ids = await l._getTrackedWindowIds();
    check('non-number ids ignored', ids, []);

    await l._trackWindow(123);
    const ids2 = await l._getTrackedWindowIds();
    check('valid number id tracked', ids2, [123]);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

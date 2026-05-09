/**
 * background/area-search.js — TURBO_STATE persistence + restore tests.
 *
 * Run: node tests/run-area-search-turbo-state-persistence-node.mjs
 *
 * Scope (B3-1 fix invariants):
 *   • Persist: mutating TURBO_STATE.foo via Proxy schedules a storage write
 *   • Persist debounce: N rapid mutations within 100ms → 1 storage write
 *   • Restore: post-eviction, _turboInMemory fields hydrated from storage
 *   • Schema version: payload with wrong version → discarded, defaults used
 *   • Type validation: restoring `isRunning="fake"` → rejected, default used
 *   • Array → Set: openTabs serialized as Array, restored as Set
 *   • Run-loop re-attach: state.isRunning=true post-restore → respawn signal
 *
 * NOT in scope:
 *   • Importing background/area-search.js directly (top-level await + chrome
 *     APIs make it un-loadable under bare Node). We replicate the pattern
 *     inline so the test runs without the extension environment.
 *
 * LAST-SYNCED: 2026-05-10 with background/area-search.js:262-415
 *              (B3-1 fix: HANDOFF_ULTRAREVIEW_BLOCKS.md).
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

// ─── REPLICATE area-search.js TURBO_STATE pattern inline ──────────────────────
//
// MUST mirror the implementation at background/area-search.js:262-415.
// If you update one, update both. The LAST-SYNCED comment above tracks this.

const _TURBO_DEFAULTS = Object.freeze({
    isRunning: false,
    isPaused: false,
    currentBatch: 0,
    totalBatches: 0,
    completedSearches: 0,
    totalSearches: 0,
    searches: [],
    startTime: null,
    consecutiveLowYield: 0,
    stats: { businessesFound: 0, withWebsite: 0, withPhone: 0, withEmail: 0 },
    config: {}
});

const _TURBO_STORAGE_KEY = 'area_search.turbo_state';
const _TURBO_SCHEMA_VERSION = 1;

function makeTurboState() {
    const _turboInMemory = {
        isRunning: false,
        isPaused: false,
        currentBatch: 0,
        totalBatches: 0,
        completedSearches: 0,
        totalSearches: 0,
        searches: [],
        startTime: null,
        consecutiveLowYield: 0,
        stats: { businessesFound: 0, withWebsite: 0, withPhone: 0, withEmail: 0 },
        config: {},
        openTabs: new Set()
    };

    let _persistDebounceTimer = null;
    let _persistCount = 0;  // test instrumentation

    function _schedulePersist() {
        if (_persistDebounceTimer) clearTimeout(_persistDebounceTimer);
        _persistDebounceTimer = setTimeout(async () => {
            _persistDebounceTimer = null;
            _persistCount++;
            try {
                await chrome.storage.session.set({
                    [_TURBO_STORAGE_KEY]: {
                        version: _TURBO_SCHEMA_VERSION,
                        ..._turboInMemory,
                        openTabs: Array.from(_turboInMemory.openTabs)
                    }
                });
            } catch (_) { /* ignore */ }
        }, 100);
    }

    function _isValidRestoreValue(defaultValue, restoredValue) {
        if (restoredValue === undefined) return false;
        if (defaultValue === null) return restoredValue === null || typeof restoredValue === 'number';
        if (typeof defaultValue === 'boolean') return typeof restoredValue === 'boolean';
        if (typeof defaultValue === 'number') return typeof restoredValue === 'number' && Number.isFinite(restoredValue);
        if (Array.isArray(defaultValue)) return Array.isArray(restoredValue);
        if (typeof defaultValue === 'object') return restoredValue !== null && typeof restoredValue === 'object' && !Array.isArray(restoredValue);
        return false;
    }

    async function _restoreTurboState() {
        const r = await chrome.storage.session.get(_TURBO_STORAGE_KEY);
        const restored = r[_TURBO_STORAGE_KEY];
        if (!restored || typeof restored !== 'object') return false;
        if (restored.version !== _TURBO_SCHEMA_VERSION) {
            await chrome.storage.session.remove(_TURBO_STORAGE_KEY);
            return false;
        }
        const defaults = _TURBO_DEFAULTS;
        for (const key of Object.keys(defaults)) {
            if (_isValidRestoreValue(defaults[key], restored[key])) {
                _turboInMemory[key] = restored[key];
            }
        }
        _turboInMemory.openTabs = new Set(Array.isArray(restored.openTabs) ? restored.openTabs : []);
        return true;
    }

    const TURBO_STATE = new Proxy(_turboInMemory, {
        set(target, key, value) {
            target[key] = value;
            _schedulePersist();
            return true;
        }
    });

    return {
        TURBO_STATE,
        _turboInMemory,
        _restoreTurboState,
        _schedulePersist,
        _getPersistCount: () => _persistCount
    };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 TURBO_STATE persistence + restore (B3-1 fix)\n');

// Group 1: Top-level mutations trigger persist
console.log('Group 1: Top-level mutations trigger persist');
{
    installMockChromeStorage();
    const { TURBO_STATE, _getPersistCount } = makeTurboState();

    TURBO_STATE.isRunning = true;
    await new Promise(r => setTimeout(r, 150));  // wait past debounce
    checkTrue('isRunning=true triggers persist', _getPersistCount() === 1);

    const r = await chrome.storage.session.get(_TURBO_STORAGE_KEY);
    check('persisted state has isRunning=true', r[_TURBO_STORAGE_KEY].isRunning, true);
    check('persisted state has version=1', r[_TURBO_STORAGE_KEY].version, _TURBO_SCHEMA_VERSION);
}

// Group 2: Debounce — N rapid mutations → 1 persist
console.log('\nGroup 2: Debounce semantics');
{
    installMockChromeStorage();
    const { TURBO_STATE, _getPersistCount } = makeTurboState();

    for (let i = 0; i < 10; i++) {
        TURBO_STATE.currentBatch = i;
    }
    checkTrue('persist not yet fired (debounced)', _getPersistCount() === 0);

    await new Promise(r => setTimeout(r, 150));
    checkTrue('exactly 1 persist after debounce window', _getPersistCount() === 1);

    const r = await chrome.storage.session.get(_TURBO_STORAGE_KEY);
    check('final value 9 persisted (last-write-wins)', r[_TURBO_STORAGE_KEY].currentBatch, 9);
}

// Group 3: Restore — post-eviction, fields hydrated from storage
console.log('\nGroup 3: Eviction recovery (CORE INVARIANT)');
{
    const { evict } = installMockChromeStorage();
    const { TURBO_STATE: ts1 } = makeTurboState();

    ts1.isRunning = true;
    ts1.currentBatch = 5;
    ts1.totalBatches = 20;
    ts1.searches = [{ keyword: 'pizzeria milano', lat: 45.46, lon: 9.19 }];
    ts1.openTabs = new Set();
    ts1.openTabs.add(1234);
    ts1.openTabs.add(5678);
    // Need explicit persist for Set mutations (Proxy doesn't intercept .add)
    // Force a top-level mutation to trigger persist
    ts1.startTime = Date.now();
    await new Promise(r => setTimeout(r, 150));

    // Simulate SW eviction: storage retains, but in-memory dies.
    // We don't evict() because that wipes storage too. Instead simulate
    // a NEW SW context: fresh makeTurboState() reads existing storage.
    const { TURBO_STATE: ts2, _turboInMemory: mem2, _restoreTurboState } = makeTurboState();
    check('post-eviction defaults before restore', mem2.isRunning, false);

    const restored = await _restoreTurboState();
    checkTrue('_restoreTurboState returns true', restored === true);
    check('isRunning restored', mem2.isRunning, true);
    check('currentBatch restored', mem2.currentBatch, 5);
    check('totalBatches restored', mem2.totalBatches, 20);
    check('searches restored (array)', mem2.searches.length, 1);
    checkTrue('openTabs restored as Set', mem2.openTabs instanceof Set);
    checkTrue('openTabs Set has 2 elements', mem2.openTabs.size === 2);
    checkTrue('openTabs Set contains 1234', mem2.openTabs.has(1234));

    // Now actually evict storage and verify defaults
    evict();
    const { TURBO_STATE: ts3, _turboInMemory: mem3, _restoreTurboState: restore3 } = makeTurboState();
    const restored3 = await restore3();
    checkTrue('post-evict restore returns false', restored3 === false);
    check('mem3.isRunning is default false after evict', mem3.isRunning, false);
}

// Group 4: Schema version mismatch → discard
console.log('\nGroup 4: Schema version validation (NSA hardening)');
{
    installMockChromeStorage();
    // Manually inject a v0 (old) payload
    await chrome.storage.session.set({
        [_TURBO_STORAGE_KEY]: {
            version: 0,
            isRunning: true,
            currentBatch: 99
        }
    });

    const { _turboInMemory: mem, _restoreTurboState } = makeTurboState();
    const restored = await _restoreTurboState();
    checkTrue('schema mismatch returns false', restored === false);
    check('mem isRunning stays default after schema mismatch', mem.isRunning, false);

    // Verify storage was scrubbed
    const r = await chrome.storage.session.get(_TURBO_STORAGE_KEY);
    checkTrue('storage entry removed after schema mismatch', r[_TURBO_STORAGE_KEY] === undefined);
}

// Group 5: Type validation rejects malformed values
console.log('\nGroup 5: Type validation (NSA threat model)');
{
    installMockChromeStorage();
    // Inject malformed payload at correct schema version
    await chrome.storage.session.set({
        [_TURBO_STORAGE_KEY]: {
            version: _TURBO_SCHEMA_VERSION,
            isRunning: 'malicious_string',     // wrong type — should be rejected
            currentBatch: NaN,                 // not finite — should be rejected
            totalBatches: 42,                  // valid number
            searches: 'not_an_array',          // wrong type
            openTabs: 'not_array_either',      // wrong type — should fall to []
            stats: null                        // wrong type (null) — should be rejected
        }
    });

    const { _turboInMemory: mem, _restoreTurboState } = makeTurboState();
    await _restoreTurboState();

    check('isRunning=string rejected, default used', mem.isRunning, false);
    check('currentBatch=NaN rejected, default used', mem.currentBatch, 0);
    check('totalBatches=42 accepted (valid number)', mem.totalBatches, 42);
    check('searches=string rejected, default used', mem.searches, []);
    checkTrue('openTabs falls back to empty Set', mem.openTabs instanceof Set && mem.openTabs.size === 0);
    check('stats=null rejected, default used', mem.stats, { businessesFound: 0, withWebsite: 0, withPhone: 0, withEmail: 0 });
}

// Group 6: Array round-trip for openTabs
console.log('\nGroup 6: openTabs Set ↔ Array round-trip');
{
    installMockChromeStorage();
    const { TURBO_STATE, _turboInMemory } = makeTurboState();

    _turboInMemory.openTabs.add(111);
    _turboInMemory.openTabs.add(222);
    _turboInMemory.openTabs.add(333);
    TURBO_STATE.startTime = Date.now();  // force persist
    await new Promise(r => setTimeout(r, 150));

    const r = await chrome.storage.session.get(_TURBO_STORAGE_KEY);
    checkTrue('openTabs serialized as Array', Array.isArray(r[_TURBO_STORAGE_KEY].openTabs));
    check('openTabs Array length=3', r[_TURBO_STORAGE_KEY].openTabs.length, 3);
}

// Group 7: Run-loop re-attach signal
console.log('\nGroup 7: Run-loop re-attach signal');
{
    const { evict } = installMockChromeStorage();
    const { TURBO_STATE: ts1 } = makeTurboState();
    ts1.isRunning = true;
    ts1.searches = [{ keyword: 'a' }, { keyword: 'b' }];
    await new Promise(r => setTimeout(r, 150));

    // Simulate SW eviction (keep storage, fresh module instance)
    const { _turboInMemory: mem2, _restoreTurboState } = makeTurboState();
    await _restoreTurboState();

    // Run-loop re-attach condition: isRunning=true AND searches.length>0
    const shouldRespawn = mem2.isRunning && mem2.searches.length > 0;
    checkTrue('respawn condition met after restore', shouldRespawn === true);

    // Negative case: state restored but searches empty → no respawn
    evict();
    await chrome.storage.session.set({
        [_TURBO_STORAGE_KEY]: {
            version: _TURBO_SCHEMA_VERSION,
            isRunning: true,
            searches: []  // empty — nothing to resume
        }
    });
    const { _turboInMemory: mem3, _restoreTurboState: restore3 } = makeTurboState();
    await restore3();
    const shouldRespawn2 = mem3.isRunning && mem3.searches.length > 0;
    checkTrue('no respawn when searches empty', shouldRespawn2 === false);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

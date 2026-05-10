/**
 * lib/CircuitBreaker.js — eviction-safe state (B11-6 cluster fix #1).
 *
 * Run: node tests/run-circuit-breaker-eviction-safe-node.mjs
 *
 * Scope (B11-6 CircuitBreaker fix invariants):
 *   • The Map remains the in-memory truth (sync API preserved for area-search.js)
 *   • recordFailure / recordSuccess / cleanup / reset / isCircuitOpen transitions
 *     all schedule a debounced persist to chrome.storage.session
 *   • Top-level await _restoreFromStorage rehydrates the Map at module load
 *   • chrome.storage.onChanged updates the Map on external writes (rare)
 *   • Schema versioning rejects incompatible storage shapes
 *   • Type guards reject malformed restored entries
 *
 * NOT in scope:
 *   • Importing lib/CircuitBreaker.js directly (chrome.* deps)
 *   • Logger output assertions (decoration only)
 *
 * LAST-SYNCED: 2026-05-10 with lib/CircuitBreaker.js after B11-6 fix:
 *              _circuitBreakerState, _schedulePersist, _restoreFromStorage,
 *              _installChangeListener, _persistDebounceTimer.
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
function checkFalse(label, condition) {
    if (!condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected falsy, got ${JSON.stringify(condition)}`); }
}

// ─── REPLICATE B11-6 CircuitBreaker logic inline ──────────────────────────────

const _CIRCUIT_STORAGE_KEY = 'circuit_breaker.state';
const _CIRCUIT_SCHEMA_VERSION = 1;

function makeCircuitBreaker() {
    const circuitBreaker = new Map();
    const _circuitBreakerState = createSessionState(_CIRCUIT_STORAGE_KEY, {
        version: _CIRCUIT_SCHEMA_VERSION,
        entries: {}
    });
    let _persistDebounceTimer = null;

    function _schedulePersist() {
        if (_persistDebounceTimer) clearTimeout(_persistDebounceTimer);
        _persistDebounceTimer = setTimeout(async () => {
            _persistDebounceTimer = null;
            try {
                const entries = {};
                for (const [d, s] of circuitBreaker.entries()) entries[d] = s;
                await _circuitBreakerState.set({
                    version: _CIRCUIT_SCHEMA_VERSION,
                    entries
                });
            } catch (e) { /* swallow for tests */ }
        }, 100);
    }

    async function _flushPersist() {
        // Force persist now (for tests, bypass debounce)
        if (_persistDebounceTimer) clearTimeout(_persistDebounceTimer);
        _persistDebounceTimer = null;
        const entries = {};
        for (const [d, s] of circuitBreaker.entries()) entries[d] = s;
        await _circuitBreakerState.set({
            version: _CIRCUIT_SCHEMA_VERSION,
            entries
        });
    }

    async function _restoreFromStorage() {
        const restored = await _circuitBreakerState.get();
        if (!restored || typeof restored !== 'object') return 0;
        if (restored.version !== _CIRCUIT_SCHEMA_VERSION) return 0;
        const entries = restored.entries;
        if (!entries || typeof entries !== 'object') return 0;
        let count = 0;
        for (const [d, s] of Object.entries(entries)) {
            if (s && typeof s === 'object'
                && typeof s.failures === 'number'
                && Number.isFinite(s.failures)) {
                circuitBreaker.set(d, s);
                count++;
            }
        }
        return count;
    }

    function recordFailure(domain, errorType = 'DEFAULT') {
        let state = circuitBreaker.get(domain);
        if (!state) {
            state = {
                failures: 0,
                openedAt: 0,
                halfOpen: false,
                halfOpenAttempts: 0,
                lastError: null,
                cooldownMultiplier: 1
            };
            circuitBreaker.set(domain, state);
        }
        state.lastError = errorType;
        state.failures++;
        if (state.failures === 5) state.openedAt = Date.now();
        _schedulePersist();
    }

    function recordSuccess(domain) {
        const state = circuitBreaker.get(domain);
        if (state) {
            if (state.halfOpen) {
                circuitBreaker.delete(domain);
            } else {
                state.failures = Math.max(0, state.failures - 1);
                if (state.failures === 0) circuitBreaker.delete(domain);
            }
            _schedulePersist();
        }
    }

    function reset() {
        circuitBreaker.clear();
        _schedulePersist();
    }

    function getMap() { return circuitBreaker; }

    return {
        circuitBreaker,
        recordFailure,
        recordSuccess,
        reset,
        _restoreFromStorage,
        _flushPersist,
        getMap
    };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 lib/CircuitBreaker.js — eviction-safe state (B11-6 cluster fix #1)\n');

// Group 1: Mutations schedule persist; debounce flushes to storage
console.log('Group 1: Persist write-back via debounce');
{
    installMockChromeStorage();
    const cb = makeCircuitBreaker();

    cb.recordFailure('example.com', 'HTTP_429');
    // Wait for debounce (100ms + buffer)
    await new Promise(r => setTimeout(r, 150));
    const r1 = await chrome.storage.session.get(_CIRCUIT_STORAGE_KEY);
    checkTrue('storage has entry after recordFailure',
        r1[_CIRCUIT_STORAGE_KEY]?.entries?.['example.com']?.failures === 1);

    cb.recordFailure('example.com', 'HTTP_429');
    cb.recordFailure('example.com', 'HTTP_429');
    cb.recordFailure('example.com', 'HTTP_429');
    cb.recordFailure('example.com', 'HTTP_429');
    await new Promise(r => setTimeout(r, 150));
    const r2 = await chrome.storage.session.get(_CIRCUIT_STORAGE_KEY);
    check('storage failures count = 5 after 5 calls',
        r2[_CIRCUIT_STORAGE_KEY].entries['example.com'].failures, 5);
}

// Group 2: Restore reconstructs Map from storage
console.log('\nGroup 2: Restore from storage (eviction recovery)');
{
    installMockChromeStorage();
    const cb1 = makeCircuitBreaker();
    cb1.recordFailure('domain-A.com', 'CAPTCHA');
    cb1.recordFailure('domain-A.com', 'CAPTCHA');
    cb1.recordFailure('domain-B.com', 'HTTP_429');
    await cb1._flushPersist();

    // Simulate eviction: NEW instance reads from same storage
    const cb2 = makeCircuitBreaker();
    const restoredCount = await cb2._restoreFromStorage();
    check('2 domains restored', restoredCount, 2);
    check('domain-A.com failures=2', cb2.getMap().get('domain-A.com').failures, 2);
    check('domain-B.com failures=1', cb2.getMap().get('domain-B.com').failures, 1);
    check('domain-A.com lastError preserved',
        cb2.getMap().get('domain-A.com').lastError, 'CAPTCHA');
}

// Group 3: Schema mismatch rejection
console.log('\nGroup 3: Schema versioning');
{
    installMockChromeStorage();
    // Pre-load incompatible schema
    await chrome.storage.session.set({
        [_CIRCUIT_STORAGE_KEY]: {
            version: 999, // future schema we don't know how to read
            entries: { 'foo.com': { failures: 99 } }
        }
    });
    const cb = makeCircuitBreaker();
    const restoredCount = await cb._restoreFromStorage();
    check('schema mismatch → 0 entries restored', restoredCount, 0);
    check('Map empty after schema rejection', cb.getMap().size, 0);
}

// Group 4: Type-guard reject malformed entries
console.log('\nGroup 4: Type guards on restore');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [_CIRCUIT_STORAGE_KEY]: {
            version: 1,
            entries: {
                'good.com': { failures: 3, lastError: 'X' },
                'malformed-string': 'not-an-object',
                'malformed-failures': { failures: 'string-not-number' },
                'malformed-nan': { failures: NaN },
                'malformed-null': null,
                'good2.com': { failures: 1 }
            }
        }
    });
    const cb = makeCircuitBreaker();
    const restoredCount = await cb._restoreFromStorage();
    check('only valid entries restored', restoredCount, 2);
    checkTrue('good.com restored', cb.getMap().has('good.com'));
    checkTrue('good2.com restored', cb.getMap().has('good2.com'));
    checkFalse('malformed-string skipped', cb.getMap().has('malformed-string'));
    checkFalse('malformed-failures skipped', cb.getMap().has('malformed-failures'));
    checkFalse('malformed-nan skipped', cb.getMap().has('malformed-nan'));
    checkFalse('malformed-null skipped', cb.getMap().has('malformed-null'));
}

// Group 5: recordSuccess / reset persist deletions
console.log('\nGroup 5: Deletion paths persist');
{
    installMockChromeStorage();
    const cb = makeCircuitBreaker();
    cb.recordFailure('foo.com', 'X');
    await cb._flushPersist();
    let r = await chrome.storage.session.get(_CIRCUIT_STORAGE_KEY);
    check('foo.com entry exists pre-success',
        Object.keys(r[_CIRCUIT_STORAGE_KEY].entries), ['foo.com']);

    cb.recordSuccess('foo.com');
    await cb._flushPersist();
    r = await chrome.storage.session.get(_CIRCUIT_STORAGE_KEY);
    check('foo.com removed after success (failures→0→delete)',
        Object.keys(r[_CIRCUIT_STORAGE_KEY].entries), []);

    cb.recordFailure('bar.com', 'X');
    cb.recordFailure('baz.com', 'X');
    cb.reset();
    await cb._flushPersist();
    r = await chrome.storage.session.get(_CIRCUIT_STORAGE_KEY);
    check('reset clears all entries from storage',
        Object.keys(r[_CIRCUIT_STORAGE_KEY].entries), []);
}

// Group 6: Damaging-scenario integration test (the §11.5 motivating case)
console.log('\nGroup 6: §11.5 damaging-scenario coverage');
{
    installMockChromeStorage();

    // Pre-eviction: 50 domains accumulate, all in CAPTCHA cooldown.
    const cb1 = makeCircuitBreaker();
    for (let i = 0; i < 50; i++) {
        const dom = `domain${i}.test`;
        for (let j = 0; j < 5; j++) cb1.recordFailure(dom, 'CAPTCHA');
    }
    await cb1._flushPersist();
    check('pre-eviction: 50 domains in Map', cb1.getMap().size, 50);

    // SW eviction simulated by spawning a NEW CircuitBreaker instance.
    const cb2 = makeCircuitBreaker();
    const restoredCount = await cb2._restoreFromStorage();
    check('post-wake: 50 domains restored', restoredCount, 50);
    check('post-wake: failures preserved per domain',
        cb2.getMap().get('domain0.test').failures, 5);

    // Anti-detection cliff scenario: WITHOUT this fix, all 50 would be
    // re-attempted in burst. WITH the fix, the cooldown state persists.
}

// ─── REPORT ──────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed · ${failed} failed`);
if (failed > 0) process.exit(1);

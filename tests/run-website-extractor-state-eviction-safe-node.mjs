/**
 * background/website-extractor.js — websiteExtractionState eviction-safety
 * (B5-1 fix).
 *
 * Run: node tests/run-website-extractor-state-eviction-safe-node.mjs
 *
 * Scope (B5-1 fix invariants):
 *   • State {isRunning, isPaused, shouldStop} persists in chrome.storage.session
 *   • pause/resume/stop are async and write through to storage
 *   • _stateCache mirror is updated by chrome.storage.onChanged listener
 *   • Eviction recovery (_restoreAndMaybeRespawn):
 *       - isRunning=false at restore → no respawn
 *       - isRunning=true && shouldStop=true → state cleared, no respawn
 *       - isRunning=true && shouldStop=false → respawn scheduled
 *   • _runLoopActive guard prevents double-spawn within the same wake
 *   • Type guards: malformed restored state defaults safely
 *
 * NOT in scope:
 *   • Importing background/website-extractor.js directly (chrome.* + DB deps).
 *   • Worker pool concurrency (covered by adjacent extractMissingWebsites
 *     tests if they ever exist).
 *
 * LAST-SYNCED: 2026-05-10 with background/website-extractor.js:
 *              websiteExtractionStateAPI, _stateCache, _installStateMirror,
 *              _restoreAndMaybeRespawn, _runLoopActive (B5-1 fix).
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

// ─── REPLICATE B5-1 logic inline ──────────────────────────────────────────────

const STATE_DEFAULTS = Object.freeze({
    isRunning: false,
    isPaused: false,
    shouldStop: false
});

/**
 * The bundled installMockChromeStorage in swState.js does not emit
 * chrome.storage.onChanged events. Group 2 needs that signal to verify
 * the mirror listener wiring. We extend the bundled mock locally with an
 * onChanged emitter that fires after every write, mirroring Chrome's
 * real semantics: changes is keyed by storage key with {oldValue,newValue}.
 */
function attachOnChangedToMock() {
    const c = globalThis.chrome;
    if (!c?.storage?.session) return; // mock not installed
    const listeners = [];
    c.storage.onChanged = {
        addListener: (fn) => { listeners.push(fn); },
        removeListener: (fn) => {
            const i = listeners.indexOf(fn);
            if (i >= 0) listeners.splice(i, 1);
        }
    };
    const sess = c.storage.session;
    const origSet = sess.set;
    const origRemove = sess.remove;
    const origClear = sess.clear;
    sess.set = async (obj) => {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
            const before = await sess.get(k);
            changes[k] = { oldValue: before[k], newValue: v };
        }
        await origSet(obj);
        for (const fn of listeners) fn(changes, 'session');
    };
    sess.remove = async (k) => {
        const keys = typeof k === 'string' ? [k] : (Array.isArray(k) ? k : []);
        const changes = {};
        for (const key of keys) {
            const before = await sess.get(key);
            if (before[key] !== undefined) {
                changes[key] = { oldValue: before[key], newValue: undefined };
            }
        }
        await origRemove(k);
        if (Object.keys(changes).length) {
            for (const fn of listeners) fn(changes, 'session');
        }
    };
    sess.clear = async () => {
        const all = await sess.get(null);
        const changes = {};
        for (const [k, v] of Object.entries(all)) {
            changes[k] = { oldValue: v, newValue: undefined };
        }
        await origClear();
        if (Object.keys(changes).length) {
            for (const fn of listeners) fn(changes, 'session');
        }
    };
}

function makeWebsiteExtractor() {
    const api = createSessionState('website_extraction.state', { ...STATE_DEFAULTS });

    let stateCache = { ...STATE_DEFAULTS };
    let respawnCalled = false;
    let runLoopActive = false;

    // Install mirror listener (replicates _installStateMirror)
    if (typeof globalThis.chrome?.storage?.onChanged?.addListener === 'function') {
        globalThis.chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'session') return;
            const change = changes['website_extraction.state'];
            if (!change) return;
            if (change.newValue && typeof change.newValue === 'object') {
                stateCache = {
                    isRunning: !!change.newValue.isRunning,
                    isPaused: !!change.newValue.isPaused,
                    shouldStop: !!change.newValue.shouldStop
                };
            } else {
                stateCache = { ...STATE_DEFAULTS };
            }
        });
    }

    async function pauseWebsiteExtraction() {
        const s = await api.get();
        if (s.isRunning) {
            await api.patch({ isPaused: true });
            stateCache.isPaused = true;
            return { status: 'paused' };
        }
        return { status: 'not_running' };
    }

    async function resumeWebsiteExtraction() {
        const s = await api.get();
        if (s.isPaused) {
            await api.patch({ isPaused: false });
            stateCache.isPaused = false;
            return { status: 'resumed' };
        }
        return { status: 'not_paused' };
    }

    async function stopWebsiteExtraction() {
        await api.patch({ shouldStop: true, isPaused: false });
        stateCache.shouldStop = true;
        stateCache.isPaused = false;
        return { status: 'stopped' };
    }

    async function _restoreAndMaybeRespawn(extractFn) {
        const restored = await api.get();
        stateCache = {
            isRunning: !!restored.isRunning,
            isPaused: !!restored.isPaused,
            shouldStop: !!restored.shouldStop
        };
        if (!restored.isRunning) return;
        if (restored.shouldStop) {
            await api.set({ ...STATE_DEFAULTS });
            stateCache = { ...STATE_DEFAULTS };
            return;
        }
        // Synchronously schedule respawn (queueMicrotask in real code; here we run inline)
        if (runLoopActive) return;
        runLoopActive = true;
        respawnCalled = true;
        Promise.resolve()
            .then(() => extractFn ? extractFn() : null)
            .finally(() => { runLoopActive = false; });
    }

    return {
        api,
        getStateCache: () => ({ ...stateCache }),
        getRespawnCalled: () => respawnCalled,
        resetRespawnFlag: () => { respawnCalled = false; },
        pauseWebsiteExtraction,
        resumeWebsiteExtraction,
        stopWebsiteExtraction,
        _restoreAndMaybeRespawn
    };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 website-extractor.js — eviction-safe state (B5-1 fix)\n');

// Group 1: Storage write-through on pause/resume/stop
console.log('Group 1: Storage write-through');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    // Initially not running → pause is no-op
    const r1 = await ex.pauseWebsiteExtraction();
    check('pause when not running → not_running', r1, { status: 'not_running' });

    // Force isRunning=true via storage
    await ex.api.set({ isRunning: true, isPaused: false, shouldStop: false });

    const r2 = await ex.pauseWebsiteExtraction();
    check('pause when running → paused', r2, { status: 'paused' });
    const s2 = await ex.api.get();
    check('storage isPaused=true after pause', s2.isPaused, true);

    const r3 = await ex.resumeWebsiteExtraction();
    check('resume when paused → resumed', r3, { status: 'resumed' });
    const s3 = await ex.api.get();
    check('storage isPaused=false after resume', s3.isPaused, false);

    const r4 = await ex.stopWebsiteExtraction();
    check('stop → stopped', r4, { status: 'stopped' });
    const s4 = await ex.api.get();
    check('storage shouldStop=true after stop', s4.shouldStop, true);
    check('storage isPaused=false after stop (cleared)', s4.isPaused, false);
}

// Group 2: _stateCache mirror updated via onChanged
console.log('\nGroup 2: _stateCache mirror sync via onChanged');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    // Direct write to storage (simulating another SW context updating)
    await ex.api.set({ isRunning: true, isPaused: false, shouldStop: false });
    // Wait one microtask for onChanged listener
    await new Promise(r => setTimeout(r, 0));
    check('mirror isRunning=true after direct storage write', ex.getStateCache().isRunning, true);

    await ex.api.patch({ shouldStop: true });
    await new Promise(r => setTimeout(r, 0));
    check('mirror shouldStop=true after patch', ex.getStateCache().shouldStop, true);
}

// Group 3: Eviction recovery — isRunning=false → no respawn
console.log('\nGroup 3: Eviction recovery (idle state)');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    // No prior state in storage
    await ex._restoreAndMaybeRespawn(() => Promise.resolve());
    checkFalse('no respawn when no state in storage', ex.getRespawnCalled());

    // Explicit isRunning=false
    await ex.api.set({ isRunning: false, isPaused: false, shouldStop: false });
    await ex._restoreAndMaybeRespawn(() => Promise.resolve());
    checkFalse('no respawn when isRunning=false', ex.getRespawnCalled());
}

// Group 4: Eviction recovery — shouldStop=true → cleared, no respawn
console.log('\nGroup 4: Eviction recovery (stop pre-eviction)');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    // Pre-eviction: user pressed Stop
    await ex.api.set({ isRunning: true, isPaused: false, shouldStop: true });
    await ex._restoreAndMaybeRespawn(() => Promise.resolve());
    checkFalse('no respawn when shouldStop=true', ex.getRespawnCalled());
    const s = await ex.api.get();
    check('state cleared after stop-restore', s, { ...STATE_DEFAULTS });
}

// Group 5: Eviction recovery — isRunning=true → respawn scheduled
console.log('\nGroup 5: Eviction recovery (active extraction)');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    let extractCallCount = 0;
    const fakeExtract = () => { extractCallCount++; return Promise.resolve(); };

    await ex.api.set({ isRunning: true, isPaused: false, shouldStop: false });
    await ex._restoreAndMaybeRespawn(fakeExtract);
    checkTrue('respawn called when isRunning=true', ex.getRespawnCalled());
    // Allow microtask to flush
    await new Promise(r => setTimeout(r, 0));
    check('extractMissingWebsites called exactly once', extractCallCount, 1);
}

// Group 6: _runLoopActive guard against double-spawn
console.log('\nGroup 6: Double-spawn guard');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    let extractCallCount = 0;
    // Long-running fake to force runLoopActive=true during second restore
    const slowExtract = () => new Promise(r => setTimeout(() => { extractCallCount++; r(); }, 30));

    await ex.api.set({ isRunning: true, isPaused: false, shouldStop: false });
    await ex._restoreAndMaybeRespawn(slowExtract);
    // Second restore while first is still in flight
    ex.resetRespawnFlag();
    await ex._restoreAndMaybeRespawn(slowExtract);
    checkFalse('respawn flag reset and not re-set during in-flight run', ex.getRespawnCalled());
    // Wait for slowExtract to finish
    await new Promise(r => setTimeout(r, 60));
    check('extract called only once (no double-spawn)', extractCallCount, 1);
}

// Group 7: Type-coerced restore (defensive against storage corruption)
console.log('\nGroup 7: Type-coerced restore');
{
    installMockChromeStorage();
    attachOnChangedToMock();
    const ex = makeWebsiteExtractor();

    // Storage has truthy but non-boolean values
    await ex.api.set({ isRunning: 1, isPaused: 'yes', shouldStop: null });
    await ex._restoreAndMaybeRespawn(() => Promise.resolve());
    const cache = ex.getStateCache();
    check('isRunning coerced to boolean true', cache.isRunning, true);
    check('isPaused coerced to boolean true', cache.isPaused, true);
    check('shouldStop coerced to boolean false (null)', cache.shouldStop, false);
}

// ─── REPORT ──────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed · ${failed} failed`);
if (failed > 0) process.exit(1);

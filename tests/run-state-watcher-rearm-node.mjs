/**
 * B2-1 audit — periodic re-arm of MAIN-world state watcher.
 *
 * Run: node tests/run-state-watcher-rearm-node.mjs
 *
 * Pre-fix: maps-state-watcher.js caps polling at MAX_POLL_MS = 5min.
 * After 5 min, setInterval is cleared and watcher goes silent. The
 * watcher only re-arms via `gmp:state-map-request` postMessage which
 * was sent ONCE at observer start → state map went stale, dependent
 * enrichment missed businesses arrived >5 min after scrape start.
 *
 * Fix (observer.js): every 4 min (50 % below MAX_POLL_MS), post a
 * fresh `gmp:state-map-request` so watcher's `pollStartedAt` is always
 * reset before timeout.
 *
 * Scope:
 *   • Static source: observer.js _setupStateMapListener arms
 *     _stateRearmTimer with 4-min interval.
 *   • Static source: _teardownStateMapListener clears _stateRearmTimer.
 *   • Static source: timer creation is null-checked (no leak on double
 *     setup).
 *   • Static source: timer callback null-checks _stateMessageListener
 *     (no-op if leaked timer fires post-teardown).
 *   • Pure logic: timer fires every 4 min; resets watcher's
 *     pollStartedAt so MAX_POLL_MS deadline is always pushed forward.
 *   • Pure logic: teardown stops timer mid-flight; subsequent fire
 *     is a no-op.
 *
 * NOT in scope:
 *   • Importing observer.js (depends on chrome.runtime, DOM, logger).
 *     We replicate the timer + watcher pollStartedAt semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with content/gmb/observer.js _setupStateMapListener
 *   (~line 233) and _teardownStateMapListener (~line 282).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── STATIC: content/gmb/observer.js ──────────────────────────────────────
console.log('\n━━━ Static: content/gmb/observer.js ━━━');
const observerSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');

// (1) Re-arm interval is set up
checkTrue('STATE_REARM_MS constant defined',
    /const\s+STATE_REARM_MS\s*=\s*4\s*\*\s*60\s*\*\s*1000/.test(observerSrc),
    'must be 4 minutes (50 % below MAX_POLL_MS=5min)');
checkTrue('_stateRearmTimer assigned via setInterval',
    /this\._stateRearmTimer\s*=\s*setInterval\(/.test(observerSrc));
checkTrue('Interval posts gmp:state-map-request',
    /window\.postMessage\(\{\s*type:\s*['"]gmp:state-map-request['"]/.test(observerSrc));

// (2) Null-check before setInterval (no leak on double setup)
checkTrue('Timer creation guarded by !this._stateRearmTimer',
    /if\s*\(!this\._stateRearmTimer\)/.test(observerSrc),
    'pre-create check prevents leaking interval if setup runs twice');

// (3) Inside callback: guard on _stateMessageListener for post-teardown safety
const intervalCallbackBlock = observerSrc.match(
    /this\._stateRearmTimer\s*=\s*setInterval\(\(\)\s*=>\s*\{([\s\S]*?)\},\s*STATE_REARM_MS\)/
);
checkTrue('interval callback block extracted', !!intervalCallbackBlock);
if (intervalCallbackBlock) {
    const cb = intervalCallbackBlock[1];
    checkTrue('callback null-checks _stateMessageListener',
        /if\s*\(!this\._stateMessageListener\)\s*return/.test(cb),
        'leaked timer post-teardown must silently no-op');
}

// (4) Teardown clears the timer
const teardownMatch = observerSrc.match(/_teardownStateMapListener\(\)\s*\{([\s\S]*?)\n    \}/);
checkTrue('_teardownStateMapListener body extracted', !!teardownMatch);
if (teardownMatch) {
    const td = teardownMatch[1];
    checkTrue('teardown clears _stateRearmTimer',
        /clearInterval\(this\._stateRearmTimer\)/.test(td) ||
        /this\._stateRearmTimer.*?clearInterval/.test(td),
        'must clearInterval to prevent leaked timer');
    checkTrue('teardown nulls _stateRearmTimer = null',
        /this\._stateRearmTimer\s*=\s*null/.test(td));
    checkTrue('teardown null-guards before clearing',
        /if\s*\(this\._stateRearmTimer\)/.test(td));
}

// (5) Comment lineage
checkTrue('B2-1 FIX comment present',
    /B2-1 FIX/.test(observerSrc));

// ─── PURE LOGIC: re-arm semantics simulating watcher pollStartedAt ────────
console.log('\n━━━ Pure logic: re-arm prevents MAX_POLL_MS expiry ━━━');

// Mirror watcher behavior: pollStartedAt resets on each request, polling
// stops when (now - pollStartedAt) > MAX_POLL_MS.
function makeWatcher(MAX_POLL_MS) {
    const w = {
        pollStartedAt: 0,
        polling: false,
        receivedRequests: [],
    };
    w.startNow = (now) => {
        w.pollStartedAt = now;
        w.polling = true;
    };
    w.tick = (now) => {
        // emulate the cap check from maps-state-watcher.js:542
        if (w.polling && (now - w.pollStartedAt) > MAX_POLL_MS) {
            w.polling = false;
        }
    };
    w.receiveRequest = (now) => {
        w.receivedRequests.push(now);
        w.pollStartedAt = now;
        w.polling = true;
    };
    return w;
}

// Test 1: without re-arm — polling dies at MAX_POLL_MS
{
    const MAX = 5 * 60 * 1000; // 5 min
    const w = makeWatcher(MAX);
    w.startNow(0);
    w.tick(MAX - 1000);
    checkTrue('without re-arm: polling alive at 4min59s', w.polling);
    w.tick(MAX + 1000);
    checkTrue('without re-arm: polling DEAD at 5min1s', !w.polling);
}

// Test 2: with re-arm at 4min — polling stays alive past 5min
{
    const MAX = 5 * 60 * 1000;
    const REARM = 4 * 60 * 1000;
    const w = makeWatcher(MAX);
    w.startNow(0);
    // first re-arm at t=4min
    w.receiveRequest(REARM);
    w.tick(MAX + 1000); // would have died without re-arm
    checkTrue('with re-arm: still polling past original deadline', w.polling);
    // second re-arm at t=8min (4+4)
    w.receiveRequest(2 * REARM);
    w.tick(MAX * 2 + 1000); // 10min01s
    checkTrue('with re-arm: still polling at 10min01s', w.polling);
}

// Test 3: re-arm cadence within deadline window
{
    const MAX = 5 * 60 * 1000;
    const REARM = 4 * 60 * 1000;
    const w = makeWatcher(MAX);
    w.startNow(0);
    // Simulate 30 minutes with re-arm every 4 min
    for (let t = REARM; t <= 30 * 60 * 1000; t += REARM) {
        w.receiveRequest(t);
        w.tick(t + 1);
    }
    checkTrue('30min run with re-arm: still polling', w.polling);
    check('expected re-arm count over 30min',
        w.receivedRequests.length, Math.floor(30 / 4));
}

// ─── PURE LOGIC: teardown stops timer mid-flight ──────────────────────────
console.log('\n━━━ Pure logic: teardown stops timer ━━━');

function makeFakeIntervalApi() {
    const intervals = new Map();
    let nextId = 1;
    const fired = [];
    const setFakeInterval = (fn, ms) => {
        const id = nextId++;
        intervals.set(id, { fn, ms, cleared: false, fires: 0 });
        return id;
    };
    const clearFakeInterval = (id) => {
        if (intervals.has(id)) {
            intervals.get(id).cleared = true;
        }
    };
    const fireOne = (id) => {
        const e = intervals.get(id);
        if (e && !e.cleared) {
            e.fn();
            e.fires++;
            fired.push(id);
        }
    };
    return { setFakeInterval, clearFakeInterval, fireOne, intervals, fired };
}

function fakeSetup(observerState, harness) {
    if (!observerState._stateRearmTimer) {
        observerState._stateRearmTimer = harness.setFakeInterval(() => {
            if (!observerState._stateMessageListener) return;
            observerState.requestsPosted++;
        }, 240000);
    }
    observerState._stateMessageListener = () => { };
}

function fakeTeardown(observerState, harness) {
    if (observerState._stateMessageListener) {
        observerState._stateMessageListener = null;
    }
    if (observerState._stateRearmTimer) {
        harness.clearFakeInterval(observerState._stateRearmTimer);
        observerState._stateRearmTimer = null;
    }
}

// Test 4: setup arms timer; teardown clears it
{
    const obs = { _stateRearmTimer: null, _stateMessageListener: null, requestsPosted: 0 };
    const harness = makeFakeIntervalApi();
    fakeSetup(obs, harness);
    checkTrue('setup armed timer', obs._stateRearmTimer !== null);
    fakeTeardown(obs, harness);
    check('teardown nulled timer ref', obs._stateRearmTimer, null);
    checkTrue('underlying interval marked cleared',
        [...harness.intervals.values()][0].cleared);
}

// Test 5: leaked timer post-teardown silently no-ops (guard)
{
    const obs = { _stateRearmTimer: null, _stateMessageListener: null, requestsPosted: 0 };
    const harness = makeFakeIntervalApi();
    fakeSetup(obs, harness);
    const id = obs._stateRearmTimer;
    // Fire once normally — should post
    harness.fireOne(id);
    check('timer fires before teardown', obs.requestsPosted, 1);

    // Now teardown
    fakeTeardown(obs, harness);
    // Even if a leaked timer somehow fires, the guard makes it no-op
    // We bypass cleared flag to simulate the leaked-timer scenario:
    [...harness.intervals.values()][0].cleared = false;
    harness.fireOne(id);
    check('leaked timer post-teardown does NOT post', obs.requestsPosted, 1);
}

// Test 6: double setup doesn't leak (null-check)
{
    const obs = { _stateRearmTimer: null, _stateMessageListener: null, requestsPosted: 0 };
    const harness = makeFakeIntervalApi();
    fakeSetup(obs, harness);
    const firstId = obs._stateRearmTimer;
    fakeSetup(obs, harness); // second call
    check('no leaked second timer (same id)', obs._stateRearmTimer, firstId);
    check('only one interval registered', harness.intervals.size, 1);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

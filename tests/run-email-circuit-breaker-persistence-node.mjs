/**
 * background/email-scraper-v2.js — circuit breaker persistence tests (B4-2 fix).
 *
 * Run: node tests/run-email-circuit-breaker-persistence-node.mjs
 *
 * Scope (B4-2 fix invariants):
 *   • State persisted via chrome.storage.session (eviction-safe)
 *   • Eviction recovery: failure count survives module reload
 *   • Circuit opens after CIRCUIT_OPEN_THRESHOLD failures
 *   • Half-open: cooldown elapsed → allow CIRCUIT_HALF_OPEN_ATTEMPTS
 *   • Success in half-open closes circuit
 *   • Failure in half-open re-opens circuit
 *   • Stale entries (>1h) evicted on next write
 *   • Adaptive cooldown by error type
 *
 * NOT in scope:
 *   • Importing background/email-scraper-v2.js directly (chrome.* deps).
 *     Pattern is replicated inline. LAST-SYNCED tag tracks drift.
 *
 * LAST-SYNCED: 2026-05-10 with background/email-scraper-v2.js:isCircuitOpen,
 *              recordCircuitSuccess, recordCircuitFailure, _evictStaleCircuitEntries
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

// ─── REPLICATE B4-2 logic inline ──────────────────────────────────────────────

const CIRCUIT_OPEN_THRESHOLD = 5;
const CIRCUIT_HALF_OPEN_ATTEMPTS = 2;
const CIRCUIT_BREAKER_MAX_AGE_MS = 3600000;

const ADAPTIVE_COOLDOWNS = {
    'CLOUDFLARE_PROTECTED': 300000,
    'HTTP_429': 60000,
    'TIMEOUT': 15000,
    'DEFAULT': 180000
};

function getCooldownForError(errorType) {
    if (!errorType) return ADAPTIVE_COOLDOWNS.DEFAULT;
    const u = errorType.toUpperCase();
    if (u.includes('CLOUDFLARE')) return ADAPTIVE_COOLDOWNS.CLOUDFLARE_PROTECTED;
    if (u.includes('429')) return ADAPTIVE_COOLDOWNS.HTTP_429;
    if (u.includes('TIMEOUT')) return ADAPTIVE_COOLDOWNS.TIMEOUT;
    return ADAPTIVE_COOLDOWNS.DEFAULT;
}

function _evictStaleCircuitEntries(map) {
    const now = Date.now();
    const cleaned = {};
    let evicted = 0;
    for (const [domain, state] of Object.entries(map)) {
        const ts = (state && (state.openedAt || state.updatedAt)) || 0;
        if (ts && (now - ts) > CIRCUIT_BREAKER_MAX_AGE_MS) { evicted++; continue; }
        cleaned[domain] = state;
    }
    return { cleaned, evicted };
}

function makeBreaker() {
    const _state = createSessionState('email_circuit_breaker.v1', {});

    async function isCircuitOpen(domain) {
        const all = await _state.get();
        const state = all[domain];
        if (!state) return false;
        const now = Date.now();
        const elapsed = now - (state.openedAt || 0);
        const cooldownMs = getCooldownForError(state.lastError);
        if (elapsed >= cooldownMs) {
            let mutated = false;
            if (!state.halfOpen) {
                state.halfOpen = true;
                state.halfOpenAttempts = 0;
                state.updatedAt = now;
                mutated = true;
            }
            if (state.halfOpenAttempts < CIRCUIT_HALF_OPEN_ATTEMPTS) {
                state.halfOpenAttempts++;
                state.updatedAt = now;
                mutated = true;
                if (mutated) { all[domain] = state; await _state.set(all); }
                return false;
            }
            if (mutated) { all[domain] = state; await _state.set(all); }
            return true;
        }
        return (state.failures || 0) >= CIRCUIT_OPEN_THRESHOLD;
    }

    async function recordCircuitSuccess(domain) {
        const all = await _state.get();
        const state = all[domain];
        if (!state) return;
        if (state.halfOpen) {
            delete all[domain];
        } else {
            state.failures = Math.max(0, (state.failures || 0) - 1);
            state.updatedAt = Date.now();
            if (state.failures === 0) delete all[domain]; else all[domain] = state;
        }
        await _state.set(all);
    }

    async function recordCircuitFailure(domain, errorType = 'DEFAULT') {
        let all = await _state.get();
        const { cleaned, evicted } = _evictStaleCircuitEntries(all);
        if (evicted > 0) all = cleaned;
        let state = all[domain] || { failures: 0, openedAt: 0, halfOpen: false, halfOpenAttempts: 0, lastError: null, updatedAt: Date.now() };
        state.lastError = errorType;
        state.updatedAt = Date.now();
        if (state.halfOpen) {
            state.halfOpen = false;
            state.failures = CIRCUIT_OPEN_THRESHOLD;
            state.openedAt = Date.now();
            all[domain] = state;
            await _state.set(all);
            return;
        }
        state.failures = (state.failures || 0) + 1;
        if (state.failures === CIRCUIT_OPEN_THRESHOLD) {
            state.openedAt = Date.now();
        }
        all[domain] = state;
        await _state.set(all);
    }

    return { _state, isCircuitOpen, recordCircuitSuccess, recordCircuitFailure };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 email-scraper-v2.js — circuit breaker persistence (B4-2 fix)\n');

// Group 1: Failures accumulate, circuit opens at threshold
console.log('Group 1: Circuit opens after threshold');
{
    installMockChromeStorage();
    const b = makeBreaker();
    for (let i = 0; i < 4; i++) await b.recordCircuitFailure('example.com');
    checkTrue('4 failures: circuit not yet open', !(await b.isCircuitOpen('example.com')));
    await b.recordCircuitFailure('example.com');
    checkTrue('5 failures: circuit OPEN', await b.isCircuitOpen('example.com'));
}

// Group 2: Eviction recovery (CORE INVARIANT)
console.log('\nGroup 2: Eviction recovery (CORE INVARIANT)');
{
    installMockChromeStorage();
    const b1 = makeBreaker();
    for (let i = 0; i < 3; i++) await b1.recordCircuitFailure('domain.io');

    // Simulate SW eviction: fresh breaker instance, storage retains
    const b2 = makeBreaker();
    const state = await b2._state.get();
    check('failures persisted across instance', state['domain.io']?.failures, 3);

    await b2.recordCircuitFailure('domain.io');
    await b2.recordCircuitFailure('domain.io');
    checkTrue('circuit opens after total 5 failures (3 pre-evict + 2 post)', await b2.isCircuitOpen('domain.io'));
}

// Group 3: Adaptive cooldown by error type
console.log('\nGroup 3: Adaptive cooldown');
{
    installMockChromeStorage();
    const b = makeBreaker();
    for (let i = 0; i < 5; i++) await b.recordCircuitFailure('cloudflare.test', 'CLOUDFLARE_PROTECTED');
    checkTrue('CF circuit opened', await b.isCircuitOpen('cloudflare.test'));
    const state = (await b._state.get())['cloudflare.test'];
    check('lastError stored', state.lastError, 'CLOUDFLARE_PROTECTED');
}

// Group 4: Success reduces failures
console.log('\nGroup 4: Success reduces failure count');
{
    installMockChromeStorage();
    const b = makeBreaker();
    for (let i = 0; i < 3; i++) await b.recordCircuitFailure('site.com');
    let state = (await b._state.get())['site.com'];
    check('3 failures pre-success', state.failures, 3);
    await b.recordCircuitSuccess('site.com');
    state = (await b._state.get())['site.com'];
    check('2 failures post-success', state.failures, 2);
}

// Group 5: Stale entry eviction
console.log('\nGroup 5: Stale entry eviction (>1h)');
{
    installMockChromeStorage();
    const b = makeBreaker();
    // Inject a stale entry (1h+1min ago)
    const stale = { failures: 3, openedAt: Date.now() - 61 * 60 * 1000, halfOpen: false, halfOpenAttempts: 0, lastError: 'OLD', updatedAt: Date.now() - 61 * 60 * 1000 };
    const fresh = { failures: 1, openedAt: 0, halfOpen: false, halfOpenAttempts: 0, lastError: 'RECENT', updatedAt: Date.now() };
    await b._state.set({ 'stale.com': stale, 'fresh.com': fresh });

    // Trigger eviction via recordCircuitFailure on a different domain
    await b.recordCircuitFailure('trigger.com');
    const all = await b._state.get();
    checkTrue('stale entry evicted', all['stale.com'] === undefined);
    checkTrue('fresh entry retained', all['fresh.com'] !== undefined);
    checkTrue('trigger entry created', all['trigger.com']?.failures === 1);
}

// Group 6: Half-open state transition
console.log('\nGroup 6: Half-open state transition');
{
    installMockChromeStorage();
    const b = makeBreaker();
    // Manually plant a state with cooldown elapsed
    await b._state.set({
        'open.com': {
            failures: CIRCUIT_OPEN_THRESHOLD,
            openedAt: Date.now() - getCooldownForError('TIMEOUT') - 1000,  // expired
            halfOpen: false,
            halfOpenAttempts: 0,
            lastError: 'TIMEOUT',
            updatedAt: Date.now() - 1000
        }
    });

    // First check: enters half-open, allows attempt
    const blocked1 = await b.isCircuitOpen('open.com');
    checkTrue('1st check: allows attempt (half-open)', blocked1 === false);

    // Second check: still in half-open, allows
    const blocked2 = await b.isCircuitOpen('open.com');
    checkTrue('2nd check: allows attempt (still half-open)', blocked2 === false);

    // Third check: exceeds half-open budget
    const blocked3 = await b.isCircuitOpen('open.com');
    checkTrue('3rd check: blocks (half-open exceeded)', blocked3 === true);
}

// Group 7: Success in half-open closes circuit
console.log('\nGroup 7: Half-open success closes circuit');
{
    installMockChromeStorage();
    const b = makeBreaker();
    await b._state.set({
        'recover.com': {
            failures: CIRCUIT_OPEN_THRESHOLD, openedAt: Date.now() - 200000, halfOpen: true, halfOpenAttempts: 1,
            lastError: 'TIMEOUT', updatedAt: Date.now() - 100
        }
    });
    await b.recordCircuitSuccess('recover.com');
    const all = await b._state.get();
    checkTrue('domain entry deleted on half-open success', all['recover.com'] === undefined);
}

// Group 8: Failure in half-open re-opens circuit
console.log('\nGroup 8: Half-open failure re-opens');
{
    installMockChromeStorage();
    const b = makeBreaker();
    await b._state.set({
        'reopen.com': {
            failures: 1, openedAt: Date.now() - 200000, halfOpen: true, halfOpenAttempts: 1,
            lastError: 'HTTP_429', updatedAt: Date.now() - 100
        }
    });
    await b.recordCircuitFailure('reopen.com', 'HTTP_429');
    const state = (await b._state.get())['reopen.com'];
    check('failures reset to threshold', state.failures, CIRCUIT_OPEN_THRESHOLD);
    checkTrue('halfOpen back to false', state.halfOpen === false);
    checkTrue('openedAt updated', state.openedAt > Date.now() - 5000);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

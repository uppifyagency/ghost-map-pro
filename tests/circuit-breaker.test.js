/**
 * Step 02-04: M8-BUG5 - CircuitBreaker half-open exhaustion
 *
 * GIVEN a circuit is in half-open state AND both test attempts fail
 * WHEN the half-open attempts are exhausted
 * THEN the circuit transitions back to open state with an extended cooldown period
 * AND the circuit automatically retries after the extended cooldown
 * AND no domain remains permanently blocked until the 1-hour eviction
 *
 * Run with: node tests/circuit-breaker.test.js
 */

// =============================================================================
// INLINE COPY OF PRODUCTION CODE (for isolated testing)
// =============================================================================

const CIRCUIT_OPEN_THRESHOLD = 5;
const CIRCUIT_HALF_OPEN_ATTEMPTS = 2;
const CIRCUIT_MAX_AGE_MS = 3600000;
const MAX_ENTRIES = 1000;

const ADAPTIVE_COOLDOWNS = {
    'CLOUDFLARE_PROTECTED': 300000,
    'CAPTCHA': 300000,
    'HTTP_429': 60000,
    'HTTP_403': 120000,
    'HTTP_503': 30000,
    'TIMEOUT': 15000,
    'EMPTY_HTML': 30000,
    'CONNECTION_ERROR': 20000,
    'DEFAULT': 180000
};

const circuitBreaker = new Map();

function getCooldownForError(errorType) {
    if (!errorType) return ADAPTIVE_COOLDOWNS.DEFAULT;
    const upperError = errorType.toUpperCase();
    if (upperError.includes('CLOUDFLARE')) return ADAPTIVE_COOLDOWNS.CLOUDFLARE_PROTECTED;
    if (upperError.includes('CAPTCHA')) return ADAPTIVE_COOLDOWNS.CAPTCHA;
    if (upperError.includes('429')) return ADAPTIVE_COOLDOWNS.HTTP_429;
    if (upperError.includes('403')) return ADAPTIVE_COOLDOWNS.HTTP_403;
    if (upperError.includes('503')) return ADAPTIVE_COOLDOWNS.HTTP_503;
    if (upperError.includes('TIMEOUT')) return ADAPTIVE_COOLDOWNS.TIMEOUT;
    if (upperError.includes('EMPTY')) return ADAPTIVE_COOLDOWNS.EMPTY_HTML;
    if (upperError.includes('CONNECTION') || upperError.includes('NETWORK')) {
        return ADAPTIVE_COOLDOWNS.CONNECTION_ERROR;
    }
    return ADAPTIVE_COOLDOWNS.DEFAULT;
}

function isCircuitOpen(domain) {
    const state = circuitBreaker.get(domain);
    if (!state) return false;

    // Forensic #14 (2026-06-11): mirror the real lib/CircuitBreaker.js guard so
    // this replica doesn't encode the pre-fix bug. The half-open/cooldown
    // machinery applies ONLY to a circuit that actually OPENED (failures
    // reached threshold → openedAt stamped); a sub-threshold entry (openedAt=0)
    // must read closed, not get dragged into half-open accounting and escalated.
    if (!state.openedAt || (state.failures || 0) < CIRCUIT_OPEN_THRESHOLD) {
        return false;
    }

    const now = Date.now();
    const elapsed = now - state.openedAt;
    const baseCooldownMs = getCooldownForError(state.lastError);
    const cooldownMs = baseCooldownMs * (state.cooldownMultiplier || 1);

    if (elapsed >= cooldownMs) {
        if (!state.halfOpen) {
            state.halfOpen = true;
            state.halfOpenAttempts = 0;
        }
        if (state.halfOpenAttempts < CIRCUIT_HALF_OPEN_ATTEMPTS) {
            state.halfOpenAttempts++;
            return false;
        }
        // Half-open attempts exhausted: transition back to open with extended cooldown
        state.halfOpen = false;
        state.halfOpenAttempts = 0;
        state.failures = CIRCUIT_OPEN_THRESHOLD;
        state.cooldownMultiplier = Math.min((state.cooldownMultiplier || 1) * 2, 16);
        state.openedAt = now;
        return true;
    }

    return state.failures >= CIRCUIT_OPEN_THRESHOLD;
}

function getRemainingCooldown(domain) {
    const state = circuitBreaker.get(domain);
    if (!state || state.failures < CIRCUIT_OPEN_THRESHOLD) return 0;
    const baseCooldownMs = getCooldownForError(state.lastError);
    const cooldownMs = baseCooldownMs * (state.cooldownMultiplier || 1);
    const elapsed = Date.now() - state.openedAt;
    return Math.max(0, cooldownMs - elapsed);
}

function recordSuccess(domain) {
    const state = circuitBreaker.get(domain);
    if (state) {
        if (state.halfOpen) {
            circuitBreaker.delete(domain);
        } else {
            state.failures = Math.max(0, state.failures - 1);
            if (state.failures === 0) {
                circuitBreaker.delete(domain);
            }
        }
    }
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

    if (state.halfOpen) {
        state.halfOpen = false;
        state.halfOpenAttempts = 0;
        state.failures = CIRCUIT_OPEN_THRESHOLD;
        state.cooldownMultiplier = Math.min((state.cooldownMultiplier || 1) * 2, 16);
        state.openedAt = Date.now();
        return;
    }

    state.failures++;

    if (state.failures === CIRCUIT_OPEN_THRESHOLD) {
        state.openedAt = Date.now();
    }
}

function reset() {
    circuitBreaker.clear();
}

// =============================================================================
// TEST INFRASTRUCTURE
// =============================================================================

console.log('===================================================================');
console.log('  Step 02-04: Half-Open Exhaustion Extended Cooldown');
console.log('===================================================================');
console.log('');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`PASS: ${name}`);
    } catch (error) {
        failed++;
        console.log(`FAIL: ${name}`);
        console.log(`   Error: ${error.message}`);
    }
}

function assertEqual(actual, expected, msg = '') {
    if (actual !== expected) {
        throw new Error(`Expected ${expected}, got ${actual}. ${msg}`);
    }
}

function assertTrue(condition, msg = '') {
    if (!condition) {
        throw new Error(`Expected true, got false. ${msg}`);
    }
}

function assertFalse(condition, msg = '') {
    if (condition) {
        throw new Error(`Expected false, got true. ${msg}`);
    }
}

// =============================================================================
// ACCEPTANCE TEST: half-open exhaustion triggers extended cooldown not permanent block
// =============================================================================

console.log('\nScenario: half-open exhaustion triggers extended cooldown not permanent block\n');

test('ACCEPTANCE: full cycle - closed > open > half-open > both attempts fail > open with extended cooldown > retries after extended cooldown', () => {
    reset();
    const domain = 'transient-fail.com';
    const errorType = 'TIMEOUT'; // 15s cooldown
    const baseCooldown = getCooldownForError(errorType); // 15000ms

    // Step 1: CLOSED -> OPEN (5 failures)
    for (let i = 0; i < CIRCUIT_OPEN_THRESHOLD; i++) {
        recordFailure(domain, errorType);
    }
    assertTrue(isCircuitOpen(domain), 'Circuit should be open after threshold failures');

    // Step 2: OPEN -> HALF-OPEN (simulate cooldown expiry)
    const state = circuitBreaker.get(domain);
    state.openedAt = Date.now() - (baseCooldown + 1000); // cooldown expired

    // Step 3: HALF-OPEN - consume both test attempts via isCircuitOpen
    assertFalse(isCircuitOpen(domain), 'First half-open attempt should be allowed');
    // Simulate: first attempt was made and failed
    recordFailure(domain, errorType);

    // After failure in half-open, circuit re-opens with 2x cooldown.
    // The cooldownMultiplier is now 2, so we need 2x baseCooldown to expire.
    const firstExtended = baseCooldown * 2; // 30000ms
    state.openedAt = Date.now() - (firstExtended + 1000);

    assertFalse(isCircuitOpen(domain), 'Second half-open attempt should be allowed');
    // Simulate: second attempt also failed
    recordFailure(domain, errorType);

    // Step 4: After SECOND half-open failure, cooldownMultiplier doubles again to 4x.
    const secondExtended = baseCooldown * 4; // 60000ms for TIMEOUT

    // Verify we are NOT permanently blocked: after extended cooldown, should retry
    const stateAfter = circuitBreaker.get(domain);
    assertTrue(stateAfter !== undefined, 'Domain state should still exist');
    assertFalse(stateAfter.halfOpen, 'Should not be in half-open state after failure');

    // The remaining cooldown should reflect the 4x extended period
    const remaining = getRemainingCooldown(domain);
    assertTrue(remaining > baseCooldown, `Extended cooldown should be > base (${baseCooldown}), got ${remaining}`);
    assertTrue(remaining <= secondExtended, `Extended cooldown should be <= 4x base (${secondExtended}), got ${remaining}`);

    // Step 5: CRITICAL - After the extended cooldown expires, circuit enters half-open again
    stateAfter.openedAt = Date.now() - (secondExtended + 1000);
    assertFalse(isCircuitOpen(domain), 'After extended cooldown, circuit should allow retry');
    assertTrue(stateAfter.halfOpen, 'Should be in half-open state after extended cooldown');

    // Step 6: This time success recovers the domain
    recordSuccess(domain);
    assertFalse(circuitBreaker.has(domain), 'Domain should be fully recovered after success');
});

test('ACCEPTANCE: half-open exhaustion without recordFailure does NOT permanently block', () => {
    reset();
    const domain = 'stuck-domain.com';
    const errorType = 'HTTP_429'; // 60s cooldown
    const baseCooldown = getCooldownForError(errorType); // 60000ms

    // Reach OPEN state
    for (let i = 0; i < CIRCUIT_OPEN_THRESHOLD; i++) {
        recordFailure(domain, errorType);
    }

    // Cooldown expires -> half-open
    const state = circuitBreaker.get(domain);
    state.openedAt = Date.now() - (baseCooldown + 1000);

    // Consume both half-open attempts via isCircuitOpen (both return false = allowed)
    assertFalse(isCircuitOpen(domain), 'Half-open attempt 1 allowed');
    assertFalse(isCircuitOpen(domain), 'Half-open attempt 2 allowed');

    // Now half-open attempts exhausted. The NEXT isCircuitOpen call hits the bug path.
    // BUG: currently returns true forever (permanently blocked).
    // FIX: should transition back to open with extended cooldown.
    assertTrue(isCircuitOpen(domain), 'Should be blocked after attempts exhausted');

    // CRITICAL ASSERTION: after the extended cooldown (2x base), domain should NOT
    // be permanently blocked. It should enter half-open again.
    const extendedCooldown = baseCooldown * 2; // 120000ms for HTTP_429
    state.openedAt = Date.now() - (extendedCooldown + 1000);

    // This is where the bug manifests: with the bug, this will return true forever
    // because halfOpen=true and halfOpenAttempts=2, and elapsed >= cooldownMs is
    // always true (openedAt was never reset).
    // After the fix, the state should have been reset when attempts were exhausted,
    // so after the extended cooldown it re-enters half-open with fresh attempts.
    assertFalse(isCircuitOpen(domain), 'After extended cooldown, domain should get new half-open attempts');

    // Verify recovery is possible
    recordSuccess(domain);
    assertFalse(circuitBreaker.has(domain), 'Domain should be fully recovered');
});

// =============================================================================
// RESULTS
// =============================================================================

console.log('\n===================================================================');
console.log(`  RESULTS: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log('===================================================================');

if (failed === 0) {
    console.log('\n  ALL TESTS PASSED');
} else {
    console.log('\n  SOME TESTS FAILED');
}

console.log('===================================================================\n');

process.exit(failed > 0 ? 1 : 0);

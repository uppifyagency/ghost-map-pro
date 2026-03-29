/**
 * C8 Internal Test Suite - Unified Circuit Breaker
 * Tests all CircuitBreaker module functions
 * 
 * Run with: node test-c8-circuit-breaker.js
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

    const now = Date.now();
    const elapsed = now - state.openedAt;
    const cooldownMs = getCooldownForError(state.lastError);

    if (elapsed >= cooldownMs) {
        if (!state.halfOpen) {
            state.halfOpen = true;
            state.halfOpenAttempts = 0;
        }
        if (state.halfOpenAttempts < CIRCUIT_HALF_OPEN_ATTEMPTS) {
            state.halfOpenAttempts++;
            return false;
        }
        return true;
    }

    return state.failures >= CIRCUIT_OPEN_THRESHOLD;
}

function getRemainingCooldown(domain) {
    const state = circuitBreaker.get(domain);
    if (!state || state.failures < CIRCUIT_OPEN_THRESHOLD) return 0;
    const cooldownMs = getCooldownForError(state.lastError);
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
            lastError: null
        };
        circuitBreaker.set(domain, state);
    }

    state.lastError = errorType;

    if (state.halfOpen) {
        state.halfOpen = false;
        state.failures = CIRCUIT_OPEN_THRESHOLD;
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

function getStats() {
    let openCircuits = 0;
    let halfOpenCircuits = 0;

    for (const state of circuitBreaker.values()) {
        if (state.failures >= CIRCUIT_OPEN_THRESHOLD) {
            if (state.halfOpen) {
                halfOpenCircuits++;
            } else {
                openCircuits++;
            }
        }
    }

    return {
        totalDomains: circuitBreaker.size,
        openCircuits,
        halfOpenCircuits,
        closedCircuits: circuitBreaker.size - openCircuits - halfOpenCircuits
    };
}

// =============================================================================
// TEST SUITE
// =============================================================================

console.log('═══════════════════════════════════════════════════════════════════');
console.log('  C8 INTERNAL TEST SUITE - Unified Circuit Breaker');
console.log('═══════════════════════════════════════════════════════════════════');
console.log('');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`✅ ${name}`);
    } catch (error) {
        failed++;
        console.log(`❌ ${name}`);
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
// TEST 1: Adaptive Cooldowns by Error Type
// =============================================================================

console.log('\n📋 TEST GROUP 1: Adaptive Cooldowns by Error Type\n');

test('CLOUDFLARE error → 5 minute cooldown', () => {
    assertEqual(getCooldownForError('CLOUDFLARE_PROTECTED'), 300000);
});

test('CAPTCHA error → 5 minute cooldown', () => {
    assertEqual(getCooldownForError('CAPTCHA'), 300000);
});

test('HTTP_429 error → 1 minute cooldown', () => {
    assertEqual(getCooldownForError('HTTP_429'), 60000);
});

test('HTTP_403 error → 2 minute cooldown', () => {
    assertEqual(getCooldownForError('HTTP_403'), 120000);
});

test('TIMEOUT error → 15 second cooldown', () => {
    assertEqual(getCooldownForError('TIMEOUT'), 15000);
});

test('EMPTY_HTML error → 30 second cooldown', () => {
    assertEqual(getCooldownForError('EMPTY_HTML'), 30000);
});

test('CONNECTION_ERROR → 20 second cooldown', () => {
    assertEqual(getCooldownForError('CONNECTION_ERROR'), 20000);
});

test('Unknown error → DEFAULT 3 minute cooldown', () => {
    assertEqual(getCooldownForError('RANDOM_ERROR'), 180000);
});

test('Case insensitive matching (captcha)', () => {
    assertEqual(getCooldownForError('captcha_detected'), 300000);
});

test('Case insensitive matching (Cloudflare)', () => {
    assertEqual(getCooldownForError('cloudflare_block'), 300000);
});

// =============================================================================
// TEST 2: Circuit State Transitions
// =============================================================================

console.log('\n📋 TEST GROUP 2: Circuit State Transitions\n');

reset();

test('New domain starts with closed circuit', () => {
    assertFalse(isCircuitOpen('newdomain.com'));
});

test('After 1 failure, circuit still closed', () => {
    recordFailure('test1.com', 'TIMEOUT');
    assertFalse(isCircuitOpen('test1.com'));
});

test('After 4 failures, circuit still closed', () => {
    reset();
    for (let i = 0; i < 4; i++) {
        recordFailure('test2.com', 'HTTP_429');
    }
    assertFalse(isCircuitOpen('test2.com'));
});

test('After 5 failures (threshold), circuit OPENS', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure('test3.com', 'CAPTCHA');
    }
    assertTrue(isCircuitOpen('test3.com'));
});

test('Remaining cooldown is positive after circuit opens', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure('test4.com', 'CAPTCHA');
    }
    const remaining = getRemainingCooldown('test4.com');
    assertTrue(remaining > 0, `Remaining: ${remaining}`);
    assertTrue(remaining <= 300000, `Expected <= 300000, got ${remaining}`);
});

// =============================================================================
// TEST 3: Half-Open State
// =============================================================================

console.log('\n📋 TEST GROUP 3: Half-Open State\n');

test('Circuit transitions to half-open after cooldown expires', () => {
    reset();
    // Create domain with 5 failures
    for (let i = 0; i < 5; i++) {
        recordFailure('halfopen.com', 'TIMEOUT'); // 15s cooldown
    }

    // Manually set openedAt to past (simulate cooldown expiry)
    const state = circuitBreaker.get('halfopen.com');
    state.openedAt = Date.now() - 20000; // 20 seconds ago

    // First check should allow (half-open, attempt 1)
    assertFalse(isCircuitOpen('halfopen.com'), 'First half-open attempt should pass');
    assertTrue(state.halfOpen, 'Should be in half-open state');
});

test('Half-open allows limited attempts (2)', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure('halfopen2.com', 'TIMEOUT');
    }
    const state = circuitBreaker.get('halfopen2.com');
    state.openedAt = Date.now() - 20000;

    // Attempt 1 - allowed
    assertFalse(isCircuitOpen('halfopen2.com'));
    assertEqual(state.halfOpenAttempts, 1);

    // Attempt 2 - allowed
    assertFalse(isCircuitOpen('halfopen2.com'));
    assertEqual(state.halfOpenAttempts, 2);

    // Attempt 3 - blocked (exceeded limit)
    assertTrue(isCircuitOpen('halfopen2.com'));
});

test('Success in half-open closes circuit completely', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure('halfopen3.com', 'TIMEOUT');
    }
    const state = circuitBreaker.get('halfopen3.com');
    state.openedAt = Date.now() - 20000;
    state.halfOpen = true;

    recordSuccess('halfopen3.com');

    // Domain should be completely removed
    assertFalse(circuitBreaker.has('halfopen3.com'));
    assertFalse(isCircuitOpen('halfopen3.com'));
});

test('Failure in half-open re-opens circuit', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure('halfopen4.com', 'TIMEOUT');
    }
    const state = circuitBreaker.get('halfopen4.com');
    state.openedAt = Date.now() - 20000;
    state.halfOpen = true;

    recordFailure('halfopen4.com', 'CAPTCHA');

    // Should be re-opened with new cooldown
    assertFalse(state.halfOpen, 'Should no longer be half-open');
    assertEqual(state.failures, CIRCUIT_OPEN_THRESHOLD, 'Failures should be at threshold');
    assertTrue(isCircuitOpen('halfopen4.com'));
});

// =============================================================================
// TEST 4: Success Handling
// =============================================================================

console.log('\n📋 TEST GROUP 4: Success Handling\n');

test('Success decrements failure count', () => {
    reset();
    recordFailure('success1.com', 'TIMEOUT');
    recordFailure('success1.com', 'TIMEOUT');
    let state = circuitBreaker.get('success1.com');
    assertEqual(state.failures, 2);

    recordSuccess('success1.com');
    assertEqual(state.failures, 1);

    recordSuccess('success1.com');
    // At 0 failures, domain should be removed
    assertFalse(circuitBreaker.has('success1.com'));
});

test('Success on unknown domain is no-op', () => {
    reset();
    recordSuccess('unknown.com');
    assertFalse(circuitBreaker.has('unknown.com'));
});

// =============================================================================
// TEST 5: Stats
// =============================================================================

console.log('\n📋 TEST GROUP 5: Statistics\n');

test('getStats returns correct counts', () => {
    reset();

    // Add 3 domains with different states
    // Domain 1: 2 failures (not open)
    recordFailure('stats1.com', 'TIMEOUT');
    recordFailure('stats1.com', 'TIMEOUT');

    // Domain 2: 5 failures (open)
    for (let i = 0; i < 5; i++) {
        recordFailure('stats2.com', 'CAPTCHA');
    }

    // Domain 3: 5 failures, then half-open
    for (let i = 0; i < 5; i++) {
        recordFailure('stats3.com', 'TIMEOUT');
    }
    const state3 = circuitBreaker.get('stats3.com');
    state3.halfOpen = true;

    const stats = getStats();
    assertEqual(stats.totalDomains, 3, 'Total domains');
    assertEqual(stats.openCircuits, 1, 'Open circuits');
    assertEqual(stats.halfOpenCircuits, 1, 'Half-open circuits');
    assertEqual(stats.closedCircuits, 1, 'Closed circuits');
});

// =============================================================================
// TEST 6: Reset
// =============================================================================

console.log('\n📋 TEST GROUP 6: Reset\n');

test('reset() clears all state', () => {
    recordFailure('reset1.com', 'TIMEOUT');
    recordFailure('reset2.com', 'CAPTCHA');
    assertTrue(circuitBreaker.size >= 2);

    reset();
    assertEqual(circuitBreaker.size, 0);
});

// =============================================================================
// TEST 7: CaptchaDetector Compatibility (simulated)
// =============================================================================

console.log('\n📋 TEST GROUP 7: CaptchaDetector Compatibility\n');

const CAPTCHA_DOMAIN = '_global_captcha_';

test('CaptchaDetector can record failures via unified breaker', () => {
    reset();
    for (let i = 0; i < 3; i++) {
        recordFailure(CAPTCHA_DOMAIN, 'CAPTCHA');
    }
    assertEqual(circuitBreaker.get(CAPTCHA_DOMAIN).failures, 3);
});

test('CAPTCHA uses 5 minute cooldown', () => {
    reset();
    for (let i = 0; i < 5; i++) {
        recordFailure(CAPTCHA_DOMAIN, 'CAPTCHA');
    }
    const remaining = getRemainingCooldown(CAPTCHA_DOMAIN);
    assertTrue(remaining > 290000 && remaining <= 300000,
        `Expected ~5 min cooldown, got ${remaining}ms`);
});

test('CaptchaDetector can report success via unified breaker', () => {
    reset();
    recordFailure(CAPTCHA_DOMAIN, 'CAPTCHA');
    recordFailure(CAPTCHA_DOMAIN, 'CAPTCHA');
    recordSuccess(CAPTCHA_DOMAIN);
    assertEqual(circuitBreaker.get(CAPTCHA_DOMAIN).failures, 1);
});

// =============================================================================
// RESULTS
// =============================================================================

console.log('\n═══════════════════════════════════════════════════════════════════');
console.log(`  RESULTS: ${passed}/${passed + failed} passed, ${failed} failed`);
console.log('═══════════════════════════════════════════════════════════════════');

if (failed === 0) {
    console.log('\n  🎉 ALL TESTS PASSED - C8 Implementation Verified');
} else {
    console.log('\n  ⚠️  SOME TESTS FAILED - Review needed');
}

console.log('═══════════════════════════════════════════════════════════════════\n');

process.exit(failed > 0 ? 1 : 0);

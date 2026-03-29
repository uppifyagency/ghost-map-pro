/**
 * =============================================================================
 * C8 FIX: UNIFIED CIRCUIT BREAKER MODULE
 * =============================================================================
 * 
 * Replaces duplicate implementations in:
 * - background/email-scraper-v2.js (sophisticated, per-domain)
 * - background/area-search.js (simple CaptchaDetector object)
 * 
 * Features:
 * - Adaptive cooldowns by error type (CAPTCHA: 5min, 429: 1min, etc.)
 * - Half-open state for gradual recovery
 * - Periodic cleanup to prevent memory growth
 * - Per-domain tracking with Map
 * - Can be used as global or domain-specific
 * 
 * Usage:
 *   import { circuitBreaker, isCircuitOpen, recordSuccess, recordFailure } from '../lib/CircuitBreaker.js';
 *   
 *   if (isCircuitOpen('example.com')) {
 *       console.log('Skipping - circuit is open');
 *       return;
 *   }
 *   
 *   try {
 *       await fetchSomething();
 *       recordSuccess('example.com');
 *   } catch (error) {
 *       recordFailure('example.com', 'HTTP_429');
 *   }
 */

// =============================================================================
// CONSTANTS
// =============================================================================

const CIRCUIT_OPEN_THRESHOLD = 5;      // Failures to open circuit
const CIRCUIT_HALF_OPEN_ATTEMPTS = 2;  // Test attempts in half-open state
const CIRCUIT_MAX_AGE_MS = 3600000;    // 1 hour max age for entries
const CLEANUP_INTERVAL_MS = 300000;    // Cleanup every 5 minutes
const MAX_ENTRIES = 1000;              // Memory safety limit

// Adaptive cooldowns by error type (milliseconds)
const ADAPTIVE_COOLDOWNS = {
    // Hard blocks - need significant wait
    'CLOUDFLARE_PROTECTED': 300000,    // 5 min
    'CAPTCHA': 300000,                 // 5 min

    // Rate limits - shorter wait
    'HTTP_429': 60000,                 // 1 min
    'HTTP_403': 120000,                // 2 min
    'HTTP_503': 30000,                 // 30s

    // Network issues - try again soon
    'TIMEOUT': 15000,                  // 15s
    'EMPTY_HTML': 30000,               // 30s
    'CONNECTION_ERROR': 20000,         // 20s

    // Default
    'DEFAULT': 180000                  // 3 min
};

// =============================================================================
// STATE
// =============================================================================

const circuitBreaker = new Map();
let cleanupTimer = null;

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Get cooldown duration based on error type
 * @param {string} errorType - Error type string
 * @returns {number} Cooldown in milliseconds
 */
function getCooldownForError(errorType) {
    if (!errorType) return ADAPTIVE_COOLDOWNS.DEFAULT;

    const upperError = errorType.toUpperCase();

    // Match against known patterns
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

/**
 * Log helper - uses console since lib may be imported before logger is available
 * @param {string} level - Log level
 * @param {string} message - Log message
 */
function log(level, message) {
    const prefix = '[CIRCUIT]';
    if (level === 'error') {
        console.error(`${prefix} ${message}`);
    } else if (level === 'warn') {
        console.warn(`${prefix} ${message}`);
    } else if (level === 'info') {
        console.info(`${prefix} ${message}`);
    } else {
        console.debug(`${prefix} ${message}`);
    }
}

// =============================================================================
// PUBLIC API
// =============================================================================

/**
 * Check if circuit is open for a domain
 * @param {string} domain - Domain to check
 * @returns {boolean} True if circuit is open (should skip)
 */
export function isCircuitOpen(domain) {
    const state = circuitBreaker.get(domain);
    if (!state) return false;

    const now = Date.now();
    const elapsed = now - state.openedAt;
    const baseCooldownMs = getCooldownForError(state.lastError);
    const cooldownMs = baseCooldownMs * (state.cooldownMultiplier || 1);

    // Cooldown expired - transition to half-open state
    if (elapsed >= cooldownMs) {
        if (!state.halfOpen) {
            state.halfOpen = true;
            state.halfOpenAttempts = 0;
            log('info', `🔄 Domain ${domain} entering half-open state after ${(cooldownMs / 1000).toFixed(0)}s`);
        }

        // In half-open, allow limited attempts
        if (state.halfOpenAttempts < CIRCUIT_HALF_OPEN_ATTEMPTS) {
            state.halfOpenAttempts++;
            return false; // Allow attempt
        }

        // Half-open attempts exhausted: transition back to open with extended cooldown
        // instead of permanently blocking until eviction
        state.halfOpen = false;
        state.halfOpenAttempts = 0;
        state.failures = CIRCUIT_OPEN_THRESHOLD;
        state.cooldownMultiplier = Math.min((state.cooldownMultiplier || 1) * 2, 16);
        state.openedAt = now;
        log('warn', `🔴 Domain ${domain} half-open attempts exhausted - re-opened with ${state.cooldownMultiplier}x cooldown`);
        return true;
    }

    return state.failures >= CIRCUIT_OPEN_THRESHOLD;
}

/**
 * Check if circuit is open (global - not domain specific)
 * Used by area-search for CAPTCHA detection
 * @returns {boolean} True if any critical circuit is open
 */
export function isGlobalCircuitOpen() {
    for (const [domain, state] of circuitBreaker.entries()) {
        if (state.lastError &&
            (state.lastError.includes('CAPTCHA') || state.lastError.includes('CLOUDFLARE')) &&
            state.failures >= CIRCUIT_OPEN_THRESHOLD) {
            const elapsed = Date.now() - state.openedAt;
            const cooldownMs = getCooldownForError(state.lastError);
            if (elapsed < cooldownMs) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Get remaining cooldown for a domain
 * @param {string} domain - Domain to check
 * @returns {number} Remaining cooldown in milliseconds (0 if not blocked)
 */
export function getRemainingCooldown(domain) {
    const state = circuitBreaker.get(domain);
    if (!state || state.failures < CIRCUIT_OPEN_THRESHOLD) return 0;

    const baseCooldownMs = getCooldownForError(state.lastError);
    const cooldownMs = baseCooldownMs * (state.cooldownMultiplier || 1);
    const elapsed = Date.now() - state.openedAt;
    return Math.max(0, cooldownMs - elapsed);
}

/**
 * Record success for a domain
 * @param {string} domain - Domain that succeeded
 */
export function recordSuccess(domain) {
    const state = circuitBreaker.get(domain);
    if (state) {
        // Success in half-open state closes the circuit (full recovery)
        if (state.halfOpen) {
            log('info', `✅ Domain ${domain} recovered - circuit closed (cooldown multiplier reset)`);
            circuitBreaker.delete(domain);
        } else {
            // Reduce failure count on success
            state.failures = Math.max(0, state.failures - 1);
            if (state.failures === 0) {
                circuitBreaker.delete(domain);
            }
        }
    }
}

/**
 * Record failure for a domain
 * @param {string} domain - Domain that failed
 * @param {string} [errorType='DEFAULT'] - Error type for adaptive cooldown
 */
export function recordFailure(domain, errorType = 'DEFAULT') {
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

    // Store error type for adaptive cooldown
    state.lastError = errorType;

    // If in half-open and failed, re-open the circuit with extended cooldown
    if (state.halfOpen) {
        state.halfOpen = false;
        state.halfOpenAttempts = 0;
        state.failures = CIRCUIT_OPEN_THRESHOLD;
        state.cooldownMultiplier = Math.min((state.cooldownMultiplier || 1) * 2, 16);
        state.openedAt = Date.now();
        const effectiveCooldown = getCooldownForError(state.lastError) * state.cooldownMultiplier;
        log('warn', `🔴 Domain ${domain} failed half-open test - circuit re-opened with ${state.cooldownMultiplier}x cooldown (${(effectiveCooldown / 1000).toFixed(0)}s)`);
        return;
    }

    state.failures++;

    if (state.failures === CIRCUIT_OPEN_THRESHOLD) {
        state.openedAt = Date.now();
        const cooldownMs = getCooldownForError(errorType);
        log('warn', `⛔ Domain ${domain} circuit OPENED (${CIRCUIT_OPEN_THRESHOLD} ${errorType} failures)`);
        log('warn', `⏳ Domain ${domain} blocked for ${(cooldownMs / 60000).toFixed(1)} minutes`);
    }

    // Memory safety: enforce max entries
    if (circuitBreaker.size > MAX_ENTRIES) {
        pruneOldestEntries();
    }
}

/**
 * Clean up stale circuit breaker entries
 */
export function cleanup() {
    const now = Date.now();
    let cleanedCount = 0;

    for (const [domain, state] of circuitBreaker.entries()) {
        const entryAge = state.openedAt ? (now - state.openedAt) : CIRCUIT_MAX_AGE_MS;

        if (entryAge > CIRCUIT_MAX_AGE_MS) {
            circuitBreaker.delete(domain);
            cleanedCount++;
        }
    }

    if (cleanedCount > 0) {
        log('info', `🧹 Cleaned ${cleanedCount} stale entries (>${CIRCUIT_MAX_AGE_MS / 60000}min old)`);
    }

    log('debug', `Map size after cleanup: ${circuitBreaker.size} entries`);
}

/**
 * Prune oldest entries when over max size
 */
function pruneOldestEntries() {
    const entries = [...circuitBreaker.entries()]
        .sort((a, b) => (a[1].openedAt || 0) - (b[1].openedAt || 0));

    const toRemove = entries.slice(0, entries.length - MAX_ENTRIES);
    for (const [domain] of toRemove) {
        circuitBreaker.delete(domain);
    }

    log('info', `🧹 Pruned ${toRemove.length} oldest entries (max: ${MAX_ENTRIES})`);
}

/**
 * Get current statistics
 * @returns {Object} Circuit breaker stats
 */
export function getStats() {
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

/**
 * Clear all circuit breaker state
 */
export function reset() {
    circuitBreaker.clear();
    log('info', '🔄 Circuit breaker state reset');
}

/**
 * Start periodic cleanup timer
 */
export function startCleanupTimer() {
    if (cleanupTimer) return;

    cleanupTimer = setInterval(cleanup, CLEANUP_INTERVAL_MS);
    log('info', `🧹 Cleanup scheduled (every ${CLEANUP_INTERVAL_MS / 60000}min)`);
}

/**
 * Stop periodic cleanup timer
 */
export function stopCleanupTimer() {
    if (cleanupTimer) {
        clearInterval(cleanupTimer);
        cleanupTimer = null;
        log('info', '🛑 Cleanup timer stopped');
    }
}

// =============================================================================
// EXPORTS
// =============================================================================

export { circuitBreaker, ADAPTIVE_COOLDOWNS, getCooldownForError };

// Start cleanup timer on module load
startCleanupTimer();

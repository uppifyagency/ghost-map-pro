/**
 * TREND_GHOST - Utility Functions
 * Simplified utilities for logging, timing, and helpers
 */

/**
 * Simple Logger
 */
export const logger = {
    error(...args) {
        console.error('[TREND_GHOST]', ...args);
    },
    warn(...args) {
        console.warn('[TREND_GHOST]', ...args);
    },
    info(...args) {
        console.log('[TREND_GHOST]', ...args);
    },
    debug(...args) {
        console.log('[TREND_GHOST][DEBUG]', ...args);
    }
};

/**
 * Debounce function
 */
export function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

/**
 * Check if element is in viewport
 */
export function isInViewport(element) {
    const rect = element.getBoundingClientRect();
    return (
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
        rect.right <= (window.innerWidth || document.documentElement.clientWidth)
    );
}

/**
 * Italian phone validation
 */
export function isValidPhone(phone) {
    if (!phone || typeof phone !== 'string') return false;
    const cleaned = phone.replace(/[\s\-\.()]/g, '');

    // Too short or too long
    if (cleaned.length < 6 || cleaned.length > 15) return false;

    // Italian patterns
    const italianPatterns = [
        /^(\+39)?3\d{9}$/,       // Mobile
        /^(\+39)?0\d{6,10}$/     // Landline
    ];

    return italianPatterns.some(p => p.test(cleaned));
}

/**
 * Normalize Italian phone number
 */
export function normalizePhone(phone) {
    if (!phone) return null;

    let cleaned = phone.replace(/[\s\-\.()]/g, '');

    // Ensure +39 prefix for Italian numbers
    if (cleaned.startsWith('39') && !cleaned.startsWith('+')) {
        cleaned = '+' + cleaned;
    } else if (!cleaned.startsWith('+') && (cleaned.startsWith('0') || cleaned.startsWith('3'))) {
        cleaned = '+39' + cleaned;
    }

    return cleaned;
}

/**
 * Sleep utility
 */
export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

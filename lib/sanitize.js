/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Sanitization Utilities
 * Prevents XSS via DOM-extracted strings and prototype pollution via Object.assign
 *
 * Step 03-03: M1-SEC Content script injection safety hardening
 */

/**
 * Dangerous keys that enable prototype pollution when present
 * in objects merged via Object.assign or spread operator.
 */
const DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype'];

/**
 * Sanitize a string value extracted from the DOM.
 * Strips HTML tags and control characters while preserving
 * legitimate business text (unicode, accents, punctuation).
 *
 * @param {string|any} value - Raw string from DOM extraction
 * @returns {string} Sanitized string safe for messaging
 */
export function sanitizeString(value) {
    if (value === null || value === undefined) {
        return '';
    }

    let str = String(value);

    // Strip HTML tags
    str = str.replace(/<[^>]*>/g, '');

    // Strip control characters (C0 control chars except tab, newline, carriage return)
    // \x00-\x08, \x0B, \x0C, \x0E-\x1F, \x7F
    str = str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');

    return str;
}

/**
 * Safely merge source object into target, stripping dangerous keys
 * that could cause prototype pollution (__proto__, constructor, prototype).
 * Deep merges nested objects recursively.
 *
 * Replacement for Object.assign when merging external/untrusted data.
 *
 * @param {Object} target - Target object to merge into
 * @param {Object} source - Source object (potentially untrusted)
 * @returns {Object} Target with safe properties merged
 */
export function safeMerge(target, source) {
    if (!source || typeof source !== 'object') {
        return target;
    }

    for (const key of Object.keys(source)) {
        if (DANGEROUS_KEYS.includes(key)) {
            continue;
        }

        const sourceValue = source[key];

        if (sourceValue !== null && typeof sourceValue === 'object' && !Array.isArray(sourceValue)) {
            // Recursive merge for nested objects
            if (!target[key] || typeof target[key] !== 'object') {
                target[key] = {};
            }
            safeMerge(target[key], sourceValue);
        } else {
            target[key] = sourceValue;
        }
    }

    return target;
}

/**
 * Sanitize a business data object extracted from the Google Maps DOM.
 * Applies sanitizeString to all string fields and strips dangerous keys.
 *
 * @param {Object} business - Raw business data from DOM extraction
 * @returns {Object} Sanitized business object safe for chrome.runtime.sendMessage
 */
export function sanitizeBusinessData(business) {
    if (!business || typeof business !== 'object') {
        return {};
    }

    const sanitized = {};

    for (const key of Object.keys(business)) {
        if (DANGEROUS_KEYS.includes(key)) {
            continue;
        }

        const value = business[key];

        if (typeof value === 'string') {
            sanitized[key] = sanitizeString(value);
        } else {
            sanitized[key] = value;
        }
    }

    return sanitized;
}

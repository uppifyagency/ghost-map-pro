/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Dynamic Selector Engine
 * Robust field extraction using multiple strategies
 * Prioritizes semantic attributes over brittle CSS classes
 * 
 * UPDATED: Added text pattern strategies for Hotels & Embedded sites
 * 
 * ═══════════════════════════════════════════════════════════════════════════
 * CS-002 SELECTOR MAINTENANCE GUIDE
 * ═══════════════════════════════════════════════════════════════════════════
 * 
 * VERSION: 2.1.0 (2024-12-17)
 * LAST VERIFIED: Google Maps UI as of December 2024
 * 
 * HOW TO UPDATE WHEN GOOGLE CHANGES UI:
 * 1. Open Chrome DevTools on Google Maps search results
 * 2. Find working element (e.g., business title, rating, website)
 * 3. Identify stable selectors in order of preference:
 *    - [data-*] attributes (most stable)
 *    - [aria-*] attributes (accessibility, rarely changes)
 *    - [role=*] attributes (semantic, stable)
 *    - [jsaction=*] patterns (Google-specific but stable)
 *    - CSS classes (LAST RESORT - change frequently!)
 * 4. Add new selector to FRONT of strategy array (higher priority)
 * 5. Keep old selectors as fallbacks
 * 6. Update VERSION above and test with 100+ businesses
 * 
 * STRATEGY TYPES:
 * - 'attribute': Extract attribute value (href, aria-label, data-*)
 * - 'selector': Extract textContent from element
 * - 'content': Pattern match within text
 * - 'text_pattern': Full container text scan (last resort)
 * 
 * KNOWN BRITTLE CLASSES (avoid if possible):
 * - .DUwDvf, .qBF1Pd, .NrDZNb (titles - change every ~6 months)
 * - .MW4etd, .ceNzKf (ratings)
 * - .UY7F9, .F7nice (review counts)
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { logger } from './utils.js';

/**
 * R10 (TIER A): Selector telemetry.
 *
 * Each `extractField()` call records WHICH strategy (data-attr / aria-label /
 * role / hardcoded class / text-pattern) actually produced the value. The
 * SelectorEngine itself does not depend on Statistics — it exposes a per-
 * instance counter map that callers (or background/index.js startup) can
 * forward to Statistics. This avoids a circular import from a leaf utility
 * back to the Statistics singleton.
 *
 * Why telemetry here matters: the Google Maps DOM ships hardcoded class
 * names that change every ~6 months (`.DUwDvf`, `.qBF1Pd`, `.NrDZNb`, …).
 * Without per-strategy hit counts you only learn the selectors are dead
 * once extraction-rate cratergates. With this counter, an operator can
 * watch the proportion of `class` hits vs. `attribute|aria-label` hits
 * and replace classes BEFORE they break.
 *
 * Performance: each hit is a single Map.get/.set + integer increment.
 * Negligible vs. the DOM walk.
 */
const STRATEGY_TYPES = ['attribute', 'selector', 'content', 'text_pattern'];

/**
 * Strategy hit signature. We aggregate by (field, strategy_type, selector_or_pattern_signature).
 * For selector strategies, the signature is the selector string. For text_pattern,
 * the signature is the pattern's source string (without flags). For attribute
 * strategies with a selector, the key is `attribute:<attrName>@<selector>`.
 */
function strategySignature(field, strategy) {
    if (strategy.type === 'attribute') {
        const sel = strategy.selector ? `@${strategy.selector}` : '';
        return `${field}|attribute:${strategy.value}${sel}`;
    }
    if (strategy.type === 'selector') {
        return `${field}|selector:${strategy.value}`;
    }
    if (strategy.type === 'content') {
        const sel = strategy.selector ? `@${strategy.selector}` : '';
        const pat = strategy.pattern ? `[${String(strategy.pattern.source).slice(0, 32)}]` : '';
        return `${field}|content${sel}${pat}`;
    }
    if (strategy.type === 'text_pattern') {
        return `${field}|text_pattern:${String(strategy.pattern.source).slice(0, 48)}`;
    }
    return `${field}|unknown`;
}

export class SelectorEngine {
    constructor(config = {}) {
        this.config = config;
        // R10: per-instance hit/miss counters. Read via getTelemetry().
        // hits[signature] = { hits, attempts, lastHitAt }
        this._telemetry = new Map();

        // R16 (TIER B): per-strategy circuit breaker.
        // After `breakerThreshold` consecutive misses on a given strategy
        // signature, that strategy is skipped for the next `breakerSkipCount`
        // calls. A single subsequent hit closes the breaker. The goal is
        // pure CPU savings: when `.DUwDvf` has been dead for the last 200
        // pages, don't keep paying for `querySelector` on it.
        //
        // Tunables (overridable via constructor config):
        //   breakerThreshold: 30   — consecutive misses before opening
        //   breakerSkipCount: 100  — how many calls to skip while open
        //   breakerEnabled: true   — escape hatch; can be turned off
        //
        // Telemetry continues to record skip-attempts so the decay report
        // remains meaningful (skipped strategies count as "attempted-then-
        // not-tried", visible via getCircuitState()).
        this._circuitState = new Map(); // signature → { consecutiveMisses, openSkipsLeft }
        this._breakerThreshold = config.breakerThreshold ?? 30;
        this._breakerSkipCount = config.breakerSkipCount ?? 100;
        this._breakerEnabled = config.breakerEnabled !== false;

        // Selectors validated 2026-05-05 against live Maps DOM (3 pizzerie sample).
        // See opportuni-poc/scripts/maps_audit/audit-report.json for hit rates.
        this.strategies = {
            title: [
                { type: 'attribute', value: 'aria-label' },
                { type: 'selector', value: 'h1.DUwDvf' }, // 3/3 hits 2026-05-05
                // Stale selectors kept as last-resort fallback (0/3 hits but cheap to test)
                { type: 'selector', value: '.fontHeadlineLarge' },
                { type: 'selector', value: '[role="heading"][aria-level="1"]' },
                { type: 'selector', value: '.qBF1Pd' },
                { type: 'selector', value: '.NrDZNb' }
            ],
            rating: [
                // Comma-or-dot decimal: Maps IT renders "4,7 stelle", US renders "4.7 stars"
                { type: 'attribute', value: 'aria-label', pattern: /(\d+(?:[.,]\d+)?)\s*stars?/i },
                { type: 'attribute', value: 'aria-label', pattern: /(\d+(?:[.,]\d+)?)\s*stelle/i },
                { type: 'content', pattern: /^(\d+(?:[.,]\d+)?)$/, context: 'span[aria-hidden="true"]' },
                // Plausibility validator added in extractField — only accepts X.Y or X,Y where 0<=X<=5
                { type: 'selector', value: 'span.ceNzKf', validate: 'rating' }, // 3/3 hits
                { type: 'selector', value: '.MW4etd', validate: 'rating' }       // 3/3 hits, returns "4,7"
            ],
            reviews: [
                { type: 'attribute', value: 'aria-label', pattern: /(\d+)\s*reviews?/i },
                { type: 'attribute', value: 'aria-label', pattern: /(\d+)\s*recensioni/i },
                { type: 'content', pattern: /\(?(\d+)\)?/, validate: 'integer' },
                { type: 'content', selector: 'span.F7nice', pattern: /\((\d[\d.,]*)\)/, validate: 'integer' },
                { type: 'content', selector: '.UY7F9', pattern: /\((\d[\d.,]*)\)/, validate: 'integer' }   // 3/3 hits, returns "(165)"
            ],
            website: [
                // Strategy 1: Direct links (High confidence)
                { type: 'attribute', value: 'href', selector: 'a[data-item-id="authority"]' },
                { type: 'attribute', value: 'href', selector: 'a[aria-label*="website" i]' },
                { type: 'attribute', value: 'href', selector: 'a[aria-label*="sito web" i]' },
                { type: 'selector', value: 'a.CsEnBe' },

                // Strategy 2: Data attributes (Buttons)
                { type: 'attribute', value: 'data-value', selector: '[data-value^="http"]' },
                { type: 'attribute', value: 'data-url', selector: '[data-url^="http"]' },

                // Strategy 3: Text Patterns (Hotels/Embedded) - Lower priority but essential
                { type: 'text_pattern', pattern: /\b([a-z0-9][-a-z0-9]{0,62}\.(?:it|com|net|org|eu|info|hotel))\b/i },
                { type: 'text_pattern', pattern: /\b(www\.[a-z0-9][-a-z0-9]{0,62}\.[a-z]{2,6})\b/i }
            ],
            phone: [
                // Detail page selectors. aria-label observed format: "Telefono: 02 5830 6292"
                { type: 'attribute', value: 'href', selector: 'button[data-item-id^="phone"]', pattern: /tel:(.*)/, multi: true },
                { type: 'attribute', value: 'aria-label', selector: 'button[data-item-id^="phone"]', pattern: /(?:call|chiama|telefono)\s*:?\s*(.+)/i, multi: true },
                { type: 'content', selector: 'button[data-item-id^="phone"] .Io6YTe', multi: true },   // 3/3 hits

                // LISTING CARD selectors
                { type: 'content', selector: 'span[role="img"][aria-label*="phone" i] + div', multi: true },
                { type: 'content', selector: 'span.UsdlK', multi: true },

                // Text Patterns (Fallback)
                { type: 'text_pattern', pattern: /(\+39\s*3\d{2}\s*\d{3}\s*\d{4})/, multi: true },
                { type: 'text_pattern', pattern: /(\+39\s*0\d{1,4}\s*\d{4,8})/, multi: true },
                { type: 'text_pattern', pattern: /\b(3\d{2}\s*\d{3}\s*\d{4})\b/, multi: true },
                { type: 'text_pattern', pattern: /\b(0\d{1,4}\s*\d{4,8})\b/, multi: true }
            ],
            address: [
                { type: 'attribute', value: 'aria-label', selector: 'button[data-item-id="address"]' },
                { type: 'content', selector: 'button[data-item-id="address"] .Io6YTe' },
                { type: 'text_pattern', pattern: /(?:Via|Viale|Corso|Piazza|Piazzale|Strada|Largo|Vicolo)[^·\n]+/i }
            ],
            category: [
                // 2026-05-05 audit: only button[jsaction*="category"] is reliable.
                // Other selectors (span.DkEaL, .fontBodyMedium > span > span) leak rating/price/UI
                // text. Plausibility validator below rejects rating-shaped strings (\d+[.,]\d+)
                // and currency strings ("·10-20 €") — see extractField below.
                { type: 'content', selector: 'button[jsaction*="category"]', validate: 'category' },
                { type: 'content', selector: 'span.DkEaL', validate: 'category' },
                { type: 'content', selector: '.fontBodyMedium > span > span', validate: 'category' },
                { type: 'content', selector: '.W4Efsd:last-child .W4Efsd:first-child span:first-child', validate: 'category' }
            ]
        };
    }

    /**
     * Extract all fields from a container.
     * R10: each field's extraction is tagged with the winning strategy in
     * a parallel `_strategies` object, so callers can record decay metrics.
     */
    extractAll(container) {
        const result = {};
        const meta = {};

        for (const [field, strategies] of Object.entries(this.strategies)) {
            const tagged = this.extractField(container, strategies, field);
            result[field] = tagged.value;
            meta[field] = tagged.strategy; // null if no strategy matched
        }

        // Non-enumerable so JSON.stringify(result) stays clean for storage,
        // but callers that want telemetry can access it via Object.getOwn...
        Object.defineProperty(result, '_strategies', {
            value: meta,
            enumerable: false,
            configurable: true,
            writable: true
        });

        return result;
    }

    /**
     * Extract a single field using defined strategies.
     *
     * R10: when a `field` label is supplied, hits/attempts are recorded in
     * the instance telemetry map. Backward-compatible signature: callers
     * passing only (container, strategies) get a plain value (legacy callers
     * unaffected); the new (container, strategies, field) signature returns
     * `{ value, strategy }` where strategy is the signature of the winning
     * strategy or null.
     *
     * The legacy two-arg form is preserved by detecting `field === undefined`
     * and returning the plain value; the new three-arg form is the one
     * `extractAll()` uses internally.
     */
    extractField(container, strategies, field) {
        const wantTelemetry = field !== undefined;
        for (const strategy of strategies) {
            const sig = wantTelemetry ? strategySignature(field, strategy) : null;

            // R16: skip if this strategy's circuit is open. We still record
            // an attempt so telemetry math (hitRate, classShare) remains
            // honest — a skipped strategy is one that we *would have* tried.
            if (sig && this._isCircuitOpen(sig)) {
                this._recordAttempt(sig);
                continue;
            }
            if (sig) this._recordAttempt(sig);
            try {
                const rawValue = this.executeStrategy(container, strategy);
                if (rawValue) {
                    // R17 (2026-05-05): plausibility validation per field.
                    // Catches stale selectors that match wrong DOM nodes (e.g. category
                    // selector grabbing rating "4,7" or price "·10-20 €").
                    const validated = this._validateFieldValue(rawValue, strategy.validate);
                    if (validated === null) {
                        if (sig) this._recordMiss(sig);
                        continue;   // try next strategy
                    }
                    const value = validated;

                    if (this.looksLikeUrl(value)) {
                        if (this.isExcludedDomain(value)) continue;
                        const final = value.startsWith('http') ? value : 'https://' + value;
                        if (sig) {
                            this._recordHit(sig);
                            this._closeCircuit(sig);
                        }
                        return wantTelemetry ? { value: final, strategy: sig } : final;
                    }
                    if (sig) {
                        this._recordHit(sig);
                        this._closeCircuit(sig);
                    }
                    return wantTelemetry ? { value, strategy: sig } : value;
                }
                // Strategy ran but returned no value — count as miss for breaker.
                if (sig) this._recordMiss(sig);
            } catch (e) {
                if (sig) this._recordMiss(sig);
            }
        }
        return wantTelemetry ? { value: null, strategy: null } : null;
    }

    /**
     * R17 (2026-05-05): plausibility validation for selector hits.
     *
     * Returns the (possibly transformed) value if it plausibly belongs to the
     * declared field, or null to skip the strategy.
     *
     * Validators:
     *  - 'rating'   → must parse to a float in [0, 5]; converts comma → dot
     *  - 'integer'  → strips parentheses/commas/dots, must parse to int >= 0
     *  - 'category' → rejects strings that look like rating (\d+[.,]\d+),
     *                 currency ranges (·10-20 €), CTA labels (Aggiungi/Add ...),
     *                 or empty boilerplate. Returns trimmed string otherwise.
     *
     * @param {*} value - raw extraction
     * @param {string|undefined} validator - one of 'rating'/'integer'/'category' or undefined
     * @returns {string|number|null} validated value, or null if rejected
     * @private
     */
    _validateFieldValue(value, validator) {
        if (!validator) return value;
        if (Array.isArray(value)) {
            // multi:true fields — validate each, drop nulls
            const filtered = value
                .map(v => this._validateFieldValue(v, validator))
                .filter(v => v != null);
            return filtered.length > 0 ? filtered : null;
        }
        const s = String(value).trim();
        if (!s) return null;

        switch (validator) {
            case 'rating': {
                // Accept "4,7" or "4.7" — normalize to "4.7"
                const m = s.match(/^(\d+)(?:[.,](\d+))?$/);
                if (!m) return null;
                const n = parseFloat(m[1] + (m[2] ? '.' + m[2] : ''));
                if (!isFinite(n) || n < 0 || n > 5) return null;
                return n.toFixed(1);
            }
            case 'integer': {
                // Strip parens/commas/dots used as thousands separators ("1.537", "(165)")
                const cleaned = s.replace(/[()\s.,]/g, '');
                if (!/^\d+$/.test(cleaned)) return null;
                const n = parseInt(cleaned, 10);
                if (!isFinite(n) || n < 0) return null;
                return String(n);
            }
            case 'category': {
                // Reject rating-shaped values
                if (/^\d+[.,]\d+$/.test(s)) return null;
                // Reject currency / price ranges with euro sign or hyphen
                if (/[€$£]/.test(s)) return null;
                if (/^[·•]?\s*\d+\s*[-–]\s*\d+/.test(s)) return null;
                // Reject CTAs / Maps action chrome
                const ctaTokens = /^(aggiungi|add|claim|reclama|suggerisci|edit|modifica|condividi|share|salva|save|indicazioni|directions)\b/i;
                if (ctaTokens.test(s)) return null;
                // Reject obviously-too-long blobs (categories are usually <60 chars)
                if (s.length > 80) return null;
                return s;
            }
            default:
                return value;
        }
    }

    /**
     * R16: inspect circuit state for a strategy signature.
     * @private
     */
    _isCircuitOpen(signature) {
        if (!this._breakerEnabled) return false;
        const state = this._circuitState.get(signature);
        if (!state) return false;
        if (state.openSkipsLeft > 0) {
            state.openSkipsLeft--;
            return true;
        }
        return false;
    }

    /**
     * R16: record a strategy miss; open the breaker if threshold reached.
     * @private
     */
    _recordMiss(signature) {
        let state = this._circuitState.get(signature);
        if (!state) {
            state = { consecutiveMisses: 0, openSkipsLeft: 0 };
            this._circuitState.set(signature, state);
        }
        state.consecutiveMisses++;
        if (state.consecutiveMisses >= this._breakerThreshold && state.openSkipsLeft === 0) {
            state.openSkipsLeft = this._breakerSkipCount;
        }
    }

    /**
     * R16: any successful hit fully closes the breaker.
     * @private
     */
    _closeCircuit(signature) {
        const state = this._circuitState.get(signature);
        if (state) {
            state.consecutiveMisses = 0;
            state.openSkipsLeft = 0;
        }
    }

    /**
     * R16: snapshot of breaker state (test seam + ops introspection).
     * @returns {Array<{signature, consecutiveMisses, openSkipsLeft}>}
     */
    getCircuitState() {
        const out = [];
        for (const [signature, state] of this._circuitState.entries()) {
            out.push({
                signature,
                consecutiveMisses: state.consecutiveMisses,
                openSkipsLeft: state.openSkipsLeft,
                isOpen: state.openSkipsLeft > 0
            });
        }
        return out;
    }

    /**
     * R16: clear circuit state (for tests + manual recovery).
     */
    resetCircuits() {
        this._circuitState.clear();
    }

    /**
     * R10: record that a strategy was tried (hit or not).
     * @private
     */
    _recordAttempt(signature) {
        let entry = this._telemetry.get(signature);
        if (!entry) {
            entry = { hits: 0, attempts: 0, lastHitAt: null };
            this._telemetry.set(signature, entry);
        }
        entry.attempts++;
    }

    /**
     * R10: record that a strategy succeeded.
     * @private
     */
    _recordHit(signature) {
        const entry = this._telemetry.get(signature);
        if (entry) {
            entry.hits++;
            entry.lastHitAt = Date.now();
        }
    }

    /**
     * R10: snapshot of per-strategy hit counts. Caller may forward to
     * Statistics for cross-extraction aggregation.
     *
     * @returns {Array<{signature, hits, attempts, hitRate, lastHitAt}>}
     */
    getTelemetry() {
        const out = [];
        for (const [signature, entry] of this._telemetry.entries()) {
            out.push({
                signature,
                hits: entry.hits,
                attempts: entry.attempts,
                hitRate: entry.attempts > 0 ? entry.hits / entry.attempts : 0,
                lastHitAt: entry.lastHitAt
            });
        }
        return out;
    }

    /**
     * R10: aggregate telemetry as { field → { strategy_type → { hits, attempts } } }
     * for a quick per-field decay view. `class` strategies (the brittle ones)
     * are flagged separately so dashboards can highlight when they dominate.
     *
     * @returns {Object} { byField: {...}, classDominance: {...} }
     */
    getTelemetryDigest() {
        const byField = {};
        const classDominance = {};
        for (const [signature, entry] of this._telemetry.entries()) {
            const [field, rest] = signature.split('|');
            // Mirror the Statistics-side rule: brittle = has class, no semantic anchor.
            const isSelector = /^selector:/.test(rest || '');
            const sel = isSelector ? rest.slice('selector:'.length) : '';
            const isBrittleClass = isSelector
                && /\.[A-Za-z0-9_-]+/.test(sel)
                && !/\[(?:aria-|role|data-)/i.test(sel);
            if (!byField[field]) byField[field] = {};
            byField[field][rest] = { hits: entry.hits, attempts: entry.attempts };
            if (isBrittleClass && entry.hits > 0) {
                classDominance[field] = (classDominance[field] || 0) + entry.hits;
            }
        }
        return { byField, classDominance };
    }

    /**
     * R10: clear telemetry counters. Test seam.
     */
    resetTelemetry() {
        this._telemetry.clear();
    }

    /**
     * Execute a specific strategy
     */
    executeStrategy(container, strategy) {
        if (strategy.type === 'attribute') {
            return this.extractAttribute(container, strategy);
        } else if (strategy.type === 'selector') {
            return this.extractSelector(container, strategy);
        } else if (strategy.type === 'content') {
            return this.extractContent(container, strategy);
        } else if (strategy.type === 'text_pattern') {
            return this.extractTextPattern(container, strategy);
        }
        return null;
    }

    /**
     * Strategy: Attribute Extraction
     */
    extractAttribute(container, { value: attrName, selector, pattern, multi }) {
        if (multi && selector) {
            const elements = container.querySelectorAll(selector);
            const values = [];
            elements.forEach(el => {
                const val = this._extractAttrFromElement(el, attrName, pattern);
                if (val) values.push(val);
            });
            return values.length > 0 ? values : null;
        }

        let element = container;
        if (selector) {
            element = container.querySelector(selector);
        }

        return this._extractAttrFromElement(element, attrName, pattern);
    }

    _extractAttrFromElement(element, attrName, pattern) {
        if (!element) return null;
        const attrValue = element.getAttribute(attrName);
        if (!attrValue) return null;

        if (pattern) {
            const match = attrValue.match(pattern);
            return match ? (match[1] || match[0]) : null;
        }
        return attrValue.trim();
    }

    /**
     * Strategy: Selector Text Extraction
     */
    extractSelector(container, { value: selector, multi }) {
        if (multi) {
            const elements = container.querySelectorAll(selector);
            const values = Array.from(elements).map(el => el.textContent.trim()).filter(t => t);
            return values.length > 0 ? values : null;
        }

        const element = container.querySelector(selector);
        return element ? element.textContent.trim() : null;
    }

    /**
     * Strategy: Content Pattern Matching
     */
    extractContent(container, { pattern, selector, context, multi }) {
        if (multi && selector) {
            const elements = container.querySelectorAll(selector);
            const values = [];
            elements.forEach(el => {
                const text = el.textContent.trim();
                if (pattern) {
                    const match = text.match(pattern);
                    if (match) values.push(match[1] || match[0]);
                } else {
                    values.push(text);
                }
            });
            return values.length > 0 ? values : null;
        }

        let target = container;
        if (selector) {
            target = container.querySelector(selector);
        } else if (context) {
            const elements = container.querySelectorAll(context);
            for (const el of elements) {
                const text = el.textContent.trim();
                if (pattern.test(text)) {
                    const match = text.match(pattern);
                    return match ? (match[1] || match[0]) : text;
                }
            }
            return null;
        }

        if (!target) return null;

        const text = target.textContent.trim();
        if (pattern) {
            const match = text.match(pattern);
            return match ? (match[1] || match[0]) : null;
        }
        return text;
    }

    /**
     * Strategy: Text Pattern Matching (Scan entire container text)
     */
    extractTextPattern(container, { pattern, multi }) {
        const text = container.innerText || '';

        if (multi) {
            const matches = text.match(new RegExp(pattern, 'g'));
            return matches ? [...new Set(matches)] : null;
        }

        const match = text.match(pattern);
        return match ? (match[1] || match[0]) : null;
    }

    /**
     * Helper: Check if string looks like a URL/Domain
     */
    looksLikeUrl(str) {
        if (!str || typeof str !== 'string' || str.length < 4) return false;
        if (str.includes(' ')) return false;
        return str.includes('.') || str.startsWith('http');
    }

    /**
     * Helper: Check excluded domains
     */
    isExcludedDomain(domain) {
        const excluded = [
            'google.', 'goo.gl', 'maps.', 'googleapis.',
            'facebook.', 'fb.com', 'instagram.', 'twitter.', 'x.com',
            'youtube.', 'linkedin.', 'tiktok.', 'pinterest.',
            'booking.com', 'tripadvisor.', 'expedia.', 'hotels.com',
            'airbnb.', 'yelp.', 'paginegialle.', 'tuttocitta.',
            'apple.com', 'play.google', 'android.com'
        ];
        return excluded.some(ex => domain.toLowerCase().includes(ex));
    }
}


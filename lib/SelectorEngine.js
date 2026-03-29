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

export class SelectorEngine {
    constructor(config = {}) {
        this.config = config;
        this.strategies = {
            title: [
                { type: 'attribute', value: 'aria-label' },
                { type: 'selector', value: 'h1.DUwDvf' }, // Common GMB title class
                { type: 'selector', value: '.fontHeadlineLarge' },
                { type: 'selector', value: '[role="heading"][aria-level="1"]' },
                { type: 'selector', value: '.qBF1Pd' },
                { type: 'selector', value: '.NrDZNb' }
            ],
            rating: [
                { type: 'attribute', value: 'aria-label', pattern: /(\d+(\.\d+)?)\s*stars?/i },
                { type: 'attribute', value: 'aria-label', pattern: /(\d+(\.\d+)?)\s*stelle/i },
                { type: 'content', pattern: /^(\d+(\.\d+)?)$/, context: 'span[aria-hidden="true"]' },
                { type: 'selector', value: 'span.ceNzKf' }, // Rating class
                { type: 'selector', value: '.MW4etd' }
            ],
            reviews: [
                { type: 'attribute', value: 'aria-label', pattern: /(\d+)\s*reviews?/i },
                { type: 'attribute', value: 'aria-label', pattern: /(\d+)\s*recensioni/i },
                { type: 'content', pattern: /\(?(\d+)\)?/ },
                { type: 'selector', value: 'span.F7nice' },
                { type: 'selector', value: '.UY7F9' }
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
                // Detail page selectors
                { type: 'attribute', value: 'href', selector: 'button[data-item-id^="phone"]', pattern: /tel:(.*)/, multi: true },
                { type: 'attribute', value: 'aria-label', selector: 'button[data-item-id^="phone"]', pattern: /(?:call|chiama|telefono)\s+(.*)/i, multi: true },
                { type: 'content', selector: 'button[data-item-id^="phone"] .Io6YTe', multi: true },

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
                { type: 'content', selector: 'button[jsaction*="category"]' },
                { type: 'content', selector: 'span.DkEaL' },
                { type: 'content', selector: '.fontBodyMedium > span > span' },
                { type: 'content', selector: '.W4Efsd:last-child .W4Efsd:first-child span:first-child' }
            ]
        };
    }

    /**
     * Extract all fields from a container
     */
    extractAll(container) {
        const result = {};

        for (const [field, strategies] of Object.entries(this.strategies)) {
            result[field] = this.extractField(container, strategies);
        }

        return result;
    }

    /**
     * Extract a single field using defined strategies
     */
    extractField(container, strategies) {
        for (const strategy of strategies) {
            try {
                const value = this.executeStrategy(container, strategy);
                if (value) {
                    // Specific validation for website
                    if (this.looksLikeUrl(value)) {
                        if (this.isExcludedDomain(value)) continue;
                        // Ensure protocol
                        return value.startsWith('http') ? value : 'https://' + value;
                    }
                    return value;
                }
            } catch (e) {
                // Strategy failed, try next
            }
        }
        return null;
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


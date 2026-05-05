/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - DOM Observer
 * Robust business listing detection with selector fallbacks
 * Optimized for manual scrolling workflow
 * 
 * PATCHED: Added website text extraction fallback for hotels
 */

import { CONFIG, getElements } from '../../lib/config.js';
import { logger, debounce, isInViewport, isValidPhone } from '../../lib/utils.js';
import { SelectorEngine } from '../../lib/SelectorEngine.js';
// BUG #12 FIX: Use centralized phone normalization
import { normalizePhone } from '../../lib/phone-normalizer.js';
// Step 03-03: Sanitize DOM-extracted data before messaging
import { sanitizeBusinessData } from '../../lib/sanitize.js';

/**
 * Simple LRU Cache to prevent memory leaks
 */
class LRUCache {
    constructor(maxSize) {
        this.maxSize = maxSize;
        this.cache = new Map();
    }

    add(key) {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxSize) {
            this.cache.delete(this.cache.keys().next().value);
        }
        this.cache.set(key, true);
    }

    has(key) {
        return this.cache.has(key);
    }

    clear() {
        this.cache.clear();
    }

    get size() {
        return this.cache.size;
    }
}

export class DOMObserver {
    // BLOCK-3 FIX (MED-009): Maximum queue size - extreme safety limit
    // Very high (50k) - only triggers if something goes catastrophically wrong
    static MAX_PROCESSING_QUEUE_SIZE = 50000;
    // BLOCK-3 FIX (CRIT-006): Max time (ms) to wait for IntersectionObserver before cleanup
    static PENDING_ELEMENT_TIMEOUT = 60000; // 60 seconds

    constructor(config, onNewBusiness) {
        this.config = config;
        this.onNewBusiness = onNewBusiness;
        this.observer = null;
        this.intersectionObserver = null;
        // BUG-012 FIX: Use CONFIG value instead of hardcoded 10000
        this.processedUrls = new LRUCache(CONFIG.limits.LRU_CACHE_SIZE || 10000);
        this.processingQueue = [];
        this.isProcessing = false;

        this.debouncedProcess = debounce(() => this.processQueue(), 500);
        this.selectorEngine = new SelectorEngine(config);
        this.elementToUrl = new WeakMap();
        // BLOCK-3 FIX (CRIT-006): Track pending elements with timestamps for cleanup
        this._pendingElements = new Map(); // element -> { url, addedAt }
        this._cleanupInterval = null;
        // R10: telemetry flush interval. Content scripts cannot directly access
        // the SW's Statistics singleton; we batch the engine's per-strategy
        // hit/miss counts and ship them via chrome.runtime every 60s, which the
        // SW handler hands to recordSelectorTelemetry.
        this._telemetryFlushInterval = null;
    }

    /**
     * Start observing
     */
    start() {
        logger.info('Starting DOM observer...');

        this.observer = new MutationObserver((mutations) => {
            this.handleMutations(mutations);
        });

        this.observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        // BUG-013 FIX: Increased randomization range (50-500px) for better anti-detection
        // Original was 100-300px which was too narrow and could form detectable patterns
        const randomMargin = Math.floor(Math.random() * 450) + 50;
        this.intersectionObserver = new IntersectionObserver(
            (entries) => this.handleIntersection(entries),
            {
                // BUG-013 FIX: Also randomize threshold slightly
                threshold: 0.05 + Math.random() * 0.1, // 0.05 to 0.15
                rootMargin: `${randomMargin}px`
            }
        );

        this.processExistingBusinesses();

        // BLOCK-3 FIX (CRIT-006): Start cleanup interval for orphaned pending elements
        this._cleanupInterval = setInterval(() => this._cleanupOrphanedElements(), 30000);

        // R10: periodic selector-telemetry flush to background. Reset of
        // local counters happens after a successful send so we never lose
        // data on transient message failures.
        this._telemetryFlushInterval = setInterval(() => this._flushSelectorTelemetry(), 60000);

        logger.info('DOM observer started');
    }

    /**
     * R10: ship selector telemetry to the SW Statistics singleton via
     * chrome.runtime. Resets the local engine counters only on success.
     * Designed to never throw — telemetry must not break extraction.
     * @private
     */
    _flushSelectorTelemetry() {
        try {
            if (!this.selectorEngine || typeof this.selectorEngine.getTelemetry !== 'function') return;
            const snapshot = this.selectorEngine.getTelemetry();
            if (!snapshot || snapshot.length === 0) return;

            chrome.runtime.sendMessage(
                { action: 'selector_telemetry', payload: { snapshot } },
                (response) => {
                    // Treat both an explicit ack AND a missing response (port closed
                    // because no listener) as best-effort delivery. Never throw.
                    if (chrome.runtime.lastError) {
                        logger.debug(`[R10] telemetry send: ${chrome.runtime.lastError.message}`);
                        return;
                    }
                    if (response && response.ok) {
                        // Success: reset local counters so we don't double-send.
                        this.selectorEngine.resetTelemetry?.();
                    }
                }
            );
        } catch (err) {
            logger.debug(`[R10] telemetry flush skipped: ${err.message}`);
        }
    }

    /**
     * Stop observing
     */
    stop() {
        if (this.observer) {
            this.observer.disconnect();
            this.observer = null;
        }

        if (this.intersectionObserver) {
            this.intersectionObserver.disconnect();
            this.intersectionObserver = null;
        }

        // BLOCK-3 FIX (CRIT-006): Clear cleanup interval
        if (this._cleanupInterval) {
            clearInterval(this._cleanupInterval);
            this._cleanupInterval = null;
        }
        this._pendingElements.clear();

        // R10: stop the telemetry flush + send final snapshot before tear-down.
        if (this._telemetryFlushInterval) {
            clearInterval(this._telemetryFlushInterval);
            this._telemetryFlushInterval = null;
        }
        try { this._flushSelectorTelemetry(); } catch { /* best-effort */ }

        logger.info('DOM observer stopped');
    }

    /**
     * Handle mutations
     */
    handleMutations(mutations) {
        for (const mutation of mutations) {
            if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        this.checkForBusinesses(node);
                    }
                });
            }
        }
    }

    /**
     * Handle intersection (viewport visibility)
     */
    handleIntersection(entries) {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const url = this.elementToUrl.get(entry.target);
                if (url && !this.processedUrls.has(url)) {
                    this.addToProcessingQueue(entry.target, url);
                    if (this.intersectionObserver) {
                        this.intersectionObserver.unobserve(entry.target);
                    }
                    this.elementToUrl.delete(entry.target);
                    // BLOCK-3 FIX (CRIT-006): Remove from pending tracking
                    this._pendingElements.delete(entry.target);
                }
            }
        });
    }

    /**
     * Process existing businesses on page load
     */
    processExistingBusinesses() {
        logger.info('Processing existing businesses...');
        this.checkForBusinesses(document.body);
    }

    /**
     * Check element and its children for businesses
     */
    checkForBusinesses(element) {
        const allLinks = element.querySelectorAll('a[href*="/maps/place/"]');

        allLinks.forEach(link => {
            const url = this.extractBusinessUrl(link);

            if (url && !this.processedUrls.has(url)) {
                this.elementToUrl.set(link, url);
                // BLOCK-3 FIX (CRIT-006): Track pending element with timestamp
                this._pendingElements.set(link, { url, addedAt: Date.now() });
                this.intersectionObserver.observe(link);
            }
        });

        const fallbackLinks = getElements(CONFIG.selectors.businessLink, element);
        fallbackLinks.forEach(link => {
            const url = this.extractBusinessUrl(link);
            if (url && !this.processedUrls.has(url)) {
                this.addToProcessingQueue(link, url);
            }
        });
    }

    /**
     * Extract business URL from element
     */
    extractBusinessUrl(element) {
        let url = element.getAttribute('href');

        if (!url) {
            url = element.getAttribute('data-value');
        }

        if (!url || !url.includes('/maps/place/')) {
            return null;
        }

        try {
            const urlObj = new URL(url, window.location.href);
            return urlObj.origin + urlObj.pathname;
        } catch (e) {
            logger.warn('Invalid URL:', url);
            return null;
        }
    }

    /**
     * Add to processing queue
     */
    addToProcessingQueue(element, url) {
        // BLOCK-3 FIX (MED-009): Prevent unbounded queue growth
        if (this.processingQueue.length >= DOMObserver.MAX_PROCESSING_QUEUE_SIZE) {
            logger.warn(`[Queue] Max size (${DOMObserver.MAX_PROCESSING_QUEUE_SIZE}) reached, dropping oldest entries`);
            // Remove oldest 10% of queue to make room
            const removeCount = Math.floor(DOMObserver.MAX_PROCESSING_QUEUE_SIZE * 0.1);
            this.processingQueue.splice(0, removeCount);
        }
        this.processingQueue.push({ element, url });
        this.debouncedProcess();
    }

    /**
     * Process queue
     */
    async processQueue() {
        if (this.isProcessing) {
            return;
        }

        if (this.processingQueue.length === 0) {
            this.isProcessing = false;
            return;
        }

        this.isProcessing = true;

        while (this.processingQueue.length > 0) {
            const { element, url } = this.processingQueue.shift();

            if (this.processedUrls.has(url)) {
                continue;
            }

            this.processedUrls.add(url);

            try {
                const business = await this.extractBusinessData(element, url);

                if (business) {
                    this.onNewBusiness(business);
                }
            } catch (error) {
                logger.error('Error extracting business:', error);
            }

            await new Promise(resolve => setTimeout(resolve, 10));
        }

        this.isProcessing = false;
    }

    /**
     * Extract comprehensive business data
     * PATCHED: Added website text fallback for hotels
     */
    async extractBusinessData(element, url) {
        try {
            // ═════════════════════════════════════════════════════════════
            // CS-001 FIX: Log which container strategy succeeded
            // Helps debugging when extraction fails
            // ═════════════════════════════════════════════════════════════
            let container = null;
            let containerStrategy = 'none';

            // Strategy 1: Semantic role (most reliable)
            container = element.closest('[role="article"]');
            if (container) {
                containerStrategy = 'role=article';
            } else {
                // Strategy 2: jsaction attribute (common in GMB)
                container = element.closest('div[jsaction]');
                if (container) {
                    containerStrategy = 'jsaction';
                } else {
                    // Strategy 3: Parent traversal fallback
                    container = element.parentElement?.parentElement;
                    if (container) {
                        containerStrategy = 'parent²';
                    }
                }
            }

            if (!container) {
                logger.warn('[CS-001] No container found for business - all strategies failed');
                return null;
            }

            logger.debug(`[CS-001] Container found via strategy: ${containerStrategy}`);

            const extractedData = this.selectorEngine.extractAll(container);

            const business = {
                googleMapsUrl: url,
                timestamp: Date.now(),
                emailScraped: false,
                title: extractedData.title || 'Unknown',
                rating: extractedData.rating ? parseFloat(extractedData.rating) : null,
                reviews: extractedData.reviews ? parseInt(extractedData.reviews) : null,
                website: extractedData.website,
                phone: extractedData.phone,
                address: extractedData.address,
                category: extractedData.category || 'Uncategorized'
            };

            // ========== PATCH: Website fallback for hotels ==========
            // Now handled by SelectorEngine strategies

            // Normalize phone
            if (business.phone) {
                if (Array.isArray(business.phone)) {
                    const validPhones = business.phone
                        .filter(p => isValidPhone(p))
                        .map(p => normalizePhone(p));
                    business.phone = [...new Set(validPhones)].join(' / ');
                } else {
                    if (isValidPhone(business.phone)) {
                        business.phone = normalizePhone(business.phone);
                    } else {
                        business.phone = null;
                    }
                }
            }

            // M1-PERF1: Cache container.innerText to avoid double reflow
            const containerText = container.innerText || '';

            // Phone fallback
            if (!business.phone) {
                const extractedPhone = this.extractPhone(containerText);
                if (extractedPhone) {
                    business.phone = extractedPhone;
                    logger.debug(`Phone extracted via fallback regex: ${extractedPhone}`);
                }
            }

            // ========== ITALIAN B2B FEATURE: Extract Opening Hours ==========
            // Hours appear in list view as: "Chiuso · Apre mar alle ore 09:30"
            // Or: "Aperto · Chiude alle ore 19:30"
            // Or: "Aperto 24 ore"
            const hoursPatterns = [
                // Italian: "Chiuso · Apre [day] alle ore HH:MM"
                /(?:Chiuso|Aperto)\s*[·•]\s*(?:Apre|Chiude)\s+(?:\w+\s+)?alle\s+ore\s+(\d{1,2}[:.]\d{2})/i,
                // Italian: "Aperto 24 ore"
                /(Aperto\s+24\s+ore)/i,
                // Italian: "Orario: Lun-Ven 9-13 / 15-19"
                /Orario[:\s]+([^\n]+)/i,
                // Generic time range: "09:00 - 18:00" or "9:00-18:00"
                /(\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2})/
            ];

            for (const pattern of hoursPatterns) {
                const match = containerText.match(pattern);
                if (match) {
                    // For patterns that capture full context, use match[0]
                    // For "Chiuso/Aperto" pattern, reconstruct the full string
                    if (pattern === hoursPatterns[0]) {
                        // Find the full hours context
                        const fullMatch = containerText.match(/(?:Chiuso|Aperto)\s*[·•]\s*(?:Apre|Chiude)\s+(?:\w+\s+)?alle\s+ore\s+\d{1,2}[:.]\d{2}/i);
                        if (fullMatch) {
                            business.openingHours = fullMatch[0].trim();
                        }
                    } else {
                        business.openingHours = match[0].trim();
                    }
                    break;
                }
            }

            // ═══════════════════════════════════════════════════════════════════════════════
            // CS-004 FIX: Use strict boolean check to prevent data leak
            // If CONFIG.isDevelopment is undefined (not explicitly false), rawText won't leak
            // rawText is only useful for debugging extraction issues in development
            // ═══════════════════════════════════════════════════════════════════════════════
            if (CONFIG.isDevelopment === true) {
                business.rawText = containerText.substring(0, 500);
            }

            // Step 03-03: Sanitize all string fields before messaging
            const safeBusiness = sanitizeBusinessData(business);

            logger.info('Extracted business:', safeBusiness.title, safeBusiness.website ? `(${safeBusiness.website})` : '(no website)');
            return safeBusiness;

        } catch (error) {
            logger.error('Business extraction error:', error);
            return null;
        }
    }

    /**
     * Force collect ALL businesses on page immediately
     * Bypasses IntersectionObserver for Turbo mode
     */
    forceCollectAll() {
        logger.info('[FORCE COLLECT] Starting immediate collection of all businesses...');

        // Find ALL business links on the page
        const allLinks = document.querySelectorAll('a[href*="/maps/place/"]');

        logger.info(`[FORCE COLLECT] Found ${allLinks.length} business links`);

        let addedCount = 0;

        allLinks.forEach(link => {
            const url = this.extractBusinessUrl(link);

            if (url && !this.processedUrls.has(url)) {
                // Add directly to processing queue (skip IntersectionObserver)
                this.addToProcessingQueue(link, url);
                addedCount++;
            }
        });

        logger.info(`[FORCE COLLECT] Added ${addedCount} new businesses to queue`);

        // Process queue immediately (don't wait for debounce)
        this.processQueue();

        return {
            found: allLinks.length,
            added: addedCount,
            alreadyProcessed: allLinks.length - addedCount
        };
    }

    /**
     * Extract phone number from text (GMB only)
     */
    extractPhone(text) {
        if (!text) return null;

        const patterns = CONFIG.extraction.phone.gmbPatterns;

        for (const pattern of patterns) {
            const match = text.match(pattern);
            if (match) {
                const phone = match[0];
                if (isValidPhone(phone)) {
                    return normalizePhone(phone);
                }
            }
        }

        return null;
    }

    // BUG #12 FIX: Phone validation methods moved to lib/phone-normalizer.js

    /**
     * BLOCK-3 FIX (CRIT-006): Cleanup orphaned pending elements
     * Elements that were added to IntersectionObserver but never fired
     * (e.g., user scrolled away before they became visible)
     */
    _cleanupOrphanedElements() {
        const now = Date.now();
        let cleanedCount = 0;

        for (const [element, data] of this._pendingElements.entries()) {
            if (now - data.addedAt > DOMObserver.PENDING_ELEMENT_TIMEOUT) {
                // Element has been pending too long - clean it up
                this.elementToUrl.delete(element);
                this._pendingElements.delete(element);
                if (this.intersectionObserver) {
                    this.intersectionObserver.unobserve(element);
                }
                cleanedCount++;
            }
        }

        if (cleanedCount > 0) {
            logger.debug(`[Cleanup] Removed ${cleanedCount} orphaned pending elements`);
        }
    }

    /**
     * Get statistics
     */
    getStats() {
        return {
            processed: this.processedUrls.size,
            queued: this.processingQueue.length,
            isProcessing: this.isProcessing
        };
    }

    /**
     * Reset (clear processed URLs)
     */
    reset() {
        this.processedUrls.clear();
        this.processingQueue = [];
        logger.info('Observer reset');
    }
}

export default DOMObserver;

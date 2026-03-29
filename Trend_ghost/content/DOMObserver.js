/**
 * TREND_GHOST - DOM Observer
 * Automatically captures all business listings from Google Maps
 * Uses MutationObserver + IntersectionObserver for efficient detection
 */

import { CONFIG, getElements } from '../lib/config.js';
import { logger, debounce, isValidPhone, normalizePhone } from '../lib/utils.js';
import { SelectorEngine } from '../lib/SelectorEngine.js';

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
    constructor(onNewBusiness) {
        this.onNewBusiness = onNewBusiness;
        this.observer = null;
        this.intersectionObserver = null;
        this.processedUrls = new LRUCache(CONFIG.limits.LRU_CACHE_SIZE || 10000);
        this.processingQueue = [];
        this.isProcessing = false;

        this.debouncedProcess = debounce(() => this.processQueue(), 300);
        this.selectorEngine = new SelectorEngine();
        this.elementToUrl = new WeakMap();
    }

    /**
     * Start observing
     */
    start() {
        logger.info('Starting DOM observer...');

        // MutationObserver for new elements
        this.observer = new MutationObserver((mutations) => {
            this.handleMutations(mutations);
        });

        this.observer.observe(document.body, {
            childList: true,
            subtree: true
        });

        // IntersectionObserver for viewport visibility
        const randomMargin = Math.floor(Math.random() * 450) + 50;
        this.intersectionObserver = new IntersectionObserver(
            (entries) => this.handleIntersection(entries),
            {
                threshold: 0.05 + Math.random() * 0.1,
                rootMargin: `${randomMargin}px`
            }
        );

        // Process existing businesses on page
        this.processExistingBusinesses();
        logger.info('DOM observer started');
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
        // Primary selector
        const allLinks = element.querySelectorAll('a[href*="/maps/place/"]');

        allLinks.forEach(link => {
            const url = this.extractBusinessUrl(link);

            if (url && !this.processedUrls.has(url)) {
                this.elementToUrl.set(link, url);
                if (this.intersectionObserver) {
                    this.intersectionObserver.observe(link);
                }
            }
        });

        // Fallback selectors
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
        this.processingQueue.push({ element, url });
        this.debouncedProcess();
    }

    /**
     * Process queue
     */
    async processQueue() {
        if (this.isProcessing) return;

        if (this.processingQueue.length === 0) {
            this.isProcessing = false;
            return;
        }

        this.isProcessing = true;

        while (this.processingQueue.length > 0) {
            const { element, url } = this.processingQueue.shift();

            if (this.processedUrls.has(url)) continue;

            this.processedUrls.add(url);

            try {
                const business = await this.extractBusinessData(element, url);

                if (business) {
                    this.onNewBusiness(business);
                }
            } catch (error) {
                logger.error('Error extracting business:', error);
            }

            // Small delay between extractions
            await new Promise(resolve => setTimeout(resolve, 10));
        }

        this.isProcessing = false;
    }

    /**
     * Extract comprehensive business data
     */
    async extractBusinessData(element, url) {
        try {
            const container = element.closest('[role="article"]') ||
                element.closest('div[jsaction]') ||
                element.parentElement?.parentElement;

            if (!container) {
                logger.warn('No container found for business');
                return null;
            }

            const extractedData = this.selectorEngine.extractAll(container);

            const business = {
                id: this.generateId(url),
                googleMapsUrl: url,
                timestamp: Date.now(),
                title: extractedData.title || 'Unknown',
                rating: extractedData.rating ? parseFloat(extractedData.rating) : null,
                reviews: extractedData.reviews ? parseInt(extractedData.reviews) : null,
                website: extractedData.website,
                phone: extractedData.phone,
                address: extractedData.address,
                category: extractedData.category || 'Uncategorized'
            };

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

            // Phone fallback via regex
            if (!business.phone) {
                const containerText = container.innerText || '';
                const extractedPhone = this.extractPhone(containerText);
                if (extractedPhone) {
                    business.phone = extractedPhone;
                }
            }

            // Category fallback
            if (!business.category || business.category === 'Uncategorized') {
                const categoryElement = container.querySelector('[jsaction*="category"]') ||
                    container.querySelector('.fontBodySmall');
                if (categoryElement) {
                    business.category = categoryElement.innerText.trim();
                }
            }

            // Extract city from URL
            business.city = this.extractCityFromUrl();

            logger.info('Extracted:', business.title,
                business.phone ? `📞` : '',
                business.website ? '🌐' : '');

            return business;

        } catch (error) {
            logger.error('Business extraction error:', error);
            return null;
        }
    }

    /**
     * Generate stable ID from URL
     */
    generateId(url) {
        const match = url.match(/\/maps\/place\/([^/]+)/);
        if (match) {
            return match[1].substring(0, 50);
        }
        return url.substring(0, 50);
    }

    /**
     * Extract city from current URL
     */
    extractCityFromUrl() {
        const m = location.href.match(/search\/([^/@]+)/);
        if (m) return decodeURIComponent(m[1]).split('+')[0];
        return 'unknown';
    }

    /**
     * Force collect ALL businesses on page immediately
     * Bypasses IntersectionObserver for immediate collection
     */
    forceCollectAll() {
        logger.info('[FORCE COLLECT] Starting immediate collection...');

        const allLinks = document.querySelectorAll('a[href*="/maps/place/"]');
        logger.info(`[FORCE COLLECT] Found ${allLinks.length} business links`);

        let addedCount = 0;

        allLinks.forEach(link => {
            const url = this.extractBusinessUrl(link);

            if (url && !this.processedUrls.has(url)) {
                this.addToProcessingQueue(link, url);
                addedCount++;
            }
        });

        logger.info(`[FORCE COLLECT] Added ${addedCount} new businesses to queue`);

        // Process immediately
        this.processQueue();

        return {
            found: allLinks.length,
            added: addedCount,
            alreadyProcessed: allLinks.length - addedCount
        };
    }

    /**
     * Extract phone number from text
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

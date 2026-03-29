/**
 * TREND_GHOST - Configuration
 * Simplified config for GMB scraping
 */

export const CONFIG = {
    // Database
    db: {
        name: 'TrendGhost_DB_v1',
        version: 1,
        stores: {
            businesses: 'businesses'
        }
    },

    // Selectors with fallback chains for Google Maps
    selectors: {
        businessLink: [
            'a[href*="/maps/place/"][aria-label]',
            'a[data-value*="maps/place/"]',
            'div[role="article"] a[href*="/maps/place/"]',
            'a.hfpxzc',
            '[jsaction*="pane"] a[href*="/maps/place/"]'
        ],
        scrollContainer: [
            'div[role="feed"]',
            'div.m6QErb[aria-label]',
            'div[tabindex="-1"][aria-label]'
        ],
        businessCard: [
            'div[role="article"]',
            'div.Nv2PK',
            'div[jsaction*="mouseover"]'
        ]
    },

    // Data extraction patterns
    extraction: {
        phone: {
            gmbPatterns: [
                /\+39\s*3\d{2}\s*\d{3}\s*\d{4}/,      // Italian mobile
                /\+39\s*0\d{1,4}\s*\d{4,8}/,         // Italian landline
                /\b3\d{2}\s*\d{3}\s*\d{4}\b/,        // Mobile without prefix
                /\b0\d{1,4}\s*\d{4,8}\b/             // Landline without prefix
            ]
        }
    },

    // Limits
    limits: {
        LRU_CACHE_SIZE: 10000
    },

    // Feature flags
    isDevelopment: false
};

/**
 * Get element using selector fallback chain
 */
export function getElement(selectorArray, parent = document) {
    for (const selector of selectorArray) {
        const element = parent.querySelector(selector);
        if (element) return element;
    }
    return null;
}

/**
 * Get all elements using fallback chain
 */
export function getElements(selectorArray, parent = document) {
    for (const selector of selectorArray) {
        const elements = parent.querySelectorAll(selector);
        if (elements.length > 0) return elements;
    }
    return [];
}

export default CONFIG;

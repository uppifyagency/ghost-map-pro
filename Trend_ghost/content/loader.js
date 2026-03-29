/**
 * TREND_GHOST - Content Script Loader
 * Entry point for Google Maps page injection
 */

console.log('[TREND_GHOST] Content script loader executing on:', window.location.href);

(async () => {
    try {
        const src = chrome.runtime.getURL('content/scraper.js');
        await import(src);
        console.log('[TREND_GHOST] ✓ Scraper module loaded');
    } catch (error) {
        console.error('[TREND_GHOST] ✗ Failed to load scraper:', error);
    }
})();

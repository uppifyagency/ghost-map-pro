/**
 * TREND_GHOST - Enhanced Google Maps Scraper
 * Uses DOMObserver to automatically capture ALL businesses from the list
 * Scroll to discover more, no need to click each one!
 */

import { DOMObserver } from './DOMObserver.js';

// ═══════════════════════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════════════════════

let observer = null;
let isRunning = false;
let stats = { found: 0, saved: 0, errors: 0 };

// ═══════════════════════════════════════════════════════════════════════════════
// BUSINESS HANDLER
// ═══════════════════════════════════════════════════════════════════════════════

async function handleNewBusiness(business) {
    stats.found++;

    console.log(`[TREND_GHOST] 📍 Found: ${business.title}`,
        business.category ? `(${business.category})` : '',
        business.rating ? `⭐${business.rating}` : '');

    // Send to background for storage
    try {
        await chrome.runtime.sendMessage({
            action: 'save_businesses',
            payload: { businesses: [business] }
        });
        stats.saved++;
    } catch (e) {
        stats.errors++;
        console.error('[TREND_GHOST] Save error:', e);
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// SCRAPING CONTROLS
// ═══════════════════════════════════════════════════════════════════════════════

function startScraping() {
    if (isRunning) {
        return { status: 'already_running', stats: getStats() };
    }

    console.log('[TREND_GHOST] 🚀 Starting auto-capture mode...');
    console.log('[TREND_GHOST] 📜 Scroll the list to discover businesses!');

    // Initialize observer if needed
    if (!observer) {
        observer = new DOMObserver(handleNewBusiness);
    }

    observer.start();
    isRunning = true;

    // Force initial collection
    setTimeout(() => {
        if (isRunning && observer) {
            observer.forceCollectAll();
        }
    }, 500);

    return { status: 'started', stats: getStats() };
}

function stopScraping() {
    if (!isRunning) {
        return { status: 'not_running', stats: getStats() };
    }

    console.log('[TREND_GHOST] ⏹ Stopping scraper...');

    if (observer) {
        observer.stop();
    }

    isRunning = false;

    console.log('[TREND_GHOST] 📊 Final stats:', stats);

    return { status: 'stopped', stats: getStats() };
}

function forceScan() {
    if (!observer) {
        observer = new DOMObserver(handleNewBusiness);
    }

    if (!isRunning) {
        observer.start();
        isRunning = true;
    }

    const result = observer.forceCollectAll();
    console.log(`[TREND_GHOST] 🔄 Force scan: added ${result.added} new businesses`);

    return { status: 'scanned', ...result, stats: getStats() };
}

function reset() {
    if (observer) {
        observer.reset();
    }
    stats = { found: 0, saved: 0, errors: 0 };
    console.log('[TREND_GHOST] 🔄 Reset complete');

    return { status: 'reset', stats: getStats() };
}

function getStats() {
    const observerStats = observer?.getStats() || { processed: 0, queued: 0 };
    return {
        ...stats,
        processed: observerStats.processed,
        queued: observerStats.queued,
        isRunning
    };
}

// ═══════════════════════════════════════════════════════════════════════════════
// MESSAGE HANDLER
// ═══════════════════════════════════════════════════════════════════════════════

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const { action } = message;

    console.log('[TREND_GHOST] Message:', action);

    let response;

    switch (action) {
        case 'start_scraping':
            response = startScraping();
            break;

        case 'stop_scraping':
            response = stopScraping();
            break;

        case 'force_collect_all':
        case 'force_scan':
            response = forceScan();
            break;

        case 'get_stats':
            response = { stats: getStats() };
            break;

        case 'reset':
            response = reset();
            break;

        default:
            response = { error: 'Unknown action' };
    }

    sendResponse(response);
    return true;
});

// ═══════════════════════════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════════════════════════

console.log('[TREND_GHOST] ✅ Scraper ready (Auto-capture mode)');
console.log('[TREND_GHOST] ℹ️  Open side panel and click "Start Scraping"');
console.log('[TREND_GHOST] ℹ️  Then scroll the Google Maps list to capture businesses');

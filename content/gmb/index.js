/**
 * MIT License
 * Copyright (c) 2025 Ghost Map Pro Team
 * https://github.com/ghost-map-pro
 */

/**
 * Ghost Map Pro - Content Script (Manual Scrolling Mode)
 * User scrolls manually, we just observe and capture data
 */

import { DOMObserver } from './observer.js';
import { CONFIG } from '../../lib/config.js';
import { logger } from '../../lib/utils.js';

logger.info('Content script loaded');

// State
let observer = null;
let isMonitoring = false;

/**
 * Initialize observer
 */
function initialize() {
    if (observer) {
        logger.warn('Observer already initialized');
        return;
    }

    try {
        observer = new DOMObserver(CONFIG, handleNewBusiness);
        logger.info('Observer initialized');
    } catch (error) {
        logger.error('Failed to initialize observer:', error);
    }
}

/**
 * Start monitoring
 */
function startMonitoring() {
    if (!observer) {
        initialize();
    }

    if (isMonitoring) {
        logger.info('Already monitoring');
        return { status: 'already_running' };
    }

    try {
        observer.start();
        isMonitoring = true;
        logger.info('Monitoring started - Scroll manually to discover businesses');

        return { status: 'started' };
    } catch (error) {
        logger.error('Failed to start monitoring:', error);
        return { status: 'error', error: error.message };
    }
}

/**
 * Stop monitoring
 */
function stopMonitoring() {
    if (!isMonitoring) {
        return { status: 'not_running' };
    }

    try {
        if (observer) {
            observer.stop();
        }
        isMonitoring = false;
        logger.info('Monitoring stopped');

        return { status: 'stopped', stats: observer?.getStats() };
    } catch (error) {
        logger.error('Failed to stop monitoring:', error);
        return { status: 'error', error: error.message };
    }
}

/**
 * Get current status
 */
function getStatus() {
    return {
        isMonitoring,
        stats: observer?.getStats() || { processed: 0 },
        pageUrl: window.location.href
    };
}

/**
 * Reset observer (clear processed businesses)
 */
function reset() {
    if (observer) {
        observer.reset();
        return { status: 'reset' };
    }
    return { status: 'no_observer' };
}

/**
 * Handle new business found
 */
function handleNewBusiness(business) {
    logger.info('New business found:', business.title);

    // BLOCK-8 FIX (MED-008): Add retry logic for sendMessage with exponential backoff
    const maxRetries = 3;
    const sendWithRetry = async (attempt = 1) => {
        try {
            const response = await chrome.runtime.sendMessage({
                action: 'business_found',
                payload: business
            });
            logger.debug('Business saved:', response);
        } catch (error) {
            // Check if extension context became invalid
            if (chrome.runtime.lastError || error.message?.includes('Extension context invalidated')) {
                if (attempt < maxRetries) {
                    const delay = Math.pow(2, attempt) * 100; // 200ms, 400ms, 800ms
                    logger.warn(`sendMessage retry ${attempt}/${maxRetries} in ${delay}ms`);
                    await new Promise(r => setTimeout(r, delay));
                    return sendWithRetry(attempt + 1);
                }
            }
            logger.error('Failed to save business after retries:', error);
        }
    };

    sendWithRetry();
}

/**
 * Message listener
 * AUDIT FIX #2: Ignore offscreen-targeted messages to prevent race condition
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // AUDIT FIX #2: Ignore messages targeted to offscreen document
    if (message.target === 'offscreen') {
        return false; // Not for us
    }

    // Ignore internal messages that are not for this content script
    if (message.action === 'parse_html' || message.action === 'ping') {
        return false; // Don't respond
    }

    logger.debug('Message received:', message.action);

    try {
        let response;

        switch (message.action) {
            case 'start_scraping':
                response = startMonitoring();
                break;

            // @deprecated 2026-05-07 (audit): no UI caller located in ui/*.js.
            // Likely DevTools-console-only. Candidate for removal in v9.13 if logs
            // confirm zero invocations across users.
            case 'force_collect_all':
                // Force immediate collection of all businesses (Turbo mode)
                if (!observer) {
                    initialize();
                }
                if (!isMonitoring) {
                    observer.start();
                    isMonitoring = true;
                }
                const collectResult = observer.forceCollectAll();
                response = {
                    status: 'collected',
                    ...collectResult
                };
                break;

            case 'stop_scraping':
                response = stopMonitoring();
                break;

            // @deprecated 2026-05-07 (audit): no UI caller located. DevTools-only.
            case 'get_status':
                response = getStatus();
                break;

            // @deprecated 2026-05-07 (audit): no UI caller located. DevTools-only.
            case 'reset':
                response = reset();
                break;

            default:
                // Don't respond to unknown actions to avoid race conditions
                return false;
        }

        sendResponse(response);
    } catch (error) {
        logger.error('Message handler error:', error);
        sendResponse({ status: 'error', error: error.message });
    }

    return true; // Keep channel open for async responses
});

// Auto-initialize on load
initialize();

logger.info('Content script ready');

/**
 * =====================================================
 * WEBSITE EXTRACTOR - Gets websites from GMB detail pages
 * =====================================================
 * 
 * PROBLEM: Hotels don't show website in list view, only in detail panel.
 * SOLUTION: Visit each GMB URL and extract website from detail page.
 * 
 * This module should be integrated into the email scraping flow.
 */

import { logger } from '../lib/utils.js';
import {
    classifyExtractionOutcome,
    GOOGLE_BLOCKED_ERROR_CODE
} from './websiteExtractionDecision.js';
import { updateExistingBusiness, getBusinessesWithoutWebsite } from '../lib/db.js';
import { createSessionState } from '../lib/swState.js';

// =====================================================
// CONFIGURATION
// =====================================================

// SW-EVICTION-SAFE: const literal of config values, no mutation, no state.
const WEBSITE_EXTRACTION_CONFIG = {
    pageLoadWait: 3000,      // Wait for GMB page to load
    extractionTimeout: 8000, // Max time to wait for extraction
    batchSize: 5,            // Process 5 at a time
    delayBetween: 1000,      // Delay between extractions
    concurrency: 3           // Parallel tabs (FLAW-008)
};

// =====================================================
// STATE MANAGEMENT — MV3 SW EVICTION-SAFE (B5-1 fix)
// =====================================================
//
// The worker owns one batch. Keep the original keys separate so a checkpoint
// writes only the counters, cursor and at most three in-flight indices.
const STATE_DEFAULTS = Object.freeze({
    runId: null, isRunning: false, isPaused: false, outcome: null,
    total: 0, processed: 0, found: 0, errors: 0, blocked: 0
});
const websiteExtractionStateAPI = createSessionState('website_extraction.state', STATE_DEFAULTS);
const batchKeys = createSessionState('website_extraction.keys', []);

// SW-EVICTION-SAFE: restored before handling any command. The live batch
// also reserves the pool until its final write settles, including on error.
let batch = null;
// SW-EVICTION-SAFE: waiting workers are recreated from isPaused on wake.
let resumeGate;
let resumeWrite;
let resetsInProgress = 0;

// Invalidate before clearing the archive. A lookup can outlive the reset and
// even find a new business under the same key. Only the current batch may write.
export async function withWebsiteExtractionReset(reset) {
    resetsInProgress++;
    try {
        await restore();
        const run = batch;
        if (run) {
            run.shouldStop = true;
            releasePause(run);
            batch = null;
            chrome.runtime.sendMessage({
                action: 'website_extraction_reset', payload: { runId: run.runId }
            }).catch(() => {});
        }
        // Both clears queue behind any writes already submitted by the old batch.
        await Promise.all([websiteExtractionStateAPI.clear(), batchKeys.clear()]);
        return await reset();
    } finally {
        resetsInProgress--;
    }
}

function statusOf(run) {
    const { runId, isRunning, isPaused, outcome, total, processed, found, errors, blocked } = run;
    const current = processed + errors + blocked;
    return { runId, isRunning, isPaused, outcome, total, processed, found, errors, blocked,
        current, remaining: total - current };
}

async function checkpoint(run) {
    // Lookups already in flight can finish during Resume. Snapshot the pause
    // flag only after the write succeeds or fails, never while it is pending.
    if (resumeWrite) await resumeWrite.catch(() => {});
    if (batch !== run) return;
    // createSessionState serializes writes. Snapshot before joining its queue.
    return websiteExtractionStateAPI.set({ ...run, pending: [...run.pending], failures: [...run.failures] });
}

export async function getWebsiteExtractionStatus() {
    await restore();
    return statusOf({ ...STATE_DEFAULTS, ...await websiteExtractionStateAPI.get() });
}

export async function pauseWebsiteExtraction(runId) {
    await restore();
    const run = batch;
    if (!run?.isRunning || run.shouldStop) return { status: 'not_running' };
    if (runId !== undefined && runId !== run.runId) return { status: 'run_mismatch' };
    run.isPaused = true;
    try {
        await checkpoint(run);
    } catch (error) {
        releasePause(run);
        throw error;
    }
    if (batch !== run) return { status: 'not_running' };
    chrome.runtime.sendMessage({ action: 'website_extraction_paused', payload: statusOf(run) }).catch(() => {});
    return { status: 'paused' };
}

export async function resumeWebsiteExtraction() {
    await restore();
    const run = batch;
    if (!run?.isPaused) return { status: 'not_paused' };
    if (!resumeWrite) resumeWrite = websiteExtractionStateAPI.patch({ isPaused: false });
    try {
        await resumeWrite;
    } finally {
        resumeWrite = null;
    }
    if (batch !== run || run.shouldStop) return { status: 'not_running' };
    if (!run.isPaused) return { status: 'resumed' };
    releasePause(run);
    chrome.runtime.sendMessage({ action: 'website_extraction_resumed', payload: statusOf(run) }).catch(() => {});
    return { status: 'resumed' };
}

export async function stopWebsiteExtraction() {
    await restore();
    if (batch?.isRunning) {
        batch.shouldStop = true;
        releasePause(batch);
        await checkpoint(batch);
    }
    return { status: 'stopped' };
}

function releasePause(run) {
    if (batch !== run) return;
    run.isPaused = false;
    resumeGate?.resolve();
    resumeGate = null;
}

async function waitForResume(run) {
    while (run.isPaused && !run.shouldStop) {
        resumeGate ??= Promise.withResolvers();
        await resumeGate.promise;
    }
}

/** The direct reply retains the original stats shape. Status and events also
 * identify the batch, including if the caller's message channel times out. */
export async function extractMissingWebsites(dependencies = {}) {
    await restore();
    if (resetsInProgress) return { status: 'reset' };
    if (batch) {
        return { status: 'already_running', processed: 0, found: 0, errors: 0, blocked: 0 };
    }
    const runId = dependencies?.runId;
    batch = {
        ...STATE_DEFAULTS,
        runId: typeof runId === 'string' && runId ? runId : crypto.randomUUID(),
        pending: [], failures: [], cursor: 0
    };
    return runBatch(batch, dependencies || {});
}

async function finishBatch(run, outcome) {
    run.isRunning = false;
    run.isPaused = false;
    run.outcome = outcome;
    const payload = statusOf(run);
    await websiteExtractionStateAPI.set(payload);
    if (batch !== run) return;
    chrome.runtime.sendMessage({ action: 'website_extraction_finished', payload }).catch(() => {});
}

async function runBatch(run, dependencies = {}) {
    try {
        if (!run.isRunning) {
            run.isRunning = true;
            await checkpoint(run);
        }
        if (run.isPaused) await waitForResume(run);
        if (!run.shouldStop) await processBusinesses(run, dependencies);
        if (run.isPaused) await waitForResume(run);
        if (batch !== run) return { status: 'reset' };
        const { processed, found, errors, blocked } = run;
        const incomplete = errors || blocked || statusOf(run).remaining;
        const outcome = run.shouldStop && !run.aborted ? 'stopped'
            : incomplete ? 'partial' : run.total ? 'completed' : 'empty';
        await finishBatch(run, outcome);
        return { processed, found, errors, blocked };
    } catch (error) {
        if (batch !== run) return { status: 'reset' };
        await finishBatch(run, 'error');
        throw error;
    } finally {
        if (batch === run) {
            batch = null;
            // A terminal checkpoint never needs its key list again.
            if (run.total) batchKeys.set([]).catch(err => logger.warn('[WEBSITE EXTRACTOR] Key cleanup failed:', err));
        }
    }
}

async function processBusinesses(run, {
    getBusinessesWithoutWebsite: getMissingWebsites = getBusinessesWithoutWebsite,
    updateBusinessMerge: mergeBusiness = updateExistingBusiness,
    extractWebsiteFromGMB: extractWebsite = extractWebsiteFromGMB
}) {
    const businesses = await getMissingWebsites();
    if (batch !== run) return;
    let keys;
    if (run.total) {
        keys = await batchKeys.get();
        if (keys.length !== run.total) throw new Error('Missing website batch keys');
    } else {
        keys = businesses.map(b => b.googleMapsUrl);
        if (!keys.length) return;
        await batchKeys.set(keys);
        run.total = keys.length;
        await checkpoint(run);
    }
    if (batch !== run) return;
    const byKey = new Map(businesses.map(b => [b.googleMapsUrl, b]));
    const retry = [...run.pending];
    const progress = currentItem => {
        chrome.runtime.sendMessage({
            action: 'website_extraction_progress',
            payload: { ...statusOf(run), currentItem }
        }).catch(() => {});
    };
    progress('Extracting websites...');

    // When multiple lookups settle together, save their results in one
    // checkpoint. Serializing each worker separately skews the breaker.
    let saving;
    const saveProgress = () => {
        saving ??= Promise.resolve().then(() => {
            saving = null;
            return checkpoint(run);
        });
        return saving;
    };
    const worker = async workerId => {
        while (!run.shouldStop) {
            if (run.isPaused) {
                await waitForResume(run);
                continue;
            }
            if (!retry.length && run.cursor >= keys.length) return;
            const index = retry.shift() ?? run.cursor++;
            const business = byKey.get(keys[index]);
            // A key removed or filled while asleep is no longer eligible.
            if (!business) continue;
            if (!run.pending.includes(index)) run.pending.push(index);
            let currentItem = business.title;
            try {
                const website = await extractWebsite(business.googleMapsUrl);
                if (batch !== run) return;
                if (website) {
                    const saved = await mergeBusiness(business.googleMapsUrl, current =>
                        batch !== run || current.website?.trim() ? null : { website });
                    if (saved) run.found++;
                }
                run.processed++;
                run.failures[workerId] = 0;
            } catch (error) {
                if (error?.code === GOOGLE_BLOCKED_ERROR_CODE) run.blocked++;
                else run.errors++;
                // Keep the breaker per worker. Success elsewhere cannot mask a block.
                run.failures[workerId] = (run.failures[workerId] || 0) + 1;
                if (!run.shouldStop && run.failures[workerId] >= 5) {
                    run.aborted = run.shouldStop = true;
                    releasePause(run);
                    currentItem = `Aborted: 5 consecutive failures on Worker ${workerId + 1}`;
                }
            }
            if (batch !== run) return;
            run.pending.splice(run.pending.indexOf(index), 1);
            progress(currentItem);
            try {
                await saveProgress();
            } catch (error) {
                run.shouldStop = true;
                releasePause(run);
                throw error;
            }
            if (!run.failures[workerId] && !run.shouldStop && run.cursor < keys.length) {
                await sleep(WEBSITE_EXTRACTION_CONFIG.delayBetween);
            }
        }
    };
    // Never release the reservation while another worker can still write.
    const workers = Array.from({ length: WEBSITE_EXTRACTION_CONFIG.concurrency }, (_, i) => worker(i));
    const failed = (await Promise.allSettled(workers)).find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
}

// MV3 disallows top-level await. Share the restore promise with all commands.
// A waking paused batch waits before even reading the database.
// SW-EVICTION-SAFE: retry a failed session read on the next command.
let restoration;
function restore() {
    restoration ??= websiteExtractionStateAPI.get().then(saved => {
        if (!saved.isRunning || resetsInProgress) return;
        batch = { ...STATE_DEFAULTS, cursor: 0, pending: [], failures: [], ...saved };
        batch.runId ||= crypto.randomUUID();
        runBatch(batch).catch(err => logger.error('[WEBSITE EXTRACTOR] Recovery failed:', err));
    }).catch(error => {
        restoration = null;
        throw error;
    });
    return restoration;
}
restore().catch(err => logger.warn('[WEBSITE EXTRACTOR] State restore failed:', err));

// =====================================================
// EXTRACT WEBSITE FROM SINGLE GMB PAGE
// =====================================================

/**
 * Extract website from a Google Maps business page.
 *
 * B5-3 P0 FIX (2026-05-10): switched from `chrome.tabs.create({active:false})`
 * to `chrome.windows.create({type:'popup', state:'minimized'})`. Pre-fix,
 * processing 100 businesses opened+closed 100 tabs in the user's main
 * window — visible flickering, tab strip overflow, browsing disruption.
 * Post-fix: each tab is in its own minimized popup window — separated
 * from user's browsing, doesn't pollute the tab strip. Same pattern as
 * area-search.js multi-window scroll (line ~785).
 *
 * @param {string} googleMapsUrl - The Google Maps URL
 * @returns {Promise<string|null>} - Website URL or null
 */
async function extractWebsiteFromGMB(googleMapsUrl) {
    let windowId = null;
    let tabId = null;

    try {
        // B5-3 fix: popup window instead of tab in user's main window
        // (avoids tab-strip pollution and visible flicker during bulk
        // enrichment).
        //
        // 2026-05-15 FIX #3: previous attempt put the popup off-screen
        // (left/top: -10000) to hide it; Chrome 116+ rejects bounds that
        // place <50% of the window outside any visible display
        // ("Invalid value for bounds. Bounds must be at least 50%
        // within visible screen space"). And state:'minimized' throttles
        // JS so scripting.executeScript never resolves.
        //
        // Pragmatic landing zone: small 200×200 popup at (0,0) — fully
        // visible (passes the 50% rule), small enough to be unobtrusive,
        // focused:false so it doesn't steal user input. JS runs at full
        // throttle because the window is normal-state. Trade-off:
        // a small popup briefly appears in the top-left corner per
        // business. Better than a broken fallback.
        const popupWindow = await chrome.windows.create({
            url: googleMapsUrl,
            type: 'popup',
            focused: false,
            left: 0,
            top: 0,
            width: 200,
            height: 200
        });
        windowId = popupWindow.id;
        tabId = popupWindow.tabs?.[0]?.id;

        if (!tabId) {
            throw new Error('Popup window created but no tab id returned');
        }

        // Wait for page load
        await waitForTabLoad(tabId, WEBSITE_EXTRACTION_CONFIG.pageLoadWait);
        const finalTab = await chrome.tabs.get(tabId);
        const finalUrl = finalTab?.url;
        const outcome = classifyExtractionOutcome({ finalUrl });
        if (outcome === 'blocked') {
            const error = new Error('Google blocked website extraction');
            error.code = GOOGLE_BLOCKED_ERROR_CODE;
            throw error;
        }

        // B5-2 FIX (2026-05-10): wrap chrome.scripting.executeScript in
        // Promise.race so a hung page (CAPTCHA / infinite redirect /
        // blocked JS) cannot block this worker indefinitely. Pre-fix
        // `extractionTimeout` was declared in WEBSITE_EXTRACTION_CONFIG
        // but never enforced — chrome.scripting.executeScript has no
        // built-in timeout and no AbortSignal support in MV3.
        //
        // On timeout: throw EXTRACTION_TIMEOUT, fall through to existing
        // catch block which closes the tab and re-throws. clearTimeout
        // in finally so the success path doesn't keep the SW alive
        // unnecessarily.
        let extractionTimer;
        const extractionTimeoutP = new Promise((_, reject) => {
            extractionTimer = setTimeout(
                () => reject(new Error('EXTRACTION_TIMEOUT')),
                WEBSITE_EXTRACTION_CONFIG.extractionTimeout
            );
        });
        let results;
        try {
            results = await Promise.race([
                chrome.scripting.executeScript({
                    target: { tabId },
                    func: extractWebsiteFromPage
                }),
                extractionTimeoutP
            ]);
        } finally {
            clearTimeout(extractionTimer);
        }

        // Close popup window (closes the inner tab too)
        await chrome.windows.remove(windowId).catch(() => { });
        windowId = null;

        if (results && results[0] && results[0].result) {
            return results[0].result;
        }

        return null;

    } catch (error) {
        // Clean up popup window if still open (B5-3: window-level cleanup)
        if (windowId) {
            await chrome.windows.remove(windowId).catch(() => { });
        }
        throw error;
    }
}

/**
 * Function to inject into page to extract website
 * This runs in the context of the Google Maps page
 */
function extractWebsiteFromPage() {
    // Helper: Check if domain should be excluded
    // =========================================================================
    // ⚠️ BLOCK-M3: INLINE CONFIGURATION (Cannot import from CONFIG)
    // This function is injected into page context via chrome.scripting.executeScript
    // and cannot access ES6 imports. Keep in sync with CONFIG.extraction.email.blacklist
    // when adding new excluded domains.
    // =========================================================================
    function isExcluded(domain) {
        const excluded = [
            'google.', 'goo.gl', 'maps.', 'facebook.', 'instagram.',
            'twitter.', 'youtube.', 'booking.com', 'tripadvisor.',
            'expedia.', 'airbnb.', 'yelp.', 'paginegialle.'
        ];
        return excluded.some(ex => domain.toLowerCase().includes(ex));
    }

    // Helper: Check if string looks like a domain
    // B5-6 fix: TLD upper bound raised 6 → 24 to cover ICANN modern TLDs
    // (.museum, .versicherung, .construction, …). 24 chars covers all
    // currently-registered TLDs as of 2026.
    function looksLikeDomain(str) {
        if (!str || str.length < 4 || !str.includes('.')) return false;
        str = str.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
        const parts = str.split('.');
        if (parts.length < 2) return false;
        const tld = parts[parts.length - 1];
        return tld.length >= 2 && tld.length <= 24 && /^[a-z]+$/.test(tld);
    }

    // Strategy 1: Look for website button/link with data-item-id="authority"
    const authorityLink = document.querySelector('a[data-item-id="authority"]');
    if (authorityLink && authorityLink.href && !isExcluded(authorityLink.href)) {
        return authorityLink.href;
    }

    // Strategy 2: Look for "Sito web" or "Website" button
    const websiteButtons = document.querySelectorAll('a[aria-label*="sito" i], a[aria-label*="website" i], button[aria-label*="sito" i], button[aria-label*="website" i]');
    for (const btn of websiteButtons) {
        if (btn.href && !isExcluded(btn.href)) {
            return btn.href;
        }
        // Check data attributes
        const dataValue = btn.getAttribute('data-value') || btn.getAttribute('data-url');
        if (dataValue && !isExcluded(dataValue)) {
            return dataValue.startsWith('http') ? dataValue : 'https://' + dataValue;
        }
    }

    // Strategy 3: Look for direct links in the detail panel
    const mainPanel = document.querySelector('[role="main"]');
    if (mainPanel) {
        const links = mainPanel.querySelectorAll('a[href^="http"]');
        for (const a of links) {
            if (a.href && !isExcluded(a.href)) {
                return a.href;
            }
        }
    }

    // Strategy 4: Look for domain-like text (hotels often show "galzignano.it")
    const pageText = document.body.innerText || '';
    const domainPatterns = [
        /\b([a-z0-9][-a-z0-9]{0,62}\.it)\b/gi,
        /\b([a-z0-9][-a-z0-9]{0,62}\.com)\b/gi,
        /\b([a-z0-9][-a-z0-9]{0,62}\.eu)\b/gi,
        /\b([a-z0-9][-a-z0-9]{0,62}\.net)\b/gi,
        /\b([a-z0-9][-a-z0-9]{0,62}\.org)\b/gi
    ];

    for (const pattern of domainPatterns) {
        const matches = pageText.match(pattern);
        if (matches) {
            for (const match of matches) {
                if (looksLikeDomain(match) && !isExcluded(match)) {
                    return 'https://' + match.toLowerCase();
                }
            }
        }
    }

    // Strategy 5: Look for globe icon adjacent elements
    const infoRows = document.querySelectorAll('[data-item-id]');
    for (const row of infoRows) {
        const text = row.textContent || '';
        for (const pattern of domainPatterns) {
            const matches = text.match(pattern);
            if (matches) {
                for (const match of matches) {
                    if (looksLikeDomain(match) && !isExcluded(match)) {
                        return 'https://' + match.toLowerCase();
                    }
                }
            }
        }
    }

    return null;
}

// =====================================================
// HELPER FUNCTIONS
// =====================================================

/**
 * Wait for tab to finish loading
 */
async function waitForTabLoad(tabId, timeout) {
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
        try {
            const tab = await chrome.tabs.get(tabId);
            if (tab.status === 'complete') {
                // Extra wait for dynamic content
                await sleep(1000);
                return;
            }
        } catch (e) {
            // Tab might have been closed
            throw new Error('Tab closed during load');
        }
        await sleep(200);
    }

    // Timeout - proceed anyway
    await sleep(500);
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// =====================================================
// EXPORT
// =====================================================

export { extractWebsiteFromGMB, WEBSITE_EXTRACTION_CONFIG };
export default {
    extractMissingWebsites,
    extractWebsiteFromGMB,
    pauseWebsiteExtraction,
    resumeWebsiteExtraction,
    stopWebsiteExtraction,
    getWebsiteExtractionStatus
};

/**
 * Sidepanel Debounce Module
 * Step 01-04: M7-RACE1 - UI start/stop button debounce
 *
 * Provides debounced wrappers for start/stop scraping handlers
 * to prevent race conditions from rapid clicking.
 *
 * Debounce window: 500ms. First click executes immediately,
 * subsequent clicks within the window are ignored.
 * Button is disabled during the debounce period.
 */

const DEBOUNCE_MS = 500;

let startDebounceActive = false;
let stopDebounceActive = false;

/**
 * Executes the start scraping flow via chrome.tabs.sendMessage.
 * Mirrors the core logic from sidepanel.js startScraping().
 */
async function executeStartScraping() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url?.includes('google.com/maps')) {
        return;
    }
    await chrome.tabs.sendMessage(tab.id, { action: 'start_scraping' });
}

/**
 * Executes the stop scraping flow via chrome.tabs.sendMessage.
 * Mirrors the core logic from sidepanel.js stopScraping().
 */
async function executeStopScraping() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url?.includes('google.com/maps')) {
        await chrome.tabs.sendMessage(tab.id, { action: 'stop_scraping' });
    }
}

/**
 * Debounced start scraping handler.
 * Disables button for 500ms, dispatches exactly one message,
 * ignores rapid subsequent clicks.
 *
 * @param {HTMLButtonElement} btn - The start button element
 */
export function debouncedStartScraping(btn) {
    if (startDebounceActive) {
        return;
    }
    startDebounceActive = true;
    btn.disabled = true;

    executeStartScraping().finally(() => {
        setTimeout(() => {
            startDebounceActive = false;
            btn.disabled = false;
        }, DEBOUNCE_MS);
    });
}

/**
 * Debounced stop scraping handler.
 * Disables button for 500ms, dispatches exactly one message,
 * ignores rapid subsequent clicks.
 *
 * @param {HTMLButtonElement} btn - The stop button element
 */
export function debouncedStopScraping(btn) {
    if (stopDebounceActive) {
        return;
    }
    stopDebounceActive = true;
    btn.disabled = true;

    executeStopScraping().finally(() => {
        setTimeout(() => {
            stopDebounceActive = false;
            btn.disabled = false;
        }, DEBOUNCE_MS);
    });
}

/**
 * Resets debounce state. Useful for testing.
 */
export function resetDebounceState() {
    startDebounceActive = false;
    stopDebounceActive = false;
}

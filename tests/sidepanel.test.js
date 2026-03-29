/**
 * Sidepanel Tests
 *
 * Step 01-04: M7-RACE1 UI start/stop button debounce
 * Acceptance Criteria:
 * GIVEN the user rapidly clicks the start or stop button multiple times within 500ms
 * WHEN the click events fire
 * THEN only one chrome.tabs.sendMessage is dispatched
 * AND subsequent clicks within the debounce window are ignored
 * AND the button shows a disabled state during the debounce period
 * Test Budget: 3 behaviors x 2 = 6 max. Using 4 tests.
 *
 * Step 01-05: M7-MISS7 resetAll omits website extraction state
 * Acceptance Criteria:
 * GIVEN the user triggers a full reset via resetAll
 * WHEN the reset completes
 * THEN isExtractingWebsites is set to false
 * AND the website extraction progress bar is hidden
 * AND the website badge count is cleared to zero
 * Test Budget: 1 behavior (reset clears website state) x 2 = 2 max. Using 1 test.
 */

import { describe, test, expect } from './test-utils.js';
import {
    debouncedStartScraping,
    debouncedStopScraping,
    resetDebounceState
} from '../ui/sidepanel-debounce.js';
import { resetWebsiteExtractionState } from '../ui/sidepanel-reset.js';

// --- Test helpers ---

function createMockButton(id) {
    const btn = document.createElement('button');
    btn.id = id;
    btn.disabled = false;
    return btn;
}

/**
 * Spies on chrome.tabs.sendMessage and chrome.tabs.query,
 * returning a Google Maps tab and recording all sendMessage calls.
 */
function createMessageSpy() {
    const calls = [];
    const originalSendMessage = chrome.tabs.sendMessage;
    const originalQuery = chrome.tabs.query;

    chrome.tabs.sendMessage = (...args) => {
        calls.push(args);
        return Promise.resolve({ status: 'started' });
    };

    chrome.tabs.query = () => Promise.resolve([{
        id: 42,
        url: 'https://www.google.com/maps/search/restaurants'
    }]);

    return {
        calls,
        get callCount() { return calls.length; },
        restore() {
            chrome.tabs.sendMessage = originalSendMessage;
            chrome.tabs.query = originalQuery;
        }
    };
}

// --- Tests ---

describe('start and stop buttons debounce rapid clicks', () => {

    test('GIVEN rapid start clicks within 500ms THEN only one message is dispatched', async () => {
        resetDebounceState();
        const spy = createMessageSpy();

        try {
            const btn = createMockButton('startBtn');

            // Simulate 5 rapid clicks
            for (let i = 0; i < 5; i++) {
                debouncedStartScraping(btn);
            }

            // Allow the async handler to complete
            await new Promise(resolve => setTimeout(resolve, 50));

            expect(spy.callCount).toBe(1);
        } finally {
            spy.restore();
        }
    });

    test('GIVEN rapid stop clicks within 500ms THEN only one message is dispatched', async () => {
        resetDebounceState();
        const spy = createMessageSpy();

        try {
            const btn = createMockButton('stopBtn');

            // Simulate 5 rapid clicks
            for (let i = 0; i < 5; i++) {
                debouncedStopScraping(btn);
            }

            await new Promise(resolve => setTimeout(resolve, 50));

            expect(spy.callCount).toBe(1);
        } finally {
            spy.restore();
        }
    });

    test('GIVEN a start click THEN button is disabled during debounce period', async () => {
        resetDebounceState();
        const spy = createMessageSpy();

        try {
            const btn = createMockButton('startBtn');
            expect(btn.disabled).toBe(false);

            debouncedStartScraping(btn);

            // Disabled immediately
            expect(btn.disabled).toBe(true);

            // Re-enabled after debounce window (500ms)
            await new Promise(resolve => setTimeout(resolve, 600));
            expect(btn.disabled).toBe(false);
        } finally {
            spy.restore();
        }
    });

    test('GIVEN a stop click THEN button is disabled during debounce period', async () => {
        resetDebounceState();
        const spy = createMessageSpy();

        try {
            const btn = createMockButton('stopBtn');
            expect(btn.disabled).toBe(false);

            debouncedStopScraping(btn);

            // Disabled immediately
            expect(btn.disabled).toBe(true);

            // Re-enabled after debounce window (500ms)
            await new Promise(resolve => setTimeout(resolve, 600));
            expect(btn.disabled).toBe(false);
        } finally {
            spy.restore();
        }
    });
});

// --- Step 01-05: resetAll clears website extraction state and UI ---

/**
 * Creates a mock state object simulating active website extraction.
 */
function createActiveWebsiteState() {
    return {
        isExtractingWebsites: true,
        isWebsiteExtractionPaused: true,
        websiteProgress: { current: 15, total: 30, percent: 50 }
    };
}

/**
 * Creates mock DOM elements for website extraction UI.
 */
function createWebsiteElements() {
    const progressSection = document.createElement('div');
    progressSection.style.display = 'block';

    const progressBar = document.createElement('div');
    progressBar.style.width = '50%';

    const progressPercent = document.createElement('span');
    progressPercent.textContent = '50%';

    const progressStats = document.createElement('span');
    progressStats.textContent = '15 / 30';

    const progressMessage = document.createElement('span');
    progressMessage.textContent = 'Extracting...';

    const badge = document.createElement('span');
    badge.style.display = 'inline';
    badge.textContent = '12';

    return {
        websiteProgressSection: progressSection,
        websiteProgressBar: progressBar,
        websiteProgressPercent: progressPercent,
        websiteProgressStats: progressStats,
        websiteProgressMessage: progressMessage,
        missingWebsiteBadge: badge
    };
}

describe('resetAll clears website extraction state and UI', () => {

    test('GIVEN active website extraction WHEN resetAll completes THEN isExtractingWebsites is false AND progress bar is hidden AND badge count is cleared', () => {
        const state = createActiveWebsiteState();
        const elements = createWebsiteElements();

        // Act: call the reset function (driving port)
        resetWebsiteExtractionState(state, elements);

        // Assert: isExtractingWebsites is set to false
        expect(state.isExtractingWebsites).toBe(false);
        expect(state.isWebsiteExtractionPaused).toBe(false);
        expect(state.websiteProgress.current).toBe(0);
        expect(state.websiteProgress.total).toBe(0);
        expect(state.websiteProgress.percent).toBe(0);

        // Assert: website extraction progress bar is hidden
        expect(elements.websiteProgressSection.style.display).toBe('none');
        expect(elements.websiteProgressBar.style.width).toBe('0%');
        expect(elements.websiteProgressPercent.textContent).toBe('0%');
        expect(elements.websiteProgressStats.textContent).toBe('0 / 0');

        // Assert: website badge count is cleared to zero
        expect(elements.missingWebsiteBadge.style.display).toBe('none');
        expect(elements.missingWebsiteBadge.textContent).toBe('0');
    });
});

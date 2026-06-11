/**
 * Sidepanel Tests
 *
 * Step 01-05: M7-MISS7 resetAll omits website extraction state
 * Acceptance Criteria:
 * GIVEN the user triggers a full reset via resetAll
 * WHEN the reset completes
 * THEN isExtractingWebsites is set to false
 * AND the website extraction progress bar is hidden
 * AND the website badge count is cleared to zero
 * Test Budget: 1 behavior (reset clears website state) x 2 = 2 max. Using 1 test.
 *
 * Forensic #6 (2026-06-11): the former Step 01-04 debounce suite imported the
 * ui debounce helper module that was DELETED as dead code in wave4 (B9-1) —
 * run-wave4-cleanup-node.mjs explicitly asserts that file does not exist (and
 * scans this file for orphan references, so the module is deliberately not
 * named here). The stale import rejected the whole tests/index.html module
 * graph (all 23 browser suites). The 4 debounce tests targeted the removed
 * module's API, so they were removed with it, not re-pointed.
 */

import { describe, test, expect } from './test-utils.js';
import { resetWebsiteExtractionState } from '../ui/sidepanel-reset.js';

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

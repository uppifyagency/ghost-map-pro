/**
 * BUG-5 RED test — a Google /sorry or /recaptcha final URL must not be counted
 * as a genuine no-website result.
 *
 * Run: node tests/run-website-extractor-sorry-node.mjs
 */

import { classifyExtractionOutcome, GOOGLE_BLOCKED_ERROR_CODE } from '../background/websiteExtractionDecision.js';
import { captchaDetectionHook } from '../lib/NavigationHooks.js';
import { installMockChromeStorage } from '../lib/swState.js';

let passed = 0;
let failed = 0;

function check(label, actual, expected) {
    const isEqual = actual === expected;
    if (isEqual) {
        passed++;
        console.log(`  ok   ${label}`);
    } else {
        failed++;
        console.log(`  FAIL ${label}: expected ${expected}, got ${actual}`);
    }
}

console.log('\nBUG-5 — website extraction /sorry decision\n');

const blockedFinalUrls = [
    {
        label: 'Google .com /sorry with continue query',
        finalUrl: 'https://www.google.com/sorry/index?continue=https%3A%2F%2Fmaps.google.com%2F',
        websiteFound: true,
        pageLanguage: 'en',
        pageContent: 'Our systems have detected unusual traffic',
    },
    {
        label: 'Google .it /sorry stays blocked in Italian',
        finalUrl: 'https://www.google.it/sorry/index?continue=https%3A%2F%2Fmaps.google.it%2F',
        websiteFound: false,
        pageLanguage: 'it',
        pageContent: 'Le nostre norme rilevano traffico insolito',
    },
    {
        label: 'Maps host /sorry variant stays blocked',
        finalUrl: 'https://maps.google.com/sorry/?continue=https%3A%2F%2Fwww.google.com%2Fmaps',
        websiteFound: true,
        pageLanguage: 'en',
        pageContent: 'No website element',
    },
    {
        label: 'Google .co.uk /recaptcha variant stays blocked',
        finalUrl: 'https://www.google.co.uk/recaptcha?hl=en',
        websiteFound: true,
        pageLanguage: 'en',
        pageContent: 'Verify you are human',
    },
    {
        label: 'Google .com /recaptcha path stays blocked in Italian',
        finalUrl: 'https://google.com/recaptcha/api2/anchor?hl=it',
        websiteFound: false,
        pageLanguage: 'it',
        pageContent: 'Controllo di sicurezza',
    },
];

for (const testCase of blockedFinalUrls) {
    check(testCase.label,
        classifyExtractionOutcome(testCase),
        'blocked');
}

const nonBlockedLookalikes = [
    {
        label: 'Google /sorry-not-a-block is not blocked',
        finalUrl: 'https://www.google.com/sorry-not-a-block',
        websiteFound: true,
        expected: 'found',
    },
    {
        label: 'Google /recaptchav3 is not blocked',
        finalUrl: 'https://www.google.com/recaptchav3/demo',
        websiteFound: false,
        expected: 'no_website',
    },
    {
        label: 'Google /recaptcha-docs is not blocked',
        finalUrl: 'https://www.google.com/recaptcha-docs',
        websiteFound: true,
        expected: 'found',
    },
    {
        label: 'google.com.evil host is not blocked',
        finalUrl: 'https://www.google.com.evil.example/sorry/index',
        websiteFound: true,
        expected: 'found',
    },
    {
        label: 'lookalike host is not blocked',
        finalUrl: 'https://not-google.example/sorry/index',
        websiteFound: false,
        expected: 'no_website',
    },
];

for (const testCase of nonBlockedLookalikes) {
    check(testCase.label,
        classifyExtractionOutcome(testCase),
        testCase.expected);
}

check('normal Maps URL with website is found',
    classifyExtractionOutcome({
        finalUrl: 'https://www.google.com/maps/place/Example',
        websiteFound: true,
    }),
    'found');
check('normal Maps URL without website is no_website',
    classifyExtractionOutcome({
        finalUrl: 'https://www.google.com/maps/place/Example',
        websiteFound: false,
    }),
    'no_website');

for (const websiteFound of [true, false]) {
    check(`consent.google.com redirect follows websiteFound=${websiteFound} fallback`,
        classifyExtractionOutcome({
            finalUrl: 'https://consent.google.com/m?continue=https%3A%2F%2Fmaps.google.com%2F',
            websiteFound,
        }),
        websiteFound ? 'found' : 'no_website');
}

for (const finalUrl of [undefined, null, '', 'not a URL', '::::']) {
    for (const websiteFound of [true, false]) {
        check(`malformed/absent URL ${String(finalUrl)} follows websiteFound=${websiteFound} fallback`,
            classifyExtractionOutcome({ finalUrl, websiteFound }),
            websiteFound ? 'found' : 'no_website');
    }
}

const italianCaptchaMarkers = [
    'traffico insolito',
    'verifica che sei umano',
    'verifica di essere umano',
    'dimostra di essere umano',
    'controllo di sicurezza',
    'completa il controllo di sicurezza',
];
for (const [index, marker] of italianCaptchaMarkers.entries()) {
    const renderedMarker = index % 2 === 0 ? marker : marker.toUpperCase();
    const italianCaptcha = await captchaDetectionHook({
        html: `<html lang="it"><body>${renderedMarker}</body></html>`,
    });
    check(`Italian CAPTCHA marker detected: ${marker}`,
        italianCaptcha?.block,
        true);
}

console.log('\nProduction extractor wiring');
installMockChromeStorage();
const createdWindows = [];
const removedWindows = [];
let tabGetCalls = 0;
let executeScriptCalls = 0;
globalThis.chrome.runtime = { sendMessage: async () => {} };
globalThis.chrome.windows = {
    create: async (options) => {
        createdWindows.push(options);
        return { id: 901, tabs: [{ id: 902 }] };
    },
    remove: async (windowId) => {
        removedWindows.push(windowId);
    },
};
globalThis.chrome.tabs = {
    get: async (tabId) => {
        tabGetCalls++;
        return {
            id: tabId,
            status: 'complete',
            // The first read is the Maps page used by waitForTabLoad; the
            // second read is the post-load redirect that must be classified.
            url: tabGetCalls === 1
                ? 'https://www.google.com/maps/place/Example'
                : 'https://www.google.com/sorry/index?continue=https%3A%2F%2Fmaps.google.com%2F',
        };
    },
};
globalThis.chrome.scripting = {
    executeScript: async () => {
        executeScriptCalls++;
        return [{ result: 'https://should-not-be-returned.example' }];
    },
};

const { extractWebsiteFromGMB, extractMissingWebsites } = await import('../background/website-extractor.js');
let productionError = null;
try {
    await extractWebsiteFromGMB('https://www.google.com/maps/place/Example');
} catch (error) {
    productionError = error;
}
check('production extractor throws dedicated blocked error',
    productionError?.code,
    GOOGLE_BLOCKED_ERROR_CODE);
check('production extractor opens the requested Maps URL',
    createdWindows[0]?.url,
    'https://www.google.com/maps/place/Example');
check('production extractor reads final tab URL after load',
    tabGetCalls,
    2);
check('blocked redirect skips script injection',
    executeScriptCalls,
    0);

console.log('\nProduction worker blocked accounting');
const workerMessages = [];
globalThis.chrome.runtime.sendMessage = async (message) => {
    workerMessages.push(message);
};
const blockedBusinesses = Array.from({ length: 30 }, (_, index) => ({
    googleMapsUrl: `https://www.google.com/maps/place/Blocked-${index}`,
    title: `Blocked ${index}`,
}));
const blockedRun = await extractMissingWebsites({
    getBusinessesWithoutWebsite: async () => blockedBusinesses,
    updateBusinessMerge: async () => {},
    extractWebsiteFromGMB: async () => {
        const error = new Error('Google blocked website extraction');
        error.code = GOOGLE_BLOCKED_ERROR_CODE;
        throw error;
    },
});
check('production worker counts Google blocks separately',
    blockedRun.blocked >= 5,
    true);
check('production worker keeps generic errors at zero',
    blockedRun.errors,
    0);
check('production worker emits the five-failure abort',
    workerMessages.some((message) =>
        message.action === 'website_extraction_progress'
        && message.payload?.currentItem?.includes('Aborted')),
    true);
check('completion payload carries blocked count',
    workerMessages.find((message) => message.action === 'website_extraction_finished')?.payload?.blocked,
    blockedRun.blocked);
check('blocked redirect removes popup in catch cleanup',
    removedWindows.join(','),
    '901');

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total: ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

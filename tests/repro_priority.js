
import { prioritizePages } from '../background/email-scraper.js';

// Mock logger
const logs = [];
global.logger = {
    info: (msg) => {
        console.log('[LOGGER]', msg);
        logs.push(msg);
    },
    warn: console.warn,
    error: console.error,
    debug: console.debug
};

// Mock config
global.CONFIG = {
    emailScraping: {
        maxPagesPerSite: 5
    }
};

async function runTest() {
    console.log('--- Starting Priority Logic Test ---');

    const homepageUrl = 'https://example.com';
    const sitemapPages = [
        'https://example.com/contact',
        'https://example.com/about',
        'https://example.com/invalid-page' // Should be filtered out by logic if we were testing full flow, but prioritizePages takes raw list now?
        // Wait, prioritizePages now takes unfiltered list and filters internally?
        // Let's check the code I wrote.
    ];

    // In my fix:
    // function prioritizePages(homepageUrl, sitemapPages, guessedPages, maxPages = 5) {
    //   const validSitemapPages = sitemapPages.filter(isValidScrapableUrl);
    // ...

    // So I need to mock isValidScrapableUrl or import it?
    // It is exported from email-scraper.js, so it should be available internally.

    const guessedPages = ['https://example.com/guess1'];

    console.log('Calling prioritizePages...');
    const result = prioritizePages(homepageUrl, sitemapPages, guessedPages);

    console.log('Result:', result);

    console.log('--- Verifying Logs ---');
    const priorityLog = logs.find(l => l.includes('[PRIORITY] Sitemap found'));

    if (priorityLog) {
        console.log('✅ SUCCESS: Found priority log:', priorityLog);
        if (priorityLog.includes('valid)')) {
            console.log('✅ SUCCESS: Log contains validation info');
        } else {
            console.log('❌ FAILURE: Log missing validation info');
        }
    } else {
        console.log('❌ FAILURE: Priority log missing');
    }

    const debugLog = logs.find(l => l.includes('[DEBUG_UI] prioritizePages'));
    if (debugLog) {
        console.log('✅ SUCCESS: Found debug log:', debugLog);
    } else {
        console.log('❌ FAILURE: Debug log missing');
    }
}

runTest().catch(console.error);

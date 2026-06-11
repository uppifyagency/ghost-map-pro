import { describe, test, expect } from './test-utils.js';
// Forensic #6 (2026-06-11): background/email-scraper.js (v1) was deleted; the
// broken import rejected the whole tests/index.html module graph, killing all
// 23 browser suites. The five helpers under test live on as NAMED exports in
// email-scraper-v2.js — same behavioral contract, so the assertions are kept.
import * as emailScraper from '../background/email-scraper-v2.js';
import { JobQueue } from '../background/jobQueue.js';
import { createEmailScrapingController } from '../background/email-scraping-controller.js';

// =====================================================
// M2-BUG5: stopEmailScraping must call stopKeepAlive
// =====================================================
describe('stopEmailScraping calls stopKeepAlive and halts alarm', () => {

    test('GIVEN scraping is active WHEN stopEmailScraping executes THEN keepalive alarm is cleared AND queue is paused', () => {
        // Setup: mock chrome.alarms as driven port spy
        const alarmsCleared = [];
        const originalAlarms = window.chrome.alarms;
        window.chrome.alarms = {
            clear: (name) => {
                alarmsCleared.push(name);
                return Promise.resolve(true);
            },
            create: () => {},
            onAlarm: { addListener: () => {} }
        };

        // Setup: real JobQueue (collaborator)
        const jobQueue = new JobQueue({ testMode: true });

        // Create controller with injected dependencies
        const controller = createEmailScrapingController({ jobQueue, chromeAlarms: chrome.alarms });

        // Act: stop email scraping through the driving port
        const result = controller.stopEmailScraping();

        // Assert: queue is paused
        expect(result.status).toBe('paused');

        // Assert: keepalive alarm was cleared (observable side effect at driven port)
        expect(alarmsCleared).toContain('keepalive');

        // Cleanup
        window.chrome.alarms = originalAlarms;
    });
});

describe('EmailScraper', () => {
    test('should validate scrapable URLs', () => {
        // Valid URLs
        expect(emailScraper.isValidScrapableUrl('https://example.com')).toBe(true);
        expect(emailScraper.isValidScrapableUrl('http://business-site.com')).toBe(true);

        // Social media URLs (should be filtered)
        expect(emailScraper.isValidScrapableUrl('https://facebook.com/page')).toBe(false);
        expect(emailScraper.isValidScrapableUrl('https://instagram.com/user')).toBe(false);
        expect(emailScraper.isValidScrapableUrl('https://twitter.com/handle')).toBe(false);

        // Invalid URLs
        expect(emailScraper.isValidScrapableUrl('not-a-url')).toBe(false);
        expect(emailScraper.isValidScrapableUrl('')).toBe(false);
    });

    test('should generate contact page URLs', () => {
        const urls = emailScraper.generatePageUrls('https://example.com');

        expect(Array.isArray(urls)).toBe(true);
        expect(urls.length).toBeGreaterThan(0);

        // Should include contact page
        expect(urls).toContain('https://example.com/contact');

        // Check for common patterns (contact, about, etc.)
        const hasContactUrl = urls.some(url =>
            url.includes('contact') ||
            url.includes('about') ||
            url.includes('chi-siamo')
        );
        expect(hasContactUrl).toBe(true);
    });

    test('should normalize emails to lowercase', () => {
        expect(emailScraper.normalizeEmail('Test@Example.COM')).toBe('test@example.com');
        expect(emailScraper.normalizeEmail('INFO@BUSINESS.IT')).toBe('info@business.it');
    });

    test('should get rotating headers', () => {
        const headers1 = emailScraper.getRotatingHeaders();
        const headers2 = emailScraper.getRotatingHeaders();

        expect(headers1).toBeTruthy();
        expect(headers1['User-Agent']).toBeTruthy();
        expect(headers1['Accept']).toBeTruthy();

        // User agent should exist
        expect(typeof headers1['User-Agent']).toBe('string');
    });

    test('should detect Cloudflare challenge', () => {
        // Forensic #6 follow-up (2026-06-11): the v1 fixture had a single
        // indicator (cf-wrapper; "Just a moment..." is NOT in the v2 list).
        // email-scraper-v2's isCloudflareChallenge (P1-002 FIX) requires ≥2
        // indicators to avoid false positives, so the fixture now mirrors a
        // real challenge page (wrapper + spinner + verification div + message).
        const cloudflareHTML = `
            <html>
                <head><title>Just a moment...</title></head>
                <body>
                    <div id="cf-wrapper">
                        <div id="cf-browser-verification" class="cf-im-under-attack">
                            <div class="cf-spinner-please-wait">Checking your browser before accessing the site.</div>
                            <noscript>This process is automatic.</noscript>
                        </div>
                    </div>
                </body>
            </html>
        `;

        expect(emailScraper.isCloudflareChallenge(cloudflareHTML)).toBe(true);

        const normalHTML = '<html><body>Normal website content</body></html>';
        expect(emailScraper.isCloudflareChallenge(normalHTML)).toBe(false);

        // A single incidental mention (e.g. "Ray ID:" in a footer) must NOT
        // trigger — that is exactly the false-positive P1-002 guards against.
        const footerMention = `<html><body>${'Lorem ipsum dolore sit amet. '.repeat(10)}<footer>Performance by Cloudflare — Ray ID: abc123</footer></body></html>`;
        expect(emailScraper.isCloudflareChallenge(footerMention)).toBe(false);
    });

    test('should handle URL generation for different domains', () => {
        const urlsWithPath = emailScraper.generatePageUrls('https://example.com/page');
        expect(urlsWithPath.length).toBeGreaterThan(0);

        const urlsWithTrailingSlash = emailScraper.generatePageUrls('https://example.com/');
        expect(urlsWithTrailingSlash.length).toBeGreaterThan(0);
    });

    test('should filter out marketplace URLs', () => {
        expect(emailScraper.isValidScrapableUrl('https://amazon.com/product')).toBe(false);
        expect(emailScraper.isValidScrapableUrl('https://ebay.com/item')).toBe(false);
    });

    test('should filter out generic business directory URLs', () => {
        expect(emailScraper.isValidScrapableUrl('https://yelp.com/biz/business')).toBe(false);
        expect(emailScraper.isValidScrapableUrl('https://tripadvisor.com/restaurant')).toBe(false);
    });

    test('should maintain unique contact page URLs', () => {
        const urls = emailScraper.generatePageUrls('https://example.com');
        const uniqueUrls = new Set(urls);

        // No duplicates
        expect(urls.length).toBe(uniqueUrls.size);
    });

    test('should include multiple language contact pages', () => {
        const urls = emailScraper.generatePageUrls('https://example.com');

        // Should include Italian contact pages for Italian businesses
        const hasItalianPages = urls.some(url =>
            url.includes('contatti') ||
            url.includes('chi-siamo')
        );
        expect(hasItalianPages).toBe(true);
    });

    test('should handle malformed URLs gracefully', () => {
        const result = emailScraper.isValidScrapableUrl('https://');
        expect(typeof result).toBe('boolean');
    });

    test('should preserve URL scheme in generated URLs', () => {
        const httpUrls = emailScraper.generatePageUrls('http://example.com');
        const httpsUrls = emailScraper.generatePageUrls('https://example.com');

        httpUrls.forEach(url => {
            expect(url.startsWith('http://')).toBe(true);
        });

        httpsUrls.forEach(url => {
            expect(url.startsWith('https://')).toBe(true);
        });
    });
});

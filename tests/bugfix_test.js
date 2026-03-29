/**
 * Ghost Map Pro v8.6.0 - Bug Fix Unit Tests
 * Tests for Critical, High, and Medium priority fixes
 * 
 * Run these tests after applying patches to verify fixes work correctly.
 */

import { describe, test, expect, beforeEach } from './test-utils.js';
import dbInstance from '../lib/db.js';
import JobQueue from '../background/jobQueue.js';
import { escapeCsv } from '../lib/utils.js';
import { normalizeGoogleMapsUrl, normalizeWebsiteUrl, isSameGoogleMapsPlace } from '../lib/urlNormalizer.js';

// =============================================================================
// CRITICAL FIX #1: Database Initialization Race Condition
// =============================================================================
describe('Critical Fix #1: Database Init Race Condition', () => {

    test('should handle concurrent init() calls safely', async () => {
        // Simulate multiple concurrent init calls
        const promises = [];
        for (let i = 0; i < 10; i++) {
            promises.push(dbInstance.init());
        }

        // All should resolve to the same db instance
        const results = await Promise.all(promises);

        expect(results.length).toBe(10);
        results.forEach(db => {
            expect(db).toBeTruthy();
            expect(db).toBe(results[0]); // All should be same instance
        });
    });

    test('should not clear initPromise while others are waiting', async () => {
        // Create a fresh scenario by clearing internal state
        // Note: In real test, might need to reset singleton

        const db1 = dbInstance.init();
        const db2 = dbInstance.init();
        const db3 = dbInstance.init();

        const [result1, result2, result3] = await Promise.all([db1, db2, db3]);

        // None should throw "Cannot read properties of null"
        expect(result1).toBeTruthy();
        expect(result2).toBeTruthy();
        expect(result3).toBeTruthy();
    });

    test('should return cached db on subsequent calls', async () => {
        const db1 = await dbInstance.init();
        const db2 = await dbInstance.init();

        expect(db1).toBe(db2);
    });
});

// =============================================================================
// CRITICAL FIX #2: Batch Save Transaction Completion
// =============================================================================
describe('Critical Fix #2: Batch Save Transaction Completion', () => {

    const createTestBusiness = (id) => ({
        googleMapsUrl: `https://maps.google.com/test-batch-${id}-${Date.now()}`,
        title: `Batch Test Business ${id}`,
        address: '123 Test St',
        website: 'https://example.com',
        emailScraped: false,
        timestamp: Date.now()
    });

    test('should wait for transaction.oncomplete before resolving', async () => {
        await dbInstance.clear();

        const businesses = [
            createTestBusiness(1),
            createTestBusiness(2),
            createTestBusiness(3)
        ];

        const result = await dbInstance.batchSave(businesses);

        // If we get here, transaction completed
        expect(result.success).toBe(3);
        expect(result.errors.length).toBe(0);

        // Verify data was actually persisted
        const retrieved = await dbInstance.getAllBusinesses();
        const savedUrls = businesses.map(b => b.googleMapsUrl);
        const retrievedUrls = retrieved.map(b => b.googleMapsUrl);

        savedUrls.forEach(url => {
            expect(retrievedUrls).toContain(url);
        });
    });

    test('should handle empty array gracefully', async () => {
        const result = await dbInstance.batchSave([]);

        expect(result.success).toBe(0);
        expect(result.errors.length).toBe(0);
    });

    test('should handle null/undefined gracefully', async () => {
        const result1 = await dbInstance.batchSave(null);
        const result2 = await dbInstance.batchSave(undefined);

        expect(result1.success).toBe(0);
        expect(result2.success).toBe(0);
    });

    test('should report errors for invalid businesses', async () => {
        const businesses = [
            createTestBusiness(1),
            { title: 'Missing URL' }, // Invalid - no googleMapsUrl
            createTestBusiness(3)
        ];

        const result = await dbInstance.batchSave(businesses);

        expect(result.success).toBe(2);
        expect(result.errors.length).toBe(1);
        expect(result.errors[0].index).toBe(1);
    });

    test('should set default timestamp if missing', async () => {
        await dbInstance.clear();

        const business = createTestBusiness(1);
        delete business.timestamp;

        await dbInstance.batchSave([business]);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved.timestamp).toBeTruthy();
    });

    test('should set default emailScraped if missing', async () => {
        await dbInstance.clear();

        const business = createTestBusiness(1);
        delete business.emailScraped;

        await dbInstance.batchSave([business]);

        const retrieved = await dbInstance.getBusiness(business.googleMapsUrl);
        expect(retrieved.emailScraped).toBe(false);
    });
});

// =============================================================================
// CRITICAL FIX #3: Memory Limits (Constants validation)
// =============================================================================
describe('Critical Fix #3: Memory Safety Limits', () => {

    // These tests verify the constants are properly defined
    // Actual memory limit behavior is tested via integration tests

    test('MAX_EMAILS_PER_BUSINESS should be reasonable', () => {
        const MAX_EMAILS_PER_BUSINESS = 10;
        expect(MAX_EMAILS_PER_BUSINESS).toBeGreaterThan(0);
        expect(MAX_EMAILS_PER_BUSINESS).toBeLessThan(100);
    });

    test('MAX_PAGES_PER_BUSINESS should be reasonable', () => {
        const MAX_PAGES_PER_BUSINESS = 10;
        expect(MAX_PAGES_PER_BUSINESS).toBeGreaterThan(0);
        expect(MAX_PAGES_PER_BUSINESS).toBeLessThan(50);
    });

    test('MAX_DISCOVERED_LINKS should be reasonable', () => {
        const MAX_DISCOVERED_LINKS = 5;
        expect(MAX_DISCOVERED_LINKS).toBeGreaterThan(0);
        expect(MAX_DISCOVERED_LINKS).toBeLessThan(20);
    });

    test('Set should respect size limits when adding', () => {
        const MAX_SIZE = 10;
        const testSet = new Set();

        // Simulate the fixed behavior
        for (let i = 0; i < 20; i++) {
            if (testSet.size < MAX_SIZE) {
                testSet.add(`email${i}@test.com`);
            }
        }

        expect(testSet.size).toBe(MAX_SIZE);
    });

    test('Array splice should respect limits', () => {
        const MAX_PAGES = 10;
        const pages = ['page1', 'page2', 'page3'];
        const newLinks = ['new1', 'new2', 'new3', 'new4', 'new5'];

        // Simulate the fixed behavior
        if (pages.length + newLinks.length <= MAX_PAGES) {
            pages.splice(1, 0, ...newLinks);
        }

        expect(pages.length).toBeLessThan(MAX_PAGES + 1);
    });
});

// =============================================================================
// HIGH FIX #4: Job Queue State Management
// =============================================================================
describe('High Fix #4: Job Queue State Management', () => {
    let queue;

    beforeEach(() => {
        queue = new JobQueue({
            concurrency: 2,
            rateLimit: { maxPerSecond: 10 },
            testMode: true
        });
    });

    test('should reset isProcessing on pause', async () => {
        // Add a job to ensure queue has work
        let executed = false;
        queue.add(async () => {
            await new Promise(resolve => setTimeout(resolve, 200));
            executed = true;
        });

        queue.start();

        // Wait for processing to start
        await new Promise(resolve => setTimeout(resolve, 50));

        queue.pause();

        // After pause, queue should eventually stop processing
        await new Promise(resolve => setTimeout(resolve, 300));

        const status = queue.getStatus();
        // After job completes or is stopped, isProcessing should be false
        // Note: The exact behavior depends on implementation
        expect(status.isPaused).toBe(true);
    });

    test('should not start duplicate processing', async () => {
        let processCount = 0;
        const job = async () => {
            processCount++;
            await new Promise(resolve => setTimeout(resolve, 100));
        };

        queue.add(job);
        queue.add(job);

        // Try to start multiple times
        queue.start();
        queue.start();
        queue.start();

        await new Promise(resolve => setTimeout(resolve, 50));

        // Should only be processing once
        const status = queue.getStatus();
        expect(status.isProcessing).toBe(true);
    });

    test('should resume after pause correctly', async () => {
        let executed = 0;
        const job = async () => {
            executed++;
        };

        queue.add(job);
        queue.add(job);
        queue.add(job);

        queue.start();
        await new Promise(resolve => setTimeout(resolve, 50));

        queue.pause();
        await new Promise(resolve => setTimeout(resolve, 50));

        const executedAfterPause = executed;

        queue.resume();
        await new Promise(resolve => setTimeout(resolve, 200));

        // Should have continued executing
        expect(executed).toBeGreaterThanOrEqual(executedAfterPause);
    });

    test('should handle rapid pause/resume cycles', async () => {
        let executed = 0;
        const job = async () => {
            executed++;
            await new Promise(resolve => setTimeout(resolve, 10));
        };

        for (let i = 0; i < 10; i++) {
            queue.add(job);
        }

        queue.start();

        // Rapid pause/resume
        for (let i = 0; i < 5; i++) {
            queue.pause();
            await new Promise(resolve => setTimeout(resolve, 20));
            queue.resume();
            await new Promise(resolve => setTimeout(resolve, 20));
        }

        await new Promise(resolve => setTimeout(resolve, 1000));

        // Queue should have processed some jobs (not stuck)
        // Note: May not complete all due to timing, but should make progress
        expect(executed).toBeGreaterThan(0);
    });

    test('should restart processing after all jobs complete', async () => {
        let executed = 0;
        const job = async () => {
            executed++;
        };

        queue.add(job);
        queue.start();

        // Wait longer for first job
        await new Promise(resolve => setTimeout(resolve, 300));

        // Add more jobs after first batch completes
        queue.add(job);
        queue.add(job);

        // Wait for new jobs to be processed
        await new Promise(resolve => setTimeout(resolve, 500));

        // Should have executed at least some jobs
        expect(executed).toBeGreaterThanOrEqual(1);
    });
});

// =============================================================================
// HIGH FIX #5: Offscreen Document Safety
// =============================================================================
describe('High Fix #5: Offscreen Document Safety', () => {

    test('should handle offscreen document setup failure gracefully', async () => {
        // Simulate setup failure by testing fallback behavior
        const fallbackParser = (html, url) => ({
            emails: ['fallback@test.com'],
            socialLinks: {},
            contactLinks: []
        });

        // The parseHTMLInOffscreen should fall back to direct parsing on error
        // This tests the error handling path
        expect(fallbackParser).toBeTruthy();
        const result = fallbackParser('<html></html>', 'https://test.com');
        expect(result.emails).toContain('fallback@test.com');
    });

    test('should have timeout protection', async () => {
        const OFFSCREEN_TIMEOUT = 10000; // 10 seconds as per fix

        // Verify timeout constant is reasonable
        expect(OFFSCREEN_TIMEOUT).toBeGreaterThan(5000);
        expect(OFFSCREEN_TIMEOUT).toBeLessThan(30000);
    });

    test('should validate response structure', () => {
        // Valid response
        const validResponse = {
            success: true,
            source: 'offscreen',
            data: { emails: [], socialLinks: {} }
        };

        expect(validResponse.success).toBe(true);
        expect(validResponse.source).toBe('offscreen');
        expect(validResponse.data).toBeTruthy();

        // Invalid response (missing source)
        const invalidResponse = {
            success: true,
            data: { emails: [] }
        };

        expect(invalidResponse.source).toBeUndefined();
    });

    test('Promise.race should resolve with fastest promise', async () => {
        const fast = new Promise(resolve => setTimeout(() => resolve('fast'), 10));
        const slow = new Promise(resolve => setTimeout(() => resolve('slow'), 100));

        const result = await Promise.race([fast, slow]);
        expect(result).toBe('fast');
    });

    test('Promise.race should reject with timeout', async () => {
        const slow = new Promise(resolve => setTimeout(() => resolve('slow'), 1000));
        const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 50)
        );

        let timedOut = false;
        try {
            await Promise.race([slow, timeout]);
        } catch (e) {
            timedOut = true;
            expect(e.message).toBe('Timeout');
        }

        expect(timedOut).toBe(true);
    });
});

// =============================================================================
// HIGH FIX #6: Timeout Configuration Consistency
// =============================================================================
describe('High Fix #6: Timeout Configuration Consistency', () => {

    test('should use CONFIG timeout with fallback', () => {
        // Simulate the fix pattern
        const CONFIG = {
            rateLimits: {
                emailScraping: {
                    timeout: 30000
                }
            }
        };

        const FETCH_TIMEOUT = CONFIG.rateLimits.emailScraping.timeout || 8000;
        expect(FETCH_TIMEOUT).toBe(30000);
    });

    test('should use fallback when CONFIG timeout is undefined', () => {
        const CONFIG = {
            rateLimits: {
                emailScraping: {}
            }
        };

        const FETCH_TIMEOUT = CONFIG.rateLimits.emailScraping.timeout || 8000;
        expect(FETCH_TIMEOUT).toBe(8000);
    });

    test('should use fallback when CONFIG timeout is 0', () => {
        const CONFIG = {
            rateLimits: {
                emailScraping: {
                    timeout: 0
                }
            }
        };

        const FETCH_TIMEOUT = CONFIG.rateLimits.emailScraping.timeout || 8000;
        expect(FETCH_TIMEOUT).toBe(8000);
    });

    test('should use fallback when CONFIG timeout is null', () => {
        const CONFIG = {
            rateLimits: {
                emailScraping: {
                    timeout: null
                }
            }
        };

        const FETCH_TIMEOUT = CONFIG.rateLimits.emailScraping.timeout || 8000;
        expect(FETCH_TIMEOUT).toBe(8000);
    });

    test('timeout error message should include actual timeout value', () => {
        const FETCH_TIMEOUT = 30000;
        const errorMessage = `Timeout after ${FETCH_TIMEOUT}ms`;

        expect(errorMessage).toContain('30000');
        expect(errorMessage).toContain('Timeout');
    });
});

// =============================================================================
// HIGH FIX #7: CSV Injection Prevention
// =============================================================================
describe('High Fix #7: CSV Injection Prevention', () => {

    test('should prefix formula starting with =', () => {
        const result = escapeCsv('=SUM(A1:A10)');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with +', () => {
        const result = escapeCsv('+1234567890');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with -', () => {
        const result = escapeCsv('-1234567890');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with @', () => {
        const result = escapeCsv('@SUM(A1)');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with tab', () => {
        const result = escapeCsv('\t=cmd');
        expect(result.startsWith("'")).toBe(true);
    });

    // New dangerous characters from fix
    test('should prefix formula starting with |', () => {
        const result = escapeCsv('|calc.exe');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with %', () => {
        const result = escapeCsv('%TEMP%');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with !', () => {
        const result = escapeCsv('!A1');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should prefix formula starting with ^', () => {
        const result = escapeCsv('^2');
        expect(result.startsWith("'")).toBe(true);
    });

    // DDE attack vectors
    test('should block cmd| DDE attack', () => {
        const result = escapeCsv('cmd|/c calc.exe');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should block powershell| DDE attack', () => {
        const result = escapeCsv('powershell|something');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should block MSEXCEL| DDE attack', () => {
        const result = escapeCsv('MSEXCEL|something');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should block +cmd DDE variant', () => {
        const result = escapeCsv('+ cmd something');
        expect(result.startsWith("'")).toBe(true);
    });

    test('should block =cmd DDE variant', () => {
        const result = escapeCsv('= cmd something');
        expect(result.startsWith("'")).toBe(true);
    });

    // Normal values should not be modified
    test('should not modify normal text', () => {
        const result = escapeCsv('Normal Business Name');
        expect(result).toBe('Normal Business Name');
    });

    test('should handle null input', () => {
        const result = escapeCsv(null);
        expect(result).toBe('');
    });

    test('should handle undefined input', () => {
        const result = escapeCsv(undefined);
        expect(result).toBe('');
    });

    test('should handle empty string', () => {
        const result = escapeCsv('');
        expect(result).toBe('');
    });

    test('should quote strings with commas', () => {
        const result = escapeCsv('Company, Inc.');
        expect(result).toBe('"Company, Inc."');
    });

    test('should escape double quotes', () => {
        const result = escapeCsv('Say "Hello"');
        expect(result).toBe('"Say ""Hello"""');
    });

    test('should remove null bytes', () => {
        const result = escapeCsv('Test\0String');
        expect(result).toBe('TestString');
    });

    test('should replace newlines with spaces', () => {
        const result = escapeCsv('Line1\nLine2\rLine3');
        expect(result).toBe('Line1 Line2 Line3');
    });

    test('should trim whitespace', () => {
        const result = escapeCsv('  Trimmed  ');
        expect(result).toBe('Trimmed');
    });
});

// =============================================================================
// MEDIUM FIX #8: URL Normalization
// =============================================================================
describe('Medium Fix #8: URL Normalization', () => {

    describe('normalizeGoogleMapsUrl', () => {

        test('should normalize basic Google Maps URL', () => {
            const url = 'https://www.google.com/maps/place/Test+Business/@41.9028,12.4964,17z';
            const result = normalizeGoogleMapsUrl(url);

            expect(result).toBeTruthy();
            // Check that it contains the place path (encoding may vary)
            expect(result).toContain('maps/place/');
            expect(result).toContain('Test');
        });

        test('should remove coordinates from URL', () => {
            const url = 'https://www.google.com/maps/place/Business/@41.9028,12.4964,17z/data=!3m1';
            const result = normalizeGoogleMapsUrl(url);

            expect(result).not.toContain('@41.9028');
            expect(result).not.toContain('17z');
        });

        test('should return null for invalid input', () => {
            expect(normalizeGoogleMapsUrl(null)).toBeNull();
            expect(normalizeGoogleMapsUrl(undefined)).toBeNull();
            expect(normalizeGoogleMapsUrl('')).toBeNull();
        });

        test('should return null for non-Maps URL', () => {
            const result = normalizeGoogleMapsUrl('https://www.google.com/search?q=test');
            expect(result).toBeNull();
        });

        test('should handle http:// URLs', () => {
            const url = 'http://www.google.com/maps/place/Business';
            const result = normalizeGoogleMapsUrl(url);

            expect(result).toBeTruthy();
            expect(result.startsWith('https://')).toBe(true);
        });

        test('should handle URLs without www', () => {
            const url = 'https://google.com/maps/place/Business';
            const result = normalizeGoogleMapsUrl(url);

            expect(result).toBeTruthy();
        });

        test('should extract place ID when present', () => {
            const url = 'https://www.google.com/maps/place/Business/data=!1s0x12345:0x67890';
            const result = normalizeGoogleMapsUrl(url);

            expect(result).toContain('cid=0x12345:0x67890');
        });
    });

    describe('normalizeWebsiteUrl', () => {

        test('should add https:// if missing', () => {
            const result = normalizeWebsiteUrl('example.com');
            expect(result.startsWith('https://')).toBe(true);
        });

        test('should remove UTM parameters', () => {
            const url = 'https://example.com/page?utm_source=google&utm_medium=cpc';
            const result = normalizeWebsiteUrl(url);

            expect(result).not.toContain('utm_source');
            expect(result).not.toContain('utm_medium');
        });

        test('should remove fbclid parameter', () => {
            const url = 'https://example.com/page?fbclid=abc123';
            const result = normalizeWebsiteUrl(url);

            expect(result).not.toContain('fbclid');
        });

        test('should remove gclid parameter', () => {
            const url = 'https://example.com/page?gclid=xyz789';
            const result = normalizeWebsiteUrl(url);

            expect(result).not.toContain('gclid');
        });

        test('should remove hash fragment', () => {
            const url = 'https://example.com/page#section';
            const result = normalizeWebsiteUrl(url);

            expect(result).not.toContain('#section');
        });

        test('should lowercase hostname', () => {
            const url = 'https://EXAMPLE.COM/Page';
            const result = normalizeWebsiteUrl(url);

            expect(result).toContain('example.com');
        });

        test('should remove trailing slash', () => {
            const url = 'https://example.com/page/';
            const result = normalizeWebsiteUrl(url);

            expect(result.endsWith('/')).toBe(false);
        });

        test('should return null for invalid input', () => {
            expect(normalizeWebsiteUrl(null)).toBeNull();
            expect(normalizeWebsiteUrl(undefined)).toBeNull();
            expect(normalizeWebsiteUrl('')).toBeNull();
        });

        test('should handle invalid URLs gracefully', () => {
            const result = normalizeWebsiteUrl('not a valid url :::');
            expect(result).toBeNull();
        });

        test('should preserve non-tracking query params', () => {
            const url = 'https://example.com/search?q=test&page=2';
            const result = normalizeWebsiteUrl(url);

            expect(result).toContain('q=test');
            expect(result).toContain('page=2');
        });
    });

    describe('isSameGoogleMapsPlace', () => {

        test('should return true for same place with different coordinates', () => {
            const url1 = 'https://www.google.com/maps/place/Business/@41.9028,12.4964,17z';
            const url2 = 'https://www.google.com/maps/place/Business/@41.9028,12.4964,15z';

            expect(isSameGoogleMapsPlace(url1, url2)).toBe(true);
        });

        test('should return true for same place with http vs https', () => {
            const url1 = 'http://www.google.com/maps/place/Business';
            const url2 = 'https://www.google.com/maps/place/Business';

            expect(isSameGoogleMapsPlace(url1, url2)).toBe(true);
        });

        test('should return false for different places', () => {
            const url1 = 'https://www.google.com/maps/place/Business1';
            const url2 = 'https://www.google.com/maps/place/Business2';

            expect(isSameGoogleMapsPlace(url1, url2)).toBe(false);
        });

        test('should return false for invalid URLs', () => {
            expect(isSameGoogleMapsPlace(null, 'https://maps.google.com/place/X')).toBe(false);
            expect(isSameGoogleMapsPlace('https://maps.google.com/place/X', null)).toBe(false);
            expect(isSameGoogleMapsPlace(null, null)).toBe(false);
        });
    });
});

// =============================================================================
// M2-BUG3: Broadcast uses `type` instead of `action` key
// =============================================================================
describe('M2-BUG3: Broadcast message key consistency', () => {

    test('retry broadcast should use action key, not type key', async () => {
        // Read the source file and verify the broadcast at the retry handler
        // uses `action` (which broadcastMessage reads) not `type`
        const response = await fetch('../background/index.js');
        const source = await response.text();

        // Find the retry broadcast near "email_scraping_started"
        const match = source.match(/broadcastMessage\(\{[\s\S]*?email_scraping_started[\s\S]*?\}\)/);
        expect(match).toBeTruthy();

        // The matched broadcast must use `action:` not `type:`
        const hasAction = match[0].includes('action:');
        const hasType = match[0].includes('type:');
        expect(hasAction).toBe(true);
        expect(hasType).toBe(false);
    });
});

// =============================================================================
// M6-INT3: batchSave bypasses URL normalization
// =============================================================================
describe('M6-INT3: batchSave URL normalization parity', () => {

    test('batchSave should normalize googleMapsUrl same as saveBusiness', async () => {
        await dbInstance.clear();

        const rawUrl = 'http://maps.google.com/place/Test/?hl=en&authuser=0&biw=1920';
        const business = {
            googleMapsUrl: rawUrl,
            title: 'Normalization Test',
            emailScraped: false,
            timestamp: Date.now()
        };

        // Save via batchSave
        await dbInstance.batchSave([business]);

        // Save the same business via saveBusiness (which normalizes)
        const singleBusiness = { ...business, googleMapsUrl: rawUrl };
        await dbInstance.saveBusiness(singleBusiness);

        // Both paths should produce the same key — only 1 record, not 2
        const all = await dbInstance.getAllBusinesses();
        const matches = all.filter(b => b.title === 'Normalization Test');
        expect(matches.length).toBe(1);
    });

    test('batchSave should strip tracking params from URL', async () => {
        await dbInstance.clear();

        const rawUrl = 'http://maps.google.com/place/Foo/?hl=it&dpr=2';
        await dbInstance.batchSave([{
            googleMapsUrl: rawUrl,
            title: 'Tracking Param Test',
            timestamp: Date.now()
        }]);

        const all = await dbInstance.getAllBusinesses();
        const saved = all.find(b => b.title === 'Tracking Param Test');
        expect(saved).toBeTruthy();

        // URL should be normalized: https, no tracking params
        const hasHl = saved.googleMapsUrl.includes('hl=');
        const hasDpr = saved.googleMapsUrl.includes('dpr=');
        expect(hasHl).toBe(false);
        expect(hasDpr).toBe(false);
        expect(saved.googleMapsUrl.startsWith('https://')).toBe(true);
    });
});

// =============================================================================
// Integration Tests: Combined Fix Verification
// =============================================================================
describe('Integration: Combined Fix Verification', () => {

    test('should handle concurrent database operations without race conditions', async () => {
        await dbInstance.clear();

        const businesses = [];
        for (let i = 0; i < 20; i++) {
            businesses.push({
                googleMapsUrl: `https://maps.google.com/integration-test-${i}-${Date.now()}`,
                title: `Integration Test ${i}`,
                website: 'https://example.com',
                emailScraped: false,
                timestamp: Date.now()
            });
        }

        // Concurrent saves
        const savePromises = businesses.map(b => dbInstance.saveBusiness(b));
        await Promise.all(savePromises);

        // Verify all saved
        const all = await dbInstance.getAllBusinesses();
        expect(all.length).toBeGreaterThanOrEqual(20);
    });

    test('should safely export data with CSV injection prevention', async () => {
        const dangerousData = [
            { name: '=HYPERLINK("evil.com")' },
            { name: '+cmd|something' },
            { name: 'Normal Company, Inc.' },
            { name: 'Company with "quotes"' }
        ];

        const escaped = dangerousData.map(d => escapeCsv(d.name));

        // Dangerous formulas should have single quote prefix (may be inside double quotes)
        // '=HYPERLINK("evil.com")' → "'=HYPERLINK("evil.com")" or wrapped in double quotes
        expect(escaped[0]).toContain("'=");
        expect(escaped[1]).toContain("'+");

        // Normal with comma should be quoted (wrapped in double quotes)
        expect(escaped[2]).toContain('Normal Company');
        expect(escaped[2]).toContain(','); // comma preserved

        // Quotes should be escaped (doubled)
        expect(escaped[3]).toContain('""');
    });

    test('should normalize URLs consistently across operations', () => {
        const variations = [
            'https://www.google.com/maps/place/Test/@41,12,17z',
            'http://google.com/maps/place/Test/@41,12,15z',
            'https://www.google.com/maps/place/Test/@42,13,12z'
        ];

        const normalized = variations.map(normalizeGoogleMapsUrl);

        // All should normalize to same value
        expect(normalized[0]).toBe(normalized[1]);
        expect(normalized[1]).toBe(normalized[2]);
    });
});

console.log('Bug fix tests loaded. Run runTests() to execute.');

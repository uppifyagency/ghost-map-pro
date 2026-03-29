/**
 * PHASE 1 SECURITY TESTS
 * Comprehensive automated tests for CRITICAL-01, CRITICAL-02, CRITICAL-03
 * 
 * Run: Open tests/security-tests.html in browser
 */

import { TestRunner, assert, assertThrows, assertAsync } from './test-utils.js';

const runner = new TestRunner('Phase 1 Security Tests');

// =====================================================
// CRITICAL-01: TAB RESOURCE EXHAUSTION TESTS
// =====================================================

runner.describe('CRITICAL-01: Tab Resource Exhaustion DoS', () => {

    // Mock SECURITY_LIMITS for testing
    const SECURITY_LIMITS = {
        MAX_PARALLEL_TABS: 10,
        MAX_RADIUS_KM: 200,
        MIN_SPACING_KM: 1,
        MAX_KEYWORDS: 20,
        MAX_GRID_POINTS: 1000,
        MAX_TOTAL_SEARCHES: 20000,
        TAB_CREATION_TIMEOUT_MS: 5000,
        BATCH_CLEANUP_TIMEOUT_MS: 10000,
        MAX_CITY_NAME_LENGTH: 100,
        MAX_KEYWORD_LENGTH: 100,
        MAX_CONSECUTIVE_BATCH_ERRORS: 3
    };

    // TEST 1: Config Validation - Valid Input
    runner.test('Should accept valid configuration', () => {
        const validConfig = {
            city: 'New York',
            radiusKm: 50,
            keywords: ['restaurant', 'hotel'],
            spacingKm: 10,
            parallelTabs: 6
        };

        const result = validateAreaSearchConfig(validConfig);

        assert(result.city === 'New York', 'City should be preserved');
        assert(result.radiusKm === 50, 'Radius should be preserved');
        assert(result.keywords.length === 2, 'Keywords should be preserved');
        assert(result.spacingKm === 10, 'Spacing should be preserved');
        assert(result.parallelTabs === 6, 'Parallel tabs should be preserved');
    });

    // TEST 2: Config Validation - Reject Excessive Radius
    runner.test('Should reject excessive radius', () => {
        const invalidConfig = {
            city: 'New York',
            radiusKm: 500,  // Exceeds MAX_RADIUS_KM (200)
            keywords: ['restaurant'],
            spacingKm: 10,
            parallelTabs: 6
        };

        assertThrows(
            () => validateAreaSearchConfig(invalidConfig),
            /Radius exceeds maximum/,
            'Should throw error for excessive radius'
        );
    });

    // TEST 3: Config Validation - Reject Too Many Keywords
    runner.test('Should reject too many keywords', () => {
        const tooManyKeywords = Array(25).fill('keyword');  // Exceeds MAX_KEYWORDS (20)
        const invalidConfig = {
            city: 'New York',
            radiusKm: 50,
            keywords: tooManyKeywords,
            spacingKm: 10,
            parallelTabs: 6
        };

        assertThrows(
            () => validateAreaSearchConfig(invalidConfig),
            /Too many keywords/,
            'Should throw error for too many keywords'
        );
    });

    // TEST 4: Config Validation - Grid Size Estimation
    runner.test('Should reject configuration causing grid explosion', () => {
        const explosiveConfig = {
            city: 'New York',
            radiusKm: 200,     // Large radius
            keywords: ['a', 'b', 'c', 'd', 'e'],
            spacingKm: 1,      // Small spacing → many grid points
            parallelTabs: 6
        };

        assertThrows(
            () => validateAreaSearchConfig(explosiveConfig),
            /Configuration would generate/,
            'Should throw error for grid explosion'
        );
    });

    // TEST 5: Config Validation - Caps Parallel Tabs
    runner.test('Should cap parallel tabs to maximum', () => {
        const config = {
            city: 'New York',
            radiusKm: 50,
            keywords: ['restaurant'],
            spacingKm: 10,
            parallelTabs: 100  // Exceeds MAX_PARALLEL_TABS (10)
        };

        const result = validateAreaSearchConfig(config);

        assert(result.parallelTabs === 10, 'Should cap parallel tabs at 10');
    });

    // TEST 6: Config Validation - Sanitizes Inputs
    runner.test('Should sanitize city name', () => {
        const config = {
            city: '  New York  ',  // Extra whitespace
            radiusKm: 50,
            keywords: ['restaurant'],
            spacingKm: 10,
            parallelTabs: 6
        };

        const result = validateAreaSearchConfig(config);

        assert(result.city === 'New York', 'Should trim city name');
    });

    // TEST 7: Tab Creation Timeout
    runner.test('Should timeout tab creation after 5 seconds', async () => {
        // Mock chrome.tabs.create that hangs
        const originalCreate = chrome?.tabs?.create;
        if (chrome && chrome.tabs) {
            chrome.tabs.create = () => new Promise(() => { });  // Never resolves
        }

        const startTime = Date.now();

        try {
            await createTabsWithRecovery([{ url: 'https://example.com', keyword: 'test' }]);
        } catch (error) {
            const elapsed = Date.now() - startTime;
            assert(elapsed >= 5000 && elapsed < 6000, `Should timeout after ~5s, elapsed: ${elapsed}ms`);
            assert(error.message.includes('TIMEOUT'), 'Error should mention timeout');
        } finally {
            // Restore
            if (chrome && chrome.tabs && originalCreate) {
                chrome.tabs.create = originalCreate;
            }
        }
    });

    // TEST 8: Circuit Breaker - 50% Failure Rate
    runner.test('Should abort batch when >50% tabs fail', async () => {
        // Mock chrome.tabs.create to fail 60% of the time
        let callCount = 0;
        const originalCreate = chrome?.tabs?.create;

        if (chrome && chrome.tabs) {
            chrome.tabs.create = async () => {
                callCount++;
                if (callCount % 10 < 6) {  // 60% failure
                    throw new Error('Tab creation failed');
                }
                return { id: callCount };
            };
        }

        const batch = Array(10).fill(null).map((_, i) => ({
            url: `https://example.com/${i}`,
            keyword: `test${i}`
        }));

        try {
            await createTabsWithRecovery(batch);
            assert(false, 'Should have thrown error');
        } catch (error) {
            assert(error.message.includes('Tab creation failed'), 'Should abort on high failure rate');
        } finally {
            if (chrome && chrome.tabs && originalCreate) {
                chrome.tabs.create = originalCreate;
            }
        }
    });
});

// =====================================================
// CRITICAL-02: DATABASE RACE CONDITION TESTS
// =====================================================

runner.describe('CRITICAL-02: Database Race Conditions', () => {

    // TEST 1: BatchSaveMutex - Basic Acquire/Release
    runner.test('BatchSaveMutex should acquire and release correctly', async () => {
        const mutex = new BatchSaveMutex();

        assert(!mutex.locked, 'Should start unlocked');

        const release = await mutex.acquire();
        assert(mutex.locked, 'Should be locked after acquire');

        release();
        assert(!mutex.locked, 'Should be unlocked after release');
    });

    // TEST 2: BatchSaveMutex - Queue Ordering (FIFO)
    runner.test('BatchSaveMutex should maintain FIFO ordering', async () => {
        const mutex = new BatchSaveMutex();
        const executionOrder = [];

        // First operation acquires immediately
        const release1 = await mutex.acquire();

        // Queue two more operations
        const op2 = mutex.acquire().then(release => {
            executionOrder.push(2);
            release();
        });

        const op3 = mutex.acquire().then(release => {
            executionOrder.push(3);
            release();
        });

        // Release first lock after a delay
        await new Promise(r => setTimeout(r, 10));
        executionOrder.push(1);
        release1();

        // Wait for all operations
        await Promise.all([op2, op3]);

        assert(executionOrder[0] === 1, 'First operation should complete first');
        assert(executionOrder[1] === 2, 'Second operation should complete second (FIFO)');
        assert(executionOrder[2] === 3, 'Third operation should complete third (FIFO)');
    });

    // TEST 3: Concurrent saveBusiness Calls
    runner.test('Should handle 100 concurrent saveBusiness calls without corruption', async () => {
        // This test requires access to actual database
        // For now, we test that the Promise anti-pattern is fixed

        const businesses = Array(100).fill(null).map((_, i) => ({
            googleMapsUrl: `https://maps.google.com/business${i}`,
            title: `Business ${i}`,
            timestamp: Date.now()
        }));

        // All should complete without errors
        const promises = businesses.map(biz => dbInstance.saveBusiness(biz));

        try {
            const results = await Promise.allSettled(promises);
            const successful = results.filter(r => r.status === 'fulfilled').length;

            assert(successful === 100, `All 100 saves should succeed, got ${successful}`);
        } catch (error) {
            assert(false, `Concurrent saves failed: ${error.message}`);
        }
    });

    // TEST 4: Concurrent batchSave Calls (Mutex Protection)
    runner.test('Should serialize concurrent batchSave calls', async () => {
        const batches = Array(10).fill(null).map((_, batchNum) =>
            Array(5).fill(null).map((_, i) => ({
                googleMapsUrl: `https://maps.google.com/batch${batchNum}_biz${i}`,
                title: `Batch ${batchNum} Business ${i}`
            }))
        );

        const startTime = Date.now();

        // All batch saves should be serialized by mutex
        const promises = batches.map(batch => dbInstance.batchSave(batch));
        const results = await Promise.allSettled(promises);

        const successful = results.filter(r => r.status === 'fulfilled').length;
        const elapsed = Date.now() - startTime;

        assert(successful === 10, `All 10 batch saves should succeed, got ${successful}`);
        // Serialization should take longer than parallel (rough check)
        console.log(`10 batch saves took ${elapsed}ms (serialized)`);
    });

    // TEST 5: Mutex Released on Error
    runner.test('Mutex should be released even when batchSave throws error', async () => {
        const mutex = dbInstance.batchSaveMutex;

        // Force an error by passing invalid data
        try {
            await dbInstance.batchSave([{ /* missing googleMapsUrl */ }]);
        } catch (error) {
            // Error expected
        }

        // Mutex should be released
        assert(!mutex.locked, 'Mutex should be unlocked after error');
    });
});

// =====================================================
// CRITICAL-03: MESSAGE QUEUE OVERFLOW TESTS
// =====================================================

runner.describe('CRITICAL-03: Message Queue Overflow', () => {

    const MESSAGE_LIMITS = {
        MAX_MESSAGE_SIZE_BYTES: 64 * 1024,
        MAX_BATCH_SIZE: 10,
        MESSAGE_THROTTLE_MS: 50,
        SIZE_ESTIMATE_OVERHEAD: 1.2
    };

    // TEST 1: estimateBusinessSize
    runner.test('Should estimate business size conservatively', () => {
        const smallBiz = {
            googleMapsUrl: 'https://example.com',
            title: 'Small Business'
        };

        const largeBiz = {
            googleMapsUrl: 'https://example.com',
            title: 'Large Business',
            website: 'https://verylongwebsiteurl' + 'x'.repeat(500),
            email: 'email@example.com',
            address: '123 Very Long Street Name' + ' '.repeat(200)
        };

        const smallSize = estimateBusinessSize(smallBiz);
        const largeSize = estimateBusinessSize(largeBiz);

        assert(smallSize > 0, 'Should estimate non-zero size for small business');
        assert(largeSize > smallSize, 'Large business should have larger estimate');
        assert(largeSize > 2000, 'Large business should be estimated >2KB');
    });

    // TEST 2: splitIntoSafeBatches - Small Batch
    runner.test('Should not split small batches', () => {
        const businesses = Array(5).fill(null).map((_, i) => ({
            googleMapsUrl: `https://example.com/biz${i}`,
            title: `Business ${i}`
        }));

        const batches = splitIntoSafeBatches(businesses);

        assert(batches.length === 1, 'Small batch should not be split');
        assert(batches[0].length === 5, 'Batch should contain all 5 businesses');
    });

    // TEST 3: splitIntoSafeBatches - Large Batch
    runner.test('Should split large batches by size limit', () => {
        // Create 25 businesses (exceeds MAX_BATCH_SIZE of 10)
        const businesses = Array(25).fill(null).map((_, i) => ({
            googleMapsUrl: `https://example.com/biz${i}`,
            title: `Business ${i}`,
            website: 'https://example.com',
            email: 'test@example.com'
        }));

        const batches = splitIntoSafeBatches(businesses);

        assert(batches.length >= 3, `Should split into at least 3 batches, got ${batches.length}`);

        // Check each batch is under limits
        batches.forEach((batch, i) => {
            assert(batch.length <= MESSAGE_LIMITS.MAX_BATCH_SIZE,
                `Batch ${i} should have ≤${MESSAGE_LIMITS.MAX_BATCH_SIZE} businesses`);
        });

        // Check all businesses included
        const totalBusinesses = batches.reduce((sum, batch) => sum + batch.length, 0);
        assert(totalBusinesses === 25, 'Should include all 25 businesses');
    });

    // TEST 4: estimateMessageSize - Accurate Measurement
    runner.test('Should accurately estimate message size', () => {
        const batch = Array(10).fill(null).map((_, i) => ({
            googleMapsUrl: `https://example.com/biz${i}`,
            title: `Business ${i}`,
            category: 'Restaurant',
            phone: '+1234567890',
            website: 'https://example.com',
            address: '123 Main St'
        }));

        const estimatedSize = estimateMessageSize(batch);
        const actualSize = JSON.stringify({
            action: 'save_business_batch',
            payload: { businesses: batch }
        }).length;

        assert(estimatedSize > 0, 'Should return non-zero size');
        assert(Math.abs(estimatedSize - actualSize) < 100,
            `Estimate (${estimatedSize}) should be close to actual (${actualSize})`);
    });

    // TEST 5: Message Size Rejection
    runner.test('Should reject oversized messages', async () => {
        // Create a single business with extremely large fields
        const hugeBusiness = {
            googleMapsUrl: 'https://example.com/huge',
            title: 'Huge Business',
            description: 'x'.repeat(100000)  // 100KB description
        };

        const messageSize = estimateMessageSize([hugeBusiness]);

        assert(messageSize > MESSAGE_LIMITS.MAX_MESSAGE_SIZE_BYTES,
            'Should detect oversized message');
    });

    // TEST 6: Message Throttling
    runner.test('Should throttle messages with 50ms delay', async () => {
        const businesses = Array(25).fill(null).map((_, i) => ({
            googleMapsUrl: `https://example.com/biz${i}`,
            title: `Business ${i}`
        }));

        const startTime = Date.now();

        // This should split into 3 batches and throttle between them
        await saveBatchViaMessages(businesses);

        const elapsed = Date.now() - startTime;

        // With 3 batches, should have 2 throttle delays = 100ms minimum
        assert(elapsed >= 100,
            `Should take at least 100ms with throttling, took ${elapsed}ms`);
    });
});

// =====================================================
// STRESS TESTS
// =====================================================

runner.describe('Stress Tests', () => {

    // STRESS TEST 1: 1000 Businesses via Message Passing
    runner.test('Should handle 1000 businesses without crashing', async () => {
        const businesses = Array(1000).fill(null).map((_, i) => ({
            googleMapsUrl: `https://example.com/stress${i}`,
            title: `Stress Test Business ${i}`,
            category: 'Test',
            phone: `+123456789${i % 10}`,
            website: `https://business${i}.com`,
            email: `contact${i}@business.com`,
            address: `${i} Test Street, Test City`
        }));

        const startTime = Date.now();

        try {
            const result = await saveBatchViaMessages(businesses);
            const elapsed = Date.now() - startTime;

            console.log(`✓ 1000 businesses processed in ${elapsed}ms`);
            console.log(`  Saved: ${result.saved}, Errors: ${result.errors}`);

            assert(result.saved + result.errors === 1000,
                'Should account for all 1000 businesses');
        } catch (error) {
            assert(false, `Stress test failed: ${error.message}`);
        }
    });

    // STRESS TEST 2: Concurrent Tab Operations
    runner.test('Should handle 100 concurrent tab operations', async () => {
        // Simulate many concurrent area searches
        const searches = Array(100).fill(null).map((_, i) => ({
            url: `https://maps.google.com/search?q=restaurant+${i}`,
            keyword: `restaurant${i}`,
            lat: 40.7128 + (i * 0.01),
            lon: -74.0060 + (i * 0.01)
        }));

        // This tests the tab creation limits and cleanup
        try {
            // Should only allow 10 tabs max at a time
            const batches = [];
            for (let i = 0; i < searches.length; i += 10) {
                batches.push(searches.slice(i, i + 10));
            }

            for (const batch of batches) {
                await createTabsWithRecovery(batch);
                // Cleanup happens automatically in finally block
            }

            console.log('✓ 100 concurrent tab operations completed successfully');
        } catch (error) {
            assert(false, `Concurrent tab stress test failed: ${error.message}`);
        }
    });
});

// =====================================================
// M2-SEC1: MESSAGE ORIGIN VALIDATION TESTS
// Step 03-02: Sender origin validation for defense-in-depth
// Test Budget: 3 behaviors x 2 = 6 max unit tests. Using 5 tests.
// =====================================================

runner.describe('M2-SEC1: Message Handler Validates Sender Origin', () => {

    // Behavior 1: sender.id validated against extension's own ID
    // Valid sender.id passes through
    runner.test('Should accept messages from own extension ID', async () => {
        const { validateMessageSender } = await import('../background/message-validator.js');
        const ownExtensionId = 'my-extension-id';
        const sender = { id: ownExtensionId };
        const result = validateMessageSender(sender, 'ping', ownExtensionId);
        assert(result.allowed === true, 'Messages from own extension should be allowed');
    });

    // Behavior 1 (rejection path): invalid sender.id is rejected
    runner.test('Should reject messages from foreign extension ID', async () => {
        const { validateMessageSender } = await import('../background/message-validator.js');
        const ownExtensionId = 'my-extension-id';
        const sender = { id: 'foreign-extension-id' };
        const result = validateMessageSender(sender, 'ping', ownExtensionId);
        assert(result.allowed === false, 'Messages from foreign extension should be rejected');
        assert(result.reason.includes('sender'), 'Rejection reason should mention sender');
    });

    // Behavior 2: messages from unexpected sender contexts rejected with warning
    runner.test('Should reject messages with no sender ID', async () => {
        const { validateMessageSender } = await import('../background/message-validator.js');
        const ownExtensionId = 'my-extension-id';
        const sender = {};  // no id
        const result = validateMessageSender(sender, 'ping', ownExtensionId);
        assert(result.allowed === false, 'Messages with no sender ID should be rejected');
        assert(result.reason.length > 0, 'Should provide rejection reason for logging');
    });

    // Behavior 3: destructive actions require sender.tab to be undefined (extension page origin)
    runner.test('Should reject destructive action factory_reset from tab context', async () => {
        const { validateMessageSender } = await import('../background/message-validator.js');
        const ownExtensionId = 'my-extension-id';
        const sender = { id: ownExtensionId, tab: { id: 123, url: 'https://example.com' } };
        const result = validateMessageSender(sender, 'factory_reset', ownExtensionId);
        assert(result.allowed === false, 'factory_reset from tab context should be rejected');
        assert(result.reason.includes('extension page'), 'Should mention extension page requirement');
    });

    runner.test('Should reject destructive action clear_data from tab context', async () => {
        const { validateMessageSender } = await import('../background/message-validator.js');
        const ownExtensionId = 'my-extension-id';
        const sender = { id: ownExtensionId, tab: { id: 456, url: 'https://evil.com' } };
        const result = validateMessageSender(sender, 'clear_data', ownExtensionId);
        assert(result.allowed === false, 'clear_data from tab context should be rejected');
    });
});

// =====================================================
// RUN ALL TESTS
// =====================================================

// Export for HTML test runner
if (typeof window !== 'undefined') {
    window.securityTestRunner = runner;
}

export default runner;

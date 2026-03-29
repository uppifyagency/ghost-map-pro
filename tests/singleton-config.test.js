/**
 * Acceptance Test: Singleton config is centralized and warns on conflicting options
 * Step 03-01: M8-CONFLICT1/2 - Singleton config race conditions
 *
 * Verifies:
 * 1. SessionPool and AutoScaler singletons accept config only on first initialization
 * 2. Subsequent callers can retrieve singletons without passing config (getters)
 * 3. Conflicting maxErrorScore (3 vs 5) and concurrency (1-5 vs 2-8) values are
 *    resolved to a single authoritative source (background/index.js values)
 * 4. A warning is logged if a second caller attempts to pass different config
 *
 * Test Budget: 4 distinct behaviors x 2 = 8 max unit tests (using 6)
 */
import { describe, test, expect } from './test-utils.js';
import {
    getSessionPool,
    resetSessionPoolForTest
} from '../lib/SessionPool.js';
import {
    getAutoScaler,
    resetAutoScalerForTest
} from '../lib/AutoScaler.js';

describe('Singleton config is centralized and warns on conflicting options', () => {

    // Behavior 1: SessionPool singleton uses authoritative config from first caller
    // and warns when second caller passes conflicting maxErrorScore
    test('getSessionPool preserves first config and warns on conflicting maxErrorScore', () => {
        // GIVEN: Singleton is reset (clean state)
        resetSessionPoolForTest();

        // WHEN: First call with authoritative config (background/index.js values)
        const pool1 = getSessionPool({ maxErrorScore: 5, maxPoolSize: 20 });

        // THEN: Config is applied
        expect(pool1.maxErrorScore).toBe(5);

        // WHEN: Second call with CONFLICTING config (area-search.js had maxErrorScore: 3)
        const pool2 = getSessionPool({ maxErrorScore: 3 });

        // THEN: Same instance returned
        expect(pool1 === pool2).toBe(true);

        // THEN: Original config preserved (NOT overwritten to 3)
        expect(pool2.maxErrorScore).toBe(5);

        // THEN: A conflict warning was recorded
        expect(pool2._lastConflictWarning).not.toBeNull();
        expect(pool2._lastConflictWarning).toContain('maxErrorScore');
    });

    // Behavior 2: AutoScaler singleton uses authoritative config from first caller
    // and warns when second caller passes conflicting concurrency range
    test('getAutoScaler preserves first config and warns on conflicting concurrency', () => {
        // GIVEN: Singleton is reset (clean state)
        resetAutoScalerForTest();

        // WHEN: First call with authoritative config (background/index.js values)
        const scaler1 = getAutoScaler({ minConcurrency: 1, maxConcurrency: 5 });

        // THEN: Config is applied
        expect(scaler1.options.minConcurrency).toBe(1);
        expect(scaler1.options.maxConcurrency).toBe(5);

        // WHEN: Second call with CONFLICTING config (jobQueue.js had min:2, max:8)
        const scaler2 = getAutoScaler({ minConcurrency: 2, maxConcurrency: 8 });

        // THEN: Same instance returned
        expect(scaler1 === scaler2).toBe(true);

        // THEN: Original config preserved
        expect(scaler2.options.minConcurrency).toBe(1);
        expect(scaler2.options.maxConcurrency).toBe(5);

        // THEN: A conflict warning was recorded
        expect(scaler2._lastConflictWarning).not.toBeNull();
        expect(scaler2._lastConflictWarning).toContain('minConcurrency');
    });

    // Behavior 3: Getters work without passing config after initialization
    test('singletons retrieved without config return the authoritative instance', () => {
        // GIVEN: Singletons initialized with authoritative config
        resetSessionPoolForTest();
        resetAutoScalerForTest();

        getSessionPool({ maxErrorScore: 5, maxPoolSize: 20 });
        getAutoScaler({ minConcurrency: 1, maxConcurrency: 5 });

        // WHEN: Retrieved without config (as consumer modules should do)
        const pool = getSessionPool();
        const scaler = getAutoScaler();

        // THEN: Returns instances with the authoritative config
        expect(pool.maxErrorScore).toBe(5);
        expect(pool.maxPoolSize).toBe(20);
        expect(scaler.options.minConcurrency).toBe(1);
        expect(scaler.options.maxConcurrency).toBe(5);
    });

    // Behavior 4: No warning when config is identical (not conflicting)
    test('no conflict warning when second caller passes identical config', () => {
        resetSessionPoolForTest();

        // First call
        getSessionPool({ maxErrorScore: 5, maxPoolSize: 20 });

        // Second call with SAME config
        const pool = getSessionPool({ maxErrorScore: 5, maxPoolSize: 20 });

        // THEN: No conflict warning (values are identical)
        expect(pool._lastConflictWarning).toBeNull();
    });
});

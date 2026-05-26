/**
 * Ghost Map Pro - Safe Singleton Factory
 * FIX H-005: Singleton pattern with parameter validation and warnings
 * 
 * PROBLEM: Multiple modules call getSessionPool/getStatistics with different params
 *          First caller wins, subsequent params are silently ignored
 * 
 * SOLUTION: Factory that:
 *   - Validates params on first call
 *   - Warns if subsequent calls have different params
 *   - Provides clear error messages
 *   - Supports reset for testing
 */

// SEC-1 FIX (2026-05-10): path corrected to project-root /lib.
import { logger } from '../../lib/utils.js';

/**
 * @typedef {Object} SingletonConfig
 * @property {string} name - Singleton name for logging
 * @property {Function} factory - Factory function to create instance
 * @property {Function} [validateParams] - Optional param validator
 * @property {Function} [compareParams] - Optional param comparator
 */

/**
 * Create a safe singleton getter
 * @param {SingletonConfig} config
 * @returns {Function} Getter function
 */
export function createSafeSingleton(config) {
    const { name, factory, validateParams, compareParams } = config;
    
    let instance = null;
    let initialParams = null;
    let creationStack = null;
    
    /**
     * Get or create singleton instance
     * @param {Object} params - Configuration parameters
     * @returns {Object} Singleton instance
     */
    function getInstance(params = {}) {
        // First call - create instance
        if (!instance) {
            // Validate params if validator provided
            if (validateParams) {
                const validation = validateParams(params);
                if (!validation.valid) {
                    throw new Error(`[${name}] Invalid params: ${validation.error}`);
                }
            }
            
            // Store creation context for debugging
            initialParams = { ...params };
            creationStack = new Error().stack;
            
            // Create instance
            instance = factory(params);
            
            logger.info(`[${name}] Singleton created with params:`, 
                JSON.stringify(params, null, 2).substring(0, 200));
            
            return instance;
        }
        
        // Subsequent call - check for param mismatch
        if (Object.keys(params).length > 0) {
            const isDifferent = compareParams 
                ? compareParams(initialParams, params)
                : !deepEqual(initialParams, params);
            
            if (isDifferent) {
                logger.warn(
                    `[${name}] ⚠️ getInstance() called with DIFFERENT params!\n` +
                    `  Initial params: ${JSON.stringify(initialParams)}\n` +
                    `  New params: ${JSON.stringify(params)}\n` +
                    `  Initial creation at:\n${creationStack?.split('\n').slice(1, 4).join('\n')}\n` +
                    `  This call will use the EXISTING instance with initial params.`
                );
            }
        }
        
        return instance;
    }
    
    /**
     * Check if singleton exists
     * @returns {boolean}
     */
    getInstance.exists = () => instance !== null;
    
    /**
     * Get current params (for debugging)
     * @returns {Object|null}
     */
    getInstance.getParams = () => initialParams ? { ...initialParams } : null;
    
    /**
     * Reset singleton (for testing only)
     * @param {boolean} force - Must be true to confirm
     */
    getInstance.reset = (force = false) => {
        if (!force) {
            throw new Error(`[${name}] reset() requires force=true parameter`);
        }
        
        // Call cleanup if instance has it
        if (instance && typeof instance.cleanup === 'function') {
            try {
                instance.cleanup();
            } catch (e) {
                logger.warn(`[${name}] Cleanup failed:`, e);
            }
        }
        
        instance = null;
        initialParams = null;
        creationStack = null;
        
        logger.info(`[${name}] Singleton reset`);
    };
    
    return getInstance;
}

/**
 * Deep equality check for objects
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
function deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null) return false;
    if (typeof a !== typeof b) return false;
    
    if (typeof a === 'object') {
        const keysA = Object.keys(a);
        const keysB = Object.keys(b);
        
        if (keysA.length !== keysB.length) return false;
        
        for (const key of keysA) {
            if (!keysB.includes(key)) return false;
            if (!deepEqual(a[key], b[key])) return false;
        }
        
        return true;
    }
    
    return false;
}

// ============================================================
// PRE-BUILT SAFE SINGLETONS FOR GHOST MAP PRO
// ============================================================

/**
 * Example: Safe SessionPool singleton
 * 
 * Usage:
 *   import { getSessionPool } from './SafeSingleton.js';
 *   const pool = getSessionPool({ maxPoolSize: 20 });
 */

// Validators for common singletons
const sessionPoolValidator = (params) => {
    const errors = [];
    
    if (params.maxPoolSize !== undefined) {
        if (typeof params.maxPoolSize !== 'number' || params.maxPoolSize < 1 || params.maxPoolSize > 100) {
            errors.push('maxPoolSize must be number 1-100');
        }
    }
    
    if (params.maxUsageCount !== undefined) {
        if (typeof params.maxUsageCount !== 'number' || params.maxUsageCount < 1) {
            errors.push('maxUsageCount must be positive number');
        }
    }
    
    if (params.maxErrorScore !== undefined) {
        if (typeof params.maxErrorScore !== 'number' || params.maxErrorScore < 1) {
            errors.push('maxErrorScore must be positive number');
        }
    }
    
    return {
        valid: errors.length === 0,
        error: errors.join(', ')
    };
};

const statisticsValidator = (params) => {
    const errors = [];
    
    if (params.logIntervalSecs !== undefined) {
        if (typeof params.logIntervalSecs !== 'number' || params.logIntervalSecs < 1) {
            errors.push('logIntervalSecs must be positive number');
        }
    }
    
    if (params.persistIntervalMs !== undefined) {
        if (typeof params.persistIntervalMs !== 'number' || params.persistIntervalMs < 1000) {
            errors.push('persistIntervalMs must be >= 1000');
        }
    }
    
    return {
        valid: errors.length === 0,
        error: errors.join(', ')
    };
};

// Compare only the keys that matter for each singleton
const sessionPoolComparer = (initial, current) => {
    const keys = ['maxPoolSize', 'maxUsageCount', 'maxErrorScore', 'maxAgeSecs'];
    return keys.some(key => {
        if (current[key] === undefined) return false;
        return initial[key] !== current[key];
    });
};

const statisticsComparer = (initial, current) => {
    const keys = ['logIntervalSecs', 'persistIntervalMs'];
    return keys.some(key => {
        if (current[key] === undefined) return false;
        return initial[key] !== current[key];
    });
};

// Export pre-configured singleton factories
// These would replace the existing getSessionPool, getStatistics, etc.

/**
 * MIGRATION GUIDE:
 * 
 * 1. In SessionPool.js, change:
 *    
 *    // OLD:
 *    let instance = null;
 *    export function getSessionPool(options) {
 *        if (!instance) instance = new SessionPool(options);
 *        return instance;
 *    }
 *    
 *    // NEW:
 *    import { createSafeSingleton } from './SafeSingleton.js';
 *    
 *    export const getSessionPool = createSafeSingleton({
 *        name: 'SessionPool',
 *        factory: (params) => new SessionPool(params),
 *        validateParams: sessionPoolValidator,
 *        compareParams: sessionPoolComparer
 *    });
 * 
 * 2. Similar changes for Statistics.js, AutoScaler.js, etc.
 */

export {
    deepEqual,
    sessionPoolValidator,
    statisticsValidator,
    sessionPoolComparer,
    statisticsComparer
};

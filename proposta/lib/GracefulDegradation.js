/**
 * Ghost Map Pro - Graceful Degradation Utilities
 * FIX C-003: No Graceful Degradation - Area search fails silently
 * 
 * PROBLEM: Tab creation errors, network failures, and other errors
 *          cause silent failures with data loss
 * 
 * SOLUTION: Comprehensive error recovery system with:
 *   - Automatic retries with exponential backoff
 *   - Fallback strategies
 *   - Error classification
 *   - User notification
 *   - Partial result preservation
 */

// SEC-1 FIX (2026-05-10): path corrected to project-root /lib.
import { logger } from '../../lib/utils.js';

// ============================================================
// ERROR CLASSIFICATION
// ============================================================

/**
 * Error categories for appropriate handling
 */
export const ErrorCategory = {
    TRANSIENT: 'transient',      // Retry likely to succeed
    PERMANENT: 'permanent',      // Don't retry
    RATE_LIMIT: 'rate_limit',    // Wait and retry
    RESOURCE: 'resource',        // System resource issue
    NETWORK: 'network',          // Network connectivity
    PERMISSION: 'permission',    // Missing permissions
    UNKNOWN: 'unknown'           // Unclassified
};

/**
 * Classify an error for appropriate handling
 * @param {Error} error
 * @returns {string} ErrorCategory
 */
export function classifyError(error) {
    const message = error?.message?.toLowerCase() || '';
    const name = error?.name?.toLowerCase() || '';
    
    // Rate limiting
    if (message.includes('429') || message.includes('too many') || message.includes('rate limit')) {
        return ErrorCategory.RATE_LIMIT;
    }
    
    // Network errors
    if (message.includes('network') || message.includes('fetch') || 
        message.includes('connection') || message.includes('timeout') ||
        name.includes('networkerror') || name.includes('typeerror')) {
        return ErrorCategory.NETWORK;
    }
    
    // Permission errors
    if (message.includes('permission') || message.includes('not allowed') ||
        message.includes('access denied') || message.includes('403')) {
        return ErrorCategory.PERMISSION;
    }
    
    // Resource errors (tabs, memory, etc.)
    if (message.includes('tab') || message.includes('memory') ||
        message.includes('quota') || message.includes('resource')) {
        return ErrorCategory.RESOURCE;
    }
    
    // Transient errors (likely to succeed on retry)
    if (message.includes('500') || message.includes('502') || 
        message.includes('503') || message.includes('504') ||
        message.includes('temporary') || message.includes('unavailable')) {
        return ErrorCategory.TRANSIENT;
    }
    
    // Permanent errors
    if (message.includes('invalid') || message.includes('not found') ||
        message.includes('404') || message.includes('malformed')) {
        return ErrorCategory.PERMANENT;
    }
    
    return ErrorCategory.UNKNOWN;
}

// ============================================================
// RETRY STRATEGIES
// ============================================================

/**
 * Exponential backoff with jitter
 * @param {number} attempt - Current attempt (0-indexed)
 * @param {Object} options
 * @returns {number} Delay in ms
 */
export function exponentialBackoff(attempt, options = {}) {
    const {
        baseDelay = 1000,
        maxDelay = 30000,
        jitterPercent = 0.25
    } = options;
    
    const exponentialDelay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
    const jitter = exponentialDelay * jitterPercent * (Math.random() - 0.5) * 2;
    
    return Math.max(0, exponentialDelay + jitter);
}

/**
 * Linear backoff for rate limiting
 * @param {number} attempt
 * @param {Object} options
 * @returns {number}
 */
export function linearBackoff(attempt, options = {}) {
    const { baseDelay = 5000, increment = 5000, maxDelay = 60000 } = options;
    return Math.min(baseDelay + (attempt * increment), maxDelay);
}

// ============================================================
// RETRY WITH FALLBACK
// ============================================================

/**
 * @typedef {Object} RetryOptions
 * @property {number} [maxAttempts=3] - Maximum retry attempts
 * @property {Function} [backoffFn] - Backoff function
 * @property {Function} [shouldRetry] - Custom retry predicate
 * @property {Function} [onRetry] - Called before each retry
 * @property {Function} [fallback] - Fallback function if all retries fail
 * @property {boolean} [preservePartialResults=true] - Keep partial results on failure
 */

/**
 * Execute function with automatic retry and fallback
 * @param {Function} fn - Async function to execute
 * @param {RetryOptions} options
 * @returns {Promise<{success: boolean, result?: any, error?: Error, attempts: number}>}
 */
export async function retryWithFallback(fn, options = {}) {
    const {
        maxAttempts = 3,
        backoffFn = exponentialBackoff,
        shouldRetry = defaultShouldRetry,
        onRetry = null,
        fallback = null,
        preservePartialResults = true,
        context = {}
    } = options;
    
    let lastError = null;
    let partialResult = null;
    
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
            const result = await fn(attempt, partialResult);
            
            return {
                success: true,
                result,
                attempts: attempt + 1
            };
        } catch (error) {
            lastError = error;
            const category = classifyError(error);
            
            logger.warn(`[Retry] Attempt ${attempt + 1}/${maxAttempts} failed:`, {
                message: error.message,
                category,
                context
            });
            
            // Check if we should retry
            if (attempt < maxAttempts - 1 && shouldRetry(error, category, attempt)) {
                const delay = backoffFn(attempt, { 
                    // Use longer delays for rate limiting
                    baseDelay: category === ErrorCategory.RATE_LIMIT ? 5000 : 1000
                });
                
                if (onRetry) {
                    try {
                        partialResult = await onRetry(error, attempt, partialResult);
                    } catch (e) {
                        logger.warn('[Retry] onRetry handler failed:', e);
                    }
                }
                
                logger.info(`[Retry] Waiting ${delay}ms before attempt ${attempt + 2}...`);
                await sleep(delay);
            }
        }
    }
    
    // All retries failed - try fallback
    if (fallback) {
        try {
            logger.info('[Retry] All attempts failed, trying fallback...');
            const fallbackResult = await fallback(lastError, partialResult);
            
            return {
                success: true,
                result: fallbackResult,
                attempts: maxAttempts,
                usedFallback: true
            };
        } catch (fallbackError) {
            logger.error('[Retry] Fallback also failed:', fallbackError);
            lastError = fallbackError;
        }
    }
    
    return {
        success: false,
        error: lastError,
        attempts: maxAttempts,
        partialResult: preservePartialResults ? partialResult : undefined
    };
}

/**
 * Default retry predicate
 */
function defaultShouldRetry(error, category, attempt) {
    // Don't retry permanent errors
    if (category === ErrorCategory.PERMANENT) {
        return false;
    }
    
    // Don't retry permission errors
    if (category === ErrorCategory.PERMISSION) {
        return false;
    }
    
    // Retry everything else
    return true;
}

// ============================================================
// TAB CREATION WITH RECOVERY (FIX C-003 SPECIFIC)
// ============================================================

/**
 * Create tab with automatic recovery
 * @param {Object} options - Tab creation options
 * @param {Object} recoveryOptions
 * @returns {Promise<chrome.tabs.Tab>}
 */
export async function createTabWithRecovery(options, recoveryOptions = {}) {
    const {
        maxAttempts = 3,
        onFailure = null,
        closeOnError = true
    } = recoveryOptions;
    
    let tabId = null;
    
    const result = await retryWithFallback(
        async (attempt) => {
            // Try to create tab
            const tab = await chrome.tabs.create(options);
            tabId = tab.id;
            
            // Verify tab was created successfully
            if (!tab || !tab.id) {
                throw new Error('Tab creation returned invalid result');
            }
            
            // Wait for tab to be ready
            await waitForTabReady(tab.id);
            
            return tab;
        },
        {
            maxAttempts,
            shouldRetry: (error, category) => {
                // Retry resource errors (too many tabs, etc.)
                return category === ErrorCategory.RESOURCE || 
                       category === ErrorCategory.TRANSIENT;
            },
            onRetry: async (error, attempt) => {
                // Clean up failed tab before retry
                if (tabId && closeOnError) {
                    try {
                        await chrome.tabs.remove(tabId);
                    } catch (e) {
                        // Tab may already be closed
                    }
                    tabId = null;
                }
                
                // If too many tabs, close some
                if (error.message?.includes('tab')) {
                    await cleanupExcessTabs();
                }
            }
        }
    );
    
    if (!result.success) {
        // Clean up any partial state
        if (tabId && closeOnError) {
            try {
                await chrome.tabs.remove(tabId);
            } catch (e) {}
        }
        
        // Notify about failure
        if (onFailure) {
            onFailure(result.error);
        }
        
        throw result.error;
    }
    
    return result.result;
}

/**
 * Wait for tab to be fully loaded
 */
async function waitForTabReady(tabId, timeout = 30000) {
    return new Promise((resolve, reject) => {
        const timeoutId = setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            reject(new Error('Tab load timeout'));
        }, timeout);
        
        const listener = (updatedTabId, changeInfo, tab) => {
            if (updatedTabId === tabId && changeInfo.status === 'complete') {
                clearTimeout(timeoutId);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve(tab);
            }
        };
        
        chrome.tabs.onUpdated.addListener(listener);
        
        // Check if already complete
        chrome.tabs.get(tabId).then(tab => {
            if (tab.status === 'complete') {
                clearTimeout(timeoutId);
                chrome.tabs.onUpdated.removeListener(listener);
                resolve(tab);
            }
        }).catch(reject);
    });
}

/**
 * Close excess tabs to free resources
 */
async function cleanupExcessTabs() {
    try {
        const tabs = await chrome.tabs.query({ 
            url: 'https://www.google.com/maps/*' 
        });
        
        // Keep only 2 tabs, close the rest (oldest first)
        const MAX_TABS = 2;
        if (tabs.length > MAX_TABS) {
            const toClose = tabs
                .sort((a, b) => (a.id || 0) - (b.id || 0))
                .slice(0, tabs.length - MAX_TABS);
            
            for (const tab of toClose) {
                try {
                    await chrome.tabs.remove(tab.id);
                } catch (e) {}
            }
            
            logger.info(`[Cleanup] Closed ${toClose.length} excess tabs`);
        }
    } catch (e) {
        logger.warn('[Cleanup] Failed to cleanup tabs:', e);
    }
}

// ============================================================
// PARTIAL RESULT PRESERVATION
// ============================================================

/**
 * Save partial results on failure
 * @param {string} key - Storage key
 * @param {any} data - Partial data
 * @param {Object} metadata - Additional context
 */
export async function savePartialResults(key, data, metadata = {}) {
    try {
        const entry = {
            data,
            metadata: {
                ...metadata,
                savedAt: Date.now(),
                reason: 'partial_failure'
            }
        };
        
        await chrome.storage.local.set({
            [`partial_${key}`]: entry
        });
        
        logger.info(`[PartialSave] Saved partial results for ${key}`, metadata);
    } catch (e) {
        logger.error('[PartialSave] Failed to save partial results:', e);
    }
}

/**
 * Recover partial results
 * @param {string} key
 * @returns {Promise<{data: any, metadata: Object}|null>}
 */
export async function recoverPartialResults(key) {
    try {
        const result = await chrome.storage.local.get(`partial_${key}`);
        const entry = result[`partial_${key}`];
        
        if (entry) {
            logger.info(`[PartialRecover] Found partial results for ${key}`, entry.metadata);
            return entry;
        }
    } catch (e) {
        logger.warn('[PartialRecover] Failed to recover:', e);
    }
    
    return null;
}

/**
 * Clear partial results after successful completion
 * @param {string} key
 */
export async function clearPartialResults(key) {
    try {
        await chrome.storage.local.remove(`partial_${key}`);
    } catch (e) {
        // Ignore
    }
}

// ============================================================
// USER NOTIFICATION
// ============================================================

/**
 * Notify user of degraded operation
 * @param {Object} options
 */
export function notifyDegradedOperation(options) {
    const {
        title = 'Operation Partially Complete',
        message,
        type = 'warning',
        showDetails = true,
        details = {}
    } = options;
    
    // Broadcast to UI
    chrome.runtime.sendMessage({
        action: 'degraded_operation_notice',
        payload: {
            title,
            message,
            type,
            details: showDetails ? details : undefined,
            timestamp: Date.now()
        }
    }).catch(() => {
        // UI might not be open
    });
    
    logger.warn(`[Degraded] ${title}: ${message}`, details);
}

// ============================================================
// HELPER
// ============================================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export default {
    ErrorCategory,
    classifyError,
    exponentialBackoff,
    linearBackoff,
    retryWithFallback,
    createTabWithRecovery,
    savePartialResults,
    recoverPartialResults,
    clearPartialResults,
    notifyDegradedOperation
};

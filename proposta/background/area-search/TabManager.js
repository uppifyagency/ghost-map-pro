/**
 * Ghost Map Pro - Tab Manager Module
 * FIX C-001: Split area-search.js into focused modules
 * 
 * This module handles:
 *   - Tab creation and lifecycle
 *   - Parallel tab orchestration
 *   - Tab pool management
 *   - Error recovery
 * 
 * Extracted from: area-search.js (lines ~500-800)
 */

import { logger } from '../../lib/utils.js';
import { 
    retryWithFallback, 
    createTabWithRecovery,
    ErrorCategory,
    classifyError
} from '../../lib/GracefulDegradation.js';
import { managedSetTimeout, managedClearTimeout } from '../../lib/TimerRegistry.js';

// ============================================================
// CONFIGURATION
// ============================================================

export const TAB_CONFIG = {
    // Maximum concurrent tabs
    MAX_PARALLEL_TABS: 10,
    
    // Default parallel tabs
    DEFAULT_PARALLEL_TABS: 6,
    
    // Tab load timeout (ms)
    LOAD_TIMEOUT: 30000,
    
    // Script execution timeout (ms)
    SCRIPT_TIMEOUT: 45000,
    
    // Delay between tab operations (ms)
    INTER_TAB_DELAY: 500,
    
    // Tab cleanup timeout (ms)
    CLEANUP_TIMEOUT: 5000
};

// ============================================================
// TAB POOL CLASS
// ============================================================

/**
 * Manages a pool of browser tabs for parallel operations
 */
export class TabPool {
    /** @type {Map<number, TabInfo>} */
    #tabs = new Map();
    
    /** @type {number} */
    #maxSize;
    
    /** @type {boolean} */
    #isShuttingDown = false;
    
    /** @type {Set<number>} */
    #busyTabs = new Set();
    
    /** @type {Function|null} */
    #onTabError = null;
    
    /**
     * @param {number} maxSize - Maximum tabs in pool
     * @param {Function} [onTabError] - Error callback
     */
    constructor(maxSize = TAB_CONFIG.DEFAULT_PARALLEL_TABS, onTabError = null) {
        this.#maxSize = Math.min(maxSize, TAB_CONFIG.MAX_PARALLEL_TABS);
        this.#onTabError = onTabError;
        
        logger.info(`[TabPool] Created with max ${this.#maxSize} tabs`);
    }
    
    /**
     * Get pool size
     */
    get size() {
        return this.#tabs.size;
    }
    
    /**
     * Get available (non-busy) tab count
     */
    get available() {
        return this.#tabs.size - this.#busyTabs.size;
    }
    
    /**
     * Create tabs up to pool size
     * @param {number} count - Number of tabs to create
     * @returns {Promise<number[]>} Created tab IDs
     */
    async createTabs(count) {
        const toCreate = Math.min(count, this.#maxSize - this.#tabs.size);
        const created = [];
        
        for (let i = 0; i < toCreate; i++) {
            if (this.#isShuttingDown) break;
            
            try {
                const tab = await createTabWithRecovery({
                    url: 'about:blank',
                    active: false
                });
                
                this.#tabs.set(tab.id, {
                    id: tab.id,
                    status: 'idle',
                    createdAt: Date.now(),
                    usageCount: 0,
                    lastError: null
                });
                
                created.push(tab.id);
                
                // Small delay between tab creations
                if (i < toCreate - 1) {
                    await sleep(100);
                }
            } catch (error) {
                logger.error(`[TabPool] Failed to create tab ${i + 1}/${toCreate}:`, error);
                
                if (this.#onTabError) {
                    this.#onTabError(error, null);
                }
            }
        }
        
        logger.info(`[TabPool] Created ${created.length} tabs (pool: ${this.#tabs.size}/${this.#maxSize})`);
        return created;
    }
    
    /**
     * Acquire an available tab from the pool
     * @returns {Promise<number|null>} Tab ID or null if none available
     */
    async acquire() {
        // Find first non-busy tab
        for (const [tabId, info] of this.#tabs) {
            if (!this.#busyTabs.has(tabId)) {
                this.#busyTabs.add(tabId);
                info.status = 'busy';
                info.usageCount++;
                
                logger.debug(`[TabPool] Acquired tab ${tabId} (usage: ${info.usageCount})`);
                return tabId;
            }
        }
        
        // No tabs available, try to create one if under limit
        if (this.#tabs.size < this.#maxSize) {
            const created = await this.createTabs(1);
            if (created.length > 0) {
                return this.acquire();
            }
        }
        
        return null;
    }
    
    /**
     * Release a tab back to the pool
     * @param {number} tabId
     * @param {Error} [error] - If operation failed
     */
    release(tabId, error = null) {
        const info = this.#tabs.get(tabId);
        if (!info) return;
        
        this.#busyTabs.delete(tabId);
        info.status = 'idle';
        
        if (error) {
            info.lastError = error;
            info.errorCount = (info.errorCount || 0) + 1;
            
            // Remove tab if too many errors
            if (info.errorCount >= 3) {
                this.removeTab(tabId);
                return;
            }
        }
        
        logger.debug(`[TabPool] Released tab ${tabId} (errors: ${info.errorCount || 0})`);
    }
    
    /**
     * Remove a tab from the pool
     * @param {number} tabId
     */
    async removeTab(tabId) {
        const info = this.#tabs.get(tabId);
        if (!info) return;
        
        this.#tabs.delete(tabId);
        this.#busyTabs.delete(tabId);
        
        try {
            await chrome.tabs.remove(tabId);
            logger.debug(`[TabPool] Removed tab ${tabId}`);
        } catch (e) {
            // Tab may already be closed
        }
    }
    
    /**
     * Navigate a tab to a URL
     * @param {number} tabId
     * @param {string} url
     * @param {number} [timeout]
     * @returns {Promise<boolean>}
     */
    async navigateTab(tabId, url, timeout = TAB_CONFIG.LOAD_TIMEOUT) {
        return new Promise((resolve, reject) => {
            let timeoutId = null;
            let listener = null;
            
            const cleanup = () => {
                if (timeoutId) managedClearTimeout(timeoutId);
                if (listener) chrome.tabs.onUpdated.removeListener(listener);
            };
            
            timeoutId = managedSetTimeout(() => {
                cleanup();
                reject(new Error('TAB_LOAD_TIMEOUT'));
            }, timeout, `tab-${tabId}-navigate`, 'TabPool');
            
            listener = (updatedTabId, changeInfo) => {
                if (updatedTabId === tabId && changeInfo.status === 'complete') {
                    cleanup();
                    resolve(true);
                }
            };
            
            chrome.tabs.onUpdated.addListener(listener);
            
            chrome.tabs.update(tabId, { url }).catch(error => {
                cleanup();
                reject(error);
            });
        });
    }
    
    /**
     * Execute script in a tab
     * @param {number} tabId
     * @param {Function} func - Function to execute
     * @param {Array} [args] - Function arguments
     * @returns {Promise<any>}
     */
    async executeScript(tabId, func, args = []) {
        const results = await chrome.scripting.executeScript({
            target: { tabId },
            func,
            args
        });
        
        return results?.[0]?.result;
    }
    
    /**
     * Wait for all busy tabs to complete
     * @param {number} [timeout]
     */
    async waitForAll(timeout = 60000) {
        const start = Date.now();
        
        while (this.#busyTabs.size > 0) {
            if (Date.now() - start > timeout) {
                throw new Error('WAIT_TIMEOUT');
            }
            await sleep(100);
        }
    }
    
    /**
     * Shutdown and close all tabs
     * @returns {Promise<number>} Number of tabs closed
     */
    async shutdown() {
        this.#isShuttingDown = true;
        let closed = 0;
        
        const tabIds = [...this.#tabs.keys()];
        
        for (const tabId of tabIds) {
            try {
                await chrome.tabs.remove(tabId);
                closed++;
            } catch (e) {
                // Tab may already be closed
            }
        }
        
        this.#tabs.clear();
        this.#busyTabs.clear();
        
        logger.info(`[TabPool] Shutdown complete: closed ${closed} tabs`);
        return closed;
    }
    
    /**
     * Get pool statistics
     */
    getStats() {
        return {
            total: this.#tabs.size,
            busy: this.#busyTabs.size,
            available: this.#tabs.size - this.#busyTabs.size,
            maxSize: this.#maxSize,
            isShuttingDown: this.#isShuttingDown
        };
    }
}

// ============================================================
// PARALLEL TAB EXECUTOR
// ============================================================

/**
 * Execute tasks across multiple tabs in parallel
 */
export class ParallelTabExecutor {
    /** @type {TabPool} */
    #pool;
    
    /** @type {boolean} */
    #isPaused = false;
    
    /** @type {boolean} */
    #shouldStop = false;
    
    /** @type {Function|null} */
    #onProgress = null;
    
    /** @type {Function|null} */
    #onError = null;
    
    /**
     * @param {number} parallelTabs
     * @param {Object} callbacks
     */
    constructor(parallelTabs, callbacks = {}) {
        this.#pool = new TabPool(parallelTabs, (error, tabId) => {
            if (this.#onError) this.#onError(error, tabId);
        });
        
        this.#onProgress = callbacks.onProgress || null;
        this.#onError = callbacks.onError || null;
    }
    
    /**
     * Execute tasks in parallel
     * @param {Array<Object>} tasks - Tasks to execute
     * @param {Function} taskFn - Function to execute for each task
     * @returns {Promise<Array<{task: Object, result: any, error?: Error}>>}
     */
    async execute(tasks, taskFn) {
        const results = [];
        let completedCount = 0;
        
        // Create tab pool
        await this.#pool.createTabs(Math.min(tasks.length, this.#pool.available));
        
        // Process tasks
        const taskQueue = [...tasks];
        const activePromises = new Map();
        
        while (taskQueue.length > 0 || activePromises.size > 0) {
            // Check for pause/stop
            while (this.#isPaused && !this.#shouldStop) {
                await sleep(500);
            }
            
            if (this.#shouldStop) {
                break;
            }
            
            // Start new tasks if tabs available
            while (taskQueue.length > 0 && this.#pool.available > 0) {
                const task = taskQueue.shift();
                const tabId = await this.#pool.acquire();
                
                if (!tabId) {
                    taskQueue.unshift(task); // Put back
                    break;
                }
                
                const promise = this.#executeTask(tabId, task, taskFn)
                    .then(result => {
                        results.push({ task, result });
                        completedCount++;
                        
                        if (this.#onProgress) {
                            this.#onProgress(completedCount, tasks.length, task);
                        }
                    })
                    .catch(error => {
                        results.push({ task, error });
                        completedCount++;
                        
                        if (this.#onError) {
                            this.#onError(error, tabId, task);
                        }
                    })
                    .finally(() => {
                        activePromises.delete(promise);
                    });
                
                activePromises.set(promise, tabId);
            }
            
            // Wait for at least one to complete if at capacity
            if (activePromises.size > 0 && (taskQueue.length === 0 || this.#pool.available === 0)) {
                await Promise.race([...activePromises.keys()]);
            }
        }
        
        return results;
    }
    
    /**
     * Execute a single task
     * @private
     */
    async #executeTask(tabId, task, taskFn) {
        try {
            const result = await taskFn(tabId, task);
            this.#pool.release(tabId);
            return result;
        } catch (error) {
            this.#pool.release(tabId, error);
            throw error;
        }
    }
    
    /**
     * Pause execution
     */
    pause() {
        this.#isPaused = true;
        logger.info('[ParallelExecutor] Paused');
    }
    
    /**
     * Resume execution
     */
    resume() {
        this.#isPaused = false;
        logger.info('[ParallelExecutor] Resumed');
    }
    
    /**
     * Stop execution
     */
    stop() {
        this.#shouldStop = true;
        logger.info('[ParallelExecutor] Stopping...');
    }
    
    /**
     * Shutdown and cleanup
     */
    async shutdown() {
        this.#shouldStop = true;
        await this.#pool.shutdown();
    }
    
    /**
     * Get executor stats
     */
    getStats() {
        return {
            pool: this.#pool.getStats(),
            isPaused: this.#isPaused,
            shouldStop: this.#shouldStop
        };
    }
}

// ============================================================
// HELPER
// ============================================================

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export default {
    TAB_CONFIG,
    TabPool,
    ParallelTabExecutor
};

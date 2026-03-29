/**
 * M8-MISS3 FIX: Coordinated infrastructure shutdown
 *
 * Stops all infrastructure timers in dependency order:
 * 1. Job queue (stop active processing first)
 * 2. System monitor (depends on job queue metrics)
 * 3. AutoScaler (depends on system monitor)
 * 4. CircuitBreaker cleanup timer
 * 5. Session pool (independent, but shut down last for safety)
 *
 * This ensures components that depend on others are stopped before
 * their dependencies, preventing dangling references and timer leaks.
 */

import { logger } from './utils.js';

/**
 * Shutdown all infrastructure components in dependency order.
 *
 * @param {Object} components - Infrastructure components to shut down
 * @param {Object} components.jobQueue - JobQueue instance (stop + shutdown)
 * @param {Object} [components.systemMonitor] - SystemMonitor instance (stop)
 * @param {Object} [components.autoScaler] - AutoScaler instance (stop)
 * @param {Object} [components.circuitBreaker] - CircuitBreaker module (stopCleanupTimer)
 * @param {Object} [components.sessionPool] - SessionPool module (shutdown)
 * @returns {Promise<void>}
 */
export async function shutdownInfrastructure(components) {
    const {
        jobQueue,
        systemMonitor,
        autoScaler,
        circuitBreaker,
        sessionPool
    } = components;

    logger.info('[INFRASTRUCTURE] Starting coordinated shutdown...');

    // Phase 1: Stop job processing (must be first - other components serve the queue)
    if (jobQueue) {
        try {
            if (typeof jobQueue.stop === 'function') {
                await jobQueue.stop();
            }
            logger.info('[INFRASTRUCTURE] Job queue stopped');
        } catch (error) {
            logger.warn(`[INFRASTRUCTURE] Job queue stop failed: ${error.message}`);
        }
    }

    // Phase 2: Stop monitoring (depends on queue metrics)
    if (systemMonitor) {
        try {
            if (typeof systemMonitor.stop === 'function') {
                systemMonitor.stop();
            }
            logger.info('[INFRASTRUCTURE] System monitor stopped');
        } catch (error) {
            logger.warn(`[INFRASTRUCTURE] System monitor stop failed: ${error.message}`);
        }
    }

    // Phase 3: Stop autoscaler (depends on system monitor)
    if (autoScaler) {
        try {
            if (typeof autoScaler.stop === 'function') {
                autoScaler.stop();
            }
            logger.info('[INFRASTRUCTURE] AutoScaler stopped');
        } catch (error) {
            logger.warn(`[INFRASTRUCTURE] AutoScaler stop failed: ${error.message}`);
        }
    }

    // Phase 4: Stop circuit breaker cleanup timer
    if (circuitBreaker) {
        try {
            if (typeof circuitBreaker.stopCleanupTimer === 'function') {
                circuitBreaker.stopCleanupTimer();
            }
            logger.info('[INFRASTRUCTURE] Circuit breaker timer stopped');
        } catch (error) {
            logger.warn(`[INFRASTRUCTURE] Circuit breaker stop failed: ${error.message}`);
        }
    }

    // Phase 5: Shutdown session pool (persists state, last because independent)
    if (sessionPool) {
        try {
            if (typeof sessionPool.shutdown === 'function') {
                await sessionPool.shutdown();
            }
            logger.info('[INFRASTRUCTURE] Session pool shut down');
        } catch (error) {
            logger.warn(`[INFRASTRUCTURE] Session pool shutdown failed: ${error.message}`);
        }
    }

    logger.info('[INFRASTRUCTURE] Coordinated shutdown complete');
}

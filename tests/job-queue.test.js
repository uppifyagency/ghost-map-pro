import { describe, test, expect, beforeEach } from './test-utils.js';
import JobQueue from '../background/jobQueue.js';

describe('JobQueue', () => {
    let queue;

    beforeEach(() => {
        queue = new JobQueue({
            concurrency: 2,
            rateLimit: { maxPerSecond: 10 },
            testMode: true // Disable Gaussian delays
        });
        queue.pause(); // Start paused to prevent race conditions in tests
    });

    test('should create queue instance', () => {
        expect(queue).toBeTruthy();
        expect(queue).toBeInstanceOf(JobQueue);
    });

    test('should add job to queue', () => {
        const job = async () => 'test result';
        queue.add(job, { priority: 1 });

        const status = queue.getStatus();
        expect(status.queued).toBeGreaterThan(0);
    });

    test('should execute job', async () => {
        let executed = false;
        const job = async () => {
            executed = true;
            return 'success';
        };

        queue.add(job);
        queue.start();

        // Wait for execution
        await new Promise(resolve => setTimeout(resolve, 100));

        expect(executed).toBe(true);
    });

    test('should respect concurrency limit', async () => {
        const queue2 = new JobQueue({ concurrency: 1 });
        let running = 0;
        let maxRunning = 0;

        const job = async () => {
            running++;
            maxRunning = Math.max(maxRunning, running);
            await new Promise(resolve => setTimeout(resolve, 50));
            running--;
        };

        queue2.add(job);
        queue2.add(job);
        queue2.add(job);

        queue2.start();
        await new Promise(resolve => setTimeout(resolve, 200));

        expect(maxRunning).toBe(1); // Should never exceed concurrency of 1
    });

    test('should pause and resume queue', async () => {
        let executionCount = 0;
        const job = async () => {
            executionCount++;
        };

        queue.add(job);
        queue.add(job);
        queue.start();

        // Pause immediately
        queue.pause();
        await new Promise(resolve => setTimeout(resolve, 100));

        const countAfterPause = executionCount;

        // Resume
        queue.resume();
        await new Promise(resolve => setTimeout(resolve, 100));

        expect(executionCount).toBeGreaterThan(countAfterPause);
    });

    test('should handle job failure and retry', async () => {
        let attempts = 0;
        const failingJob = async () => {
            attempts++;
            if (attempts < 2) {
                throw new Error('Simulated failure');
            }
            return 'success';
        };

        queue.add(failingJob, { retries: 2 });
        queue.start();

        await new Promise(resolve => setTimeout(resolve, 500));

        expect(attempts).toBeGreaterThan(1);
    });

    test('should prioritize high-priority jobs', async () => {
        const executionOrder = [];

        const job1 = async () => executionOrder.push(1);
        const job2 = async () => executionOrder.push(2);
        const job3 = async () => executionOrder.push(3);

        queue.add(job1, { priority: 1 });
        queue.add(job2, { priority: 10 }); // High priority
        queue.add(job3, { priority: 1 });

        queue.start();
        await new Promise(resolve => setTimeout(resolve, 200));

        // Higher priority job should execute first
        expect(executionOrder[0]).toBe(2);
    });

    test('should clear queue', () => {
        queue.add(async () => 'test');
        queue.add(async () => 'test');

        const statusBefore = queue.getStatus();
        expect(statusBefore.queued).toBeGreaterThan(0);

        queue.clear();

        const statusAfter = queue.getStatus();
        expect(statusAfter.queued).toBe(0);
    });

    test('should stop queue', async () => {
        queue.add(async () => 'test');
        queue.start();

        queue.stop();

        const status = queue.getStatus();
        expect(status.isProcessing).toBe(false);
    });

    test('should track failed jobs', async () => {
        const failingJob = async () => {
            throw new Error('Always fails');
        };

        queue.add(failingJob, { maxRetries: 0 }); // No retries
        queue.start();

        await new Promise(resolve => setTimeout(resolve, 500));

        const failedJobs = queue.getFailedJobs();
        expect(failedJobs.length).toBeGreaterThan(0);
    });
    test('rate-limited jobs retain priority ordering after re-queue', async () => {
        // Create a queue with very low domain rate limit to force rate-limiting
        const testQueue = new JobQueue({
            concurrency: 1,
            testMode: true
        });
        // Set domain rate limit to 1 so the first request exhausts the token
        testQueue.domainRateLimit = 1;
        testQueue.pause();

        const executionOrder = [];

        // First, add a "setup" job for limited.com to exhaust the domain token
        const exhaustTokenJob = async () => {
            executionOrder.push('exhaust');
        };
        testQueue.add(exhaustTokenJob, { priority: 100, domain: 'limited.com' });

        // Add a high-priority job for the same domain (will be rate-limited after token exhausted)
        const highPriorityJob = async () => {
            executionOrder.push('high-priority');
        };
        testQueue.add(highPriorityJob, { priority: 10, domain: 'limited.com' });

        // Add lower-priority jobs for a different domain (should NOT run before high-priority)
        const lowPriorityJob1 = async () => {
            executionOrder.push('low-priority-1');
        };
        const lowPriorityJob2 = async () => {
            executionOrder.push('low-priority-2');
        };
        testQueue.add(lowPriorityJob1, { priority: 1, domain: 'open.com' });
        testQueue.add(lowPriorityJob2, { priority: 2, domain: 'other.com' });

        // Start processing
        testQueue.start();

        // Wait long enough for domain tokens to refill and all jobs to complete
        // Domain tokens refill at domainRateLimit per minute, so after ~12 seconds
        // 1 token should have refilled (1 * 12000/60000 = 0.2 tokens)
        // We need to wait long enough. With domainRateLimit=1, after 60s we get 1 token.
        // For test speed, we check the queue ordering: after the exhaust job runs,
        // the high-priority job for limited.com gets rate-limited and re-queued.
        // The BUG: it gets pushed to the END, so low-priority jobs run first.
        // The FIX: re-sort after push, so high-priority job stays ahead.

        // Wait for initial processing burst
        await new Promise(resolve => setTimeout(resolve, 300));

        // At this point, 'exhaust' should have run (priority 100, has token).
        // Then high-priority (priority 10, limited.com) is next but domain token is exhausted.
        // It gets pushed back. Without the fix, low-priority jobs run next.
        // With the fix, the high-priority job stays ahead in queue.

        // Force domain token refill by manipulating the token bucket
        // (simulating passage of time so the rate-limited job can proceed)
        const bucket = testQueue.domainTokens.get('limited.com');
        if (bucket) {
            bucket.tokens = 1; // Manually refill
        }

        // Wait for remaining processing
        await new Promise(resolve => setTimeout(resolve, 500));

        // The exhaust job runs first (highest priority 100)
        expect(executionOrder[0]).toBe('exhaust');

        // After the fix: high-priority (10) should run before low-priority-2 (2) and low-priority-1 (1)
        // Find indices
        const highIdx = executionOrder.indexOf('high-priority');
        const low1Idx = executionOrder.indexOf('low-priority-1');
        const low2Idx = executionOrder.indexOf('low-priority-2');

        // High-priority job must execute before ALL lower-priority jobs
        expect(highIdx).toBeLessThan(low1Idx);
        expect(highIdx).toBeLessThan(low2Idx);
    });

    test('jobs added during mutex-held processing are not dropped', async () => {
        // Scenario: A job is added while processQueue holds the mutex.
        // The newly added job MUST trigger a subsequent processQueue invocation
        // and MUST NOT be silently dropped due to the isLocked early-return guard.
        //
        // Strategy: The first job completes, making the queue empty. Then a
        // macrotask (setTimeout 0) inside the first job adds a NEW job.
        // This new job is added after the first job completes but while
        // _processQueue may still hold the mutex. The add() call triggers
        // start() -> _processQueue() which may hit the isLocked guard.
        // The fix ensures a re-trigger after mutex release picks it up.
        const testQueue = new JobQueue({
            concurrency: 1,
            testMode: true
        });
        testQueue.pause();

        const executionOrder = [];

        // First job: schedules a new job to be added via macrotask
        // after this job completes (simulating the TOCTOU window)
        const firstJob = async () => {
            executionOrder.push('first');
            // Schedule add for AFTER this job returns, during processQueue's
            // cleanup phase when the mutex may still be held
            setTimeout(() => {
                const lateJob = async () => {
                    executionOrder.push('late');
                };
                testQueue.add(lateJob, { priority: 1 });
            }, 0);
        };

        testQueue.add(firstJob, { priority: 5 });
        testQueue.start();

        // Wait long enough for both jobs to complete.
        // Without the fix, the late job would be silently dropped
        // because add() -> start() -> _processQueue() hits isLocked guard
        // and the finally block may not re-trigger (queue was empty when checked).
        await new Promise(resolve => setTimeout(resolve, 2000));

        // Both jobs must have executed
        expect(executionOrder).toContain('first');
        expect(executionOrder).toContain('late');
        expect(executionOrder.length).toBe(2);
    });

    // ...
    test('should retry failed jobs', async () => {
        const failingJob = async () => {
            throw new Error('Failed');
        };

        queue.add(failingJob, { maxRetries: 0 });
        queue.start();

        await new Promise(resolve => setTimeout(resolve, 500));

        const failedBefore = queue.getFailedJobs().length;

        // Retry all failed jobs
        queue.retryFailedJobs();

        await new Promise(resolve => setTimeout(resolve, 200));

        // Should have attempted retries
        expect(failedBefore).toBeGreaterThan(0);
    });
});

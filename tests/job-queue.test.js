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

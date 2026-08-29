/**
 * BUG-2 — bounded timeout and stale active-job safety seam.
 * Run: node tests/run-jobqueue-timeout-reaper-node.mjs
 */

import {
    JOB_TIMEOUT_ERROR_CODE,
    findStaleActiveJobs,
    startTimedOperation
} from '../background/jobExecutionSafety.js';

let passed = 0;
let failed = 0;

function check(label, actual, expected) {
    if (actual === expected) {
        passed++;
        console.log(`  ok   ${label}`);
    } else {
        failed++;
        console.log(`  FAIL ${label}: expected ${String(expected)}, got ${String(actual)}`);
    }
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function settleWithin(promise, ms) {
    return Promise.race([
        Promise.resolve(promise).then(
            value => ({ status: 'fulfilled', value }),
            error => ({ status: 'rejected', error })
        ),
        wait(ms).then(() => ({ status: 'deadline' }))
    ]);
}

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

async function run() {
    console.log('\nBUG-2 — job timeout and stale active-job reaper\n');

    {
        let activeSlots = 1;
        let timeoutError = null;
        const operation = startTimedOperation(
            () => new Promise(() => {}),
            {
                timeoutMs: 15,
                jobId: 'job-never-settles',
                lastStep: 'page-fetch',
                onTimeout(error) {
                    timeoutError = error;
                    activeSlots--;
                }
            }
        );
        const outcome = await settleWithin(operation.promise, 100);
        check('never-settling operation rejects within the bound', outcome.status, 'rejected');
        check('timeout callback receives a JOB_TIMEOUT error', timeoutError?.code, JOB_TIMEOUT_ERROR_CODE);
        check('timeout callback releases the simulated active slot', activeSlots, 0);
    }

    {
        let timeoutCalls = 0;
        const operation = startTimedOperation(
            () => Promise.resolve('healthy result'),
            {
                timeoutMs: 30,
                onTimeout() {
                    timeoutCalls++;
                }
            }
        );
        const outcome = await settleWithin(operation.promise, 100);
        check('healthy operation completes before its timeout', outcome.value, 'healthy result');
        await wait(50);
        check('healthy operation does not invoke onTimeout', timeoutCalls, 0);
    }

    {
        const late = deferred();
        let activeSlots = 1;
        let timeoutCalls = 0;
        let completionCalls = 0;
        const operation = startTimedOperation(
            () => late.promise,
            {
                timeoutMs: 15,
                jobId: 'job-late-completion',
                onTimeout() {
                    timeoutCalls++;
                    activeSlots--;
                }
            }
        );
        const accounting = operation.promise.then(
            () => {
                completionCalls++;
                activeSlots++;
            },
            () => {}
        );
        const outcome = await settleWithin(operation.promise, 100);
        late.resolve('late result');
        await accounting;
        await wait(10);
        check('late operation has already timed out', outcome.status, 'rejected');
        check('late completion does not invoke timeout twice', timeoutCalls, 1);
        check('late completion does not account completion', completionCalls, 0);
        check('late completion does not restore the released slot', activeSlots, 0);
    }

    {
        const now = 100000;
        const old = { id: 'old-job', startedAt: now - 5000 };
        const recent = { id: 'recent-job', startedAt: now - 500 };
        const future = { id: 'future-job', startedAt: now + 5000 };
        const malformed = { id: 'malformed-job', startedAt: 'unknown' };
        const activeJobs = new Map([
            [old.id, old],
            [recent.id, recent],
            [future.id, future],
            [malformed.id, malformed]
        ]);
        const stale = findStaleActiveJobs(activeJobs, { now, maxAgeMs: 1000 });
        check('reaper finds the old active entry', stale.map(job => job.id).join(','), 'old-job');
        check('reaper leaves the recent active entry out', stale.includes(recent), false);
    }
}

try {
    await run();
} catch (error) {
    failed++;
    console.log(`  FAIL runner error: ${error instanceof Error ? error.message : String(error)}`);
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total: ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

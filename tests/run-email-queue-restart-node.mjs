/**
 * BUG-3 — the email queue can have pending jobs but no worker processing them.
 * Run: node tests/run-email-queue-restart-node.mjs
 *
 * This runner tests the decision seam as behavior, not as a source-text rule,
 * and exercises the real JobQueue restart method without Chrome state.
 */

import { decideStartAction } from '../background/emailStartDecision.js';
import { JobQueue } from '../background/jobQueue.js';

let passed = 0;
let failed = 0;

function check(label, actual, expected) {
    if (actual === expected) {
        passed++;
        console.log(`  ok   ${label}`);
    } else {
        failed++;
        console.log(`  FAIL ${label}: expected ${expected}, got ${actual}`);
    }
}

console.log('\nBUG-3 — email queue restart decision\n');

// A queue with no active worker must not be rejected merely because jobs wait.
const inactivePendingStates = [
    {
        label: 'pending with no processing flag resumes the wedged queue',
        active: 0,
        pending: 142,
        isProcessing: false,
        isPaused: false,
        circuitOpen: false,
        expected: 'resume_wedged',
    },
    {
        label: 'stale isProcessing with no active job resumes the wedged queue',
        active: 0,
        pending: 7,
        isProcessing: true,
        isPaused: false,
        circuitOpen: false,
        expected: 'resume_wedged',
    },
    {
        label: 'circuit-open pending queue stays held',
        active: 0,
        pending: 3,
        isProcessing: false,
        isPaused: false,
        circuitOpen: true,
        expected: 'circuit_open',
    },
];

for (const state of inactivePendingStates) {
    check(state.label, decideStartAction(state), state.expected);
    check(`${state.label} satisfies pending-only property`,
        decideStartAction(state) === 'reject_running', false);
}

// An explicit user pause is a distinct non-restart outcome.
check('explicit user pause is not classified as a wedge',
    decideStartAction({
        active: 0,
        pending: 4,
        isProcessing: false,
        isPaused: true,
        circuitOpen: false,
    }),
    'paused');

// A live worker still owns the run, whether or not more jobs are pending.
check('active work rejects a duplicate start',
    decideStartAction({ active: 1, pending: 0 }),
    'reject_running');
check('active and pending work rejects a duplicate start',
    decideStartAction({ active: 2, pending: 19, isProcessing: true }),
    'reject_running');

// No queued work means there is no existing run to reject, unless the queue
// is explicitly held by the user or by the circuit breaker.
check('empty paused queue stays paused',
    decideStartAction({ active: 0, pending: 0, isPaused: true }),
    'paused');
check('empty circuit-open queue stays held',
    decideStartAction({ active: 0, pending: 0, circuitOpen: true }),
    'circuit_open');
check('empty queue starts a new run',
    decideStartAction({ active: 0, pending: 0 }),
    'start');

console.log('\nBUG-3 — forceRestartWorkers lifecycle guards\n');

function runForceRestartCase({ queue = [{ id: 'queued' }], activeJobs = [], isPaused = false,
    circuitOpen = false, stoppedByCircuit = false, mutexLocked = false,
    isProcessing = true, cancellationRequested = true, jobsAddedDuringProcessing = true } = {}) {
    const starts = [];
    const fakeQueue = {
        queue,
        activeJobs: new Map(activeJobs.map(id => [id, { id }])),
        isPaused,
        circuitOpen,
        _stoppedByCircuit: stoppedByCircuit,
        _cancellationRequested: cancellationRequested,
        _jobsAddedDuringProcessing: jobsAddedDuringProcessing,
        isProcessing,
        mutex: { isLocked: () => mutexLocked },
        start() { starts.push(true); },
    };
    const restarted = JobQueue.prototype.forceRestartWorkers.call(fakeQueue);
    return { restarted, starts, fakeQueue };
}

{
    const queued = [{ id: 'queued' }];
    const result = runForceRestartCase({ queue: queued });
    check('pending inactive queue restarts the workers', result.restarted, true);
    check('restart invokes start once', result.starts.length, 1);
    check('restart leaves existing queued jobs untouched', result.fakeQueue.queue, queued);
    check('restart clears stale processing state', result.fakeQueue.isProcessing, false);
    check('restart clears stale cancellation state', result.fakeQueue._cancellationRequested, false);
    check('restart clears stale dirty state', result.fakeQueue._jobsAddedDuringProcessing, false);
}

for (const [label, options] of [
    ['explicit user pause refuses restart', { isPaused: true }],
    ['open circuit refuses restart', { circuitOpen: true }],
    ['circuit halt intent refuses restart', { stoppedByCircuit: true }],
    ['active jobs refuse restart', { activeJobs: ['active'] }],
    ['empty queue refuses worker restart', { queue: [] }],
    ['locked mutex refuses restart', { mutexLocked: true }],
]) {
    const result = runForceRestartCase(options);
    check(label, result.restarted, false);
    check(`${label} does not invoke start`, result.starts.length, 0);
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

# background/jobExecutionSafety.js (100 LOC)

> **Role:** Pure, Chrome-free safety primitives for bounded job execution and stale active-job selection.

## Exports

- `JOB_TIMEOUT_ERROR_CODE` (line 1): stable `JOB_TIMEOUT` identity used by queue failure handling.
- `DEFAULT_JOB_TIMEOUT_MS` (line 2): five-minute final defense for a whole job attempt.
- `DEFAULT_ACTIVE_JOB_REAPER_INTERVAL_MS` (line 3): one-minute stale-job scan cadence.
- `DEFAULT_ACTIVE_JOB_MAX_AGE_MS` (line 4): five-minute stale-entry threshold.
- `createJobTimeoutError(options)` (lines 6-14): creates an error with `name`, `code`, `jobId`, `timeoutMs`, and `lastStep` fields.
- `startTimedOperation(fn, options)` (lines 16-82): starts a function behind a bounded timer and returns `{ promise, expire, isSettled, didTimeout }`. Normal fulfillment/rejection clears the timer. Explicit or scheduled expiry settles once, calls `onTimeout` once, and consumes late underlying settlement without changing the returned promise.
- `findStaleActiveJobs(activeJobs, options)` (lines 84-100): accepts the live `Map` values (or an iterable), returning only entries with finite `startedAt` values whose non-future age is at least `maxAgeMs`.

## Safety invariants

- The module has no Chrome imports, storage access, queue state, or other side effects.
- `timeoutMs` and `maxAgeMs` require positive finite values; `now` must be finite.
- Timeout observers cannot prevent the returned promise from rejecting.
- Late fulfillment or rejection after `expire()` is ignored by the returned operation.

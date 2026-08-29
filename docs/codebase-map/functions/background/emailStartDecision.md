# background/emailStartDecision.js (18 LOC)

> **Role:** Pure decision seam for the `start_email_scraping` queue guard. It has no Chrome dependency, so the queue-state contract can run in the Node test suite before the service-worker wiring is exercised.
> **Loaded by:** `background/index.js` line 60 (`decideStartAction`).
> **Singleton/stateful?** no — one stateless exported function.

## Module-level

### Imports
None.

### Constants
None.

### Module-level state
None.

### Side effects at load time
None.

## Public API

### `decideStartAction({active, pending, isProcessing, isPaused, circuitOpen})` — line 3
- **Visibility:** exported.
- **Async:** no — pure sync.
- **Returns:** `'reject_running' | 'start' | 'paused' | 'circuit_open' | 'resume_wedged'`.
- **Rules:** active jobs are the only evidence of a live worker; circuit and explicit user pause take priority; an empty, unheld queue starts fresh; pending jobs with no active worker request worker recovery.
- **Note:** `isProcessing` is accepted for the state contract but is not trusted as proof of a live worker because it can be stale after the loop exits.
- **Called by:** `background/index.js` `startEmailScraping()` at line 1971.
- **Tests:** `tests/run-email-queue-restart-node.mjs` (decision matrix and restart guards); `tests/run-s6-email-start-single-flight-node.mjs` (real start-source resume path).

## BUG-3 state contract

| Queue state | Decision | Caller action |
|---|---|---|
| `active > 0` | `reject_running` | Return `already_running`. |
| `pending <= 0`, no hold | `start` | Query targets and create a fresh batch. |
| `isPaused` | `paused` | Keep the explicit user pause. |
| `circuitOpen` | `circuit_open` | Keep the circuit-breaker hold. |
| `pending > 0`, `active === 0`, unheld | `resume_wedged` | Call `JobQueue.forceRestartWorkers()` without querying or re-queuing businesses. |

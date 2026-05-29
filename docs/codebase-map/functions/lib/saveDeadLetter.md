# lib/saveDeadLetter.js (NEW — SAVE-DLQ 2026-05-28)

> **Role:** Durable dead-letter queue (DLQ) for area-search business saves that fail AFTER `db.saveBusiness`'s in-process retry is exhausted. Backed by `chrome.storage.local` (survives BOTH SW eviction AND browser restart, unlike `chrome.storage.session`), so a dead-lettered record is recoverable on the next run. Created for the save-error-swallow fix — see `docs/feature/fix-area-search-save-error-swallow/rca.md`.
> **Consumed by:** `background/index.js` (`handleBusinessBatch` enqueue + `drain_save_dead_letter` handler), `background/area-search.js` (`finishTurbo` budgeted drain + queue-depth read).

## Design constraints (MV3 service worker)
- Runs in the SW → NO `localStorage`, NO `window`. `chrome` / `navigator` resolved at **call time** (not import time) so the module is unit-testable in pure Node with injected globals (`tests/run-save-dead-letter-node.mjs`).
- `QuotaExceededError` is **never** routed here (writing more to a full store is self-defeating); the caller keeps quota on a separate fast-fail path. The DLQ only holds TRANSIENT-but-exhausted failures.
- Bounded — user decision: NO `unlimitedStorage` permission, so the queue stays small.
- Drain is BUDGETED + single-pass → recovery can never stall a run.

## Module-level
### Constants
- `DLQ_KEY = 'gmp_save_dead_letter_v1'` — `chrome.storage.local` key.
- `export const DLQ_CAP = 1000` — bounded; oldest dropped FIFO (logged by caller via return value).
- `AGE_OUT_MS = 14 * 24 * 60 * 60 * 1000` — entries older than 14 days are dropped on drain.

### Private helpers
- `_local()` — resolves `chrome.storage.local` at call time; throws `'[DLQ] chrome.storage.local unavailable'` if absent.
- `_read()` / `_write(q)` — get/set the array under `DLQ_KEY` (defensive: non-array → `[]`).

## Exports

### `async enqueueDeadLetter(business, reason)`
- Pushes `{business, reason, ts}`; enforces `DLQ_CAP` (FIFO drop oldest). **MAY reject** (e.g. the DLQ write itself hits `QuotaExceededError`) — the caller (`handleBusinessBatch`) MUST wrap in try/catch and degrade (`dlqDropped++`), never let it escape into the batch loop.
- **Returns:** `{queued, dropped}`.

### `async getDeadLetterCount()`
- **Returns:** `number` — current global DLQ size (across all runs + the URL-import path).

### `async drainDeadLetter(saveFn, opts = {})`
- Single-pass, budgeted. For each entry calls `saveFn(business)` exactly ONCE (saveFn must be single-attempt — the per-record retry lives in `db.saveBusiness` and must not be re-applied). Successfully re-saved → removed; still-failing → kept. Entries older than `AGE_OUT_MS` dropped (counted).
- **opts:** `maxRecords = 100`, `maxMs = 3000`, `now = () => Date.now()` (injectable clock for tests).
- **Returns:** `{drained, remaining, agedOut, examined}`.

### `async isStorageActuallyFull(threshold = 0.99)`
- Re-verifies REAL storage pressure via `navigator.storage.estimate()` so a past quota failure cannot produce a stale "storage full" alert after the user frees space. Defensive — returns `false` on any error or missing API.

## Tests
- `tests/run-save-dead-letter-node.mjs` (43 assertions): REAL module behavior (enqueue/count/drain success+budget+time-budget/cap/quota-reject/storage-estimate) + STATIC wiring assertions across db.js/index.js/area-search.js/area-search-modal.js + LOGIC proof that `handleBusinessBatch`'s catch never escapes (the CRITICAL peer-review blocker).

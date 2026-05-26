# background/email-scraping-controller.js (34 LOC)

> **Role:** Thin testability seam extracted from `background/index.js`. Wraps the two-step "pause email scraping" sequence — pause the job queue, clear the keep-alive alarm — behind a factory function with injectable dependencies (`jobQueue`, `chromeAlarms`). Exists primarily so the same logic can be unit-tested in Node without a real `chrome.*` global. **Currently NOT imported by `background/index.js`** (which inlines the same logic); only consumer is `tests/email-scraper.test.js`. Status: legacy/seam, kept for tests.
> **Loaded by:** `tests/email-scraper.test.js` line 4. No production consumer. Confirmed via repo-wide grep — no other imports.
> **Singleton/stateful?** no — pure factory closure. Each `createEmailScrapingController({...})` call produces an independent controller object bound to its injected dependencies.

## Module-level
### Imports
- `logger` from `../lib/utils.js` (line 7).

### Constants
None.

### Module-level state
None.

### Side effects at load time
None — module defines a single named export and returns immediately.

## Public API

### `createEmailScrapingController({ jobQueue, chromeAlarms })` — line 16
- **Visibility:** exported (`export function`).
- **Async:** no (factory returns synchronously; the returned methods are also sync).
- **Params:** destructured object —
  - `jobQueue: { pause: () => void, … }` — the singleton job queue instance (in production this is the `JobQueue` from `background/jobQueue.js`).
  - `chromeAlarms: { clear: (name: string) => void, … }` — Chrome alarms API surface. In production: `chrome.alarms`. In tests: a stub.
- **Returns:** `{ stopEmailScraping, stopKeepAlive }` — two bound methods (see below).
- **Side effects:** none at factory-call time; effects happen when the returned methods are invoked.
- **Calls:** none directly. Closes over `jobQueue` and `chromeAlarms` for the returned methods.
- **Called by:** `tests/email-scraper.test.js` line 28 (`createEmailScrapingController({ jobQueue, chromeAlarms: chrome.alarms })`). NOT called by `background/index.js`.
- **Throws:** nothing in current implementation. No null-guard on `jobQueue`/`chromeAlarms` — passing `undefined` would throw `TypeError` only when the returned method is later invoked.
- **Notes:** The dependency-injection shape (rather than module-level imports of `chrome.alarms` and the queue) is the entire point of the seam — it lets the test file substitute test doubles. `docs/architecture.html` line 416 explicitly labels this module "legacy/seam; no current importer".

## Internal helpers

### `stopKeepAlive()` — line 18 (private to the factory closure, exposed on the returned object)
- **Visibility:** returned in the controller object (line 31) — externally callable, but defined inside the closure.
- **Async:** no.
- **Params:** none.
- **Returns:** `undefined`.
- **Side effects:** `chromeAlarms.clear('keepalive')` (line 19) — see "Alarm names" below.
- **Calls:** `chromeAlarms.clear`, `logger.debug` (line 20: `'[KEEPALIVE] Stopped'`).
- **Called by:** `stopEmailScraping` (line 25); also exposed on the returned object so tests can invoke it directly.
- **Throws:** would surface anything `chromeAlarms.clear` throws (Chrome's `clear` returns a promise but the result is ignored here — fire-and-forget).

### `stopEmailScraping()` — line 23 (returned on the controller object)
- **Visibility:** returned in the controller object (line 31).
- **Async:** no — the implementation does not `await` anything. `chrome.alarms.clear` returns a promise but the result is discarded.
- **Params:** none.
- **Returns:** `{ status: 'paused' }` (line 27).
- **Side effects:**
  1. `jobQueue.pause()` (line 24) — stops the job queue's `runNext` loop. Job queue state is preserved (no items dropped).
  2. `stopKeepAlive()` (line 25) — clears the keepalive alarm.
  3. `logger.info('Email scraping paused')` (line 26).
- **Calls:** `jobQueue.pause`, `stopKeepAlive`, `logger.info`.
- **Called by:** intended for the UI "Pause email scraping" message handler — but the production `background/index.js` does NOT route through here; it inlines `jobQueue.pause()` + `chrome.alarms.clear('keepalive')` directly. Only `tests/email-scraper.test.js` (line 28) wires it up.
- **Throws:** nothing under happy path; would surface failures from `jobQueue.pause()` or `chromeAlarms.clear`.

## Alarm names — what `stopKeepAlive` triggers
There is exactly **one** alarm involved in this module:
- **`'keepalive'`** (line 19) — Chrome MV3 alarm used to nudge the service worker awake every ~30 s while a long-running job is in flight (alarms below 1 minute use `chrome.alarms.create({periodInMinutes: 0.5})` in `background/index.js`'s keepalive setup; clearing it here lets the SW idle out normally once scraping stops). Clearing the alarm does **not** stop in-flight jobs — those are stopped by `jobQueue.pause()`. The two actions are intentionally complementary: queue-pause halts the *work*, alarm-clear halts the *wake nudges*.

There is no second alarm clear in this file, and no alarm creation. Creation lives in `background/index.js`.

## Persistence touch points
None. No reads/writes to `chrome.storage.*` or IndexedDB. The job queue's internal persistence (if any) is the responsibility of `jobQueue.pause()`.

## chrome.* API usage
- `chromeAlarms.clear('keepalive')` (line 19) — invoked via the injected dependency, not `chrome.alarms` directly. The factory is therefore Chrome-API-free at module level, which is what makes it test-portable.

## Recent fixes referenced
None — the file has no fix annotations or block-tag references. It is a clean extraction with no in-place fix history.

## Flags (unused/dead-code)
- **No production consumer.** `createEmailScrapingController` is only invoked from `tests/email-scraper.test.js`. The same pause-sequence is inlined in `background/index.js`. If the inlined version drifts, the test seam will give false confidence (tests pass against a stale shape). Either route `background/index.js` through this controller, delete the seam, or add a sync-check test that diffs the two.
- No unused imports (`logger` is used at lines 20 and 26).
- No TODO/FIXME comments.

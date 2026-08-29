# background/website-extractor.js (698 LOC)

> **Role:** Backfills missing `website` values on businesses (typically hotels — they expose website only in the Google Maps **detail panel**, not in the list view). Opens each business's `googleMapsUrl` in a small popup window, checks the final tab URL for Google interstitials, injects a multi-strategy DOM extractor (`extractWebsiteFromPage`), and writes the result back to IndexedDB. Runs as a worker-pool batch with pause/resume/stop and a per-worker circuit breaker. State is persisted via `chrome.storage.session` (B5-1) so a SW eviction mid-batch is survivable.
> **Loaded by:** `background/index.js` lines 60–66 (imports `extractMissingWebsites`, `pauseWebsiteExtraction`, `resumeWebsiteExtraction`, `stopWebsiteExtraction`, `getWebsiteExtractionStatus`).
> **Singleton/stateful?** yes — single module-scope state handle (`websiteExtractionStateAPI`) backed by `chrome.storage.session`, plus an in-memory mirror (`_stateCache`) and a `_runLoopActive` single-flight guard owned by `extractMissingWebsites` itself (IDX-01) — it protects both direct user-message starts and the eviction-recovery respawn.

## Module-level
### Imports
- `logger` from `../lib/utils.js` (line 12).
- `classifyExtractionOutcome`, `GOOGLE_BLOCKED_ERROR_CODE` from `./websiteExtractionDecision.js` (lines 13–16). The pure classifier recognizes Google `/sorry` and `/recaptcha` final URLs without depending on page language.
- `updateBusinessMerge`, `getBusinessesWithoutWebsite` from `../lib/db.js` (line 20). **BUG-4 (2026-07-07):** writes only the discovered `website` onto the current record atomically.
- `createSessionState` from `../lib/swState.js` (line 21) — thin handle around `chrome.storage.session` for SW-eviction-safe state.

### Constants
- `WEBSITE_EXTRACTION_CONFIG` (lines 28–34): `pageLoadWait: 3000`, `extractionTimeout: 8000`, declared `batchSize: 5`, `delayBetween: 1000`, and `concurrency: 3`.
- `STATE_DEFAULTS = Object.freeze({isRunning:false, isPaused:false, shouldStop:false})` (lines 54–58) — canonical reset value.
- `MAX_CONSECUTIVE_FAILURES = 5` (line 257) — per-worker streak threshold for the circuit breaker.

### Module-level state
- `websiteExtractionStateAPI` (lines 61–64) — `createSessionState('website_extraction.state', {...STATE_DEFAULTS})`. **Truth.** Eviction-safe via `chrome.storage.session`.
- `let _stateCache = { ...STATE_DEFAULTS }` (line 74) — sync mirror of the session-storage truth, refreshed by `_installStateMirror`.
- `let _runLoopActive = false` (line 161) — single-flight guard. It is checked and set synchronously before the first await and released in `finally`.

### Side effects at load time
1. `_installStateMirror()` is invoked at line 93 and mirrors writes to the session key into `_stateCache`.
2. `_restoreAndMaybeRespawn()` is called fire-and-forget at lines 429–430. If a run was active at eviction and was not stopped, it queues `extractMissingWebsites()` on a microtask; top-level await is deliberately not used for MV3 compatibility.

## Public API

### `pauseWebsiteExtraction()` — line 98
- Exported async function with no required params. Returns `{status:'paused'}` when running, `{status:'not_running'}` otherwise.
- Writes `isPaused` to session storage, mirrors it, and broadcasts `website_extraction_paused`.

### `resumeWebsiteExtraction()` — line 115
- Exported async function with no required params. Returns `{status:'resumed'}` when paused, `{status:'not_paused'}` otherwise.
- Clears `isPaused`, mirrors it, and broadcasts `website_extraction_resumed`.

### `stopWebsiteExtraction()` — line 132
- Exported async function. Writes `{shouldStop:true, isPaused:false}` to session storage and `_stateCache`; workers drain on their next poll.

### `getWebsiteExtractionStatus()` — line 143
- Exported async function. Returns `{isRunning, isPaused}` from session storage.

### `extractMissingWebsites(dependencies = {})` — line 171
- Exported async orchestrator. Returns `Promise<{processed, found, errors, blocked}>`; a duplicate start returns `{status:'already_running', processed:0, found:0, errors:0, blocked:0}`.
- `dependencies` is optional and only supplies test overrides for `getBusinessesWithoutWebsite`, `updateBusinessMerge`, and `extractWebsiteFromGMB` (lines 184–196). Normal callers use the imported production functions.
- Steps: synchronously enforce the single-flight guard; reset session state; query businesses without a website; start three workers; broadcast progress and completion; release the guard first in `finally`, then reset session state.
- Each worker calls `extractWebsite`, atomically merges a found website, increments `stats.found` and `stats.processed` for successful or genuine no-website outcomes, and resets only that worker's streak.
- A `GOOGLE_BLOCKED` error increments `stats.blocked` (line 315), logs a distinct warning, and goes through the same per-worker failure counter as other errors. It never enters the no-website branch or resets the streak. Generic errors increment `stats.errors` (line 319). Five failures on one worker persist `shouldStop` and emit an abort progress message (lines 322–342).
- Completion sends `website_extraction_finished` with all four counters and logs `Processed`, `Found`, `Blocked`, and `Errors` (lines 359–365).
- Called by `background/index.js` for the UI extraction action and by `_restoreAndMaybeRespawn` after an eviction.

### `extractWebsiteFromGMB(googleMapsUrl)` — line 450 (re-exported at line 690)
- Private implementation re-exported for the focused Node seam. Returns `Promise<string|null>` for a discovered website or `null`.
- Opens a 200×200 unfocused popup via `chrome.windows.create` (lines 472–480), waits for load (line 489), then reads the final tab with `chrome.tabs.get(tabId)` (line 490).
- Passes the final URL to `classifyExtractionOutcome` (line 492). A `blocked` result creates an error with `GOOGLE_BLOCKED_ERROR_CODE` (lines 493–496), so the worker catch path counts the event rather than treating it as no website. Script injection is skipped on a block.
- Otherwise, `chrome.scripting.executeScript` runs in the timeout race at source lines 519–525, only after final-URL classification permits extraction; `chrome.windows.remove` closes the popup on success at source line 531, and the injected result is returned.
- The catch path removes any still-open popup and rethrows (lines 540–546), including the dedicated Google-block error.

## Internal helpers

### `_installStateMirror()` — line 76
- Registers a `chrome.storage.onChanged` listener for `website_extraction.state` and updates `_stateCache`; safely no-ops when the API is unavailable in Node.

### `_restoreAndMaybeRespawn()` — line 394
- Reads persisted state, hydrates `_stateCache`, clears a pre-eviction stop request, or queues a fresh `extractMissingWebsites()` call for an interrupted active run.

### `worker(workerId)` — line 260
- Closure inside `extractMissingWebsites`. Polls stop/pause state, shifts one business, performs extraction, and tracks `workerFailures` (`Map<workerId, count>`, line 258). Success resets only the current worker; block and generic errors increment that worker's streak.

### `extractWebsiteFromPage()` — line 553
- Page-context function injected through `chrome.scripting.executeScript`; it cannot import modules. It checks Maps authority links, aria labels/data attributes, main-area links, body text, and info rows, while filtering known social/travel domains.

### `waitForTabLoad(tabId, timeout)` — line 660
- Polls `chrome.tabs.get(tabId)` until `status === 'complete'`, waits one extra second for dynamic content, and uses a best-effort timeout path.

### `sleep(ms)` — line 682
- Local `setTimeout` promise used by the worker and load wait.

## Persistence touch points
- `chrome.storage.session['website_extraction.state']` via `createSessionState` — `{isRunning, isPaused, shouldStop}`.
- IndexedDB via `getBusinessesWithoutWebsite()` and `updateBusinessMerge()`; no website field is written for blocked or generic failures.

## chrome.* API usage
- `chrome.storage.onChanged` — line 76.
- `chrome.runtime.sendMessage` — lines 104, 121, 222, 283, 334, 360 (pause/resume/progress/finish broadcasts).
- `chrome.windows.create` — line 472; `chrome.windows.remove` — lines 531 and 543.
- `chrome.tabs.get` — line 490 for the post-load final URL and line 665 for load polling.
- `chrome.scripting.executeScript` — line 520, only after final-URL classification permits extraction.

## Recent fixes referenced
- **B5-1** — eviction-safe state via `chrome.storage.session` (lines 54–93).
- **B5-2** — `chrome.scripting.executeScript` timeout via `Promise.race` (lines 499–528).
- **B5-3** — popup window instead of a tab in the user's main window (lines 439–480).
- **B5-5 + BG-11** — per-worker circuit breaker and shared stop signal (lines 236–258, 322–342).
- **BUG-5 (2026-08-28)** — final-tab URL classification catches Google `/sorry` and `/recaptcha` interstitials before DOM extraction; dedicated `GOOGLE_BLOCKED` errors increment `stats.blocked`, feed the worker streak, and appear in the completion log (lines 490–496, 314–365). The optional dependency boundary at lines 184–196 lets Node tests exercise the production worker without IndexedDB.
- **IDX-01** — synchronous single-flight guard (lines 161, 176–180); duplicate starts return a zeroed additive stats shape.

## Tests
- `tests/run-website-extractor-sorry-node.mjs` — pure URL property matrix, Italian hook markers, production final-URL/cleanup path, and production worker blocked accounting.
- `tests/run-website-extractor-circuit-breaker-node.mjs` — per-worker streak reset, distinct blocked/error counters, abort threshold, persistence, and worker draining.
- `tests/run-website-extractor-timeout-node.mjs` — extraction timeout and cleanup behavior.

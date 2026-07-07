# background/website-extractor.js (661 LOC)

> **Role:** Backfills missing `website` values on businesses (typically hotels — they expose website only in the Google Maps **detail panel**, not in the list view). Opens each business's `googleMapsUrl` in a minimized popup window, injects a multi-strategy DOM extractor (`extractWebsiteFromPage`), writes the result back to IndexedDB. Runs as a worker-pool batch with pause/resume/stop and a per-worker circuit breaker. State is persisted via `chrome.storage.session` (B5-1) so a SW eviction mid-batch is survivable.
> **Loaded by:** `background/index.js` lines 60–66 (imports `extractMissingWebsites`, `pauseWebsiteExtraction`, `resumeWebsiteExtraction`, `stopWebsiteExtraction`, `getWebsiteExtractionStatus`).
> **Singleton/stateful?** yes — single module-scope state handle (`websiteExtractionStateAPI`) backed by `chrome.storage.session`, plus an in-memory mirror (`_stateCache`) and a `_runLoopActive` single-flight guard owned by `extractMissingWebsites` itself (IDX-01) — it protects both direct user-message starts and the eviction-recovery respawn.

## Module-level
### Imports
- `logger` from `../lib/utils.js` (line 12). **Note:** `sleep` is NOT imported from `../lib/utils.js` here — instead a local copy is defined at line 645 (see "Flags").
- `updateBusinessMerge`, `getBusinessesWithoutWebsite` from `../lib/db.js` (line 13). **BUG-4 (2026-07-07):** was `updateBusiness` (stale-snapshot full put); the worker read `business` before the extraction, so a full put of `{...business, website}` regressed any field enriched meanwhile. Now writes only the discovered `website` onto the current record atomically.
- `createSessionState` from `../lib/swState.js` (line 14) — thin handle around `chrome.storage.session` for SW-eviction-safe state.

### Constants
- `WEBSITE_EXTRACTION_CONFIG` (lines 21–27, frozen-literal-style `const`, also re-exported at line 653):
  - `pageLoadWait: 3000` — ms to allow GMB page to load before extraction.
  - `extractionTimeout: 8000` — ms cap on `chrome.scripting.executeScript` (enforced in B5-2 fix).
  - `batchSize: 5` — declared but **unused in current code** (see Flags).
  - `delayBetween: 1000` — ms each worker sleeps between businesses.
  - `concurrency: 3` — number of parallel workers (FLAW-008).
- `STATE_DEFAULTS = Object.freeze({isRunning:false, isPaused:false, shouldStop:false})` (lines 47–51) — canonical reset value, re-used in restore and finally blocks.
- `MAX_CONSECUTIVE_FAILURES = 5` (line 234) — per-worker streak threshold for the circuit breaker.

### Module-level state
- `websiteExtractionStateAPI` (lines 54–57) — `createSessionState('website_extraction.state', {...STATE_DEFAULTS})`. **Truth.** Eviction-safe via `chrome.storage.session`. Holds `{isRunning, isPaused, shouldStop}`.
- `let _stateCache = { ...STATE_DEFAULTS }` (line 67) — **sync mirror** of the session-storage truth. Used by the hot worker loop (line 241, 244, 248) so each iteration avoids an `await api.get()` round-trip (would be ~10 ms over a 100-business batch). Kept consistent via `chrome.storage.onChanged` listener installed by `_installStateMirror`.
- `let _runLoopActive = false` (line 154, declared just above `extractMissingWebsites`) — **single-flight guard owned by the function itself** (IDX-01, 2026-06-10; previously lived in the eviction-respawn block — two owners of one lock is zero owners). Set via SYNCHRONOUS check-and-set on entry before any await; released FIRST in the `finally` (line 345) so a failure in the storage reset can never wedge the lock. Protects BOTH direct user-message starts and the eviction-recovery respawn. Resets to `false` on every SW lifetime (no carry-over by design) — across eviction the fresh-false value lets the recovery respawn re-enter cleanly.

### Side effects at load time
1. `_installStateMirror()` is invoked at line 86 — registers a `chrome.storage.onChanged` listener that mirrors session-storage writes into `_stateCache` (lines 69–85).
2. `_restoreAndMaybeRespawn()` is called fire-and-forget at line 400 (with `.catch` for logging). If `isRunning` was true at eviction time and `shouldStop` was not set, it queues `extractMissingWebsites()` on a microtask to resume. **Explicit non-use of top-level await** (line 395–399 comment): MV3 stable rejects SW modules with `await` at top level (`"Top-level await is disallowed in service workers"` — status code 3), so the restore is dispatched asynchronously instead.

## Public API

### `pauseWebsiteExtraction()` — line 91
- exported async; no params. Returns `{status:'paused'}` if currently running, `{status:'not_running'}` otherwise.
- Side effects: writes `{isPaused:true}` to session storage (line 94), updates `_stateCache.isPaused`, broadcasts `chrome.runtime.sendMessage({action:'website_extraction_paused'})` (line 97).
- Called by: message handler in `background/index.js` for the UI pause button.

### `resumeWebsiteExtraction()` — line 108
- exported async; no params. Returns `{status:'resumed'}` if currently paused, `{status:'not_paused'}` otherwise.
- Mirrors `pauseWebsiteExtraction`: clears `isPaused`, broadcasts `website_extraction_resumed` (line 114).

### `stopWebsiteExtraction()` — line 125
- exported async; no params. Returns `{status:'stopped'}`.
- Writes `{shouldStop:true, isPaused:false}` to session storage (line 126) and `_stateCache`. Worker loop polls `_stateCache.shouldStop` (lines 223, 230) and breaks out.

### `getWebsiteExtractionStatus()` — line 136
- exported async; no params. Returns `{isRunning, isPaused}` read from session storage (the truth, not the mirror).

### `extractMissingWebsites()` — line 160
- exported async; no params. Returns `Promise<{processed, found, errors}>`; on a duplicate start returns `{status:'already_running', processed:0, found:0, errors:0}` instead (IDX-01). **The orchestrator. Single-flight.**
- Steps:
  1. **IDX-01 single-flight guard** (lines 161–169): SYNCHRONOUS check-and-set of `_runLoopActive` BEFORE any await — an async state read here would be theater, because the UI retry after the 25s channel timeout lands in the same tick. If already active: warn + return `{status:'already_running', …}`.
  2. Reset state to running (lines 178–183).
  3. `getBusinessesWithoutWebsite()` — DB IS the queue, idempotent across eviction-respawn (line 187).
  4. Build local `queue = [...businesses]` (line 209).
  5. Spawn `WEBSITE_EXTRACTION_CONFIG.concurrency` workers (default 3, lines 324–326); each worker runs the inner `worker(workerId)` closure (line 237).
  6. `await Promise.all(workers)` (line 328); broadcast `website_extraction_finished`; finally block releases `_runLoopActive` FIRST (synchronous, line 345 — so a failure in the storage reset can never wedge the lock), then resets state (lines 342–349).
- Inner worker loop: poll `_stateCache.shouldStop` / `_stateCache.isPaused`, shift one business, call `extractWebsiteFromGMB`, `updateBusinessMerge(business.googleMapsUrl, { website }, business)` on hit, sleep `delayBetween`, update per-worker failure counter on error.
- Broadcasts: `website_extraction_progress` (lines 199, 260, 305), `website_extraction_finished` (line 331).
- Calls: `getBusinessesWithoutWebsite`, `extractWebsiteFromGMB`, `updateBusinessMerge`, `sleep`, `websiteExtractionStateAPI.set/patch/get`, `chrome.runtime.sendMessage`.
- Called by: `background/index.js` message handler for the UI "Extract Missing Websites" button; also self-called via `_restoreAndMaybeRespawn` (line 386) on eviction wake — the respawn does NO caller-managed locking, it just calls the function.
- Throws: re-throws fatal errors from the orchestrator path (line 341) after logging; per-business errors are swallowed and tallied in `stats.errors`.
- **IDX-01 side benefit:** pre-fix, a second start ALSO reset `shouldStop=false` on the live run (the state reset ran unconditionally), cancelling an in-flight user Stop; the guard closes that too.
- **B5-1 eviction-safe state** — the entire `{isRunning, isPaused, shouldStop}` triple lives in `chrome.storage.session`, NOT in a top-level `let websiteExtractionState`. Before the fix (HANDOFF_ULTRAREVIEW_BLOCKS.md B5-1 P0), eviction at ~30 s idle silently killed a long-running batch while the UI still showed "Running 30/100" (last broadcast was pre-eviction).
- **B5-5 + BG-11 per-worker circuit breaker** (lines 234–235, 279–314). Pre-BG-11 it was a single shared `let consecutiveFailures = 0` that a success in worker A could reset, erasing the alarm signal from N simultaneous failures in workers B…N — Maps rate-limits affected all workers at once so the breaker rarely tripped. Now `workerFailures = new Map<workerId, count>`: each worker has its own streak; abort fires when ANY worker hits `MAX_CONSECUTIVE_FAILURES = 5` consecutive errors. On trip: `shouldStop=true` written to storage + mirror, abort progress broadcast emitted, all workers drain via the `break`.

### `extractWebsiteFromGMB(googleMapsUrl)` — line 421 (also re-exported at line 653)
- exported async; param `googleMapsUrl: string`. Returns `Promise<string|null>` — the discovered website URL or `null`.
- Steps:
  1. Open a tiny popup window via `chrome.windows.create({type:'popup', focused:false, left:0, top:0, width:200, height:200})` (lines 443–451).
  2. `waitForTabLoad(tabId, pageLoadWait)` (line 460).
  3. Race `chrome.scripting.executeScript({target:{tabId}, func: extractWebsiteFromPage})` against an `extractionTimeout`-bounded promise (lines 474–491, B5-2 fix).
  4. `chrome.windows.remove(windowId)` (lines 494, 506).
- Throws: `Error('Popup window created but no tab id returned')` (line 456); `Error('EXTRACTION_TIMEOUT')` (line 476); any propagated `chrome.scripting` failure.
- **B5-3 popup window instead of tab.** Pre-fix, 100 businesses = 100 tabs opened/closed in the user's main window → visible flicker, tab-strip overflow. Now each visit is a separate minimized popup window. Pattern shared with `area-search.js` multi-window scroll.
- **2026-05-15 FIX #3 placement.** A prior iteration tried to hide the popup off-screen at `(-10000, -10000)` — Chrome 116+ rejects bounds outside ≥50% of any visible display. `state:'minimized'` was also tried but Chrome throttles JS so heavily that `executeScript` never resolved. Final compromise: 200×200 visible popup at `(0,0)`, `focused:false` (no input theft), normal state (JS at full throttle).
- **B5-2 executeScript timeout.** Pre-fix, `extractionTimeout` was declared in config but never enforced; `chrome.scripting.executeScript` has no built-in timeout/AbortSignal in MV3. Now wrapped in `Promise.race` with a `setTimeout` that throws `EXTRACTION_TIMEOUT` (lines 474–491). `clearTimeout` in `finally` (line 490) so the success path doesn't keep the SW alive unnecessarily.

## Internal helpers

### `_installStateMirror()` — line 69 (private)
- module-private, sync. No params. Returns `undefined`.
- Subscribes to `chrome.storage.onChanged`; whenever the `'session'` area's `'website_extraction.state'` key changes, mirrors the new value into `_stateCache`. Tolerates a missing `chrome.storage.onChanged` (typeof guard, line 70) so the module can also be `import`-ed in pure-Node tests.

### `_restoreAndMaybeRespawn()` — line 365 (private)
- module-private, async. No params. Returns `Promise<void>`.
- Reads stored state, hydrates `_stateCache`, and if `isRunning && !shouldStop` re-spawns `extractMissingWebsites` on a `queueMicrotask` (line 385). **No flag management here** (IDX-01: caller-managed locking was the bug) — it just calls the function; the single-flight guard inside `extractMissingWebsites` rejects a duplicate in the same wake cycle. On `shouldStop===true` at restore, simply clears state (user pressed Stop before eviction — honor it).

### `worker(workerId)` — line 237 (private closure inside `extractMissingWebsites`)
- async closure. Loops while `queue.length > 0`. Implements the per-worker circuit breaker via `workerFailures.get/set(workerId, …)`.

### `extractWebsiteFromPage()` — line 516 (private, **page-context** function injected via `chrome.scripting.executeScript`)
- Runs inside the Google Maps page, **NOT** in the SW. Cannot use ES6 imports — domain blacklist is inlined here, per the BLOCK-M3 warning at lines 518–523 ("keep in sync with `CONFIG.extraction.email.blacklist`").
- Five strategies in order:
  1. `a[data-item-id="authority"]` (line 547) — canonical Maps website button.
  2. Aria-labeled `[aria-label*="sito" i]` / `[aria-label*="website" i]` buttons & links (line 553), then `data-value`/`data-url` attributes (line 559).
  3. Any `a[href^="http"]` in `[role="main"]` not in the exclusion list (line 566).
  4. Regex match `.it/.com/.eu/.net/.org` domains in `document.body.innerText` (line 577–584) — captures the "galzignano.it"-style plain-text hint hotels sometimes show.
  5. Same regex over `[data-item-id]` info rows individually (line 598).
- Returns `null` if all five strategies fail.
- `isExcluded` (line 524) — blocks `google.`, `goo.gl`, `maps.`, `facebook.`, `instagram.`, `twitter.`, `youtube.`, `booking.com`, `tripadvisor.`, `expedia.`, `airbnb.`, `yelp.`, `paginegialle.`.
- `looksLikeDomain` (line 537) — TLD upper bound 24 chars (B5-6 fix raised from 6 to cover `.museum`, `.versicherung`, `.construction`, etc.).

### `waitForTabLoad(tabId, timeout)` — line 623 (private)
- async. Polls `chrome.tabs.get(tabId).status === 'complete'` every 200 ms up to `timeout`. On `complete`, sleeps an extra 1000 ms for dynamic content. On `chrome.tabs.get` throw (tab closed): throws `Error('Tab closed during load')`. On timeout: simply sleeps 500 ms more and returns (best-effort).

### `sleep(ms)` — line 645 (private)
- `return new Promise(resolve => setTimeout(resolve, ms))`. **Local duplicate** of `lib/utils.js`'s `sleep` (see Flags).

## GMB hotel pathway — when does it activate?
This file IS the GMB-detail backfill pathway. It is invoked **only** when the user explicitly triggers "Extract Missing Websites" from the UI (or when the SW wakes mid-batch via `_restoreAndMaybeRespawn`). It is NOT part of the normal area-search pipeline. The "regular extractor" the spec mentions is `email-scraper-v2.js`, which assumes a business already has a `website` field — businesses whose Maps card omits the website (hotels especially) reach `email-scraper-v2` with nothing to scrape, and this module is the dedicated remediation step. The pathway activates per-business via `extractWebsiteFromGMB(googleMapsUrl)` for every row returned by `getBusinessesWithoutWebsite()`.

## Persistence touch points
- `chrome.storage.session` key `'website_extraction.state'` (via `createSessionState`) — stores `{isRunning, isPaused, shouldStop}` triple. Owned exclusively by this module. Listened to via `chrome.storage.onChanged` to keep `_stateCache` fresh.
- IndexedDB (via `lib/db.js`): reads through `getBusinessesWithoutWebsite()`, writes through `updateBusinessMerge(business.googleMapsUrl, { website }, business)` (BUG-4 — atomic merge, was `updateBusiness({...business, website})` full put). No new fields added — fills existing `website` column, preserving any concurrent enrichment.

## chrome.* API usage
- `chrome.storage.onChanged.addListener` — line 71.
- `chrome.runtime.sendMessage` — lines 97, 114, 199, 260, 305, 331 (UI progress/pause/resume/finish broadcasts; each `.catch(()=>{})` to suppress "no listener" rejections).
- `chrome.windows.create({type:'popup', …})` — line 443.
- `chrome.windows.remove(windowId)` — lines 494, 506 (cleanup on both success and error paths).
- `chrome.scripting.executeScript({target:{tabId}, func: extractWebsiteFromPage})` — line 483.
- `chrome.tabs.get(tabId)` — line 628 (inside `waitForTabLoad`).

## Recent fixes referenced
- **B5-1** — eviction-safe state via `chrome.storage.session` (lines 30–86).
- **B5-2** — `chrome.scripting.executeScript` timeout via `Promise.race` (lines 461–491).
- **B5-3** — popup window instead of tab in user's main window (lines 409–416, 443–451).
- **B5-5** — circuit-breaker counter on consecutive failures (lines 218–235).
- **B5-6** — TLD upper bound raised 6 → 24 (lines 534–544).
- **BG-11** (2026-05-10) — per-worker failure counters replacing a shared scalar (lines 220–235, 279–314).
- **FLAW-008** — worker-pool concurrency (line 26, lines 320–328).
- **BLOCK-M3** — inline blacklist warning for the injected page function (lines 518–523).
- **2026-05-15 FIX #3** — popup placement compromise (lines 433–442).
- **2026-05-15 top-level-await revert** — `_restoreAndMaybeRespawn` is fire-and-forget instead of `await`-ed at top level (lines 395–401).
- **IDX-01** (2026-06-10) — `extractMissingWebsites` made single-flight: `_runLoopActive` moved from the eviction-respawn block to just above the function (line 154); SYNCHRONOUS check-and-set before any await (lines 161–169) returns `{status:'already_running', processed:0, found:0, errors:0}` on duplicate start (the UI retry after the 25s channel timeout lands in the same tick); flag released FIRST in the existing `finally` (line 345). Side benefit: a second start no longer resets `shouldStop=false` on the live run (which used to cancel an in-flight user Stop). The eviction respawn now just calls the function — no caller-managed locking (lines 381–388).

## Flags (unused/duplicated/dead-code)
- `WEBSITE_EXTRACTION_CONFIG.batchSize: 5` (line 25) — declared but **not referenced anywhere** in the file. The actual parallelism is governed by `.concurrency` (line 26). Candidate for removal or wiring.
- **Duplicate `sleep`.** The module imports only `logger` from `lib/utils.js` (line 12) and defines its own `sleep` at line 645. `lib/utils.js` exports a `sleep` already (proven by `offscreen-manager.js` line 16 importing it). Replacing the local with a named import would remove 3 LOC and one source-of-truth divergence risk.
- No TODO/FIXME comments found in this file.

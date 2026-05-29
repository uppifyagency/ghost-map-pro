# background/area-search.js (3,287 LOC)

> **Role:** Implements "Turbo Area Search v3" — a parallel, humanized grid-based Google Maps scraping engine. Generates a hexagonal coordinate grid around a city, builds a Cartesian product of (gridPoint × keyword) search URLs, batches them into N parallel popup windows, drives a human-like scroll engine inside each tab, extracts businesses from DOM, drains an in-page detail-fetcher (v9.11 mirror of manual-mode enrichment), saves via injected handler or message passing, then closes windows. Persists run state to `chrome.storage.session` to survive MV3 SW eviction. Reconciles final stats against DB-truth before broadcasting completion.
> **Hotspot:** 18 commits / 3,287 LOC. Largest file in repo.

---

## Module-level

### Imports (lines 28–47)
- `CONFIG` from `../lib/config.js` — read-once for `CONFIG.areaSearch.useDetailFetch` / `drainTimeoutMs`.
- `getSessionPool` from `../lib/SessionPool.js` — fingerprint-rotating session pool.
- `getStatistics` from `../lib/Statistics.js` — periodic stat logger/persister (instantiated but only assigned; no direct call sites in this file).
- `getTimerRegistry` from `../lib/TimerRegistry.js` — used inside `stopTurbo` to clear all `area-search`-owned timers.
- `Mutex` from `../lib/mutex.js` — `tabCleanupMutex` serializes cleanup paths.
- `dbInstance` from `../lib/db.js` — used inside `finishTurbo` for DB-truth stats reconciliation (OBS-4) and the dead-letter drain re-save.
- `drainDeadLetter, getDeadLetterCount` from `../lib/saveDeadLetter.js` (SAVE-DLQ 2026-05-28) — finalize-time recovery + queue-depth read.
- `CircuitBreaker` named imports (`isCircuitOpen`, `recordSuccess`, `recordFailure`, `getRemainingCooldown`, `getStats`) from `../lib/CircuitBreaker.js` (C8 unification).

### Constants & configuration

| Symbol | Line | Purpose |
|---|---|---|
| `CAPTCHA_DOMAIN = '_global_captcha_'` | 116 | Pseudo-domain key for global CAPTCHA circuit-breaker. |
| `SECURITY_LIMITS` | 211–223 | Hard caps: `MAX_PARALLEL_TABS=12`, `MAX_RADIUS_KM=200`, `MIN_SPACING_KM=5`, `MAX_KEYWORDS=20`, `MAX_GRID_POINTS=1000`, `MAX_TOTAL_SEARCHES=5000`, `TAB_CREATION_TIMEOUT_MS=5000`, `BATCH_CLEANUP_TIMEOUT_MS=10000`, `MAX_CITY_NAME_LENGTH=100`, `MAX_KEYWORD_LENGTH=100`, `MAX_CONSECUTIVE_BATCH_ERRORS=3`. |
| `GRID_OPTIMIZER` | 230–239 | Hex-packing constants: `GOOGLE_EFFECTIVE_RADIUS_KM=4`, `HEX_PACKING_FACTOR=√3`, `MIN_OPTIMAL_SPACING=6.9` km. Early-termination thresholds: `MAX_CONSECUTIVE_LOW_YIELD=3`, `LOW_YIELD_THRESHOLD=2`, `HIGH_DUPLICATE_THRESHOLD=0.8`. |
| `MESSAGE_LIMITS` | 248–254 | Chrome message-queue safety: `MAX_MESSAGE_SIZE_BYTES=64KB`, `MAX_BATCH_SIZE=10`, `MESSAGE_THROTTLE_MS=50`, `MAX_PENDING_MESSAGES=3`, `SIZE_ESTIMATE_OVERHEAD=1.2`. |
| `TURBO_CONFIG` | 260–266 | Defaults: `parallelTabs=6`, `pageLoadWait=3000`, `scrollDuration=45000`, `extractionWait=2000`, `batchDelay=300`. |
| `_TURBO_DEFAULTS` | 293–305 | Frozen reference object used by `_isValidRestoreValue` for type-validated restore. |
| `_TURBO_STORAGE_KEY = 'area_search.turbo_state'` | 325 | chrome.storage.session key for run state. |
| `_TURBO_SCHEMA_VERSION = 1` | 326 | Schema version guard; mismatched state is discarded. |
| `_SESSION_MARKER_KEY = 'area_search.session_marker'` | 524 | Per-browser-session opaque ID for B3-3 window-marker ledger. |
| `_TRACKED_WINDOWS_KEY = 'area_search.tracked_windows'` | 525 | Dict `windowId → marker` of windows owned by us. |
| `CITIES` | 703–717 | Hardcoded Italian city coordinates lookup (modena, bologna, milano, …). **Read-only allow-list** (2026-05-28, fix-area-search-wrong-center): `getCoords` no longer writes back; runtime geocodes go to `GEOCODE_CACHE` instead (Fix A-CF3, stops cache-poisoning the curated table). |
| `GEOCODE_CACHE` | ~726 | `Map<string,{lat,lon}>` — ephemeral runtime geocode cache, distinct from curated `CITIES`. Checked after the `CITIES` fast-path; written on a successful Nominatim resolve. |
| `SETTLEMENT_TYPES` | ~739 | `Set` of populated-place addresstypes (`city,town,village,municipality,hamlet,borough,suburb`) accepted unconditionally as search centers regardless of bbox span. |
| `MAX_AREA_SPAN_DEG = 1.2` | ~743 | Province/region/state-scale bbox cutoff (deg). Applied ONLY to non-settlement candidates. |
| Gaussian humanization params | inline in `HumanBehavior.humanDelay` | Mean = `(min+max)/2`, stdDev = `(max-min)/4`. |

### Module-level state

| Symbol | Line | Type | Purpose |
|---|---|---|---|
| `sessionPool` | 53 | SessionPool singleton | `maxPoolSize:20, maxUsageCount:30, maxErrorScore:3, maxAgeSecs:1800`. |
| `statistics` | 61 | Statistics singleton | `logIntervalSecs:120, persistIntervalMs:60000`. Initialized but not directly referenced after init in this file. |
| `_turboInMemory` | 310–323 | plain object | Backing store for `TURBO_STATE` Proxy. Holds `isRunning, isPaused, currentBatch, totalBatches, completedSearches, totalSearches, searches[], startTime, consecutiveLowYield, stats{}, config{}, openTabs:Set`. |
| `_persistDebounceTimer` | 328 | Timeout handle\|null | Trailing-edge debounce for persistence. |
| `_persistLeadingInFlight` | 329 | boolean | Leading-edge guard (BG-9). |
| `TURBO_STATE` | 469–475 | `Proxy<_turboInMemory>` | Set trap auto-calls `_schedulePersist()`. Nested mutations don't trigger — caller must use replacement pattern or call `_schedulePersist()` explicitly. |
| `tabCleanupMutex` | 505 | `Mutex` | Serializes cleanup between run-loop finally and `stopTurbo`. |
| `_sessionMarkerCache` | 536 | string\|null | Module-scope cache for session marker. |
| `_runLoopSentinel` | 646 | `{promise, signal()}` \| null | F-03 lifecycle sentinel — created in `runTurboV3`, awaited by `stopTurbo`. |
| `_runLoopActive` | 485 | boolean | Re-attach guard so eviction-recovery doesn't spawn a second run loop. |
| `saveHandler` | 1162 | Function\|null | DI handle injected by `setSaveHandler` (called from background script). |
| `HumanBehavior` (module-level) | 72–109 | object | Outer humanization module: `gaussianDelay, humanDelay, occasionalPause, shuffle, jitterCoordinate`. |
| `CaptchaDetector` | 118–202 | object | CAPTCHA detection + delegation to unified CircuitBreaker. |

### Singletons / classes instantiated at load time
- `sessionPool` (line 53), `statistics` (line 61).
- `tabCleanupMutex = new Mutex()` (line 505).
- Bottom of file: fire-and-forget call to `_restoreTurboState()` (line 486) to recover state across SW eviction; `.then()` re-attaches `runTurboV3()` if `_turboInMemory.isRunning && searches.length > 0`.

---

## Public surface

Named exports (line 3283):
- `startTurboV3` — entry point invoked by background-script dispatcher for `start_area_search`.
- `pauseTurbo` — `pause_area_search` handler.
- `resumeTurbo` — `resume_area_search` handler.
- `stopTurbo` — `stop_area_search` handler (async).
- `getTurboStatus` — `get_area_search_status` handler.
- `setSaveHandler` — DI hook called once by background to register direct-call save path.

Test-only named exports (line 3286): `_wakeObserversInTabs`, `_waitForDetailFetcherIdle`, `_collectDetailFetcherStats`.

Default export (line 3287): same surface as object with method aliases `{start, pause, resume, stop, status, setSaveHandler}`.

Dispatcher actions handled (per inline comment lines 3260–3277):
- `start_area_search` → `startTurboV3`
- `pause_area_search` → `pauseTurbo`
- `resume_area_search` → `resumeTurbo`
- `stop_area_search` → `stopTurbo`
- `get_area_search_status` → `getTurboStatus`

This file is **module-scoped, not class-based** — the docs below are organized by namespace object and standalone function.

---

## Namespace object: `HumanBehavior` (module-level, lines 72–109)

A second `HumanBehavior` exists scoped inside `injectHumanScroll`'s page-context script (line 2519); they are unrelated.

### `gaussianDelay(mean, stdDev)` — line 74
- **Async:** no. **Pure.**
- Box-Muller transform. Returns `max(0, mean + z·stdDev)`.

### `humanDelay(minMs=500, maxMs=2000)` — line 82
- **Async:** yes. Awaits `sleep(gaussianDelay)`.
- **Called by:** `createTabsWithRecovery` (line 987) between tab opens (`100, 800`).

### `occasionalPause(probability=0.15, pauseMs=3000)` — line 88
- **Async:** yes. With probability `p`, sleeps `pauseMs + random*2000`.
- **Called by:** `createTabsWithRecovery` (line 1047) after each tab open (`0.15, 2000`).

### `shuffle(array)` — line 96
- **Pure.** Fisher-Yates shuffle (immutable; returns new array).
- **Called by:** `createTabsWithRecovery` (line 944) for batch order; `generateGrid` (line 3151) for grid points.

### `jitterCoordinate(value, maxJitter=0.001)` — line 106
- **Pure.** Returns `value + (random - 0.5) * 2 * maxJitter`.
- **Called by:** `createTabsWithRecovery` (lines 999–1000) with `0.0003` jitter (~33 m) to perturb lat/lon in the URL — comment notes it was reduced from `0.0008` to prevent city drift.

---

## Namespace object: `CaptchaDetector` (lines 118–202)

### Properties
- `consecutiveFailures: number` — local counter (also synced with unified breaker).
- `isCircuitOpen` (getter, line 195) → `isCircuitOpenForDomain(CAPTCHA_DOMAIN)`.
- `cooldownMs` (getter, line 199) → `getRemainingCooldown(CAPTCHA_DOMAIN)`.

### `checkForCaptcha(tabId)` — line 121
- **Async:** yes. Runs `chrome.scripting.executeScript` in page context.
- Detects 7 signals (HTML markers, `iframe[src*=recaptcha]`, `#captcha`, title). Returns boolean.
- **Note:** Defined but not called anywhere in this file. Available for future use.

### `reportFailure()` — line 146
- Increments `consecutiveFailures`. On `>=3`, calls `recordCircuitFailure(CAPTCHA_DOMAIN, 'CAPTCHA')` and broadcasts `area_search_captcha_detected` (action) with `{cooldownMs, resumeAt}`.
- **Broadcasts:** `chrome.runtime.sendMessage({action: 'area_search_captcha_detected', payload})` (B12-2 UI integration).
- **Called by:** `createTabsWithRecovery` (line 1055) on tab-creation error.

### `reportSuccess()` — line 173
- Resets counter, calls `recordCircuitSuccess(CAPTCHA_DOMAIN)`.
- **Called by:** `createTabsWithRecovery` (line 1085) when `successCount > 0` after batch creation.

### `canProceed()` — line 179
- Reads `isCircuitOpenForDomain`. Reconciles local counter if circuit recovered. Returns `!isOpen`.
- **Called by:** `createTabsWithRecovery` (line 954) inside the per-search loop — controls retry-wait behavior.

### `getRemainingCooldown()` — line 190
- Delegates to unified breaker.
- **Called by:** `createTabsWithRecovery` (line 955) to decide sleep duration.

---

## Turbo state persistence (B3-1 + BG-9)

### `_doPersist()` — line 331
- **Async:** yes. **Side effects:** `chrome.storage.session.set` with `{version, ..._turboInMemory, openTabs: Array.from(...)}`.
- Catches and warns on failure (non-throwing).

### `_schedulePersist()` — line 360 — **BG-9 LEADING + TRAILING EDGE**
- **Side effects:** may fire `_doPersist()` immediately (leading edge) and schedules another at +100 ms (trailing edge).
- **Leading-edge guard:** writes only if neither `_persistDebounceTimer` nor `_persistLeadingInFlight` is active.
- **Called by:** Proxy set trap (line 472), `resetTurboState`, manual call sites that mutate `Set`/nested fields (lines 1041, 3208).

### `_isValidRestoreValue(defaultValue, restoredValue)` — line 394
- **Pure.** Type-validation guard. Rejects undefined; checks boolean/finite-number/array/plain-object/null-or-number-or-string by default value's shape.

### `_restoreTurboState()` — line 413
- **Async:** yes. Reads `_TURBO_STORAGE_KEY`. Schema-version-checks; if mismatch, removes key and returns false.
- Iterates `_TURBO_DEFAULTS` keys, copies type-valid fields into `_turboInMemory`. Reconstructs `openTabs` Set from Array.
- Logs restored field count.
- **Called by:** module bootstrap (line 486) — fire-and-forget; on success and `isRunning && searches.length > 0`, schedules `queueMicrotask(() => runTurboV3())` guarded by `_runLoopActive`.

### `resetTurboState()` — line 661
- Resets all `_turboInMemory` fields to defaults. Calls `_schedulePersist()` once. Replaces `openTabs` with fresh `Set`.
- **Called by:** `startTurboV3` (line 853), `runTurboV3` on abort (line 1782), `finishTurbo` (line 3037), `stopTurbo` (line 3251).

---

## B3-3 window-marker ledger

Defends `stopTurbo` emergency fallback from closing user-owned Maps tabs.

### `_getSessionMarker()` — line 537
- **Async, cached.** Returns `_sessionMarkerCache` if set. Otherwise reads `_SESSION_MARKER_KEY` from storage; if missing, generates `'gmp-' + base36rand + '-' + base36ts` and persists. On storage failure, returns in-memory `'gmp-mem-...'` fallback.

### `_trackWindow(windowId)` — line 571
- **Async.** Adds `{[windowId]: marker}` to `_TRACKED_WINDOWS_KEY`. Best-effort.
- **Called by:** `createTabsWithRecovery` (line 1045) immediately after `chrome.windows.create` success.

### `_untrackWindow(windowId)` — line 596
- **Async.** Removes window from ledger after successful close.
- **Called by:** `cleanupTabs` (lines 1114, 1118) post-remove.

### `_getTrackedWindowIds()` — line 620
- **Async.** Returns array of windowIds whose stored marker matches current session marker. Defensive against stale-session entries.
- **Called by:** `stopTurbo` (line 3222) for fallback cleanup.

---

## Run-loop lifecycle sentinel (F-03)

### `_makeRunLoopSentinel()` — line 647
- **Pure.** Returns `{promise, signal()}` — Promise resolves when `signal()` is called.
- **Called by:** `runTurboV3` start (line 1563). Awaited by `stopTurbo` (line 3192) to drain in-progress batch finally before tearing down state.

---

## Cities and validation

### `getCoords(city)` — line 3040
- **Async:** yes. **Side effects:** `fetch` to `nominatim.openstreetmap.org`; writes resolved `{lat,lon}` to `GEOCODE_CACHE` on success (no longer mutates `CITIES`).
- Fast paths: (1) `CITIES[lower]` hit; (2) `GEOCODE_CACHE` hit; (3) `"lat,lon"` string parse with range guard.
- Nominatim query: `&format=json&addressdetails=1&limit=10` (2026-05-28 — was `limit=1`); chooses via `selectGeocodeResult(data)` instead of blindly taking `data[0]`.
- Sends `User-Agent: GhostMapPro/9.0 (contact@ghostmappro.com)`, `Accept-Language: en-US,en;q=0.9`.
- Returns `{lat, lon}` or `null`.

### `selectGeocodeResult(results)` — ~line 762 (**PURE, exported**)
- No network, no side effects. Input = parsed Nominatim array; returns the chosen raw result object, or `null` for empty/invalid input.
- **Rank-preserving:** iterates in Nominatim importance order and returns the FIRST result for which `isUsableCenter` is true; falls back to `results[0]` if none qualify (never `null` when input non-empty).
- `isUsableCenter(r)`: accept if `addresstype` OR `type` ∈ `SETTLEMENT_TYPES`; else reject if `class==='boundary' && type==='administrative'`; else accept iff `bboxSpanDeg(r) ≤ MAX_AREA_SPAN_DEG`.
- `bboxSpanDeg(r)`: max(lat-span, lon-span) of `boundingbox=[latMin,latMax,lonMin,lonMax]`; `Infinity` for missing/malformed box.
- **Fixes Root Cause A** (rca.md): for a provincial capital the province/county boundary outranks the city node by importance; blindly taking `data[0]` centered Salerno 54.9 km inland. Validated live on Salerno/Modena/London/Berlin/Los Angeles/Napoli/Roma/Milano. Regression lock: `tests/run-area-search-geocode-node.mjs`.

### `validateAreaSearchConfig(config)` — line 730
- **Throws** detailed multi-line `Error` if any rule fails.
- Validates: `city` (regex `^[a-zA-Z0-9\s,.-]+$`, length ≤ `MAX_CITY_NAME_LENGTH`), `radiusKm` (finite, positive, ≤ `MAX_RADIUS_KM`), `keywords` (array, ≥1, ≤`MAX_KEYWORDS`, sanitized), `spacingKm` (≥`MIN_SPACING_KM`), `parallelTabs` (1..`MAX_PARALLEL_TABS`).
- Estimates grid size: `(safeRadius/safeSpacing)² × π × keywords.length` — must respect `MAX_GRID_POINTS` and `MAX_TOTAL_SEARCHES`.
- Returns sanitized config; clamps values to enforced limits.

---

## Public methods (exported)

### `startTurboV3(config)` — line 847
- **Async:** yes. **Params:** `{city, radiusKm, keywords[], spacingKm?, parallelTabs?}`.
- **Returns:** `{status: 'already_running' | 'error' | 'started', ...}`.
- **Side effects:** `resetTurboState`, geocode fetch via `getCoords`, sets `TURBO_STATE.isRunning=true` etc., **fire-and-forget** `runTurboV3()` (line 918 — no await).
- **State mutations:** `TURBO_STATE.{isRunning, isPaused, currentBatch=0, totalBatches, completedSearches=0, totalSearches, searches, startTime, stats, config}` via `Object.assign`. **`config` now also carries `centerLat`/`centerLon` (from `getCoords`) and `radiusKm`** (2026-05-28) so `runTurboV3` Step 5 can stamp each business for the export radius columns. Stored inside `config` (already a persisted object) rather than as new top-level keys — avoids a `_TURBO_SCHEMA_VERSION` bump and survives SW-eviction restore.
- **Calls:** `resetTurboState`, `validateAreaSearchConfig`, `getCoords`, `generateGrid`, `runTurboV3`.
- **Notes:** If validation throws, returns `{status:'error', message, errorType:'validation_failed'}`. Builds URLs of form `https://www.google.com/maps/search/{kw}/@{lat},{lon},14z` with 6-dp precision.

### `pauseTurbo()` — line 3180
- **Sync.** Sets `TURBO_STATE.isPaused = true`, calls `broadcastProgress()`. Returns `{status:'paused'}`.

### `resumeTurbo()` — line 3181
- **Sync.** Sets `TURBO_STATE.isPaused = false`, `broadcastProgress()`. Returns `{status:'resumed'}`.

### `stopTurbo()` — line 3182
- **Async:** yes.
- **Side effects:** sets `isRunning=false`; **awaits `_runLoopSentinel.promise`** if present (F-03); runs **mutex-protected** cleanup that (a) closes every tracked `openTabs` id via `chrome.tabs.remove`, (b) closes every marker-tracked window via `chrome.windows.remove` (B3-3 fallback — never closes user tabs); wipes `_TRACKED_WINDOWS_KEY`; clears all `'area-search'`-owned timers via `getTimerRegistry().clearByOwner`; calls `resetTurboState()`.
- **Returns:** `{status:'stopped', cleanedUp:true}`.

### `getTurboStatus()` — line 3254
- **Sync.** Returns `{isRunning, isPaused, stats}` snapshot.

### `setSaveHandler(handler)` — line 1169
- **Sync.** Assigns module-level `saveHandler`. Logs registration.

---

## Internal: main run loop

### `runTurboV3()` — line 1560
- **Async:** yes. The heart of the file.
- **Lifecycle:**
  1. Installs `_runLoopSentinel = _makeRunLoopSentinel()` (F-03, line 1563) — BEFORE any await.
  2. Reads `parallelTabs, pageLoadWait, scrollDuration, extractionWait, batchDelay` from `TURBO_STATE.config`.
  3. Initializes `stats.batchErrors=0` via replacement (B3-1).
  4. `while (isRunning && currentBatch < totalBatches)`:
     - Honors `isPaused` with a 500 ms sleep poll.
     - Slices `batch = searches[batchStart..batchEnd]`.
     - **Step 1:** `createTabsWithRecovery(batch)` → `{createdTabs, failedSearches}`.
     - **Step 2:** Sleep `pageLoadWait` (default 3 s).
     - **Step 2b (v9.11):** If `CONFIG.areaSearch.useDetailFetch`, awaits `_wakeObserversInTabs(createdTabs)`, then `_recordWakeOutcome` on a stats clone (B3-1 replacement pattern).
     - **Step 3:** `Promise.allSettled(createdTabs.map(({tab}) => injectHumanScroll(tab.id)))`.
     - **Step 4:** Scroll-completion poll loop — 2 s interval, **max 180 s** (`scrollMaxWait`). Reads `__GHOST_SCROLL_COMPLETE__ / __GHOST_SCROLL_COUNT__ / __GHOST_SCROLL_DEBUG__` from page via `chrome.scripting.executeScript`. Closed/erroring tabs counted as complete. Logs per-tab progress with NSA state info.
     - **Step 5:** For each tab: `extractEnhanced(tab.id)` → push to `businessBatch`. Per-business: assigns `searchKeyword`, `searchLocation` (`"lat.4dp, lon.4dp"`), and (2026-05-28) the run's `searchCenterLat`/`searchCenterLon`/`searchRadiusKm` read once-per-batch from `TURBO_STATE.config` (stamped so the CSV export can compute the `Distance From Center (km)` / `Out Of Radius` columns — see `data-exporter.js#radiusColumns`). Flushes every `MESSAGE_LIMITS.MAX_BATCH_SIZE` items via `saveBatch` (100 ms inter-flush sleep). Catches per-tab errors without breaking the loop.
     - Applies `_applyBatchStatsToTurbo`, resets `batchErrors` to 0 via replacement.
     - **Early-termination tracking:** If `batchStats.saved < LOW_YIELD_THRESHOLD`, increments `consecutiveLowYield`; else resets. If `>= MAX_CONSECUTIVE_LOW_YIELD`, sets `isRunning=false`.
  5. **Catch block** (line 1769): Increments `stats.batchErrors`. If `>= MAX_CONSECUTIVE_BATCH_ERRORS`, sets `isRunning=false`, `resetTurboState()`, breaks.
  6. **Finally block** (line 1786): Snapshots `isStillRunning`. If `useDetailFetch`, awaits `_waitForDetailFetcherIdle(createdTabs, drainTimeoutMs || 15_000)`; logs result (clean / degraded / timeout). If `isStillRunning`, batch-replaces `stats.detailFetch` with aggregated counters (requested/succeeded/killSwitchTrips/tabsDiedDuringDrain/drainTimeouts) — B3-1 single-write pattern. **Cleanup**: `tabCleanupMutex.runExclusive(() => cleanupTabs(createdTabs))`. If `isStillRunning`, increments `completedSearches += batch.length` and `currentBatch++`. **Memory cleanup** (H-002): every 5 batches, slices off processed searches and resets `currentBatch=0`. Calls `broadcastProgress()`. Sleeps `batchDelay` before next iteration.
  7. After loop: `await finishTurbo()`.
  8. Outer finally (line 1899): signals `_runLoopSentinel?.signal()`, nulls it.
- **State mutations:** all of `TURBO_STATE` (via Proxy + replacement patterns).
- **Called by:** `startTurboV3` (fire-and-forget); module-bootstrap eviction-recovery `.then()`; itself is not re-entrant.

### `finishTurbo()` — line 2927
- **Async:** yes (was sync pre-OBS-4).
- **Side effects:** sets `isRunning=false`; **SAVE-DLQ (2026-05-28):** before counting, runs a single-attempt budgeted `drainDeadLetter(b => dbInstance.saveBusiness(b, {retry:false}), {maxRecords:100, maxMs:3000})` (self-guarded — a drain failure never aborts completion) so records recovered from this/prior runs are reflected in the DB-truth total; then reads `pendingInQueue = getDeadLetterCount()`. Calls `dbInstance.getAllBusinesses()` to reconcile dialog stats with DB-truth; instruments with `performance.now()` markers (OBS-5).
- **State mutations:** `TURBO_STATE.stats = {..., businessesFound: totalCount, withWebsite, withPhone, newBusinessesThisRun, duplicatesFound, failedSaveEvents, quotaFailures, dlqDropped, pendingInQueue, recoveredFromQueue}` — overwrites accumulators with DB truth (fixes Bugs G/H) while **preserving** the per-run failure counters so the dialog can surface save loss (no longer masked).
- **Broadcasts:** final `broadcastProgress()` then 150 ms sleep (race fix Finding I), then `chrome.runtime.sendMessage({action:'area_search_complete', payload:{duration, stats}})`.
- Then `resetTurboState()`.
- **Falls back gracefully** if DB query throws — preserves accumulators and still dispatches completion.

### `broadcastProgress()` — line 2900
- **Sync.** Computes `percent = round(current/total*100)`, ETA = `(total-current)*avgTime`.
- **Broadcasts:** `chrome.runtime.sendMessage({action:'area_search_progress', payload:{isRunning, isPaused, current, total, percent, currentBatch, totalBatches, elapsed (formatted), remaining (formatted), stats, turboMode:true}}).catch(()=>{})`.
- **Called by:** `pauseTurbo`, `resumeTurbo`, run-loop finally per batch, `finishTurbo`.

---

## Tab creation, cleanup, and recovery

### `createTabsWithRecovery(batch)` — line 937
- **Async:** yes. **Returns:** `{createdTabs:[{tab,search,session,windowId}], failedSearches:[{search,error}]}`.
- **Side effects:** `HumanBehavior.shuffle(batch)`; per item: checks `CaptchaDetector.canProceed()` (with `MAX_CIRCUIT_WAIT_ATTEMPTS=3` cap, broadcasts `area_search_warning` on cap reached, B12-1); calls `sessionPool.getSession()`; applies `jitterCoordinate(0.0003)` to URL lat/lon; **`chrome.windows.create({url, type:'popup', width:600, height:400})`** raced against a 5 s timeout; pushes tab to `TURBO_STATE.openTabs` and calls `_schedulePersist()` (B3-1) plus `_trackWindow(windowId)` (B3-3); `humanDelay(100, 800)` between opens; `occasionalPause(0.15, 2000)` after each.
- **Abort logic:** If `failures/batchSize > 0.5` and `batchSize > 2`, calls `cleanupTabs(createdTabs)` and throws — propagates up to `runTurboV3`'s catch.
- Reports `CaptchaDetector.reportSuccess()` if `successCount > 0`.

### `cleanupTabs(tabs, timeoutMs=BATCH_CLEANUP_TIMEOUT_MS)` — line 1099
- **Async:** yes. **Side effects:** for each entry, `chrome.windows.remove(windowId).then(_untrackWindow)` (preferred) or `chrome.tabs.remove(tab.id)` (fallback). Races `Promise.allSettled(...)` against `timeoutMs` (default 10 s).
- Logs cleanup duration. Best-effort — never throws.

---

## Save path

### `saveBatch(businesses)` — line 1180
- **Async:** yes. **Returns:** `{saved, duplicates, errors, quotaFailures, dlqDropped}` (the direct handler `handleBusinessBatch` now returns the extra counters; SAVE-DLQ 2026-05-28).
- Branch A (preferred): `saveHandler(businesses)` direct call (no message hop). **This is the only branch exercised by area-search** (`saveHandler` wired at `index.js:530`).
- Branch B: `saveBatchViaMessages(businesses)` — dead for area-search (fallback for `saveHandler==null`).
- Catches and returns `{saved:0, duplicates:0, errors: businesses.length}` on error.
- **SAVE-DLQ:** the two `runTurboV3` call sites now accumulate `saveResult.errors/quotaFailures/dlqDropped` into `batchStats` (previously discarded).

### `saveBatchViaMessages(businesses)` — line 1209 (private)
- **Async:** yes.
- **Side effects:** `splitIntoSafeBatches`; per batch: estimates message size; if `> MAX_MESSAGE_SIZE_BYTES`, skips with error log (defensive); else `chrome.runtime.sendMessage({action:'save_business_batch', payload:{businesses}})`. Sleeps `MESSAGE_THROTTLE_MS` between sub-batches.

### `splitIntoSafeBatches(businesses)` — line 1272 (private)
- **Pure.** Greedy split honoring `MAX_MESSAGE_SIZE_BYTES` and `MAX_BATCH_SIZE`. Returns at least `[[]]`.

### `estimateBusinessSize(business)` — line 1310 (private)
- **Pure.** `baseSize=800` + 2× length of `website|email|address|title`, scaled by `SIZE_ESTIMATE_OVERHEAD=1.2`.

### `estimateMessageSize(batch)` — line 1332 (private)
- **Pure.** Accurate via `JSON.stringify`; falls back to summed `estimateBusinessSize` on throw.

---

## v9.11 Detail-fetch mirror

### `_wakeObserversInTabs(tabs)` — line 1378
- **Async:** yes. **Returns:** `{woken, failed}`.
- For each tab, retries up to 3× with 200 ms backoff: `chrome.tabs.sendMessage(tab.id, {action:'start_scraping'})`. Counts `started`/`already_running` as wake-success.
- Fire-and-forget per tab — failure leaves that tab on the legacy DOM-only extract path.

### `_collectDetailFetcherStats(tabs)` — line 1413
- **Async:** yes. **Returns:** `Array<{tabId, idle, inflight?, queued?, requested?, succeeded?, failed?, killSwitch?, dead?}>`.
- For each tab, executes a MAIN-world script reading `window.__ghostMapDetailFetcherStats()` (exposed by content-gmb/detail-fetcher.js). If `executeScript` throws (tab closed), pushes `{idle:false, dead:true, error}` (F-02).

### `_waitForDetailFetcherIdle(tabs, timeoutMs, pollMs=500)` — line 1464
- **Async:** yes. **Returns:** `{drainedFully, elapsedMs, stats, deadTabs, lostInflight}`.
- Polls `_collectDetailFetcherStats` until every tab is terminal (`idle || dead`) or `timeoutMs` elapses.
- Maintains `lastKnown` Map to attribute `lostInflight` to dead tabs.
- `drainedFully` is true only when `deadTabs === 0`.

### `_applyBatchStatsToTurbo(stats, batch)` — line 1517
- **Pure-on-arg.** Mutates `stats` in place: `businessesFound += batch.saved`, `duplicatesFound += batch.duplicates`, `withWebsite += batch.websites`, `withPhone += batch.phones`. **SAVE-DLQ (2026-05-28):** also `failedSaveEvents += batch.errors`, `quotaFailures += batch.quotaFailures`, `dlqDropped += batch.dlqDropped` (additive failure-event counters; diagnostic — the authoritative "still lost" number is `pendingInQueue` read from the live DLQ at `finishTurbo`).
- **Notes (H-02):** counts unique-saved (not raw DOM-extracted). **Per-batch overcount of `withWebsite/withPhone` is intentional here** and corrected at `finishTurbo` by DB-truth reconciliation.
- Regression test: `tests/run-h02-stats-apply-node.mjs` (LAST-SYNCED 2026-05-28, includes a `failedSaveEvents` case).

### `_recordWakeOutcome(stats, woken, failedCount, totalTabs)` — line 1537
- **Pure-on-arg.** Initializes `stats.detailFetch` if absent (shape: `{requested, succeeded, killSwitchTrips, drainTimeouts, tabsDiedDuringDrain, tabsFailedWake}`).
- Broadcasts `area_search_warning` with `type:'high_wake_fail_rate'` when `failed/total > 0.30` (F-01b).
- Regression test: `tests/run-f01b-wake-outcome-node.mjs`.

---

## Extraction

### `extractEnhanced(tabId)` — line 1911
- **Async:** yes. **Returns:** `Array<businessObject>`.
- **Side effects:** `chrome.scripting.executeScript({target:{tabId}, func: <huge page-context IIFE>})`.
- Inside page context (lines 1916–2249), declares its own helpers (NOT imported):
  - `looksLikeDomain(str)` — line 1918. TLD upper bound raised to 24 (B5-6 fix for modern ICANN TLDs).
  - `isExcludedDomain(d)` — line 1939. Blocks google/facebook/booking/yelp/etc.
  - `extractWebsite(container, fullText)` — line 1951. 3-strategy fallback: `<a href>` → text-regex (Italian-first TLD patterns) → `data-value/data-url`.
  - `normalizePhone(phone)` — line 2014. **INTENTIONALLY DUPLICATED** from `lib/phone-normalizer.js` because page-context scripts can't import ES modules. Sync-tracked (last synced 2024-12-17, comment line 2012). Italian / French / German / Spanish / UK mobile country-code normalization.
  - `extractPhone(text)` — line 2057. Multi-pattern Italian +39 plus generic international. Filters by 9–15 digit count.
- **Main loop:** querySelectorAll `a[href*="/maps/place/"]`; dedups locally via `seenKey = url.split('?')[0]` (H-01 — payload uses **full url** so background's `getCanonicalDbKey` sees data-param `!1s`).
- Finds container via cascading selectors (`[role="article"]` / `div[jsaction*="mouseover"]` / `.Nv2PK` / `[jslog]` / 4× parentElement chain).
- Extracts: title (`.fontHeadlineSmall` / `[role="heading"]` / `.qBF1Pd` / `.NrDZNb` / `.fontTitleLarge` / aria-label fallback), rating (`.MW4etd` / `[aria-label*="stell"]`), reviews (`.UY7F9`), website, phone, category (`.W4Efsd` first segment), address (W4Efsd-anchor extraction — MCP-B fix, picks SHORTEST candidate row matching Italian street-prefix regex incl. `Viale|Vicolo|Via|Piazzetta|Piazzale|Piazza|Corso|Largo|Strada|Lungomare|Salita|Vico|Calata|Discesa|Traversa|Galleria|Riva`).
- Returns objects of shape `{googleMapsUrl, title, rating, reviews, phone, website, category, address, timestamp, emailScraped:false}`.
- Outer catch returns `[]`.

### `injectHumanScroll(tabId)` — line 2263
- **Async:** yes. **Side effects:** `chrome.scripting.executeScript` injects the **NSA-grade scroll engine v1.0** into the page.
- Page-context exposes: `window.__GHOST_SCROLL_COMPLETE__`, `__GHOST_SCROLL_COUNT__`, `__GHOST_SCROLL_TELEMETRY__`, `__GHOST_SCROLL_DEBUG__` for run-loop polling.
- **Six in-page layers** (all defined inside the page-context IIFE):
  - **Layer 1 — `StateMachine`** (2283): `INITIALIZING → SCROLLING → WAITING_CONTENT → VERIFYING → COMPLETE`.
  - **Layer 2 — `MutationIntelligence`** (2304): `MutationObserver` watches addedNodes; `waitForStability(stabilityMs=800, timeoutMs=3000)`.
  - **Layer 3 — `PositionIntelligence`** (2379): `getScrollState`, `verifyScrollMoved`.
  - **Layer 4 — `CompletionDetector`** (2421): 5-signal evaluation requiring `>=3` for completion; signals = `endTextDetected, googleEndMarker, atPhysicalBottom, noNewMutations, heightStable`. Italian end phrases incl. `"fine dell'elenco"`, `"hai raggiunto la fine"`. Min 10 scrolls before any completion.
  - **Layer 5 — `HumanBehavior` (inner)** (2519): phase `eager|steady|careful` with multipliers `2.0–3.5 / 1.5–2.5 / 1.0–1.5` × viewportHeight. Reading-pause prob = 1%; scroll-back disabled. `getNextScrollDelay()` returns 50–150 ms base, 20% chance of 20–50 ms instant.
  - **Layer 6 — `Telemetry`** (2598): scroll events, total px, pauses, scroll-backs, max height, scrolls/sec, px/sec.
- **`smoothScroll(container, amount)`** (2647): rAF-driven easing, 150–400 ms duration.
- **`waitForContainer()`** (2681): polls `[role="feed"]` / `.m6QErb.DxyBCb` / `.m6QErb` up to 20× × 500 ms; gives up by setting `__GHOST_SCROLL_COMPLETE__=true, COUNT=0`.
- **`startNSAScroll(container)`** (2703): main state-machine loop, max 200 scrolls; injects an orange→red overlay div (`#__ghost_scroll_overlay__`) for visual debug during VERIFYING/COMPLETE.
- **Outer catch:** on injection failure, retries a script that sets `__GHOST_SCROLL_COMPLETE__=true, COUNT=0` so the run-loop poll doesn't hang.

---

## Grid generation

### `generateGrid(lat, lon, radiusKm, spacingKm)` — line 3106
- **Pure.** Hex-packed grid. `optimalSpacing = max(spacingKm, MIN_OPTIMAL_SPACING=6.9)`. `rowHeight = optimalSpacing·√3/2`. Even/odd rows offset by `optimalSpacing/2`.
- **Strict outer-bound** (d4e0a79): a tile (center + `GOOGLE_EFFECTIVE_RADIUS_KM=4` radius) must fit fully inside the user disc → `dist + tileRadius <= radiusKm`. Prevents perimeter overflow.
- **Failsafe:** if all candidates rejected, emits the origin point.
- Calls `destPoint` for each accepted `(px, y)`.
- Returns `HumanBehavior.shuffle(points)`.

### `destPoint(lat, lon, bearing, distKm)` — line 3154
- **Pure.** Spherical destination formula (`R=6371` km). Returns `{lat, lon}`.

### `formatDuration(ms)` — line 3167
- **Pure.** Returns `"Xh Ym"` or `"Xm Ys"`.

### `sleep(ms)` — line 3175
- **Pure.** Returns `Promise<void>` resolving after `ms`.

---

## Sub-systems within this file

Given the 3,287 LOC, the file decomposes into ten logical sub-systems:

| Sub-system | Lines | Functions / Members |
|---|---|---|
| **1. Anti-detection humanization (extension-side)** | 72–109 | `HumanBehavior.{gaussianDelay, humanDelay, occasionalPause, shuffle, jitterCoordinate}` |
| **2. CAPTCHA detection + circuit-breaker integration (C8)** | 116–204 | `CaptchaDetector.*`; delegates to `lib/CircuitBreaker.js` |
| **3. Security limits, message limits, config constants** | 211–266 | `SECURITY_LIMITS`, `GRID_OPTIMIZER`, `MESSAGE_LIMITS`, `TURBO_CONFIG` |
| **4. Turbo state — persistence (B3-1) + leading-edge debounce (BG-9)** | 269–501, 661–685 | `_TURBO_DEFAULTS`, `_turboInMemory`, `_doPersist`, `_schedulePersist`, `_isValidRestoreValue`, `_restoreTurboState`, `TURBO_STATE` Proxy, `resetTurboState`, eviction-recovery bootstrap |
| **5. B3-3 window-marker ledger (safe stopTurbo fallback)** | 507–639 | `_getSessionMarker`, `_trackWindow`, `_untrackWindow`, `_getTrackedWindowIds` |
| **6. Run-loop lifecycle sentinel (F-03)** | 642–651, 1563, 1899–1903, 3190–3193 | `_runLoopSentinel`, `_makeRunLoopSentinel` + sites |
| **7. Geocoding + input validation** | 687–841, 3040–3104 | `CITIES`, `GEOCODE_CACHE`, `SETTLEMENT_TYPES`, `MAX_AREA_SPAN_DEG`, `bboxSpanDeg`, `isUsableCenter`, `selectGeocodeResult`, `getCoords`, `validateAreaSearchConfig` |
| **8. Public dispatcher surface** | 847–925, 3180–3254 | `startTurboV3`, `pauseTurbo`, `resumeTurbo`, `stopTurbo`, `getTurboStatus`, `setSaveHandler` |
| **9. Tab lifecycle (create, cleanup, recovery)** | 937–1148 | `createTabsWithRecovery`, `cleanupTabs` + `tabCleanupMutex` |
| **10. Save path (DI + message-passing fallback)** | 1162–1341 | `saveHandler` DI, `saveBatch`, `saveBatchViaMessages`, `splitIntoSafeBatches`, `estimateBusinessSize`, `estimateMessageSize` |
| **11. v9.11 detail-fetch mirror (wake + drain + stats apply)** | 1366–1558 | `_wakeObserversInTabs`, `_collectDetailFetcherStats`, `_waitForDetailFetcherIdle`, `_applyBatchStatsToTurbo`, `_recordWakeOutcome` |
| **12. Run-loop core** | 1560–1905 | `runTurboV3` (single monolithic async function — orchestrates 6 phases per batch) |
| **13. DOM extraction (page-context IIFE)** | 1911–2257 | `extractEnhanced` + inline `looksLikeDomain`, `isExcludedDomain`, `extractWebsite`, `normalizePhone` (duplicated from lib/phone-normalizer.js), `extractPhone` |
| **14. NSA scroll engine (page-context IIFE)** | 2263–2898 | `injectHumanScroll` + inline `StateMachine`, `MutationIntelligence`, `PositionIntelligence`, `CompletionDetector`, inner `HumanBehavior`, `Telemetry`, `smoothScroll`, `waitForContainer`, `startNSAScroll` |
| **15. Progress broadcast + completion (OBS-4 reconciliation + OBS-5 instrumentation)** | 2900–3038 | `broadcastProgress`, `finishTurbo` |
| **16. Grid math + utilities** | 3106–3177 | `generateGrid`, `destPoint`, `formatDuration`, `sleep` |

---

## Cross-cutting concerns

### Persistence touch points (chrome.storage.session)
| Key | Read sites | Write sites |
|---|---|---|
| `area_search.turbo_state` | `_restoreTurboState` (415) | `_doPersist` (333) |
| `area_search.session_marker` | `_getSessionMarker` (540) | `_getSessionMarker` (548) |
| `area_search.tracked_windows` | `_trackWindow` (575), `_untrackWindow` (599), `_getTrackedWindowIds` (623) | `_trackWindow` (580), `_untrackWindow` (604), `stopTurbo` (3235, removes) |

### Timers and intervals
- **`_persistDebounceTimer`** (line 372): trailing-edge debounce timer (100 ms). Cleared in `_schedulePersist`. Persistence guarantee at process death is NOT provided — covered by leading-edge fire (BG-9).
- **Tab creation timeout** (line 1021): `setTimeout(...reject('WINDOW_CREATE_TIMEOUT'), 5000)` raced against `chrome.windows.create`. No explicit clear — settles on first race outcome.
- **Cleanup timeout** (line 1133): `setTimeout(...reject('CLEANUP_TIMEOUT'), timeoutMs=10000)` raced against `Promise.allSettled(cleanupPromises)`.
- **Scroll-completion polling** (line 1637): `await sleep(2000)` loop up to `scrollMaxWait=180_000`.
- **Detail-fetcher drain polling** (line 1489): `await sleep(500)` loop up to `timeoutMs` (default 15 s from `CONFIG.areaSearch.drainTimeoutMs`).
- **Run-loop batchDelay sleep** (line 1889): default 300 ms between batches.
- **Pause poll** (line 1575): `await sleep(500)` while `isPaused`.
- **`finishTurbo` race-fix sleep** (line 3026): `await new Promise(r => setTimeout(r, 150))` between final `broadcastProgress` and `area_search_complete`.
- **TimerRegistry cleanup**: `stopTurbo` calls `getTimerRegistry().clearByOwner('area-search')` (line 3248). The owner string suggests other modules may register area-search-owned timers; this file does not itself register named timers — relies on inline `setTimeout`.
- **No `setInterval`** is used in this file.

### chrome.tabs.* / chrome.windows.* / chrome.scripting.* operations

| Call site | API | Purpose |
|---|---|---|
| Line 123 | `chrome.scripting.executeScript` (page func) | CAPTCHA detection (currently unreferenced). |
| Line 1013 | **`chrome.windows.create`** | Create popup window per search (multi-window parallel-scroll fix). |
| Line 1113 | `chrome.windows.remove` | Per-batch cleanup. |
| Line 1122 | `chrome.tabs.remove` | Per-batch cleanup fallback (no windowId). |
| Line 1232 | `chrome.runtime.sendMessage` | `save_business_batch` IPC. |
| Line 1384 | `chrome.tabs.sendMessage` | `start_scraping` wake to ISOLATED-world observer (v9.11). |
| Line 1417 | `chrome.scripting.executeScript` (MAIN world) | Read `__ghostMapDetailFetcherStats`. |
| Line 1547 | `chrome.runtime.sendMessage` | `area_search_warning` high-wake-fail-rate broadcast. |
| Line 1647 | `chrome.scripting.executeScript` | Read scroll-completion flags from page. |
| Line 1913 | `chrome.scripting.executeScript` | Main DOM extraction IIFE (`extractEnhanced`). |
| Line 2265 | `chrome.scripting.executeScript` | NSA scroll-engine injection. |
| Line 2886 | `chrome.scripting.executeScript` (fallback) | Set `__GHOST_SCROLL_COMPLETE__` on injection failure. |
| Line 2909 | `chrome.runtime.sendMessage` | `area_search_progress` broadcast. |
| Line 3028 | `chrome.runtime.sendMessage` | `area_search_complete` broadcast. |
| Line 3068 | `fetch` (nominatim.openstreetmap.org) | Geocoding fallback. |
| Line 3202 | `chrome.tabs.remove` | `stopTurbo` STEP 1: close tracked openTabs ids. |
| Line 3227 | `chrome.windows.remove` | `stopTurbo` STEP 2: B3-3 marker-tracked fallback close. |
| Line 3235 | `chrome.storage.session.remove` | Wipe tracked-windows ledger post-cleanup. |

### Broadcasts (chrome.runtime.sendMessage out-going)
| Action | Site | Purpose |
|---|---|---|
| `area_search_captcha_detected` | line 162 | CAPTCHA cooldown notice to UI (B12-2). |
| `area_search_warning` (max-wait) | line 966 | Captcha-pause warning (B12-1). |
| `area_search_warning` (`type:'high_wake_fail_rate'`) | line 1547 | Silent-degradation alarm (F-01b). |
| `save_business_batch` | line 1232 | Persistence via background dispatcher (fallback when no `saveHandler`). |
| `area_search_progress` | line 2909 | Per-batch progress, called repeatedly. |
| `area_search_complete` | line 3028 | Final completion event (after OBS-4 race-fix sleep). |

All broadcasts use `.catch(()=>{})` to absorb the "Receiving end does not exist" error when UI is closed.

---

## Recent fixes referenced (grep-confirmed in file)

| Fix ID | Location(s) | Summary |
|---|---|---|
| **B3-1** | 269–501, 1041, 1568–1571, 1620–1624, 1740–1745, 1772–1773, 1828–1851, 3208 | TURBO_STATE eviction-safe persistence via Proxy + debounce; nested writes require clone-mutate-replace or explicit `_schedulePersist()`. |
| **B3-3** | 507–639, 1042–1045, 1107–1119, 3211–3243 | Window-marker ledger so `stopTurbo` fallback closes only OUR windows, never user-owned Maps tabs. |
| **BG-9** | 346–376 | Leading-edge + trailing-edge debounce on `_schedulePersist` (was trailing-only — eviction within 100 ms lost writes). Commit `fbdef8b`. |
| **C8** | 113, 145–193, 204 | Unified `CircuitBreaker` replaces ad-hoc CAPTCHA breaker. |
| **C-002 (TSM mutex)** | 505, 1859, 3196 | `tabCleanupMutex` serializes run-loop finally and `stopTurbo` cleanup paths. |
| **F-01b** | 1537–1558, 1614–1625 | `_recordWakeOutcome` surfaces high observer-wake-failure rate via `area_search_warning`. |
| **F-02** | 1438–1444, 1464–1506, 1812–1823, 1844–1849 | Degraded-drain detection: distinguish dead tabs (mid-flight) from drain timeouts. |
| **F-03** | 642–651, 1561–1563, 1786–1791, 1864–1868, 1899–1904, 3185–3193 | Run-loop lifecycle sentinel — `stopTurbo` awaits in-progress batch finally before resetting state. |
| **H-002** | 1869–1882, 3246–3249 | Progressive memory cleanup every 5 batches + TimerRegistry `clearByOwner` on stop. |
| **H-01** | 2101–2121 | Local dedup key (`url.split('?')[0]`) decoupled from payload (full URL) so background's `getCanonicalDbKey` sees `!1s` data-param. |
| **H-02** | 1517–1522 | `_applyBatchStatsToTurbo` counts unique-saved, adds `duplicatesFound`. |
| **BGW-H3** | 1039–1041, 3195–3209 | Race-safe tab cleanup using `openTabs` Set + mutex. |
| **BGW-C1** | 2001–2013 | Architectural note: `normalizePhone` intentionally duplicated from `lib/phone-normalizer.js` (page-context can't import). |
| **B5-6** | 1928–1931 | `looksLikeDomain` TLD upper bound 6 → 24 (modern ICANN TLDs). |
| **MCP-B** | 2180–2229 | `extractEnhanced` address extraction now anchored on `.W4Efsd` rows; selects shortest matching candidate; expanded prefix list with regional Italian street types. |
| **B12-1** | 963–972 | UI listener for `area_search_warning` after max circuit-wait attempts. |
| **B12-2** | 155–168 | UI listener for `area_search_captcha_detected`. |
| **BUG-002** | 1781–1783 | `resetTurboState()` on consecutive-batch-error abort to prevent memory leak. |
| **BUG-008** | 1699–1700 | Switched extraction inner-batch size from hard-coded 20 to `MESSAGE_LIMITS.MAX_BATCH_SIZE`. |
| **BUG-021** | 48–50 | Removed unused `normalizePhone` import (lives only inline). |
| **BLOCK-9 / LOW-001** | 692–702 | `CITIES` lookup table doc + future-improvement note for dynamic geocoding. |
| **OBS-4** (commit `a1c1fd3`) | 33–39, 2927–3038 | `finishTurbo` reconciles dialog stats with DB-truth (`dbInstance.getAllBusinesses`); fixes Bugs G/H (overcount) and Finding I (UI/dialog race) via 150 ms post-broadcast sleep. |
| **OBS-5** (commit `8bfef01`) | 2961–2990 | Instrument `getAllBusinesses` latency in `finishTurbo` (per-phase `performance.now()` + first-record-size sampling). |
| **d4e0a79** | 3119–3146 | Strict outer-bound on tile filter in `generateGrid`. Includes failsafe to emit origin if all candidates rejected. |
| **2026-05-15 TLA revert** (commit `c2d44b0`) | 477–500 | `_restoreTurboState` converted from top-level `await` to fire-and-forget; eviction-recovery dispatched in `.then()`. Chrome MV3 SW rejects TLA (status code 3). |
| **v9.11** | 1343–1558, 1606–1625, 1793–1852 | Detail-fetch mirror: wake observer in each popup tab, drain in-flight detail fetches before closing tabs. Fixes Area Search ~22% phone coverage to mirror manual mode's ≥99%. |
| **v9.8+** (manifest-injected observer pipeline) | Cross-file context | This file no longer drives XHR scroll-capture; relies on observer + detail-fetcher injected by manifest. |
| **fix-area-search-wrong-center 01-01** (2026-05-28) | 703–842, 3040–3120, EXPORTS | Root Cause A: `getCoords` Nominatim query `limit=1`→`limit=10&addressdetails=1`; blind `data[0]` → pure rank-preserving `selectGeocodeResult` (settlement-preferring, rejects province/region centroids, 1.2° gate on non-settlements). `CITIES` now read-only; runtime geocodes cached in new `GEOCODE_CACHE` (Fix A-CF3, no more curated-table poisoning). `generateGrid` untouched. Lock: `tests/run-area-search-geocode-node.mjs`. |

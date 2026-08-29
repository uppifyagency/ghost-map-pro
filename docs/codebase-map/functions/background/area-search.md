# background/area-search.js (3,504 LOC)

> **Role:** Implements "Turbo Area Search v3" — a parallel, humanized grid-based Google Maps scraping engine. Generates a hexagonal coordinate grid around a city, builds a Cartesian product of (gridPoint × keyword) search URLs, batches them into N parallel popup windows, drives a human-like scroll engine inside each tab, extracts businesses from DOM, drains an in-page detail-fetcher (v9.11 mirror of manual-mode enrichment), saves via injected handler or message passing, then closes windows. Persists run state to `chrome.storage.session` to survive MV3 SW eviction. Reconciles final stats against DB-truth before broadcasting completion.
> **Hotspot:** 18+ commits / 3,504 LOC. Largest file in repo.

---

## Module-level

### Imports (lines 28–47)
- `CONFIG` from `../lib/config.js` — read-once for `CONFIG.areaSearch.useDetailFetch` / `drainTimeoutMs`.
- ~~`getSessionPool` from `../lib/SessionPool.js`~~ — REMOVED (S9, 2026-08-18): the per-cell `getSession()` was theater (session stored in `createdTabs`, never consumed; real Chrome popup windows carry the browser's own UA/cookies/fingerprint) and drained usage budget of the shared singleton that email-scraper-v2 consumes for real. Test: `tests/run-s9-area-search-session-theater-node.mjs`.
- `getStatistics` from `../lib/Statistics.js` — periodic stat logger/persister (instantiated but only assigned; no direct call sites in this file).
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
| `_SESSION_MARKER_KEY = 'area_search.session_marker'` | 533 | Per-browser-session opaque ID for B3-3 window-marker ledger. |
| `_TRACKED_WINDOWS_KEY = 'area_search.tracked_windows'` | 534 | Dict `windowId → marker` of windows owned by us. |
| `CITIES` | 703–717 | Hardcoded Italian city coordinates lookup (modena, bologna, milano, …). **Read-only allow-list** (2026-05-28, fix-area-search-wrong-center): `getCoords` no longer writes back; runtime geocodes go to `GEOCODE_CACHE` instead (Fix A-CF3, stops cache-poisoning the curated table). |
| `GEOCODE_CACHE` | ~726 | `Map<string,{lat,lon}>` — ephemeral runtime geocode cache, distinct from curated `CITIES`. Checked after the `CITIES` fast-path; written on a successful Nominatim resolve. |
| `SETTLEMENT_TYPES` | ~739 | `Set` of populated-place addresstypes (`city,town,village,municipality,hamlet,borough,suburb`) accepted unconditionally as search centers regardless of bbox span. |
| `MAX_AREA_SPAN_DEG = 1.2` | ~743 | Province/region/state-scale bbox cutoff (deg). Applied ONLY to non-settlement candidates. |
| Gaussian humanization params | inline in `HumanBehavior.humanDelay` | Mean = `(min+max)/2`, stdDev = `(max-min)/4`. |

### Module-level state

| Symbol | Line | Type | Purpose |
|---|---|---|---|
| ~~`sessionPool`~~ | — | — | REMOVED (S9, 2026-08-18): area-search no longer touches SessionPool at all (the Forensic #11 lazy accessor `_getSessionPool()` is gone with it). |
| `statistics` | ~66 | Statistics singleton | `logIntervalSecs:120, persistIntervalMs:60000`. Initialized but not directly referenced after init in this file. |
| `_turboInMemory` | 310–323 | plain object | Backing store for `TURBO_STATE` Proxy. Holds `isRunning, isPaused, currentBatch, batchesTrimmed (M17-3: batches sliced away by the H-002 cleanup — display counter = currentBatch + batchesTrimmed), totalBatches, completedSearches, totalSearches, searches[], startTime, consecutiveLowYield, stats{}, config{}, openTabs:Set`. |
| `_persistDebounceTimer` | 328 | Timeout handle\|null | Trailing-edge debounce for persistence. |
| `_persistLeadingInFlight` | 329 | boolean | Leading-edge guard (BG-9). |
| `TURBO_STATE` | 469–475 | `Proxy<_turboInMemory>` | Set trap auto-calls `_schedulePersist()`. Nested mutations don't trigger — caller must use replacement pattern or call `_schedulePersist()` explicitly. |
| `tabCleanupMutex` | 514 | `Mutex` | Serializes cleanup between run-loop finally and the AS-01 lifecycle sweep (`_closeOrphanWindows`). |
| `_sessionMarkerCache` | 545 | string\|null | Module-scope cache for session marker. |
| `_runLoopSentinel` | 655 | `{promise, signal()}` \| null | F-03 lifecycle sentinel — created in `runTurboV3`, awaited by `stopTurbo`. |
| `_runLoopActive` | 488 | boolean | Re-attach guard so eviction-recovery doesn't spawn a second run loop. |
| `saveHandler` | 1162 | Function\|null | DI handle injected by `setSaveHandler` (called from background script). |
| `HumanBehavior` (module-level) | 72–109 | object | Outer humanization module: `gaussianDelay, humanDelay, occasionalPause, shuffle, jitterCoordinate`. |
| `CaptchaDetector` | 118–202 | object | CAPTCHA detection + delegation to unified CircuitBreaker. |

### Singletons / classes instantiated at load time
- `sessionPool` (line 53), `statistics` (line 61).
- `tabCleanupMutex = new Mutex()` (line 514).
- Bottom of state section: fire-and-forget call to `_restoreTurboState()` (line 489) to recover state across SW eviction; `.then()` re-attaches the run loop if `_turboInMemory.isRunning && searches.length > 0` — **AS-01 (2026-06-10):** the respawn now awaits `_closeOrphanWindows('TURBO_STATE respawn')` BEFORE relaunching `runTurboV3()` (the interrupted batch's popups are orphans — their owner loop died with the SW — and are closed before the redo creates new windows). **R5-F5 (2026-08-19):** the respawn first invokes the `_onRunResumed` hook (`setOnRunResumed`, registered by background/index.js → `startKeepAlive('area-search')`) — chi riprende un flusso arma il keepalive (pattern R2-F2); idempotent when the persisted alarm survived, lifesaving in the F8 window where the tick self-heal cleared it while this restore was still pending. Test: `tests/run-r5-residuals-node.mjs`.

---

## Public surface

Named exports (line 3494):
- `startTurboV3` — entry point invoked by background-script dispatcher for `start_area_search`.
- `pauseTurbo` — `pause_area_search` handler.
- `resumeTurbo` — `resume_area_search` handler.
- `stopTurbo` — `stop_area_search` handler (async).
- `getTurboStatus` — `get_area_search_status` handler.
- `setSaveHandler` — DI hook called once by background to register direct-call save path.
- `setOnRunFinished` — DI hook (Forensic #5): background/index.js registers `stopKeepAlive('area-search')`, invoked by `finishTurbo` on EVERY run end.
- `setOnRunResumed` — DI hook (**R5-F5, 2026-08-19**): background/index.js registers `startKeepAlive('area-search')`, invoked by the eviction-recovery respawn (chi riprende un flusso arma il keepalive — pattern R2-F2; closes the F8 self-heal window). Test: `tests/run-r5-residuals-node.mjs`.

Test-only named exports (lines 3497, 3500): `_wakeObserversInTabs`, `_waitForDetailFetcherIdle`, `_collectDetailFetcherStats`; **`_closeOrphanWindows`** (AS-01, 2026-06-10 — exported for `tests/run-area-search-orphan-cleanup-as01-node.mjs`, NOT public API); **`extractEnhanced`** (M15, 2026-08-18 — exported for `tests/run-m15-crashed-cell-accounting-node.mjs`, NOT public API).

Default export (line 3504): same surface as object with method aliases `{start, pause, resume, stop, status, setSaveHandler, setOnRunFinished, setOnRunResumed}`.

Dispatcher actions handled (per inline comment lines 3471–3488):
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
- `consecutiveFailures: number` — window-CREATION failures (also synced with unified breaker).
- `consecutiveCaptchaHits: number` (S10-bis, 2026-08-19) — CAPTCHA-blocked cells, on a
  SEPARATE counter. The two signals are independent: "Chrome opened a window" says nothing
  about whether Google is serving an interstitial, so `reportSuccess()` must not clear
  CAPTCHA evidence. Sharing one counter (as S10 did) made the threshold unreachable —
  `reportSuccess()` runs once per batch that opened ≥1 window, before the next batch's
  audit loop, so with `parallelTabs ≤ 2` at most 2 hits could ever accumulate.
- `isCircuitOpen` (getter) → `isCircuitOpenForDomain(CAPTCHA_DOMAIN)`.
- `cooldownMs` (getter) → `getRemainingCooldown(CAPTCHA_DOMAIN)`.

### `checkForCaptcha(tabId)` — line 126
- **Async:** yes. Runs `chrome.scripting.executeScript` in page context.
- Detects 7 signals (HTML markers, `iframe[src*=recaptcha]`, `#captcha`, title). Returns boolean; internal try/catch → `false` on dead/closed tab.
- **Called by:** `_auditZeroResultCell` (S10, 2026-08-18) — pre-S10 this was dead code (defined, never invoked; the breaker only fed on window-CREATION failures, so an in-window CAPTCHA page ground empty cells with zero signal).

### `_tripBreaker()` — S10-bis (2026-08-19)
- Extracted from `reportFailure`: calls `recordCircuitFailure(CAPTCHA_DOMAIN, 'CAPTCHA')` and broadcasts `area_search_captcha_detected` with `{cooldownMs, resumeAt}` (B12-2 UI integration).
- **Called by:** `reportFailure` and `reportCaptchaHit` at their respective thresholds — both evidence channels keep identical downstream semantics.

### `reportFailure()`
- Increments `consecutiveFailures`. On `>=3`, `_tripBreaker()`.
- **Called by:** `createTabsWithRecovery` on tab-creation error.

### `reportCaptchaHit()` — S10-bis (2026-08-19)
- Increments `consecutiveCaptchaHits`. On `>=3`, `_tripBreaker()` — same threshold, same breaker, same broadcast as the creation-failure channel.
- **Called by:** `_auditZeroResultCell` on a confirmed in-window CAPTCHA.

### `reportCleanCell()` — S10-bis (2026-08-19)
- Resets `consecutiveCaptchaHits` only. A cell that actually returned businesses is the only real counter-evidence that the session is being served, which is what keeps the counter CONSECUTIVE.
- **Called by:** `runTurboV3` Step 5 when `businesses.length > 0`. A 0-result cell with no markers stays ambiguous and resets nothing.

### `reportSuccess()`
- Resets `consecutiveFailures` (NOT the captcha counter — S10-bis), calls `recordCircuitSuccess(CAPTCHA_DOMAIN)`.
- **Called by:** `createTabsWithRecovery` when `successCount > 0` after batch creation.

### `canProceed()`
- Reads `isCircuitOpenForDomain`. Reconciles BOTH local counters if the circuit recovered. Returns `!isOpen`.
- **Called by:** `createTabsWithRecovery` inside the per-search loop — controls retry-wait behavior.

### `getRemainingCooldown()` — line 190
- Delegates to unified breaker.
- **Called by:** `createTabsWithRecovery` (line 955) to decide sleep duration.

### `_auditZeroResultCell(tabId)` — S10 (2026-08-18), defined right after `CaptchaDetector` (~line 210)
- **Async:** yes. Internal helper — NOT public API; exported for `tests/run-s10-area-search-captcha-cell-audit-node.mjs`.
- Audits a cell whose extraction yielded **0 businesses** (ambiguous: legit empty rural cell vs Google "unusual traffic"/CAPTCHA interstitial) by calling `CaptchaDetector.checkForCaptcha(tabId)` on the still-open tab BEFORE `cleanupTabs` closes it.
- On confirmed hit: `console.warn` + `CaptchaDetector.reportFailure()` (existing breaker path) → returns `true`. No markers → `false` (no false positive on legit empty cells). Dead tab → `false` via checkForCaptcha's internal try/catch (flow preserved).
- **Called by:** `runTurboV3` Step 5, only when `businesses.length === 0` (zero cost on the happy path).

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
- **Called by:** module bootstrap (line 489) — fire-and-forget; on success and `isRunning && searches.length > 0`, schedules a `queueMicrotask` (guarded by `_runLoopActive`) that invokes `_onRunResumed('eviction_respawn')` (R5-F5 — keepalive re-arm hook, try/catch-guarded), then runs `_closeOrphanWindows('TURBO_STATE respawn')` then `runTurboV3()` (AS-01 — orphan sweep BEFORE relaunch).

### `resetTurboState()` — line 670
- Resets all `_turboInMemory` fields to defaults (including `batchesTrimmed=0`, M17-3). Calls `_schedulePersist()` once. Replaces `openTabs` with fresh `Set`.
- **Called by:** `startTurboV3`, `runTurboV3` on abort, `finishTurbo` (line 3542 — AFTER the AS-01 orphan sweep), `stopTurbo` (line 3462).

---

## B3-3 window-marker ledger

Defends `stopTurbo` emergency fallback from closing user-owned Maps tabs.

### `_getSessionMarker()` — line 546
- **Async, cached.** Returns `_sessionMarkerCache` if set. Otherwise reads `_SESSION_MARKER_KEY` from storage; if missing, generates `'gmp-' + base36rand + '-' + base36ts` and persists. On storage failure, returns in-memory `'gmp-mem-...'` fallback.

### `_trackWindow(windowId)` — line 580
- **Async.** Adds `{[windowId]: marker}` to `_TRACKED_WINDOWS_KEY`. Best-effort.
- **Called by:** `createTabsWithRecovery` (line 1045) immediately after `chrome.windows.create` success.

### `_untrackWindow(windowId)` — line 605
- **Async.** Removes window from ledger after successful close.
- **Called by:** `_forgetWindow` (AS-3).

### `_forgetWindow(windowId, tabId)` — after `_untrackWindow` (AS-3, ATP 2026-07-17)
- **Async.** Forgets a window from BOTH trackers — deletes `tabId` from the in-memory `TURBO_STATE.openTabs` Set (+ `_schedulePersist()`) AND `_untrackWindow(windowId)` (the marker ledger). `cleanupTabs` calls it ONLY on a CONFIRMED close (the `.then` branch). Pre-fix `cleanupTabs` untracked the ledger even on a real close-FAILURE (`.catch` → `_untrackWindow`), so a still-open window vanished from the ledger and `_closeOrphanWindows` could no longer sweep it (permanent orphan); it also never pruned `openTabs`, so the two trackers drifted. Now on failure NEITHER tracker is touched — the next lifecycle-boundary sweep retries the close and wipes the ledger unconditionally. Test: `tests/run-atp-low-lc4-as3-node.mjs`.

### `_getTrackedWindowIds()` — line 629
- **Async.** Returns array of windowIds whose stored marker matches current session marker. Defensive against stale-session entries.
- **Called by:** `_closeOrphanWindows` (line 3415) — the shared lifecycle sweep (AS-01) used by `stopTurbo`, the eviction-recovery respawn, and `finishTurbo`.

### `_closeOrphanWindows(label)` — line 3392 (**AS-01, 2026-06-10; exported for tests**)
- **Async.** Mutex-protected (`tabCleanupMutex.runExclusive`) **idempotent sweep** of all extension-created windows, extracted from `stopTurbo` so ALL lifecycle boundaries share it:
  - **STEP 1:** closes every `TURBO_STATE.openTabs` id via `chrome.tabs.remove` (per-id try/catch), clears the Set, explicit `_schedulePersist()` (B3-1 — Set mutation doesn't trigger the Proxy).
  - **STEP 2:** closes every B3-3 marker-tracked window via `chrome.windows.remove`, then wipes `_TRACKED_WINDOWS_KEY`. Empty ledger → logged no-op (the common case; never touches user tabs).
- **Params:** `label` — log prefix identifying the calling boundary. **Returns:** `Promise<void>`.
- **Called at ALL lifecycle boundaries:**
  - `stopTurbo` — label `'BGW-H3'` (line 3455), user-initiated stop (pre-existing behavior, now delegated);
  - eviction-recovery respawn — label `'TURBO_STATE respawn'` (line 500), BEFORE the `runTurboV3` relaunch (the interrupted batch's popups are by definition orphans — their owner loop died with the SW);
  - `finishTurbo` — label `'TURBO finalize'` (line 3189), BEFORE `resetTurboState()` wipes `openTabs` (which would lose the IDs forever — the pre-fix bug: popups leftover after natural completion could never be closed, not even by Stop).
- **Deliberate non-fix (documented in-code):** the interrupted batch is **REDONE, not skipped** — `currentBatch` only advances in the batch `finally`, and CID-keyed dedup makes the redo idempotent on data. A persisted "batch-in-progress skip" marker would trade correctness for speed on a rare event.
- Regression test: `tests/run-area-search-orphan-cleanup-as01-node.mjs`.

---

## Run-loop lifecycle sentinel (F-03)

### `_makeRunLoopSentinel()` — line 656
- **Pure.** Returns `{promise, signal()}` — Promise resolves when `signal()` is called.
- **Called by:** `runTurboV3` start. Awaited by `stopTurbo` (lines 3448–3451) to drain in-progress batch finally before tearing down state.

---

## Cities and validation

### `getCoords(city)` — line 3198
- **Async:** yes. **Side effects:** `fetch` to `nominatim.openstreetmap.org`; writes resolved `{lat,lon}` to `GEOCODE_CACHE` on success (no longer mutates `CITIES`).
- Fast paths: (1) `CITIES[lower]` hit; (2) `GEOCODE_CACHE` hit; (3) `"lat,lon"` string parse with range guard.
- Nominatim query: `&format=json&addressdetails=1&limit=10` (2026-05-28 — was `limit=1`); chooses via `selectGeocodeResult(data)` instead of blindly taking `data[0]`.
- Sends only `Accept-Language: en-US,en;q=0.9`. **AS-03 (2026-06-10):** the custom `User-Agent: GhostMapPro/9.0 (...)` header was removed — UA is a **forbidden header** for browser `fetch()`; Chrome silently dropped it and sent the browser UA anyway, so it only SIMULATED Nominatim-policy compliance. Real mitigation is the call pattern itself: single request per search start + the three fast paths above, concurrent starts blocked.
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
- **State mutations:** `TURBO_STATE.{isRunning, isPaused, currentBatch=0, batchesTrimmed=0 (M17-3), totalBatches, completedSearches=0, totalSearches, searches, startTime, stats, config}` via `Object.assign`. **`config` now also carries `centerLat`/`centerLon` (from `getCoords`) and `radiusKm`** (2026-05-28) so `runTurboV3` Step 5 can stamp each business for the export radius columns. Stored inside `config` (already a persisted object) rather than as new top-level keys — avoids a `_TURBO_SCHEMA_VERSION` bump and survives SW-eviction restore.
- **Calls:** `resetTurboState`, `validateAreaSearchConfig`, `getCoords`, `generateGrid`, `runTurboV3`.
- **Notes:** If validation throws, returns `{status:'error', message, errorType:'validation_failed'}`. Builds URLs of form `https://www.google.com/maps/search/{kw}/@{lat},{lon},14z` with 6-dp precision.
- **M17-2 (2026-08-19) — visible spacing clamp:** validation accepts `spacingKm >= SECURITY_LIMITS.MIN_SPACING_KM` (5), but the hex grid cannot honor anything below `GRID_OPTIMIZER.MIN_OPTIMAL_SPACING` (6.9 = `GOOGLE_EFFECTIVE_RADIUS_KM` 4 × √3). Pre-fix the raw value reached `generateGrid`, which raised it IN SILENCE — a user asking 5 km got 6.9 km cells with zero signal. Now `startTurboV3` computes `effectiveSpacingKm = max(spacingKm, MIN_OPTIMAL_SPACING)` BEFORE `generateGrid`; when it clamps, it console-warns and broadcasts `area_search_warning {type:'spacing_clamped', requestedKm, effectiveKm, message}` (generic `{message}` shape already rendered by the modal banner + sidepanel toast/Activity Feed). `generateGrid` keeps its internal `Math.max` as defense-in-depth for other callers. Test: `tests/run-m17-honesty-quartet-node.mjs` (M17-2).

### `pauseTurbo()` — line 3359
- **Sync.** **AS-02 (2026-06-10):** early-returns `{status:'idle'}` when `!TURBO_STATE.isRunning` (pre-fix: pausing at idle mutated `isPaused` and fired a spurious NaN-percent progress broadcast). Otherwise sets `TURBO_STATE.isPaused = true`, calls `broadcastProgress()`, returns `{status:'paused'}`. The only UI consumer (area-search-modal `handlePause`) ignores the response shape — the early-return is contract-safe.

### `resumeTurbo()` — line 3363
- **Sync.** Same AS-02 idle guard — returns `{status:'idle'}` when `!isRunning`; otherwise sets `isPaused = false`, `broadcastProgress()`, returns `{status:'resumed'}`.

### `stopTurbo()` — line 3440
- **Async:** yes.
- **Side effects:** sets `isRunning=false`; **awaits `_runLoopSentinel.promise`** if present (F-03); **delegates the mutex-protected sweep to `_closeOrphanWindows('BGW-H3')`** (AS-01 extraction — behavior identical to the pre-fix inline cleanup): (a) closes every tracked `openTabs` id via `chrome.tabs.remove`, (b) closes every marker-tracked window via `chrome.windows.remove` (B3-3 fallback — never closes user tabs), wipes `_TRACKED_WINDOWS_KEY`; calls `resetTurboState()`. *(The TimerRegistry `clearByOwner` drain was removed 2026-06-11 — FASE-1 PURGE: nothing ever registered under owner `'area-search'`, the bucket was always empty.)*
- **Returns:** `{status:'stopped', cleanedUp:true}`.

### `getTurboStatus()` — line 3465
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
     - **Step 5:** For each tab: `extractEnhanced(tab.id)` → push to `businessBatch`. Per-business: assigns `searchKeyword`, `searchLocation` (`"lat.4dp, lon.4dp"`), and (2026-05-28) the run's `searchCenterLat`/`searchCenterLon`/`searchRadiusKm` read once-per-batch from `TURBO_STATE.config` (stamped so the CSV export can compute the `Distance From Center (km)` / `Out Of Radius` columns — see `data-exporter.js#radiusColumns`). Flushes every `MESSAGE_LIMITS.MAX_BATCH_SIZE` items via `saveBatch` (100 ms inter-flush sleep). Catches per-tab errors without breaking the loop. **S10 (2026-08-18):** a tab with `businesses.length === 0` is audited via `_auditZeroResultCell(tab.id)` BEFORE cleanup — a confirmed CAPTCHA hit feeds the existing breaker (`CaptchaDetector.reportFailure`), skips the cell (`continue`), and after the loop the batch's `captchaCells` accumulate into `stats.cellsNotSearched` (Forensic #18 counter, B3-1 replacement write) + one fire-and-forget `area_search_warning` broadcast (`{type:'captcha_cells', cells, message}` — `{message}` shape already handled by sidepanel + modal). **M15 (2026-08-18):** three cell outcomes are now distinct: (1) results; (2) legit empty (`[]` — extraction ran, tab alive); (3) NOT searched — `extractEnhanced` returns `null` (tab crashed/closed → executeScript rejected, or injected result non-array → frame destroyed) or the per-cell flow throws (the `catch` now counts the cell instead of only logging). Outcome (3) increments a per-batch `crashedCells` counter — the `null` guard runs BEFORE the S10 zero-result audit, so a crashed cell is never also captcha-counted (single increment guaranteed). Post-loop, `crashedCells` accumulate into `stats.cellsNotSearched` (same Forensic #18 counter, B3-1 replacement write) + one `area_search_warning` (`{type:'crashed_cells', cells, message}`). `completedSearches += batch.length` in the `finally` is deliberately unchanged (S10 convention: progress totals intact, `cellsNotSearched` is the honesty overlay surfaced by `finishTurbo`).
     - Applies `_applyBatchStatsToTurbo`, resets `batchErrors` to 0 via replacement.
     - **Early-termination tracking:** yield comes from `_batchYield({dbCountBefore, dbCountAfter, batchSaved})`, where the counts are `dbInstance.countBusinesses()` sampled around the batch. That yield plus `batchStats.found` then go through `_yieldVerdict`, which returns both counters and a stop reason; the call site only assigns them and logs. `stop==='saturated'` sets `_finishReason='saturated'`, `stop==='empty'` sets `_finishReason='no_results'`. **YIELD-01 (2026-08-27):** the yield used to read `batchStats.saved` directly, which is structurally 0 — see `_batchYield`. **EMPTY-CELL-01 (2026-08-27):** zero-card batches used to count as saturation — see `_yieldVerdict`.
  5. **Catch block** (line 1769): Increments `stats.batchErrors`. If `>= MAX_CONSECUTIVE_BATCH_ERRORS`, sets `isRunning=false`, `resetTurboState()`, breaks.
  6. **Finally block** (line 1786): Snapshots `isStillRunning`. If `useDetailFetch`, awaits `_waitForDetailFetcherIdle(createdTabs, drainTimeoutMs || 15_000)`; logs result (clean / degraded / timeout). If `isStillRunning`, batch-replaces `stats.detailFetch` with aggregated counters (requested/succeeded/killSwitchTrips/tabsDiedDuringDrain/drainTimeouts) — B3-1 single-write pattern. **Cleanup**: `tabCleanupMutex.runExclusive(() => cleanupTabs(createdTabs))`. If `isStillRunning`, increments `completedSearches += batch.length` and `currentBatch++`. **Memory cleanup** (H-002): every 5 batches, slices off processed searches and resets `currentBatch=0`; **M17-3 (2026-08-19):** before the reset, the cursor value is accumulated into `TURBO_STATE.batchesTrimmed` so the progress display stays monotonic (see `broadcastProgress`). Calls `broadcastProgress()`. Sleeps `batchDelay` before next iteration.
  7. After loop: `await finishTurbo()`.
  8. Outer finally (line 1899): signals `_runLoopSentinel?.signal()`, nulls it.
- **State mutations:** all of `TURBO_STATE` (via Proxy + replacement patterns).
- **Called by:** `startTurboV3` (fire-and-forget); module-bootstrap eviction-recovery `.then()`; itself is not re-entrant.

### `finishTurbo()` — line 3542
- **Async:** yes (was sync pre-OBS-4).
- **Side effects:** sets `isRunning=false`; **SAVE-DLQ (2026-05-28):** before counting, runs a single-attempt budgeted `drainDeadLetter(b => dbInstance.saveBusinessFillHoles(b), {maxRecords:100, maxMs:3000})` (self-guarded — a drain failure never aborts completion) so records recovered from this/prior runs are reflected in the DB-truth total; then reads `pendingInQueue = getDeadLetterCount()`. **BUG-4 (2026-07-07):** the drain now fill-holes-merges (was `dbInstance.saveBusiness(b, {retry:false})`) so a frozen DLQ snapshot up to 14 days old never regresses fields later runs enriched onto the same URL. Calls `dbInstance.getAllBusinesses()` to reconcile dialog stats with DB-truth; instruments with `performance.now()` markers (OBS-5).
- **State mutations:** `TURBO_STATE.stats = {..., businessesFound: totalCount, withWebsite, withPhone, newBusinessesThisRun, duplicatesFound, failedSaveEvents, quotaFailures, dlqDropped, pendingInQueue, recoveredFromQueue}` — overwrites accumulators with DB truth (fixes Bugs G/H) while **preserving** the per-run failure counters so the dialog can surface save loss (no longer masked).
- **Broadcasts:** final `broadcastProgress()` then 150 ms sleep (race fix Finding I), then `chrome.runtime.sendMessage({action:'area_search_complete', payload:{duration, stats}})`.
- **AS-01 (2026-06-10):** after the completion broadcast and **BEFORE `resetTurboState()`**, awaits `_closeOrphanWindows('TURBO finalize')` (line 3189, self-guarded try/catch — a sweep failure never blocks finalize). Sweeps any leftover popups before `openTabs` is wiped, which would lose the IDs forever — the pre-fix bug: after a run finished on its own, orphans left by a mid-run eviction could never be closed, not even by Stop. No-op in the common case (per-batch `cleanupTabs` already closed and untracked everything).
- Then `resetTurboState()`.
- **Falls back gracefully** if DB query throws — preserves accumulators and still dispatches completion.

### `broadcastProgress()` — line 3012
- **Sync.** Computes `percent`, ETA = `(total-current)*avgTime`. **AS-02 (2026-06-10) idle guards:** `percent = total > 0 ? round(current/total*100) : 0` (pre-fix: `(current/0)*100` → `NaN`, serialized to `null` over sendMessage → UI showed "null%") and `elapsed = startTime ? Date.now() - startTime : 0` (pre-fix: `Date.now() - null` → epoch-sized elapsed). Both were reachable via pause/resume at idle.
- **Broadcasts:** `chrome.runtime.sendMessage({action:'area_search_progress', payload:{isRunning, isPaused, current, total, percent, currentBatch, totalBatches, elapsed (formatted), remaining (formatted), stats, turboMode:true}}).catch(()=>{})`.
- **M17-3 (2026-08-19) — monotonic batch display:** `currentBatch` in TURBO_STATE is the run-loop CURSOR into `searches`; the H-002 memory cleanup (every 5 batches) slices processed searches and resets the cursor to 0, which made the UI batch counter jump backwards (e.g. 5/20 → 0/15). The payload now reports `currentBatch + batchesTrimmed` and `totalBatches + batchesTrimmed` (`batchesTrimmed` accumulates the cursor value right before each cleanup reset; trims happen at exact batch boundaries, so remaining + trimmed == original total). The cleanup itself is unchanged. Test: `tests/run-m17-honesty-quartet-node.mjs` (M17-3).
- **Called by:** `pauseTurbo`, `resumeTurbo`, run-loop finally per batch, `finishTurbo`.

---

## Tab creation, cleanup, and recovery

### `createTabsWithRecovery(batch)` — line 937
- **Async:** yes. **Returns:** `{createdTabs:[{tab,search,windowId}], failedSearches:[{search,error}]}` (S9 2026-08-18: `session` field removed — it was acquired per cell and never read downstream).
- **Side effects:** `HumanBehavior.shuffle(batch)`; per item: checks `CaptchaDetector.canProceed()` (with `MAX_CIRCUIT_WAIT_ATTEMPTS=3` cap, broadcasts `area_search_warning` on cap reached, B12-1); applies `jitterCoordinate(0.0003)` to URL lat/lon; **`chrome.windows.create({url, type:'popup', width:600, height:400})`** raced against a 5 s timeout; pushes tab to `TURBO_STATE.openTabs` and calls `_schedulePersist()` (B3-1) plus `_trackWindow(windowId)` (B3-3); `humanDelay(100, 800)` between opens; `occasionalPause(0.15, 2000)` after each.
- **Abort logic:** If `failures/batchSize > 0.5` and `batchSize > 2`, calls `cleanupTabs(createdTabs)` and throws — propagates up to `runTurboV3`'s catch.
- **AS-2 (ATP 2026-07-17):** `windowPromise` is declared (`let … = null`) above the per-search `try`; when the 5 s race is lost (`WINDOW_CREATE_TIMEOUT`) the catch calls `_bindOrphanWindowCleanup(windowPromise)` — the raced `chrome.windows.create` can still resolve later, opening a popup that is never tracked (openTabs/ledger fill only on the race-win branch) and would survive `_closeOrphanWindows`. The exported helper attaches `then(w => w?.id && chrome.windows.remove(w.id))` with all failures swallowed (best-effort). Test: `tests/run-atp-medium-as1-as2-br2-br3-node.mjs`.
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

### `_batchYield({dbCountBefore, dbCountAfter, batchSaved})` — line 1837
- **YIELD-01 (2026-08-27).** Pure. Returns `max(0, dbCountAfter - dbCountBefore)` when both counts are finite, else falls back to `batchSaved`, else 0. An available count always wins over `batchSaved`.
- **Bug it fixes, measured on a real run against an empty profile:** the batch-save path logged `0 saved, 10 duplicates` on the FIRST batch of an empty IndexedDB, 19 batches running, while `[BUSINESS] Saved:` fired 132 times and the DB really grew. Every insert is performed by the per-card `business_found` path in `content/gmb/observer.js`; by the time the batch-save path runs the row already exists, so `batchStats.saved` is structurally 0. Feeding that into the saturation detector made `[OPTIMIZER] Low yield batch (0 new)` fire on every batch, so every run self-terminated with `_finishReason='saturated'` after `MAX_CONSECUTIVE_LOW_YIELD` batches regardless of real yield.
- **Blast radius before the fix:** on a province of 133 grid points × 8 keywords (~178 batches) a run stopped after 3, covering under 2% of the grid while the UI reported completion.
- **YIELD-01b (2026-08-27) — the sampling point, which the first fix got wrong.** `dbCountBefore` is sampled at **line 1993**, at the TOP of the batch iteration before `createTabsWithRecovery`, NOT at the "EXTRACT AND SAVE" step where it originally sat. By that step the tabs are created, loaded and scrolled and the content scripts have already written every card of the batch through `business_found`, so `before === after` and the yield read 0 on a batch that had really added ~60 rows. Measured on Bologna: `[OPTIMIZER] Low yield batch (0 new)` three times while the DB grew to 189, terminating at 18 searches of 1161 — **1.6% of the grid**, the same symptom YIELD-01 was supposed to have fixed.
- Exported for `tests/run-area-search-yield-counter-node.mjs` (real import, RED-on-revert verified). **The pure assertions on the helper all passed while YIELD-01b was live** — the helper was correct and the bug was in where its arguments came from — so that file now also carries source-order assertions pinning the sampling point ahead of tab creation. RED-on-revert on those: 11/13 with the sample moved back, 13/13 restored.
- **Still open, cosmetic:** `_applyBatchStatsToTurbo` continues to sum `batch.saved` into `stats.businessesFound`, so the in-flight UI counter still under-reports. The finalize path reconciles it with DB truth (OBS-4 bug G), so the final total is correct.

### `_yieldVerdict({found, newBusinesses, consecutiveLowYield, consecutiveEmpty})` — line 1870
- **EMPTY-CELL-01 (2026-08-27).** Pure. Takes the two early-termination counters in, hands them back, and names a stop reason (`null | 'saturated' | 'empty'`). `runTurboV3` only assigns the result — the branching lives here so it is testable.
- **Three outcomes, and the middle one is the point:** `found > 0` with yield `>= LOW_YIELD_THRESHOLD` resets both counters; `found > 0` with yield below it advances `consecutiveLowYield` (real saturation); `found === 0` advances `consecutiveEmpty` ONLY and leaves `consecutiveLowYield` untouched — a batch that surfaced no cards is empty terrain, evidence of neither saturation nor yield.
- **Bug it fixes, measured on the Rimini run AFTER YIELD-01:** the run stopped at 18 searches of 48 on three consecutive low-yield batches. The grid is hex-packed over a bounding circle, so a coastal province puts several cells in the Adriatic. Those zero-card batches fed the same counter as a genuinely exhausted cell and tripped `_finishReason='saturated'`. Ferrara and Ravenna are coastal too.
- **Why `MAX_CONSECUTIVE_EMPTY` exists:** making empty batches neutral removes the only bound on a systemically broken run (consent wall, network down, selector rot — every batch reports zero). The cap restores the bound with a **distinct** reason, `_finishReason='no_results'`: "the area is done" and "the engine is broken" must not share a log line.
- A sea cell mid-streak neither advances nor resets the low-yield streak — a saturating sweep interrupted by one empty cell is still a saturating sweep.
- Exported for `tests/run-area-search-yield-verdict-node.mjs` (real import, RED-on-revert verified empirically: 7/15 with the branch removed, 15/15 restored).

### `_applyBatchStatsToTurbo(stats, batch)` — line 1906
- **Pure-on-arg.** Mutates `stats` in place: `businessesFound += batch.saved`, `duplicatesFound += batch.duplicates`, `withWebsite += batch.websites`, `withPhone += batch.phones`. **SAVE-DLQ (2026-05-28):** also `failedSaveEvents += batch.errors`, `quotaFailures += batch.quotaFailures`, `dlqDropped += batch.dlqDropped` (additive failure-event counters; diagnostic — the authoritative "still lost" number is `pendingInQueue` read from the live DLQ at `finishTurbo`).
- **Notes (H-02):** counts unique-saved (not raw DOM-extracted). **Per-batch overcount of `withWebsite/withPhone` is intentional here** and corrected at `finishTurbo` by DB-truth reconciliation.
- Regression test: `tests/run-h02-stats-apply-node.mjs` (LAST-SYNCED 2026-05-28, includes a `failedSaveEvents` case).

### `_recordWakeOutcome(stats, woken, failedCount, totalTabs)` — line 1933
- **Pure-on-arg.** Initializes `stats.detailFetch` if absent (shape: `{requested, succeeded, killSwitchTrips, drainTimeouts, tabsDiedDuringDrain, tabsFailedWake}`).
- Broadcasts `area_search_warning` with `type:'high_wake_fail_rate'` when `failed/total > 0.30` (F-01b).
- Regression test: `tests/run-f01b-wake-outcome-node.mjs`.

---

## Extraction

### `extractEnhanced(tabId)` — line 1911
- **Async:** yes. **Returns:** `Array<businessObject>` | **`null`** (M15, 2026-08-18: `null` = extraction NEVER ran/completed — executeScript rejected because the tab crashed/was closed, or the injected result is non-array because the frame was destroyed mid-run; `[]` = extraction ran, legitimately zero businesses). Test-only export for `tests/run-m15-crashed-cell-accounting-node.mjs`.
- **Side effects:** `chrome.scripting.executeScript({target:{tabId}, func: <huge page-context IIFE>})`.
- Inside page context (lines 1916–2249), declares its own helpers (NOT imported):
  - `looksLikeDomain(str)` — line 1918. TLD upper bound raised to 24 (B5-6 fix for modern ICANN TLDs).
  - `isExcludedDomain(d)` — line 1939. Blocks google/facebook/booking/yelp/etc.
  - `extractWebsite(container, fullText)` — line 1951. 3-strategy fallback: `<a href>` → text-regex (Italian-first TLD patterns) → `data-value/data-url`.
  - `normalizePhone(phone)` — line 2115. **INTENTIONALLY DUPLICATED** from `lib/phone-normalizer.js` because page-context scripts can't import ES modules. Sync-tracked (last synced 2026-06-09, comment line 2113). Already-`+`-prefixed numbers pass through; Italian mobile (`3` + 9 digits) → `+39…`; **PHONE-01 (2026-06-09): Italian landline (`0[67]` + 8 digits) → `'+39 ' + areaCode + ' ' + subscriber`** (was incorrectly emitting `+33…` French-mobile — this scraper only ever sees Italian Maps data); German / Spanish / UK mobile country-code normalization; otherwise returns the original string.
  - `extractPhone(text)` — line 2057. Multi-pattern Italian +39 plus generic international. Filters by 9–15 digit count.
- **Main loop:** querySelectorAll `a[href*="/maps/place/"]`; dedups locally via `seenKey = url.split('?')[0]` (H-01 — payload uses **full url** so background's `getCanonicalDbKey` sees data-param `!1s`).
- Finds container via cascading selectors (`[role="article"]` / `div[jsaction*="mouseover"]` / `.Nv2PK` / `[jslog]` / 4× parentElement chain).
- Extracts: title (`.fontHeadlineSmall` / `[role="heading"]` / `.qBF1Pd` / `.NrDZNb` / `.fontTitleLarge` / aria-label fallback), rating (`.MW4etd` / `[aria-label*="stell"]`), reviews (`.UY7F9`), website, phone, category (`.W4Efsd` first segment), address (W4Efsd-anchor extraction — MCP-B fix, picks SHORTEST candidate row matching Italian street-prefix regex incl. `Viale|Vicolo|Via|Piazzetta|Piazzale|Piazza|Corso|Largo|Strada|Lungomare|Salita|Vico|Calata|Discesa|Traversa|Galleria|Riva`).
- Returns objects of shape `{googleMapsUrl, title, rating, reviews, phone, website, category, address, timestamp, emailScraped:false}`.
- Outer catch returns **`null`** (M15 — pre-fix it returned `[]`, making a crashed tab indistinguishable from a legit empty cell: the M15 invisible-coverage-hole bug). Non-array injected result also → `null`. Sole caller (Step 5 loop) routes `null` into `crashedCells` → `stats.cellsNotSearched`.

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
| **5. B3-3 window-marker ledger + AS-01 lifecycle sweep** | 517–649, 3368–3438 | `_getSessionMarker`, `_trackWindow`, `_untrackWindow`, `_getTrackedWindowIds`, `_closeOrphanWindows` |
| **6. Run-loop lifecycle sentinel (F-03)** | 652–665, 1653, 2007–2010, 3443–3451 | `_runLoopSentinel`, `_makeRunLoopSentinel` + sites |
| **7. Geocoding + input validation** | 687–911, 3198–3278 | `CITIES`, `GEOCODE_CACHE`, `SETTLEMENT_TYPES`, `MAX_AREA_SPAN_DEG`, `bboxSpanDeg`, `isUsableCenter`, `selectGeocodeResult`, `getCoords`, `validateAreaSearchConfig` |
| **8. Public dispatcher surface** | 932–1010, 3359–3465 | `startTurboV3`, `pauseTurbo`, `resumeTurbo`, `stopTurbo`, `getTurboStatus`, `setSaveHandler` |
| **9. Tab lifecycle (create, cleanup, recovery)** | 937–1148 | `createTabsWithRecovery`, `cleanupTabs` + `tabCleanupMutex` |
| **10. Save path (DI + message-passing fallback)** | 1162–1341 | `saveHandler` DI, `saveBatch`, `saveBatchViaMessages`, `splitIntoSafeBatches`, `estimateBusinessSize`, `estimateMessageSize` |
| **11. v9.11 detail-fetch mirror (wake + drain + stats apply)** | 1366–1558 | `_wakeObserversInTabs`, `_collectDetailFetcherStats`, `_waitForDetailFetcherIdle`, `_applyBatchStatsToTurbo`, `_recordWakeOutcome` |
| **12. Run-loop core** | 1560–1905 | `runTurboV3` (single monolithic async function — orchestrates 6 phases per batch) |
| **13. DOM extraction (page-context IIFE)** | 1911–2257 | `extractEnhanced` + inline `looksLikeDomain`, `isExcludedDomain`, `extractWebsite`, `normalizePhone` (duplicated from lib/phone-normalizer.js), `extractPhone` |
| **14. NSA scroll engine (page-context IIFE)** | 2263–2898 | `injectHumanScroll` + inline `StateMachine`, `MutationIntelligence`, `PositionIntelligence`, `CompletionDetector`, inner `HumanBehavior`, `Telemetry`, `smoothScroll`, `waitForContainer`, `startNSAScroll` |
| **15. Progress broadcast + completion (OBS-4 reconciliation + OBS-5 instrumentation + AS-01 finalize sweep + AS-02 idle guards)** | 3012–3196 | `broadcastProgress`, `finishTurbo` |
| **16. Grid math + utilities** | 3280–3354 | `generateGrid`, `destPoint`, `formatDuration`, `sleep` |

---

## Cross-cutting concerns

### Persistence touch points (chrome.storage.session)
| Key | Read sites | Write sites |
|---|---|---|
| `area_search.turbo_state` | `_restoreTurboState` (415) | `_doPersist` (333) |
| `area_search.session_marker` | `_getSessionMarker` (549) | `_getSessionMarker` (557) |
| `area_search.tracked_windows` | `_trackWindow` (584), `_untrackWindow` (608), `_getTrackedWindowIds` (632) | `_trackWindow` (589), `_untrackWindow` (613), `_closeOrphanWindows` (3428, removes — AS-01 shared sweep) |

### Timers and intervals
- **`_persistDebounceTimer`** (line 372): trailing-edge debounce timer (100 ms). Cleared in `_schedulePersist`. Persistence guarantee at process death is NOT provided — covered by leading-edge fire (BG-9).
- **Tab creation timeout** (line 1021): `setTimeout(...reject('WINDOW_CREATE_TIMEOUT'), 5000)` raced against `chrome.windows.create`. No explicit clear — settles on first race outcome.
- **Cleanup timeout** (line 1133): `setTimeout(...reject('CLEANUP_TIMEOUT'), timeoutMs=10000)` raced against `Promise.allSettled(cleanupPromises)`.
- **Scroll-completion polling** (line 1637): `await sleep(2000)` loop up to `scrollMaxWait=180_000`.
- **Detail-fetcher drain polling** (line 1489): `await sleep(500)` loop up to `timeoutMs` (default 15 s from `CONFIG.areaSearch.drainTimeoutMs`).
- **Run-loop batchDelay sleep** (line 1889): default 300 ms between batches.
- **Pause poll** (line 1575): `await sleep(500)` while `isPaused`.
- **`finishTurbo` race-fix sleep** (line 3542): `await new Promise(r => setTimeout(r, 150))` between final `broadcastProgress` and `area_search_complete`.
- **TimerRegistry cleanup**: REMOVED (FASE-1 PURGE 2026-06-11). The drain was theater — no module ever registered timers under owner `'area-search'`; this file relies on inline `setTimeout` handles cleared by `resetTurboState`.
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
| Line 3025 | `chrome.runtime.sendMessage` | `area_search_progress` broadcast. |
| Line 3174 | `chrome.runtime.sendMessage` | `area_search_complete` broadcast. |
| Line 3232 | `fetch` (nominatim.openstreetmap.org) | Geocoding fallback (AS-03: `Accept-Language` only — forbidden `User-Agent` header removed). |
| Line 3399 | `chrome.tabs.remove` | `_closeOrphanWindows` STEP 1: close tracked openTabs ids (AS-01 — shared by stopTurbo / respawn / finishTurbo). |
| Line 3420 | `chrome.windows.remove` | `_closeOrphanWindows` STEP 2: B3-3 marker-tracked fallback close. |
| Line 3428 | `chrome.storage.session.remove` | Wipe tracked-windows ledger post-cleanup. |

### Broadcasts (chrome.runtime.sendMessage out-going)
| Action | Site | Purpose |
|---|---|---|
| `area_search_captcha_detected` | line 162 | CAPTCHA cooldown notice to UI (B12-2). |
| `area_search_warning` (max-wait) | line 966 | Captcha-pause warning (B12-1). |
| `area_search_warning` (`type:'high_wake_fail_rate'`) | line 1547 | Silent-degradation alarm (F-01b). |
| `area_search_warning` (`type:'captcha_cells'`) | post-loop Step 5 | S10: N cells skipped as CAPTCHA interstitials this batch. |
| `area_search_warning` (`type:'crashed_cells'`) | post-loop Step 5 | M15: N cells NOT searched this batch (tab crashed/closed or extraction error). |
| `save_business_batch` | line 1232 | Persistence via background dispatcher (fallback when no `saveHandler`). |
| `area_search_progress` | line 3025 | Per-batch progress, called repeatedly. |
| `area_search_complete` | line 3174 | Final completion event (after OBS-4 race-fix sleep). |

All broadcasts use `.catch(()=>{})` to absorb the "Receiving end does not exist" error when UI is closed.

---

## Recent fixes referenced (grep-confirmed in file)

| Fix ID | Location(s) | Summary |
|---|---|---|
| **B3-1** | 269–501, 1041, 1568–1571, 1620–1624, 1740–1745, 1772–1773, 1828–1851, 3208 | TURBO_STATE eviction-safe persistence via Proxy + debounce; nested writes require clone-mutate-replace or explicit `_schedulePersist()`. |
| **B3-3** | 517–649, 1042–1045, 1107–1119, 3408–3436 | Window-marker ledger so the orphan sweep (`_closeOrphanWindows` STEP 2, ex-stopTurbo fallback) closes only OUR windows, never user-owned Maps tabs. |
| **BG-9** | 346–376 | Leading-edge + trailing-edge debounce on `_schedulePersist` (was trailing-only — eviction within 100 ms lost writes). Commit `fbdef8b`. |
| **C8** | 113, 145–193, 204 | Unified `CircuitBreaker` replaces ad-hoc CAPTCHA breaker. |
| **C-002 (TSM mutex)** | 514, 1963–1968, 3393 | `tabCleanupMutex` serializes run-loop finally and the AS-01 shared sweep (`_closeOrphanWindows`) used by stopTurbo / respawn / finishTurbo. |
| **F-01b** | 1537–1558, 1614–1625 | `_recordWakeOutcome` surfaces high observer-wake-failure rate via `area_search_warning`. |
| **F-02** | 1438–1444, 1464–1506, 1812–1823, 1844–1849 | Degraded-drain detection: distinguish dead tabs (mid-flight) from drain timeouts. |
| **F-03** | 652–665, 1653, 1894–1904, 1963–1970, 2007–2010, 3443–3451 | Run-loop lifecycle sentinel — `stopTurbo` awaits in-progress batch finally before resetting state. |
| **H-002** | 1869–1882 | Progressive memory cleanup every 5 batches. (The TimerRegistry `clearByOwner` half was removed 2026-06-11 — always-empty bucket.) |
| **H-01** | 2101–2121 | Local dedup key (`url.split('?')[0]`) decoupled from payload (full URL) so background's `getCanonicalDbKey` sees `!1s` data-param. |
| **H-02** | 1517–1522 | `_applyBatchStatsToTurbo` counts unique-saved, adds `duplicatesFound`. |
| **YIELD-01** (2026-08-27) | 1837–1841, `dbCountAfter` 2276, verdict 2286 | `_batchYield` feeds the saturation detector real DB growth instead of the structurally-zero `batchStats.saved`. Requires `lib/db.js countBusinesses()`. Gate: `tests/run-area-search-yield-counter-node.mjs`. |
| **YIELD-01b** (2026-08-27) | `dbCountBefore` **1993**, top of the batch loop | The sample must precede `createTabsWithRecovery` — at the extract-and-save step the batch's per-card writes have already landed, so growth reads 0 and the run still dies after three batches. Gate: source-order assertions in the same test file. |
| **EMPTY-CELL-01** (2026-08-27) | 1870–1896, `MAX_CONSECUTIVE_EMPTY` 328, call site 2275 | `_yieldVerdict` separates "no cards surfaced" (empty terrain, neutral) from "cards surfaced, none new" (real saturation), and bounds a broken run with the distinct reason `no_results`. Gate: `tests/run-area-search-yield-verdict-node.mjs`. |
| **BGW-H3** | 1124–1127, 3453–3455 | Race-safe tab cleanup using `openTabs` Set + mutex; the inline stopTurbo sweep moved into `_closeOrphanWindows` (AS-01), called with label `'BGW-H3'`. |
| **BGW-C1** | 2102–2114 | Architectural note: `normalizePhone` intentionally duplicated from `lib/phone-normalizer.js` (page-context can't import). |
| **PHONE-01** (2026-06-09) | 2113, 2134–2142 | Inline page-context `normalizePhone` 06/07 branch fixed: was `'+33' + cleaned.substring(1)` (French mobile), now `'+39 ' + areaCode + ' ' + subscriber` (Italian landline — Rome=06, 07). Sync-note comment bumped to `Last synced: 2026-06-09`. Mirrors the IT default in `lib/phone-normalizer.js`. |
| **B5-6** | 1928–1931 | `looksLikeDomain` TLD upper bound 6 → 24 (modern ICANN TLDs). |
| **MCP-B** | 2180–2229 | `extractEnhanced` address extraction now anchored on `.W4Efsd` rows; selects shortest matching candidate; expanded prefix list with regional Italian street types. |
| **B12-1** | 963–972 | UI listener for `area_search_warning` after max circuit-wait attempts. |
| **B12-2** | 155–168 | UI listener for `area_search_captcha_detected`. |
| **BUG-002** | 1781–1783 | `resetTurboState()` on consecutive-batch-error abort to prevent memory leak. |
| **BUG-008** | 1699–1700 | Switched extraction inner-batch size from hard-coded 20 to `MESSAGE_LIMITS.MAX_BATCH_SIZE`. |
| **BUG-021** | 48–50 | Removed unused `normalizePhone` import (lives only inline). |
| **BLOCK-9 / LOW-001** | 692–702 | `CITIES` lookup table doc + future-improvement note for dynamic geocoding. |
| **OBS-4** (commit `a1c1fd3`) | 33–39, 3043–3196 | `finishTurbo` reconciles dialog stats with DB-truth (`dbInstance.getAllBusinesses`); fixes Bugs G/H (overcount) and Finding I (UI/dialog race) via 150 ms post-broadcast sleep. |
| **OBS-5** (commit `8bfef01`) | 3077–3126 | Instrument `getAllBusinesses` latency in `finishTurbo` (per-phase `performance.now()` + first-record-size sampling). |
| **d4e0a79** | 3119–3146 | Strict outer-bound on tile filter in `generateGrid`. Includes failsafe to emit origin if all candidates rejected. |
| **2026-05-15 TLA revert** (commit `c2d44b0`) | 477–500 | `_restoreTurboState` converted from top-level `await` to fire-and-forget; eviction-recovery dispatched in `.then()`. Chrome MV3 SW rejects TLA (status code 3). |
| **v9.11** | 1343–1558, 1606–1625, 1793–1852 | Detail-fetch mirror: wake observer in each popup tab, drain in-flight detail fetches before closing tabs. Fixes Area Search ~22% phone coverage to mirror manual mode's ≥99%. |
| **v9.8+** (manifest-injected observer pipeline) | Cross-file context | This file no longer drives XHR scroll-capture; relies on observer + detail-fetcher injected by manifest. |
| **fix-area-search-wrong-center 01-01** (2026-05-28) | 703–842, 3198–3280, EXPORTS | Root Cause A: `getCoords` Nominatim query `limit=1`→`limit=10&addressdetails=1`; blind `data[0]` → pure rank-preserving `selectGeocodeResult` (settlement-preferring, rejects province/region centroids, 1.2° gate on non-settlements). `CITIES` now read-only; runtime geocodes cached in new `GEOCODE_CACHE` (Fix A-CF3, no more curated-table poisoning). `generateGrid` untouched. Lock: `tests/run-area-search-geocode-node.mjs`. |
| **AS-01** (2026-06-10) | 496–505, 3182–3192, 3368–3438, 3455, 3500 | New internal helper `_closeOrphanWindows(label)` — mutex-protected idempotent sweep of `openTabs` + the B3-3 marker ledger, extracted from `stopTurbo` and now called at ALL lifecycle boundaries: `stopTurbo` (`'BGW-H3'`), eviction-recovery respawn (`'TURBO_STATE respawn'`, BEFORE the `runTurboV3` relaunch), `finishTurbo` (`'TURBO finalize'`, BEFORE `resetTurboState()`). Exported for tests (`tests/run-area-search-orphan-cleanup-as01-node.mjs`). Deliberate non-fix: the interrupted batch is REDONE, not skipped — dedup makes it idempotent. |
| **AS-02** (2026-06-10) | 3012–3023, 3359–3366 | `broadcastProgress` idle guards: `percent` only when `total>0` (was `NaN` → "null%" in UI) and `elapsed` null-checks `startTime` (was epoch-sized). `pauseTurbo`/`resumeTurbo` early-return `{status:'idle'}` when `!isRunning` (no more spurious idle broadcasts; contract-safe — UI ignores response shape). |
| **AS-03** (2026-06-10) | 3232–3245 | Removed the forbidden custom `User-Agent` header on the Nominatim `fetch` — Chrome silently dropped it (compliance was simulated); `Accept-Language` retained. Real Nominatim-policy mitigation is the call pattern (one request per search start + allow-list/cache/coord fast paths). |
| **S10** (2026-08-18) | ~210–243 (helper), Step 5 extraction loop, post-loop stats block, EXPORTS | Cabled the dormant `CaptchaDetector.checkForCaptcha` (dead code since C8): new internal `_auditZeroResultCell(tabId)` runs it on every 0-result cell BEFORE `cleanupTabs`; confirmed hit → `reportFailure()` (existing breaker path, threshold 3 → circuit open + `area_search_captcha_detected`), cell skipped and counted in `stats.cellsNotSearched` (Forensic #18), one `area_search_warning` (`{type:'captcha_cells'}`) per affected batch. No check when results > 0; no markers → legit empty cell (no breaker feed); dead tab → safe `false`. Lock: `tests/run-s10-area-search-captcha-cell-audit-node.mjs`. |
| **M15** (2026-08-18) | `extractEnhanced` tail + outer catch, Step 5 loop (null guard + catch), post-loop `crashedCells` block, EXPORTS | Crashed-cell accounting: a cell whose tab crashed/closed (executeScript rejects), whose frame was destroyed mid-extraction (non-array injected result), or whose per-cell flow threw was counted as COMPLETED with 0 results (invisible coverage hole — never in `cellsNotSearched`, no user signal; a dead tab also passed the S10 audit as "legit empty" because `checkForCaptcha` returns `false` on it). Fix: `extractEnhanced` failure contract `null` (≠ `[]` legit empty); loop counts `crashedCells` (null guard BEFORE the S10 audit → no captcha double count; per-cell `catch` now counts instead of only logging) → `stats.cellsNotSearched` (Forensic #18, B3-1 write) + one `area_search_warning` (`{type:'crashed_cells'}`) per affected batch. `completedSearches` progress advance unchanged (S10 convention). Lock: `tests/run-m15-crashed-cell-accounting-node.mjs`. |
| **Census §5.11** (2026-08-19) | 346, 364, ~753 (resetTurboState) | Rimosso il campo fantasma email-counter dalle 3 inizializzazioni di `TURBO_STATE.stats`: inizializzato/resettato ma mai incrementato (`_applyBatchStatsToTurbo` non lo tocca — le email arrivano nella fase enrichment, non durante l'area search) e mai letto (il modal legge solo `withWebsite`/`withPhone`; il contatore email della sidepanel è l'aggregato DB di `lib/db.js getStats`, separato). Mirror aggiornato in `tests/run-area-search-turbo-state-persistence-node.mjs` (contratto LAST-SYNCED). §5.3 nota: la voce census su `checkForCaptcha` è SUPERSEDED — vivo da S10, call site pinnato. Pin: `tests/run-census-dead-code-node.mjs`. |

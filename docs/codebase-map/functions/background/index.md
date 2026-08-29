# background/index.js (3362 LOC)

> **Role:** Service Worker entry point for Ghost Map Pro. Hosts the central `chrome.runtime.onMessage` dispatcher (~30 actions), boots all singletons (DB, SessionPool, AutoScaler, SystemMonitor, JobQueue, Statistics), owns the email-scraping progress counters, brokers business-found / business-enrichment writes, and manages SW-lifetime concerns (keepalive alarm, suspend persistence, init gate, broadcast rate-limiter, phase-2 heartbeat), including BUG-2 execution-step context propagation.
> **Hotspot:** 37 commits / 3362 LOC. Most-modified file in repo.

## Module-level

### Imports
- `CONFIG` from `../lib/config.js` — central config (selectors, blacklist, rateLimits, db, isDevelopment).
- `initDB, saveBusiness, getBusiness, getBusinesses, getBusinessesForEmailScraping, getBusinessesWithoutWebsite, getFailedBusinesses, updateBusinessMerge, saveBusinessFillHoles, getStats, clearAllBusinesses, deleteBusiness, getOldEmailedBusinessIds, getOldBusinessIds` from `../lib/db.js` — IndexedDB CRUD. **BUG-4 (2026-07-07):** `updateBusiness` replaced by `updateBusinessMerge` (atomic merge for the retry-failed reset + invalid-URL back-fill); `saveBusinessFillHoles` added for the DLQ drain (fill-holes, not a full put of the frozen snapshot).
- `sitemapDiscovery` from `../lib/SitemapDiscovery.js` — imported but not directly used in this file (kept for side-effect / future reference).
- `buildInvalidUrlSkipUpdate, SKIPPED_INVALID_URL` from `../lib/businessUpdates.js` (**BUG-7, 2026-07-07**) — shared invalid-URL skip marker + patch builder used by `addJobsInBatches` (producer) and `getFailedBusinessesFromDB` (retry-count filter).
- `normalizeGoogleMapsUrl, getCanonicalDbKey` from `../lib/urlNormalizer.js` — URL canonicalisation for DB keys.
- `enrichmentRetryQueue` from `../lib/enrichmentRetryQueue.js` — race-window buffer for enrichment-before-found.
- `createBusinessFoundTelemetry` from `../lib/businessFoundGuards.js` — Chrome-free per-window counters for `business_found` received, writes, and channel timeouts.
- `enqueueDeadLetter, drainDeadLetter, getDeadLetterCount` from `../lib/saveDeadLetter.js` (SAVE-DLQ 2026-05-28) — durable recovery for save failures that survive `db.saveBusiness`'s retry.
- `syncToOpportuni` from `../lib/opportuni-auth.js` — optional cloud sync.
- `logger, retry, sleep, escapeCsv, getDomain` from `../lib/utils.js` — utilities.
- `JobQueue` from `./jobQueue.js` — class, instantiated as singleton `jobQueue`.
- `decideStartAction` from `./emailStartDecision.js` — pure, Chrome-free classifier for active, pending, paused, and circuit-open queue states used by the email start guard.
- `PerformanceMonitor` from `./PerformanceMonitor.js` — singleton `performanceMonitor`.
- `isValidScrapableUrl, scrapeEmailForBusiness as scrapeEmailForBusinessModule, fetchWebsiteHTML, parseHTMLInOffscreen as parseHTMLInOffscreenModule` from `./email-scraper-v2.js` — phase-2 worker functions; the email scraper accepts the optional execution context used by BUG-2.
- `exportData as exportDataModule, exportEmailsMarkdown as exportEmailsMarkdownModule, exportUrls as exportUrlsModule` from `./data-exporter.js` — export pipelines (wrapped at module bottom).
- `setupOffscreenDocument as setupOffscreenDocumentModule, ensureOffscreenReady as ensureOffscreenReadyModule` from `./offscreen-manager.js` — offscreen-doc lifecycle.
- `AreaSearch` default from `./area-search.js` — Tile-search controller (singleton class).
- `extractMissingWebsites, pauseWebsiteExtraction, resumeWebsiteExtraction, stopWebsiteExtraction, getWebsiteExtractionStatus` from `./website-extractor.js`.
- `ExportAPI, cleanupInvalidWebhooks, API_MESSAGE_TYPES` from `../lib/ExportAPI.js` — REST-style external API surface. **BUG-1 NEW-2 (commit `bbc5eab+`, 2026-05-27):** added `cleanupInvalidWebhooks` import for retroactive webhook re-validation at SW init (closes the gap where webhooks registered under the pre-fix `isPrivateOrSpecialAddr` remain armed in `chrome.storage.local` across SW evictions).
- `resetStatistics, getStatistics, setSessionPoolForStats, configureStatistics` from `../lib/Statistics.js` — telemetry singleton (LC-4, ATP 2026-07-17: `configureStatistics` is authoritative init).
- `resetSessionPool, initializeSessionPool, shutdownSessionPool` from `../lib/SessionPool.js`.
- `initializeSystemMonitor, stopSystemMonitor, getSystemMonitor, configureSystemMonitor` from `../lib/SystemMonitor.js` (LC-1, ATP 2026-07-17: `initializeSystemMonitor` routes through authoritative `configureSystemMonitor`).
- `getAutoScaler` from `../lib/AutoScaler.js`.
- `container` from `../lib/ServiceContainer.js` — DI registry.
- `validateMessageSender` from `./message-validator.js` — defense-in-depth M2-SEC1 origin check.
- `safeMerge`, `fillHolesPatch` from `../lib/sanitize.js` — prototype-pollution-safe merge (Step 03-03); `fillHolesPatch` is the SPARSE-patch de-dup back-fill fed to `db.updateBusinessMerge` by `handleBusinessFound` (BUG-4 inverse, 2026-07-07 — was `fillHolesMerge` + `saveBusiness`).
- `computeEnrichmentPatch` from `../lib/enrichmentMerge.js` — enrichment per-field merge policy, applied atomically inside `db.updateBusinessMerge` by `_doEnrichmentMerge` (BUG-4 inverse, 2026-07-07).
- `shutdownInfrastructure` from `../lib/infrastructure.js` — Step 03-04 coordinated shutdown.
- `{ circuitBreaker }` from `../lib/CircuitBreaker.js` — **named import of the frozen namespace** (DEBT-3, PR #74, 2026-05-27; previously `import * as circuitBreakerModule` in BUG-3 Step 1 PR #72 `8e814b5`; even earlier `stopCleanupTimer as stopCircuitBreakerTimer`). Post-DEBT-3 the symbol `circuitBreaker` is an `Object.freeze({...public functions...})` exported by `CircuitBreaker.js` (lines ~545–579); the raw state Map is renamed `_circuitBreakerStateMap`. The trap that BUG-3 Step 1 mitigated with a defensive warn is now structurally closed at the binding site. At line ~2781, passed directly: `circuitBreaker,` — shorthand property satisfies the `{ stopCleanupTimer }` contract without indirection.
- `createSessionState` from `../lib/swState.js` — chrome.storage.session-backed state cells.
- `installDevLogger` from `../lib/devLogger.js` — forwards SW console output to local dev server (dev-only).

### Constants & configuration
- `enrichmentTelemetry` (line 80) — `{hoursFound, hoursMissing, hoursDaysFoundSum}`. Mutable singleton, surfaced via `getEnrichmentTelemetry()`.
- `SUSPEND_BUDGET_MS = 4000` (line 2696) — Self-imposed budget for `onSuspend` shutdown race; 1s under Chrome's ~5s ceiling.
- `OFFSCREEN_TIMEOUT = 15000` (line 1866, function-scoped in `parseHTMLInOffscreen`) — Promise.race timeout.
- `BROADCAST_LIMITER` (line 2449) — Object with rate-limit + circuit-breaker state (`minIntervalMs:100`, `maxFailures:5`, `circuitCooldownMs:30000`).
- `PHASE2_HEARTBEAT_INTERVAL_MS = 2000` (line 2505).
- `BATCH_SIZE = 10` (line 1679, function-scoped in `addJobsInBatches`).
- `MAX_MESSAGE_SIZE = 64 * 1024` (line 2559, function-scoped in `broadcastMessage`).
- `SETTINGS_LIMITS` (line 604, module-level since M9) — clamp ranges (`maxConcurrent` 1-5, `rateLimit` 2-60, `timeout` 5-120) shared by BOTH trust boundaries via `clampSetting(name, raw)` (line 616): the `update_settings` handler AND `loadSettings` (storage read). `clampSetting` returns `null` for non-numeric raws (caller skips the field instead of writing NaN).

### Module-level state
- `jobQueue` (const, line 174) — `JobQueue` instance. Reset by `factoryReset` (`stop`+`clear`+`isPaused=false`).
- `performanceMonitor` (const, line 175) — `PerformanceMonitor` instance.
- `offscreenCreating` (let, line 209) — Tracking handle for offscreen-doc creation (declared but not assigned in this file post-refactor; offscreen-manager module owns it).
- `_emailProgressState` (const, line 219) — `createSessionState('email_progress.v1', {total,completed})` backing for SW-eviction-safe counters (BG-4).
- `_emailProgressPersistTimer` (let, line 220) — Debounce timer handle for persist.
- `_emailProgressRestored` (let, line 221) — One-shot restore guard.
- `totalEmailJobs` (let, line 259) — In-memory total of phase-2 jobs in current batch.
- `completedEmailJobs` (let, line 260) — In-memory completed count.
- `_activeBusinessNames` (const Map, line 278) — `url → name` of in-flight scrape workers (BG-5; replaced shared scalar overwritten by concurrent workers).
- `businessFoundTelemetry` (source `background/index.js:202`) — bounded, manually advanced 60-second telemetry; `businessFoundTelemetryInterval` ticks it at `background/index.js:208` and is cleared on suspend at `background/index.js:3332` before a final flush at `background/index.js:3333`.
- `currentBusinessName` (let, line 298) — Legacy alias kept for downstream readers of the string.
- `_initialized` (let, line 483) — Init-complete flag (B1-2).
- `_initializePromise` (let, line 484) — Promise tracked so `_waitForInit` can await.
- `_phase2HeartbeatId` (let, line 2504) — `setInterval` handle for UX-1 heartbeat.

### Listeners registered at load
- `self.addEventListener('error', ...)` (line 141) — Global SW error handler, special-cases `onUpdated` errors with diagnostics.
- `self.addEventListener('unhandledrejection', ...)` (line 162) — Global promise-rejection logger.
- `chrome.alarms?.onAlarm?.addListener(...)` (line 438) — B1-3: handles `'gmp-init-retry'` alarm to re-attempt `initialize()` after eviction-safe delay.
- `chrome.runtime?.onStartup?.addListener(...)` (line 452) — B1-4: pre-warm hook on browser launch (currently log-only).
- `chrome.runtime.onInstalled.addListener(...)` (line 615) — Disables navigation preload (perf warning suppression) and opens `ui/welcome.html` on install / logs version on update.
- `chrome.runtime.onMessage.addListener(...)` (line 657) — **Main dispatcher.** Wraps `handleMessage` with 25s timeout guard and double-send prevention (P0-002). Returns `true` to keep channel open.
- `chrome.alarms.onAlarm.addListener(...)` (line 3099) — Keepalive: on each `'keepalive'` tick calls `chrome.runtime.getPlatformInfo()` to reset SW idle timer (B1-1; documented pattern vs former undocumented self-ping). M11 self-heal: if `_initialized` and `!_isAnyFlowObservablyActive()`, clears holders + alarm — covers a flow that crashed without stop and post-eviction ghost alarms whose flows never resumed (gated on `_initialized` because the tick can fire before recovery rehydrates queue/turbo state).
- `chrome.runtime.onSuspend?.addListener?.(...)` (line 2697) — Graceful shutdown; races `shutdownInfrastructure` against `SUSPEND_BUDGET_MS`.

### Module-level side effects at load
- `installDevLogger('SW')` (line 110) — only if `CONFIG.isDevelopment`.
- `jobQueue.registerJobType('email_scrape', factory)` (line 194) — Registers typed persistable job factory that re-fetches business from DB by canonical key on restore (2026-05-15 fix replacing closure jobs). Factory guards, in order: missing `canonicalUrl` → warn + `null`; business deleted from DB → `null`; **M13 FIX (2026-08-18):** `fresh.emailScraped === true` → `null` — boot recovery (S7 ledger) could resurrect a job whose business was ALREADY enriched (job completed → SW evicted before the fire-and-forget unpersist landed, or a partially-completed batch) and re-scrape it for nothing; the fresh DB read is the truth, so the job becomes an immediate no-op with no fetch (return-null convention = counted `succeeded`, never retried — pinned by S8 Test 4). Also neutralizes the residual M12 window (duplicate that slipped in before dedup existed / stale snapshot). Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (Tests 9-11, real factory source extracted from this file).
- `_restoreEmailProgressOnce()` (line 265) — Fired at load to rehydrate progress counters from `chrome.storage.session`.
- `_initializePromise = initialize().then(...)` (line 520) — Boots all singletons; no top-level await (Chrome rejects MV3 SW with top-level await).
- `AreaSearch.setSaveHandler(handleBusinessBatch)` (line 530) — DI injection so AreaSearch can persist tiles via this module's batch path.

## Message dispatcher

`chrome.runtime.onMessage.addListener` → `handleMessage(message, sender)` (line 724).

Dispatch contract:
1. Destructures `{action}`, defaults `payload = message.payload || {}` (D.1 audit fix).
2. Runs `validateMessageSender(sender, action, chrome.runtime.id)` (M2-SEC1). Rejects on disallowed.
3. Init gate (B1-2): if `!_initialized` and action not `ping`/`heartbeat`, awaits `_waitForInit(10000)`. Returns `init_pending` on timeout.
4. `switch(action)` over ~30 cases. Default → `{error: 'Unknown action', status: 'error'}`.
5. Outer try/catch serialises errors → `{error, status:'error', action}`.

### Message action handlers

#### `ping`
- **Handler:** inline (line 760).
- **Sender expectations:** any context (health probe).
- **Payload:** none.
- **Validation:** sender validated; bypasses init gate.
- **Side effects:** none.
- **Response:** `{status:'alive', timestamp}`.

#### `heartbeat`
- **Handler:** inline (line 763).
- **Side effects:** none. Bypasses init gate.
- **Response:** `{status:'alive', type:'heartbeat', timestamp}`.

#### `business_found`
- **Handler:** `handleBusinessFound(payload)` (line 767 → 1358).
- **Sender:** content script (`content/gmb/observer.js`).
- **Payload:** business object with `googleMapsUrl`, `title`, `website`, …
- **Side effects:** IndexedDB `saveBusiness`; drains `enrichmentRetryQueue` for this key.
- **Response:** `{status:'saved'|'duplicate', id}`. Throws on save error.
- **BUG-4 sender/receiver contract:** the listener records receipt at `background/index.js:849`, records a channel timeout at `background/index.js:857`, and passes `onWrite` to `handleBusinessFound` at `background/index.js:962`. The window callback logs `received`, `writes`, and `timeouts` at `background/index.js:205`; it does not change message handling.
- The receiver implementation is `handleBusinessFound` at `background/index.js:1680`; it canonicalizes the key, preserves fill-holes updates, and drains `enrichmentRetryQueue` for enrichment that arrived first.

#### `business_enrichment`
- **Handler:** `handleBusinessEnrichment(payload)` (line 770 → 1439).
- **Sender:** `observer.js` (ISOLATED world) — two distinct producers post this same action: **R-DETAIL** (panel scrape, `_tryEnrichDetail`) and **R-DETAIL-FETCH** (network-fetch result handler).
- **Payload:** the union of the two producers' field sets — R-DETAIL sends `{placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes, reviewDistribution, phone, latitude?, longitude?}`; R-DETAIL-FETCH sends `{phone?, website?, address?, rating?, reviewCount?, hoursRaw?, hoursDaysFound?, latitude?, longitude?}`. **DEBT-CSV-1 RESOLVED (WIRE, 2026-06-11):** pre-fix the R-DETAIL-FETCH handler narrowed the detail-fetcher result to 4 fields and `reviewCount`/`hoursRaw`/`hoursDaysFound` died at the observer boundary; they are now forwarded and the merge branches below are live.
- **Side effects:** Merges fields into existing business via `_doEnrichmentMerge` → `updateBusinessMerge` (atomic, BUG-4 inverse); or enqueues into `enrichmentRetryQueue` if business not yet saved (race window).
- **Response:** `{status: 'enriched'|'queued'|'rejected'|'error', id?, error?}`.

#### `selector_telemetry`
- **Handler:** inline (case at ~line 864).
- **Sender:** content script (observer `_flushSelectorTelemetry`).
- **Payload:** `{batchId?: string, snapshot: Array<{signature, hits, attempts, ...}>}` (batchId since M8 2026-08-18).
- **Validation:** `Array.isArray(snapshot) && snapshot.length > 0`.
- **Side effects (M8 FIX 2026-08-18):** `getStatistics().ingestSelectorTelemetryBatch({batchId, snapshot})` — idempotent ingest: the sender retransmits the SAME batch verbatim until acked, so a lost ack must not double-count; Statistics dedups on `batchId` (in memory, same lifetime as the counters it protects — post-eviction re-ingest is recovery, not double count). Legacy fallback to `recordSelectorTelemetry(snapshot, {deltaMode:false})` if the ingest method is absent; payloads without `batchId` are recorded unconditionally (pre-M8 compat). Test: `tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs` (M8.*).
- **Response:** `{ok:true}` or `{ok:false, error}` (ok:true also for a deduped replay, so the sender clears its pending batch).

#### `save_business_batch`
- **Handler:** `handleBusinessBatch(payload.businesses)` (line 801 → 1553).
- **Sender:** area-search / content scripts.
- **Payload:** `{businesses: Array<businessObj>}`.
- **Side effects:** Iterates and calls `handleBusinessFound` per item.
- **Response:** `{saved, duplicates, errors, quotaFailures, dlqDropped}` (SAVE-DLQ 2026-05-28 added the last two).

#### `drain_save_dead_letter` (SAVE-DLQ 2026-05-28)
- **Handler:** inline (near the `retry_failed_businesses` case) → `drainDeadLetter(b => saveBusinessFillHoles(b))`. **BUG-4 (2026-07-07):** was `saveBusiness(b, {retry:false})` — a full put of the frozen DLQ snapshot (up to 14 days old) regressed fields later runs enriched onto that URL. `saveBusinessFillHoles` is a single-attempt atomic fill-holes merge (never regresses; inserts fresh when the row is absent).
- **Sender:** UI (manual "retry failed saves" affordance).
- **Side effects:** single-attempt, budgeted drain of the `chrome.storage.local` dead-letter queue; successfully re-saved records removed, still-failing kept.
- **Response:** `{drained, remaining, agedOut, examined}`.

#### `import_url_batch`
- **Handler:** `handleUrlImport(payload.urls)` (line 805 → 1287).
- **Sender:** UI (IO7).
- **Payload:** `{urls: string[]}`.
- **Side effects:** Maps URLs → synthetic business objects with deterministic FNV-1a hash key (BG-15); calls `handleBusinessBatch`.
- **Response:** `{success, saved, duplicates, errors}`.

#### `update_config` *(@deprecated 2026-05-07)*
- **Handler:** inline (line 812).
- **Payload:** `{settings?, config?: {selectors}}`.
- **Side effects:** **R2-F3 (2026-08-18)**: values now pass through `clampSetting()` (M9 single source of truth) — `jobQueue.maxConcurrent` clamped 1-5, `jobQueue.meanDelayMs = Math.floor(60000/rateLimit)` with rateLimit clamped 2-60, non-numeric values skipped (pre-fix: RAW assignment, NaN-able via `60000/'abc'`). `safeMerge(CONFIG.selectors, ...)` unchanged (M2-SEC2 prototype-pollution guard). Legacy path, reachable only via API/console; case deliberately NOT removed (dead-code census = step 23).
- **Response:** `{status:'updated', applied: {…effective clamped values, selectors:true} | false}` — **M10 FIX (2026-08-18)**: previously ended with a bare `break` → awaiting callers got `undefined`, indistinguishable from an evicted SW. **R2-F3**: `applied` is now truthful — the map of what actually landed, or `false` when nothing did (was hardcoded `true`). Tests: `tests/run-m9-m10-settings-clamp-boundaries-node.mjs`, `tests/run-r2-keepalive-backoff-resume-node.mjs`.

#### `start_email_scraping`
- **Handler:** `startEmailScraping()` (line 1959).
- **Side effects:** Reads `jobQueue.getStatus()` and classifies it with `decideStartAction`; active work returns `already_running`; an explicit pause or open circuit returns its distinct held status; an unpaused `pending > 0, active === 0` queue calls `jobQueue.forceRestartWorkers()` without querying businesses or re-queuing jobs; a fresh queue queries DB targets, sets up offscreen, starts keepalive/heartbeat, and queues jobs via `addJobsInBatches`.
- **Response:** `{status:'started'|'resumed'|'already_running'|'paused'|'circuit_open'|'resume_failed'|'no_targets', pending?, active?, count?, …}`.

#### `stop_email_scraping`
- **Handler:** `stopEmailScraping()` (line 834 → 1766).
- **Side effects:** `jobQueue.requestCancellation()` + `pause()`; stop keepalive + heartbeat.
- **Response:** `{status:'paused'}`.

#### `resume_email_scraping`
- **Handler:** inline (line 837).
- **Side effects:** `jobQueue.resume()`; **R2-F2 (2026-08-18)**: re-arms `startKeepAlive('email-scraping')` when the queue has work (`pending + active + backoff > 0`). Semantics: a user pause releases the keepalive BY DESIGN (M11 — parked queue lets the SW sleep; eviction during pause is safe because the persisted queue rehydrates + auto-resumes at the boot the user's next interaction causes), so the resume MUST re-arm it — pre-fix the resumed run proceeded with no eviction protection and died at the first 30s idle gap. On an empty queue nothing is armed (a spurious alarm would just be self-healed at the next tick). Test: `tests/run-r2-keepalive-backoff-resume-node.mjs`.
- **Response:** `{status:'resumed', pending, active}`.

#### `retry_failed_businesses`
- **Handler:** inline (line 849, P3-002 FIX).
- **Side effects:** Fetches `getFailedBusinesses`; resets `emailScraped=false, scrapeError=null` via `updateBusinessMerge(business.googleMapsUrl, {…}, business)` (BUG-4 — atomic merge, was `updateBusiness` full put of the snapshot); re-queues via `jobQueue.addTypedJob('email_scrape', ...)`; starts queue if idle. **M12 (2026-08-18):** a permanently-failed job released its canonicalUrl dedup key on exit, so this legitimate re-queue passes the queue's dedup; if the retry overlaps a RUNNING job for the same business, the enqueue is a logged no-op instead of a duplicate.
- **Response:** `{success:true, count}` or `{noFailed:true, message}` or `{success:false, error}`.

#### `export_data`
- **Handler:** `exportData()` (wrapper of `exportDataModule`, line 906/2113).
- **Response:** from data-exporter module (CSV blob/url).

#### `export_emails_markdown`
- **Handler:** `exportEmailsMarkdown()` (line 909/2120).

#### `export_urls` *(@deprecated 2026-05-07)*
- **Handler:** `exportUrls()` (line 914/2127).

#### `get_stats`
- **Handler:** `getStatsWithQueue()` (line 917 → 2134).
- **Response:** `{...dbStats, queue, active, queueStats}`.

#### `get_live_stats`
- **Handler:** inline (line 921).
- **Side effects:** `getStatistics().getStats()`.
- **Response:** Statistics snapshot or `{error}`.

#### `get_autoscaler_stats`
- **Handler:** inline (line 930).
- **Response:** `{autoscaler: getAutoScaler().getStats(), system: getSystemMonitor().getStatus()}`.

#### `update_settings`
- **Handler:** inline (line 942, P1-002).
- **Payload:** `message.settings = {maxConcurrent?, rateLimit?, timeout?}`.
- **Side effects:** Clamps each via shared `clampSetting()`/`SETTINGS_LIMITS` (module-level since M9); mutates `jobQueue.maxConcurrent`, `meanDelayMs`, `jitterStdDev`; `CONFIG.rateLimits.emailScraping.timeout`; drives `getAutoScaler().setConcurrency()` (Forensic #10). **M9 FIX (2026-08-18):** the trailing `await loadSettings()` was removed — it was mislabeled as persistence ("Also persist to storage", a lying comment) but actually re-read the legacy `userSettings` key and re-applied RAW values over the just-clamped ones, self-annulling the handler. Persistence is UI-side (`ghostMapSettings`, `ui/sidepanel.js` saveSettings). Test: `tests/run-m9-m10-settings-clamp-boundaries-node.mjs`.
- **Response:** `{status:'updated', applied:true}`.

#### `clear_data`
- **Handler:** `clearAllData()` (line 997 → 2154).
- **Response:** `{status:'cleared'}`.

#### `delete_business`
- **Handler:** inline (line 1000).
- **Payload:** `message.url: string`.
- **Side effects:** `deleteBusiness(url)`.
- **Response:** `{success, error?}`.

#### `delete_business_batch`
- **Handler:** inline (line 1015, UI-003).
- **Payload:** `message.urls: string[]`.
- **Side effects:** Loop `deleteBusiness` per URL.
- **Response:** `{success, deleted, errors, total}`.

#### `factory_reset`
- **Handler:** `factoryReset()` (line 1039 → 2240).
- **Side effects:** Stops queue; clears DB, chrome.storage.local/sync/session; deletes IndexedDB; resets Statistics/SessionPool/AutoScaler; clears SystemMonitor; re-initialises DB; broadcasts `reset_complete`.
- **Response:** `{status:'success'|'error', message?|error?}`.

#### `get_queue_status`
- **Handler:** inline (line 1044). Returns `jobQueue.getStatus()`.

#### `get_failed_jobs` *(@deprecated)*
- **Handler:** inline (line 1049). Returns `{failed, count}` from `jobQueue.getFailedJobs()`.

#### `retry_failed_jobs` *(@deprecated)*
- **Handler:** inline (line 1059). `jobQueue.retryFailedJobs()`.

#### `get_failed_businesses_count` *(@deprecated)*
- **Handler:** `getFailedBusinessesCount()` (line 1066 → 2201).
- **Response:** `{count, categories: {noEmail, cloudflare, timeout, error}}`.

#### `start_area_search`
- **Handler:** `AreaSearch.start(payload)` (line 1074).
- **Side effects:** `startKeepAlive('area-search')` armed ONLY after the start resolves with `status === 'started'` (AS-1, ATP 2026-07-17) — the three `startTurboV3` early-returns (already_running / validation_failed / location-not-found) never reach `finishTurbo→stopKeepAlive`, so arming first leaked a sticky 30 s alarm on every failed start.

#### `pause_area_search`
- **Handler:** `AreaSearch.pause()` (line 1079).

#### `resume_area_search`
- **Handler:** `AreaSearch.resume()` (line 1082).

#### `stop_area_search`
- **Handler:** `AreaSearch.stop()` (line 1085).
- **Side effects:** `stopKeepAlive()` first.

#### `get_area_search_status`
- **Handler:** `AreaSearch.status()` (line 1090).

#### `extract_missing_websites`
- **Handler:** `extractMissingWebsites()` from website-extractor module (line 1095).

#### `pause_website_extraction`
- **Handler:** `pauseWebsiteExtraction()` (line 1098). Async (B5-1: state in chrome.storage.session).

#### `resume_website_extraction`
- **Handler:** `resumeWebsiteExtraction()` (line 1102).

#### `stop_website_extraction` *(@deprecated)*
- **Handler:** `stopWebsiteExtraction()` (line 1107).

#### `get_website_extraction_status` *(@deprecated)*
- **Handler:** `getWebsiteExtractionStatus()` (line 1111).

#### `get_businesses_without_website` *(@deprecated)*
- **Handler:** inline (line 1116). Returns `{status, count, businesses}`.

#### `get_performance_stats` *(@deprecated)*
- **Handler:** inline (line 1126). Returns `{status, stats: performanceMonitor.getStats(), queue: jobQueue.getStatus()}`.

#### `get_failed_businesses` *(S11, 2026-08-18)*
- **Handler:** inline (immediately before `get_all_businesses`). Fetches `getBusinesses()` in the SW, filters with the SHARED predicate `categorizeFailure` (lib/failedCategories.js — moved verbatim from ui/failed-modal.js) and returns only the failed subset: `{status, businesses, count, total}` (`total` = whole-DB row count so the modal can distinguish "DB empty" from "no failures").
- **Consumer:** ui/failed-modal.js (both its load points: open + CSV export). Ends the pre-S11 pattern of the modal pulling the ENTIRE DB via `get_all_businesses`.
- **NOTE:** this is the DIAGNOSTIC set (what the user sees) — a sibling of the ACTIONABLE retry-set (lib/db.js `getFailedBusinesses`, used by `retry_failed_businesses`). Documented deltas in lib/failedCategories.js header; includes the S8 `circuit_open` rows as `'error'`.
- **Test:** `tests/run-s11-failed-modal-slim-payload-node.mjs`.

#### `get_all_businesses`
- **Handler:** inline. Returns `{status, businesses, count}` from `getBusinesses()`. **Since S11 it has NO remaining UI caller** (failed-modal was the last) — kept for compat/DevTools.

#### `get_old_emailed_business_ids`
- **Handler:** inline (line 1157, B10-3).
- **Payload:** `{daysAgo?: number}` (default 7).
- **Side effects:** `getOldEmailedBusinessIds(cutoffMs)` (cursor-based DB filter).
- **Response:** `{status, urls, count}`.

#### `get_old_business_ids`
- **Handler:** inline (line 1171). Same pattern, default 30 days.

#### `log_message`
- **Handler:** inline (line 1185). Ignored (returns `null`). UI-bound, not for SW.

#### Export-API actions (IO6)
Handled by single `case` block (lines 1192-1203) calling `ExportAPI.handleApiMessage(message, sender)`:
- `API_GET_BUSINESSES`
- `API_GET_BUSINESS`
- `API_GET_STATS`
- `API_EXPORT_JSON`
- `API_EXPORT_CSV`
- `API_EXPORT_MARKDOWN`
- `API_REGISTER_WEBHOOK`
- `API_UNREGISTER_WEBHOOK`
- `API_LIST_WEBHOOKS`
- `API_GET_VERSION`
- `API_HEALTH_CHECK`

#### `api_get_key`
- **Handler:** inline (line 1205). Returns `{success, apiKey}` from `ExportAPI.getOrCreateApiKey()`.

#### `api_regenerate_key`
- **Handler:** inline (line 1210). Returns `{success, apiKey}`.

#### `sync_to_opportuni`
- **Handler:** inline (line 1215).
- **Payload:** `{businesses?, snapshotId?, coverageComplete?}`.
- **Side effects:** Falls back to `getBusinesses()` slice(0,1000) sorted by timestamp desc if no batch; calls `syncToOpportuni(...)`.
- **Response:** `{success, batch_size, ...result}`.

#### `detail_fetcher_kill_switch`
- **Handler:** inline (line 1248, B2-4).
- **Payload:** `{tripped: boolean, consecutiveFails: number}`.
- **Side effects:** Log only; the runtime message itself auto-broadcasts to all listeners.
- **Response:** `{ok:true, status:'forwarded'}`.

## Functions

### `getEnrichmentTelemetry()` — line 85
- **Visibility:** exported.
- **Async:** no.
- **Returns:** shallow clone of `enrichmentTelemetry` object.
- **Side effects:** none.
- **Called by:** smoke-run/inspection tooling outside this file.

### `_schedulePersistEmailProgress()` — line 223
- **Visibility:** module-private.
- **Async:** no (schedules async setTimeout).
- **Side effects:** Debounced (200ms) write of `{total, completed}` to chrome.storage.session via `_emailProgressState.set(...)`.
- **Calls:** `_emailProgressState.set`.
- **Called by:** `setupQueueCallbacks` (onJobComplete), `startEmailScraping`, `factoryReset`.
- **Notes:** BG-4. Eviction-during-debounce loses one update — acceptable for display field.

### `_restoreEmailProgressOnce()` — line 242
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** void.
- **Side effects:** Reads `_emailProgressState`; mutates `totalEmailJobs`, `completedEmailJobs` if valid snapshot.
- **Called by:** module load (line 265).
- **Notes:** Idempotent via `_emailProgressRestored` guard.

### `_setCurrentBusinessName(url, name)` — line 279
- **Visibility:** module-private.
- **Side effects:** `_activeBusinessNames.set(url, name)`.
- **Called by:** `scrapeEmailForBusiness`.
- **Notes:** BG-5; no-op on falsy url.

### `_clearCurrentBusinessName(url)` — line 283
- **Visibility:** module-private.
- **Side effects:** `_activeBusinessNames.delete(url)`.
- **Called by:** `scrapeEmailForBusiness` (finally).

### `_currentBusinessNamesDisplay()` — line 287
- **Visibility:** module-private.
- **Returns:** string — formatted display ("", `"name"`, `"a + 1 more"`, `"a + N-1 more"`).
- **Called by:** `setupQueueCallbacks` (onJobComplete), `_emitPhase2Heartbeat`.

### `initialize()` — line 303
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** `initDB`, `loadSettings`, `initializeSessionPool` (DI register), `getStatistics` + `setSessionPoolForStats` (DI register), `initializeSystemMonitor`, `getAutoScaler`, `jobQueue.initialize`, auto-resume restored jobs, `setupQueueCallbacks`, container registers (jobQueue, performanceMonitor, autoScaler, systemMonitor).
- **Calls:** `loadSettings`, `setupQueueCallbacks`.
- **Called by:** module-load `_initializePromise = initialize()`; alarm `gmp-init-retry`.
- **Throws:** caught internally; on failure schedules `chrome.alarms.create('gmp-init-retry')` (B1-3) with `setTimeout` fallback.

### `_waitForInit(timeoutMs = 10000)` — line 494
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** `Promise<boolean>` — true if init completed in time.
- **Calls:** races `_initializePromise` against timeout.
- **Called by:** `handleMessage` init-gate.
- **Notes:** B1-2 defense-in-depth.

### `loadSettings()` — line 637
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** Reads `chrome.storage.local.get(['ghostMapSettings','userSettings'])` — `ghostMapSettings` is the key the UI actually persists (`ui/sidepanel.js` saveSettings, shape `{rateLimit,maxConcurrent,timeout}`); `userSettings` is a read-only legacy fallback (zero writers in the entire git history, kept because it costs one line and keeps the M9 clamp-at-load pins meaningful; `ghostMapSettings` always wins). Mutates `jobQueue.maxConcurrent / meanDelayMs / jitterStdDev`, drives `getAutoScaler().setConcurrency()` (Forensic #10), and applies `timeout` to `CONFIG.rateLimits.emailScraping.timeout` (mirrors the runtime boundary `update_settings`). **NEW-1 FIX (2026-08-18):** previously read ONLY the orphan `userSettings` key ⇒ no-op on every real install ⇒ user settings died at each SW eviction (~30s idle) until re-saved from the UI; `timeout` was additionally never applied at load. Test: `tests/run-new1-settings-key-node.mjs`. **M9 FIX (2026-08-18):** every value passes `clampSetting()` before entering memory — `rateLimit` was previously applied RAW (an out-of-range persisted value, e.g. 1000/min → 60ms mean delay, re-entered memory at every boot). Clamp-on-read, idempotent: storage stays raw by design (no write-on-load). Test: `tests/run-m9-m10-settings-clamp-boundaries-node.mjs`.
- **Called by:** `initialize` only (M9 removed the `update_settings` call site).

### `setupQueueCallbacks()` — line 563
- **Visibility:** module-private.
- **Side effects:** Assigns `jobQueue.onQueueEmpty`, `onJobComplete`, `onJobFailed`.
  - `onQueueEmpty`: stops keepalive + heartbeat; broadcasts `email_scraping_finished`.
  - `onJobComplete`: records retry success + perf duration; increments `completedEmailJobs`; persists; broadcasts `scraping_progress`.
  - `onJobFailed`: records perf failure + error. **S8 FIX (2026-08-18):** when the terminal error is `CIRCUIT_OPEN` (`CIRCUIT_OPEN_ERROR` from `lib/businessUpdates.js` — the email-scrape job exhausted all retries because the domain breaker never closed) and the job carries `params.canonicalUrl`, it fire-and-forgets `updateBusinessMerge(canonicalUrl, buildCircuitOpenFailureUpdate())`: the row is marked `emailScraped:true` + `scrapeError:'circuit_open'` (BUG-7/cloudflare honesty convention) → visible as `scrape_failed` in the export, listed in "Retry Failed", out of the automatic candidate set. Pre-fix the row stayed untouched (`emailScraped:false`) — an invisible permanent failure. Test: `tests/run-s8-circuit-open-retry-node.mjs` (Test 5).
- **Called by:** `initialize`.

### `handleMessage(message, sender)` — line 724
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** action-dependent response object.
- **Side effects:** see dispatcher table above.
- **Called by:** `chrome.runtime.onMessage` listener.
- **Throws:** caught, serialised → `{error, status:'error', action}`.

### `handleUrlImport(urls)` — line 1287
- **Visibility:** module-private.
- **Async:** yes.
- **Params:** `urls: string[]`.
- **Returns:** `{success, saved, duplicates, errors}` or `{success:false, error, ...}`.
- **Side effects:** Builds synthetic businesses with deterministic FNV-1a key (`import://<hostname>/<hash>`); delegates to `handleBusinessBatch`.
- **Notes:** BG-15 (deterministic hash replacing nondeterministic Date.now()+random).

### `handleBusinessFound(business)` — line 1358
- **Visibility:** module-private.
- **Async:** yes.
- **Params:** `business: {googleMapsUrl, title, website, ...}`.
- **Returns:** `{status:'saved'|'duplicate', merged?:true, id}`.
- **Side effects:** Canonicalises `googleMapsUrl` via `getCanonicalDbKey`; `getBusiness` (dedup decision); on duplicate → `updateBusinessMerge` (atomic fill-holes back-fill, BUG-4 inverse), on new → `saveBusiness`; drains `enrichmentRetryQueue.takeIfReady(dbKey)` → `_doEnrichmentMerge`. **BR-4 (ATP 2026-07-17):** `takeIfReady` drops the entry AND clears its retry timers before the merge; if the drain merge throws, the catch RE-ENQUEUES the payload (via the shared `_enrichmentRetryHandler`) so the timer retries still fire — a bare warn previously lost the enrichment permanently. The queue merges fields on same-key enqueue, so the re-enqueue is bounded (one drain re-enqueue per key; `_fireRetry` never re-enqueues, entry expires at `MAX_AGE_MS`).
- **Throws:** Re-throws save errors.
- **BUG-4 telemetry:** `handleBusinessFound` invokes the supplied `onWrite` callback only when the atomic fill-holes path writes a record; a duplicate with no new fields returns without a write. This distinguishes received traffic from actual IndexedDB writes per telemetry window.
- **Notes:** Auto-scrape on discovery disabled (Phase 4 commented out, lines 1402-1407).

### `handleBusinessEnrichment(payload)` — line 1439
- **Visibility:** module-private.
- **Async:** yes.
- **Params:** `payload: {googleMapsUrl, fields}`.
- **Returns:** `{status:'enriched'|'queued'|'rejected'|'error', id?, error?}`.
- **Side effects:** `getBusiness(dbKey)`; on miss tries `normalizeGoogleMapsUrl` legacy-shape fallback; on still-miss enqueues into `enrichmentRetryQueue`; on hit calls `_doEnrichmentMerge`.
- **Notes:** v9.10 race-window queue. TODO-2026-05-21 to remove legacy-shape fallback.

### `_doEnrichmentMerge(existing, fields, dbKey)` — line ~1611
- **Visibility:** module-private.
- **Async:** yes.
- **BUG-4 INVERSE FIX (2026-07-07):** was `merged = {...existing}` + inline per-field merge + `saveBusiness(merged)` — a read OUTSIDE the tx then a full put, which regressed `email`/`emailScraped`/`social`/`partitaIva` if the email-scraper wrote them into the DB between this enrichment's `getBusiness` snapshot and its put (the SAME data-loss class as BUG-4, opposite direction). Now: `await updateBusinessMerge(dbKey, current => computeEnrichmentPatch(current, fields), null)` — the per-field patch is computed against the CURRENT record INSIDE `updateBusinessMerge`'s single readwrite tx (atomic; retried on transient IDB errors). **W2 (ATP 2026-07-17):** the fallback is `null`, NOT `existing` — enrichment is pure hole-fill and must never resurrect a row deleted between the read and the merge tx (`db.js:1131` no-ops on a null base). `existing` is still the first param (used for the log line only). The `hoursFound`/`hoursDaysFoundSum` telemetry (depends only on incoming fields) stays here, outside the tx.
- **Merge policy moved to `lib/enrichmentMerge.js` `computeEnrichmentPatch(current, fields)`** — a pure, importable, unit-tested function returning the SPARSE patch for the 14+ enrichment fields (`placeId`, `description`, `claimStatus`, `lastUpdatedByOwner`, `reviewThemes`, `reviewDistribution`, `phone`, `address`, `website`, `latitude`, `longitude`, `rating`, `reviewCount`, `hoursRaw`, `hoursDaysFound`).
- **EXP-01 (2026-06-10) + DEBT-CSV-1 (2026-06-11) guards preserved in `computeEnrichmentPatch`:** `latitude`/`longitude` hole-fill with type+range validation (`typeof === 'number'`, `Number.isFinite`, `|lat| <= 90`, `|lng| <= 180`); `reviewCount`/`hoursDaysFound` numeric type-guards (page-forgeable MAIN-world bridge, `reviewCount` reaches the CSV Reviews cell unescaped); `reviewThemes` richer-wins (never shrink); `reviewDistribution` higher-total-wins. Tests: `tests/run-enrichment-coords-exp01-node.mjs`, `tests/run-debt-csv1-detail-fields-node.mjs`, `tests/run-fullput-race-bug4-node.mjs`.
- **Called by:** `handleBusinessFound` (drain), `handleBusinessEnrichment`, `enrichmentRetryQueue` callback.

### `handleBusinessBatch(businesses)` — line 1553
- **Visibility:** module-private (exported via `AreaSearch.setSaveHandler`).
- **Async:** yes.
- **Params:** `businesses: Array<businessObj>`.
- **Returns:** `{saved, duplicates, errors}`.
- **Calls:** `handleBusinessFound` per item.
- **Called by:** `save_business_batch` dispatcher case; `AreaSearch` via injected save handler; `handleUrlImport`.

### `startEmailScraping()` — line 1959
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** `{status:'started'|'resumed'|'already_running'|'paused'|'circuit_open'|'resume_failed'|'no_targets', pending?, active?, count?, message?, reason?, hint?}`.
- **Side effects:** Classifies `jobQueue.getStatus()` with the pure `decideStartAction` seam. For an unpaused queue with pending jobs and no active jobs, calls `jobQueue.forceRestartWorkers()` to re-enter the existing worker loop; it does not call `getBusinessesForEmailScraping()` or enqueue duplicates. Fresh starts keep the existing DB/offscreen/progress/keepalive path.
- **Notes:** **BUG-3 (2026-08-28):** the old `active > 0 || pending > 0` guard rejected a wedged `pending > 0, active === 0` queue. The new decision distinguishes real active work (`already_running`), explicit pause (`paused`), circuit hold (`circuit_open`), and worker recovery (`resumed`). Test: `tests/run-email-queue-restart-node.mjs`; S6 regression: `tests/run-s6-email-start-single-flight-node.mjs`.

### `addJobsInBatches(validTargets, invalidTargets)` — line 1678
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** `jobQueue.resetCancellation`; iterates in `BATCH_SIZE=10` chunks; calls `addEmailJob` per valid target; `updateBusinessMerge(business.googleMapsUrl, buildInvalidUrlSkipUpdate(), business)` for invalids (BUG-4 — atomic merge, was `updateBusiness` full put); broadcasts `queue_progress` and finally `queue_ready`; yields via `yieldToMainThread` between batches.
- **Notes:** M2-RACE1 cancellation-token checks between batches. **BUG-7 (2026-07-07):** the invalid-URL marker is now built by `buildInvalidUrlSkipUpdate()` (`lib/businessUpdates.js`) which stamps `{emailScraped:true, scrapedFrom:SKIPPED_INVALID_URL, scrapedAt:Date.now()}`. Pre-fix it was an inline `{emailScraped:true, scrapedFrom:'skipped_invalid_url'}` with NO `scrapedAt`, so the export showed the lie `no_email` with an empty "Scraped At" (a permanent masked empty). `emailScraped:true` still removes the row from `getBusinessesForEmailScraping`'s candidate set → no retry loop on a URL that can never succeed.

### `yieldToMainThread()` — line 1759
- **Visibility:** module-private.
- **Returns:** Promise resolved via `setTimeout(0)`.

### `stopEmailScraping()` — line 1766
- **Visibility:** module-private.
- **Async:** no.
- **Returns:** `{status:'paused'}`.
- **Side effects:** `jobQueue.requestCancellation`, `pause`; `stopKeepAlive`; `_stopPhase2Heartbeat`.

### `addEmailJob(business)` — line 1780
- **Visibility:** module-private.
- **Async:** no.
- **Side effects:** Prepends `https://` if missing; computes `canonicalUrl = getCanonicalDbKey(business.googleMapsUrl)`; `jobQueue.addTypedJob('email_scrape', {canonicalUrl, url}, {priority})`. **M12 (2026-08-18):** if a job for this `canonicalUrl` is already tracked by the queue (queue/active/backoff), `addTypedJob` is a logged no-op returning the existing job id — sequential double starts, `api_*` starts and retry-failed overlap no longer create duplicate jobs (see jobQueue.md).
- **Notes:** 2026-05-15 typed-persistable refactor (closure → typed job).

### `scrapeEmailForBusiness(business)` — line 1805
- **Visibility:** module-private (referenced from `email_scrape` factory line 205).
- **Async:** yes.
- **Side effects:** `_setCurrentBusinessName` (try) + `_clearCurrentBusinessName` (finally); calls `scrapeEmailForBusinessModule(business, name, parseWrapper)`.
- **Calls:** `_scrapeEmailForBusinessHandleResult`.

### `_scrapeEmailForBusinessHandleResult(result, business, url)` — line 1833
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** Broadcasts `email_found` if any emails.
- **Returns:** `result` unchanged.

### `parseHTMLInOffscreen(html, url)` — line 1856
- **Visibility:** module-private. Passed as `parseWrapper` into `scrapeEmailForBusinessModule`.
- **Async:** yes.
- **Side effects:** Ensures offscreen doc; `chrome.runtime.sendMessage({action:'parse_html', target:'offscreen', requestId, payload})`; races against 15s timeout; falls back to `parseHTMLDirect`.
- **Notes:** P1-001 (requestId correlation), BG-3 (timeout cleared in finally), PATCH #7 (15s timeout).

### `_stripIdentifierPrefix(email)` — line 1930 (NEW, BUG-4)
- **Visibility:** module-private helper.
- **Added by:** BUG-4 fix (PR #70, commit `40a9368`, 2026-05-27).
- **Purpose:** strip Italian CF (16-char letter+digit pattern) or P.IVA (11-digit) prefix accidentally fused with email local-part via DOM-text adjacency (e.g. `GVNRRT64P54A944Oinfo@architetto.it` → `info@architetto.it`).
- **Source-of-truth:** byte-identical copy of `lib/EmailExtractor.js:_stripIdentifierPrefix` (commit `3ce8b1d` OBS-3 fix). Comment block marks `LAST-SYNCED: 2026-05-26 with lib/EmailExtractor.js`.
- **Why duplicated (tactical):** `lib/EmailExtractor` is not portable to MV3 contexts that lack `chrome.*` (here: SW dispatcher). Strategic fix (import lib/EmailExtractor) tracked as **DEBT-1** in commit body.
- **Mirror sites (4 copies post-NEW-3):** identical helper in `offscreen/parser.js` (primary path, 99% of scrapes), `lib/EmailExtractor.js` (canonical), and `background/TabScraperFallback.js:extractEmailsFromDOM` (nested, NEW-3 PR #70 commit `52ed9a3`). Any future modification to one MUST be mirrored.
- **NEW-5 CI parity gate** (PR #76, 2026-05-27, `tests/run-strip-identifier-parity-ci.mjs`): extracts all 4 bodies via regex, eval-wraps, runs a 25-fixture grid against each. 100/100 parity checks GREEN; exits non-zero on drift. Wire into pre-commit / CI to prevent silent semantic divergence until DEBT-1 lands.

### `parseHTMLDirect(html, url)` — line 1936
- **Visibility:** module-private (fallback).
- **Async:** no.
- **Returns:** `{url, emails:string[], socialLinks:{facebook,instagram,twitter,linkedin}, italianTaxCodes:{partitaIva,codiceFiscale}, title:''}`.
- **Side effects:** none (pure parsing).
- **Notes:** FIX-003 (blacklist), FIX-004 (TLD cleaning, unicode prefix), FIX-005 (phone/text prefix), FIX-006 (TLD ordered LENGTH DESC), FIX-007 (multi-extension over-capture trim), BG-13 (extended TLD list), BLOCK-5/MED-001 (centralised CONFIG blacklist), Italian P.IVA + C.F. extraction (4 P.IVA patterns + 1 C.F. pattern). **BUG-4 (2026-05-27):** invokes `_stripIdentifierPrefix(clean)` at line 2013 (BEFORE the phone-prefix cleanup) to strip CF/P.IVA fused prefix from each extracted email — closes OBS-3 in the fallback path (was previously dead in production).

### `setupOffscreenDocument()` — line 2099
- **Visibility:** module-private wrapper.
- **Async:** yes. Delegates to `setupOffscreenDocumentModule()`.

### `ensureOffscreenReady()` — line 2106
- **Visibility:** module-private wrapper. Delegates to `ensureOffscreenReadyModule()`.

### `exportData()` — line 2113
- **Visibility:** module-private wrapper. Delegates to `exportDataModule()`.

### `exportEmailsMarkdown()` — line 2120
- **Visibility:** module-private wrapper. Delegates to `exportEmailsMarkdownModule()`.

### `exportUrls()` — line 2127
- **Visibility:** module-private wrapper. Delegates to `exportUrlsModule()`.

### `getStatsWithQueue()` — line 2134
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** `{...dbStats, queue, active, queueStats}`.

### `clearAllData()` — line 2154
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** `clearAllBusinesses()`; `jobQueue.clear()`.
- **Returns:** `{status:'cleared'}`.

### `getFailedBusinessesFromDB()` — line 2177
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** array of business rows where `emailScraped===true && !email && website && scrapedFrom!==SKIPPED_INVALID_URL`. **BUG-7 (2026-07-07):** the skip-marker literal is now the imported `SKIPPED_INVALID_URL` constant (`lib/businessUpdates.js`), same source of truth the producer stamps and the export reads. NOTE: this "Retry Failed **count**" path excludes skipped rows, but the "Retry Failed **action**" (`retry_failed_businesses` → `db.getFailedBusinesses()` in `lib/db.js`) does NOT filter them — a pre-existing inconsistency left untouched by BUG-7 (see the module's Flags / the BUG-7 residual note).

### `getFailedBusinessesCount()` — line 2201
- **Visibility:** module-private.
- **Async:** yes.
- **Returns:** `{count, categories}`.

### `categorizeFailures(businesses)` — line 2212
- **Visibility:** module-private.
- **Returns:** `{noEmail, cloudflare, timeout, error}` counts.

### `factoryReset()` — line 2240
- **Visibility:** module-private.
- **Async:** yes.
- **Side effects:** 8-step wipe (see `factory_reset` action above). Dynamic import `../lib/AutoScaler.js` for `resetAutoScaler`; dynamic import `../lib/utils.js` for `serializeError` on error path. Broadcasts `reset_complete`.
- **Notes:** C3-002 (await stop()), BUG-016, ARCH-002, P1-3.

### `deleteIndexedDB()` — line 2377
- **Visibility:** module-private.
- **Returns:** Promise (resolves when all `indexedDB.deleteDatabase` attempts settle or 1s timeout).
- **Side effects:** Attempts to delete a list of possible DB names (`GhostMapDB`, `GhostMapDB_Dev`, `GhostMapPro`, `ghost_map_pro`, `CONFIG.db?.name`, plus `AppDataStore_<dbId>` / `GhostMapDB_<dbId>` from `chrome.storage.local.dbId`).

### `BROADCAST_LIMITER.shouldSend(action)` — line 2458 (method)
- **Returns:** boolean.
- **Side effects:** Updates `lastSendTime` Map; checks/resets circuit breaker after cooldown.

### `BROADCAST_LIMITER.recordFailure()` — line 2479 (method)
- **Side effects:** Increments `consecutiveFailures`; opens circuit on threshold.

### `BROADCAST_LIMITER.recordSuccess()` — line 2488 (method)
- **Side effects:** Resets `consecutiveFailures = 0`.

### `_emitPhase2Heartbeat()` — line 2507
- **Visibility:** module-private.
- **Side effects:** Broadcasts `phase2_heartbeat` with `{processed, total, active, pending, failed, isPaused, circuitOpen, autoScalerConcurrency, activeNames, timestamp}`.

### `_startPhase2Heartbeat()` — line 2530
- **Visibility:** module-private.
- **Side effects:** Idempotent setInterval (`PHASE2_HEARTBEAT_INTERVAL_MS=2000`); also emits once immediately.

### `_stopPhase2Heartbeat()` — line 2537
- **Visibility:** module-private.
- **Side effects:** `clearInterval(_phase2HeartbeatId); _phase2HeartbeatId = null`.

### `broadcastMessage(message)` — line 2550
- **Visibility:** module-private.
- **Side effects:** Gate via `BROADCAST_LIMITER.shouldSend(action)`; checks `MAX_MESSAGE_SIZE=64KB` and truncates `payload.businesses` if too large; `chrome.runtime.sendMessage(message)`; classifies errors (benign no-listener, context-invalidated, message-too-large, unknown) and calls `recordSuccess`/`recordFailure`.
- **Notes:** ARCH-004, BUG-003. **M17-1 (2026-08-19):** truncation is no longer silent data loss — pre-fix, `payload.businesses` was halved ONCE with no in-band signal (and one halving did not guarantee the message fit). Now the halving loops until the message is ≤ 64KB and the payload is annotated with `truncated: true` + `totalCount` (real pre-truncation length) so the UI can react; `logger.warn` reports kept/total. Small payloads keep the exact same shape (annotation only on the truncation path); oversized payloads WITHOUT a `businesses` array keep the pre-fix behavior (error log, message sent as-is, Chrome-side failure classified in the catch). Test: `tests/run-m17-honesty-quartet-node.mjs` (M17-1).

### `_isAnyFlowObservablyActive()` — line 3032
- **Visibility:** module-private.
- **Returns:** `true` if any long flow is observably active from eviction-safe state: `jobQueue.getStatus()` (`active > 0`, or `pending > 0` when not user-paused, or circuit-halt with pending auto-restart via `jobQueue._stoppedByCircuit`, or — **R2-F1 (2026-08-18)** — `backoff > 0` when not user-paused: a job in a LIVE retry-backoff window is neither active nor pending, it exists only in a setTimeout closure that dies with the SW; pre-fix onQueueEmpty on the last-job-in-backoff cleared the alarm, the SW got evicted and the run stalled silently until the next UI open) or `AreaSearch.status().isRunning` (session-backed TURBO_STATE). Both reads try/catch-guarded — unreadable state counts as inactive (conservative, pre-init safe).
- **Notes:** M11 fix (2026-08-18) — keepalive lifetime is DERIVED from state, not counted: the `_keepAliveHolders` Set is in-memory and restarts empty after SW eviction while the alarm and the flows survive. Pinned by tests/run-m11-keepalive-derived-holders-node.mjs; the backoff clause by tests/run-r2-keepalive-backoff-resume-node.mjs. User-pause gate on backoff mirrors `pending`: `pause()` keeps the timers alive, so on a surviving SW the retry re-enters the parked `pending`; on an evicted SW the S7 ledger recovers it at the boot the user's resume necessarily causes.

### `startKeepAlive(holder)` — line 3055
- **Visibility:** module-private.
- **Side effects:** `_keepAliveHolders.add(holder)` (Set — double start of the same flow is idempotent); `chrome.alarms.create('keepalive', {delayInMinutes:0.5, periodInMinutes:0.5})`; immediate `chrome.runtime.getPlatformInfo()`.
- **Notes:** B1-1 fix; 0.5min minimum (Chrome clamp) made explicit. Forensic #5: holder-refcounted across email-scraping / area-search.

### `stopKeepAlive(holder)` — line 3071
- **Visibility:** module-private.
- **Side effects:** `_keepAliveHolders.delete(holder)`; `chrome.alarms.clear('keepalive')` ONLY when no holders remain AND `_isAnyFlowObservablyActive()` is false.
- **Notes:** M11 fix — post-eviction the holder Set restarts empty, so size 0 is not proof of idleness; the derived check keeps the alarm alive for the surviving flow (e.g. `stop_area_search` releases the holder BEFORE `AreaSearch.stop()` resolves — the final clear comes from the `onRunFinished` hook once `isRunning` is false).

### `stopKeepAliveAll()` — line 3090
- **Visibility:** module-private.
- **Side effects:** `_keepAliveHolders.clear()`; unconditional `chrome.alarms.clear('keepalive')`.
- **Notes:** Factory-reset teardown — intentionally ignores the derived-activity check.

## Cross-cutting concerns

### Persistence touch points

**IndexedDB (via lib/db.js helpers):**
- `saveBusiness` — in `handleBusinessFound` (new-record insert path only).
- `updateBusinessMerge` (function form) — `_doEnrichmentMerge` (`computeEnrichmentPatch`) and `handleBusinessFound` dedup back-fill (`fillHolesPatch`), both atomic (BUG-4 inverse).
- `updateBusinessMerge` (BUG-4) — in `retry_failed_businesses` handler, `addJobsInBatches` (invalid-URL marking). Atomic merge, replaced `updateBusiness` full put.
- `saveBusinessFillHoles` (BUG-4) — in the `drain_save_dead_letter` handler. Fill-holes merge for DLQ recovery, replaced `saveBusiness(b,{retry:false})`.
- `deleteBusiness` — in `delete_business`, `delete_business_batch` handlers.
- `clearAllBusinesses` — in `clearAllData`, `factoryReset`.
- `initDB` — in `initialize`, `factoryReset`.

**Direct `indexedDB.deleteDatabase`:**
- `deleteIndexedDB()` (line 2401) — tries multiple DB-name variants.

**chrome.storage.local:**
- `chrome.storage.local.get(['ghostMapSettings', 'userSettings'])` — `loadSettings` (line 637; NEW-1: `ghostMapSettings` is the real UI-written key, `userSettings` is a zero-writer legacy fallback).
- `chrome.storage.local.get('dbId', ...)` — `deleteIndexedDB` (line 2389).
- `chrome.storage.local.clear()` — `factoryReset` step 4 (line 2279).

**chrome.storage.sync:**
- `chrome.storage.sync.clear()` — `factoryReset` step 5 (line 2284).

**chrome.storage.session:**
- `chrome.storage.session.clear()` — `factoryReset` step 6 (line 2293).
- Via `_emailProgressState = createSessionState('email_progress.v1', ...)` — `_schedulePersistEmailProgress` writes; `_restoreEmailProgressOnce` reads.

### Init choreography

On SW wake (module load):
1. Defensive `chrome.tabs` check (line 128).
2. Global `error` + `unhandledrejection` listeners installed (lines 141, 162).
3. `jobQueue` + `performanceMonitor` instantiated (lines 174-175).
4. `jobQueue.registerJobType('email_scrape', factory)` (line 194) — registered BEFORE init, so restored jobs at `jobQueue.initialize()` can resolve their factory.
5. `_restoreEmailProgressOnce()` fired async (line 265) — TDZ-safe; restores `totalEmailJobs`/`completedEmailJobs` from session state.
6. Top-level listeners registered (B1-3 alarm, B1-4 onStartup, onInstalled, onMessage, alarms.onAlarm for keepalive, onSuspend) — at module load, before `initialize()` resolves.
7. `_initializePromise = initialize()` (line 520) — fire-and-forget; revert from earlier top-level-await form that broke MV3 SW registration.
8. Inside `initialize()`:
   - `initDB`
   - `loadSettings`
   - `initializeSessionPool(...)` → `container.register('sessionPool', ...)`
   - `getStatistics({logIntervalSecs:120})` + `setSessionPoolForStats(pool)` → `container.register('statistics', ...)`
   - `initializeSystemMonitor({snapshotIntervalMs:5000, memoryWarningRatio:0.8, memoryCriticalRatio:0.9, onWarning, onCritical})`
   - `getAutoScaler({minConcurrency:1, maxConcurrency:CONFIG.rateLimits.emailScraping.maxConcurrent||5, desiredConcurrency:3, successRateThresholdUp:0.85, successRateThresholdDown:0.6})`
   - `jobQueue.initialize({autoSaveIntervalMs:10000, loadFromStorage:true})` → returns `_restoredJobCount`.
   - If `_restoredJobCount > 0`: `jobQueue.start()` auto-resume (2026-05-15 fix) + `startKeepAlive('email-scraping')` (**R5-F6**, 2026-08-19 — chi riprende un flusso arma il keepalive, pattern R2-F2: after a BROWSER restart the persisted queue survives but the alarm does not; pre-fix the resumed run had no eviction protection and died at the first 30 s idle gap. Inside the try on purpose: if `start()` throws, no flow resumed and a fresh alarm would be a ghost).
   - `setupQueueCallbacks()`
   - `container.register` for jobQueue, performanceMonitor, autoScaler, systemMonitor.
9. `_initialized = true` set in `.then` of `_initializePromise`; failure logs error but doesn't reject (modulo must still load).
10. `AreaSearch.setSaveHandler(handleBusinessBatch)` (line 530) — sync DI injection AFTER `_initializePromise` fired-and-forgot.
11. On init failure: `chrome.alarms.create('gmp-init-retry', {delayInMinutes:0.5})` (B1-3) — eviction-safe retry alarm.

### Broadcast catalog

All via `broadcastMessage(...)` (line 2550, rate-limited + size-checked):
- `email_scraping_finished` — `{stats: jobQueue.getStatus()}` or `{count:0, message}` — onQueueEmpty / no-targets path in `startEmailScraping`.
- `scraping_progress` — `{current, total, currentItem}` — onJobComplete (per worker) + initial in `startEmailScraping`.
- `queue_progress` — `{queued, total, message}` — per-batch in `addJobsInBatches`.
- `queue_ready` — `{count, message}` — after all jobs queued.
- `email_found` — `{id, email, source}` — `_scrapeEmailForBusinessHandleResult`.
- `phase2_heartbeat` — `{processed, total, active, pending, failed, isPaused, circuitOpen, autoScalerConcurrency, activeNames, timestamp}` — `_emitPhase2Heartbeat` (every 2s during phase-2).
- `reset_complete` — `{timestamp}` — `factoryReset`.

Direct `chrome.runtime.sendMessage` (NOT via broadcastMessage):
- `parseHTMLInOffscreen` (line 1880) — `{action:'parse_html', target:'offscreen', requestId, payload:{html, url}}` — request to offscreen doc, awaited.

## Recent fixes referenced

- **P0-002** (line 658, 661) — Timeout guard on onMessage to prevent double-send / closed-channel sendResponse. 25s timeout returns `{status:'timeout'}`.
- **P1-001** (line 1870, 1897) — Unique `requestId` for parseHTML offscreen correlation; rejects misattributed responses.
- **P1-002** — `update_settings` validation/clamping (`SETTINGS_LIMITS`), since M9 shared with `loadSettings` via module-level `clampSetting()`.
- **M9+M10** (2026-08-18) — settings clamp at both trust boundaries + `update_config` conventional response (was `undefined`). Test: `tests/run-m9-m10-settings-clamp-boundaries-node.mjs`.
- **R5-F5/F6 (peer review residuals, 2026-08-19)** — keepalive re-arm on every flow-resume path: **R5-F6** `initialize()`'s auto-resume arms `startKeepAlive('email-scraping')` (see boot sequence); **R5-F5** new wiring `AreaSearch.setOnRunResumed(() => startKeepAlive('area-search'))` next to the `setOnRunFinished` wiring — the TURBO eviction-respawn (area-search.js) invokes it, normally an idempotent overwrite of the surviving persisted alarm, but the lifesaver in the **F8 window** (keepalive tick self-heal firing with `_initialized=true` while the TURBO restore — fire-and-forget, NOT sequenced with `initialize()` — is still pending: the blind derivation sees no active flow and clears the alarm right before the respawn). F8 needs no further fix: the jobQueue side is restored INSIDE `initialize()` (before `_initialized=true`, covered by the tick gate), and the area-search side is closed by this re-arm. Test: `tests/run-r5-residuals-node.mjs`.
- **R2 (review of M11/M9/M10, 2026-08-18)** — three confirmed review findings: **R2-F1** `_isAnyFlowObservablyActive()` now counts live retry-backoff windows (`getStatus().backoff`, new additive field) so onQueueEmpty/self-heal can't kill the keepalive under a pending retry timer; **R2-F2** `resume_email_scraping` re-arms the keepalive after a user pause; **R2-F3** `update_config` clamps via `clampSetting()` and reports the truthfully-applied fields. Test: `tests/run-r2-keepalive-backoff-resume-node.mjs`.
- **P1-3** (line 2364) — `serializeError` from utils for factory-reset error response (preserves stack in dev).
- **P3-002** (line 21, 848-904) — Retry-failed-businesses handler using `getFailedBusinesses` from DB.
- **D.1 audit** (line 736) — `payload = message.payload || {}` defensive default.
- **R-DETAIL** (line 770, 1418-1481) — Detail-panel enrichment merge (6+ CSV-only fields), list-first model.
- **R10** (line 779-799) — Selector telemetry ingest from content scripts (TIER A).
- **B1-1** (lines 2620-2655) — Keepalive alarm clamping (0.5min minimum, `delayInMinutes` first-fire race fix), platform-info instead of self-ping hack.
- **B1-2** (lines 458-527, 745-756) — Init gate via `_waitForInit`; revert of top-level await (MV3 SW disallows it).
- **B1-3** (lines 420-444) — chrome.alarms-driven init retry that survives SW eviction.
- **B1-4** (line 446-456) — `chrome.runtime.onStartup` pre-warm hook.
- **B2-4** (line 1241-1257) — `detail_fetcher_kill_switch` forwarding from observer/main-world.
- **B4-1** (line 333-339) — Statistics container wiring after SessionPool.
- **B5-1** (line 1099) — `pauseWebsiteExtraction` now async (state in chrome.storage.session).
- **B6-1 / BG-7 / B6-3** (lines 372-404) — JobQueue persistence + 10s autosave + auto-resume after eviction.
- **B10-3** (lines 1151-1183, plus import line 27) — Server-side filter for old-businesses cleanup (`getOldEmailedBusinessIds`, `getOldBusinessIds`).
- **B11-6 #3** (line 322-329) — SessionPool `autoPersistIntervalMs: 30000` (was 60000) to tighten eviction loss window.
- **B12-3** (line 890-898) — Removed orphan `email_scraping_started` broadcast (no listener).
- **BG-3** (lines 1872-1921) — `parseHTMLInOffscreen` clears racing timeout via `finally{clearTimeout}` (was leaking 100s of 15s timers).
- **BG-4** (lines 211-265, 587, 1623, 2304) — `_emailProgressState` SW-eviction-safe email-progress counters.
- **BG-5** (lines 267-298, 1806-1828) — `_activeBusinessNames` Map (replaced shared scalar overwritten by concurrent workers).
- **BG-6** (lines 2676-2737) — `onSuspend` shutdown race against 4s budget (Chrome doesn't await async listener).
- **BG-13** (line 1948-1961) — Extended `validTLDs` list in `parseHTMLDirect`.
- **BG-15** (lines 1295-1339) — Deterministic FNV-1a URL hash for synthetic import keys (replaced nondeterministic Date.now()+random).
- **BUG-003** (line 2546, 2558-2598) — `broadcastMessage` size check (64KB) + error classification. **M17-1 (2026-08-19):** truncation now loops until fit and flags the payload (`truncated: true` + `totalCount`).
- **BUG-016** (lines 71-75, 2306-2319) — Factory-reset resets Statistics + SessionPool + AutoScaler singletons.
- **C3-002** (line 2244-2262) — `factoryReset` awaits `jobQueue.stop()`.
- **ARCH-002** (lines 2321-2339) — Factory-reset resets AutoScaler + clears SystemMonitor history.
- **ARCH-004** (lines 2445-2491, 2551-2556) — `BROADCAST_LIMITER` rate-limit + circuit breaker.
- **M2-SEC1** (line 738-743) — `validateMessageSender` defense-in-depth sender origin check.
- **M2-SEC2 / Step 03-03** (line 95-96, 825-828) — `safeMerge` for `CONFIG.selectors` to prevent prototype pollution.
- **M2-RACE1** (lines 1681-1692, 1720-1724, 1767) — Cancellation token between batch-add iterations.
- **M8-CONFLICT** (lines 311-369) — Centralised authoritative SessionPool + AutoScaler configs (single source of truth).
- **UX-1** (lines 2493-2542, 1655, 1771) — Phase-2 progress heartbeat (2s interval) to prevent UI "stalled" perception.
- **UI-003** (line 1015-1037) — `delete_business_batch` to reduce O(n) IPC calls.
- **BLOCK-5 / MED-001** (line 1939) — Centralised `CONFIG.extraction.email.blacklist` in `parseHTMLDirect`.
- **FIX-002** (lines 1854-1864) — `setupOffscreenDocument` before `chrome.runtime.sendMessage` in offscreen path.
- **FIX-003/004/005/006/007** (lines 1979-2000) — Email-cleaning rules in `parseHTMLDirect` (blacklist, unicode prefix, phone prefix, TLD ordering, multi-extension trim).
- **AUDIT FIX #2/#4/#6/#10** — Offscreen target routing; keepalive interval; URL normalisation in `business_found`; `get_failed_jobs` exposure.
- **PHASE 3 FIX #24** (lines 211, 585-599, 1779) — Progress tracking + per-job business-name metadata.
- **PHASE 4 FIX** (lines 1399-1407) — Auto-scrape-on-discovery commented out (Batch Mode requirement).
- **PATCH #7** (line 1866, 1887) — 15s offscreen-parse timeout.
- **v9.10** (lines 1359-1397, 1444-1474) — Canonical DB key via single `getCanonicalDbKey` helper; race-window retry queue for enrichment-before-found.
- **v9.12 Wave 1 / 1.1** (lines 76-87, 1525-1542) — Enrichment telemetry + `reviewCount`/`hoursRaw`/`hoursDaysFound` merge. The merge half was dead code until **DEBT-CSV-1 WIRE (2026-06-11)**: the observer now forwards the 3 fields, the merge + telemetry are live, numerics type-validated. See `FINDINGS.md Appendix D (DEBT-CSV-1, resolved)`.
- **BUG-4 (2026-08-28):** sender-side identity+content dedupe is owned by `content/gmb/index.js:14`, `:22`, `:308`; this receiver keeps progressive fill-holes updates and the `enrichmentRetryQueue` race-window path intact. `createBusinessFoundTelemetry` (`background/index.js:202`) reports per-window received/writes/timeouts without timers inside the pure seam.
- **TODO-2026-05-21** (line 1451) — Remove legacy-shape fallback after 2 weeks clean logs.
- **EXP-01** (2026-06-10, lines 1575-1587) — `_doEnrichmentMerge` fill-holes merges `latitude`/`longitude` from enrichment fields with type+range validation (number, finite, `|lat|<=90`, `|lng|<=180`); never overwrites existing coords. Pre-fix coords never merged → only ~21% of rows (JSPB state catalog) had them and the export radius filter ran fail-open on the rest.
- **Census §5.6 / §5.8 / §5.5 (2026-08-19)** — (a) rimosso lo shadow morto `let offscreenCreating = null` (~L247, mai usato; il lock single-flight reale è in `offscreen-manager.js`); (b) rimosso l'import alias `parseHTMLInOffscreen as parseHTMLInOffscreenModule` da esv2 (mai chiamato — il parser runtime è la funzione LOCALE `parseHTMLInOffscreen`, 15s + requestId, invariata); (c) i 13 handler senza mittente UI sono KEPT come superficie API/console deliberata (decisione prodotto pendente): i 9 `@deprecated 2026-05-07` esistenti + 4 annotati ora (`drain_save_dead_letter`, `api_get_key`, `api_regenerate_key` come `@api-surface`; `get_all_businesses` come `@deprecated 2026-08-19`). Pin: `tests/run-census-dead-code-node.mjs`.
## BUG-2 execution context

- The typed `email_scrape` registry factory (lines 219-244) accepts the queue's execution context, marks the business-load step, reloads the current record, and passes the context into the local scraper wrapper.
- `scrapeEmailForBusiness(business, executionContext)` (lines 2226-2250) forwards the context to the module scraper and marks result handling while preserving its cleanup `finally` path.

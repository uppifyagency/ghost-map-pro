# RAW AGENT REPORT — BACKGROUND SERVICE WORKER CORE (agent 1/7, completed 2026-06-10)

> Forensic review subsystem report. Source of truth: code read directly. **[V]** = verified by reading current code (file:line), **[S]** = suspected / needs runtime confirmation. Baseline docs were used to orient and then re-verified — most line numbers in those docs are stale; all line refs below are against current code (HEAD 5c59407).

---

# FORENSIC REVIEW — BACKGROUND SERVICE WORKER CORE
**Ghost Map Pro (Chrome MV3)** · subsystem: `background/` SW core · READ-ONLY analysis

---

## A. MACRO — subsystem role, message flow, lifecycle

**Role.** This is the orchestration brain of the extension. `sw.js` (2 LOC) is the manifest entry (`background/sw.js` registered as `type:module` service worker, verified in manifest.json) and does nothing but `import './index.js'`. `index.js` is the single `chrome.runtime.onMessage` dispatcher, boots all singletons, owns email-scraping progress counters, brokers all DB writes for business-found/enrichment, and owns MV3-lifetime concerns. The other 7 files are leaf services it composes.

**Message flow (verified).**
- **UI → SW:** sidepanel/modals `chrome.runtime.sendMessage({action,...})` → `onMessage` listener (`index.js:685`) → `handleMessage` (`index.js:752`) → `switch(action)` over ~45 cases → response object. Listener wraps with a 25s timeout guard + double-send guard (`index.js:687-716`).
- **Content → SW:** `observer.js` posts `business_found` / `business_enrichment` / `selector_telemetry` / `detail_fetcher_kill_switch` → same dispatcher.
- **SW → offscreen:** `parseHTMLInOffscreen` (`index.js:1944`) sends `{action:'parse_html', target:'offscreen', requestId}` and races a 15s timeout; falls back to in-SW `parseHTMLDirect`.
- **SW → UI (broadcast):** `broadcastMessage` (`index.js:2663`) → `chrome.runtime.sendMessage` gated by `BROADCAST_LIMITER` (rate-limit 100ms/action + 5-failure circuit breaker). 7 broadcast types (`scraping_progress`, `queue_progress`, `queue_ready`, `email_found`, `email_scraping_finished`, `phase2_heartbeat`, `reset_complete`).

**Lifecycle handling (verified).**
- **No top-level await** (`index.js:548`): `_initializePromise = initialize().then(...)` fire-and-forget. Comment block 540-547 documents the revert — Chrome rejects MV3 SW registration with TLA.
- **Init gate** (`index.js:778`): non-ping/heartbeat messages await `_waitForInit(10000)`; returns `init_pending` on timeout.
- **Eviction-safe state** via `chrome.storage.session` (`lib/swState.js` `createSessionState`): email progress counters (`index.js:229`), jobQueue circuit-breaker (`jobQueue.js:29`), jobQueue active-jobs ledger (`jobQueue.js:1058`), jobQueue pending-queue in `chrome.storage.local` (`jobQueue.js:1050`).
- **Alarms:** `gmp-init-retry` (eviction-safe init retry, `index.js:466`), `keepalive` (30s clamp, `getPlatformInfo` idle-reset, `index.js:2756/2779`).
- **onSuspend** (`index.js:2810`): non-async listener races `shutdownInfrastructure` against a 4s self-budget (`SUSPEND_BUDGET_MS`). Honestly documents that Chrome does not await the listener.
- **onStartup** (`index.js:480`): log-only pre-warm hook (no real work).
- **Auto-resume:** if `jobQueue.initialize()` restores >0 jobs, `jobQueue.start()` is called (`index.js:424-431`).

---

## B. MICRO — per-file

### `background/sw.js` (2 LOC) [V]
Entry shim. `import './index.js'` + one console.log. No public surface. Inbound: manifest. Outbound: index.js.

### `background/index.js` (2865 LOC) [V]
**Responsibility:** dispatcher, singleton boot, lifecycle, progress counters, business-write broker, broadcast, offscreen routing, fallback HTML parse.
**Public surface (message actions handled):** ~45 cases — `ping`, `heartbeat`, `business_found`, `business_enrichment`, `selector_telemetry`, `save_business_batch`, `import_url_batch`, `update_config`(deprecated), `start/stop/resume_email_scraping`, `drain_save_dead_letter`, `retry_failed_businesses`, `export_data`, `export_emails_markdown`, `export_urls`(deprecated), `get_stats`, `get_live_stats`, `get_autoscaler_stats`, `update_settings`, `clear_data`, `delete_business`, `delete_business_batch`, `factory_reset`, `get_queue_status`, `get_failed_jobs`(dep), `retry_failed_jobs`(dep), `get_failed_businesses_count`(dep), `start/pause/resume/stop_area_search`, `get_area_search_status`, `extract/pause/resume/stop_website_extraction`(some dep), `get_website_extraction_status`(dep), `get_businesses_without_website`(dep), `get_performance_stats`(dep), `get_all_businesses`, `get_old_emailed_business_ids`, `get_old_business_ids`, `log_message`, 11 `API_*` ExportAPI types, `api_get_key`, `api_regenerate_key`, `sync_to_opportuni`, `detail_fetcher_kill_switch`.
**Exported fn:** `getEnrichmentTelemetry()` (only self-referenced — see D).
**Inbound deps:** ~22 lib modules (config, db, urlNormalizer, enrichmentRetryQueue, saveDeadLetter, partitaIva, opportuni-auth, utils, Statistics, SessionPool, SystemMonitor, AutoScaler, ServiceContainer, RobotsCompliance, sanitize, infrastructure, CircuitBreaker, swState, devLogger, ExportAPI, SitemapDiscovery) + all 6 sibling bg modules + jobQueue + PerformanceMonitor.
**Outbound:** writes IndexedDB, chrome.storage.{local,sync,session}, chrome.alarms, chrome.offscreen (indirect), broadcasts.

### `background/jobQueue.js` (1639 LOC) [V]
**Responsibility:** priority queue with AutoScaler concurrency, per-domain token-bucket rate limiting, domain retry budgets, exponential backoff, circuit breaker, eviction-safe persistence (pending + active jobs).
**Public surface:** `add`, `addTypedJob`, `registerJobType`, `start`, `pause`, `resume`, `stop`, `clear`, `shutdown`, `initialize`, `saveQueue`, `loadQueue`, `clearSavedQueue`, `getStatus`, `getFailedJobs`, `retryFailedJobs`, `getPersistenceStats`, `requestCancellation`/`isCancellationRequested`/`resetCancellation`, `calculateBackoff`, `cleanupStaleDomainTokens`. Public mutable fields read/written by index.js: `maxConcurrent`, `meanDelayMs`, `jitterStdDev`, `isPaused`, `isProcessing`.
**Inbound:** config, utils, AutoScaler, mutex, SystemMonitor, swState. **Outbound:** chrome.storage.{session,local}.

### `background/message-validator.js` (44 LOC) [V]
**Responsibility:** M2-SEC1 sender auth. `validateMessageSender(sender, action, ownExtensionId)` rejects missing/foreign sender id; requires destructive actions (`factory_reset`, `clear_data`) to come from extension page (`sender.tab === undefined`). Pure, no deps. **Note:** `DESTRUCTIVE_ACTIONS` set does NOT include webhook-register or `delete_business_batch` (see F).

### `background/offscreen-manager.js` (241 LOC) [V]
**Responsibility:** race-free offscreen-doc creation with atomic in-flight lock (`offscreenCreating`), dual timeout guards (`SETUP_TOTAL_TIMEOUT_MS=15000`, `PING_SINGLE_TIMEOUT_MS=1500`), readiness ping loop (`CONFIG.offscreen.pingMaxAttempts=25 × 200ms = 5s`). Exports `setupOffscreenDocument`, `ensureOffscreenReady`. **No `closeDocument`** anywhere (verified) — offscreen doc is never torn down (see F).

### `background/email-scraping-controller.js` (34 LOC) [V] — **DEAD IN PRODUCTION**
`createEmailScrapingController({jobQueue, chromeAlarms})` factory. Only importer is `tests/email-scraper.test.js` (verified grep). index.js inlines `stopEmailScraping`/`stopKeepAlive`. Confirms FINDINGS §3.2.

### `background/PerformanceMonitor.js` (76 LOC) [V]
`recordJob(durationMs, success)`, `recordError(type)`, `getStats()` (guards `performance.memory`), `reset()`. Metrics-shape object literal is **duplicated verbatim** in constructor (lines 7-15) and `reset()` (66-74) — confirms FINDINGS §4.5. Consumed by index.js `onJobComplete`/`onJobFailed`.

### `background/data-exporter.js` (538 LOC) [V]
`exportData` (CSV), `exportEmailsMarkdown`, `exportUrls`, `generateCSV`, `cleanEmailsForCsv`. 53-column CSV with formula-injection guards. **Re-verified the FINDINGS §2.1 claim is now CLOSED:** Phone and P.IVA columns ARE wrapped — `formatPhoneForCsv`/`formatPartitaIvaForCsv` emit Excel-safe `"=""...."""` form (`lib/phone-normalizer.js:111,133`). Rating/Reviews (`data-exporter.js:361-362`) are emitted as bare `b.rating || ''` / `b.reviews || ''` with NO `escapeCsv` — numeric in practice but the last unescaped cells (residual, low severity). Inbound: db, utils, phone-normalizer, config, geo-grid.

---

## C. NANO — 10–15 most complex/risky functions

| # | Function | file:line | ~LOC | ~CC | Why risky |
|---|---|---|---|---|---|
| 1 | `handleMessage` | index.js:752–1310 | 558 | ~50 | Single giant `switch` over ~45 actions, **mixed inline handlers + delegations**, nested try/catch in ~8 cases, **`case`-scoped `let`/`const` leak** (`resumeStatus`, `SETTINGS_LIMITS`, `apiKey`, `newApiKey`, `businessesWithoutWebsite` declared without block braces in some cases). Hardest-to-test surface in subsystem. |
| 2 | `_processQueue` | jobQueue.js:481–664 | 183 | ~25 | Holds the mutex for the **entire** drain loop; nested circuit-breaker / burst / concurrency / domain-budget / domain-token branches; `await this.stop()` then schedules restart timer inside the loop; `onQueueEmpty` can fire here AND in `_executeJob` (#3). Implicit state via `_jobsAddedDuringProcessing`. |
| 3 | `_executeJob` | jobQueue.js:669–805 | 137 | ~16 | Runs **un-awaited** (fired from line 632); retry vs permanent-fail vs circuit-trip branches; **second `onQueueEmpty` call site** (line 798–802) duplicates the loop's (line 577–579). `finally` does AutoScaler.evaluate + queue-empty check. |
| 4 | `parseHTMLDirect` | index.js:2059–2207 | 148 | ~22 | `forEach` over regex matches with ~10 sequential `.replace`/filter branches, multi-extension TLD regex, nested domain-segment loop, P.IVA + C.F. extraction. One of 4 mirror copies of `_stripIdentifierPrefix` logic. |
| 5 | `_doEnrichmentMerge` | index.js:1549–1611 | 63 | ~18 | 16 sequential conditional field-merges; **contains dead branches** (`reviewCount`/`hoursRaw`/`hoursDaysFound` — no sender forwards them, DEBT-CSV-1); telemetry only ever hits the "missing" path. |
| 6 | `factoryReset` | index.js:2353–2485 | 133 | ~12 | 8 wipe steps each in its own try/catch (swallowed), 2 dynamic `import()` (AutoScaler, utils), broadcasts at end. Partial-failure leaves inconsistent state silently. |
| 7 | `_recoverOrphanedActiveJobs` | jobQueue.js:1255–1351 | 97 | ~14 | Schema-version gate, per-entry type validation, age + retry-budget + factory + dup checks, storage wipe. Security-sensitive (deserializes persisted payload). |
| 8 | `saveQueue` | jobQueue.js:1358–1445 | 88 | ~9 | Union of active+pending with retries+1 on active, dedup by id, MAX_PERSIST_JOBS truncation. Reads `this.queue`/`this.activeJobs` while `_processQueue` mutates them (safe only due to single-threaded sync snapshot before `await`). |
| 9 | `setupOffscreenDocument` | offscreen-manager.js:59–168 | 110 | ~11 | Atomic-lock IIFE with double `_withTimeout` (caller-A + caller-B), force-clear-and-retry on caller-B timeout, existing-context reuse branch awaiting readiness. Deadlock-prone surface (history of >50s freezes). |
| 10 | `broadcastMessage` | index.js:2663–2711 | 49 | ~10 | Rate-limit gate, 64KB size check that **truncates only `payload.businesses`** and otherwise sends oversize anyway, 4-way error classification feeding the circuit breaker. |
| 11 | `deleteIndexedDB` | index.js:2490–2555 | 66 | ~10 | Promise wrapping IDB callbacks; `completedCount`/`expectedCount` settle race + 1s timeout fallback; `onblocked` re-issues delete without re-counting → possible double-resolve patterns. |
| 12 | `handleBusinessFound` | index.js:1396–1468 | 73 | ~8 | Canonical-key dedup + fill-holes merge-on-duplicate + retry-queue drain; re-throws on save error (propagates to batch DLQ). |
| 13 | `startEmailScraping` | index.js:1673–1760 | 88 | ~8 | Queue-status guard, DB query, valid/invalid filter, offscreen setup (awaited), **`addJobsInBatches` NOT awaited** (fire-and-forget), heartbeat start. |
| 14 | `_doEnrichmentMerge` callers race | index.js:1443/1519/1528 | — | — | Three entry points converge on the same non-locked read-modify-write of a DB record (see D race notes). |

---

## D. ATOMIC — idiom-level findings

### Dead imports / dead code [V]
- **`index.js:31` `sitemapDiscovery`** — imported, never referenced. DEAD.
- **`index.js:42` `sleep`, `:40` `retry`, `:43` `escapeCsv`, `:44` `getDomain`** — imported from utils, **none called** anywhere in index.js (verified grep). 4 dead imports.
- **`index.js:51` `fetchWebsiteHTML`, `:52` `parseHTMLInOffscreenModule`** — imported from email-scraper-v2, never used (index.js defines its own local `parseHTMLInOffscreen` at 1944). 2 dead imports.
- **`index.js:95` `stopSystemMonitor`** — imported, never called. DEAD.
- **`index.js:219` `let offscreenCreating = null`** — declared, never read or assigned in index.js (the real lock lives in offscreen-manager.js:20). DEAD module-state.
- **`index.js:308` `let currentBusinessName`** — now **write-only**: assigned at 1710, 1901, 2416 but never read (broadcasts use `_currentBusinessNamesDisplay()` at 625/2634; email-scraper-v2:1356 explicitly removed its use). DEAD state + 3 dead writes.
- **`jobQueue.js:13` `randomDelay`** — imported, never used. DEAD import.
- **`jobQueue.js:1521` `clearSavedQueue()`** — defined, **zero production callers** (grep across background/lib/ui/content/offscreen). Dead method (test-only or fully dead).
- **`background/email-scraping-controller.js`** — whole module dead in prod (only `tests/` imports it). Confirms FINDINGS §3.2.
- **`index.js:1452-1460`** — commented-out Phase-4 auto-scrape block (dead comment block, intentional but stale).

### Dead/unreachable branches [V]
- **`_doEnrichmentMerge` index.js:1593-1602** — `reviewCount`/`hoursRaw`/`hoursDaysFound` merges unreachable; `observer.js` narrows the only payload to `{phone,website,address,rating}`. Telemetry (`enrichmentTelemetry.hoursFound`/`hoursDaysFoundSum`, lines 1603-1608) therefore only ever records "missing". Open as DEBT-CSV-1. **`getEnrichmentTelemetry()` export (index.js:90) is effectively self-referential** (no external caller found).

### Swallowed exceptions [V]
- `_restoreEmailProgressOnce` empty `catch {}` (index.js:265) — acceptable (defaults).
- `factoryReset` — 7 individual `catch (e){ logger.warn(...) }` (index.js:2382,2398,2404-2410,2423,2430,2439,2450,2458) silently continue; a failed `clearAllBusinesses` or `deleteIndexedDB` still reports `status:'success'`. **Reset can report success while data survives.** [V]
- `onStartup` listener swallows logger failure with bare `catch(_){}` (index.js:483).
- `chrome.alarms` `.catch(()=>{})` on init-retry clear (index.js:468) and keepalive getPlatformInfo (index.js:2768,2782).

### Async/await misuse / fire-and-forget [V]
- `startEmailScraping` calls `addJobsInBatches(...)` **without await** (index.js:1738) — intentional (non-blocking) but unhandled rejection if it throws (no `.catch`). [V/S]
- `_processQueue` dispatches `this._executeJob(job)` **without await** (jobQueue.js:632) — intended concurrency; rejections rely on `_executeJob`'s internal try/catch.
- `onSuspend` IIFE (index.js:2816) fire-and-forget by design; honestly documented.
- `startAutoSave` `this.saveQueue().catch(()=>{})` (jobQueue.js:1578) swallows save errors silently.

### Race-prone patterns [V/S]
- **`onQueueEmpty` double-fire** [V]: fires from `_processQueue` loop (jobQueue.js:577-579) AND `_executeJob` finally (jobQueue.js:798-802). `email_scraping_finished` can broadcast twice; masked only by `BROADCAST_LIMITER` 100ms window (index.js:2585) — not guaranteed if >100ms apart. Also `stopKeepAlive`/`_stopPhase2Heartbeat` run twice (idempotent, harmless).
- **Enrichment read-modify-write** [S]: `_doEnrichmentMerge` does `getBusiness` → spread-merge → `saveBusiness` with no per-record lock; three concurrent entry points (index.js:1443/1519/1528) plus `handleBusinessFound`'s own `getBusiness`/`saveBusiness` can interleave on the same `dbKey` under area-search bursts → last-write-wins loss.
- **JobQueue circuit-breaker restore window** [V]: `_restoreCircuitOnce` is async, not awaited by constructor (jobQueue.js:98); a job can dispatch before the persisted "open" flag rehydrates — documented as acceptable.

### Magic numbers (uncentralised) [V]
- index.js: `25000` channel timeout (690), `10000` init-wait (778-779), `200` progress debounce (249), `15000` OFFSCREEN_TIMEOUT (1954), `64*1024` MAX_MESSAGE_SIZE (2672), `4000` SUSPEND_BUDGET (2809), `2000` PHASE2_HEARTBEAT (2618), `100`/`5`/`30000` BROADCAST_LIMITER (2564-2569), `0.5` alarm clamps (2761-2762), `1000` IDB delete timeout (2552), `1000` sync_to_opportuni slice cap (1264).
- jobQueue.js: `500`/`5000` Gaussian clamp (455), `100`/`50` sleeps (550,583,588,615), `60000` token window (957), `500` MAX_PERSIST_JOBS (1385), `24h`/`1h` maxAge (1462,1274), `10*60*1000` cleanup interval (153). Two independent caps that are conceptually the same bound.

### Duplication [V]
- PerformanceMonitor metrics literal duplicated constructor↔reset (PerformanceMonitor.js:7-15 ↔ 66-74). Extract `_initialMetrics()`.
- `update_config` (index.js:840-857, deprecated) and `update_settings` (index.js:980-1033) both mutate `jobQueue.maxConcurrent/meanDelayMs/jitterStdDev` via near-identical logic — `update_config` lacks the clamping `update_settings` has.
- `_stripIdentifierPrefix` (index.js:2030) is 1 of 4 known mirror copies (CI parity gate exists, `tests/run-strip-identifier-parity-ci.mjs`).

### MV3 correctness smells [V]
- `jobQueue.js:153` `setInterval` (`_domainTokenCleanupInterval`) and `index.js:2645` `setInterval` (heartbeat) — intervals don't survive SW eviction and aren't alarm-backed; acceptable since both are tied to active work, but the domain-token cleanup interval silently dies on eviction with no re-arm.
- `broadcastMessage` oversize path (index.js:2675-2683) logs error and **still sends** the oversized message when payload isn't a `businesses` array → potential silent Chrome rejection counted as circuit failure.

---

## E. REFACTORING — ranked (impact vs risk)

### E1. Decompose `handleMessage` dispatcher → action table (HIGH impact / LOW risk)
The 558-LOC `switch` (index.js:752-1310) is the dominant complexity. The doc's own BGW-C2 note (index.js:740-744) already prescribes this. **Concrete:**
1. Extract the ~12 remaining inline handlers to named async fns (`handleUpdateSettings`, `handleRetryFailedBusinesses`, `handleDeleteBusinessBatch`, `handleSyncToOpportuni`, `handleDrainDLQ`, `handleSelectorTelemetry`, `handleGetOldIds`, etc.).
2. Build `const ACTION_HANDLERS = { ping: ..., business_found: handleBusinessFound, ... }` in a new `background/dispatcher/handlers.js`.
3. `handleMessage` shrinks to: validate sender → init gate → `const h = ACTION_HANDLERS[action]; return h ? await h(payload, message, sender) : unknownAction()`. The 11 `API_*` types map to one `handleApiMessage` entry.
**Effort:** ~1 day. **Risk:** LOW (mechanical; the case-scoped `let` leaks get fixed for free).

### E2. Split `jobQueue.js` along its 4 concerns (MEDIUM impact / MEDIUM risk)
1639 LOC mixes: (a) run loop + concurrency, (b) per-domain rate-limiting/budgets/token-bucket, (c) backoff math, (d) persistence. **Concrete:**
- Extract **persistence** (`saveQueue`, `loadQueue`, `clearSavedQueue`, `_persist/_unpersist/_recoverOrphanedActiveJobs`, `_jqCircuitState`, schema consts) → `jobQueue/persistence.js`. ~400 LOC out.
- Extract **domain rate-limiting** (`_acquireDomainToken`, `_checkDomainRetryBudget`, `_incrementDomainRetryBudget`, `_cleanup*`, `_respectSameDomainDelay`, `cleanupStaleDomainTokens`) → `jobQueue/domainLimiter.js`. ~200 LOC out.
- Keep run loop + lifecycle in `jobQueue.js` (~600 LOC). Backoff → `jobQueue/timing.js`.
**Effort:** ~1.5 days. **Risk:** MEDIUM — persistence shares mutable state with the loop. **Pre-req:** add tests first (currently low coverage on jobQueue).

### E3. Eliminate the `onQueueEmpty` double-fire (MEDIUM impact / LOW risk)
Collapse the two call sites (jobQueue.js:577 and 798) into a single guarded `_maybeFireQueueEmpty()` (a `_queueEmptyFired` flag reset on `start()`). **Effort:** ~1h. **Risk:** LOW.

### E4. Remove dead imports/state (LOW impact / LOW risk — quick win)
Delete the 8 dead imports + `offscreenCreating` + write-only `currentBusinessName` (3 dead writes) in index.js; `randomDelay` in jobQueue.js. An ESLint `no-unused-vars` pass would catch all. **Effort:** 20 min.

### E5. Extract `parseHTMLDirect` email-cleaning to shared lib (MEDIUM impact / MEDIUM risk)
This is DEBT-1 (EmailExtractor portability). The fallback parser (index.js:2059) duplicates ~120 LOC of cleaning the offscreen parser also owns. Strategic, already tracked; not urgent given the CI parity gate.

### E6. Don't split these
`data-exporter.js`, `offscreen-manager.js`, `message-validator.js`, `PerformanceMonitor.js` are already cohesive and right-sized — only the PerformanceMonitor literal de-dup (`_initialMetrics()`) is worth doing.

---

## F. IMPROVEMENTS — robustness / performance / observability / MV3

### Robustness
1. **factoryReset honesty** [V]: aggregate the 7 swallowed step-errors; if any critical step (clearAllBusinesses, deleteIndexedDB, storage.local.clear) failed, return `status:'partial'` with the failed-step list instead of unconditional `success` (index.js:2470). Users currently get "fresh!" while data may persist.
2. **Per-key enrichment serialization** [S]: guard `_doEnrichmentMerge` + `handleBusinessFound` save path with a per-`dbKey` mutex (or confirm db.js serializes per-key writes) to close the read-modify-write interleave window under area-search bursts.
3. **broadcastMessage oversize** [V]: when a non-`businesses` payload exceeds 64KB, return early (drop) instead of sending and letting Chrome reject it and trip the circuit breaker (index.js:2675-2710).
4. **`update_config` parity** [V]: either remove the deprecated handler (index.js:840) or route it through the same clamping as `update_settings` — currently it sets `maxConcurrent` with no bounds.

### Performance
5. **maxConcurrent is write-only in JobQueue** [V]: `update_settings`/`loadSettings` set `jobQueue.maxConcurrent` (index.js:569,1000), but `_processQueue` reads concurrency exclusively from `this.autoScaler.getConcurrency()` (jobQueue.js:546). **User rate-limit/concurrency settings are silently ineffective** for the live loop — they must call `autoScaler.setConcurrency()`. Real correctness/perf bug, not just dead code. (`meanDelayMs`/`jitterStdDev` ARE honored at jobQueue.js:451; only `maxConcurrent` is dropped.)
6. **AutoScaler config conflict** [V/S]: jobQueue's constructor calls `getAutoScaler({min:2,max:8,...})` (jobQueue.js:64) but index.js `initialize()` calls `getAutoScaler({min:1,max:5,...})` (index.js:391). `getAutoScaler` is a singleton that keeps the FIRST config (lib/AutoScaler.js:402); jobQueue is instantiated at module load (index.js:184) BEFORE `initialize()`, so the **jobQueue min:2/max:8 config is authoritative** and the index.js "single source of truth" config is logged-and-ignored. The M8-CONFLICT comment (index.js:386-390) asserts the opposite of what actually happens.

### Observability
7. **Wire `getEnrichmentTelemetry` / fix dead telemetry** [V]: either forward `hoursRaw` from observer (closing DEBT-CSV-1) so the telemetry is meaningful, or delete the dead merge + counters.
8. **Surface dropped saves** [V]: `handleBusinessBatch` returns `quotaFailures`/`dlqDropped` (index.js:1620) but several broadcast/UI paths don't show them; ensure the sidepanel renders `dlqDropped > 0` (silent data loss otherwise).

### MV3-correctness
9. **Offscreen doc never closed** [V]: no `chrome.offscreen.closeDocument` call anywhere. The doc lives for the SW lifetime. Low risk but means a bad-state offscreen doc is only recovered by SW eviction. Consider close-on-idle after the email batch completes (in `onQueueEmpty`).
10. **`_domainTokenCleanupInterval` not eviction-safe** [V]: `setInterval` at jobQueue.js:153 dies on eviction and isn't re-armed in `initialize()`. Token map bounded elsewhere, impact minor.
11. **onSuspend can't persist in 4s reliably** [V]: documented honestly; real mitigation is the 10s autosave + per-event session writes. No action needed beyond awareness.

---

## Cross-check against FINDINGS Appendix B/C/D (closed items NOT re-proposed)
Verified-closed and deliberately excluded: JQ-01 (`activeJobs` Set→Map — confirmed `Map` at jobQueue.js:49 [V]), BG-7 circuit persistence [V], B6-1 active-job recovery [V], DEBT-3 frozen `circuitBreaker` namespace [V], EXP-01 lat/lng enrichment merge (index.js:1580-1587 [V]), EXP-02 suffix-match blacklist (data-exporter.js:89 [V]), data-exporter Phone/P.IVA escaping (FINDINGS §2.1 closed via formatters [V]), BUG-5 errorType propagation, CT-1/BG-16. The §2.3 "saveQueue iterates Set as Map" finding is **obsolete** — JQ-01 made it a live `Map` and the union-persist block is now functional (jobQueue.js:1387 [V]).

## Net-new issues worth attention (priority order)
1. **maxConcurrent setting silently ignored by the run loop** (F5) — VERIFIED functional bug.
2. **AutoScaler authoritative-config inversion** (F6) — VERIFIED; comment contradicts runtime ordering.
3. **factoryReset reports success on partial failure** (F1) — VERIFIED swallowed-error masking.
4. **onQueueEmpty double-fire** (E3/D) — VERIFIED.
5. **Enrichment read-modify-write race** (F2/D) — SUSPECTED, needs db.js per-key lock confirmation.
6. **~10 dead imports + write-only `currentBusinessName`** (E4/D) — VERIFIED, trivial cleanup.
7. **Dead enrichment telemetry + dead merge branches** (D) — VERIFIED, = open DEBT-CSV-1.

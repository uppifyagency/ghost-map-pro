# background/jobQueue.js (2080 LOC)

> **Role:** Advanced asynchronous job queue serving as the central dispatch mechanism for all rate-limited background work in GhostMap Pro (primarily email scraping and per-business detail fetches). Combines: (a) Mutex-guarded single-writer queue processing, (b) `AutoScaler`-driven dynamic concurrency (2..8), (c) per-domain token bucket + same-domain delay + retry budget, (d) Gaussian/burst pacing and exponential backoff with jitter, (e) circuit-breaker that survives Service Worker eviction (BG-7), (f) typed-persistable job registry that survives SW eviction including in-flight jobs (B6-1 / 793bb95 / 418919a), and (g) bounded whole-job timeout plus stale active-job reaping (BUG-2).
> **Hotspot:** 12 commits / 2080 LOC.

## Module-level

### Imports (lines 12-24)
- `CONFIG` from `../lib/config.js` — rate limits, retries, circuit-breaker thresholds.
- `logger, sleep, randomDelay, serializeError` from `../lib/utils.js` (`randomDelay` is imported but never used).
- `getAutoScaler` from `../lib/AutoScaler.js` — singleton supplying dynamic concurrency.
- `Mutex` from `../lib/mutex.js` — single-writer guard around `_processQueue`.
- `getSystemMonitor` from `../lib/SystemMonitor.js` — system status fed to AutoScaler.
- `createSessionState` from `../lib/swState.js` — wrapper around `chrome.storage.session` used for the BG-7 circuit snapshot.
- `DEFAULT_*`, `startTimedOperation`, and `findStaleActiveJobs` from `./jobExecutionSafety.js` — pure BUG-2 timeout/reaper primitives.

### Constants
- **`_jqCircuitState`** (module-scope, lines 29-33) — `createSessionState('jobqueue_circuit.v1', { consecutiveFailures, circuitOpen, circuitOpenTime })`. The persisted breaker snapshot. Module-scope (not instance-scope) so it survives `JobQueue` reconstruction after SW eviction.
- **`JobQueue.MAX_FAILED_JOBS = 500`** (line 37) — cap on `failedJobs` array (M4-MISS1).
- **`JobQueue.DOMAIN_TOKEN_STALE_MS = 60 * 60 * 1000`** (line 39) — 1 h before unused domain token entry is GC'd (M4-MISS2).
- **`MAX_PERSIST_JOBS = 500`** (local const inside `saveQueue`, line 1378) — quota guard against blowing chrome.storage.local 10 MB.
- Inline thresholds: AutoScaler min=2/max=8 (lines 59-60), scale up/down intervals 15 s / 5 s (62-63), success thresholds 85 %/60 % (64-65), `domainRateLimit = 5/min` (111), retry budget timer (115-116), `sameDomainDelayMs` default 2000 ms (128), `backoffBase 1000` / `backoffMax 30000` / `backoffJitterPercent 0.25` (131-133), domain-token cleanup `10 min` (147), recovery max-age `1 h` (1267), load-queue max-age `24 h` (1455), default auto-save `30 s` (1533, 1560).
- **Job states** are not an enum — they are derived from membership: `PENDING` ≡ `queue.includes(job)`, `RUNNING` ≡ `activeJobs.has(job.id)`, `RETRY` ≡ scheduled on a tracked timer not yet in `queue`, `FAILED` ≡ `failedJobs.includes`, `COMPLETED` ≡ removed from both sets.

### Module-level state
- `_jqCircuitState` (above) is the only module-level mutable shared state.
- Persistence keys (declared as class-field properties on the prototype, lines 1043 / 1051):
  - `_persistKey = 'ghost_map_job_queue'` → `chrome.storage.local` (pending + active typed jobs).
  - `_activeJobsPersistKey = 'ghost_map_job_queue.active_jobs'` → `chrome.storage.session` (B6-1 P0).

## Class: JobQueue

### Constructor & properties (lines 41-151)

`this.*` fields, in declaration order:
- `queue` (Array) — pending jobs, priority-sorted desc.
- `activeJobs` (Map<string, job>) — currently-executing jobs, keyed by `job.id` → full job object (**JQ-01**, 2026-06-09; previously `Set<string>` of IDs). Dispatch does `activeJobs.set(job.id, job)` (line 625); all other call-sites (`.size`, `.delete(job.id)`, `.has(job.id)`) are Map-compatible and unchanged. Because the values are now real job objects, `saveQueue`'s `Array.from(this.activeJobs.values()).filter(job => job.persistable && job.type)` (line 1387) now yields the in-flight typed jobs — the union-persist branch is live, not dead code.
- `failedJobs` (Array) — bounded by `MAX_FAILED_JOBS`, pruned by `_enforceFailedJobsCap`.
- `mutex` (Mutex) — guards `_processQueue` body.
- `testMode` (boolean) — disables Gaussian delay, same-domain wait, sets backoff to 10 ms.
- `autoScaler` (AutoScaler singleton).
- `maxConcurrent` (number) — initial snapshot from autoscaler; live value pulled per-iteration via `autoScaler.getConcurrency()`.
- `meanDelayMs`, `jitterStdDev` — Gaussian pacing.
- `burstLimit`, `burstCooldownMs`, `requestsInBurst`, `lastBurstReset` — burst-window throttle.
- `consecutiveFailures`, `circuitOpen`, `circuitOpenTime` — circuit-breaker state, persisted (BG-7).
- `_circuitPersistTimer` (Timeout|null) — debounce handle for `_schedulePersistCircuit`.
- `_circuitRestored` (boolean) — one-shot guard for `_restoreCircuitOnce`.
- `isProcessing`, `isPaused` (booleans).
- `stats` ({ processed, succeeded, failed, retried }).
- `onQueueEmpty`, `onJobComplete`, `onJobFailed` (callbacks).
- `domainTokens` (Map<domain, { tokens, lastRefill }>) — per-domain token bucket.
- `domainRateLimit` (5 req/min/domain).
- `domainRetryBudgets` (Map<domain, { count, resetAt }>) — Phase 3 #30.
- `maxRetryPerDomain`, `retryBudgetWindowMs`.
- `lastDomainRequest` (Map<domain, timestamp>) — same-domain delay.
- `sameDomainDelayMs`, `backoffBase`, `backoffMax`, `backoffJitterPercent`.
- `_pendingTimers` (Set<TimeoutID>) — BGW-H2 timer registry.
- `_cancellationRequested` (boolean) — M2-RACE1 cancellation token for batch add.
- `_jobsAddedDuringProcessing` (boolean) — M4-BUG1 dirty flag.
- `_domainTokenCleanupInterval` (interval handle) — every 10 min.

Class-field-declared properties (lines 1043-1078, hoisted onto instance at construction):
- `_persistKey`, `_activeJobsPersistKey`, `_activeJobsSchemaVersion = 1`.
- `_lastRecoveredOrphanedCount = 0` — telemetry.
- `_jobRegistry` (Map<string, factory>).
- `_autoSaveInterval` (interval handle|null).

### Public methods

#### `add(jobFunction, options)` — line 156
- visibility: public; sync; returns `job.id` (string).
- params: `jobFunction` (callable), `options.{priority, maxRetries, url, domain}`.
- side-effects: pushes to `queue`, resorts by priority desc, sets `_jobsAddedDuringProcessing` if mutex/processing active (M4-BUG1), auto-calls `start()` when idle and not paused.
- calls: `_generateJobId`, `new URL(...)`, `this.start`.
- called-by: any background producer wanting an untyped closure-style job. **Closure jobs are NOT persistable** (no `type`, no factory) — see B6-2 note in code.
- throws: none (URL parse errors caught and fallback to `options.domain || 'unknown'`).
- notes: domain is extracted from `options.url` with `https://` prefix if missing; otherwise from `options.domain`.

#### `async start()` — line 267
- visibility: public; async (does not await anything before kicking the loop).
- returns: void (no `await` on `_processQueue`).
- side-effects: sets `isProcessing = true` **synchronously** (M4-RACE2 atomic guard — explicitly moved out of `_processQueue` to close a TOCTOU between `resume()` and `add()`), clears `isPaused` and `_cancellationRequested`.
- calls: `_processQueue` (fire-and-forget).
- throws: none.
#### `forceRestartWorkers()` — line 292
- **Visibility:** public; sync.
- **Returns:** `boolean`; `true` only when a pending, inactive queue re-enters `_processQueue()`.
- **Guards:** refuses explicit pause, open circuit, circuit-halt intent, active jobs, an empty queue, or a locked mutex.
- **Side effects:** clears stale `isProcessing`, `_cancellationRequested`, and `_jobsAddedDuringProcessing`, then calls `start()`; leaves the existing `queue` untouched, so recovery does not duplicate or re-query jobs.
- **Called by:** `background/index.js` `startEmailScraping()` for BUG-3's `pending > 0, active === 0` recovery path.
- **Test:** `tests/run-email-queue-restart-node.mjs`.

#### `pause()` — line 233
- sets `isPaused = true`; logs. No actual interruption — the running iteration of `_processQueue` checks `isPaused` on each loop turn.

#### `resume()` — line 243
- visibility: public; sync (returns nothing but schedules work via `.then(...).catch(...)`).
- side-effects: uses `mutex.runExclusive` for the state transition only; explicitly schedules `start()` via `setTimeout(0)` OUTSIDE the mutex to avoid the deadlock `_processQueue → acquire(same mutex)`.
- P0-001 fix lineage.

#### `async stop()` — line 267
- visibility: public; async.
- side-effects: `isPaused=true, isProcessing=false`, resets `_jobsAddedDuringProcessing`, sets `_cancellationRequested=true`, **clears all tracked timers** (BGW-H2), then busy-waits (`while activeJobs.size > 0`) sleeping 100 ms until in-flight work drains.
- **M12 FIX (2026-08-18):** right after `_clearPendingTimers()` (before the active-jobs drain) it releases the canonicalUrl dedup keys of every id in `_backoffJobIds` — the killed timers orphan those backoff jobs for this SW life, so without the release the business would never be enqueueable again in-session. Their S7 ledger entries stay for boot-time recovery (made harmless by the M13 already-scraped guard). Jobs entering backoff *during* the drain get live timers and keep their claim. Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (Test 8).
- **R2-F1 (2026-08-18):** those timer-killed ids are then MOVED out of `_backoffJobIds` into `_orphanedBackoffIds` — `_backoffJobIds` only ever holds LIVE backoff windows (it feeds `getStatus().backoff`, which the keepalive derivation in index.js counts as activity; a stale id would hold the 30s alarm forever after the run can no longer progress), while `_orphanedBackoffIds` lets a later `clear()` still scrub the surviving ledger entries. Test: `tests/run-r2-keepalive-backoff-resume-node.mjs` (R2-F1b).
- calls: `_clearPendingTimers`, `_unindexJobById`, `sleep`.
- called-by: `shutdown`, `_processQueue` circuit-open path (line 521, **must be awaited** per BG-8 fix), test harness.

#### `requestCancellation()` / `isCancellationRequested()` / `resetCancellation()` — lines 288-306
- M2-RACE1 cancellation token API for external batch loaders (`addJobsInBatches`).

#### `clear()` — line 408
- visibility: public; sync.
- side-effects: **cancels all tracked timers** (BG-12 fix — pre-fix a retry timer scheduled before clear() would unshift a phantom job after queue was emptied), resets `queue = []` and `_jobsAddedDuringProcessing = false`.
- **S7 FIX (2026-08-18):** also scrubs the session-ledger entries of jobs in a retry-backoff window (`_backoffJobIds`) and of persistable jobs still in the queue — without this, a backoff job's ledger entry (kept alive by the S7 fix in `_executeJob`) would resurrect the job at the next SW boot after an explicit clear (same phantom-job class as BG-12). Active in-flight jobs keep their entries. Test: `tests/run-s7-retry-backoff-eviction-node.mjs` (Test 4). **R2-F1 (2026-08-18):** the scrub set is the union of `_backoffJobIds` and `_orphanedBackoffIds` (ids whose timer a previous `stop()` killed), and both sets are emptied — a `stop()`+`clear()` sequence (factory reset path in index.js) leaves no resurrectable entries. Test: `tests/run-r2-keepalive-backoff-resume-node.mjs` (R2-F1b).
- **M12 FIX (2026-08-18):** wipes `_canonicalUrlIndex` — after an explicit clear every canonicalUrl is immediately enqueueable again. Active in-flight jobs later release their (now unmapped) key via the id-guarded `_unindexJob` in `_executeJob`'s finally, which is a no-op. Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (Test 5).

#### `getStatus()` — line 455
- Returns snapshot: `{ pending, queued (alias), active, backoff, failed, isProcessing, isPaused, circuitOpen, burstCount, burstLimit, stats }`.
- **R2-F1 (2026-08-18):** `backoff = _backoffJobIds.size` — jobs inside a LIVE retry-backoff window (neither pending nor active; they exist only in the retry `setTimeout` closure + S7 ledger). Consumed by index.js `_isAnyFlowObservablyActive()` so the keepalive alarm is not cleared under a pending retry timer (the timer dies with an SW eviction, and without the alarm there is no next boot to recover the ledger from until the user reopens the UI). Additive field — all other consumers (UI status, S6 guard, `onQueueEmpty` broadcast payload) do property reads only. Test: `tests/run-r2-keepalive-backoff-resume-node.mjs`.

#### `getFailedJobs()` — line 1012
- Returns shallow clone (`[...failedJobs]`).

#### `retryFailedJobs()` — line 1019
- Drains `failedJobs` back into `queue` with `retries = 0`. Auto-starts if idle.
- **M12 FIX (2026-08-18):** each re-queued job re-claims its canonicalUrl via `_indexJob`; a job whose key is already held by another live job is skipped (counted in `stats.dedupSkipped`) instead of re-entering the queue as a duplicate. (Deprecated path — `retry_failed_businesses` in index.js is the live one.)

#### `calculateBackoff(retryCount)` — line 969
- Pure function: `min(base * 2^retry, max) ± jitter*range`. testMode → 10 ms. Floors at 100 ms (P2-011 FIX).
- called-by: `_executeJob` retry path (line 714).

#### `logBackoffStats()` — line 993
- Diagnostic only; prints first 5 retry delays.

#### `cleanupStaleDomainTokens()` — line 910
- Drops domain token entries older than `DOMAIN_TOKEN_STALE_MS`. Runs on `_domainTokenCleanupInterval` (every 10 min). M4-MISS2.

#### `registerJobType(type, factory)` — line 1088
- Stores `factory(params) → () => result` in `_jobRegistry`. **Pre-requisite for persistence and orphan recovery** — any job type not registered at boot will be dropped by `loadQueue` / `_recoverOrphanedActiveJobs`.

#### `addTypedJob(type, params, options)` — line 1100
- Like `add`, but produces a **persistable** job with `type`, `params`, `persistable: true`. Throws if type is unregistered.
- This is the **canonical** path post-793bb95 — closure jobs cannot survive SW eviction.
- **M12 FIX (2026-08-18): the queue rejects canonicalUrl duplicates.** When `params.canonicalUrl` (non-empty string) is already claimed in `_canonicalUrlIndex` — i.e. a job for the same business is in queue, active, or in a retry-backoff window — the enqueue is a logged no-op counted in `stats.dedupSkipped` and returns the EXISTING job's id (skipped, not an error). Otherwise the key is claimed before the job is pushed. S6 only closed the concurrent TOCTOU on `startEmailScraping`; this closes sequential close starts, `api_*` starts and retry-failed overlapping a running start. Synchronous check → the S6 "first batch enqueued synchronously" invariant is preserved. Jobs without `canonicalUrl` are never deduped. Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (Tests 1-3, 6).

#### `async saveQueue()` — line 1358
- Serializes union(`activeJobs`, `queue`) of persistable jobs into `chrome.storage.local[_persistKey]` (2026-05-15 fix). Active jobs get `retries+1` on serialize to bound infinite restart loops. Dedup by id (active wins). Truncates at `MAX_PERSIST_JOBS=500`. Returns count saved.
- **JQ-01 (2026-06-09):** now that `activeJobs` is a `Map<id, job>`, `Array.from(this.activeJobs.values()).filter(job => job.persistable && job.type)` (line 1387) yields real job objects, so the union-persist branch is **live** — in-flight typed jobs survive a browser crash/restart via `chrome.storage.local`. Previously (Set of IDs) the filter always returned `[]` and this branch was dead code; the `_activeJobsPersistKey` (session storage) path remains the SW-eviction recovery mechanism and now overlaps with this one.

#### `async loadQueue()` — line 1444
- Reads `_persistKey`, drops jobs older than 24 h, reconstructs `fn` via `_jobRegistry`, dedupes by id, restores `stats`, then calls `_recoverOrphanedActiveJobs` for the session-storage active set. Returns `loaded + recovered`.
- **S7 FIX (2026-08-18):** the missing-snapshot early return (`!saved || version mismatch`) now still runs `_recoverOrphanedActiveJobs` and returns its count — the active-jobs ledger (session) is independent of the queue snapshot (local); pre-fix, a first-boot-of-session or post-`clearSavedQueue` state skipped orphan recovery entirely, dropping in-flight/backoff jobs.
- **M12 FIX (2026-08-18):** every restored job passes through `_indexJob` — this both REBUILDS the in-memory canonicalUrl dedup index after SW eviction and deduplicates a pre-fix snapshot that contains multiple jobs for the same canonicalUrl (the extra ones are skipped with a log). Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (Test 7).

#### `async clearSavedQueue()` — line 1514
- Removes the local-storage queue entry.

#### `async initialize(options)` — line 1531
- H-2 FIX entry-point called from `background/index.js` boot. Loads queue (optional), starts auto-save. Returns restored count.

#### `startAutoSave(intervalMs)` / `stopAutoSave()` — lines 1560 / 1579
- Periodic `saveQueue()` and immediate first save.

#### `async shutdown()` — line 1592
- Orchestrated teardown: `stop()` → `_clearPendingTimers()` → clear domain-token cleanup interval → `stopAutoSave()` → final `saveQueue()`.

#### `getPersistenceStats()` — line 1618
- Returns `{ totalJobs, persistableJobs, registeredTypes, autoSaveEnabled, lastRecoveredOrphanedCount }`.

### Private methods

#### `_trackTimer(id)` / `_untrackTimer(id)` / `_clearPendingTimers()` — lines 314 / 385 / 394
- BGW-H2 fix. Every `setTimeout` whose callback touches queue state must be added to `_pendingTimers` so `stop`, `clear`, and `shutdown` can cancel them. Cleared on stop/clear/shutdown.

#### `_schedulePersistCircuit()` — line 325
- BG-7 fix. 100 ms debounce; writes `{consecutiveFailures, circuitOpen, circuitOpenTime}` to `_jqCircuitState` (chrome.storage.session). Called on: failure increment (768), close-on-cooldown (500, 530), success reset (689).
- Pre-fix the circuit fields were constructor instance fields; an SW eviction during the 60 s cooldown wiped them and the breaker re-allowed traffic immediately.

#### `async _restoreCircuitOnce()` — line 352
- One-shot async rehydrate at construction. Idempotent via `_circuitRestored`. Type-validates each field. Async — concurrent callers that race the constructor see defaults; documented as acceptable (worst case: one extra job during the ~ms restore window).

#### `_getGaussianDelay()` — line 436
- Box-Muller transform, clamped to [500, 5000] ms (lowered from [2000, 20000] to allow parallelism). `testMode → 0`.

#### `async _processQueue()` — line 475 (~180-line core loop)
- visibility: private; async.
- Acquires `mutex.runExclusive` (FLAW-005 single-writer); early-exits if `isPaused` or `mutex.isLocked()`.
- Outer loop runs while `queue.length > 0 || activeJobs.size > 0`. Per iteration:
  1. **Circuit breaker check** (495): if open, either close-on-cooldown (496-500) **or** `await this.stop()` and schedule restart timer (BG-8 — must `await` stop() before tracking new timer or `_clearPendingTimers` would eat it).
  2. **Dynamic concurrency**: pull from `autoScaler.getConcurrency()` (540); sleep 100 ms if at cap.
  3. **Burst limiter** (549): if `requestsInBurst >= burstLimit`, sleep until window resets. **F4 (ATP 2026-07-17):** an `if (this.isPaused) break;` sits right after the cooldown `sleep` — a `stop()`/`pause()` during the (up to 15 s) cooldown must not be overrun by the following `shift()`+dispatch (the top-of-loop guard only re-checks next iteration, one job too late).
  4. **Shift next job** (562); on empty + no actives → fire `onQueueEmpty` and break after 100 ms debounce.
  5. **Domain retry budget** (588): push to `failedJobs` with `reason: 'domain_rate_limited'` if exceeded. **M12 FIX (2026-08-18):** this exit path bypasses `_executeJob`'s finally, so it releases the job's canonicalUrl dedup key itself (`_unindexJob`) — otherwise the business would never be enqueueable again in this SW life.
  6. **Domain token** (604): if no token, push job back, re-sort by priority (M4-FLAW1), sleep 50 ms.
  7. **Synchronously** `activeJobs.set(job.id, job)` (625, JQ-01 — was `.add(job.id)`) — critical ordering before async dispatch to avoid empty-queue false signal; stores the job object so `saveQueue` can serialize it.
  8. `_persistActiveJob(job)` (fire-and-forget, B6-1).
  9. `_executeJob(job)` (fire-and-forget — concurrent execution).
  10. Gaussian inter-dispatch delay.
- `finally` block (634): clears `isProcessing`, checks `_jobsAddedDuringProcessing` flag (M4-BUG1 — re-triggers if a job was added while mutex was held).

#### `async _executeJob(job)` — line 662
- Defensive guard: if `typeof job.fn !== 'function'` (deserialization failure), unpersists and exits silently.
- `_respectSameDomainDelay(job.domain)` before invoking `job.fn()`.
- **Success**: increments stats, resets `consecutiveFailures = 0`, persists circuit, `autoScaler.recordResult(true)`, fires `onJobComplete`.
- **Failure**: `serializeError(error)` (Phase 4 #39 standardization).
  - If `retries < maxRetries`: increment retries, compute the delay — **S8 FIX (2026-08-18):** when the error carries a finite positive `error.retryAfterMs` (the CIRCUIT_OPEN error thrown by `email-scraper-v2`'s breaker gate, carrying the breaker's residual cooldown) that value is honored instead of `calculateBackoff(retries - 1)`; the generic 1-30s backoff would land while the circuit is still open and burn attempts against a gate that cannot pass — then (**S7 FIX 2026-08-18**) set `retryScheduled = true`, add the id to `_backoffJobIds` and **await `_persistActiveJob(job)` BEFORE scheduling the timer** (persist → schedule ordering; the updated retries land in the session ledger, keyed by job.id so repeated failures update rather than duplicate; this is also what makes S8's long dedicated waits eviction-safe). Then schedule a **tracked** `setTimeout` retry. The callback removes the id from `_backoffJobIds`; its `queue.some(j => j.id === retryJobId)` guard prevents double-insert. The timer being tracked is why BG-12's `clear()` fix is needed.
  - Else (terminal): increment `consecutiveFailures`, bump domain retry budget, push to `failedJobs` (`_enforceFailedJobsCap`), check breaker threshold and possibly open it, **persist circuit** (768), `autoScaler.recordResult(false)`, fire `onJobFailed`. **S8 FIX (2026-08-18):** when `error.circuitOpen === true` (retries exhausted because the worker's domain breaker never closed) the failure stays VISIBLE (`stats.failed`, `failedJobs`, `onJobFailed` all still fire — never a silent success) but is NOT fed into `consecutiveFailures` (queue's global circuit), the domain retry budget (domain already gated by the worker breaker) or `autoScaler.recordResult(false)` — feeding it would self-amplify the open circuit (same convention as `email-scraper-v2` ~1355, which skips `recordResult` for blocking errors). Test: `tests/run-s8-circuit-open-retry-node.mjs`.
- `finally`: `activeJobs.delete(job.id)`, `_unpersistActiveJob(job.id)` **AND `_unindexJob(job)` (M12 — frees the canonicalUrl dedup key so the business is enqueueable again, e.g. Retry Failed) only when `retryScheduled` is false** (S7 FIX — during a backoff window the ledger entry is the sole reference that survives SW eviction; pre-fix the job lived only in the setTimeout closure and an eviction inside the up-to-30s window lost it silently; for M12 the kept claim means the timer's re-add of the SAME job is never treated as a duplicate), `autoScaler.evaluate(systemStatus)`, H-3 fallback `onQueueEmpty` fire if this was the last job. No double execution: recovery only runs at boot of a fresh SW (old timers dead), and `_recoverOrphanedActiveJobs` dedups by id. Test: `tests/run-s7-retry-backoff-eviction-node.mjs`.

#### `_checkDomainRetryBudget(domain)` — line 806
- Returns true if no budget yet, or window expired (auto-cleans), or `count < max`.

#### `_incrementDomainRetryBudget(domain)` — line 834
- Lazily creates budget with `resetAt = now + retryBudgetWindowMs`. Calls `_cleanupExpiredBudgets`.

#### `_cleanupExpiredBudgets()` — line 856
- Iterates and deletes expired budgets.

#### `_acquireDomainToken(domain)` — line 869
- Token bucket: refills `(timePassed / 60_000) * domainRateLimit` tokens (i.e. 5/min). Returns true on consume.

#### `_enforceFailedJobsCap()` — line 898
- Splices oldest excess from `failedJobs` when > 500.

#### `async _respectSameDomainDelay(domain)` — line 933
- Sleeps `sameDomainDelayMs - elapsed` since last request to same domain. Garbage-collects `lastDomainRequest` entries > 60 s old when Map exceeds 100 entries.

#### `_generateJobId()` — line 1005
- `job_<ts>_<base36 9-char>` — `substring(2, 11)` after BUG #22 fix from deprecated `substr()`.

#### `_canonicalKeyOfParams(params)` / `_indexJob(job)` / `_unindexJob(job)` / `_unindexJobById(jobId)` — M12 dedup helpers (after `_generateJobId`)
- **M12 FIX (2026-08-18).** Operate on `_canonicalUrlIndex: Map<canonicalUrl, jobId>` (constructor, next to `_backoffJobIds`), which tracks every typed job whose `params.canonicalUrl` is a non-empty string across queue + activeJobs + retry-backoff windows.
- `_indexJob` claims the key; returns false when a DIFFERENT job id already holds it (caller skips the job as a duplicate) — used by `addTypedJob`, `loadQueue`, `_recoverOrphanedActiveJobs`, `retryFailedJobs`.
- `_unindexJob` releases only if the index still maps to THIS job's id (guards a newer legitimate claim); `_unindexJobById` releases by id via linear scan (used by `stop()` for killed backoff timers).
- Index is in-memory only: dies with SW eviction and is rebuilt by the rehydration paths. `stats.dedupSkipped` counts rejected duplicate enqueues.
- Exit paths that release a key: `_executeJob` finally (`!retryScheduled`: success / permanent failure / invalid-fn), domain-budget drop in `_processQueue`, `clear()` (full wipe), `stop()` (backoff ids). Test: `tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs`.

#### `async _persistActiveJob(job)` — line 1178 (B6-1 P0)
- Only persists if `job.persistable && job.type`. Reads current entries (schema-checked), upserts `{ id, type, params, retries, maxRetries, addedAt, domain, startedAt: Date.now(), persistable }`, writes back `{ version: 1, entries }` to `chrome.storage.session[_activeJobsPersistKey]`. Errors logged at debug.

#### `async _unpersistActiveJob(jobId)` — line 1216
- Mirror of `_persistActiveJob`. Schema-checks current entry; deletes by id; writes back. Errors logged at debug.

#### `async _recoverOrphanedActiveJobs()` — line 1248
- Called from `loadQueue` after pending restore.
- Drops payload on schema mismatch (NSA hardening).
- Per entry: type-validates `(id, type, startedAt)`; drops if `now - startedAt > 1h`; drops if factory unregistered; bumps `retries+1` and drops if past `maxRetries`; skips if already restored by `loadQueue`; **(M12 FIX 2026-08-18)** claims the canonicalUrl via `_indexJob` — a ledger entry whose key is already held by a restored/queued job with a different id is a duplicate and is dropped; otherwise pushes a reconstructed job with `priority=10` (recovery-first).
- Re-sorts queue by priority. Wipes the storage entry (recovered jobs will re-persist as they execute). Sets `_lastRecoveredOrphanedCount` for telemetry. Returns count.

## Sub-systems

### Token bucket per domain
- `domainTokens: Map<domain, { tokens, lastRefill }>` (line 110). Refill rate `domainRateLimit` (5) tokens per 60 000 ms. `_acquireDomainToken` decrements on success. If empty, `_processQueue` re-queues the job, re-sorts (M4-FLAW1 — preserve priority), and sleeps 50 ms before retrying. Cleanup interval prunes stale entries every 10 min via `cleanupStaleDomainTokens` (M4-MISS2).
- Domain retry budget (Phase 3 #30) is a **separate** Map (`domainRetryBudgets`) that gates against repeated terminal failures, not rate.

### AutoScaler integration
- Singleton fetched via `getAutoScaler(...)` at construction (line 58).
- Concurrency cap is **read live each loop iteration** (line 540) via `autoScaler.getConcurrency()` — there is no explicit `setMaxConcurrent` call; the autoscaler is informed of outcomes and adjusts itself.
- `recordResult(true|false, { domain, error })` is called on every success/terminal-failure inside `_executeJob` (lines 694, 771).
- `evaluate(systemStatus)` is called in `_executeJob`'s `finally` (line 786) with the latest `SystemMonitor` snapshot — enables system-aware (CPU/memory) scaling decisions.

### Circuit-breaker eviction-safe persistence (BG-7)
- State persisted: `{ consecutiveFailures, circuitOpen, circuitOpenTime }` to `chrome.storage.session` under key `'jobqueue_circuit.v1'` via `_jqCircuitState` (module-scope so it survives `new JobQueue()` after eviction).
- **When persisted** (debounced 100 ms via `_schedulePersistCircuit`):
  - On every success that resets `consecutiveFailures` (line 689).
  - On cooldown-completion close (lines 500, 530).
  - On every terminal failure (line 768) — including the one that flips `circuitOpen=true` (765).
- **When restored**: once, at construction, async (`_restoreCircuitOnce`). Idempotent guard `_circuitRestored`. Type-checks each field; partial restore allowed.
- Threshold and timeout sourced from `CONFIG.errors.circuitBreakerThreshold` / `CONFIG.errors.circuitBreakerTimeout`.

### Typed-persistable jobs (793bb95)
- Pre-fix: `add(jobFn)` only — closure with no metadata, impossible to reconstruct after eviction.
- Post-fix: dual API — `add()` keeps closure path (legacy, non-persistable), and **`addTypedJob(type, params, options)`** stores `{ type, params, persistable: true, fn: factory(params) }`. The factory is registered at boot via `registerJobType(type, factory)`.
- Serialization shape (line 1415): `{ version: 1, timestamp, stats, jobs: [{ id, type, params, priority, retries, maxRetries, addedAt, domain }] }`. The `fn` is intentionally omitted — it is reconstructed via `factory(params)` on load.
- Closure jobs are silently filtered out in `saveQueue` (line 1388/1391 `j.persistable && j.type`) — documented as B6-2 (P1) follow-up.

### Active-jobs persistence (418919a / B6-1)
- Separate storage key (`_activeJobsPersistKey`) on `chrome.storage.session` so it has SW-lifetime, not browser-lifetime — appropriate for "in-flight at moment of eviction".
- Persisted at dispatch (line 622 `_persistActiveJob`); removed on completion / early-exit / terminal failure — but **kept alive across a retry-backoff window** (S7 FIX 2026-08-18: re-persisted with updated retries before the retry timer is scheduled, so eviction inside the backoff no longer loses the job; the entry is overwritten at re-dispatch and removed on final success/permanent failure — no zombies at exhausted max attempts).
- On boot, `loadQueue` → `_recoverOrphanedActiveJobs` re-enqueues with `retries+1` and `priority=10`, age-cap 1 h, drops if past max retries (the anemic-state cap protecting against jobs that consistently crash the SW).
- Telemetry exposed via `getPersistenceStats().lastRecoveredOrphanedCount`.

### Retry / exponential backoff
- Per-job `retries < maxRetries` (defaults from `CONFIG.errors.maxRetries`).
- `calculateBackoff(retryCount)` = `min(base*2^retry, max) ± jitter*0.25*range`, floor 100 ms.
- Retry timer scheduled via tracked `setTimeout` (so `stop()` / `clear()` / BGW-H2 can cancel it). Callback re-checks `queue.some(j.id === retryJobId)` to dedup.
- **Eviction-safe (S7 FIX 2026-08-18):** the backoff window is covered by the session ledger — the job is re-persisted (persist → schedule ordering) before the timer is armed and the `finally` unpersist is skipped while a retry is pending. Timer = best-effort fast path for a live SW; ledger + boot recovery = source of truth after eviction. `stop()` (pause semantics) leaves the entries so a stopped-then-evicted session recovers them at next boot, consistent with pending-queue jobs surviving via `saveQueue`/`loadQueue`; `clear()` scrubs them.

### Onfailure handlers
- `onJobFailed(job, { message, stack })` — called only on **terminal** failure (line 773), after `serializeError` standardization.
- `onJobComplete(job, result)` — called on success (line 696).
- `onQueueEmpty()` — fired from `_processQueue` empty-detection (line 572) and from `_executeJob`'s last-job fallback (line 792, H-3 fix for race where main loop exited before last `_executeJob` finished).

### Progress broadcasting
- No direct dispatcher messaging in this file — progress is broadcast indirectly via the three callbacks (`onJobComplete`, `onJobFailed`, `onQueueEmpty`) which are wired by `background/index.js` to broadcast to UI / dispatcher.
- `stats` (`processed, succeeded, failed, retried`) is the canonical counter; readable via `getStatus()` and persisted in `saveQueue`.

## Job lifecycle state diagram

```
                       add() / addTypedJob()
                                 │
                                 ▼
                       ┌───────────────────┐
                       │     PENDING       │  (in `queue`, priority-sorted)
                       └─────────┬─────────┘
                                 │  _processQueue picks; passes
                                 │  circuit / budget / token / burst
                                 │  → activeJobs.add(id)
                                 │  → _persistActiveJob(job)
                                 ▼
                       ┌───────────────────┐
                       │     RUNNING       │  (id in `activeJobs`, persisted
                       │                   │   in chrome.storage.session)
                       └─────┬──────┬──────┘
                  job.fn()   │      │  job.fn() throws
                  resolves   │      │
                             ▼      ▼
                ┌──────────────┐  ┌──────────────────────┐
                │  COMPLETED   │  │  retries < maxRetries│
                │ stats.succ++ │  │  scheduled timer     │
                │ CF = 0       │  └──────────┬───────────┘
                │ persist CB   │             │ backoff fires
                │ onJobComplete│             ▼
                └──────────────┘   ┌───────────────────┐
                                   │   PENDING (retry) │  retries++  (back to top)
                                   └───────────────────┘

                                  │  (else, retries == maxRetries)
                                  ▼
                       ┌───────────────────┐
                       │      FAILED       │  failedJobs[],
                       │   stats.failed++  │  CF++, persist CB,
                       │  onJobFailed      │  domain budget++,
                       │  + breaker check  │  open circuit if threshold
                       └─────────┬─────────┘
                                 │
                                 │  consecutiveFailures ≥ threshold
                                 ▼
                       ┌───────────────────┐
                       │  CIRCUIT OPEN     │  await stop(); schedule restart
                       │  (queue paused)   │  timer for circuitBreakerTimeout
                       └─────────┬─────────┘
                                 │  cooldown elapsed
                                 ▼
                       circuitOpen=false; CF=0; persist; start();

  SW eviction path (any RUNNING job at eviction):
    chrome.storage.session.[active_jobs] survives → on next boot,
    loadQueue() → _recoverOrphanedActiveJobs() → re-enqueue at
    priority=10 with retries+1; drops if >1h old, unknown type,
    or retry budget exhausted.
```

## Persistence touch points

- **`chrome.storage.session['jobqueue_circuit.v1']`** — circuit breaker `{ consecutiveFailures, circuitOpen, circuitOpenTime }`. Written by `_schedulePersistCircuit` (debounced 100 ms); read once by `_restoreCircuitOnce` at construction. **BG-7.**
- **`chrome.storage.session['ghost_map_job_queue.active_jobs']`** — in-flight typed jobs `{ version: 1, entries: { [id]: { id, type, params, retries, maxRetries, addedAt, domain, startedAt, persistable } } }`. Written by `_persistActiveJob` at dispatch; removed by `_unpersistActiveJob` at completion; scanned + wiped by `_recoverOrphanedActiveJobs` on boot. **B6-1 / 418919a.**
- **`chrome.storage.local['ghost_map_job_queue']`** — durable queue snapshot `{ version: 1, timestamp, stats, jobs: [...] }`. Written by `saveQueue` (manual or auto-save every 30 s); read by `loadQueue`; removed by `clearSavedQueue`. Holds union(active, pending) of persistable jobs, capped at 500.

## Recent fixes referenced

- **JQ-01** (2026-06-09, lines 43-49, 625, 1387-1389) — `this.activeJobs` changed from `Set<jobId>` to `Map<jobId, job>`; dispatch now does `activeJobs.set(job.id, job)` (was `.add(job.id)`). All other call-sites (`.size`, `.delete(job.id)`, `.has(job.id)`) are Map-compatible and unchanged. Effect: `saveQueue`'s `Array.from(this.activeJobs.values()).filter(job => job.persistable && job.type)` now yields real job objects, so the union(activeJobs, queue) persistence — previously dead code because the Set held bare id strings — is now live; in-flight typed jobs survive a browser crash/restart via `chrome.storage.local`.
- **BG-7** (2026-05-10, lines 19-33, 320-378, 689, 768, 500, 530) — circuit-breaker state moved from instance fields to module-scope `chrome.storage.session` snapshot so eviction during the 60 s cooldown no longer silently re-allows traffic.
- **793bb95** (typed-persistable jobs, lines 1088-1142, 1408-1421) — `registerJobType` + `addTypedJob` + `{ type, params, persistable: true }` shape. Replaces closures with reconstructable factories so jobs can survive serialization.
- **418919a / B6-1** (active jobs persist + anemic-state cap, lines 1144-1344, 622, 671, 779-781, 1499-1503) — separate session-storage entry for in-flight jobs; on boot, recovery re-enqueues with `retries+1`, age cap 1 h, priority=10. The +1 retry on every recovery cycle is the "anemic-state reload" cap that bounds infinite-resurrect loops on jobs that crash the SW.
- **48eb5cc** (unblock after SW eviction) — reflected in `saveQueue` 2026-05-15 comment block (lines 1351-1407): union(activeJobs, queue) of persistable jobs is now serialized; previously only pending jobs were saved, so a 40-business scrape stuck at 15/40 with 25 active workers in flight would lose all 25 to the eviction.
- **9bdc78c** (SessionPool rehydrate, related but external to this file) — the SessionPool side of the same SW-eviction recovery story; `JobQueue.loadQueue` calls `_recoverOrphanedActiveJobs` after pending restore in the same boot sequence.
- **BG-8** (line 502-521) — `_processQueue` circuit-open path must `await this.stop()` before scheduling restart timer, else `stop()`'s `_clearPendingTimers` wipes the just-tracked restart timer.
- **BG-12** (line 408-429) — `clear()` must call `_clearPendingTimers()` so retry timers cannot resurrect phantom jobs after a clear.
- **M4-RACE2** (line 222) — `isProcessing = true` set synchronously in `start()` (not inside mutex) to close `resume() + add()` double-start race.
- **M4-BUG1** (line 196, 270, 427, 641-645) — `_jobsAddedDuringProcessing` dirty flag to re-trigger `_processQueue` after mutex release when a job was added while the mutex was held.
- **M2-RACE1** (lines 138-139, 224, 271, 288-306) — cancellation token for batch additions (`addJobsInBatches` — external to this file).
- **BGW-H2** (lines 136, 273-274, 309-403, 720-738) — universal timer registry so `stop`/`clear`/`shutdown` cancel every pending callback.
- **M4-MISS1/2/3** (37, 39, 147, 898-922, 1593) — `MAX_FAILED_JOBS` cap, stale `domainTokens` GC, `shutdown()` calling `stop()` first.
- **Phase 3 #30** (115-116, 588-601, 747-749, 806-864) — per-domain retry budgets.
- **Phase 4 #38/#39** (115-116, 702-704) — config-sourced retry budget constants and `serializeError` standardization.
- **P0-001** (243-261) — `resume()` mutex transition + deferred `start()` outside the lock.
- **HIGH FIX #4 / H-2 / H-3** (475-480, 1531, 788-796) — early-exit state correctness, `initialize()` entry-point, last-job `onQueueEmpty` fallback.
- **F1** (2026-07-17, lines 90, 233, 244, 279, 531, 536-546, 52-57) — **Circuit-breaker auto-recovery fix**: introduced `_stoppedByCircuit` flag to disambiguate "halt by circuit" from user-initiated "stop/pause". Problem: `stop()` sets `isPaused=true`; circuit-restart timer's guard `if (this.queue.length > 0 && !this.isPaused)` was always false, freezing the queue forever. Solution: `stop()/pause()/start()` clear `_stoppedByCircuit`; circuit-trip path sets it true; restart timer's new guard is `this._stoppedByCircuit` not `!this.isPaused`. User stop during cooldown correctly prevents auto-restart. **Test:** `run-jobqueue-circuit-restart-node.mjs` (5 checks).
- **F2** (2026-07-17, lines 52-57, 1189-1218, 1227-1242) — **Atomic active-job persistence**: `_persistActiveJob` / `_unpersistActiveJob` RMW on `chrome.storage.session[_activeJobsPersistKey]` were not atomic; concurrent fire-and-forget calls read same snapshot, later `set()` clobbered prior → lost-insert or lost-delete. Solution: dedicated `_activeJobsMutex` (separate from `this.mutex` which is held per entire batch by `_processQueue`, so would defer persist writes and regress B6-1 eviction-safety). **Test:** `run-jobqueue-persist-atomic-node.mjs` (6 checks, exercises REAL JobQueue with Promise.all on 5 concurrent persists).
- **M12** (2026-08-18, ATOMIC_DATAFLOW_MAP §4) — **canonicalUrl dedup at the queue**: no dedup existed for `params.canonicalUrl`, so sequential close starts, `api_*` starts, or retry-failed overlapping a running start enqueued N jobs for the same business (S6 only closed the concurrent entry-point TOCTOU). Solution: `_canonicalUrlIndex` Map spanning queue+active+backoff; `addTypedJob` rejects a claimed key as a logged no-op (`stats.dedupSkipped`, returns existing id); key released on every job exit (see helper entry above); index rebuilt (and pre-fix duplicate snapshots deduplicated) by `loadQueue`/`_recoverOrphanedActiveJobs`. Pairs with **M13** (background/index.js `email_scrape` factory skips businesses already `emailScraped`). **Test:** `run-m12-m13-canonical-dedup-recovery-skip-node.mjs` (43 checks, real JobQueue + real factory source).

### Bug / smell to flag for caller

**JQ-01 (RESOLVED 2026-06-09):** previously `saveQueue`'s `Array.from(this.activeJobs.values()).filter(job => job.persistable && job.type)` iterated a `Set<string>` of IDs so the filter always returned `[]` — the 2026-05-15 union(active, pending) intent was dead code, delivered only via the separate `_activeJobsPersistKey` (`chrome.storage.session`) path. Option (a) was applied: `activeJobs` is now a `Map<id, job>` and the filter works, so the `chrome.storage.local` snapshot once again carries in-flight typed jobs (browser crash/restart survival). The `_activeJobsPersistKey` session path is retained for SW-eviction recovery and now overlaps the local snapshot for in-flight jobs (both add `retries+1` on recovery, so dedup-by-id keeps the count bounded).
## BUG-2 timeout and stale-job safety

- Imports from `./jobExecutionSafety.js` (lines 18-24) provide the pure timeout and stale-entry seams.
- Constructor options `jobTimeoutMs`, `activeJobMaxAgeMs`, and `activeJobReaperIntervalMs` (lines 160-170) validate bounded thresholds; `_activeOperations` and `_activeJobReaperInterval` (lines 173-176) track lifecycle state.
- `_startActiveJobReaper()` / `_stopActiveJobReaper()` (lines 529-542) own an unref'd periodic scan. `_reapStaleActiveJobs()` (lines 544-583) expires the matching attempt or requeues/fails an untracked stale entry without touching a replacement attempt.
- Dispatch stamps `startedAt` and a per-attempt token before inserting into `activeJobs` (lines 850-863).
- `_executeJob(job, attemptToken)` (lines 900-1137) wraps the full attempt in `startTimedOperation`, passes `onStep` telemetry context, logs `JOB_TIMEOUT`, and gates success/failure/cleanup on attempt identity. Late completions cannot account or clean up a newer attempt.
- `_persistActiveJob()` preserves the dispatch `startedAt` (lines 1601-1632), and `shutdown()` stops the reaper after queue stop (lines 2039-2042).

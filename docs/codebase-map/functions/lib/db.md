# lib/db.js (1478 LOC)

> **Role:** IndexedDB data layer. Singleton `Database` class that opens a per-install database (`AppDataStore_<dbId>`) at version 5, runs sequential migrations, exposes business/jobs/settings stores. Migration v3 adds a `hasWebsite` index (B8-3) so `getBusinessesWithoutWebsite` becomes O(log N); migration v5 re-stamps that field as a NUMERIC key (WEBSITE-IDX-01 — a boolean is not a valid IndexedDB key, so the `false` half of the v3 index never existed and the query threw). Includes server-side filter helpers (B10-3) that return only URL identifiers to bound IPC payload size.
> **Consumed by:** `background/index.js`, `background/email-scraper-v2.js`, `background/website-extractor.js`, `background/data-exporter.js`, `background/area-search.js`, `Trend_ghost/background/area-search.js`, `Trend_ghost/background/sw.js`, `tests/bugfix_test.js`, `tests/db.test.js`.

## Module-level
### Imports
- `CONFIG` from `./config.js` (line 12).
- `logger` from `./utils.js` (line 13).
- `getCanonicalDbKey` from `./urlNormalizer.js` (line 14).
- `fillHolesMerge` from `./sanitize.js` (line 15) — used by `saveBusinessFillHoles` (BUG-4, 2026-07-07).

### Constants (with values where literal)
- `MIGRATIONS: {1, 2, 3, 5}` (lines 106–271) — schema registry, see Migrations section.
- `BUSINESS_KEY_PATH = 'googleMapsUrl'` (line 19) — the businesses store keyPath, referenced by the atomic merge helpers so they never re-key a record (BUG-4).

### Module-level state (singletons, module-scope Map/Set/let)
- `dbInstance: Database = new Database()` (line 1385) — module-scope singleton; `default` export.

### Side effects at load time (listeners, intervals registered)
- Instantiates the `Database` singleton at module load (line 1385). The IndexedDB connection itself is opened lazily on first `init()`.

## Classes

### ~~`class BatchSaveMutex`~~ — REMOVED (FASE-1 PURGE 2026-06-11)
- Removed together with `batchSave`/`_batchSaveInternal`: zero production callers (every live write path goes through `saveBusiness`, one record per transaction). The B8-1/B8-5/M3-001 lessons are recorded in `FINDINGS.md` ("Fase 1 purge") and in git history.
- **Role:** Mutex with timeout to prevent permanent deadlocks (M3-001).

#### Instance state (constructor, line 66)
- `this.locked: boolean = false`.
- `this.queue: Array<() => void>` — FIFO waiters.

#### `async acquire(timeoutMs = 60000)` — line 99
- **Async:** yes
- **Params:** `timeoutMs` default 60 000 ms (B8-5 raised from 30 s).
- **Returns:** release function (`() => this.release()`).
- **Side effects:** Spin-waits on `this.locked` via a queued Promise; each iteration's Promise has its own `setTimeout(timeoutMs - elapsed)` that rejects if the lock isn't acquired in time and removes the waiter from the queue. On final acquisition sets `this.locked = true`.
- **Throws:** `Error('MUTEX_TIMEOUT: ...')` when total wait exceeds `timeoutMs` or the per-wait timeout fires.

#### `release()` — line 140 (private)
- Sets `this.locked = false`; pops and invokes the next queued resolver if any.

### `class Database` — line 327

#### Instance state (constructor, line 328)
- `this.db: IDBDatabase|null`, `this.dbName: string` (initially `CONFIG.db.name`), `this.initPromise: Promise|null`, `this.blockedGraceMs: number = DB_OPEN_BLOCKED_GRACE_MS` (3000 — S5, instance-level so tests can shrink it).

#### `async init()` — line 348
- **Fast path:** returns `this.db` if already initialized.
- **Idempotent path:** returns `this.initPromise` if init is already in-flight.
- **Slow path:** reads/generates persistent `dbId` (8-char base36) via `chrome.storage.local`, sets `this.dbName = 'AppDataStore_' + dbId` (SL-003), opens DB via `_openDatabase()`. On error clears `initPromise` and `this.db` so retry is possible.
- **B8-2 fix (lines 399–426):** surfaces migration failures to UI via `chrome.storage.session.set({db_migration_failure: {message, at}})` AND `chrome.runtime.sendMessage({action: 'db_migration_failure', payload})`.

#### `_generateRandomId()` — line 436 (private)
- 8-char lowercase alphanumeric ID via `Math.random()`.

#### `_normalizeGoogleMapsUrl(url)` — line 459 (private)
- Delegates to `urlNormalizer.getCanonicalDbKey` (v9.10, 2026-05-07 — single source of truth). Pre-v9.10 split key normalization caused v9.8.1 silent enrichment loss (commit eb60ab4).

#### `_openDatabase()` — line 470 (private)
- Opens IndexedDB at `CONFIG.db.version`; in `onupgradeneeded` runs migrations sequentially from `oldVersion + 1` to `newVersion`. Throws on migration error (transaction auto-aborts).
- **S5 FIX (2026-08-18) — `onblocked` + `onversionchange`** (pre-fix neither was handled: a blocked upgrade pended `initPromise` forever → every SW action answered `init_pending` with zero diagnostics, and factoryReset's `deleteDatabase` stayed BLOCKED by this connection):
  - Settle-once guard (`settled` flag) around resolve/reject; all handlers go through it.
  - `request.onblocked` → logs, arms a `this.blockedGraceMs` (3 s) timer; if the block hasn't cleared it rejects `Error('DB_OPEN_BLOCKED: upgrade …')` with `name='DbOpenBlockedError'`. The message contains "upgrade" on purpose so `init()`'s existing B8-2 surfacing persists it to `chrome.storage.session.db_migration_failure` + broadcast. `init()`'s error path already resets `initPromise`/`this.db`, so the next DB access retries the open. 3 s sits inside the 10 s `_waitForInit` gate. Non-transient by design (`DbOpenBlockedError` ∉ `TRANSIENT_DB_ERRORS`): a save during a blocked open fast-fails to the dead-letter, no wasted backoff.
  - `request.onupgradeneeded` cancels the blocked timer — once the block clears and the migration is progressing, a legitimately slow upgrade (v3→v4 backfill on a big DB) is never killed. Deliberately NO generic open watchdog (would need migration-awareness; no evidence of event-less hangs).
  - Late `onsuccess` after a blocked-reject closes the zombie connection so it can't hold the old version open and block the next attempt.
  - On success, attaches `db.onversionchange` → `db.close()` + guarded cache invalidation (`this.db === db` → null both `this.db` and `this.initPromise`), run immediately AND via `setTimeout(0)` to cover the microtask window where `init()` hasn't yet assigned `this.db` (timers run after microtasks). In-flight txs finish (IDB spec: close() defers); new txs on the closed handle throw `InvalidStateError` ∈ `TRANSIENT_DB_ERRORS` → write retry loops re-call `init()` and transparently reopen at the new version.
  - Tested by `tests/run-s5-open-blocked-versionchange-node.mjs` (19 asserts: blocked-reject, retry-after-reject, zombie close, versionchange close/invalidate/reopen, watchdog-vs-live-migration, idempotent double versionchange).

#### `async _transaction(storeName, mode, operation)` — line 548 (private)
- Wraps single-request IndexedDB ops in a Promise. Throws if `db` is null. **Mode-dependent resolve (RES-3, 2026-06-11):** `readwrite` resolves ONLY on `transaction.oncomplete` (commit confirmed — `request.result` captured at onsuccess and delivered after commit; pre-fix a commit-time abort after onsuccess was reported as success to `deleteBusiness`/`clear`); `readonly` keeps the fast early resolve on `request.onsuccess`. Rejects on `request.onerror`, `transaction.onerror`, or `transaction.onabort` (RES-1 — now load-bearing for readwrite, where a commit-time abort fires ONLY "abort"; defensive for readonly; synthesizes `AbortError` when `transaction.error` is null, e.g. explicit `abort()`).
- **BLOCK-L3 doc (lines 514–518):** use `_transaction` for simple get/put/delete/clear; use manual transactions for cursor iteration.

#### `async saveBusiness(business, { retry = true } = {})` — line 587
- Validates `business.googleMapsUrl`; normalizes URL (STRANGE-BEHAVIOR-FIX-003: http→https dedup); sets `timestamp`/`emailScraped` defaults; derives `hasWebsite` (B8-3) — these run ONCE, not per retry.
- **SAVE-DLQ (2026-05-28) retry wrapper:** loops up to `MAX_SAVE_ATTEMPTS` (3) over `_saveBusinessOnce(business)`. On a TRANSIENT error (`_isTransientDbError`) it backs off `50·2^(n-1)` ms (50/100/200) and retries; on a NON-transient error (incl. `QuotaExceededError`) or after the last attempt it re-throws so the caller can dead-letter / signal storage-full. `retry:false` (used by the dead-letter drain) collapses to a single no-backoff attempt. `store.put` is an idempotent upsert, so a retry after a partially-applied write is safe.
- **Returns:** `Promise<string>` — the `googleMapsUrl`.

#### `async _saveBusinessOnce(business)` — line 656 (private)
- Single save attempt extracted from `saveBusiness` (assumes already-validated/normalized input). Awaits `init()` BEFORE the Promise (race-fix). Opens a `readwrite` transaction, calls `store.put(business)`, resolves on `transaction.oncomplete` (AUDIT FIX #3 — full durability), rejects on `request.onerror`, `transaction.onerror`, or `transaction.onabort`. Logs `[DB QUOTA EXCEEDED]` on `QuotaExceededError` (the UI signal is now wired upstream via `handleBusinessBatch` → completion dialog — no broadcast emitted here).
- **RES-1 / FORENSIC-2026-06-10 Fase 0 (2026-06-11):** added the `transaction.onabort` reject. A commit-time failure (quota at flush is the canonical case) fires ONLY "abort" — the put request already succeeded, so neither `request.onerror` nor `transaction.onerror` ran and the promise never settled → save-DLQ pipeline hung forever. The rejection preserves the original error name (`QuotaExceededError` → fast-fail to dead-letter; synthetic `AbortError` when `transaction.error` is null → transient retry, put is idempotent). An `alreadyRejected` flag keeps onabort silent when the abort is just the tail of an already-reported request/transaction error (no triple logging; first reject wins for `_isTransientDbError`).

#### `async getBusiness(url)` — line 649
- Simple `store.get(url)` via `_transaction`.

#### `async countBusinesses()` — line 775
- **YIELD-01 (2026-08-27):** O(1) row total via `store.count()` through `_transaction`. Added because the Area Search per-batch yield check needs a total on every batch and `getAllBusinesses()` is an O(N) scan; the finalize path's own comment had already flagged the missing helper as scaling debt.
- Consumed by `background/area-search.js` `runTurboV3`, sampled before and after each batch and fed to `_batchYield`.

#### `async getAllBusinesses(options = {})` — line 781
- Fast path: when no pagination, returns `store.getAll()` (BLOCK-4 / CRIT-007 warning: can freeze UI on large datasets).
- Paginated path: cursor scan that skips `offset` records, collects up to `limit`. Early-exits when `limit` reached.

#### `async *getAllBusinessesPaginated(batchSize = 1000)` — line 731
- Async generator yielding batches via successive `getAllBusinesses({limit, offset})`. BLOCK-4 streaming primitive.

#### `async getBusinessesForEmailScraping(limit = null)` — line 750
- Cursor scan filtering `website && !emailScraped` (compound index with optional `website` field deemed unreliable). Early-exits at `limit`.

#### `async getBusinessesWithoutWebsite(limit = null)` — line 964
- **B8-3 FIX:** uses `hasWebsite` index when present (`IDBKeyRange.only(false)` cursor) — O(log N) instead of O(N) full-scan (0.5–2 s → 5–50 ms on 10K+ DB). Defensive fallback to original cursor full-scan for v1/v2 databases that haven't completed migration.

#### `async getFailedBusinesses(limit = null)` — line 886
- Cursor scan filtering "has website AND (scrapeError OR (emailScraped && !email))". **BUG-7 #7.1:** rows with `scrapedFrom === skipped_invalid_url` are excluded (never fetched, can never succeed). Other historical `scrapeError` values remain readable and stay in the retry set; the predicate does not special-case legacy status strings, so old rows remain available to callers and exports.

#### `async getOldEmailedBusinessIds(cutoffMs)` — line 941 (B10-3 FIX, 2026-05-10)
- Server-side filter returning only `googleMapsUrl` strings for entries with `scrapedAt||timestamp < cutoffMs && email`. Pre-fix UI fetched all businesses then filtered client-side — 8 MB+ IPC payload risk (Chrome MV3 silent truncation at ~10 MB).

#### `async getOldBusinessIds(cutoffMs)` — line 976 (B10-3 FIX)
- Same rationale; filters by `timestamp||createdAt < cutoffMs`.

#### `resetFailedForRetry()` + `Database.updateBusiness(url, updates)` — REMOVED (BUG-4 #4.1, 2026-07-07)
- Both **deleted**. `Database.updateBusiness(url, updates)` was a NON-atomic read (`getBusiness`) + full `put` across TWO transactions — the exact snapshot-stomping race BUG-4 closed. Its only caller was `resetFailedForRetry`, which itself had **zero callers** anywhere (exhaustive grep). Dead code, but a live TRAP: wiring `resetFailedForRetry` to a "retry all failed" button would have silently reintroduced the race. Removed rather than kept (a tombstone comment at the former site points future writers to `updateBusinessMerge`). Recoverable from git history if a retry-all feature lands. Guarded by `tests/run-dead-racy-primitive-item5-node.mjs` (fails if either symbol or a 2-arg `.updateBusiness(url,updates)` call reappears in production).
- **NOT removed:** the standalone `export async function updateBusiness(business)` (full-object single-tx `put`, near the bottom of the file) is a DIFFERENT symbol — kept as the BUG-4 characterization reference (`tests/run-fullput-race-bug4-node.mjs` uses it to demonstrate the old lossy path). It has no production callers.

#### `async updateBusinessMerge(key, updates, fallbackRecord = null)` — line ~1114 (BUG-4 FIX, 2026-07-07)
- **Atomic read-modify-write with retry.** Normalizes `key`, then loops up to `MAX_SAVE_ATTEMPTS` over `_updateBusinessMergeOnce`, retrying only TRANSIENT IDB errors (`_isTransientDbError`) with 50/100/200 ms backoff; quota / non-transient fast-fail. (FINDING #2, 2026-07-07: restores the retry the pre-BUG-4 full-put path had via `saveBusiness{retry:true}`; the get+put is idempotent so retrying the whole tx is safe.)
- **`updates` may be an OBJECT patch OR a function `(current) => patch`** (FINDING #1, 2026-07-07). The function form computes a bespoke per-field patch AGAINST THE CURRENT record from inside the tx — used by `_doEnrichmentMerge` (`computeEnrichmentPatch`) and `handleBusinessFound`'s dedup (`fillHolesPatch`) so their merges are atomic and never regress concurrent writes.
- **Why:** the enrichment writers (`email-scraper-v2` terminal/speculative/cloudflare saves, `website-extractor`, `retry_failed`, invalid-URL back-fill) read a fresh snapshot at job START, then scrape for seconds/minutes. A full put of `{...snapshot, ...updates}` regressed any field a concurrent detail-fetch enrichment wrote meanwhile (placeId, description, coordinates, reviewCount, hoursRaw, claimStatus, reviewThemes…). This merges onto the CURRENT record instead.
- **Merge semantics:** a key PRESENT in the patch wins even when null/`''` (explicit clear, e.g. `scrapeError:null`, cloudflare `email:''`); a key ABSENT is preserved from the CURRENT record. An EMPTY patch (no own keys) is a **no-op — no write** (preserves the de-dup hot-path skip). Composes with `buildBusinessUpdates` (SPARSE patch), so PIVA-01 / BUG-3 preserved — verified by `tests/run-fullput-race-bug4-node.mjs`.
- Resolves the key on write; resolves `null` (no write) when the patch is empty, OR when the row was deleted mid-job AND no `fallbackRecord` is given (no resurrection); merges onto `fallbackRecord` (legacy upsert behavior) when one is given.

#### `async _updateBusinessMergeOnce(canonicalKey, updates, fallbackRecord)` — line ~1139 (private)
- Single atomic merge attempt (no retry). Opens ONE `readwrite` transaction: `store.get(canonicalKey)` then, inside `getReq.onsuccess`, computes `base = current || fallbackRecord`, resolves `patch` (object or `updates(base)`), and `store.put({...base, ...patch})` — all in the SAME tx. IndexedDB serializes overlapping readwrite transactions, so no writer interleaves between the read and the write. Always stores under `canonicalKey`, re-derives `hasWebsite`. The retry wrapper re-runs this whole method on a transient failure.
- **BUG-4 #4.4 (2026-07-07):** the `patch = updates(base)` computation is wrapped in a try/catch. A throwing patch-FUNCTION (logic error in `computeEnrichmentPatch`/`fillHolesPatch`/a caller closure) would otherwise escape `getReq.onsuccess` and abort the tx — Chrome sets `transaction.error = AbortError`, which `_isTransientDbError` classifies as TRANSIENT, so the retry wrapper burned all 3 attempts and finally propagated a generic `AbortError` that MASKED the real message/stack. Now the catch rejects with the REAL error and aborts the tx, so a logic error fast-fails once with its true diagnosis (a throwing patch is not a transient IDB fault). Guarded by `tests/run-patch-fn-throw-bug4-node.mjs`.

#### `async saveBusinessFillHoles(business)` — line 1168 (BUG-4 FIX, 2026-07-07)
- **Atomic fill-holes upsert for the DLQ drain.** One `readwrite` transaction: `store.get(key)` then `store.put(fillHolesMerge(current, business).merged)` — or inserts `business` fresh when the row was never persisted. Single-attempt (no retry loop) — the per-record retry lives in `saveBusiness` and must NOT be re-applied inside the budgeted drain.
- **Why:** the save dead-letter queue holds a FROZEN business snapshot captured up to 14 days before the drain. Re-saving it with a full put (`saveBusiness(b, {retry:false})`) regressed every field later runs enriched onto that URL. Fill-holes keeps populated CURRENT fields (same policy as `handleBusinessFound`'s dedup path via `sanitize.fillHolesMerge`). Used by `background/index.js` (`drain_save_dead_letter`) and `background/area-search.js` (`finishTurbo`).

#### `async deleteBusiness(googleMapsUrl)` — line 1214
- Simple `store.delete(googleMapsUrl)` via `_transaction`.

#### `async clear(storeName = CONFIG.db.stores.businesses)` — line 1066
- `store.clear()` via `_transaction`.

#### `async getStats()` — line 1082
- Returns empty stats when DB not ready (FIX: race with parallel scraping). Otherwise cursor-walks businesses computing `total, withEmail, withPhone, withWebsite, scraped, pending, succeeded, failed, totalEmailCount, cloudflareBlocks, scrapingDurationMs`. Derives `emailDiscoveryRate, successRatePercent, avgEmailsPerBusiness, avgScrapingTimeSeconds`. Appends `storageSizeMB / storageQuotaMB / storageUsedPercent` from `_getStorageInfo()`.

#### `async _getStorageInfo()` — line 1235 (private)
- Uses `navigator.storage.estimate()` to return `{usedMB, quotaMB, usedPercent}`.

#### ~~`async batchSave(businesses, options = {})`~~ / ~~`async _batchSaveInternal(businesses)`~~ — REMOVED (FASE-1 PURGE 2026-06-11, zero production callers; B8-1/M6-INT3 lessons in FINDINGS "Fase 1 purge" + git history)

#### `close()` — line 1374
- Calls `this.db.close()`, nulls `db` and `initPromise`.

## Internal functions (non-exported)

### `_deriveHasWebsite(business)` — line 273
- Returns `!!(business.website && typeof business.website === 'string' && business.website.trim().length > 0)`. Empty/whitespace/missing → `false`. Used by `saveBusiness` so the B8-3 v3 index sees a consistent boolean.

#### `_isTransientDbError(err)` (module-level, SAVE-DLQ 2026-05-28)
- Conservative transient-error classifier for the `saveBusiness` retry. Returns `false` for `QuotaExceededError` (never retry a full store) and for any unknown error name; returns `true` only for the allow-list `{TransactionInactiveError, AbortError, UnknownError, InvalidStateError}` or a `connection/database closed` message. Unknown ⇒ non-transient ⇒ fast-fail to dead-letter (zero wasted retries). Const `MAX_SAVE_ATTEMPTS = 3`.

## Migrations registry (`MIGRATIONS`, lines 106–271)

- **v1 — "Initial schema"** (line 199): creates `businesses` store (keyPath `googleMapsUrl`), indexes `email`, `emailScraped`, `timestamp`, `title`; creates `jobs` store (autoincrement); creates `settings` store (keyPath `key`).
- **v2 — "Performance indexes"** (line 235): adds `category`, `scrapedAt`, and compound `emailScrapingIndex` (`[emailScraped, website]`).
- **v3 — "Add hasWebsite computed index + backfill"** (line 263, B8-3): creates the `hasWebsite` single-field index AND backfills existing records via a cursor walk inside the upgrade transaction (atomic with index creation). One-shot O(N) cost on schema upgrade.
- **No down() methods** (lines 175–193): IndexedDB only fires `onupgradeneeded` on version increase. Rollback pattern documented but never implemented.

## Legacy/top-level exports (lines 1388–1478)

- `initDB`, `saveBusiness`, `getBusinesses` (alias for `getAllBusinesses`), `getBusiness`, `getBusinessesForEmailScraping`, `getBusinessesWithoutWebsite`, `getOldEmailedBusinessIds`, `getOldBusinessIds`, `updateBusiness` (with AUDIT FIX #1 parameter validation), `updateBusinessMerge` (BUG-4 — guards a missing key, else delegates to `dbInstance.updateBusinessMerge`), `saveBusinessFillHoles` (BUG-4), `deleteBusiness`, `clearAllBusinesses` (delegates to `clear()`), `getStats`, `getFailedBusinesses` (P3-002 FIX). All thin wrappers around `dbInstance`. (`batchSave` wrapper removed 2026-06-11.)
- `default dbInstance` (line 1478).

## Persistence touch points

- **`chrome.storage.local`** key `'dbId'` — persistent random per-install identifier (set in `init`).
- **`chrome.storage.session`** key `'db_migration_failure'` — set on init failure to surface to sidepanel (B8-2).
- **IndexedDB** database `AppDataStore_<dbId>`, version 3 (controlled by `CONFIG.db.version`). Stores:
  - `businesses` (keyPath `googleMapsUrl`), indexes: `email`, `emailScraped`, `timestamp`, `title`, `category`, `scrapedAt`, `emailScrapingIndex`, `hasWebsite`.
  - `jobs` (autoincrement `id`).
  - `settings` (keyPath `key`).
- **`chrome.runtime.sendMessage`** broadcasts `'db_migration_failure'` on migration error (B8-2).
- **`navigator.storage.estimate()`** for stats storage info.

## Concurrency / atomicity

- **`init` race-safety**: `this.initPromise` is reused so concurrent first-call callers share one in-flight init; only cleared on error.
- **`saveBusiness` durability**: resolves on `transaction.oncomplete`, NOT on `request.onsuccess` (AUDIT FIX #3).
- ~~`batchSave` serialization / partial-failure isolation~~ — subsystem removed (FASE-1 PURGE 2026-06-11).
- **Cursor iterators** (`getBusinessesForEmailScraping`, `getBusinessesWithoutWebsite`, `getFailedBusinesses`, `getOldEmailedBusinessIds`, `getOldBusinessIds`, `getStats`, paginated `getAllBusinesses`) use manual transaction management with `cursor.continue()` per BLOCK-L3 doc.
- **`hasWebsite` index fallback** (`getBusinessesWithoutWebsite`): graceful degradation to cursor full-scan for pre-v3 databases. The index query is `IDBKeyRange.only(0)` (line 986) — **not** `only(false)`: see WEBSITE-IDX-01 below.

## Recent fixes referenced

- **PHASE 4 FIX #42 (lines 168–197, 490–502):** Structured migration registry + sequential application from `oldVersion + 1` to `newVersion`.
- **PHASE 3 FIX #22 (line 747):** Performance indexes (v2 migration).
- **M3-001:** Mutex acquire timeout to prevent permanent deadlocks if holder crashes/hangs. *(code removed with the batchSave purge 2026-06-11 — lesson lives in FINDINGS "Fase 1 purge")*
- **B8-1 (2026-05-10):** `event.preventDefault()` in `_batchSaveInternal` per-put `onerror` so a single failure doesn't roll back the transaction. *(removed with purge — see FINDINGS)*
- **B8-2 (lines 399–426):** Surface migration failures to UI via `chrome.storage.session` + one-shot `chrome.runtime.sendMessage`.
- **B8-3:** v3 migration adding `hasWebsite` index + backfill; O(N) full-scan → O(log N) index lookup for `getBusinessesWithoutWebsite`. Derived value kept consistent by `_deriveHasWebsite` in `saveBusiness` and in the merge paths (lines 677, 1312, 1374).
- **WEBSITE-IDX-01 (2026-08-28):** B8-3 stamped `hasWebsite` as a **boolean** and queried `IDBKeyRange.only(false)`. IndexedDB keys may only be number, string, Date, ArrayBuffer or Array, so the query threw (`The parameter is not a valid key`) AND records with an unindexable key path value were never indexed at all — the `false` half of the index did not exist. Whole "Extract Websites" feature returned `found: 0` while the sidepanel badge (computed as `total - withWebsite`, never touching the index) advertised 1,635 businesses to process. Fixed: `_deriveHasWebsite` returns `1`/`0`, the query uses `only(0)`, migration v3 derives through the same helper, and **migration v5** re-stamps existing records (6,149 on the campaign DB). Gate: `tests/run-website-index-key-node.mjs` (21 assertions, RED-on-revert).
- **B8-5:** `BatchSaveMutex` default timeout raised 30 s → 60 s. *(removed with purge — see FINDINGS)*
- **B10-3 (2026-05-10), lines 928–1000, 1412–1421:** Server-side filter helpers (`getOldEmailedBusinessIds`, `getOldBusinessIds`) returning only URL identifiers to bound IPC payload (Chrome MV3 silent truncation at ~10 MB on 8 MB+ payloads).
- **BLOCK-4 / CRIT-007 (lines 657–743):** Pagination + async generator for memory-bounded large-dataset access.
- **AUDIT FIX #1 (lines 1424–1440):** `updateBusiness` exported wrapper validates `business` is non-null and has `googleMapsUrl`.
- **AUDIT FIX #3 (lines 618–622):** `saveBusiness` resolves on `transaction.oncomplete` (durability) rather than `request.onsuccess`.
- **SL-003 (lines 372–377):** Consistent `AppDataStore_<dbId>` naming across environments; dev mode tracked separately via `isDevelopment`.
- **M6-INT3:** Normalize URL in `_batchSaveInternal` to match `saveBusiness` behavior. *(removed with purge — `saveBusiness` normalization remains, pinned by `tests/url_canonical.test.js` + `run-url-normalizer-bug2-node.mjs`)*
- **STRANGE-BEHAVIOR-FIX-003 (line 574):** URL normalization in `saveBusiness` to dedup http/https variants of the same business.
- **P3-002 (line 1469):** Exports `getFailedBusinesses` for retry functionality.
- **BLOCK-L3 doc (lines 514–518):** Convention for when to use `_transaction` vs manual cursor transactions.
- **BLOCK-L5 doc (lines 169–195):** Migration pattern documentation; why IndexedDB has no `down()`.
- **v9.10 (commit eb60ab4, 2026-05-07, lines 446–458):** `_normalizeGoogleMapsUrl` delegates to `urlNormalizer.getCanonicalDbKey` (single source of truth). Fixed v9.8.1 silent enrichment loss caused by a 2-step pipeline.

## TODO/FIXME/HACK markers
None present in the file. The "compound index with optional `website` field is unreliable" remark at line 757 is descriptive (and superseded by B8-3 single-field `hasWebsite` index); the cursor scan in `getBusinessesForEmailScraping` is the documented compromise for that filter.

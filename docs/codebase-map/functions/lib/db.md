# lib/db.js (1478 LOC)

> **Role:** IndexedDB data layer. Singleton `Database` class that opens a per-install database (`AppDataStore_<dbId>`) at version 3, runs sequential migrations, exposes business/jobs/settings stores. Batch writes are guarded by a queue-based `BatchSaveMutex` with timeout. Migration v3 adds a `hasWebsite` boolean index (B8-3) so `getBusinessesWithoutWebsite` becomes O(log N). Includes server-side filter helpers (B10-3) that return only URL identifiers to bound IPC payload size.
> **Consumed by:** `background/index.js`, `background/email-scraper-v2.js`, `background/website-extractor.js`, `background/data-exporter.js`, `background/area-search.js`, `Trend_ghost/background/area-search.js`, `Trend_ghost/background/sw.js`, `tests/bugfix_test.js`, `tests/db.test.js`.

## Module-level
### Imports
- `CONFIG` from `./config.js` (line 12).
- `logger` from `./utils.js` (line 13).
- `getCanonicalDbKey` from `./urlNormalizer.js` (line 14).

### Constants (with values where literal)
- `MIGRATIONS: {1, 2, 3}` (lines 198–308) — schema registry, see Migrations section.

### Module-level state (singletons, module-scope Map/Set/let)
- `dbInstance: Database = new Database()` (line 1385) — module-scope singleton; `default` export.

### Side effects at load time (listeners, intervals registered)
- Instantiates the `Database` singleton at module load (line 1385). The IndexedDB connection itself is opened lazily on first `init()`.

## Classes

### `class BatchSaveMutex` — line 65
- **Type:** class (not exported; used internally by `Database.batchSave`).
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
- `this.db: IDBDatabase|null`, `this.dbName: string` (initially `CONFIG.db.name`), `this.initPromise: Promise|null`.
- `this.batchSaveMutex: BatchSaveMutex` (line 334) — mutex protecting `batchSave`.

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

#### `async getAllBusinesses(options = {})` — line 669
- Fast path: when no pagination, returns `store.getAll()` (BLOCK-4 / CRIT-007 warning: can freeze UI on large datasets).
- Paginated path: cursor scan that skips `offset` records, collects up to `limit`. Early-exits when `limit` reached.

#### `async *getAllBusinessesPaginated(batchSize = 1000)` — line 731
- Async generator yielding batches via successive `getAllBusinesses({limit, offset})`. BLOCK-4 streaming primitive.

#### `async getBusinessesForEmailScraping(limit = null)` — line 750
- Cursor scan filtering `website && !emailScraped` (compound index with optional `website` field deemed unreliable). Early-exits at `limit`.

#### `async getBusinessesWithoutWebsite(limit = null)` — line 800
- **B8-3 FIX:** uses `hasWebsite` index when present (`IDBKeyRange.only(false)` cursor) — O(log N) instead of O(N) full-scan (0.5–2 s → 5–50 ms on 10K+ DB). Defensive fallback to original cursor full-scan for v1/v2 databases that haven't completed migration.

#### `async getFailedBusinesses(limit = null)` — line 886
- Cursor scan filtering "has website AND (scrapeError OR (emailScraped && !email))".

#### `async getOldEmailedBusinessIds(cutoffMs)` — line 941 (B10-3 FIX, 2026-05-10)
- Server-side filter returning only `googleMapsUrl` strings for entries with `scrapedAt||timestamp < cutoffMs && email`. Pre-fix UI fetched all businesses then filtered client-side — 8 MB+ IPC payload risk (Chrome MV3 silent truncation at ~10 MB).

#### `async getOldBusinessIds(cutoffMs)` — line 976 (B10-3 FIX)
- Same rationale; filters by `timestamp||createdAt < cutoffMs`.

#### `async resetFailedForRetry()` — line 1007
- Loops `getFailedBusinesses()` then `updateBusiness` clearing `emailScraped/scrapeError/scrapedFrom/scrapedAt`. Returns the reset count.

#### `async updateBusiness(url, updates)` — line 1035
- Loads the record, spreads `updates` over it, calls `saveBusiness` (which is an upsert via `put`).
- **Throws:** when the business is not found.

#### `async deleteBusiness(googleMapsUrl)` — line 1055
- Simple `store.delete(googleMapsUrl)` via `_transaction`.

#### `async clear(storeName = CONFIG.db.stores.businesses)` — line 1066
- `store.clear()` via `_transaction`.

#### `async getStats()` — line 1082
- Returns empty stats when DB not ready (FIX: race with parallel scraping). Otherwise cursor-walks businesses computing `total, withEmail, withPhone, withWebsite, scraped, pending, succeeded, failed, totalEmailCount, cloudflareBlocks, scrapingDurationMs`. Derives `emailDiscoveryRate, successRatePercent, avgEmailsPerBusiness, avgScrapingTimeSeconds`. Appends `storageSizeMB / storageQuotaMB / storageUsedPercent` from `_getStorageInfo()`.

#### `async _getStorageInfo()` — line 1235 (private)
- Uses `navigator.storage.estimate()` to return `{usedMB, quotaMB, usedPercent}`.

#### `async batchSave(businesses, options = {})` — line 1273
- **SECURITY:** acquires `batchSaveMutex` with `options.mutexTimeoutMs` (default 60 s per B8-5). Always releases in `finally`.
- Delegates to `_batchSaveInternal`.

#### `async _batchSaveInternal(businesses)` — line 1299 (private)
- Single `readwrite` transaction over all puts.
- For each: validates `googleMapsUrl`, normalizes (M6-INT3), sets defaults, derives `hasWebsite` (B8-3), then `store.put(business)`.
- **B8-1 FIX (2026-05-10), lines 1330–1346:** `request.onerror` calls `event.preventDefault()` so a single put failure does NOT abort the transaction. Pre-fix one bad entry rolled back the entire batch — `{success: N-1, errors: [{index: K}]}` collapsed to `{success: 0, errors: ALL_LOST}`. MDN-documented best practice.
- Resolves on `transaction.oncomplete` with `{success: businesses.length - errors.length, errors}`. Rejects on `transaction.onerror` or `transaction.onabort`.

#### `close()` — line 1374
- Calls `this.db.close()`, nulls `db` and `initPromise`.

## Internal functions (non-exported)

### `_deriveHasWebsite(business)` — line 317
- Returns `!!(business.website && typeof business.website === 'string' && business.website.trim().length > 0)`. Empty/whitespace/missing → `false`. Used by `saveBusiness` (line 608) and `_batchSaveInternal` so the B8-3 v3 index sees a consistent boolean.

#### `_isTransientDbError(err)` (module-level, SAVE-DLQ 2026-05-28)
- Conservative transient-error classifier for the `saveBusiness` retry. Returns `false` for `QuotaExceededError` (never retry a full store) and for any unknown error name; returns `true` only for the allow-list `{TransactionInactiveError, AbortError, UnknownError, InvalidStateError}` or a `connection/database closed` message. Unknown ⇒ non-transient ⇒ fast-fail to dead-letter (zero wasted retries). Const `MAX_SAVE_ATTEMPTS = 3`.

## Migrations registry (`MIGRATIONS`, lines 198–308)

- **v1 — "Initial schema"** (line 199): creates `businesses` store (keyPath `googleMapsUrl`), indexes `email`, `emailScraped`, `timestamp`, `title`; creates `jobs` store (autoincrement); creates `settings` store (keyPath `key`).
- **v2 — "Performance indexes"** (line 235): adds `category`, `scrapedAt`, and compound `emailScrapingIndex` (`[emailScraped, website]`).
- **v3 — "Add hasWebsite computed index + backfill"** (line 263, B8-3): creates the `hasWebsite` single-field index AND backfills existing records via a cursor walk inside the upgrade transaction (atomic with index creation). One-shot O(N) cost on schema upgrade.
- **No down() methods** (lines 175–193): IndexedDB only fires `onupgradeneeded` on version increase. Rollback pattern documented but never implemented.

## Legacy/top-level exports (lines 1388–1478)

- `initDB`, `saveBusiness`, `getBusinesses` (alias for `getAllBusinesses`), `getBusiness`, `getBusinessesForEmailScraping`, `getBusinessesWithoutWebsite`, `getOldEmailedBusinessIds`, `getOldBusinessIds`, `updateBusiness` (with AUDIT FIX #1 parameter validation), `deleteBusiness`, `clearAllBusinesses` (delegates to `clear()`), `getStats`, `getFailedBusinesses` (P3-002 FIX), `batchSave`. All thin wrappers around `dbInstance`.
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
- **`batchSave` serialization**: `BatchSaveMutex` enforces single in-flight batch. Default 60 s timeout (B8-5 raised from 30 s — burst-concurrent batches on slow HDD/IO-contention hit false timeouts).
- **`batchSave` partial-failure isolation**: B8-1 `preventDefault` on `request.onerror` prevents one bad put from rolling back the transaction.
- **Cursor iterators** (`getBusinessesForEmailScraping`, `getBusinessesWithoutWebsite`, `getFailedBusinesses`, `getOldEmailedBusinessIds`, `getOldBusinessIds`, `getStats`, paginated `getAllBusinesses`) use manual transaction management with `cursor.continue()` per BLOCK-L3 doc.
- **`hasWebsite` index fallback** (`getBusinessesWithoutWebsite`): graceful degradation to cursor full-scan for pre-v3 databases.

## Recent fixes referenced

- **PHASE 4 FIX #42 (lines 168–197, 490–502):** Structured migration registry + sequential application from `oldVersion + 1` to `newVersion`.
- **PHASE 3 FIX #22 (line 747):** Performance indexes (v2 migration).
- **M3-001 (lines 74–99):** Mutex acquire timeout to prevent permanent deadlocks if holder crashes/hangs.
- **B8-1 (2026-05-10), lines 1330–1346:** `event.preventDefault()` in `_batchSaveInternal` per-put `onerror` so a single failure doesn't roll back the transaction.
- **B8-2 (lines 399–426):** Surface migration failures to UI via `chrome.storage.session` + one-shot `chrome.runtime.sendMessage`.
- **B8-3 (lines 263–306, 585–587, 800–878, 1325–1326):** v3 migration adding `hasWebsite` index + backfill; O(N) full-scan → O(log N) index lookup for `getBusinessesWithoutWebsite`. Derived boolean kept consistent by `_deriveHasWebsite` in both `saveBusiness` and `_batchSaveInternal`.
- **B8-5 (lines 94–98, 1278–1283):** `BatchSaveMutex` default timeout raised 30 s → 60 s; callers can pass `options.mutexTimeoutMs` to override.
- **B10-3 (2026-05-10), lines 928–1000, 1412–1421:** Server-side filter helpers (`getOldEmailedBusinessIds`, `getOldBusinessIds`) returning only URL identifiers to bound IPC payload (Chrome MV3 silent truncation at ~10 MB on 8 MB+ payloads).
- **BLOCK-4 / CRIT-007 (lines 657–743):** Pagination + async generator for memory-bounded large-dataset access.
- **AUDIT FIX #1 (lines 1424–1440):** `updateBusiness` exported wrapper validates `business` is non-null and has `googleMapsUrl`.
- **AUDIT FIX #3 (lines 618–622):** `saveBusiness` resolves on `transaction.oncomplete` (durability) rather than `request.onsuccess`.
- **SL-003 (lines 372–377):** Consistent `AppDataStore_<dbId>` naming across environments; dev mode tracked separately via `isDevelopment`.
- **M6-INT3 (line 1319):** Normalize URL in `_batchSaveInternal` to match `saveBusiness` behavior.
- **STRANGE-BEHAVIOR-FIX-003 (line 574):** URL normalization in `saveBusiness` to dedup http/https variants of the same business.
- **P3-002 (line 1469):** Exports `getFailedBusinesses` for retry functionality.
- **BLOCK-L3 doc (lines 514–518):** Convention for when to use `_transaction` vs manual cursor transactions.
- **BLOCK-L5 doc (lines 169–195):** Migration pattern documentation; why IndexedDB has no `down()`.
- **v9.10 (commit eb60ab4, 2026-05-07, lines 446–458):** `_normalizeGoogleMapsUrl` delegates to `urlNormalizer.getCanonicalDbKey` (single source of truth). Fixed v9.8.1 silent enrichment loss caused by a 2-step pipeline.

## TODO/FIXME/HACK markers
None present in the file. The "compound index with optional `website` field is unreliable" remark at line 757 is descriptive (and superseded by B8-3 single-field `hasWebsite` index); the cursor scan in `getBusinessesForEmailScraping` is the documented compromise for that filter.

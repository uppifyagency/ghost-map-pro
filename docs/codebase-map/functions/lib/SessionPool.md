# lib/SessionPool.js (1029 LOC)

> **Role:** Crawlee-inspired session pool that manages fingerprint+cookie rotation. Tracks per-session usage/error/age, retires bad sessions, evicts LRU under memory pressure, persists snapshots to `chrome.storage.local`, and rehydrates at SW wake. Provides per-domain block tracking and HTTP-status-code-driven actions (markBad / retire) on blocked codes (401/403/407/429/503). Singleton exports with conflict detection.
> **Consumed by:** `background/TabScraperFallback.js`, `background/index.js`, `background/area-search.js`, `tests/singleton-config.test.js`.

## Module-level
### Imports
- `logger` from `./utils.js` (line 27).
- `FingerprintGenerator` from `./FingerprintGenerator.js` (line 28).

### Constants (with values where literal)
- `BLOCKED_STATUS_CODES` (lines 33–39):
  - `401: {action: 'markBad', reason: 'Unauthorized', severity: 'medium'}`
  - `403: {action: 'markBad', reason: 'Forbidden', severity: 'high'}`
  - `407: {action: 'retire', reason: 'Proxy Auth Required', severity: 'critical'}`
  - `429: {action: 'retire', reason: 'Too Many Requests', severity: 'critical'}`
  - `503: {action: 'markBad', reason: 'Service Unavailable', severity: 'medium'}`

### Module-level state (singletons, module-scope Map/Set/let)
- `_instance: SessionPool|null` (line 917) — singleton.
- `_initialized: boolean = false` (line 918) — set to true after `initialize` completes.
- `_initPromise: Promise<void>|null = null` (line 928) — LIB-8 single in-flight init promise.
- `_authoritativeConfig: object|null` (line 934) — snapshot of `options` on first creation.

### Side effects at load time (listeners, intervals registered)
None. All side effects flow through `initialize()` / `startAutoPersist()`.

## Public API

### `class SessionPool` — line 72

#### Instance state (constructor, line 81)
- Config: `maxPoolSize` (default 20), `maxUsageCount` (30), `maxErrorScore` (3), `maxAgeSecs` (3600), `maxMemoryBytes` (50 * 1024 * 1024). All use `??` (BUG-SP-Falsy-Defaults, lines 83–98).
- `sessions: Map<string, Session>` (line 101) — id → session.
- `retiredSessionIds: Set<string>` (line 102) — tombstones for ids that have left the pool. **LC-6 (ATP 2026-07-17):** FIFO-bounded to `MAX_RETIRED_SESSION_IDS = 1000` via `_recordRetiredId(id)` (the only writer; the 3 add-sites — `retire` ×2, LRU eviction — route through it). Was unbounded for the SW lifetime (~40 B/retired session). Safe to evict the oldest: `markGood`/`markBad` also backstop on `!this.sessions.get(id)`, and ids are unique so an evicted tombstone never recurs; the cap dwarfs any in-flight op count (maxConcurrency ≈ 5).
- `fingerprintGenerator: FingerprintGenerator` (line 109) — preconfigured to Chrome/Firefox/Edge × Windows/macOS × `it-IT`/`en-US` desktop.
- `stats: {sessionsCreated, sessionsRetired, totalRequests, blockedDetections, goodMarks, badMarks, statusCodeHits: Map<number, number>}` (lines 117–126).

`Session` shape (line 191): `{id, fingerprint, headers, cookies: Map<domain, Object>, usageCount, errorScore, createdAt, lastUsedAt, blockedDomains: Set<string>, successfulDomains: Set<string>}`.

#### `async getSession()` — line 135
- Runs `_cleanupExpiredSessions()`, picks the best usable session by `(maxUsage - usageCount) - errorScore*10`, otherwise creates one (or evicts LRU + creates), increments `usageCount` and `lastUsedAt`, then calls `_enforceMemoryLimit()`.
- **Returns:** `Session`.

#### `markGood(sessionId, domain = null)` — line 221
- **FIX-002 guard:** skips if `retiredSessionIds.has(sessionId)`.
- Decrements `errorScore` by 0.5 (floor 0); records domain in `successfulDomains`.

#### `markBad(sessionId, domain = null)` — line 252
- **FIX-002 guard.**
- Increments `errorScore`; records domain in `blockedDomains`; triggers `retire(sessionId)` when `errorScore >= maxErrorScore`.

#### `retire(sessionId)` — line 287
- **FIX-002 double-retire prevention** (lines 288–292).
- **Atomic order**: `retiredSessionIds.add` BEFORE `sessions.delete` (lines 301–305) so concurrent callers cannot slip past the guard.
- Increments `sessionsRetired` and `blockedDetections`.

#### `handleStatusCode(sessionId, statusCode, domain = null)` — line 326
- Always counts the hit into `statusCodeHits`.
- Non-blocked codes: returns `{action: 'ok'|'server_error'|'ok', reason, retired: false}`.
- Blocked codes: log warn; dispatch `retire` or `markBad` per `BLOCKED_STATUS_CODES[statusCode].action`. Returns `{action, reason, retired, severity}`.

#### `isBlockedStatusCode(statusCode)` — line 382
- Returns `statusCode in BLOCKED_STATUS_CODES`.

#### `getBlockedStatusStats()` — line 390
- Returns `{totalBlocked, byCode: {[code]: {hits, reason, severity}}}`.

#### `setCookies(sessionId, domain, cookies)` — line 415
- Stores cookies in `session.cookies.set(domain, cookies)`.

#### `getCookies(sessionId, domain)` — line 429
- Returns the stored cookies or `null`.

#### `isBlockedForDomain(sessionId, domain)` — line 443
- Returns `true` when the session has the domain in `blockedDomains` **OR** when the session does not exist.

#### `async getSessionForDomain(domain)` — line 453
- Returns the first usable session not blocked for `domain`; otherwise creates a new one (or evicts LRU + creates).

#### `async persist()` — line 683
- Serializes `sessions` to `{id, fingerprint, usageCount, errorScore, createdAt, cookies: Array, blockedDomains: Array}`; writes to `chrome.storage.local` key `'sessionPool'` with `{sessions, stats, savedAt}`. Errors are caught and warned.

#### `async restore()` — line 710
- **LIB-19 (2026-05-10):** per-session try/catch so a single malformed entry is skipped instead of aborting the whole restore. Defensive coercion of non-array `cookies` / `blockedDomains` to `[]` (lines 739–740); sessions missing `fingerprint.headers` are skipped.
- **2026-05-15 CRITICAL FIX, lines 766–791:** rehydrates `stats.statusCodeHits` as a `Map` (JSON-deserialized as Object) — pre-fix every call to `this.stats.statusCodeHits.get(code)` threw `TypeError`, surfacing on every business and forcing the slow tab-fallback path (30–60 s per business).

#### `async clear(clearStorage = true)` — line 804
- Stops auto-persist, empties `sessions` and `retiredSessionIds`, resets `stats` (with fresh `statusCodeHits: new Map()`). Optionally removes the `sessionPool` key from storage.

#### `startAutoPersist(intervalMs = 60000)` — line 841
- Idempotent (calls `stopAutoPersist` first). Registers a `setInterval` on `this._persistInterval` and persists immediately (fire-and-forget).

#### `stopAutoPersist()` — line 862
- Clears `this._persistInterval` and nulls it.

#### `async initialize(options = {})` — line 877
- Awaits `restore()` if `restoreFromStorage`, then `startAutoPersist(autoPersistIntervalMs)` when > 0.

#### `async shutdown()` — line 900
- `stopAutoPersist()` then final `persist()`.

#### `getStats()` — line 658
- Returns `{...stats, activeSessions, poolUtilization, avgUsage, avgErrorScore, retiredCount}`.

### Top-level singleton API

#### `getSessionPool(options = {})` — line 942
- Creates the singleton on first call and snapshots `options` to `_authoritativeConfig`. M8-CONFLICT FIX: subsequent calls with non-empty options detect per-key value conflicts and store the warning on `_instance._lastConflictWarning`.

#### `async initializeSessionPool(options = {})` — line 974
- **LIB-8 (2026-05-10):** single in-flight init promise. Concurrent callers all await the same `_initPromise`. Resets the slot in `finally` (lines 988–991) so explicit test resets can re-init.

#### `async shutdownSessionPool()` — line 1002
- Calls `_instance.shutdown()` when present.

#### `async resetSessionPool(clearStorage = true)` — line 1013 (BUG-016 FIX)
- Factory-reset path: `_instance.clear(clearStorage)` then `_initialized = false`.

#### `resetSessionPoolForTest()` — line 1023
- Nukes `_instance`, `_initialized`, `_authoritativeConfig`. Test-only.

#### `default SessionPool` — line 1029.

## Internal functions (non-exported)

### `_createSession()` — line 188
- Generates fingerprint, builds the `Session` object, stores it. Increments `sessionsCreated`.

### `_isSessionUsable(session)` — line 480
- Returns `false` if usage ≥ max, errors ≥ max, or age > `maxAgeSecs`.

### `_cleanupExpiredSessions()` — line 498
- Collects ids whose age exceeds `maxAgeSecs` or whose `errorScore >= maxErrorScore`; retires each.

### `_evictOldestSession()` — line 527
- **LRU eviction (FLAW-007)** based on `lastUsedAt`. **LIB-7 FIX (2026-05-10):** also adds the evicted id to `retiredSessionIds` so the FIX-002 invariant "every session leaves the pool through the retired path" holds — pre-fix the evicted id silently dropped from the Map but markGood/markBad guards would not catch it (subsequent `sessions.get(id)` returned `undefined` and the call silently no-op'd, losing the success/failure signal for that fingerprint).

### `_estimateSessionSize(session)` — line 565
- 200-byte overhead + 2 × JSON length of headers and per-domain cookies (UTF-16 byte approximation).

### `_enforceMemoryLimit()` — line 590
- Sums sizes; while over `maxMemoryBytes`, calls `_evictOldestSession()` and recomputes.

### `_generateId()` — line 619 (SL-004 FIX)
- Primary: `crypto.randomUUID()` (Chrome 92+, Node 19+).
- Secure fallback: `crypto.getRandomValues(new Uint8Array(16))` → 128-bit hex (vs 53-bit `Math.random`).
- Last resort: `Date.now().toString(36) + performance.now().toString(36) + sessionsCreated.toString(36)` — only on extremely old environments.

## Persistence touch points

- `chrome.storage.local`, key `'sessionPool'`, value `{sessions: SerializedSession[], stats, savedAt: number}` — PERSISTENT (survives both SW eviction AND Chrome restart).
- Serialized session shape lacks `successfulDomains` and `headers` (re-derived from `fingerprint.headers` on restore).
- Auto-persist interval registered via vanilla `setInterval` (not TimerRegistry).

## Concurrency / atomicity

- Single-threaded JS but the lifecycle ordering matters: `retire()` adds to `retiredSessionIds` BEFORE deleting from `sessions` (FIX-002 invariant).
- `markGood`/`markBad`/`retire` all gate on `retiredSessionIds.has(sessionId)` first to prevent double-retire and statistics corruption during cleanup iterations.
- LIB-8 serializes concurrent `initializeSessionPool` calls; pre-fix two parallel restores from `chrome.storage.local` could race and any `getSessionPool()` call during the 50–200 ms restore window would see an empty pool and create ad-hoc fingerprints that bypass persisted ones (breaking anti-detection continuity).

## Recent fixes referenced

- **FIX-002 (file header lines 9–11, plus markGood/markBad/retire/eviction):** Race conditions in concurrent session ops fixed by `retiredSessionIds` Set + guard checks at the top of `markGood` (223), `markBad` (254), `retire` (289). Retire's atomic ordering (add-to-set before delete-from-map) at lines 301–305.
- **B11-6 (lines 45–71):** Re-evaluated 2026-05-10 from HOT to SAFE-BY-SEMANTICS. Pool already had eviction safety via `chrome.storage.local` + `restore()` at boot. Residual loss window = auto-persist interval (30 s tightened from 60 s in same hardening pass).
- **BUG-SP-Falsy-Defaults (audit 2026-05-09, lines 82–98):** Same `||` → `??` pattern as AutoScaler / Statistics / jobQueue. Caller passing `0` (e.g. `maxAgeSecs: 0` to disable age-based retirement) was silenced by default fallback.
- **SL-004 (lines 612–651):** Cryptographically secure session-ID generation. Replaced `Math.random()` with `crypto.randomUUID()` / `crypto.getRandomValues()` for 128 bits of entropy.
- **SL-009 (lines 92–98):** Comment confirming `maxMemoryBytes` is constructor-configurable; default 50 MB is intentional.
- **FLAW-007:** LRU eviction strategy in `_evictOldestSession` (line 527) and memory limit enforcement (`_enforceMemoryLimit`).
- **LIB-7 (2026-05-10), lines 541–554:** Eviction now records the id in `retiredSessionIds` — preserves the FIX-002 "every session leaves through the retired path" invariant.
- **LIB-8 (2026-05-10), lines 919–928, 977–995:** Single in-flight `_initPromise` serializes concurrent `initializeSessionPool` calls.
- **LIB-19 (2026-05-10), lines 711–763:** Per-session try/catch + defensive `cookies`/`blockedDomains` coercion in `restore()` — single corrupt persisted entry no longer aborts the entire restore.
- **2026-05-15 CRITICAL FIX, lines 766–791:** `restore()` now force-rehydrates `stats.statusCodeHits` as a `Map` (JSON-deserialized as Object). Pre-fix every `homepage fetch` call threw "this.stats.statusCodeHits.get is not a function" and forced the slow tab-fallback path — observed during a wedding-planner scrape (1–3 min → 30+ min for 50 sites).
- **BUG-016 (line 1013):** `resetSessionPool` factory-reset helper.
- **M8-CONFLICT FIX (lines 938–963):** `getSessionPool` detects actual value conflicts and stores the warning on `_instance._lastConflictWarning`.

## TODO/FIXME/HACK markers
None remain. 30 s auto-persist interval is the only documented residual loss surface.

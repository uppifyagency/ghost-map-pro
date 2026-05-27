# lib/CircuitBreaker.js (555 LOC)

> **Role:** Unified per-domain circuit breaker. Adaptive cooldown by error type, half-open recovery state, periodic cleanup, memory-safety pruning, and SW-eviction-safe persistence to `chrome.storage.session` (debounced write-back + restore-on-wake + onChanged listener). Replaces older duplicate implementations in `background/email-scraper-v2.js` (sophisticated, per-domain) and `background/area-search.js` (simple `CaptchaDetector`). Synchronous public API (`isCircuitOpen`, `recordSuccess`, `recordFailure`) backed by an in-memory `Map` that is asynchronously persisted.
> **Consumed by:** `background/index.js`, `background/area-search.js`.

## Module-level
### Imports
- `createSessionState` from `./swState.js` (line 87).

### Constants (with values where literal)
- `CIRCUIT_OPEN_THRESHOLD = 5` (line 37) — failures to open circuit.
- `CIRCUIT_HALF_OPEN_ATTEMPTS = 2` (line 38) — test attempts allowed in half-open state.
- `CIRCUIT_MAX_AGE_MS = 3600000` (line 39) — 1 hour entry max age before cleanup.
- `CLEANUP_INTERVAL_MS = 300000` (line 40) — 5 minutes between cleanup ticks.
- `MAX_ENTRIES = 1000` (line 41) — memory safety cap.
- `ADAPTIVE_COOLDOWNS` (lines 44–61): `CLOUDFLARE_PROTECTED: 300000`, `CAPTCHA: 300000`, `HTTP_429: 60000`, `HTTP_403: 120000`, `HTTP_503: 30000`, `TIMEOUT: 15000`, `EMPTY_HTML: 30000`, `CONNECTION_ERROR: 20000`, `DEFAULT: 180000`.
- `_CIRCUIT_STORAGE_KEY = 'circuit_breaker.state'` (line 97).
- `_CIRCUIT_SCHEMA_VERSION = 1` (line 98).

### Module-level state (singletons, module-scope Map/Set/let)
- `_circuitBreakerStateMap: Map<string, CircuitState>` (line 91, DEBT-3 rename 2026-05-27) — in-memory truth; **also exported** (line 580). Pre-DEBT-3 the symbol was named `circuitBreaker`, colliding with the namespace expectation that the rest of the codebase had — see DEBT-3 block-comment at line 545 of `CircuitBreaker.js`. The leading underscore + descriptive suffix make the BUG-3 trap (passing the Map where a namespace is expected) structurally impossible at the binding site. `CircuitState` shape: `{failures: number, openedAt: number, halfOpen: boolean, halfOpenAttempts: number, lastError: string|null, cooldownMultiplier: number}`.
- `cleanupTimer: number|null` (line 95) — `setInterval` ID for periodic cleanup. SW-eviction-safe (re-armed on wake by top-level `startCleanupTimer()` call).
- `_circuitBreakerState: SessionStateAPI` (line 99) — `createSessionState` wrapper bound to `_CIRCUIT_STORAGE_KEY` with default `{version: 1, entries: {}}`.
- `_persistDebounceTimer: number|null` (line 106) — `setTimeout` ID for the 100 ms debounced persist; eviction inside this window can drop the latest mutation (documented trade-off, lines 83–85, 105–106).
- `_selfWriteCounter: number = 0` (line 117) — LIB-5 guard suppressing self-fire of the `chrome.storage.onChanged` listener.

### Side effects at load time (listeners, intervals registered)
- Calls `_installChangeListener()` synchronously (line 220) — registers a `chrome.storage.onChanged` listener (when available).
- Calls `_restoreFromStorage().catch(...)` fire-and-forget at line 551–552 (top-level await banned in MV3 SW per 2026-05-15 REVERT comment, lines 544–550).
- Calls `startCleanupTimer()` at line 555 — registers a 5-minute `setInterval` invoking `cleanup`.

## Public API

### `isCircuitOpen(domain)` — line 285
- **Type:** function
- **Async:** no
- **Params:** `domain: string`
- **Returns:** `boolean` — `true` when circuit blocks the domain.
- **Side effects:** Mutates the in-memory state on cooldown-expiry transitions: closed→half-open (lines 296–301), increments `halfOpenAttempts` (line 305), or half-open→re-opened with doubled `cooldownMultiplier` capped at 16 (lines 312–319). Each transition triggers `_schedulePersist()`.
- **Notes:** Cooldown is `base * cooldownMultiplier` where base comes from `getCooldownForError(state.lastError)`. Returns `false` until `failures >= CIRCUIT_OPEN_THRESHOLD`.

### `isGlobalCircuitOpen()` — line 330
- **Returns:** `boolean` — true when ANY domain has `CAPTCHA` or `CLOUDFLARE` error and is within its base cooldown window. Used by area-search for cross-domain hard-block detection.

### `getRemainingCooldown(domain)` — line 350
- **Returns:** `number` — remaining cooldown in ms (0 if not blocked or below threshold). Honors `cooldownMultiplier`.

### `recordSuccess(domain)` — line 364
- **Side effects:** In half-open, fully recovers (deletes the entry). Otherwise decrements `failures` (floor 0); deletes the entry when `failures === 0`. Always calls `_schedulePersist()` (B11-6).

### `recordFailure(domain, errorType='DEFAULT')` — line 388
- **Side effects:** Creates state on first failure. If currently half-open, re-opens with `cooldownMultiplier *= 2` (cap 16) and short-circuits (line 407–418). Otherwise increments `failures`; when reaching exactly `CIRCUIT_OPEN_THRESHOLD`, sets `openedAt = Date.now()`. Calls `pruneOldestEntries()` when size exceeds `MAX_ENTRIES`. Always calls `_schedulePersist()`.

### `cleanup()` — line 441
- **Side effects:** Removes entries whose `openedAt` is older than `CIRCUIT_MAX_AGE_MS` (treating `openedAt === 0` as max-age). `_schedulePersist()` only when at least one deletion occurred.

### `getStats()` — line 485
- **Returns:** `{totalDomains, openCircuits, halfOpenCircuits, closedCircuits}`.

### `reset()` — line 510
- Clears the in-memory Map and persists (so wake does not re-restore).

### `startCleanupTimer()` — line 520
- Idempotent: returns immediately when `cleanupTimer` set. Otherwise registers a `setInterval(cleanup, CLEANUP_INTERVAL_MS)`. Called at module load (line 555).

### `stopCleanupTimer()` — line 530
- Clears the interval and nulls `cleanupTimer`.

### Named re-exports (line 580, DEBT-3 2026-05-27)
- `_circuitBreakerStateMap` — the raw Map (renamed from `circuitBreaker` pre-DEBT-3; for tests / introspection only).
- `ADAPTIVE_COOLDOWNS` — the cooldown table constants.
- `getCooldownForError` — the band classifier helper.
- **`circuitBreaker`** — **NEW shape (DEBT-3)**: `Object.freeze({ isCircuitOpen, isGlobalCircuitOpen, getRemainingCooldown, recordSuccess, recordFailure, cleanup, getStats, reset, startCleanupTimer, stopCleanupTimer, getCooldownForError })`. The frozen API namespace. Closes Root Cause A of BUG-3 RCA: `shutdownInfrastructure({ circuitBreaker: ... })` consumers now receive a proper namespace with `stopCleanupTimer` callable; `Object.freeze` prevents accidental reassignment of any method.

## Internal functions (non-exported)

### `_schedulePersist()` — line 119
- Debounces persist by 100 ms. Serializes the in-memory Map to `{version, entries: Object}`. Wraps `_circuitBreakerState.set()` in `_selfWriteCounter++`/`--` guard (LIB-5). Errors are caught and warned, never propagated.

### `_restoreFromStorage()` — line 145
- Fired fire-and-forget at module load (top-level await is banned in MV3 SW). Reads persisted entries, validates each entry's full shape (LIB-12), and inserts only well-formed ones into the Map. Logs both `restoredCount` and `discardedCount`. Mismatched schema versions are discarded with a warn.

### `_installChangeListener()` — line 193
- Registers a `chrome.storage.onChanged` listener for the `'session'` area. Suppresses self-fired events when `_selfWriteCounter > 0` (LIB-5). For external writes, clears the Map and re-fills from `change.newValue.entries` after schema-version check.

### `getCooldownForError(errorType)` — line 231
- Exported via the named-export block. Returns `ADAPTIVE_COOLDOWNS.DEFAULT` when `errorType` falsy. Otherwise pattern-matches `String(errorType).toUpperCase()` against keywords (CLOUDFLARE, CAPTCHA, 429, 403, 503, TIMEOUT, EMPTY, CONNECTION/NETWORK). Defensive `String()` coercion is LIB-11.

### `log(level, message)` — line 263
- Console wrapper prefixed with `[CIRCUIT]`. Routes to `console.error/warn/info/debug`.

### `pruneOldestEntries()` — line 466
- Sort entries by `openedAt` ascending; deletes the surplus so the Map fits `MAX_ENTRIES`. Triggers `_schedulePersist()`.

## Persistence touch points

- `chrome.storage.session`, key `'circuit_breaker.state'`, value `{version: 1, entries: {<domain>: CircuitState}}` — via `createSessionState`.
- Debounced 100 ms write-back from every mutation path (transitions in `isCircuitOpen`, `recordSuccess`, `recordFailure`, `cleanup`, `pruneOldestEntries`, `reset`).
- Restored fire-and-forget at module load.
- External-writer changes pulled in by `chrome.storage.onChanged` listener.

## Concurrency / atomicity

- Synchronous public API by design; the Map is the in-memory truth for the current SW lifetime.
- LIB-5 self-write counter prevents the SW from racing against its own persist callback (clear() mid-mutation would have collapsed a multi-step record sequence to `undefined`).
- 100 ms debounce window is the only loss surface (single failure-record drop if eviction lands inside the window — documented at lines 83–85).

## Recent fixes referenced

- **B11-6 (ultrareview cluster, lines 64–86):** Top-level mutable Map was lost on SW eviction → "50 domains in 5-min CAPTCHA cooldown → eviction → wake → all healthy → re-attempt 50 in burst → instant re-block, multiplier doubles, anti-detection signal leaked." Fixed with debounced persist + restore-on-load + onChanged listener. Each persist call-site is annotated `// B11-6: ...` (lines 300, 306, 318, 378, 415, 434, 456, 476, 513).
- **LIB-5 (2026-05-10), lines 108–117, 199–219:** `chrome.storage.onChanged` dispatches to the writer too. Without suppression the SW would receive its own persist callback, clear the Map, refill from storage, racing concurrent `recordSuccess`/`recordFailure`. Sequence A.failures=1 → A.failures=2 could collapse to A.failures=undefined. Fix: `_selfWriteCounter` (counter, not boolean — so back-to-back persists don't unmask mid-debounce); listener skips events while counter > 0.
- **LIB-11 (2026-05-11), lines 234–241:** `getCooldownForError` previously called `.toUpperCase()` directly on the argument — would throw `TypeError` if a future caller passes a numeric HTTP status (`recordFailure(domain, 429)`). The `!errorType` guard only catches null/undefined/0/''; a truthy `429` reached `.toUpperCase()` and crashed. Fix: `String(errorType).toUpperCase()` — defensive coercion is ~ns.
- **LIB-12 (2026-05-10), lines 160–179:** Restore previously validated only `failures`. A corrupted `openedAt`/`cooldownMultiplier`/`halfOpenAttempts` could survive restore and produce NaN cooldown timing or an infinitely-locked breaker. Fix: full-shape validation; any field failing its invariant drops the entry (logged + counted) rather than being partially restored.
- **2026-05-15 REVERT (lines 544–550):** Chrome MV3 stable rejects SW modules with top-level `await` ("Top-level await is disallowed in service workers" — Status code 3). `_restoreFromStorage()` is now fire-and-forget; cold-boot consumers see an empty breaker (= treat endpoints as healthy = retry quickly), which matches existing cold-boot behavior — safe-by-default.

## TODO/FIXME/HACK markers
None remain. The 100 ms debounce window is the only acknowledged residual loss surface and is explicitly documented.

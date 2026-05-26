# lib/TimerRegistry.js (398 LOC)

> **Role:** Centralized registry that wraps `globalThis.setTimeout`/`setInterval` with bookkeeping, owner-scoped bulk-clear, statistics, leak detection, and (LIB-14) auto-clear of faulty intervals after 5 consecutive throws. Singleton class with hash-private fields. Service-worker eviction-safe by design (the singleton dies with the SW, and orphan callbacks self-no-op via the registry-membership check inside their wrapper).
> **Consumed by:** `background/area-search.js`, `docs/archive/proposta/background/area-search/TabManager.js`.

## Module-level
### Imports
- `logger` from `./utils.js` (line 15).

### Constants (with values where literal)
- Inside `setInterval`: `MAX_CONSECUTIVE_ERRORS = 5` (line 151) — auto-clear threshold for faulty intervals (LIB-14).

### Module-level state (singletons, module-scope Map/Set/let)
- `TimerRegistry.#instance: TimerRegistry | null` — private static singleton (line 39). Dies on SW eviction; re-created on wake.

### Side effects at load time (listeners, intervals registered)
None at module load. The singleton is created lazily via `getInstance()`.

## Public API

### `class TimerRegistry` — line 37
- **Type:** class (singleton; direct `new` throws when an instance already exists, line 58).
- **Async:** no
- **Notes:** SW-EVICTION-SAFE per block comment lines 27–36: orphan browser timers from a previous SW lifetime check registry membership before executing and safely no-op.

#### Private instance fields
- `#timers: Map<number, TimerEntry>` — keyed by internal ID; entry shape `{id, type, purpose, createdAt, delay, owner, consecutiveErrors?}` (lines 42–43, schema in JSDoc lines 17–25).
- `#nextInternalId: number = 1` (line 46) — monotonic counter for `internalId`.
- `#isShuttingDown: boolean = false` (line 49) — gates further timer creation when set by `clearAll()`.
- `#totalCreated: number = 0`, `#totalCleared: number = 0` — lifetime counters (lines 52, 55).

#### `constructor()` — line 57
- Throws `Error('Use TimerRegistry.getInstance()')` when `#instance` already exists.
- Logs initialization (no listeners registered — comment notes service workers lack `beforeunload`).

#### `static getInstance()` — line 74
- **Returns:** `TimerRegistry` — lazily creates the singleton if needed.

#### `setTimeout(callback, delay, purpose='unnamed', owner='unknown')` — line 89
- **Async:** no
- **Params:** `callback: Function`, `delay: number` (ms), `purpose: string`, `owner: string`.
- **Returns:** `number` — internal ID (use for `clearTimeout`); returns `-1` when `#isShuttingDown`.
- **Side effects:** Increments `#nextInternalId` and `#totalCreated`; registers an entry; calls `globalThis.setTimeout` with a wrapper that auto-removes the entry, increments `#totalCleared`, and catches/logs exceptions thrown by `callback`.
- **Throws:** Never (exceptions from `callback` are caught and logged at line 105).

#### `setInterval(callback, interval, purpose='unnamed', owner='unknown')` — line 135
- **Async:** no
- **Params:** Same as `setTimeout`.
- **Returns:** `number` — internal ID; `-1` when `#isShuttingDown`.
- **Side effects:** Wraps callback with: shutdown/membership gate (line 155), success path resets `entry.consecutiveErrors = 0` (line 164), failure path increments `entry.consecutiveErrors` and **auto-clears the interval via `clearInterval(internalId)` once it reaches 5** (lines 171–177). Registers entry with `consecutiveErrors: 0`.
- **Throws:** Never; `callback` errors are caught (line 167).

#### `clearTimeout(internalId)` — line 206
- **Returns:** `boolean` — `true` if timer was found and cleared. Delegates to `#clearTimer(internalId, 'timeout')`.

#### `clearInterval(internalId)` — line 215
- **Returns:** `boolean`. Delegates to `#clearTimer(internalId, 'interval')`.

#### `clearByOwner(owner)` — line 256
- **Returns:** `number` — count cleared. Iterates `#timers`, clears every entry whose `owner` matches, calling the appropriate browser-level clear.

#### `clearAll()` — line 280
- **Returns:** `number` — count cleared. Sets `#isShuttingDown = true`, browser-clears every entry, then `#timers.clear()`.

#### `resume()` — line 304
- Resets `#isShuttingDown = false`, allowing new registrations.

#### `getStats()` — line 313
- **Returns:** `{active, timeouts, intervals, totalCreated, totalCleared, isShuttingDown, byOwner}`.

#### `listTimers()` — line 344
- **Returns:** array of `{id, type, purpose, delay, age, owner}` for every active entry.

#### `findLeakedTimers(maxAgeMs = 300000)` — line 361
- **Returns:** array of entries deemed leaked. For `interval`: age > `maxAgeMs` AND age > `delay * 10`. For `timeout`: age > `delay + maxAgeMs` (should have executed).

## Internal functions (non-exported)

#### `#clearTimer(internalId, expectedType)` — line 225 (private method)
- Looks up the entry; warns when the actual type does not match `expectedType` (line 234); calls `globalThis.clearTimeout`/`clearInterval` per stored `type`; deletes from `#timers`; increments `#totalCleared`. Returns `false` when no entry found.

#### `#groupByOwner()` — line 332 (private method)
- Tallies entries by `owner`. Used by `getStats`.

## Top-level exports (lines 382–398)

- `getTimerRegistry = () => TimerRegistry.getInstance()` — line 382.
- `managedSetTimeout(callback, delay, purpose, owner)` — line 385.
- `managedSetInterval(callback, interval, purpose, owner)` — line 388.
- `managedClearTimeout(id)` — line 391.
- `managedClearInterval(id)` — line 394.
- Named `{ TimerRegistry }` (line 397).
- `default TimerRegistry` (line 398).

## Persistence touch points
None. Registry contents live only in `#timers` for the current SW lifetime.

## Concurrency / atomicity
- Single-threaded JS; no locking required.
- The wrapper inside `setInterval` gates on `this.#timers.has(internalId)` at line 155 — this is what makes orphaned post-eviction timers safe.
- `clearAll()` flips `#isShuttingDown` first so any concurrent in-flight wrapper sees the shutdown state and no-ops.

## Recent fixes referenced
- **B11-6 (2026-05-10) cluster triage, lines 27–36 + 38, 41, 42:** Classified as SW-EVICTION-SAFE. Static singleton + `#timers` Map die with SW; on wake the registry is fresh; orphan callbacks from previous SW lifetime check registry membership and safely no-op; `#isShuttingDown` flag (set in `clearAll()`) gates re-entry.
- **LIB-14 (2026-05-10), lines 143–151 + 191:** Previously the `setInterval` catch logged the error but left the interval running ("Optionally auto-clear" was a TODO). A faulty interval (stale closure, corrupted state) would log forever, pollute telemetry, burn CPU. Fix tracks `entry.consecutiveErrors` and auto-clears after 5 consecutive throws — tolerates transient failures (network blip, race) while bounding damage. Threshold of 5 (not 1) is the documented tolerance choice.

## TODO/FIXME/HACK markers
None remaining. The historical "Optionally auto-clear" gap referenced inside the LIB-14 fix comment is the only one and has been resolved.

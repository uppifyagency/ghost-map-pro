# lib/TurboStateMachine.js — Function Map

## Overview

Mutex-protected singleton tracking the lifecycle of an area-search "turbo"
session: batch progress, completed-searches counter, low-yield streak
detection, and per-attribute aggregate stats (`businessesFound`,
`withWebsite`, `withPhone`, `withEmail`). Emits typed events to
subscribers.

- **Path**: `lib/TurboStateMachine.js`
- **LOC**: 427
- **Fix**: C-002 — Thread-safe state management (replaces a plain
  `TURBO_STATE` object).
- **Exports**: named `TurboStateMachine`, default `TurboStateMachine`.
  Constructor throws if called directly — must use
  `TurboStateMachine.getInstance()` (lines 94-99).

## Private fields (lines 43-91)

All `#`-private; only `getSnapshot()` exposes them as a clone.

| Field | Type | Initial | Notes |
|---|---|---|---|
| `#instance` | static | `null` | Singleton backing |
| `#mutex` | `Mutex` | `new Mutex()` | Wraps every write |
| `#isRunning` | bool | `false` | |
| `#isPaused` | bool | `false` | |
| `#currentBatch` | number | `0` | |
| `#totalBatches` | number | `0` | Set by `setTotalBatches` |
| `#completedSearches` | number | `0` | |
| `#totalSearches` | number | `0` | Set by `setTotalSearches` |
| `#consecutiveLowYield` | number | `0` | See low-yield detection |
| `#startTime` | number\|null | `null` | Epoch ms |
| `#stats` | `TurboStats` | `{businessesFound:0, withWebsite:0, withPhone:0, withEmail:0}` | LIB-15 added `withEmail` increment |
| `#config` | object | `{}` | Cloned in `start()` |
| `#listeners` | `Map<string, Function[]>` | `new Map()` | Event bus |
| `#recentSearches` | array | `[]` | Bounded by H-001 |
| `#maxRecentSearches` | number | `100` | H-001 cap |

## Public API

### Lifecycle (all async, mutex-guarded)

| Method | Lines | Behaviour |
|---|---|---|
| `start(config)` | 117-152 | Refuses if already running (`{success:false, error:'Already running'}`). Resets every counter, sets `startTime = Date.now()`, clones `config`, clears `recentSearches`. Emits `started`. |
| `stop()` | 158-177 | Captures `getSnapshot()` first, sets `isRunning=false`, `isPaused=false`, clears `recentSearches` (H-001). Emits `stopped` with final snapshot. |
| `pause()` | 183-199 | No-op if not running or already paused. Sets `isPaused=true`. Emits `paused`. Returns success bool. |
| `resume()` | 205-221 | No-op if not running or not paused. Sets `isPaused=false`. Emits `resumed`. |

### Setters / incrementers (mutex-guarded)

| Method | Lines | Notes |
|---|---|---|
| `setTotalBatches(total)` | 227-234 | |
| `setTotalSearches(total)` | 240-247 | |
| `incrementBatch()` | 253-265 | Returns new batch count. Emits `batchProgress{current,total}` |
| `incrementCompletedSearches()` | 271-279 | Returns new completed count |
| `recordSearchResult(searchResult)` | 290-337 | See "LIB-15" below |

### Readers (no mutex needed)

| Method | Lines | Returns |
|---|---|---|
| `shouldStopForLowYield(threshold=3)` | 344-346 | `#consecutiveLowYield >= threshold` |
| `getSnapshot()` | 352-367 | Clone of every field (stats and config spread to avoid mutation) plus `runtime`, `recentSearchesCount` |
| `isRunning` getter | 372 | Direct field read |
| `isPaused` getter | 373 | Direct field read |
| `canProceed` getter | 374 | `isRunning && !isPaused` |
| `getMemoryUsage()` | 418-422 | Rough byte estimate (`JSON.stringify` length × 2 UTF-16 + 1 KB overhead) |

### Event bus

| Method | Lines | Purpose |
|---|---|---|
| `on(event, callback)` | 382-396 | Returns unsubscribe fn |
| `#emit(event, data)` | 403-412 | Private; swallows handler errors and logs via `logger.error` |

### Emitted events

| Event | Payload |
|---|---|
| `started` | `getSnapshot()` |
| `stopped` | final `getSnapshot()` |
| `paused` | `getSnapshot()` |
| `resumed` | `getSnapshot()` |
| `batchProgress` | `{current, total}` |
| `searchRecorded` | `{newBusinesses, duplicates, consecutiveLowYield}` |

## State diagram

```
        ┌───────────────────────┐
        │      (not running)    │  isRunning=false, isPaused=false
        └──────────┬────────────┘
                   │ start(config)
                   ▼
        ┌───────────────────────┐
        │       running         │  isRunning=true, isPaused=false
        │   (canProceed=true)   │  ◄────────── resume() ──┐
        └──────┬─────────┬──────┘                         │
               │         │ pause()                        │
               │         ▼                                │
               │  ┌───────────────────────┐               │
               │  │       paused          │ ──────────────┘
               │  │   isPaused=true       │
               │  │   (canProceed=false)  │
               │  └──────┬────────────────┘
               │         │ stop()
               │         │
               │  stop() │
               ▼         ▼
        ┌───────────────────────┐
        │      (not running)    │  isRunning=false (final snapshot delivered)
        └───────────────────────┘
```

Notes:
- `pause()` requires `isRunning && !isPaused`; otherwise returns `false`.
- `resume()` requires `isRunning && isPaused`; otherwise returns `false`.
- `start()` while already running returns `{success:false, error:'Already running'}`. There is no implicit reset — caller must `stop()` first.
- `recordSearchResult` / `incrementBatch` / `incrementCompletedSearches` ignore `isPaused`; pausing is purely a hint downstream code reads via `canProceed`.

## Mutex protection scope (FIX C-002)

The `Mutex` (from `lib/mutex.js`) is acquired at the head of every
**mutating** async method and released in `finally`:

| Mutex-guarded | Lines |
|---|---|
| `start` | 118-152 |
| `stop` | 159-177 |
| `pause` | 184-199 |
| `resume` | 206-221 |
| `setTotalBatches` | 228-234 |
| `setTotalSearches` | 241-247 |
| `incrementBatch` | 254-265 |
| `incrementCompletedSearches` | 272-279 |
| `recordSearchResult` | 291-337 |

Reads (`getSnapshot`, `shouldStopForLowYield`, the `isRunning`/`isPaused`/
`canProceed` getters, `getMemoryUsage`) deliberately bypass the mutex —
they read snapshot-like state and tolerate a one-tick stale view in
exchange for cheaper UI polling.

**Pre-fix problem** (file header lines 4-6): `TURBO_STATE` was a plain
object mutated by multiple concurrent async callers; counters could
go backwards or double-increment under race. The mutex serialises
mutations so every read after `await stateMachine.X()` sees the post-X
state consistently.

## LIB-15 `withEmail` stat fix (lines 290-308)

**Bug**: the `withEmail` field was declared in the `TurboStats` typedef
(line 17), initialised in `#stats` (line 77), and reset to 0 in
`start()` (line 138) — but `recordSearchResult` destructured only
`{newBusinesses, duplicates, withWebsite, withPhone}`. Any
`withEmail` value passed by callers was silently dropped, and the
public field stayed permanently at `0`. The typedef therefore lied
about the API.

**Fix** (line 302): destructure `withEmail = 0` along with the others,
then increment `#stats.withEmail += withEmail` (line 308).

Inline comment block at lines 294-302 documents the bug, the silent-drop
mechanism, and the consumer-facing impact ("dead telemetry that
contradicted the public typedef").

## Low-yield early termination (lines 320-326)

Inside `recordSearchResult`:

- `LOW_YIELD_THRESHOLD = 2` (local const, line 321).
- If `newBusinesses < 2`, increment `#consecutiveLowYield`; else reset to 0.
- External callers query `shouldStopForLowYield(threshold = 3)` (line 344) to decide whether to abort the session — 3 consecutive sub-2 batches by default.

## H-001 bounded search history (lines 86-91, 142-143, 167-168, 310-318)

`#recentSearches` is capped at `#maxRecentSearches = 100`:

- `start()` clears the array (line 143).
- `stop()` clears the array (line 168).
- `recordSearchResult` evicts oldest with `shift()` when at cap (line 312), then pushes `{timestamp, newBusinesses, duplicates}` (line 314).

Pre-H001 the array was unbounded → memory leak over long sessions.

## Fixes referenced

| Tag | Lines | What |
|---|---|---|
| C-002 | 1-7, all mutating methods | Mutex-protected state |
| H-001 | 86-91, 142-143, 167-168, 310-318 | Bounded `recentSearches` (cap 100) |
| LIB-15 | 287-308 | `withEmail` destructured + incremented |

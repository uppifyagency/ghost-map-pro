# lib/SystemMonitor.js — Function Map

## Overview

Browser-compatible system resource monitor for MV3 SW. Periodically snapshots
memory / tab count / storage quota and drives a three-state machine
(`normal → warning → critical`) that downstream code uses to throttle
concurrency.

- **Path**: `lib/SystemMonitor.js`
- **LOC**: 521
- **MV3 SW eviction policy** (lines 475-484): `SAFE-BY-SEMANTICS`. Rolling
  history is recomputed on wake; state transitions are event-driven on
  current snapshot values, not historical trend. Caveat: the
  `setInterval` driving snapshots dies with the SW and must be re-armed
  via `initialize()` on next wake.
- **Exports**: class `SystemMonitor`, `getSystemMonitor`,
  `configureSystemMonitor` (LC-1, ATP 2026-07-17: authoritative reconfigure),
  `initializeSystemMonitor`, `stopSystemMonitor`, `resetSystemMonitorForTest`,
  default `SystemMonitor`.

## Module-level

| Symbol | Lines | Purpose |
|---|---|---|
| `_instance` | 485 | Singleton backing var |
| `getSystemMonitor(options)` | 492-497 | Lazy singleton |
| `configureSystemMonitor(options)` | 529-546 | LC-1 (ATP 2026-07-17): authoritative reconfigure — creates or reconfigures live instance, guaranteeing config wins |
| `initializeSystemMonitor(options)` | 553-560 | Routes through `configureSystemMonitor()`, returns started monitor |
| `stopSystemMonitor()` | 564-568 | Stop singleton if present |
| `resetSystemMonitorForTest()` | 571-577 | Test-only reset — stop + nullify |

## `SystemMonitor` — Public API

### Lifecycle

| Method | Lines | Purpose |
|---|---|---|
| `constructor(options)` | 38-68 | Sets thresholds + callbacks; initialises `snapshots[]`, `lastState='normal'`, `stateChangedAt=now` |
| `reconfigure(options)` | 71-100 | LC-1 (ATP 2026-07-17): re-apply config to live instance (mirror of AutoScaler.reconfigure). Overwrites only keys present in `options`; does NOT re-arm timer. Called by `configureSystemMonitor()` |
| `start()` (async) | 110-120 | Idempotent (`isRunning` guard); arms `setInterval(_takeSnapshot, snapshotIntervalMs)` + immediate snapshot |
| `stop()` | 125-132 | Clears interval, `isRunning = false` |
| `forceSnapshot()` (async) | 457-459 | Manual `_takeSnapshot()` |
| `clearHistory()` | 464-468 | Resets `snapshots[]`, `lastState='normal'`, `stateChangedAt=now` |

### Readers

| Method | Lines | Returns |
|---|---|---|
| `getStatus()` | 336-360 | Current `{state, isOverloaded, shouldThrottle, memory, tabs, storage, timestamp, stateAge}` from latest snapshot |
| `shouldThrottle()` | 366-368 | `lastState !== 'normal'` |
| `isOverloaded()` | 374-376 | `lastState === 'critical'` |
| `getRecommendedConcurrency(base=5)` | 383-392 | `critical → 1`, `warning → floor(base/2)`, normal → base |
| `getTrend()` | 398-423 | Compares last 5 vs prior 5 memory ratios → `{direction: stable/worsening/improving, confidence, delta}`; needs ≥10 snapshots for high confidence |
| `getStats()` | 429-451 | `{snapshotCount, currentState, stateAge, memory: {current,avg,max,min}, trend}` |

### Internal helpers (snapshot collection)

| Method | Lines | Purpose |
|---|---|---|
| `_takeSnapshot()` (async) | 109-135 | Build `{timestamp, memory, tabs, storage, performance}`, push to history, trim, evaluate state |
| `_getMemoryInfo()` (async) | 141-177 | Priority chain: `chrome.system.memory.getInfo` → `performance.memory` → 512 MB estimate fallback |
| `_getTabInfo()` (async) | 183-212 | `chrome.tabs.query({})` → `{total, extensionRelated, mapsTab}` (counts URLs matching `google.com/maps` and `chrome-extension://`) |
| `_getStorageInfo()` (async) | 218-254 | Priority chain: `navigator.storage.estimate()` → `chrome.storage.local.getBytesInUse` (quota assumed 10 MB) → `{0,0,0}` |
| `_getPerformanceInfo()` | 260-270 | `{entries: performance.getEntries().length, heapUsed, timeOrigin}` |
| `_evaluateState(snapshot)` | 280-326 | Compute new state; fire callbacks on transition (see below) |

## State machine

States: `normal` → `warning` → `critical` (and back).

### Thresholds (constructor defaults, lines 39-49)

| Resource | Warning | Critical | Source |
|---|---|---|---|
| Memory ratio | `memoryWarningRatio = 0.8` | `memoryCriticalRatio = 0.9` | options or default |
| Tab total | `maxTabsWarning = 75` | `maxTabsCritical = 150` | **M-1 FIX** (lines 44-46): bumped from 15/25 → 50/100 → 75/150 because `chrome.tabs.query({})` counts the user's entire window; power users routinely have ≥50 tabs |
| Storage ratio | `storageWarningRatio = 0.7` | (no critical) | options or default |

### Transition logic (`_evaluateState`, lines 280-326)

1. Start with `newState = 'normal'`.
2. Memory: if ratio ≥ critical → `critical` (always wins). Else if
   ≥ warning → `warning`.
3. Tabs: if `total >= maxTabsCritical` → forces `critical`. Else
   `maxTabsWarning` → `warning` (unless already critical).
4. Storage: if ratio ≥ warning → `warning` (never critical).
5. On `newState !== lastState`:
   - Update `stateChangedAt = Date.now()`.
   - `critical` → `logger.error` + `onCritical?.(snapshot, issues)`.
   - `warning` → `logger.warn` + `onWarning?.(snapshot, issues)`.
   - Otherwise (returning to normal) → `logger.info('Recovered')` +
     `onRecovered?.(snapshot)`.
6. `lastState` updated last.

### Callbacks (options, lines 61-63)

Each defaults to `null` via `??` (BUG-Bulk-Falsy-Defaults codemod):

- `onWarning(snapshot, issues)`
- `onCritical(snapshot, issues)`
- `onRecovered(snapshot)`

## Quotas measured

| Resource | How measured | Fallback chain |
|---|---|---|
| Memory | `chrome.system.memory.getInfo()` if permission granted → ratio = `(capacity - availableCapacity) / capacity`; else `performance.memory.usedJSHeapSize / jsHeapSizeLimit`; else 0 with 512 MB stub | lines 141-177 |
| Tabs | `chrome.tabs.query({})` count + URL classification | lines 183-212 |
| Storage | `navigator.storage.estimate()` → `{quota, usage, ratio}`; else `chrome.storage.local.getBytesInUse(null)` with hard-coded 10 MB extension quota | lines 218-254 |
| Performance entries | `performance.getEntries().length` | line 266 |

## Snapshot rotation (lines 119-125)

- `snapshots[]` is an in-memory array.
- Default `historySize = 60` → with default `snapshotIntervalMs = 5000`,
  that's **5 minutes of history** at 5 s cadence.
- Trim is a `while (length > historySize) shift()` loop — handles any
  size (including dynamic option changes) by draining excess from head.
- `clearHistory()` (line 464) resets the array + state machine back to
  `normal`.

## Fixes referenced

| Tag | Lines | What |
|---|---|---|
| M-1 | 44-47 | Bumped tab thresholds to 75/150 (false-positive fix for power users) |
| BUG-Bulk-Falsy-Defaults | 57-63 | `||` → `??` for callback defaults |
| CRAWLEE FEATURE 3.1 | 1-19 | Whole module classification |
| B11-6 cluster | 475-484 | MV3 eviction safety analysis |

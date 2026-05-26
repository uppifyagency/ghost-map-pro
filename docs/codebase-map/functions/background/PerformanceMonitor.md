# background/PerformanceMonitor.js (76 LOC)

> **Role:** Passive in-memory metrics collector. Tracks job throughput, failure counts, average job duration, an error-type histogram, and (when available) JS heap usage. Pure container — does not broadcast, does not persist, does not subscribe to any event source. Producers (the job queue, scraping pipeline, error handlers) call `recordJob` / `recordError` on a singleton instance; consumers (a status-popup view, a `get_stats` message handler) read via `getStats()`.
> **Loaded by:** `background/index.js` line 43 (`import { PerformanceMonitor } from './PerformanceMonitor.js'`), instantiated at index.js line 175 (`const performanceMonitor = new PerformanceMonitor()`). One singleton per SW lifetime — dies on eviction, restarts fresh on wake (no persistence by design — see Notes).
> **Singleton/stateful?** yes (de facto singleton — instantiated once in `background/index.js`). All state is on the instance, all instance state is in-memory only.

## Module-level
### Imports
None.

### Constants
None at module scope — the metrics shape is duplicated inline in the constructor (line 7) and `reset()` (line 66). See Flags.

### Module-level state
None at module scope. State lives on each `PerformanceMonitor` instance.

### Side effects at load time
None.

## Public API (class methods)

### `constructor()` — line 6
- **Visibility:** public class member.
- **Async:** no.
- **Params:** none.
- **Returns:** new `PerformanceMonitor` instance.
- **Side effects:** initializes `this.metrics`:
  - `startTime: Date.now()` — wall-clock start, used for the `uptime` field in `getStats`.
  - `jobsCompleted: 0`
  - `jobsFailed: 0`
  - `totalProcessingTime: 0` (ms, summed)
  - `averageProcessingTime: 0` (ms, recomputed on each successful `recordJob`)
  - `errors: {}` — typed histogram, keys are error-type strings, values are counts
  - `memoryUsage: 'N/A'` — string placeholder, populated lazily in `getStats` only if `performance.memory` is available
- **Calls:** `Date.now()`.
- **Called by:** `background/index.js` line 175.
- **Throws:** never.

### `recordJob(durationMs, success = true)` — line 23
- **Visibility:** public.
- **Async:** no.
- **Params:** `durationMs: number`, `success: boolean` (default `true`).
- **Returns:** `undefined`.
- **Side effects:** on success — `jobsCompleted++`, adds `durationMs` to `totalProcessingTime`, recomputes `averageProcessingTime = Math.round(totalProcessingTime / jobsCompleted)`. On failure — `jobsFailed++` only (failed jobs do NOT contribute to the moving average, intentional).
- **Calls:** `Math.round`.
- **Called by:** the job queue completion path in `background/index.js` (one call per job, with measured duration).
- **Throws:** never.
- **Notes:** the average is recomputed on every record (not a rolling/EMA window) — exact arithmetic mean across all successful jobs since instantiation. Over a long SW lifetime this is bounded by the total job count, no overflow concern at extension scales (thousands, not billions, of jobs per SW lifetime).

### `recordError(type)` — line 39
- **Visibility:** public.
- **Async:** no.
- **Params:** `type: string` — caller-defined error category (e.g. `'NETWORK_TIMEOUT'`, `'PARSE_FAILURE'`, `'OFFSCREEN_UNREACHABLE'`). No enum — free-form, which means typos create new buckets silently.
- **Returns:** `undefined`.
- **Side effects:** `this.metrics.errors[type] = (this.metrics.errors[type] || 0) + 1` (implemented as lazy-init + increment over two statements at lines 40–43).
- **Calls:** none.
- **Called by:** error handlers throughout `background/index.js` and the scraping modules. Independent of `recordJob` — an error may or may not also be a job failure.
- **Throws:** never.

### `getStats()` — line 50
- **Visibility:** public.
- **Async:** no.
- **Params:** none.
- **Returns:** a new object spread from `this.metrics` plus a computed `uptime: '<n>s'` field. Returned object is shallow-copied (line 57 `{ ...this.metrics, uptime: ... }`), but `this.metrics.errors` is shared by reference — mutating the returned `errors` mutates the live histogram (minor leak; see Flags).
- **Side effects:** **read-with-write** — updates `this.metrics.memoryUsage` if `performance.memory` is available (PM-V2-001 guard at line 52: `typeof performance !== 'undefined' && performance.memory`). `performance.memory` is a Chrome-specific non-standard API that exposes `usedJSHeapSize`, `totalJSHeapSize`, `jsHeapSizeLimit`. In SW context it is generally available; the guard protects against environments (offscreen doc init, certain test harnesses, non-Chrome MV3 vendors) where it isn't.
- **Calls:** `Date.now()`, `Math.round`, optional `performance.memory.usedJSHeapSize`.
- **Called by:** the `get_stats`-style message handlers in `background/index.js` (popup status panel, diagnostics).
- **Throws:** never.

### `reset()` — line 65
- **Visibility:** public.
- **Async:** no.
- **Params:** none.
- **Returns:** `undefined`.
- **Side effects:** rebuilds `this.metrics` with the same shape as the constructor — new `startTime: Date.now()`, all counters zeroed, fresh empty `errors: {}`. Effectively factory-resets metrics without destroying the instance.
- **Calls:** `Date.now()`.
- **Called by:** the factory-reset path (`factory_reset` message → triggers `performanceMonitor.reset()` alongside `resetStatistics`, `resetSessionPool`, etc.).
- **Throws:** never.
- **Notes:** the metrics-shape literal is **duplicated** between the constructor and `reset` (see Flags).

## Internal helpers
None — the class has no private members.

## Metrics collected, frequency, exposure

**What is collected:**
- Job duration (sum, count, mean — successful jobs only) via `recordJob`.
- Job failure count via `recordJob(_, false)`.
- Free-form error histogram via `recordError(type)`.
- Heap usage (`usedJSHeapSize` only, MB-rounded) via lazy read in `getStats`. Not collected as a time series — only the most-recent observed value.
- Uptime (Date.now − startTime, seconds) computed on read.

**Collection frequency:** pull-based and event-driven. Producers call `recordJob` once per job completion and `recordError` once per error. Memory is sampled only when `getStats()` is invoked (no internal interval, no `setInterval` / `chrome.alarms` subscription). This module makes **zero** background work — it is purely reactive.

**Exposure model:** read-only via `getStats()`. There is **no broadcast** (no `chrome.runtime.sendMessage`), **no persistence** (no `chrome.storage.*`), **no public event**. Consumers must call `getStats()` explicitly — typically via a `chrome.runtime.onMessage` handler in `background/index.js` that proxies to `performanceMonitor.getStats()` and returns the result to the popup/diagnostics page.

## Persistence touch points
None. All metrics are lost on SW eviction. The constructor is rerun on wake and counters reset to zero. This is a deliberate trade-off (passive monitor, not a long-term telemetry store) — for cross-eviction durability, see `lib/Statistics.js` instead (`resetStatistics`/`getStatistics` referenced in `background/index.js` line 74).

## chrome.* API usage
None. The only platform API touched is `performance.memory` (line 53) — a Chrome-specific extension to the standard `performance` global, not part of `chrome.*`.

## Recent fixes referenced
- **PM-V2-001** (line 51) — guard `performance.memory` before reading. Pre-fix, `getStats()` could throw `TypeError: Cannot read properties of undefined (reading 'usedJSHeapSize')` in contexts where `performance.memory` is absent (some test harnesses, non-Chrome MV3). Now `typeof performance !== 'undefined' && performance.memory` short-circuits cleanly and `memoryUsage` stays at `'N/A'`.

## Flags (unused/dead-code)
- **Metrics-shape literal duplicated** between `constructor` (lines 7–16) and `reset` (lines 66–75). Any new field added to one must be added to the other — easy to miss. Factor into a `private _emptyMetrics()` helper or extract a frozen template constant at module scope.
- **`getStats` returns a partial shallow copy.** The top-level fields are spread, but `errors` is shared by reference. A consumer that mutates the returned `errors` object also mutates the live histogram. Likely benign in current usage (the popup only reads), but worth a defensive `errors: { ...this.metrics.errors }` on the return path.
- **No upper bound on the `errors` histogram.** Free-form `type` keys mean a poisoned producer (typo, dynamic string) can grow the object unboundedly across a long SW lifetime. Not a security concern, but a memory-hygiene one. Either gate `type` against an enum or cap the histogram size.
- No unused imports (file has none).
- No TODO/FIXME comments.

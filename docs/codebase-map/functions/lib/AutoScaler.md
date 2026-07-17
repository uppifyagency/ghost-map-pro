# lib/AutoScaler.js (444 LOC)

> **Role:** Adaptive concurrency controller (Crawlee-inspired). Maintains a rolling success window and an "effective" rate (min of plain and weighted means), scales `desiredConcurrency` up when success is high and the system isn't overloaded, scales down on overload or low success. Exports the class plus a module-level singleton (`getAutoScaler` / `configureAutoScaler` / `resetAutoScaler` / `resetAutoScalerForTest`).
> **Consumed by:** `background/jobQueue.js`, `background/index.js`, `background/email-scraper-v2.js`, `tests/singleton-config.test.js`.
> **Forensic #9 (2026-06-11):** the singleton was first-config-wins, and an eager no-option `getAutoScaler()` at email-scraper-v2 module load won over the authoritative config — so the live scaler silently ran the constructor defaults (a max of **10**, double the anti-detection ceiling). Fix: `configureAutoScaler()` (called once from `index.js` initialize) `reconfigure()`s the live instance regardless of creation order; constructor default ceiling lowered **10→5**; `getAutoScaler(opts)` after creation now WARNs instead of swallowing; all non-authoritative callers use the pure `getAutoScaler()` accessor.

## Module-level
### Imports
- `logger` from `./utils.js` (line 23).

### Constants (with values where literal)
None at module scope. Defaults live in the constructor: `minConcurrency: 1`, `maxConcurrency: 5` (forensic #9: lowered 10→5, the anti-detection ceiling), `desiredConcurrency: 3`, `scaleUpStepSize: 1`, `scaleDownStepSize: 1`, `scaleUpIntervalMs: 10000`, `scaleDownIntervalMs: 5000`, `successRateThresholdUp: 0.9`, `successRateThresholdDown: 0.7`, `windowSize: 20`, `errorCooldownMs: 30000`. **Authoritative** config applied once by `configureAutoScaler()` (index.js initialize) via `reconfigure()`.

### Module-level state (singletons, module-scope Map/Set/let)
- `_instance: AutoScaler|null` (line 387) — singleton. SW-EVICTION-SAFE per block lines 376–386: rolling stats reset at wake; re-converges quickly.
- `_authoritativeConfig: object|null` (line 394) — snapshot of options captured on first `getAutoScaler` call.

### Side effects at load time (listeners, intervals registered)
None.

## Public API

### `class AutoScaler` — line 29

#### Instance state (constructor, line 44)
- `this.options` — merged defaults (lines 56–69) using `??` (BUG-AS-Falsy-Defaults).
- `this.currentConcurrency`, `this.desiredConcurrency` — both initialized to `options.desiredConcurrency`.
- `this.lastScaleUp = 0`, `this.lastScaleDown = 0`, `this.lastError = 0` — timestamps.
- `this.successWindow: Array<{success: 0|1, timestamp, ...metadata}>` — rolling window (line 81).
- `this.stats: {scaleUpCount, scaleDownCount, totalEvaluations, peakConcurrency, lowestConcurrency}` (lines 84–90).

#### `recordResult(success, metadata = {})` — line 104
- Pushes `{success: 0|1, timestamp, ...metadata}`; trims window to `windowSize`; on `!success` updates `lastError = Date.now()`.

#### `getSuccessRate()` — line 127
- **Returns:** plain mean. Empty window → 1 (optimistic).

#### `getWeightedSuccessRate()` — line 140
- **Returns:** linearly weighted mean (more recent = higher weight: `weight = index + 1`).

#### `evaluate(systemStatus = {})` — line 167
- **Returns:** `number` — `this.desiredConcurrency` after evaluation.
- **Side effects:** Honors `this._paused` (LIB-6) — returns early without altering counters.
  - Increments `stats.totalEvaluations`.
  - Uses `effectiveRate = Math.min(successRate, weightedRate)` (line 185, safer pick).
  - Reads `systemStatus.isOverloaded || systemStatus.shouldThrottle`.
  - **Scale down** when `isOverloaded`, OR `effectiveRate < successRateThresholdDown`, OR `systemStatus.state === 'critical'`. Critical state doubles the step size (line 211).
  - **Scale up** when not overloaded, `effectiveRate >= successRateThresholdUp`, both `scaleUpIntervalMs` and `errorCooldownMs` since last events, below `maxConcurrency`, and window has ≥ 5 samples.
  - Updates `peakConcurrency`/`lowestConcurrency` accordingly.
  - Mirrors `desiredConcurrency` into `currentConcurrency`.

#### `getConcurrency()` — line 260 / `getCurrentConcurrency()` — line 268
- Return `this.desiredConcurrency` and `this.currentConcurrency` respectively.

#### `setConcurrency(concurrency)` — line 276
- Manual override clamped to `[minConcurrency, maxConcurrency]`. Logs override; sets both desired and current.

#### `pause()` — line 292 / `resume()` — line 300
- Toggle `this._paused`. **LIB-6** wires this flag into `evaluate`.

#### `stop()` — after `pause()` (LC-3, ATP 2026-07-17)
- **Intentionally a no-op** (debug log only). Exists to honour the `shutdownInfrastructure` contract so `_recordMiswire('autoScaler')` no longer fires on every `onSuspend` (poisoned poka-yoke telemetry). It must NOT delegate to `pause()`: `onSuspend` can be cancelled with the SW/module singleton kept alive, and production has no `resume()` call-site — pausing here would freeze adaptive scaling until the next `reset()` (the only production `_paused`-clearer since LC-5, and a cancelled onSuspend does not trigger one).

#### `hasCapacity(currentActive)` — line 310
- Returns `currentActive < this.desiredConcurrency`.

#### `getAvailableSlots(currentActive)` — line 319
- Returns `max(0, desiredConcurrency - currentActive)`.

#### `getStats()` — line 327
- Returns `{currentConcurrency, desiredConcurrency, minConcurrency, maxConcurrency, successRate, weightedSuccessRate, windowSize, ...stats, timeSinceLastScaleUp, timeSinceLastScaleDown, timeSinceLastError}`.

#### `reset()` — line 346
- Restores constructor-time state: concurrencies, empty `successWindow`, zeroed timestamps, and zeroed `stats` (with `peakConcurrency`/`lowestConcurrency` reset to `desiredConcurrency`). **LC-5 (ATP 2026-07-17):** also clears `_paused` — a partial reset that left `_paused=true` would leave `evaluate()` frozen for the SW lifetime (it early-returns while paused). `resetAutoScaler()` is called from `factoryReset()`, which independently wants everything un-paused.

#### `toString()` — line 367
- Compact log-friendly summary: `Concurrency: X/MAX | Success: NN% | ↑U ↓D`.

### `getAutoScaler(options = {})` — line 402
- Singleton accessor. Creates the instance on first call and snapshots `options` into `_authoritativeConfig`. **M8-CONFLICT FIX**: on subsequent calls with non-empty options, detects per-key value conflicts and stores a warning string on `_instance._lastConflictWarning`. Logs the warning via `logger.warn` when conflicts exist; clears it otherwise.

### `resetAutoScaler()` — line 430
- Calls `_instance.reset()` when present.

### `resetAutoScalerForTest()` — line 439
- Drops `_instance` and `_authoritativeConfig`. Test-only.

### `default AutoScaler` — line 444

## Internal functions (non-exported)
None outside the class. The class has no private (`_`-prefixed) methods beyond the instance-flag `this._paused` set by `pause`/`resume`.

## Persistence touch points
None. AutoScaler holds only in-memory state. SW eviction resets the rolling window; behavior re-converges via the next batches of `recordResult` calls.

## Concurrency / atomicity
- Single-threaded; no locking.
- `evaluate` does not need to be called atomically with `recordResult`; the window mutation is a single push + shift.
- The pause flag is read once at the top of `evaluate` (line 176) — a `pause()` mid-evaluation does not affect the in-flight call.

## Recent fixes referenced

- **BUG-AS-Falsy-Defaults (AutoScaler audit, 2026-05-09), lines 45–69:** Pre-fix used `||` for defaults — falsy values like `0` (e.g. `scaleUpIntervalMs: 0` for no cooldown, `successRateThresholdUp: 0` for always-scale-up) were silently overridden. Switching to `??` preserves caller-provided zeros. Today no caller passes 0 (per `background/jobQueue.js:41`, `background/index.js:218`); fix removes a defensive trap. Test: `tests/run-autoscaler-pure-logic-node.mjs` (Test 1).
- **LIB-6 (2026-05-10), lines 168–178:** `evaluate()` previously ignored `_paused` — `pause()`/`resume()` were documented contract-promises that did not actually affect scaling. A caller pausing during cleanup-induced error spikes would still observe scale-down; after `resume()` the cleanup-induced low concurrency would persist. Fix: short-circuit at the top of `evaluate` when paused.
- **B11-6 cluster (2026-05-10), lines 376–394:** Classified SAFE-BY-SEMANTICS. `_instance` / `_authoritativeConfig` reset on eviction; rolling stats have a brief cold start but re-converge.
- **M8-CONFLICT FIX (lines 398–425):** `getAutoScaler` now detects actual value conflicts in subsequent calls instead of merely "options were passed"; warns once and stores the warning on `_instance._lastConflictWarning` so tests can assert on it.

## TODO/FIXME/HACK markers
None remain.

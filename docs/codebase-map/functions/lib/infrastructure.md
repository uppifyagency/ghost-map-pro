# lib/infrastructure.js (101 LOC)

> **Role:** **M8-MISS3 fix** — coordinated shutdown of the long-lived infrastructure components (jobQueue → systemMonitor → autoScaler → circuitBreaker → sessionPool) in strict dependency order. Each phase is fault-isolated: a failure in any one component logs a `warn` and shutdown continues to the next phase. Used by the SW lifecycle handler (e.g. on `runtime.onSuspend` or test teardown) to prevent dangling timers + dangling references between dependent components.
> **Hotspot:** small (101 LOC), single export, on the lifecycle path. The dependency order encodes architectural knowledge — see "Boot order" inverse below.

## Module-level
### Imports (line 15)
- `logger` from `./utils.js` — every phase log uses the `[INFRASTRUCTURE]` prefix.

### Constants
None.

### Module-level state
None — pure stateless function.

## Class or function-based?
**Function-based.** Single exported async function `shutdownInfrastructure(components)`.

## Functions

#### `shutdownInfrastructure(components)` — line 28
- Exported, async, returns `Promise<void>`. NEVER throws (every phase wraps in `try/catch` → `logger.warn`).
- **Parameter shape** (line 29–35, destructured from `components`):
  - `jobQueue` — `JobQueue` instance with `.stop()` (async).
  - `systemMonitor` — `SystemMonitor` instance with `.stop()` (sync).
  - `autoScaler` — `AutoScaler` instance with `.stop()` (sync).
  - `circuitBreaker` — `CircuitBreaker` MODULE namespace with `.stopCleanupTimer()` (sync).
  - `sessionPool` — `SessionPool` MODULE namespace with `.shutdown()` (async).
- Each `if (component)` guard makes every component OPTIONAL — partial shutdown supported (e.g. tests stop only what they constructed).
- Each `typeof xxx.<method> === 'function'` guard tolerates passing a placeholder/mock.
- **BUG-3 Step 1 hardening (PR #72, commit `8e814b5`, 2026-05-27):** each of the 5 phases now has an `else` branch that emits `logger.warn('[INFRASTRUCTURE] <component> missing <method>() method — skipped (likely mis-wired)')`. Previously the `typeof` guard silently absorbed any mis-wiring (e.g. passing the exported `circuitBreaker` Map symbol instead of the module namespace). Production was correct (the wrapper at `background/index.js:2714` compensates), but the trap was latent. Now it's loud.
- **DEBT-3 structural close of Root Cause A (PR #74, 2026-05-27):** the original mis-wire trap is now structurally impossible at the source: `lib/CircuitBreaker.js:91` renamed `circuitBreaker` Map → `_circuitBreakerStateMap`, and a NEW `circuitBreaker` export is the frozen API namespace `Object.freeze({ isCircuitOpen, ..., stopCleanupTimer, ... })`. `background/index.js` now imports `{ circuitBreaker }` and passes it directly to `shutdownInfrastructure`. The defensive warns added in Step 1 remain as belt-and-suspenders — they fire only if a future regressor re-exports the Map as `circuitBreaker` or otherwise mis-wires.
- **NEW-4 production-visible telemetry (PR #78, 2026-05-27):** module-level `_miswireTelemetry` counter object increments on every `_recordMiswire(phaseName)` call from the 5 phase `else` branches. Exposed via the exported function `getInfraMiswireTelemetry()` and attached to `globalThis.getInfraMiswireTelemetry` at module load (mirrors `getTabCloseTelemetry` precedent in `background/TabScraperFallback.js:395`). Snapshot shape: `{jobQueue, systemMonitor, autoScaler, circuitBreaker, sessionPool, totalShutdowns, totalMiswires, lastMiswirePhase, lastMiswireTs, sinceTs, sinceMs}` — returned as a shallow clone so caller mutation cannot leak back to live state. Counter resets on SW eviction (acceptable: post-DEBT-3 the mis-wire path should be empirically unreachable — a non-zero `totalMiswires` in a given session is the signal worth investigating). Severity stays at WARN (a contract violation, but shutdown continues — not a runtime crash); the BUG-3 regression test asserts the warn level.
- Opens with `logger.info('[INFRASTRUCTURE] Starting coordinated shutdown...')` (line 37).
- Closes with `logger.info('[INFRASTRUCTURE] Coordinated shutdown complete')` (line 99).

## Shutdown dependency order — the architectural contract

The 5-phase order is documented as a fix for M8-MISS3 (header comment lines 1–13). Each phase's dependency-on-previous rationale:

**Phase 1: `jobQueue.stop()` — lines 40–49.**
- **Must be first.** Other components (systemMonitor, autoScaler) READ FROM the job queue: queue depth, current concurrency, in-flight counts. If we stopped the monitor first, the autoscaler/queue could still be making decisions based on stale or undefined readings. By halting NEW work entry first, we drain the moving parts before pulling the instruments.
- Awaited (`await jobQueue.stop()`) — the only async stop in the chain; suggests the queue may need to flush in-flight jobs.

**Phase 2: `systemMonitor.stop()` — lines 52–61.**
- Depends on Phase 1: the monitor SCRAPES queue metrics on a timer. With the queue already stopped, the monitor's next tick would either read frozen values or null. Stopping the monitor's timer second prevents that tick.
- Synchronous.

**Phase 3: `autoScaler.stop()` — lines 64–73.**
- Depends on Phase 2: the autoscaler READS `systemMonitor.getCurrentLoad()` (or similar) and DECIDES whether to scale concurrency up/down. With the monitor stopped, the autoscaler's next decision tick would be a no-op based on stale data. Stopping it here prevents one stale decision from racing the impending circuit-breaker teardown.
- Synchronous.

**Phase 4: `circuitBreaker.stopCleanupTimer()` — lines 76–85.**
- Module-level cleanup timer (NOT a per-instance method — `circuitBreaker` here is the module namespace). The cleanup timer GCs expired error windows. It does not depend on Phases 1–3 functionally, but it must stop BEFORE the session pool flushes because session-pool teardown may emit final `circuitBreaker.record*` calls that should NOT trigger new cleanup activity.

**Phase 5: `sessionPool.shutdown()` — lines 88–97.**
- Last because session pool **persists state** (writes session metadata to chrome.storage.local for next-boot recovery — see `CONFIG.sessionPool.persistSessions`). Persisting after the queue/monitor/scaler/CB are quiet ensures the persisted state reflects a steady-state snapshot, not a transient mid-tick state. Awaited.

## Boot order (likely inverse)
This module documents shutdown. The matching boot order — by inverting the dependency chain — is:

1. **`sessionPool.init()`** first — provides identity / proxy state to subsequent components.
2. **`circuitBreaker` module init** — starts the cleanup timer once the global error scope exists.
3. **`autoScaler.start()`** — wires up its decision loop (which will need to read from monitor).
4. **`systemMonitor.start()`** — starts polling.
5. **`jobQueue.start()`** last — opens the gate to ingest work; everything downstream is already listening.

This inverse-of-shutdown boot order is the conventional pattern for layered subsystems but is NOT enforced by code in this module — boot lives in `background/index.js`. The shutdown order documented here is the load-bearing artifact.

## SW eviction
SAFE. Pure function; no state. Caller (the SW lifecycle handler) must hold references to the live components and pass them in.

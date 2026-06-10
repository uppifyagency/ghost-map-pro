# lib/mutex.js (110 LOC)

> **Role:** Provides a minimal mutual-exclusion primitive (`Mutex`) for serializing async critical sections. Exposes a FIFO queue of waiters via `acquire(timeoutMs?)` (returns a release function; optional bounded wait since MUTEX-01) and a `runExclusive(fn)` convenience wrapper. The lock is non-reentrant; waiting is unbounded by default (cf. `BatchSaveMutex` in `lib/db.js` which always enforces a timeout) — callers opt into a bound by passing `timeoutMs`.
> **Consumed by:** `background/jobQueue.js`, `background/email-scraper-v2.js`, `background/area-search.js`.

## Module-level
### Imports
None.

### Constants (with values where literal)
None.

### Module-level state (singletons, module-scope Map/Set/let)
None. State is per-instance only.

### Side effects at load time (listeners, intervals registered)
None.

## Public API

### `class Mutex` — line 12
- **Type:** class (default-less export, named `Mutex`)
- **Notes:** Non-reentrant FIFO mutex. The same caller acquiring twice without releasing will deadlock itself.

#### Instance state (constructor, line 13)
- `_queue: Array<() => void>` — pending acquire resolvers awaiting their turn.
- `_locked: boolean` — true while a holder has the lock.

#### `acquire(timeoutMs)` — line 41
- **Type:** method
- **Async:** returns a Promise (does not use `async` keyword)
- **Params:** `timeoutMs?: number` — optional max wait (MUTEX-01). Only honored when `Number.isFinite(timeoutMs) && timeoutMs > 0`; omitted/invalid values mean unbounded wait (semantics UNCHANGED vs. pre-MUTEX-01 — documented primitive behavior, no silent default-timeout).
- **Returns:** `Promise<() => void>` — resolves with a `release` closure that must be called to free the lock.
- **Side effects:** Mutates `_queue` / `_locked`. If lock is free, sets `_locked = true` and resolves immediately; otherwise pushes a deferred `waiter` onto `_queue`. With `timeoutMs`, also arms a `setTimeout` timer; the timer is cleared inside `waiter` when the waiter is served.
- **Throws:** Rejects with `Error('MUTEX_TIMEOUT: acquire() not granted within <timeoutMs>ms')` if the timer fires before the waiter is served; on expiry the waiter is spliced out of `_queue` (no ghost waiter left behind). Without `timeoutMs`: never rejects.
- **Notes:** The closure-captured `release` function transfers the lock to the next queued waiter (FIFO), or resets `_locked = false` if the queue is empty. Single-threaded JS guarantees the timeout splice can't race `release()`'s shift: either the waiter is still queued (removed) or it was already served (`clearTimeout` prevented the rejection). A waiter that blocks forever behind a crashed holder remains possible without `timeoutMs` (probe-confirmed deadlock; documented behavior).

#### `runExclusive(fn)` — line 86
- **Type:** method
- **Async:** yes
- **Params:** `fn: () => any | Promise<any>`
- **Returns:** `Promise<any>` — resolves to `fn()`'s return value.
- **Side effects:** Acquires lock before invoking `fn`, releases in a `finally` block (release is guaranteed even if `fn` throws).
- **Throws:** Re-throws whatever `fn` throws.
- **Notes:** Calls `acquire()` with no timeout (unbounded wait); safe pattern — release is in `finally`. All live consumers use this wrapper.

#### `isLocked()` — line 99
- **Type:** method
- **Async:** no
- **Returns:** `boolean` — `this._locked`.

#### `getQueueLength()` — line 107
- **Type:** method
- **Async:** no
- **Returns:** `number` — pending waiter count (`this._queue.length`).

## Internal functions (non-exported)
None outside the class. Inside `acquire()`: the `release` closure (lines 43–50, captured in the returned Promise) and, on the contended path, the `waiter` closure (lines 54–57, clears its timer then resolves) plus the optional timeout `timer` (lines 58–67).

## Persistence touch points
None. Purely in-memory; lock state is lost on SW eviction (the consequence is documented at consumer sites — e.g. `lib/db.js` `BatchSaveMutex` adds an explicit timeout; `Mutex` here does not).

## Concurrency / atomicity
- FIFO queueing guarantees ordering.
- Non-reentrant: the holder must not re-`acquire()` (would self-deadlock).
- No default timeout; a holder that never releases blocks all bare-`acquire()` waiters indefinitely (documented primitive behavior). Callers needing an upper bound pass `timeoutMs` to `acquire()` (MUTEX-01) and handle the `MUTEX_TIMEOUT` rejection; `db.js`'s `BatchSaveMutex` remains the always-bounded alternative.
- On timeout, the expired waiter is spliced out of `_queue`, so it can never be granted the lock after rejecting (no double-resolution: `clearTimeout` in the waiter covers the served-first case).

## Recent fixes referenced
- **MUTEX-01 (2026-06-10):** `acquire(timeoutMs)` gains an optional bounded wait — waiter is queued with a timer; on expiry it is spliced out of the queue and the promise rejects with `Error('MUTEX_TIMEOUT: …')`; the timer is cleared when the waiter is served. No-arg semantics intentionally unchanged (no silent default-timeout). In the same change, `lib/TurboStateMachine.js` — an orphan (zero importers) and the sole consumer of dangerous raw `acquire()` patterns — was deleted along with its codebase-map doc; it is no longer a consumer of this module.

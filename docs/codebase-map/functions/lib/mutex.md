# lib/mutex.js (84 LOC)

> **Role:** Provides a minimal mutual-exclusion primitive (`Mutex`) for serializing async critical sections. Exposes a FIFO queue of waiters via `acquire()` (returns a release function) and a `runExclusive(fn)` convenience wrapper. The lock is non-reentrant and has no timeout (cf. `BatchSaveMutex` in `lib/db.js` which adds a timeout).
> **Consumed by:** `background/jobQueue.js`, `background/email-scraper-v2.js`, `background/area-search.js`, `docs/archive/proposta/lib/TurboStateMachine.js`.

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

#### `acquire()` — line 30
- **Type:** method
- **Async:** returns a Promise (does not use `async` keyword)
- **Params:** none
- **Returns:** `Promise<() => void>` — resolves with a `release` closure that must be called to free the lock.
- **Side effects:** Mutates `_queue` / `_locked`. If lock is free, sets `_locked = true` and resolves immediately; otherwise pushes a deferred resolver onto `_queue`.
- **Throws:** Never (no timeout, no rejection paths).
- **Notes:** The closure-captured `release` function transfers the lock to the next queued waiter (FIFO), or resets `_locked = false` if the queue is empty.

#### `runExclusive(fn)` — line 60
- **Type:** method
- **Async:** yes
- **Params:** `fn: () => any | Promise<any>`
- **Returns:** `Promise<any>` — resolves to `fn()`'s return value.
- **Side effects:** Acquires lock before invoking `fn`, releases in a `finally` block (release is guaranteed even if `fn` throws).
- **Throws:** Re-throws whatever `fn` throws.

#### `isLocked()` — line 73
- **Type:** method
- **Async:** no
- **Returns:** `boolean` — `this._locked`.

#### `getQueueLength()` — line 81
- **Type:** method
- **Async:** no
- **Returns:** `number` — pending waiter count (`this._queue.length`).

## Internal functions (non-exported)
None outside the class. The `release` closure inside `acquire()` (lines 32–39) is the only internal helper, captured in the returned Promise.

## Persistence touch points
None. Purely in-memory; lock state is lost on SW eviction (the consequence is documented at consumer sites — e.g. `lib/db.js` `BatchSaveMutex` adds an explicit timeout; `Mutex` here does not).

## Concurrency / atomicity
- FIFO queueing guarantees ordering.
- Non-reentrant: the holder must not re-`acquire()` (would self-deadlock).
- No timeout; a holder that never releases blocks all waiters indefinitely. Callers needing timeout safety must implement it externally or use `db.js`'s `BatchSaveMutex` instead.

## Recent fixes referenced
None. No fix IDs found in the file.

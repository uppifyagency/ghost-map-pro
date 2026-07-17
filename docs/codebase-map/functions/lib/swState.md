# lib/swState.js (190 LOC)

> **Role:** Thin wrapper over `chrome.storage.session` that provides eviction-safe module-level state holders for the MV3 service worker. Replaces top-level `let foo = ...` patterns whose values are silently lost across SW eviction cycles. Exports a factory `createSessionState(key, defaultValue)` returning a `{get, set, patch, clear}` accessor, plus a Node-test mock installer.
> **Consumed by:** `background/TabScraperFallback.js`, `background/jobQueue.js`, `background/index.js`, `background/email-scraper-v2.js`, `background/website-extractor.js`, `lib/CircuitBreaker.js`.

## Module-level
### Imports
None.

### Constants (with values where literal)
None.

### Module-level state (singletons, module-scope Map/Set/let)
None at module level. Each call to `createSessionState` produces an independent closure.

### Side effects at load time (listeners, intervals registered)
None.

## Public API

### `createSessionState(key, defaultValue)` — line 91
- **Type:** factory function
- **Async:** no (returns a synchronous accessor; each accessor method is async)
- **Params:**
  - `key: string` — non-empty storage key (suggested convention: scope-prefixed, e.g. `'area_search.turbo_state'`).
  - `defaultValue: T` — returned by `get()` when the storage slot is absent. **Required** — must not be `undefined` (use `null` for "absence is meaningful").
- **Returns:** `SessionStateAPI` object with four async methods.
- **Side effects:** None at construction. Method invocations touch `chrome.storage.session`.
- **Throws:**
  - `Error('createSessionState: key must be a non-empty string')` when `key` is not a non-empty string (line 93).
  - `Error('createSessionState: defaultValue is required (use null if absence is meaningful)')` when `defaultValue === undefined` (line 96).

The returned object exposes:

#### `get()` — line 100
- **Async:** yes
- **Returns:** `Promise<T>` — resolves to the stored value or `defaultValue` when storage has no value (`r[key] === undefined`). Both never-set and explicitly-cleared map to `defaultValue`.

#### `set(value)` — line 107
- **Async:** yes
- **Params:** `value: T`
- **Returns:** `Promise<void>` — resolves once `chrome.storage.session.set({ [key]: value })` completes.

#### `patch(partial)` — line 111
- **Async:** yes
- **Params:** `partial: object` — must be a plain object (not null, not array).
- **Returns:** `Promise<void>` — shallow-merges `partial` into the currently stored object via `{...current, ...partial}` then writes back.
- **Throws:** `Error('createSessionState.patch: partial must be a plain object')` if `partial` is null, non-object, or array.
- **Notes:** When the existing value is not an object (number/string/null/array), `patch` falls back to `set(partial)` (line 118–120) — documented asymmetry.

#### `clear()` — line 124
- **Async:** yes
- **Returns:** `Promise<void>` — calls `chrome.storage.session.remove(key)`; next `get()` returns `defaultValue`.

### `installMockChromeStorage()` — line 148
- **Type:** function (test-only helper)
- **Async:** no
- **Params:** none
- **Returns:** `{ evict: () => void }` — controller that simulates SW eviction by clearing the in-memory backing store.
- **Side effects:** Mutates `globalThis.chrome.storage` (or `self`/`window` per environment detection at line 150), installing a `session` namespace whose `get`/`set`/`remove`/`clear` mirror the production API against a `Map`.
- **Throws:** `Error('Mock chrome.storage.session.get: unsupported key type')` from the inner `get` mock when a key type other than string, array, null, or undefined is passed.
- **Notes:** Intended for pure-Node tests (`node tests/run-*-node.mjs`). NOT for production.

## Internal functions (non-exported)
None. The accessor methods returned by `createSessionState` are anonymous closure properties.

## Persistence touch points
- `chrome.storage.session` (ephemeral, MV3 ≥ Chrome 102, eviction-safe, resets on Chrome restart).
- Keys are caller-defined; the module imposes no namespacing — file-level comment (lines 78–80) recommends scope-prefixed keys.
- File-level commentary (lines 49–62) explicitly delineates session-vs-local: use `session` for run-loop/state-machine/progress/rate-limit state; use `local` for user settings, persisted job queue, SessionPool sessions, and IndexedDB-backed user data.

## Concurrency / atomicity
- `patch` performs read-modify-write (`get()` then `set()`) **without locking** — concurrent patches against the same key can race (last-writer-wins). Callers requiring atomic mutations must serialize externally.
- No debounce; each `set`/`patch`/`clear` round-trips immediately to `chrome.storage.session`.

## Recent fixes referenced
- **F3** (2026-07-17, lines 67, 111-141) — **Atomic `patch()` read-modify-write**: `patch()` was not atomic; concurrent patches read same snapshot, later `set()` dropped prior field → lost update in run-loop state machines (pause/stop race). Solution: per-instance Mutex wrapping the `get-compute-set` sequence; `get()` is read-only (always unlocked, stale reads are harmless); `set()/patch()/clear()` serialize via `runExclusive`. Reentrancy avoided by using raw `_rawGet` + direct `chrome.storage.session.set` inside the lock section. **Test:** `run-swstate-patch-atomic-node.mjs` (3 checks on concurrent `patch({ isPaused:true }) + patch({ shouldStop:true })`).

---
The file is a hardening primitive introduced by HANDOFF_MV3_SW_STATE_AUDIT §4 (referenced at lines 44–47); used by 28 findings in HANDOFF_ULTRAREVIEW_BLOCKS Block 1–12.

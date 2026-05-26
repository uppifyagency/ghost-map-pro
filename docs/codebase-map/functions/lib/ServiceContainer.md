# lib/ServiceContainer.js (101 LOC)

> **Role:** Minimal hand-rolled DI registry. Holds two maps — singleton `services` and lazy `factories` — plus a `loading` map used for cycle detection. The exported singleton `container` is the application-wide registry; consumers call `container.register(name, instance)` at boot and `container.get(name)` at use-site. Designed to be **MV3 SW-eviction-safe**: when the SW dies, the `services` Map clears, but on wake any caller of `container.get(name)` will hit the still-registered factory closure and re-instantiate fresh.

## Module-level
### Imports
None. Pure JS.

### Constants
None.

### Module-level state
- **`container`** (line 99) — singleton instance of `ServiceContainer`. Default export at line 100.

## Class or function-based?
**Class-based.** Exports `class ServiceContainer` plus the singleton `container`.

## Class `ServiceContainer`

### Constructor — line 13
- `this.services = new Map()` — name → resolved singleton instance.
- `this.factories = new Map()` — name → factory function `(container) => instance`.
- `this.loading = new Map()` — name → `true` while a factory is mid-instantiation. Used purely for circular-dependency detection.

### Registration API

#### `register(name, instance)` — line 24
- Public, sync, returns `undefined`.
- **Side-effects:** mutates `this.services`.
- **Idempotency:** if `name` already registered, logs `console.warn('[ServiceContainer] Overwriting service: ${name}')` (line 26) and proceeds. Last-writer-wins.
- For pre-built singletons (e.g. `register('logger', logger)`).

#### `registerFactory(name, factory)` — line 36
- Public, sync, returns `undefined`.
- **Side-effects:** mutates `this.factories`. NO warn on overwrite.
- Factory signature: `(container) => instance`. Factory is called exactly once (lazy memoization).

### Resolution API

#### `get(name)` — line 46
- Public, sync, returns `instance`. Throws on not-found OR circular dep.
- **Resolution order (eager vs lazy):**
  1. **Eager:** if `services.has(name)` → return memoized singleton (line 48).
  2. **Lazy:** if `factories.has(name)` → cycle check, then invoke factory (lines 53–67).
  3. Otherwise throw `Service not found: ${name}` (line 69).

#### Circular dependency detection algorithm — lines 53–66
- Before invoking the factory for `name`:
  1. Check `loading.get(name) === true`. If yes → **throw `Circular dependency detected for service: ${name}`** (line 55).
  2. Set `loading.set(name, true)` (line 58) — marker that this factory is mid-resolution.
  3. Wrap factory call in `try / finally` (lines 59–66):
     - Try: `factory(this)` (factory receives the container, so it can recursively call `this.get(...)`; if that recursion reaches `name` again, step 1 triggers).
     - Cache the produced instance in `services.set(name, instance)` (line 62) AND return it.
     - Finally: `loading.delete(name)` (line 65) — clears the marker on success OR throw, so subsequent failed resolutions don't poison the cache.
- **Limitation:** detects DIRECT-call recursion only. If a factory uses `setTimeout(() => container.get(name))`, the synchronous loading marker is gone by the time the timer fires — but the bigger problem there is that the factory has already returned undefined.

#### `has(name)` — line 77
- Public, sync, returns `boolean`. True if `name` is in EITHER `services` OR `factories`.

#### `clear()` — line 84
- Public, sync. Clears all three maps. Test-only helper.

## SW-eviction safety — comment block lines 91–98
Marked **SAFE-BY-DESIGN**. The mechanism:
1. On SW eviction the entire module is torn down. `services`, `factories`, `loading` maps all go to GC.
2. On SW wake, `background/index.js` (or whatever boot module owns DI wiring) runs from scratch and re-invokes `container.register(...)` and `container.registerFactory(...)` for every service. Factories are CLOSURES from this boot module, so they re-register on every wake.
3. The first post-wake caller of `container.get('foo')` finds an empty `services` map but a fresh `factories['foo']` closure. The factory runs, the new instance is cached. The OLD instance from before eviction is gone (state lost, but that's the SW eviction contract — services should be stateless or persist via `swState` / `chrome.storage`).
4. No `chrome.storage.session` ledger is needed because there's nothing PER-INSTANCE to persist — the registry is structural, not data.

The marker comment is: `SW-EVICTION-SAFE: pure DI registry; instances re-resolve from factories on wake.`

## Exports
- `export class ServiceContainer` (line 12).
- `export const container = new ServiceContainer()` (line 99).
- `export default container` (line 100).

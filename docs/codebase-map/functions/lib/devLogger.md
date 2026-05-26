# lib/devLogger.js — Function Map

## Overview

Fire-and-forget dev log bridge that forwards every `console.*` call,
unhandled error, and unhandled promise rejection to a local sink at
`http://127.0.0.1:9876/log`. Designed for the operator (or a connected
coding agent) to tail SW + UI + content-script logs in a single stream
without keeping multiple DevTools windows pinned.

- **Path**: `lib/devLogger.js`
- **LOC**: 170
- **Exports**: `devLog(level, ...args)`, `installDevLogger(source)`
- **MV3 SW eviction policy**: implicit — module state is reinitialised on
  SW boot (`_installed = false` resets to defaults), and the install
  beacon (line 168) re-announces the realm on every wake.

## Production safety (CRITICAL)

**Verdict: production-safe (gated, no-op by default).**

The module body sets every state variable to a benign default
(`_installed = false`, `_alive = true`, `_source = null`). Functions
`devLog` and the patched console early-return when `_source` is null
(line 45: `if (!_alive || !_source) return;`).

`installDevLogger(source)` is the only function that turns the bridge on,
and it is called from gated entry points only:

| Caller | Gate | Line |
|---|---|---|
| `background/index.js` (SW) | `if (CONFIG.isDevelopment) installDevLogger('SW')` | background/index.js:109-111 |
| `ui/dev-bootstrap.js` (UI inlined; sidepanel uses classic `<script>` not modules) | `isDev = !manifest.update_url \|\| manifest.version.includes('dev')` | ui/dev-bootstrap.js |

`CONFIG.isDevelopment` itself derives from `!manifest.update_url`
(lib/config.js:30-41) — extensions installed via the Chrome Web Store
**always** carry an `update_url`, so Web Store builds never call
`installDevLogger` and the entire module stays a no-op chain of dead
state.

No content-script realms (CS/MW) currently install the bridge in the
repo grep at audit time; the source tag convention reserves CS/MW for
future use (header comment, lines 19-22).

The header comment at lines 6-15 declares this as the **design
contract** — "Zero impact in production: every export is a no-op until
installDevLogger() is called, and that is gated on ENV=development by
the caller (config.js)."

## Module-level constants (lines 25-29)

| Constant | Value | Purpose |
|---|---|---|
| `ENDPOINT` | `'http://127.0.0.1:9876/log'` | Sink server URL (IPv4 literal — avoids `localhost` DNS surprises) |
| `BATCH_DEBOUNCE_MS` | `100` | Trailing-edge debounce window |
| `KILL_AFTER_FAILS` | `5` | Consecutive failures before kill switch |
| `FETCH_TIMEOUT_MS` | `2000` | Per-request abort budget |
| `BUFFER_HARD_CAP` | `5000` | Safety bound; oldest events dropped past this |

## Module-level state (lines 31-36)

| Variable | Initial | Notes |
|---|---|---|
| `_source` | `null` | One of `'SW'\|'UI'\|'CS'\|'MW'` once installed |
| `_buffer` | `[]` | Pending events |
| `_timer` | `null` | Active `setTimeout` for flush |
| `_fails` | `0` | Consecutive failure counter; reset to 0 on success (line 84) |
| `_alive` | `true` | Kill switch; flipped to false at `KILL_AFTER_FAILS` (line 89) |
| `_installed` | `false` | Idempotency guard |

## Public API

### `devLog(level, ...args)` (lines 107-109)

Thin wrapper around `_push` for callers that want explicit forwarding
without going through patched `console.*` (used by `logger.*` in
`utils.js` so it can mirror its own broadcasts without recursing).

### `installDevLogger(source)` (lines 122-169)

Single source of activation. `source` ∈ `{'SW','UI','CS','MW'}`.

1. Idempotent (`_installed` guard, line 123).
2. Sets `_source` → all `_push` calls now buffer.
3. Monkey-patches `console.log/info/warn/error/debug` (lines 129-139):
   keeps original callable so DevTools still shows local logs, wraps each
   to call `_push(level, args)` first inside a try/catch ("never throw"
   contract).
4. Attaches `addEventListener('error', ...)` and
   `addEventListener('unhandledrejection', ...)` on `self` (SW) or
   `window` (UI) — both are aliases of `globalThis` in their respective
   realms (lines 143-165). Stack traces are flattened when available;
   else `filename:lineno:colno` is used.
5. Emits boot beacon `[devLogger] online (source=SW)` (line 168) so the
   operator sees each realm come online in the tailed file.

## Internal helpers

### `_safeStringify(v)` (lines 38-42)

- Strings: passthrough.
- `Error`: `${name}: ${message}\n${stack}`.
- Others: `JSON.stringify(v)`, falling back to `String(v)` if cyclic.

### `_push(level, args)` (lines 44-54)

1. Drop early if `!_alive || !_source` (production no-op condition).
2. **Buffer cap**: if `_buffer.length >= 5000`, drop oldest with
   `shift()` (line 46). This is a soft FIFO eviction, not a hard reject.
3. Push `{ts, source, level, msg}` event.
4. If no timer scheduled, `setTimeout(_flush, 100)` (trailing-edge
   debounce — under 1000 log/s burst the network sees ~10 req/s of 100
   events each, per design contract comment line 15).

### `_flush()` (lines 56-99)

1. Clear `_timer`.
2. Empty buffer atomically (`const batch = _buffer; _buffer = []`).
3. `AbortController` with 2 s timeout (manual rather than
   `AbortSignal.timeout` for older runtimes).
4. **OBS-1 (2026-05-17)**: explicit `DOMException` reason
   `devLogger flush timeout 2000ms` even though `_flush`'s catch
   discards it — kept for forward-compat if classification is added on
   `_fails++` (lines 65-72).
5. POST `application/json` body of the batch to `ENDPOINT`. Mode is
   default (cors); server replies with `Access-Control-Allow-Origin: *`.
6. On success → `_fails = 0` (line 84).
7. On any error (catch is `catch (_)`, lines 86-98):
   - `_fails++`.
   - If `_fails >= 5` → `_alive = false`; log one-time
     `[devLogger] sink unreachable — disabling bridge until reload` via
     `globalThis.console.warn` (the **non-patched** native ref) to avoid
     recursing into the patched console.

## Backoff curve

The "backoff" is **binary**, not exponential:

| `_fails` | Behaviour |
|---|---|
| 0..4 | Each flush attempt fires normally; failure increments counter |
| 5 | `_alive = false` set permanently; one warning printed |
| ≥6 | Never reached because subsequent `_push` returns early (line 45) |

There's no retry of the failed batch — those events are lost (already
shifted off `_buffer` at line 59). Recovery only on next SW/UI boot
(module reload resets `_alive` / `_fails` / `_installed`).

## Source-tag scheme (header comment lines 17-23)

Single-letter pairs chosen to align in monospace dashboards:

| Tag | Realm |
|---|---|
| `SW` | Background service worker |
| `UI` | Sidepanel / popup HTML pages |
| `CS` | Content script (ISOLATED world, e.g. `loader.js`, `observer.js`) |
| `MW` | Content script (MAIN world, e.g. `maps-state-watcher.js`, `detail-fetcher.js`) |

Only `SW` and `UI` are wired today; `CS`/`MW` are conventions ready for
future use.

## Fixes referenced

| Tag | Lines | What |
|---|---|---|
| OBS-1 | 66-72 | Explicit `AbortError` reason on flush timeout |
| Design contract | 6-15 | Production no-op gating + 100 ms debounce + 5-fail kill switch |

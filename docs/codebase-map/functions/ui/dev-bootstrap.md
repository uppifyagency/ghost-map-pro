# ui/dev-bootstrap.js (115 LOC)

> **Role:** UI-realm dev-only log bridge. Monkey-patches `console.{log,info,warn,error,debug}` and the `error` / `unhandledrejection` window events to ship batches of log entries to a localhost log sink (`http://127.0.0.1:9876/log`). Sibling to `lib/devLogger.js` (which serves the SW realm); this file inlines the same logic for the UI realm because `sidepanel.html` loads classic scripts (not modules) and cannot `import` from `lib/`.

> **Wave 2B Group 4 gating:** behavior is fully no-op in Chrome Web Store builds. Gated on `!manifest.update_url` (true only for unpacked extensions; CWS installs always carry `update_url`).

---

## Module-level

### IIFE
Entire module is `(function gmpDevBootstrap() { 'use strict'; ... })()` at lines 12–114.

### Gating condition (lines 14–19)
```js
const manifest = chrome?.runtime?.getManifest?.();
if (!manifest) return;
const isDev = !manifest.update_url || (manifest.version || '').includes('dev');
if (!isDev) return;
```

- **Primary signal:** `!manifest.update_url`. Production CWS installs carry an `update_url`; unpacked dev installs do not.
- **Secondary signal:** version string contains `'dev'` (e.g. `9.6.0-dev`) — allows force-enabling on a tagged dev build that was somehow loaded with an update_url present.
- **Bail conditions:** no `chrome.runtime` (e.g. running in a normal tab), or `getManifest()` throws (wrapped in try/catch on line 14).
- **Result in production:** the IIFE returns at line 18 BEFORE any monkey-patching or listener attachment. `console.*` remains the native implementation. No fetch, no buffer, no allocation.

### Constants (only set when gating passes — line 21–26)
- `ENDPOINT = 'http://127.0.0.1:9876/log'`
- `BATCH_DEBOUNCE_MS = 100`
- `KILL_AFTER_FAILS = 5` — after 5 consecutive POST failures, disable the bridge for the session.
- `FETCH_TIMEOUT_MS = 2000` — abort POST if the sink is unreachable.
- `BUFFER_HARD_CAP = 5000` — shift the oldest entry out if the buffer is full (bounded memory).
- `SOURCE = 'UI'` — distinguishes from `lib/devLogger.js` which uses `'SW'`.

### Module-level state
- `let buffer = []` — pending entries.
- `let timer = null` — debounce id.
- `let fails = 0` — consecutive POST failure counter.
- `let alive = true` — kill switch flag.

---

## Functions

### `safeStr(v)` — line 33
- Returns string for any value. `Error` → name + message + stack; objects → `JSON.stringify` with try/catch fallback to `String(v)`.

### `push(level, args)` — line 38
- No-op if `!alive`.
- Shifts oldest entry if `buffer.length >= 5000` (hard cap).
- Pushes `{ ts, source:'UI', level, msg }` where `msg` is `args` joined with space after `safeStr` mapping.
- Schedules `flush` via `setTimeout(BATCH_DEBOUNCE_MS)` if no timer is pending.

### `flush()` — line 49
- Clears the timer reference (debounce window done).
- Snapshots `buffer` into `batch`, resets `buffer = []`.
- `fetch(ENDPOINT, { method:'POST', headers:'application/json', body: JSON.stringify(batch), signal: ctrl.signal })` with a 2s `AbortController` timeout (lines 55–63).
- On success: `fails = 0`.
- On failure: `fails++`; if `fails >= 5` set `alive = false` and emit a one-shot warning via `window.__gmpOrigConsoleWarn` (the ORIGINAL `console.warn` captured before patching, to avoid recursion through the patched method) — lines 67–75.

### Monkey-patching (lines 80–90)
For each level in `['log','info','warn','error','debug']`:
- Snapshot the original via `const orig = console[level]`.
- For `level === 'warn'`, also stash on `window.__gmpOrigConsoleWarn` (used by `flush` to break recursion).
- Replace `console[level]` with a function that calls `push(level, arguments)` then `orig.apply(console, arguments)`.
- Wrapped in try/catch so a single replacement failure does not abort the others.
- Important: the patched function **always calls through to the original**, so devtools still see the log natively.

### Window-level handlers (lines 93–111)
- `window.addEventListener('error', ...)` — captures uncaught exceptions, including `filename:lineno:colno` synthesis when `error.stack` is missing.
- `window.addEventListener('unhandledrejection', ...)` — captures Promise rejections.
- Both wrap `push` in try/catch with the comment "never throw" — defensive: if the bridge itself fails, it must not break the page.

### Final line (114)
`push('info', ['[devLogger] online (source=UI)'])` — one-shot heartbeat on successful init. This is the first entry in every dev session's log feed.

---

## DOM lifecycle

- **None.** No DOM access, no `DOMContentLoaded` listener (script runs synchronously at parse-time, BEFORE other UI scripts per `sidepanel.html:712`).
- **No modal injected.**

---

## Messages

- **Outgoing IPC:** none (no `chrome.runtime.sendMessage`). Uses HTTP POST to the local sink only.
- **Incoming IPC:** none.

---

## CSP compliance audit

- **No `innerHTML`, no inline handlers.**
- **`fetch(ENDPOINT)`** to `http://127.0.0.1:9876/log` — this is the only network egress. For MV3, the host must appear in `manifest.host_permissions` OR the `connect-src` directive of CSP must allow it. Audit recommendation: confirm `connect-src 'self' http://127.0.0.1:9876` (or equivalent permissive policy on dev builds only).
- The endpoint is **plain HTTP** (no TLS) — acceptable for localhost dev.
- **Safe in production** because the IIFE returns early before any `fetch` call. No CSP impact on the CWS build.

---

## Production-safety check

Confirmed: when `manifest.update_url` is set (CWS install):
1. Gate at line 18 returns `undefined` immediately.
2. No `console.*` patching occurs — native methods intact.
3. No `error` / `unhandledrejection` listeners installed.
4. No buffer, no timer, no fetch.
5. `window.__gmpOrigConsoleWarn` is **not** set — but no code reads it because nothing was patched.

**Cost of inclusion in CWS build:** the closure executes once (~6 lines of manifest read + comparison), returns, and the IIFE result is discarded. Effectively zero runtime cost and zero memory cost beyond the source bytes.

> **Caveat:** the source bytes themselves (~4 KB) ship to CWS users. If bundle size is a concern, a build-time strip via env flag would eliminate even that. Not currently an issue.

---

## Dead code / unused exports

- **None.** The IIFE has no exports; all symbols are internal.
- `window.__gmpOrigConsoleWarn` is the only `window`-attached symbol, used only by `flush()` internally. It is intentionally global so the patched `console.warn` itself cannot accidentally recurse through it.

---

## Risks

- **Buffer growth before SW is reachable:** if the user opens the side panel and the dev sink is down for the first 5 attempts × 100ms debounce, the buffer can briefly hold up to ~500 entries before the kill switch trips. With the 5000 hard cap, even a heavy debug session is bounded.
- **No request-id correlation:** the log sink sees entries with timestamps but no session id. The `SOURCE='UI'` tag distinguishes from the SW feed. Acceptable for dev.
- **Patched console is per-realm:** other UI realms (e.g. `welcome.html`) load their own scripts. `welcome.js` is NOT instrumented (it does not include `dev-bootstrap.js`). Acceptable — welcome page is short-lived.
- **Recursion-break via stashed `__gmpOrigConsoleWarn`:** the `flush` failure-path warning uses the original warn (line 72–74). If a future refactor changes the patch loop, the stash assignment (line 84) could be lost. Defensive comment exists in source.

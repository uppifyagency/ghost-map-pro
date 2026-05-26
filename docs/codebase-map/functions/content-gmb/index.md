# content/gmb/index.js — function-level map

## Overview
**Role:** ISOLATED-world content-script controller (373 LOC). Wires the
`DOMObserver` to the SW, owns the per-business send-with-retry +
localStorage durability path (B2-7), and exposes the
`chrome.runtime.onMessage` command surface for `start_scraping` /
`stop_scraping` / `force_collect_all` / `get_status` / `reset`. Loaded by
`loader.js` via dynamic `import()`.

**This is NOT a barrel export.** It is the actual entry point that
constructs the observer, registers the SW message bridge, manages the
durable queue, and tears down on unload.

## Module-level state (L19–L20, L117–L119, L275)
- `observer` (L19) — singleton `DOMObserver` instance, lazily constructed
  by `initialize()`.
- `isMonitoring` (L20) — boolean lifecycle flag; mirror of observer's
  `start()`/`stop()` state, used to gate idempotent transitions.
- `PENDING_BUSINESSES_KEY = 'gmp:pending_businesses'` (L117) — localStorage
  key for the B2-7 durable queue.
- `PENDING_BUSINESSES_CAP = 100` (L118) — FIFO cap on queue length
  (~100 KB JSON, well below the 5 MB localStorage quota).
- `_flushingPendingBusinesses` (L119) — single-flight guard for the queue
  drainer.
- `_pendingBusinessesFlushInterval` (L275) — handle for the 60 s periodic
  drain timer; cleared by `_teardownFlushInterval` on `pagehide` /
  `beforeunload` (CO-5 fix, L288–L296).

## Public API
None exported. All surface is via `chrome.runtime.onMessage` (L302–L368)
and side-effects of module evaluation.

### Message handler actions (L318–L359)
- `start_scraping` → `startMonitoring()` (L319–L321)
- `stop_scraping` → `stopMonitoring()` (L342–L344)
- `force_collect_all` → ensures init+start, then `observer.forceCollectAll()`
  (L323–L340). **Flagged @deprecated** in source comment L323–L325: no UI
  caller located; DevTools-only path.
- `get_status` → `getStatus()` (L346–L349). **Flagged @deprecated** L346.
- `reset` → `reset()` (L351–L354). **Flagged @deprecated** L351.
- Messages with `target === 'offscreen'` are ignored (L304–L306, AUDIT
  FIX #2) — prevents racing with the offscreen document on shared
  channels.
- Messages with `action === 'parse_html'` or `'ping'` are ignored (L309–L311)
  to avoid double-handling SW→offscreen traffic that traverses this tab.
- Unknown actions return `false` (L356–L358) so the SW does not block
  awaiting a response.

## Internal helpers

### Lifecycle
- `initialize()` (L25–L37) — constructs `new DOMObserver(CONFIG,
  handleNewBusiness)`; idempotent guard at L26–L29. Called at module load
  (L371) and lazily on each command.
- `startMonitoring()` (L42–L62) — `observer.start()`, sets
  `isMonitoring = true`, returns `{status: 'started' | 'already_running' |
  'error'}`.
- `stopMonitoring()` (L67–L84) — `observer.stop()`, returns
  `observer.getStats()` in the response payload.
- `getStatus()` (L89–L95) — returns `{isMonitoring, stats, pageUrl}`.
- `reset()` (L100–L106) — delegates to `observer.reset()` (clears the
  processed-business dedup set).

### B2-7 durable-queue helpers (L121–L189)
- `_readPendingBusinesses()` (L121–L132) — defensive read; returns `[]` on
  parse failure, missing key, or localStorage unavailable (private
  browsing).
- `_writePendingBusinesses(arr)` (L134–L147) — FIFO-caps the array to
  `PENDING_BUSINESSES_CAP` (keeps the **newest** entries on overflow,
  L138–L140), JSON-serializes, swallows quota-exceeded errors.
- `_appendPendingBusiness(business)` (L149–L156) — RMW pattern. Logs a
  warning when cap is hit.
- `flushPendingBusinesses()` (L158–L189) — async drainer. Single-flight via
  `_flushingPendingBusinesses`. Iterates queue, awaits
  `chrome.runtime.sendMessage` for each; entries that throw are re-queued.
  Logs `drained successfully` or `Partial drain: N pending`.

### Send-with-retry (L194–L258)
- `handleNewBusiness(business)` (L194–L258) — observer callback. Wraps
  `chrome.runtime.sendMessage({action:'business_found', payload: business})`
  in `sendWithRetry(attempt = 1)`. On rejection:
  - Classifies as transient (CO-10 fix, L235–L242) if message includes one
    of: `Extension context invalidated`, `message port closed`,
    `Could not establish connection`, `Receiving end does not exist`, OR
    `chrome.runtime.lastError` is set.
  - Transient + attempt < 3 → exponential backoff 200 ms / 400 ms / 800 ms
    (L243–L247).
  - Non-transient or attempts exhausted → `_appendPendingBusiness` for
    durable retry (L251–L253).
  - On success: opportunistic `flushPendingBusinesses()` to drain any
    backlog from a previous SW outage (L208–L210).

### Flush triggers (L274–L296)
Five triggers all funnel into the single-flight `flushPendingBusinesses`:
1. Module load (L274).
2. 60 s `setInterval` (L275–L277).
3. `visibilitychange → visible` (L278–L282).
4. `pagehide` (L295) — preferred, fires on bfcache + close (CO-5 fix).
5. `beforeunload` (L296) — fallback. Both are `{once: true}`.

`_teardownFlushInterval()` (L288–L294) clears the interval and does one
last opportunistic flush. Pre-CO-5, the 60 s tick leaked indefinitely on
multi-hour Maps sessions.

## Persistence
- **localStorage** under key `gmp:pending_businesses` — array of
  `{business, ts}` records, cap 100, FIFO-drop oldest on overflow. Owned
  solely by this module.
- No `chrome.storage` access from this file.

## Fixes referenced
- **BLOCK-8 / MED-008** (L197): retry logic for `sendMessage` with
  exponential backoff.
- **AUDIT FIX #2** (L300–L306): ignore offscreen-targeted messages to
  prevent race with offscreen document.
- **B2-7** (L108–L296): the entire durable-queue subsystem. Replaces a
  silent-data-loss path where 3 failed retries dropped the business.
- **CO-10** (2026-05-10, L212–L234): widen the transient-classifier to
  match SW-eviction reject shapes. Pre-fix `chrome.runtime.lastError ||
  msg.includes('Extension context invalidated')` never matched the
  Promise-form reject messages, so retries never fired for the most
  common transient case — `_appendPendingBusiness` ran on attempt 1,
  skipping the in-band 200/400/800 ms recovery window.
- **CO-5** (2026-05-10, L266–L296): clear the 60 s flush interval on
  `pagehide`/`beforeunload`. Pre-fix the interval leaked for the tab's
  entire lifetime.

## Dead code / unused exports
- `force_collect_all`, `get_status`, `reset` message actions are flagged
  `@deprecated 2026-05-07 (audit)` in source comments (L323–L325, L346,
  L351). Audit found no UI callers — DevTools-console-only. Candidates
  for removal in v9.13 per the comments.

## Cross-references
- Imports: `./observer.js` (DOMObserver), `../../lib/config.js` (CONFIG),
  `../../lib/utils.js` (logger).
- Loaded by: `content/gmb/loader.js` via dynamic `import()`.
- SW handler for `business_found`: `background/sw.js` (out of scope here).

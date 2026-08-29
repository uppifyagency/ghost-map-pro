# content/gmb/index.js — function-level map

## Overview
**Role:** ISOLATED-world content-script controller (373 LOC). Wires the
`DOMObserver` to the SW, owns the per-business send-with-retry +
localStorage durability path (B2-7), and exposes the
`chrome.runtime.onMessage` command surface for `start_scraping` /
`stop_scraping` (B12-5 FIX 2026-05-29 removed the deprecated `force_collect_all`
/ `get_status` / `reset` actions — zero senders). Loaded by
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
  drainer. **Per-tab only** — cross-tab exclusion is provided by the S4
  Web Lock below.
- `businessFoundDedupe` (source `content/gmb/index.js:22`) — per-content-script sender guard from `lib/businessFoundGuards.js`; its bounded identity+content Map suppresses identical card observations while allowing progressive new fields.
- The guard is intentionally page/session scoped: it dies with the content script on navigation and cannot grow beyond its configured cap.
- `PENDING_BUSINESSES_LOCK = 'gmp:pending_businesses:lock'` (S4 FIX
  2026-08-18) — name of the exclusive, origin-scoped Web Lock
  (`navigator.locks`) that serializes every read-modify-write of the
  queue key across tabs.
- `_pendingBusinessesFlushInterval` (L275) — handle for the 60 s periodic
  drain timer; cleared by `_teardownFlushInterval` on `pagehide` /
  `beforeunload` (CO-5 fix, L288–L296).

## Public API
None exported. All surface is via `chrome.runtime.onMessage` (L302–L368)
and side-effects of module evaluation.

### Message handler actions
- `start_scraping` → `startMonitoring()`
- `stop_scraping` → `stopMonitoring()`
- **B12-5 FIX (2026-05-29):** the deprecated `force_collect_all` / `get_status` /
  `reset` cases and their `getStatus()` / `reset()` helpers were REMOVED (audited
  2026-05-07 as DevTools-only, zero UI callers; repo-wide grep confirmed no senders).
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
  handleNewBusiness)`; idempotent guard at L26–L29. Called after the module-load
  `loadConfig()` merge and lazily on each command.
  The content script consumes only `CONFIG.selectors.businessLink` at runtime.
  `scrollContainer` and `businessCard` remain configuration defaults but are not
  consumed by the current content-script runtime.
- `startMonitoring()` (L42–L62) — `observer.start()`, sets
  `isMonitoring = true`, returns `{status: 'started' | 'already_running' |
  'error'}`.
- `stopMonitoring()` (L67–L84) — `observer.stop()`, returns
  `observer.getStats()` in the response payload.
- ~~`getStatus()` / `reset()`~~ — **REMOVED by B12-5 FIX (2026-05-29)** along with
  their only callers (the deprecated `get_status` / `reset` message cases).

### B2-7 durable-queue helpers (L121–L189)
- `_readPendingBusinesses()` (L121–L132) — defensive read; returns `[]` on
  parse failure, missing key, or localStorage unavailable (private
  browsing).
- `_writePendingBusinesses(arr)` (L134–L147) — FIFO-caps the array to
  `PENDING_BUSINESSES_CAP` (keeps the **newest** entries on overflow,
  L138–L140), JSON-serializes, swallows quota-exceeded errors.
- `_withQueueLock(fn)` (S4 FIX 2026-08-18) — runs `fn` under the
  exclusive cross-tab Web Lock `PENDING_BUSINESSES_LOCK`. Falls back to
  a direct `fn()` call (pre-S4 per-tab behavior) when `navigator.locks`
  is unavailable or the lock request itself fails before `fn` ran;
  exceptions thrown BY `fn` still propagate. Web Locks auto-release if
  the holding tab dies. The lock is held only around synchronous
  localStorage sections, never across `sendMessage` awaits.
- `_appendPendingBusiness(business)` — two-phase: **synchronous write
  first, lock-protected reconcile second** (R6 FIX 2026-08-19). Phase 1 is
  the plain RMW: the record `{business, ts}` hits localStorage in the
  calling tick, so a navigation/close/crash right after the call cannot
  lose it. Phase 2 re-reads under `_withQueueLock` and re-appends the
  record only if a concurrent tab's rewrite erased it, which keeps the S4
  cross-tab guarantee. Record identity is the JSON of `{business, ts}`.
  S4 alone had moved the whole RMW inside the lock, so the write happened
  only after the lock was GRANTED — with every caller fire-and-forget,
  a tab killed while another tab held the lock lost the business that
  pre-S4 was already persisted. Accepted trade-off: a record legitimately
  delivered and dequeued inside the window gets re-appended and may be
  sent twice — benign, `business_found` is an idempotent upsert that
  answers `duplicate` and self-dequeues. Returns a never-rejecting
  promise; callers stay fire-and-forget. Logs a warning when cap is hit.
  Covered by `tests/run-r6-append-sync-durability-node.mjs` (12 checks,
  including a source-order pin that the write precedes the lock).
- `_isDeliveredResponse(response)` + `DELIVERED_STATUSES` (S3 FIX
  2026-08-18) — response-status taxonomy for `business_found` replies.
  DELIVERED (dequeue): `saved`, `duplicate`, `rejected` (M2-SEC1
  sender-validation refusal — deterministic, retry futile). TRANSIENT
  (keep queued): `init_pending` (SW init gate, NOT saved), `error`
  (handler threw, NOT saved), `undefined`/unknown future statuses (safe
  default = retry; `business_found` is an idempotent fill-holes upsert,
  so a re-send of an already-saved row returns `duplicate` and
  self-heals the dequeue).
- `flushPendingBusinesses()` — async drainer. Single-flight via
  `_flushingPendingBusinesses`. Iterates queue, awaits
  `chrome.runtime.sendMessage` for each; entries that throw OR receive a
  non-delivered response (S3 FIX) are re-queued. On `init_pending` it
  short-circuits: re-queues all remaining entries untouched and stops
  (each init-gated send blocks ~10 s in the SW's `_waitForInit`, so a
  full drain would hold the single-flight lock for minutes).
  **S4 FIX (2026-08-18): the final write is a lock-protected MERGE, not
  a blind rewrite.** The snapshot read at the top is a plain (atomic)
  read; sends happen OUTSIDE the lock; then, under `_withQueueLock`, the
  key is re-read and every entry not in the flushed snapshot (identity
  by `JSON.stringify` of the `{business, ts}` record) is appended after
  `remaining` — so appends landed cross-tab (or same-tab) during the
  send phase survive, FIFO is preserved (old remaining first, new
  appends last) and `_writePendingBusinesses` re-applies the cap-100.
  Entries stay persisted for the whole send phase (no clear-then-send),
  so a tab killed mid-drain loses nothing; re-sends self-heal as
  `duplicate`. Pre-fix, tab A's rewrite erased tab B's concurrent
  append (per-tab single-flight gave no cross-tab exclusion).
  Logs `drained successfully` or `Partial drain: N pending`.

### BUG-4 sender-side business-found gate (source lines 14, 22, 308)
- `createBusinessFoundDedupe()` is imported at `content/gmb/index.js:14` and instantiated at `content/gmb/index.js:22`.
- `handleNewBusiness()` calls `businessFoundDedupe.shouldSend(business)` at `content/gmb/index.js:308` before `chrome.runtime.sendMessage`; identical identity+content pairs stop at the sender and never cross into the service worker.
- The key includes business identity and stable content, excluding volatile `timestamp`; a later observation with a new field still sends, preserving fill-holes enrichment. The existing retry and durable queue path remains unchanged after the gate.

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
  - On resolution (S3 FIX 2026-08-18): the response is checked with
    `_isDeliveredResponse` — a resolved `sendMessage` is NOT proof of
    delivery. Non-delivered application responses (`init_pending`,
    `error`, unknown) → `_appendPendingBusiness` for durable retry (no
    in-band backoff: `init_pending` already waited ~10 s inside the SW's
    init gate). Pre-fix these were logged as "Business saved" and the
    business was lost forever.
  - On delivered response: opportunistic `flushPendingBusinesses()` to
    drain any backlog from a previous SW outage.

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
- **S3** (2026-08-18): stop treating any non-exception `business_found`
  response as delivery. `{status:'init_pending'}` / `{status:'error'}` /
  unknown statuses now keep (or place) the business in the durable queue;
  only `saved` / `duplicate` / `rejected` dequeue. Flush short-circuits
  on `init_pending`. Test: `tests/run-s3-pending-queue-status-node.mjs`
  (16 checks, real-module import under mocked chrome/localStorage/DOM).
- **S4** (2026-08-18): cross-tab localStorage race on the durable queue.
  The per-tab single-flight flag gave no exclusion across tabs: tab A's
  flush rewrote the whole key with `remaining`, erasing tab B's
  concurrent `_appendPendingBusiness` (or vice versa). Fix: every queue
  RMW (append + flush final write) runs under the exclusive cross-tab
  Web Lock `gmp:pending_businesses:lock` via `_withQueueLock`; the
  flush's final write became a merge (`remaining ++ (current −
  flushed-snapshot)`) computed under the lock. The lock never spans the
  `sendMessage` I/O. Data format unchanged; graceful fallback to per-tab
  behavior when `navigator.locks` is absent. Test:
  `tests/run-s4-cross-tab-queue-lock-node.mjs` (17 checks: interleaved
  cross-tab append survives, FIFO after merge, init_pending
  short-circuit non-regression, cap-100 after merge, both RMWs take the
  lock, deadlock watchdog for lock-across-I/O, no-locks fallback).

## Dead code / unused exports
- `force_collect_all`, `get_status`, `reset` message actions + `getStatus()` /
  `reset()` helpers — **REMOVED by B12-5 FIX (2026-05-29)**. Audited 2026-05-07 as
  DevTools-only with zero UI callers; a repo-wide grep confirmed no senders before
  removal. `observer.forceCollectAll()` (the method) remains.

## Cross-references
- Imports: `./observer.js` (DOMObserver), `../../lib/config.js` (CONFIG),
  `../../lib/utils.js` (logger).
- Loaded by: `content/gmb/loader.js` via dynamic `import()`.
- SW handler for `business_found`: `background/sw.js` (out of scope here).

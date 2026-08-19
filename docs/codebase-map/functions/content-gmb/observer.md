# content/gmb/observer.js (1330 LOC)

> **Role:** ISOLATED-world content script class (`DOMObserver`) that watches Google Maps' SPA DOM for business list-cards, deduplicates URLs through an LRU cache, batches them through an IntersectionObserver + debounced queue, and emits a `business_batch`-equivalent stream via the `onNewBusiness` callback (which the loader wires to the SW). On top of the list-card pipeline it operates two enrichment back-channels: an `R-STATE` postMessage bridge that consumes the MAIN-world `maps-state-watcher.js`'s `APP_INITIALIZATION_STATE` decode (CID→phone + full 32-field business catalog), and an `R-DETAIL` SPA URL watcher that extracts deep fields from `[role="main"]` and ships them as `business_enrichment`. It also brokers the `R-DETAIL-FETCH` network-side enrichment (delegated to the MAIN-world `detail-fetcher.js`), forwards the B2-4 kill-switch broadcast from MAIN to SW, and flushes selector telemetry every 60 s.
> **Hotspot:** 21 commits / 1330 LOC.
> **World:** ISOLATED (has access to `chrome.runtime`, isolated from page JS — see `manifest.json` `content_scripts[0]` loader, no `world` key ⇒ ISOLATED).
> **Loaded by:** Not directly declared in `manifest.json`. Loaded as an ES-module via `content/gmb/loader.js` (the only ISOLATED-world content_scripts entry, matches `https://www.google.com/maps/*`, `run_at: document_idle`). Counterpart MAIN-world scripts `maps-state-watcher.js` + `detail-fetcher.js` are declared in `content_scripts[1]` with `world: "MAIN"`, `run_at: document_start`.

## Module-level

### Imports (lines 15–21)
- `CONFIG, getElements` from `../../lib/config.js` — global config + DOM helper.
- `logger, debounce, isInViewport, isValidPhone` from `../../lib/utils.js`. (`isInViewport` imported but never referenced in this file.)
- `SelectorEngine` from `../../lib/SelectorEngine.js` — strategy-based field extraction (used for both list and detail panel).
- `normalizePhone` from `../../lib/phone-normalizer.js` (BUG #12 fix — centralized). **All four call-sites pass `{ country: 'IT' }` explicitly** (PHONE-01, 2026-06-09) — the lib also defaults to IT, so this is defense-in-depth at the data-ingestion boundary.
- `sanitizeBusinessData` from `../../lib/sanitize.js` (Step 03-03 — XSS scrub before `sendMessage`).

### Constants (static / inline)
- `DOMObserver.MAX_PROCESSING_QUEUE_SIZE = 50000` (line 57) — BLOCK-3 / MED-009 safety cap.
- `DOMObserver.PENDING_ELEMENT_TIMEOUT = 60000` ms (line 59) — BLOCK-3 / CRIT-006 orphan cleanup window.
- LRU dedup size: `CONFIG.limits.LRU_CACHE_SIZE || 10000` (line 67).
- Mutation handler debounce: **500 ms**, trailing (`debounce(() => this.processQueue(), 500)`, line 71).
- Per-item processQueue throttle: **10 ms** between extractions (line 982).
- IntersectionObserver: randomized `rootMargin` 50–500 px and `threshold` 0.05–0.15 per session (lines 132, 137–138) — BUG-013 anti-detection.
- Pending-element cleanup interval: **30 s** (line 145).
- Selector-telemetry flush interval: **60 s** (R10, line 150).
- Detail-panel URL-change debounce: **1200 ms** (line 632).
- Fallback MAIN-world watcher self-injection probe: **3 s** after start (line 315).
- State-watcher periodic refresh request: **4 min** (`STATE_REARM_MS = 4 * 60 * 1000`) — B2-1, re-scoped by M5+R3-C4 (2026-08-18): the watcher poll no longer self-stops, so this is no longer a liveness keepalive; each request forces one idempotent full-snapshot republish that heals the ISOLATED caches after undetectable losses (dropped message, observer re-instantiated).
- Detail-fetch retry cooldown: **30 s** (`DETAIL_FETCH_RETRY_COOLDOWN_MS`, R3-C3a 2026-08-18) — minimum spacing between pipeline-driven re-fires of the same retryable card (gates only; direct `_maybeFireDetailFetch` calls unaffected).
- Detail-fetcher response wait: **40 000 ms** default (Forensic #16 raised it from 12 s).

### Module-level state (instance fields, lines 62–112)
- `this.config`, `this.onNewBusiness` — callback the queue feeds.
- `this.observer` (`MutationObserver`), `this.intersectionObserver` (`IntersectionObserver`).
- `this.processedUrls` — `LRUCache` instance, primary dedup gate.
- `this.processingQueue: Array<{element, url}>`, `this.isProcessing: boolean` — async queue.
- `this.debouncedProcess` — 500 ms-trailing wrapper of `processQueue`.
- `this.selectorEngine` — `SelectorEngine` instance.
- `this.elementToUrl: WeakMap<Element, string>` — link element ↔ extracted URL pairing for IO callback.
- `this._pendingElements: Map<Element, {url, addedAt}>` — CRIT-006 orphan tracking.
- `this._cleanupInterval`, `this._telemetryFlushInterval` — `setInterval` handles.
- **R-DETAIL state** (lines 89–91): `_enrichedUrls: Set<string>` (per-session dedup of `business_enrichment` posts), `_lastDetailUrl`, `_detailDebounceTimer`.
- **R-STATE state** (lines 102–112):
  - `_stateCidPhoneMap: Map<cidLower, {formatted, canonical}>` + `_stateCidPhoneMapSize` (legacy phone-only).
  - `_stateBusinessMap: Map<cidLower, FullBizCatalog>` + `_stateBusinessMapSize` (full 32-field catalog).
  - `_stateMessageListener` — bound `window.message` handler.
- Lazily created (no initializer in `constructor`):
  - `_detailFetchFlagFromMain: boolean` (line 192) — MAIN-world feature-flag mirror.
  - `_detailFetchAttempted: Map<url, {attempts, done, inflight, lastAttemptAt}>` (lazy; **M6 FIX 2026-08-18**, was `Set<string>`; `lastAttemptAt` added by **R3-C3a**) — per-session outcome marker for R-DETAIL-FETCH: permanent only on definitive outcome (success / deterministic 4xx negative / invalid_payload); transient failures (timeout, kill-switch, 403/429/5xx, soft rate-limit body, network error) keep the card retryable within `MAX_DETAIL_FETCH_ATTEMPTS = 3` fired requests; kill-switch/feature-flag refusals don't burn attempts (M1 coherence). Retryable markers re-open the `processedUrls` discovery gates via `_isDetailFetchRetryable` (R3-C3a).
  - `_driftTelemetry` + `_lastDriftWarnAt` (lazy; **R3-C1b 2026-08-18**) — latest JSPB drift-ledger snapshot ingested from `payload.drift`, exposed via `getStats()`.
  - `_pendingTelemetryBatch: {batchId, snapshot}|null`, `_telemetrySenderId`, `_telemetryBatchSeq` (lazy; **M8 FIX 2026-08-18**) — single pending immutable telemetry batch, retransmitted verbatim until acked.
  - `_stateRearmTimer` (line 274), `_stateFallbackTimer` (line 295), `_detailTrigger` (line 568).

## DOM lifecycle
- **Start:** caller (loader.js) constructs `new DOMObserver(config, onNewBusiness)` then calls `start()`. `start()` connects the `MutationObserver` to `document.body` with `{childList:true, subtree:true}` (lines 125–128), creates the `IntersectionObserver`, runs `processExistingBusinesses()` against `document.body`, then arms three subsystems: `_cleanupInterval` (30 s), `_telemetryFlushInterval` (60 s), `_setupDetailWatcher()`, `_setupStateMapListener()`.
- **Stop:** `stop()` disconnects both observers, clears the three intervals, calls `_teardownDetailWatcher()` and `_teardownStateMapListener()`, flushes telemetry once more, and clears the unbounded dedup Sets (`_enrichedUrls`, `_detailFetchAttempted`) — CO-4 fix.
- **Reset:** `reset()` is a softer recycle — drops `processedUrls`, the queue, and the two dedup Sets, but leaves observers + intervals running.
- No URL-match guard inside the class — the manifest's `matches` array does that; observer assumes it is only ever instantiated on `https://www.google.com/maps/*`.

## Functions

### `class LRUCache` — line 26
Plain insertion-ordered LRU on top of a `Map` (insertion order = recency).
- **`constructor(maxSize)`** — line 27. Stores `maxSize`, creates empty `Map`.
- **`add(key)`** — line 32. Promotes existing key by `delete`+re-set; evicts oldest via `keys().next().value` when full. Side-effect only.
- **`has(key)`** — line 41. Pure delegate.
- **`clear()`** — line 45. Delegate; no return.
- **`get size()`** — line 49. Delegate.

### `class DOMObserver` — line 54

#### `constructor(config, onNewBusiness)` — line 61
- **Params:** `config` (unused beyond storage), `onNewBusiness: (business) => void`.
- **Side-effects:** initializes all module-level instance fields (see above).
- **Calls:** `new LRUCache`, `debounce`, `new SelectorEngine`, `new WeakMap`, `new Map`, `new Set`.
- **Notes:** Does **not** start observing; `start()` does.

#### `start()` — line 118
- **Side-effects:** wires `MutationObserver` to `document.body`, creates `IntersectionObserver` with randomized thresholds (BUG-013), kicks off `processExistingBusinesses()`, starts cleanup + telemetry intervals, arms detail + state subsystems.
- **Calls:** `handleMutations`, `handleIntersection`, `processExistingBusinesses`, `_cleanupOrphanedElements`, `_flushSelectorTelemetry`, `_setupDetailWatcher`, `_setupStateMapListener`.
- **Returns:** void.

#### `_setupStateMapListener()` — line 171, `@private`
- **Role:** the heart of the R-STATE bridge. Installs `window.addEventListener('message', …)` to receive messages from the MAIN-world `maps-state-watcher.js`.
- **Origin filter:** `event.origin && event.origin !== location.origin` rejects cross-origin posts. Comment (lines 173–181) explicitly notes that `event.source === window` is unreliable across the ISOLATED↔MAIN boundary because Chrome wraps the `window` proxy per world, so origin-equality is the load-bearing check.
- **Messages consumed (data.type ↦ effect):**
  - `gmp:detail:flag-state` — caches `_detailFetchFlagFromMain` (R-DETAIL-FETCH).
  - `gmp:detail:kill-switch` — **B2-4 forward**: re-emits as `chrome.runtime.sendMessage({action: 'detail_fetcher_kill_switch', payload: {tripped, consecutiveFails, timestamp}})` so the sidepanel sees the kill state (pre-fix: silent kill, sidepanel showed "scraping in progress" while everything failed).
  - `gmp:state-map` — repopulates `_stateCidPhoneMap` from `payload.map` and `_stateBusinessMap` from `payload.businesses` (keys are lowercased CIDs). **R3-C1b (2026-08-18):** also ingests `payload.drift` via `_ingestDriftTelemetry` — pre-fix the M2-shipped drift ledger arrived here and was silently dropped (consumed only `map`/`businesses`).
- **Outbound posts (right after listener install):**
  - `window.postMessage({type:'gmp:state-map-request'}, location.origin)` — immediate refresh.
  - `window.postMessage({type:'gmp:detail:flag-request'}, location.origin)` — flag-state ask.
  - `window.postMessage({type:'gmp:detail:config-state', enabled}, location.origin)` — **S2 FIX (2026-08-18)**: ISOLATED→MAIN push of the effective extension-side enablement (`CONFIG.detailFetch.enabled === true || window.__gmpEnableDetailFetch === true` in the ISOLATED world). The MAIN-world detail-fetcher now re-checks the feature flag inside its `gmp:detail:request` handler; this bridge keeps the default-on `CONFIG` path (invisible from MAIN world) working. Pinned by `tests/run-s2-detail-request-flag-gate-node.mjs`.
- **`_stateRearmTimer`**: every 4 min reposts `gmp:state-map-request` — B2-1, **re-scoped by M5+R3-C4 (2026-08-18)**. HISTORY: the watcher used to self-stop its poll 5 min after the last request, so this timer was a liveness keepalive; M5 removed that self-shutoff (the watcher poll now runs for the tab's lifetime), so the keepalive role is gone. The timer is KEPT because each request still forces one full-snapshot republish (`lastPublishedVersion = -1`, S1 version counter — formerly `lastMapJson = ''`), healing the ISOLATED caches after losses this world cannot detect (dropped `gmp:state-map` message, observer re-instantiated mid-session); the ISOLATED consumer merges idempotently, so the 4-min re-post is cheap.
- **`_stateFallbackTimer`** (line 295): 3 s after install, if neither map has been populated, self-injects `chrome.runtime.getURL('content/gmb/maps-state-watcher.js')` as a `<script src>` into `<head>`. Survives MV3 race conditions where the manifest's MAIN-world declaration didn't fire (extension reload without page refresh, etc.). This is why `content/gmb/*.js` must be `web_accessible_resources` (CO-8 limited that exposure to Maps origins only).
- **Throws:** outer `try/catch` swallows all errors to `logger.debug`.

#### `_teardownStateMapListener()` — line 325, `@private`
- Removes `message` listener, clears `_stateFallbackTimer`, `_stateRearmTimer` (B2-1), clears both maps, resets size counters.

#### `lookupStateBusiness(url)` — line 356, `@public`
- Resolves a URL → CID via `_cidFromUrl`, returns the cached FullBizCatalog object or `null`.
- Used by `extractBusinessData` (line 1034) and exposed for external callers wanting richer-than-phone data.

#### `_cidFromUrl(url)` — line 380, `@private`
- Extracts the canonical lowercase `0xhex:0xhex` CID from three URL shapes (long-form `!1s…`, short-form `?cid=` with raw or `%3A`-encoded colon). Comment block (lines 365–377) explains the third encoded form arises from `lib/urlNormalizer.js` round-trip — fixing this comparison was the bug that caused state-derived CSV columns to come up empty.

#### `_idsFromUrl(url)` — line 402, `@private`
- Returns `{cid, fid, placeId, lat, lng}` or `null`. Parses the long-form `data=!4m7!3m6!1s…!8m2!3d…!4d…!16s…!19s…` chain. Required for the `/maps/preview/place` call performed in `detail-fetcher.js`.

#### `_maybeFireDetailFetch(business)` — line 456, `@private`
- **Gating** (4 toggles, priority order — lines 458–471): `CONFIG.detailFetch.enabled`, `localStorage['gmp.detailFetchEnabled'] === '1'`, `this._detailFetchFlagFromMain`, `window.__gmpEnableDetailFetch`.
- **R5-1 FIX (2026-08-19, peer review):** the flag-off early-return stamps `lastAttemptAt` on an OPEN retry marker (non-done, non-inflight) for the URL. Pre-fix, turning the feature flag OFF with open markers left `_isDetailFetchRetryable` true forever once the cooldown elapsed — the R3-C3a retry pass re-extracted the card on EVERY mutation batch until stop/reset (unbounded CPU churn). The bump restarts the 30 s cooldown (churn bounded to 1 re-extraction/URL/cooldown) WITHOUT closing the marker or burning `attempts` (no request was fired), so the retry budget survives re-enabling the flag. Chosen over closing the marker (`done=true`), which would forfeit the retry after re-enable. Test: `tests/run-r5-residuals-node.mjs` (R5-1).
- **Skip conditions:** business has phone already (but see the R3-C3a recovered-phone branch below); href not parseable to 5 ids; URL marker in `_detailFetchAttempted` is `done`, `inflight`, or has exhausted `MAX_DETAIL_FETCH_ATTEMPTS` (3).
- **M6 FIX (2026-08-18, supersedes the Forensic #16 timeout-only marker drop):** the marker is a `Map<url, {attempts, done, inflight, lastAttemptAt}>`. Outcome classification via `_isPermanentDetailFailure(result)`: definitive outcome (success, deterministic 4xx negative such as 400/404, `invalid_payload`) ⇒ `done = true`, never re-fired; transient failure (timeout, `kill_switch_tripped`, `feature_disabled`, **403/429/5xx** (R3-C3b widened this from 429/503 — 5xx are transient by definition, Google 403 is rate-limit/challenge), soft rate-limit body with status 200, network error, missing reply) ⇒ card stays eligible for a later trigger, bounded at 3 fired requests. Kill-switch/feature-flag **refusals** decrement `attempts` back (zero network was consumed), so cards refused during an M1 outage keep their full retry budget after the half-open recovery. Tests: `tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs` (M6.1–M6.8), `tests/run-r3-observer-watcher-completions-node.mjs` (C3a/C3b).
- **R3-C3a recovered-phone branch (2026-08-18):** when the business HAS a phone but the URL carries an open (non-done, non-inflight) retry marker — i.e. an earlier attempt means the SW record shipped phone-less and DOM/state has since caught up on a re-encounter — the phone ships once as a `business_enrichment` `{fields:{phone}}` and the marker closes.
- **Calls:** `fetchDetailViaNetwork(business.googleMapsUrl)`; on success, merges `{phone, website, address, rating, reviewCount, hoursRaw, hoursDaysFound, latitude, longitude}` into a `business_enrichment` chrome.runtime message.
- **EXP-01 (2026-06-10):** `ids.lat`/`ids.lng` (parsed by `_idsFromUrl`, already required by the detail-fetch payload) are copied into `fields.latitude`/`fields.longitude` (lines 507–510) — named to match the record schema consumed by `data-exporter`'s `DISCARD_OUT_OF_RADIUS`. Pre-fix only the JSPB state catalog populated coords (~21% of rows), so the export radius filter ran fail-open on the other ~79%. The coords are added **BEFORE** the empty-`fields` check (line 511) on purpose: a coords-only enrichment now ships, closing the ~21%→~100% coverage gap.
- **Forward whitelist (DEBT-CSV-1 RESOLVED 2026-06-11, decision: WIRE):** the result handler rebuilds a fresh `fields = {}` from the detail-fetcher result. Pre-fix it forwarded **only** `phone`/`website`/`address`/`rating` (plus `latitude`/`longitude` since EXP-01) and dropped `reviewCount`/`hoursRaw`/`hoursDaysFound` at this boundary, leaving the matching merge branches in `_doEnrichmentMerge` unreachable (dead code) and the hours telemetry stuck on the "missing" path. Now all three are forwarded (guards mirror the merge's: `!= null` for the numerics, truthy for `hoursRaw`); the SW merge type-validates the numerics (EXP-01 standard — the postMessage bridge is page-forgeable and `reviewCount` lands unescaped in the CSV Reviews cell). CSV surfacing is via fallback into the same-semantics columns (`Reviews`, `Opening Hours`), no new columns. Historical context: `FINDINGS.md Appendix D (DEBT-CSV-1)`; test: `tests/run-debt-csv1-detail-fields-node.mjs`.
- Fire-and-forget; promise-chain errors are swallowed (kill-switch in `detail-fetcher.js` handles systemic failures).

#### `fetchDetailViaNetwork(href, {timeoutMs=40000, query='place'}={})` — line 533
- **Returns:** `Promise<{ok, fields, status, latencyMs, error}>`.
- **Mechanism:** generates a unique `id`, registers a temporary `window.message` handler matching `data.type === 'gmp:detail:response' && data.id === id`, posts `{type:'gmp:detail:request', id, payload:{cid, fid, placeId, lat, lng, query}}` to MAIN world. Resolves on response or timeout (cleans up listener either way).
- **Forensic #16 (2026-06-11):** default timeout raised **12s → 40s** to cover the MAIN-world detail-fetcher's worst case (3 attempts × 10s + 2s+4s backoff + jitter ≈ 36.5s; it always posts a response). Pre-fix the 12s timer fired first, dropping slow-but-successful fetches, stranding the URL in `_detailFetchAttempted` forever, and the late success even reset the fetcher kill-switch. The "timeout ⇒ marker dropped" half of #16 is **superseded by M6** (2026-08-18): timeouts are now one of the transient classes handled by the bounded-retry marker (same intent, wider coverage).
- **Cross-world contract:** `detail-fetcher.js` (MAIN) performs the actual `fetch('/maps/preview/place?…')`.
- **M7 FIX (2026-08-18):** the response listener now filters on `event.origin !== location.origin` (aligned with the CT-4 state-map listener — the file's own comment documents `event.source === window` as unreliable across MV3 worlds; the old check also validated no origin) **plus** `_isValidDetailResponse(data)` shape validation. A malformed envelope is ignored **without disarming the listener** (a later valid response or the timeout still decides the request). Threat-model honesty: the response arrives via page-forgeable postMessage — the filter blocks cross-origin frames and dirty/malformed payloads, it cannot authenticate the fetcher. Test: `run-m6-m7-m8-…` (M7.1–M7.7).

#### `_isValidDetailResponse(data)` — line 742, `@private`
- **M7 (2026-08-18):** envelope validation mirroring exactly what `detail-fetcher.js` posts: `ok` boolean; `error` null/string; `status`/`latencyMs` null/finite number; `fields` null or non-array object; known enrichment fields type-checked (`phone/website/address/hoursRaw` strings, `rating/reviewCount/hoursDaysFound` finite numbers). Unknown extra keys pass (forward-compat).

#### `_isPermanentDetailFailure(result)` — `@private`
- **M6 (2026-08-18), taxonomy widened by R3-C3b:** classifies a detail-fetch result. Permanent: `ok:true` (definitive outcome), `invalid_payload` (deterministic SEC-01 reject), deterministic 4xx negatives (400, 404, 410, …). Transient: 200 (soft rate-limit / CAPTCHA body), **403** (Google rate-limit/challenge, not a per-place verdict), **429**, **every 5xx** (server-side by definition — pre-R3 500/502/504 were wrongly permanent), and everything without a finite status (timeout / kill-switch / feature-flag / network exception / missing reply).

#### `_isDetailFetchRetryable(url)` — `@private`
- **R3-C3a (2026-08-18):** predicate consulted by all four `processedUrls` gates (`checkForBusinesses` ×2, `handleIntersection`, `processQueue`, `forceCollectAll`). True iff a marker exists AND is not `done`, not `inflight`, has `attempts < MAX_DETAIL_FETCH_ATTEMPTS`, and `DETAIL_FETCH_RETRY_COOLDOWN_MS` (30 s) elapsed since `lastAttemptAt`. Pre-fix the M6 bounded retry was unreachable in the real pipeline: every trigger re-passed the LRU gate, which blocks a once-seen URL for the session (only tests, calling `_maybeFireDetailFetch` directly, exercised the budget). A retry pass re-extracts and may re-fire the fetch, but does **not** re-emit `onNewBusiness` (no duplicate `business_batch`; enrichment merges fill the SW record's holes).

#### `_ingestDriftTelemetry(drift)` — `@private`
- **R3-C1b (2026-08-18):** consumer for the watcher's JSPB drift ledger (`payload.drift`: `canaryFailures` + `fallbackRecoveries` + `recordsChecked`; per-record event counts since R3-C1a). Validates shapes (page-forgeable bridge — non-finite counter values dropped; an entirely-invalid envelope is ignored without clobbering the last good snapshot), caches the snapshot on `_driftTelemetry` (exposed via `getStats()` — console-free observability), and logs growth via `logger.warn` rate-limited to 1/min. **Deliberately NOT injected into the M8 `selector_telemetry` batch**: every snapshot entry's hits/attempts feed `Statistics.selectorTotalHits/TotalAttempts` — the denominators of the selector-decay canary (`getSelectorDecayReport.classShare`) — so drift pseudo-entries would dilute an unrelated metric, and teaching the SW sink to filter them is outside this file. The ledger is cumulative (idempotent to re-deliver), so the lossy postMessage channel needs no ack protocol.

#### `_lookupStatePhone(url)` — line 546, `@private`
- Returns `entry.formatted || entry.canonical || null` from the legacy phone-only map. Used in `extractBusinessData` line 1033.

#### `_setupDetailWatcher()` — line 565, `@private`
- **Forensic #2 (2026-06-11):** listens to `gmp:urlchange` (dispatched by the MAIN-world `maps-state-watcher.js` from the page's real `history.pushState`/`replaceState`) **plus** native `popstate`; both route to `this._detailTrigger` → `_onDetailUrlMaybeChanged`. Fires once immediately for pages already on `/maps/place/X`. The pre-fix code monkey-patched `history` in the ISOLATED world and listened to its own `ghostmap:locationchange` — which the page's SPA navigation never triggered, so R-DETAIL was DEAD for the dominant flow (card click → detail panel). DOM events cross isolated-world boundaries, so the MAIN watcher's event is the correct source; the dead ISOLATED patch (`__ghostMapHistoryHooked`) was removed.

#### `_teardownDetailWatcher()` — line 601, `@private`
- Removes the two listeners, clears `_detailDebounceTimer`. Leaves the `history.*` monkey-patches in place (intentional — idempotent on next start).

#### `_onDetailUrlMaybeChanged()` — line 619, `@private`
- Returns early unless URL contains `/maps/place/`. Computes `_sessionEnrichmentKey(url)` and skips if already in `_enrichedUrls`. Otherwise debounces `_tryEnrichDetail(normalized)` by **1200 ms**.

#### `_tryEnrichDetail(normalizedUrl)` — line 665, `@private`
- Re-validates URL hasn't changed during debounce.
- Selects `div[role="main"][aria-label]` (preferred) or `[role="main"]`. Sanity-rejects when `aria-label` is empty or `^google maps$/i`.
- Calls `selectorEngine.extractDetailFields(main, location.href)` to get the 6 deep fields (placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes[], reviewDistribution, phone).
- Defers (no send) if all fields look defaulty — panel hasn't finished rendering.
- Normalizes the detail-panel phone via `isValidPhone` + `normalizePhone(fields.phone, { country: 'IT' })` (line 701; PHONE-01 explicit-country).
- `sanitizeBusinessData` is applied to string fields only (arrays/objects pass through).
- **EXP-01 (2026-06-10):** best-effort `_idsFromUrl(window.location.href)` coords are added to `payload.fields.latitude`/`payload.fields.longitude` (lines 735–741, own `try/catch` — coords are opportunistic, never block the enrichment). Deliberately added **AFTER** the "panel not populated" gate: URL-derived coords must never satisfy that gate, or the defer-retry would be skipped and the real panel fields lost. Names match the record schema consumed by `data-exporter`'s `DISCARD_OUT_OF_RADIUS`.
- **Sends:** `chrome.runtime.sendMessage({action:'business_enrichment', payload:{googleMapsUrl, fields:{placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes, reviewDistribution, phone, latitude?, longitude?}}})`.
- Marks URL in `_enrichedUrls` only after callback (best-effort dedup).

#### `_sessionEnrichmentKey(url)` — line 741, `@private`
- Returns `origin + pathname` (drops query). Coarser than the SW's `urlNormalizer.getCanonicalDbKey` — by design, to fold all `?cid=` shape variations of the same `/maps/place/X` path. Renamed from `_normalizeMapsUrl` in v9.10.

#### `_flushSelectorTelemetry(isFinal = false)` — line 1002, `@private`
- **M8 FIX (2026-08-18):** reset-on-snapshot with a single pending immutable batch. When no batch is pending, snapshots `selectorEngine.getTelemetry()`, assigns a `batchId` (`<senderId>:<seq>`, senderId random per instance so concurrent tabs never collide) and resets the engine immediately — deltas arriving afterwards accumulate in the engine for the NEXT batch (bounded counters, no queue, no loss). Sends `{action:'selector_telemetry', payload:{batchId, snapshot}}`; on `{ok:true}` ack clears the pending batch; on lost ack the batch is retransmitted **verbatim** next flush and the SW dedups on `batchId` (`lib/Statistics.ingestSelectorTelemetryBatch`) — "recorded but ack lost" counts exactly once. Pre-fix (reset-only-on-ack + additive SW sink) double-counted on a lost ack. Never throws. Test: `run-m6-m7-m8-…` (M8.1–M8.6).
- **R5-5c FIX (2026-08-19, peer review):** `isFinal=true` (passed only by `stop()`). When the final flush finds a retransmit still pending, the engine deltas accumulated SINCE that batch's snapshot (up to ~60 s, the flush interval) had no next flush to pick them up and died with the tab. Now they ship as ONE extra batch (own `batchId`, SW-side dedup untouched); the single-pending invariant is relaxed only at teardown, where no further retransmit can occur. Test: `tests/run-r5-residuals-node.mjs` (R5-5c).

#### `stop()` — line 785
- Disconnects observers, clears intervals, runs teardown helpers, final telemetry flush (`_flushSelectorTelemetry(true)` — R5-5c, ships deltas stuck behind a pending retransmit), clears `_enrichedUrls` + `_detailFetchAttempted` (CO-4 fix — comment lines 816–824 documents the 10 MB+ leak that motivated the fix).

#### `handleMutations(mutations)` — line 836
- For every `childList` mutation, iterates `addedNodes`; on each `ELEMENT_NODE` calls `checkForBusinesses(node)`. No debouncing here — debouncing happens after queueing.

#### `handleIntersection(entries)` — line 851
- Per intersecting entry: resolves the URL via `elementToUrl` WeakMap, deduplicates against `processedUrls` (retryable detail-fetch URLs pass, R3-C3a), hands off to `addToProcessingQueue`, then `unobserve` + `WeakMap.delete` + `_pendingElements.delete`.

#### `processExistingBusinesses()` — line 871
- Single call to `checkForBusinesses(document.body)`.

#### `checkForBusinesses(element)` — line 879
- Two-pass discovery:
  1. `element.querySelectorAll('a[href*="/maps/place/"]')` — observed by IntersectionObserver (lazy viewport-triggered extraction).
  2. `getElements(CONFIG.selectors.businessLink, element)` — direct push to processing queue (no IO gate). Fallback for selector-config matches.

#### `extractBusinessUrl(element)` — line 905
- Reads `href` → `data-value` fallback. Returns `null` unless URL contains `/maps/place/`. Normalizes via `new URL(url, location.href)` and returns `origin + pathname` (intentionally strips query — same coarseness as `_sessionEnrichmentKey`).

#### `addToProcessingQueue(element, url)` — line 928
- Drops oldest 10 % when queue exceeds `MAX_PROCESSING_QUEUE_SIZE` (MED-009 cap). Pushes `{element, url}`, then calls `this.debouncedProcess()` (500 ms trailing).

#### `processQueue()` async — line 943
- Re-entry guard via `isProcessing`. Drains queue with `shift()`, dedupes against `processedUrls`, marks each as processed, calls `extractBusinessData`, on truthy result invokes `onNewBusiness(business)` and `_maybeFireDetailFetch(business)`. Sleeps 10 ms between iterations to keep the main thread responsive.
- **R3-C3a (2026-08-18):** a URL already in `processedUrls` whose detail-fetch marker is retryable is drained as a *retry pass*: `extractBusinessData` + `_maybeFireDetailFetch` run again, `onNewBusiness` does **not** (a re-send could clobber merged enrichment in the SW).
- **Throws:** caught per-iteration via `try/catch`; observer keeps running.

#### `extractBusinessData(element, url)` async — line 992
- **Container selection** (CS-001 strategies, lines 1001–1024):
  1. `closest('[role="article"]')` — semantic.
  2. `closest('div[jsaction]')`.
  3. `parentElement?.parentElement` — last resort.
- Calls `selectorEngine.extractAll(container)` for DOM-side fields.
- **R-STATE merge** (lines 1028–1093): looks up `_lookupStatePhone(url)` and `lookupStateBusiness(url)`. DOM-extracted values always win; state fills holes. **BR-3 (ATP 2026-07-17):** the four numeric state-map copy sites (`stateRating`, `stateReviews`, `business.latitude`, `business.longitude`) are clamped through the shared predicates of `lib/rangeGuards.js` (`isPlausibleRating` 0–5, `isPlausibleReviewCount` ≥ 0, `isPlausibleLatitude` |v|≤90, `isPlausibleLongitude` |v|≤180) — the state-map is a page-forgeable MAIN-world bridge and previously only type-checked (`typeof === 'number'`): a forged `latitude: 9999` silently dropped the row via `isOutOfRadius`. Same predicates consumed by `lib/enrichmentMerge.js` (SSOT — the two seams can't drift apart again). Attaches ~28 extra catalog fields (placeId, knowledgeGraphId, latitude/longitude, **city** + **addressFormatted** + **websiteDomain** + **ownerPhotoUrl** (all 4 wired 2026-05-28), postcode, province, countryCode, timezone, adminRegions, categoryNames/Codes, priceRange/Histogram, openStatus*, hoursWeekly, reservationUrl/Domain, primaryPhotoUrl, ownerName/Id, reviewSnippet, serviceOptions, searchResultType, **orderOnlineUrl** + **orderOnlineSource** + **creditCards** (W2, gosom-hardening 2026-07-22 — `inner[75]` order-online link + `inner[100]` accepted-payments relabel; surfaced as CSV cols 55–57)). **Audit note (2026-05-28):** four watcher fields were extracted but never merged here pre-fix — `city` (`inner[166]`, no column), `addressFormatted` (`inner[39]`, no column), and the two **dead-column** cases `websiteDomain` (`inner[7][1]`) + `ownerPhotoUrl` (`inner[157]`) which owned CSV columns that stayed permanently empty in production (only the test fixture populated them). All four are now merged. Still unmerged/unsurfaced (low value): `addressFull`, `addressLine1/2`, `street`, `languageCode`, `reviewsText`, `reviewsUrl`. **Correction (2026-05-28 deep-research):** `primaryCategory` (`inner[13][0]`) is **not** dropped — it is consumed as the `category` fallback at `observer.js:1050→1068` (`stateCategory`), the same shadow pattern `addressFormatted` had before it got its own column: it populates the shared `category` field only when the DOM value is empty, and is silently overwritten by the DOM value whenever that exists. Tracing field-name presence alone (`business.primaryCategory =`) misreads this as "dropped"; it is value-flowed into a renamed field.
- **Phone post-processing** (lines 1110–1124): handles both string and array shapes; deduplicated join with `' / '` separator. Validation via `isValidPhone`; on rejection sets `null`. Both the array `.map` (line 1115) and the scalar branch (line 1119) call `normalizePhone(p, { country: 'IT' })` — PHONE-01 explicit-country.
- **Container text fallback** (cached in `containerText`, M1-PERF1): regex phone extraction via `extractPhone(containerText)` if no phone yet.
- **Italian B2B hours** (lines 1126–1157): four regex patterns covering "Chiuso · Apre …", "Aperto 24 ore", "Orario: …", and a generic `HH:MM-HH:MM` range. Writes `business.openingHours`.
- **Dev-only `rawText`** (lines 1164–1166): only if `CONFIG.isDevelopment === true` (strict equality — CS-004 fix to prevent leak when undefined).
- **Sanitize** with `sanitizeBusinessData` (Step 03-03) before returning.
- **Returns:** `safeBusiness` object or `null` on error/no-container.

#### `forceCollectAll()` — line 1184
- Turbo-mode escape hatch. Bypasses IntersectionObserver: gets every `a[href*="/maps/place/"]`, queues each new URL directly, then synchronously invokes `processQueue()`.
- **Returns:** `{found, added, alreadyProcessed}` for caller telemetry.

#### `extractPhone(text)` — line 1231
- Iterates `CONFIG.extraction.phone.gmbPatterns`. First match that passes `isValidPhone` is normalized via `normalizePhone(phone, { country: 'IT' })` (line 1241; PHONE-01 explicit-country) and returned. Else `null`.

#### `_cleanupOrphanedElements()` — line 1244, `@private`
- Iterates `_pendingElements` Map; drops any entry older than `PENDING_ELEMENT_TIMEOUT` (60 s). For each cleaned: `elementToUrl.delete`, `_pendingElements.delete`, `intersectionObserver.unobserve`. Logs count at `debug`.

#### `getStats()` — line 1268
- Returns `{processed: processedUrls.size, queued: processingQueue.length, isProcessing, drift}` — `drift` (R3-C1b) is the latest ingested JSPB drift-ledger snapshot (`{canaryFailures, fallbackRecoveries, recordsChecked, total, updatedAt}`) or `null`.

#### `reset()` — line 1279
- Soft recycle: clears `processedUrls`, empties `processingQueue`, clears `_enrichedUrls` + `_detailFetchAttempted` (CO-4). Observers/intervals untouched.

#### `export default DOMObserver` — line 1293
- Class is also a named export (line 54). Default export is the same class.

## Sub-systems

### MutationObserver pipeline
- **Selectors:**
  - Primary: `a[href*="/maps/place/"]` (line 880) — broad anchor sweep.
  - Fallback: `CONFIG.selectors.businessLink` via `getElements()` (line 893).
  - Container: `[role="article"]` → `div[jsaction]` → `parentElement²` (CS-001 cascade, lines 1002–1014).
- **Mutation classification:** only `mutation.type === 'childList'` with non-empty `addedNodes` is processed (lines 837–844). Removed/attribute mutations are ignored — Maps' DOM doesn't surface removals in a useful way.
- **Debounce strategy:** trailing 500 ms via `lib/utils.debounce` on `processQueue` (line 71). New `addedNodes` aren't debounced (they're queued immediately); only the actual drain is.
- **LRU dedup:** `processedUrls` LRU (capacity 10 000) is consulted at three points: (a) `checkForBusinesses` before observing, (b) `handleIntersection` before queueing, (c) `processQueue` before extraction. Forms a triple gate against duplicate work. **R3-C3a (2026-08-18):** every gate (plus `forceCollectAll`) additionally admits URLs whose detail-fetch marker is retryable (`_isDetailFetchRetryable`: transient failure, budget left, 30 s cooldown elapsed) — the retry pass re-fires the fetch without re-emitting the business.

### R-STATE bridge (ISOLATED ↔ MAIN)
- Observer listens on `window.message` (line 243). MAIN-world `maps-state-watcher.js` decodes `APP_INITIALIZATION_STATE` JSPB and posts maps via `window.postMessage`.
- **Security filter:** `event.origin === location.origin` (line 182). Comment explicitly explains why `event.source` is unreliable across worlds.
- **Inbound payload (`gmp:state-map`):**
  - `payload.map` — legacy `{cid: {formatted, canonical}}` phone-only map → `_stateCidPhoneMap`.
  - `payload.businesses` — full `{cid: BizCatalog}` map → `_stateBusinessMap`.
- **Cache use:** consulted **per list-card extraction** in `extractBusinessData` (lines 1033–1093). DOM wins; state fills holes (phone for pizzerie/pub/restaurants, plus 25 extra catalog fields).
- **Periodic refresh (B2-1, re-scoped by M5+R3-C4):** every 4 min the observer reposts `gmp:state-map-request`. Originally this kept the watcher's poll alive past a (since-removed) 5-min self-shutoff; post-M5 the watcher polls for the tab's lifetime, and the request's remaining value is the forced full-snapshot republish (S1 version counter — formerly the `lastMapJson` stringify compare) that heals ISOLATED-side cache losses. Repeated requests stay cheap: O(1) change-detection, idempotent merge.
- **Drift telemetry (R3-C1b):** `payload.drift` is ingested per message (`_ingestDriftTelemetry`), surfaced via `getStats().drift` + rate-limited `logger.warn` on growth.
- **Fallback inject (CO-8 / R-STATE FALLBACK):** if 3 s after start neither map is populated, observer self-injects `chrome.runtime.getURL('content/gmb/maps-state-watcher.js')` as a `<script src>` — requires the script to be in `web_accessible_resources` (now restricted to Google origins per manifest comment).

### R-DETAIL (detail-panel enrichment)
- **URL-change detection (forensic #2, 2026-06-11):** listens to `gmp:urlchange` (dispatched by MAIN-world `maps-state-watcher.js` from the page's real history methods) + native `popstate`. The pre-fix ISOLATED-world `history` patch + `ghostmap:locationchange` was dead for SPA navigation (it never saw the page's pushState). Cannot use `chrome.tabs.*` from a content script.
- **DOM target:** `div[role="main"][aria-label]` (with `[role="main"]` fallback).
- **Fields extracted** (delegated to `selectorEngine.extractDetailFields`): `placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes[], reviewDistribution, phone`. Since EXP-01 the payload also carries best-effort `latitude`/`longitude` parsed from the detail-panel URL via `_idsFromUrl` (added after the defer-gate; URL coords never count toward it).
- **Defer-rule:** if every field is default (no placeId, no description, claimStatus `unknown`, no `lastUpdatedByOwner`, empty `reviewThemes`, no `reviewDistribution`, no `phone`), the panel hasn't rendered — skip (the next debounce fire will retry).
- **Send:** `chrome.runtime.sendMessage({action:'business_enrichment', payload:{googleMapsUrl, fields}})`.
- **Dedup:** `_enrichedUrls` Set, session-scoped, keyed by `origin+pathname`.

### R-DETAIL-FETCH (network-side enrichment, v9.8)
- Distinct from R-DETAIL: this path fetches the place via `/maps/preview/place?…` instead of scraping the rendered panel.
- Observer side parses ids and brokers a postMessage request to `detail-fetcher.js` (MAIN); the actual `fetch()` happens there (MAIN world has page-scoped cookies / xsrf state).
- **Fire trigger:** `_maybeFireDetailFetch(business)` is called at the end of `processQueue` whenever a discovered business lacks a phone (line 976).
- **Feature flag (4 toggles, priority order):** see `_maybeFireDetailFetch`.
- **Result reception:** `fetchDetailViaNetwork` listens for `gmp:detail:response` with matching `id`, 40 s timeout (Forensic #16); same-origin filter + shape validation since M7 (2026-08-18).
- **Result side-channel:** writes back to the SW via `business_enrichment` with `{phone, website, address, rating, latitude, longitude}` (coords since EXP-01; added before the empty-check so coords-only enrichments ship).
- **Dedup / retry marker:** `_detailFetchAttempted: Map<url, {attempts, done, inflight}>` (lazy-init; M6 2026-08-18 — bounded retry for transient failures, permanent marker only on definitive outcome).

### Kill-switch forwarding (B2-4)
- The kill-switch lives in the MAIN-world `detail-fetcher.js`. On trip (consecutive failures), it posts `{type:'gmp:detail:kill-switch', tripped, consecutiveFails, timestamp}`.
- Observer relays it via `chrome.runtime.sendMessage({action:'detail_fetcher_kill_switch', payload:{tripped, consecutiveFails, timestamp}})` (lines 201–215).
- Pre-fix the kill-switch was silent: sidepanel still showed "scraping in progress" while every R-DETAIL-FETCH failed (B2-4 commit message). Observer is purely the conduit; it does not throttle/queue based on the kill state itself (the MAIN-world fetcher does).
- **Persisted state:** none in observer. The flag is volatile in MAIN-world memory; observer mirrors only the `_detailFetchFlagFromMain` enable-bit via `gmp:detail:flag-state`.

### Batch send to SW
- **Note:** Observer does **not** batch `business_batch` itself. Each discovered business is handed to `onNewBusiness(business)` (line 968) individually; the caller (likely `content/gmb/loader.js`) is responsible for batching before sending to the SW. The internal "queue" here is the `processingQueue`, which serializes DOM extraction at 10 ms/item — that's queue-of-work-to-do, not message batching.
- **business_enrichment** posts (R-DETAIL and R-DETAIL-FETCH) are sent immediately, one per URL, with per-session dedup.
- **selector_telemetry** is the only batched outbound message: aggregated for 60 s in `selectorEngine`, then flushed in a single `chrome.runtime.sendMessage`.

## Messages

### chrome.runtime.sendMessage (out to SW)
- `detail_fetcher_kill_switch` (line 203) — payload `{tripped:boolean, consecutiveFails:number, timestamp:number}`. B2-4 forward from MAIN.
- `business_enrichment` (R-DETAIL, line 743) — payload `{googleMapsUrl, fields:{placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes:[], reviewDistribution, phone, latitude?, longitude?}}` (coords since EXP-01).
- `business_enrichment` (R-DETAIL-FETCH, line 517) — payload `{googleMapsUrl, fields:{phone?, website?, address?, rating?, reviewCount?, hoursRaw?, hoursDaysFound?, latitude?, longitude?}}` (coords since EXP-01; reviewCount/hoursRaw/hoursDaysFound since DEBT-CSV-1 WIRE 2026-06-11 — previously dropped at this boundary).
- `selector_telemetry` — payload `{batchId, snapshot}` (engine per-strategy hit/miss deltas; flushed every 60 s; batchId-idempotent since M8 2026-08-18 — the SW dedups retransmissions after a lost ack).
- **(No direct `business_batch` send from this file — see Batch section.)**

### chrome.runtime.onMessage (in from SW)
- **None.** Observer does not register any `chrome.runtime.onMessage` listener. All inbound commands arrive via the loader / other content-script modules.

### window.postMessage (ISOLATED ↔ MAIN)
- **Listens for** (`window.message` event, lines 173–242 and 517–520):
  - `gmp:state-map` — full state payload from `maps-state-watcher.js`.
  - `gmp:detail:flag-state` — feature-flag value from `detail-fetcher.js`.
  - `gmp:detail:kill-switch` — kill-state from `detail-fetcher.js`.
  - `gmp:detail:response` (scoped per `id`) — `detail-fetcher.js` response to a `gmp:detail:request`.
- **Sends to MAIN world** (`window.postMessage(…, location.origin)`):
  - `gmp:state-map-request` (lines 247, 280) — refresh ask; both on install and every 4 min (B2-1 re-arm).
  - `gmp:detail:flag-request` (line 252) — feature-flag refresh.
  - `gmp:detail:request` (line 530) — `{id, payload:{cid, fid, placeId, lat, lng, query}}` for an individual place fetch.

## Recent fixes referenced
- **B2-1** (2026-05-10) — periodic 4 min `gmp:state-map-request`; originally a keepalive against the watcher's (since-removed, see M5) 5-min poll self-stop, now kept as an idempotent snapshot-refresh (re-scoped 2026-08-18, R3-C4).
- **B2-4** (2026-05-10) — kill-switch forwarding from MAIN to SW (lines 195–215). Pre-fix the sidepanel was lied to about scrape status.
- **CO-4** (2026-05-10) — clear unbounded `_enrichedUrls` (Set) + `_detailFetchAttempted` (Map since M6) on `stop()` and `reset()`. Memory leak measured at ~10 MB per structure per tab on large area-search runs.
- **M6** (2026-08-18) — R-DETAIL-FETCH bounded retry: `_detailFetchAttempted` Set→Map `{attempts, done, inflight}`; permanent marker only on definitive outcome via `_isPermanentDetailFailure`; transient failures retryable up to `MAX_DETAIL_FETCH_ATTEMPTS = 3`; kill-switch/flag refusals don't burn attempts (M1 half-open coherence). Supersedes the Forensic #16 timeout-only drop. Test: `tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs`.
- **M7** (2026-08-18) — `gmp:detail:response` listener: `event.source !== window` (unreliable across worlds, no origin validation) → strict `event.origin !== location.origin` + `_isValidDetailResponse` shape validation; malformed envelopes ignored without disarming the listener.
- **M8** (2026-08-18) — selector telemetry exactly-once on lost ack: reset-on-snapshot + single pending batch with `batchId`, retransmitted verbatim until acked; SW-side dedup in `lib/Statistics.ingestSelectorTelemetryBatch` (in-memory, same lifetime as the counters — post-eviction re-ingest is recovery, not double count).
- **R3-C1b / R3-C3a / R3-C3b / R3-C4** (2026-08-18, adversarial review of the M2-M8 wave) — (C1b) `payload.drift` finally has a consumer: `_ingestDriftTelemetry` → `getStats().drift` + rate-limited warn (deliberately not routed through the M8 batch — it would dilute the selector-decay denominators); (C3a) M6's bounded retry made reachable in the real pipeline: all `processedUrls` gates admit retryable URLs (30 s cooldown, no `onNewBusiness` re-emit, recovered-phone ships as enrichment); (C3b) failure taxonomy: 403 + all 5xx reclassified transient; (C4) stale comments about the watcher's removed 5-min poll cap corrected. Test: `tests/run-r3-observer-watcher-completions-node.mjs`.
- **CO-7** — referenced in user spec as "dismissed"; no marker found in this file (no occurrence of `CO-7`).
- **CO-8** (2026-05-10) — referenced via `web_accessible_resources` restriction in `manifest.json` (script-injection oracle); observer's fallback path at line 295–311 is the consumer that requires the now-restricted exposure.
- **CO-9 / NODE_BUDGET** — **not present in this file** (no occurrence of `NODE_BUDGET` or `CO-9`); per spec, lives in `maps-state-watcher.js`. Confirmed absent here.
- **R-STATE / R-STATE-FULL** (2026-05-05) — phone-only + full 32-field catalog bridge (lines 93–112, 220–242, 356–361).
- **R-DETAIL** (2026-05-05) — SPA-aware detail-panel enrichment (lines 83–91, 565–727).
- **R-DETAIL-FETCH** (v9.8, 2026-05-?) — network-side enrichment via MAIN-world `detail-fetcher.js` (lines 184–214, 391–536, 968–977).
- **R10** — selector telemetry flush (lines 77–82, 147–150, 756–780).
- **CS-001** — container-selection strategy cascade with logging (lines 994–1024).
- **CS-004** — strict `=== true` check on `CONFIG.isDevelopment` to prevent `rawText` leak when undefined (line 1164).
- **BUG #12** — phone normalization centralized into `lib/phone-normalizer.js` (lines 14, 1241).
- **PHONE-01** (2026-06-09) — all four `normalizePhone(...)` call-sites now pass `{ country: 'IT' }` explicitly: detail-panel phone (line 688), array `.map` (line 1115), scalar `business.phone` (line 1119), and `extractPhone`'s return (line 1241). Defense-in-depth: makes the Italian context explicit at the data-ingestion boundary even though `lib/phone-normalizer.js` now also defaults to IT.
- **BUG-012** — LRU cache size from CONFIG instead of literal `10000` (line 67).
- **BUG-013** — randomized IntersectionObserver `rootMargin` (50–500 px) and `threshold` (0.05–0.15) for anti-detection (lines 130–139).
- **BLOCK-3 / MED-009** — `MAX_PROCESSING_QUEUE_SIZE = 50000` with 10 % oldest-drop (lines 57, 928–935).
- **BLOCK-3 / CRIT-006** — `_pendingElements` orphan cleanup, 60 s timeout / 30 s sweep (lines 59, 74–76, 144–145, 1244–1263).
- **M1-PERF1** — cache `container.innerText` to avoid double reflow (line 1115).
- **Step 03-03** — `sanitizeBusinessData` on every outbound payload (lines 20–21, 690–696, 1169).
- **EXP-01** (2026-06-10) — both enrichment paths now propagate coordinates named `latitude`/`longitude` (the record schema consumed by `data-exporter`'s `DISCARD_OUT_OF_RADIUS`). (1) `_maybeFireDetailFetch` copies `ids.lat`/`ids.lng` (parsed by `_idsFromUrl`, already required by the detail-fetch payload) into the enrichment fields **before** the empty-check (lines 498–510), so coords-only enrichments now ship — closing the ~21%→~100% coords-coverage gap. (2) `_tryEnrichDetail` adds best-effort `_idsFromUrl(window.location.href)` coords to `payload.fields` **after** the "panel not populated" gate (lines 730–741) — URL coords must never satisfy that gate.

## Bug-Hunter supplementary pass (2026-05-27) — CT-4

Origin-check del state-map listener (L182) reso strict. Pre-fix
`if (event.origin && event.origin !== location.origin) return;`
short-circuit lasciava passare messaggi con origin falsy (`""`, `null`).
Post-fix: `if (event.origin !== location.origin) return;` — falsy
sempre rigettato. Sender legit nel codebase usano tutti
`window.postMessage(..., location.origin)`, quindi zero impatto su
flow validi. Test: `tests/run-ct4-observer-origin-check-falsy-node.mjs`
(6/6). Vedi `docs/codebase-map/FINDINGS.md` Appendix C.

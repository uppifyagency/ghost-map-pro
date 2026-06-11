# RAW AGENT REPORT — CONTENT SCRIPTS (agent 4/7, completed 2026-06-10)

> Forensic review subsystem report. Source of truth: code read directly. VERIFIED = agent read the code; SUSPECTED = needs runtime confirmation. Closed items (CT-1…4, CO-1/4/5/8/9/10, B2-1/2/4/7, SEC-01, EXP-01, WAR-01, OBS-01-refuted) referenced, not re-proposed.

---

# CONTENT-SCRIPT SUBSYSTEM — FORENSIC REVIEW (Ghost Map Pro v9.12.13)

## A. MACRO — Dual-world architecture

### A.1 Injection topology (VERIFIED)
- `manifest.json:39-48` — ISOLATED world: only `content/gmb/loader.js`, `document_idle`, `https://www.google.com/maps/*`.
- `manifest.json:49-59` — MAIN world: `maps-state-watcher.js` + `detail-fetcher.js`, `document_start`.
- `loader.js:16-18` dynamic-imports `content/gmb/index.js` via `chrome.runtime.getURL` ⇒ the whole transitive module graph (`observer.js` → `lib/config.js`, `lib/utils.js`, `lib/SelectorEngine.js`, `lib/sanitize.js`, `lib/phone-normalizer.js`) must be web-accessible. Confirmed by `manifest.json:61-79` (`content/gmb/*.js`, `lib/*.js`, matches restricted to 8 Google origins — CO-8/WAR-01, deliberately NOT narrowed to a file list, rationale in `manifest.json:64`).
- `index.js:330` auto-initializes the `DOMObserver` but `observer.start()` runs only on `start_scraping` (senders: `ui/sidepanel.js:438`, `background/area-search.js:1469`).

### A.2 Communication channels (VERIFIED, full inventory)

**`window.postMessage` (MAIN ↔ ISOLATED), all with `targetOrigin: location.origin`:**

| Channel | Sender → Receiver | Lines |
|---|---|---|
| `gmp:state-map` | watcher → observer | watcher:512 → observer.js:224 |
| `gmp:state-map-request` | observer → watcher | observer.js:255, 288, 312 → watcher:589-602 |
| `gmp:detail:request` | observer → fetcher | observer.js:551 → detail-fetcher.js:488-517 |
| `gmp:detail:response` | fetcher → observer | detail-fetcher.js:496, 505-516 → observer.js:538-545 |
| `gmp:detail:flag-state` / `flag-request` | fetcher ↔ observer | detail-fetcher.js:434/452 ↔ observer.js:198/260 |
| `gmp:detail:kill-switch` | fetcher → observer → SW | detail-fetcher.js:385, 547 → observer.js:209-223 → background/index.js:1286 |

**DOM events:** `ghostmap:locationchange` (dispatched+listened only in ISOLATED, observer.js:597/602/609) and `gmp:urlchange` (dispatched+listened only in MAIN, watcher:811/816/825). **These two never cross-wire — see D.5, the most significant new finding.**

**`chrome.runtime` (ISOLATED → SW):** `business_found` (index.js:153, 184 → bg/index.js:795), `business_enrichment` (observer.js:517, 743 → bg/index.js:798, ack `{status: enriched|queued|rejected|error}` per bg/index.js:1493-1536), `selector_telemetry` (observer.js:795 → bg/index.js:807, ack `{ok:true}` at bg/index.js:823 — observer resets counters only on `response.ok`, observer.js:804-807), `detail_fetcher_kill_switch` (observer.js:211 → bg/index.js:1286, `{ok:true,status:'forwarded'}`).

### A.3 Trust boundary (MAIN = hostile)
The page (and any co-resident MAIN-world script on google.com/maps) **can forge every inbound message**: both filters in use — `event.origin === location.origin` (observer.js:190) and `event.source === window` (observer.js:539, fetcher:450/489) — are trivially satisfied by page scripts. The 2026-06-09 audit refuted "OBS-01" on threat-model grounds (attacker needs code-exec on a Google origin), so this is a **documented accepted risk**. Residual attack surface, for the record:

1. **Forged `gmp:state-map`** (observer.js:224-249): phone is re-validated downstream (`isValidPhone`/`normalizePhone`, observer.js:1136-1149), but `title/website/address/category` + 28 R-STATE-FULL fields (observer.js:1101-1130) flow into the DB with only `sanitizeBusinessData` string-scrubbing — lead-data poisoning is possible. VERIFIED data flow.
2. **Forged `gmp:detail:kill-switch`** → false "enrichment dead" UI banner (DoS of UX). VERIFIED flow observer.js:209-223.
3. **Forged `gmp:detail:request`** → drives authenticated `/maps/preview/place` fetches, but SEC-01 (`isValidDetailPayload`, detail-fetcher.js:467-483) bounds the shape; max damage = burning the user's own rate-limit (concurrency 3). CLOSED 2026-06-09.
4. **Page-writable surfaces beyond postMessage** (NEW, low-sev): install sentinels `window.__gmpMapsStateWatcherInstalled` (watcher:110-111) and `window.__ghostMapDetailFetcherInstalled` (detail-fetcher.js:30-31) are page-settable → a page script can pre-set them and silently disable capture (the pattern CO-1 fixed for the history-hook sentinel, watcher:770-790, was NOT applied to these two). Also page-writable: `localStorage['gmp:pending_businesses']` (index.js:100-139) — page can inject forged businesses that `flushPendingBusinesses` (index.js:141-172) relays verbatim as `business_found`; and `localStorage['gmp.detailFetchEnabled']` (feature-flag flip). VERIFIED surfaces; impact accepted-risk tier (same prerequisites as OBS-01).

### A.4 Capture pipeline end-to-end (VERIFIED)
1. **State poll**: watcher ticks every 4 s (watcher:114, 865), reads `window.APP_INITIALIZATION_STATE`, locates the largest XSSI string via budgeted recursive search (`findJspbPayload`, watcher:150-209, NODE_BUDGET 200k + WeakSet), strips the XSSI line (watcher:473), `JSON.parse`.
2. **Parse JSPB**: `mergeFromParsedJspb` (watcher:443-462) walks the tree, treats any `node[1]` array with length>10 whose `[10]` matches `CID_RE` as a business; `extractBusiness` (watcher:368-431) decodes ~37 fields via hardcoded index paths; accumulates first-occurrence-wins into `accumulatedBusinesses` (cap 5000, watcher:148).
3. **Relay**: `tick` (watcher:498-587) re-stringifies the whole accumulator each tick, dedupes via `lastMapJson`, posts `{map, businesses}` to ISOLATED.
4. **Card matching**: observer's MutationObserver→IntersectionObserver→debounced queue finds `a[href*="/maps/place/"]` cards (observer.js:912-933); `extractBusinessData` (observer.js:1025-1215) extracts DOM fields via `SelectorEngine.extractAll`, then joins the state catalog by CID extracted from the card href (`_cidFromUrl`, observer.js:388-397; 3 URL shapes documented). DOM wins, state fills holes (observer.js:1078-1094).
5. **Detail fetch**: if still phone-less and the flag is on (4-way resolution, observer.js:458-471), `_maybeFireDetailFetch` → `fetchDetailViaNetwork` (observer.js:533-557) → postMessage round-trip to MAIN-world fetcher → `/maps/preview/place` with handcrafted `pb` (detail-fetcher.js:96-115) → regex-over-body field extraction (137-283) → response → observer ships `business_enrichment` (observer.js:517) with EXP-01 coords from the href.
6. **Relay to SW**: `business_found` with 3-retry backoff + localStorage dead-letter queue (index.js:177-241, B2-7); enrichment merge is "fill-the-holes" with a 30 s retry queue for the enrichment-beats-found race (bg/index.js:1515-1530).
7. **Poll lifecycle**: watcher self-stops after 5 min (watcher:581-586); observer re-arms it every 4 min while running (B2-1, observer.js:281-293).

---

## B. MICRO — per file

### B.1 `loader.js` (27 LOC)
Pure shim: dynamic-import + bootstrap diagnostics. Correctly documented as such (FINDINGS §9.4). No issues.

### B.2 `index.js` (332 LOC)
Owns: observer lifecycle (start/stop on message, index.js:301-307), the B2-7 durable localStorage queue (cap 100, single-flight, 5 flush triggers: module load, 60 s interval, visibilitychange, success-piggyback, pagehide/beforeunload teardown — index.js:257-279), the transient-error retry taxonomy (CO-10, index.js:218-225). Message contract live surface: `start_scraping`/`stop_scraping` only (B12-5 removed the rest, index.js:310-313). Minor: after a bfcache restore, `pagehide` (`{once:true}`, index.js:278) has already cleared the 60 s interval and there is no `pageshow` re-arm — the periodic flush stays dead for the restored page; `visibilitychange` flush still works. VERIFIED, low impact.

### B.3 `observer.js` (1330 LOC) — the god-class of the layer
Five responsibilities in one class: (1) DOM discovery pipeline (lines 118-161, 869-1019); (2) R-STATE bridge + caches (171-354); (3) R-DETAIL panel enrichment (586-760); (4) R-DETAIL-FETCH brokerage (410-557); (5) URL/CID identity parsing (388-426).

**R-STATE fallback path** (observer.js:303-323): 3 s probe — if neither state map has arrived, self-inject `maps-state-watcher.js` as `<script src=chrome-extension://…>` (web_accessible, executes in MAIN world), `onload` removes the tag and re-requests a tick. Idempotency guard in the watcher makes double-install a no-op. **Gap (NEW, VERIFIED)**: the fallback injects ONLY the watcher — if the manifest MAIN-world pair failed to install (the exact scenario the fallback exists for), `detail-fetcher.js` is equally missing and is never fallback-injected, so every `gmp:detail:request` silently times out after 12 s (observer.js:546-549). One-line fix candidate.

### B.4 `scroller.js` (109 LOC)
Dead code in production; zero imports outside `tests/performance.test.js` (which has its own inline copy). Already catalogued — FINDINGS §3.1 / QW-3. Still present.

### B.5 `maps-state-watcher.js` (866 LOC, MAIN)
Poll loop + JSPB decode + accumulator + anemic-state auto-reload (one-time, sentinel + global cap 2, watcher:663-754 — CT-2 race is a documented design choice, do not re-flag) + hardened CO-1 history hook with 5 s self-heal (watcher:796-843). Field catalog header (watcher:20-105) matches the code paths 1:1 (VERIFIED by diffing every path in `extractBusiness` against the header — only divergence: header line 72 says `reviewSnippet [142][1][0][0][0][0]` while code uses `[142,1,0,1,0,0]` (watcher:418) with a corrected inline comment at 417; the 105-line header is stale on that one path).

### B.6 `detail-fetcher.js` (562 LOC, MAIN)
Concurrency-3 queue (397-420), jittered fetch with timeout (289-307), retry/backoff/kill-switch (341-394, CT-1 double-count fixed), SEC-01 payload validation (467-483), regex-over-body parser (137-283). Kill-switch is in-memory per tab, no auto-reset, reset only via MAIN-world console hook (538-554) — known tradeoff (FINDINGS §6.3). `parseXssiJson` (121-129) is still dead (FINDINGS §3.5, open).

### B.7 `lib/SelectorEngine.js` (1035 LOC)
Strategy table per field (126-227): semantic attributes first, brittle classes last, with per-strategy plausibility validators (R17, 339-384). **Telemetry/decay detection (R10)**: every attempt/hit recorded keyed by `field|strategyType:signature` (77-94, 457-476); digest flags brittle-class dominance (505-523); observer flushes every 60 s to SW Statistics, resetting only on ack (observer.js:789-813 → bg/index.js:807-827). **Circuit breaker (R16)**: 30 consecutive misses → skip 100 calls, any hit closes (118-121, 390-427); skipped strategies still count as attempts so hit-rates stay honest (279-283). This is the best-engineered file in the subsystem.

### B.8 `lib/NavigationHooks.js` (620 LOC)
**Architecture-fact correction (VERIFIED)**: claim "consumed by content layer" is FALSE. Its only production consumer is `background/email-scraper-v2.js:32,60`. Nothing under `content/` imports it. It is, however, in the web_accessible `lib/*.js` glob, so it ships to Maps origins unnecessarily. Content quality fine; it simply doesn't belong to this subsystem's runtime.

---

## C. NANO — riskiest functions (file:line, ~LOC, risk)

| # | Function | Location | LOC | Risk |
|---|---|---|---|---|
| 1 | `extractBusiness` | maps-state-watcher.js:368-431 | 64 | **35+ hardcoded JSPB index paths in one return literal**; every field individually typeof-guarded (good) but zero drift telemetry — a Google reshuffle degrades silently field-by-field. Highest-fragility surface of the extension. |
| 2 | `extractFieldsFromBody` | detail-fetcher.js:137-283 | 147 | Regex over the raw stringified JSPB body: phone/address/website/rating/hours each via positional or prose-shaped anchors. Rating anchor `null,null,null,([1-5]\.\d),(\d{1,7})` (line 217) self-labeled PROVISIONAL. Comments at 163-164 and 215-216 claim `addressFound`/`ratingFound` telemetry counters as the safety net — **these counters do not exist** (the `stats` object at 86-93 has only request-level fields). VERIFIED doc-vs-code lie; the declared safety net is absent. |
| 3 | `extractBusinessData` | observer.js:1025-1215 | 190 | 3-source merge (DOM / state phone-map / state catalog), 29-line if-ladder (1101-1130), container-strategy fallback chain, phone normalization fork, hours regex loop with pattern-identity special case (1183). High cyclomatic (~25). SUSPECTED precision bug: line 1083 `parseFloat(extractedData.rating)` — rating strategies 1-2 (SelectorEngine.js:137-138) carry no `validate:'rating'`, so an IT-locale aria-label capture "4,7" would `parseFloat`→`4`. Reachable only if a card's aria-label embeds rating text; the validated class-selectors normally win. |
| 4 | `_setupStateMapListener` | observer.js:171-327 | 157 | One closure handling 4 message types + fallback injection + re-arm timer + kill-switch forwarding. Mixed concerns, hard to test; the security filter (origin equality) lives 30 lines from the schema handling. |
| 5 | `maybeAutoReloadForState` | maps-state-watcher.js:663-754 | 92 | Destructive `location.replace` driven by heuristics (100 KB threshold line 704, accumulator≥20 line 720, 1.5 s settle line 752); 5 nested try/catch; sentinel-key normalization regex (650-661) is the only thing standing between users and a reload loop (already failed once — 2026-05-15 fix). |
| 6 | `tick` | maps-state-watcher.js:498-587 | 90 | `JSON.stringify` of the FULL accumulator every 4 s once non-empty (line 508) — at the 5000-business cap this is multi-MB stringification per tick, and `lastMapJson` pins a second full copy in memory. Plus 40 lines of branching diagnostics. |
| 7 | `findJspbPayload` | maps-state-watcher.js:150-209 | 60 | Recursive search with budget+cycle guards (CO-9, correct — CT-3 false-positive already adjudicated); residual risk: "largest XSSI string wins" heuristic (line 180) has no schema check on the winner. |
| 8 | `extractDetailFields` | SelectorEngine.js:573-804 | 232 | 7 sub-extractions, each locale-coupled (IT/EN regexes for weekdays, "citato in", "stelle"); `structuredPrefix` mega-regex (line 629); silent per-section `catch{}` ×7 means partial DOM drift is invisible. Longest function in the subsystem. |
| 9 | `fetchPlaceDetail` | detail-fetcher.js:341-394 | 54 | Retry/backoff/kill-switch state machine mutating module globals (`consecutiveFails`, `stats`); CT-1 regression risk if touched. Worst-case duration ~36 s (see D.4) silently exceeds the caller's 12 s window. |
| 10 | `_maybeFireDetailFetch` | observer.js:456-531 | 76 | 4-way feature-flag resolution (CONFIG / localStorage / MAIN-bridge / ISOLATED window) + fire-and-forget promise chain + lazy Set init; the ISOLATED `window.__gmpEnableDetailFetch` check (470) is near-dead (different world from the documented console toggle). |
| 11 | `_tryEnrichDetail` | observer.js:665-760 | 96 | "Panel populated" gate is a 7-term negative conjunction (683-689); EXP-01 coords deliberately ordered after the gate (comment 730-734) — correctness depends on comment-enforced ordering, fragile under refactor. |
| 12 | `mergeFromParsedJspb`/`walk` | maps-state-watcher.js:443-462 | 20 | Unbounded recursion depth (no depth cap, unlike `findJspbPayload`); a pathologically nested payload → RangeError swallowed by `try{walk}catch{}` (460) → silent 0-extraction with the misleading "Maps may have changed the field structure" warn (567). SUSPECTED edge case. |
| 13 | `buildDetailUrl` | detail-fetcher.js:96-115 | 20 | Handcrafted `pb` protobuf-literal string; any Maps protocol change breaks every detail fetch; only SEC-01 validation between forged input and the wire. |
| 14 | `extractField` | SelectorEngine.js:271-319 | 49 | Telemetry/breaker/validator/URL-exclusion interplay; note line 298: excluded-domain hit `continue`s WITHOUT `_recordMiss` — breaker and telemetry diverge on this path (miss not counted). VERIFIED micro-inconsistency. |
| 15 | `extractTextPattern` | SelectorEngine.js:999-1009 | 11 | `new RegExp(pattern, 'g')` (line 1003) **drops the source pattern's own flags** — any future `multi:true` + `/i` strategy silently becomes case-sensitive. Currently no multi pattern uses `i`, latent foot-gun, not active bug. VERIFIED behavior. |

---

## D. ATOMIC

### D.1 Hardcoded JSPB indices & guard rails
- Full index map: watcher:368-431 (`inner[10]` cid, `[11]` title, `[78]` placeId, `[89]` kgId, `[9][2..3]` lat/lng, `[39]/[18]/[2][0..1]/[82][1]` addresses, `[166]` city, `[183][1][4..5]` postcode/province, `[243]/[110]/[30]`, `[245][0][*][2][0][0]` adminRegions, `[178]` phone subtree, `[7][0..1]` website, `[46][0][0..1]` reservation, `[13]/[76]/[88][1]` categories, `[4][7]/[4][8]/[4][3][0..1]/[4][2]/[4][9][0]` rating/reviews/price, `[142][1][0][1][0][0]` snippet, `[203][0]/[203][1][4][0]/[203][1][8][0]` hours/status, `[37][0][0][6][0]` photo, `[57][1..2]/[157]` owner, `[100][1]` services).
- Guard rails present: `get()` null-safe walker (watcher:214-221), per-field `typeof` checks, `CID_RE` anchor (watcher:116), `Array.isArray` in every sub-extractor (273-361). Guard rails absent: no per-field coverage counters, no version stamp, no canary assertion — sole catastrophic alarm is the "0 businesses extracted" warn (watcher:566-570).
- **CID validation inconsistency (NEW, SUSPECTED-HIGH)**: watcher `CID_RE` requires exactly 16+16 hex digits (watcher:116) while observer `_cidFromUrl` accepts any length (observer.js:391-395) and SEC-01 accepts any length (detail-fetcher.js:477). Hex renderings of 64-bit ids drop leading zeros; if Google emits a 15-digit component (~6% prior per component), the watcher silently rejects the business while the observer happily computes a CID that will never join. Needs one empirical check against a large capture.

### D.2 Duplicated parsing (file:line each)
1. CID extraction ×3: observer.js:388-397, SelectorEngine.js:591-598 (`!1s(0x…)` again, plus a divergent numeric `cid=` fallback), watcher:116.
2. Italian phone regex battery ×3: SelectorEngine.js:188-210, lib/config.js:205-230 (`gmbPatterns`, consumed by observer.js:1256-1272), plus the area-search inline copy (acknowledged in config comment lib/config.js:208-211). Two of the three were the root cause of the 2026-05-05 pizzerie regression — divergence already bit once.
3. History pushState hook ×2: observer.js:592-606 (ISOLATED — ineffective, see D.5) vs watcher:796-843 (MAIN, hardened).
4. XSSI strip ×3: watcher:473 (`slice(indexOf('\n')+1)`), detail-fetcher.js:121-129 (dead `parseXssiJson`), detail-fetcher.js:324 (inline prefix check).
5. Weekday-name parsing ×2: detail-fetcher.js:241-257 vs SelectorEngine.js:629 (same ì-accent workaround re-derived independently in both, detail-fetcher.js:239-240 and SelectorEngine.js:626-628).
6. Opening-hours heuristics ×3: observer.js:1167-1194, watcher `extractWeeklyHours`:332-348, detail-fetcher cluster scan:241-280.
7. `lsFlag` helper duplicated: watcher:125-127 and detail-fetcher.js:44-46.

### D.3 Magic timeouts / poll intervals (inventory)
observer.js: 500 ms queue debounce (:71), 10 ms per-item (:1015), 30 s orphan cleanup (:145), 60 s telemetry flush (:150), 60 s pending-queue interval (index.js:260), 1200 ms detail debounce (:653), 3000 ms fallback probe (:303-323), 4 min re-arm (:281), 12 s detail-response timeout (:533), 60 s PENDING_ELEMENT_TIMEOUT (:59). watcher: 4 s poll (:114), 5 min max-poll (:115), 30 s diag throttle (:537), 1.5 s anemic settle (:752), 50 ms warn-flush defer (:750), 5 s hook integrity check (:841), 100 KB anemia threshold (:704), 20-business reload guard (:720). detail-fetcher: 50-150 ms jitter, 10 s fetch timeout, 2 s backoff base, kill at 3, concurrency 3 (:62-70), 200-sample latency ring (:356). None are shared constants; the 12 s/10 s pair is actively wrong together (D.4).

### D.4 Timeout mismatch race (NEW, VERIFIED by arithmetic)
observer.js:533 waits 12 s for `gmp:detail:response`. The fetcher's worst path is jitter + 10 s + 2 s backoff + 10 s + 4 s backoff + 10 s ≈ **36 s** (detail-fetcher.js:62-70, 348-373) — plus unbounded queue wait behind the 3-slot limiter. Under any rate-limiting, the observer times out, removes its listener (observer.js:546-549), and the eventually-successful response is dropped on the floor; the URL is already in `_detailFetchAttempted` (observer.js:481) so it is never retried this session. Net effect: under 429 pressure, enrichment yield silently degrades even when fetches ultimately succeed. Fix: either raise the caller timeout to ≥ queue+retry budget, or have the fetcher emit a terminal response on its own schedule and drop the caller-side timer.

### D.5 Navigation races (Maps is a SPA)
- **R-DETAIL trigger dead for page-driven pushState (NEW, the headline finding)**. observer.js:592-606 monkey-patches `history.pushState/replaceState` **in the ISOLATED world**. Isolated worlds get their own `history` wrapper: patching it cannot observe the page's own `pushState` calls — exactly the reason `maps-state-watcher.js` exists in MAIN world (its own comments, watcher:757-789, state this). The watcher dispatches `gmp:urlchange` (watcher:811, 816) — a DOM event that *does* cross worlds — but the observer listens only to its own `ghostmap:locationchange` (observer.js:609), which nothing in MAIN world ever dispatches. Grep confirms zero cross-wiring (and the watcher's comment at :766 even claims it dispatches `ghostmap:locationchange` — it doesn't). Consequence: `_onDetailUrlMaybeChanged` fires only (a) once at `start()` (observer.js:612) and (b) on `popstate` (back/forward). The dominant flow — user clicks a list card → Maps pushState → detail panel opens — produces **no R-DETAIL enrichment**. The stale comment at observer.js:152-154 ("piggy-backs on the same MutationObserver") describes wiring that does not exist; `handleMutations` (observer.js:869-879) never calls the detail path. Platform semantics: VERIFIED. Production impact: SUSPECTED-HIGH (masked by the popstate/back path, direct place-URL loads, and by R-STATE/R-DETAIL-FETCH covering phone independently — which may be why nobody noticed). Cheapest fix: `window.addEventListener('gmp:urlchange', this._detailTrigger)` and delete the ISOLATED patch.
- Accumulator vs SPA search change: `accumulatedBusinesses` is never reset on URL change (watcher:147, by design "session accumulator") — businesses from query A keep flowing into the map during query B; observer joins by CID so cross-contamination is bounded to stale-but-real records. VERIFIED, by design, worth documenting.
- Anemic-state auto-reload during scrape: CT-2, adjudicated known-tradeoff (FINDINGS App. C) — not re-proposed.
- bfcache: pagehide tears down the flush interval permanently (index.js:271-279), no `pageshow` re-arm. Minor.

### D.6 Listener leaks
- Generally clean: stop() clears both observers, 3 intervals, both window listeners, timers (observer.js:818-863); per-request response listeners removed on both resolve and timeout (observer.js:542-548).
- `handleIntersection` skip path (observer.js:888-897): when a URL is already processed, the element is **not** unobserved and stays in `_pendingElements` until the 60 s reaper — bounded, but IO keeps watching dead nodes for up to a minute on heavy scroll. VERIFIED, cosmetic.
- watcher's 5 s integrity interval (watcher:832-841) and the poll interval are never cleared on anything except MAX_POLL_MS (poll only) — page-lifetime by design (comment :828-831). FINDINGS §5.1 already tracks the idle/visibility question.
- `visibilitychange` listener (index.js:261) never removed — content-script lifetime, acceptable.

### D.7 Dead code (file:line)
- `content/gmb/scroller.js` entire file — known (FINDINGS §3.1), still present.
- `observer.forceCollectAll` (observer.js:1221-1251) — **now dead in production**: its only message-sender (`force_collect_all`) was removed by B12-5 (index.js:310-313); remaining callers are in legacy `Trend_ghost/` only. NEW since FINDINGS.
- `parseXssiJson` (detail-fetcher.js:121-129) — known (FINDINGS §3.5), still present.
- `isInViewport` import (observer.js:16) — unused.
- `this._lastDetailUrl` (observer.js:90, 652) — write-only, never read. NEW.
- `CONFIG.detailFetch.maxHrefAgeMs` (lib/config.js:376) — defined, documented, **zero readers** anywhere (grep across repo). Dead config promising a guard that doesn't exist. NEW.
- `window.__gmpEnableDetailFetch` check in ISOLATED world (observer.js:470) — near-dead (the documented toggle sets it in MAIN; path #3 the bridge is the live one).
- `hoursRaw/reviewCount/hoursDaysFound` produced by detail-fetcher (detail-fetcher.js:274-279) die at boundary 1 (observer.js:493-510 forwards only phone/website/address/rating/lat/lng) — known, DEBT-CSV-1 open.

---

## E. REFACTORING (concrete)

1. **JSPB path-table extraction** (watcher). Replace the `extractBusiness` literal with a declarative table `FIELD_PATHS = [{name:'title', path:[11], type:'string'}, …]` plus per-entry optional `transform` and a generic `decodeBusiness(inner, FIELD_PATHS)`. Benefits: (a) one diffable artifact to update on Maps drift, (b) free per-field coverage telemetry (closes the missing-safety-net gap from C.2), (c) the table can be asserted 1:1 against `docs/MAPS_STATE_FIELD_CATALOG.md` in a unit test, ending header/code drift. Constraint: watcher is a classic MAIN-world script (no ES imports) — keep the table inline or add a build concat step. Effort: ~half day + test.
2. **Parser unification** (detail-fetcher). The TODO at detail-fetcher.js:222-225 already names the right design: parse the XSSI body structurally (reuse `parseXssiJson` — currently dead — + the same FIELD_PATHS table walked over the place sub-tree located by CID), keep current regexes as fallback with explicit `fieldSource: 'structural'|'regex'` telemetry. Collapses the regex-over-prose risk class in one move. Effort: 1-2 days incl. fixture tests (fixtures exist: `tests/fixtures/preview-place-bar-anna-hours.json`, referenced detail-fetcher.js:236).
3. **observer.js decomposition** (1330 → ~4×300). Extract: `content/gmb/state-bridge.js` (R-STATE listener, maps, fallback inject, re-arm — observer.js:171-397), `content/gmb/detail-enrich.js` (R-DETAIL watcher + `_tryEnrichDetail` — 586-781), `content/gmb/detail-fetch-bridge.js` (`_idsFromUrl`, `_maybeFireDetailFetch`, `fetchDetailViaNetwork` — 410-557), `content/gmb/url-ids.js` (`_cidFromUrl`/`_idsFromUrl`, shared with SelectorEngine's placeId block to kill duplication D.2.1). Core `observer.js` keeps the DOM pipeline. All ES modules already under the web_accessible glob — no manifest change. Effort: 1-2 days, mostly test-moves; requires codebase-map sync per project rule.
4. **Unify the URL-change hook** (fix for D.5): delete observer.js:592-606, listen to `gmp:urlchange` (and keep `popstate`). 5 lines, closes the dead-trigger bug and removes a duplicate hook. Do first, independent of (3).
5. **Phone-pattern SSoT**: make `CONFIG.extraction.phone.gmbPatterns` the single battery; SelectorEngine builds its `text_pattern` strategies from it at construction. Removes triplication D.2.2. Effort: 2-3 h + regression run of the phone fixtures.
6. **Fallback-inject detail-fetcher too** (B.3 gap): in the R-STATE fallback (observer.js:303-323), inject both MAIN-world scripts. 10 lines.

## F. IMPROVEMENTS

1. **MAIN→ISOLATED channel hardening** (accepted-risk tier, cheap wins): (a) schema-validate `gmp:state-map` payload per field in observer (type + length caps on the 30+ catalog fields) before merging — today only phone is re-validated; (b) validate business shape when draining `gmp:pending_businesses` from page-shared localStorage (index.js:151-162), or move the queue to `chrome.storage.local` (invisible to page JS, available to content scripts); (c) make the two install sentinels closure-scoped like CO-1 did for the history hook. Note: ISOLATED→MAIN direction cannot be authenticated (any shared secret is page-readable) — validation, not authentication, is the right model, as SEC-01 already established.
2. **JSPB drift telemetry**: per-field non-null counters shipped inside the `gmp:state-map` payload and forwarded with the existing `selector_telemetry` flush; alert when a previously >90% field drops below threshold. Mirrors the (excellent) R10/R16 pattern that exists for DOM selectors but is entirely absent for the far more fragile JSPB layer. Also: actually implement the `addressFound/ratingFound` counters the detail-fetcher comments claim exist (C.2), or delete the claims.
3. **CID validation alignment** (D.1): relax watcher `CID_RE` to `0x[0-9a-f]{1,16}:0x[0-9a-f]{1,16}` after one empirical check, or normalize via left-pad in all three sites from `url-ids.js`.
4. **Poll lifecycle**: gate `tick` on `document.visibilityState === 'visible'` and re-tick on `visibilitychange` (FINDINGS §5.1 hypothesis — endorse); replace the every-tick full-accumulator `JSON.stringify` dedupe with a dirty-flag set by `mergeFrom*` return values (the `added` count already exists, watcher:446 — `tick` just ignores it).
5. **Timeout budget contract** (D.4): derive observer's wait from the fetcher's declared worst case (export it on the response of `flag-state`, or a shared constant comment-pinned in both files), and on caller-timeout remove the URL from `_detailFetchAttempted` so a later pass can retry.
6. **Depth-cap `walk`** in `mergeFromParsedJspb` (watcher:447-459) to match `findJspbPayload`'s discipline, and log (throttled) when the catch at :460 swallows anything — today a parser crash is indistinguishable from "no businesses".

**Most actionable items, ranked**: D.5 (dead R-DETAIL SPA trigger — 5-line fix), D.4 (12 s vs 36 s timeout mismatch), B.3/E.6 (fallback doesn't inject detail-fetcher), C.2/F.2 (phantom telemetry counters), D.1 (CID_RE strictness), plus the dead-code sweep D.7 (`forceCollectAll`, `maxHrefAgeMs`, `_lastDetailUrl` are new entries beyond the known FINDINGS list).

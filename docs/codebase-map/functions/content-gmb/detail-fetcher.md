# content/gmb/detail-fetcher.js — function-level map

## Overview
**Role:** MAIN-world content script (757 LOC, anchors re-synced 2026-08-18 post-M1/R1/S2/CT-1). Reverse-engineered
`/maps/preview/place` XHR client that pulls full place records (phone,
website, address, rating, hours) for any known CID/FID/placeId triple
without the user opening the side panel. Communicates with `observer.js`
(ISOLATED world) via `window.postMessage` over four channels.

**Manifest decl:** `manifest.json:50–58`, world: `MAIN`,
`run_at: document_start`, paired with `maps-state-watcher.js`.

**Why MAIN world:** verified empirically 2026-05-06 (comment L9–L10) —
MAIN-world fetch sends first-party cookies and does NOT require
SAPISIDHASH that an external/ISOLATED-world fetch would need.

Install-guard IIFE (L39–L40): `window.__ghostMapDetailFetcherInstalled`
flips to `true` on first run; subsequent re-injection is a no-op.

## Module-level state
- **postMessage channels** (L42–L49, L96):
  - `gmp:detail:request` (REQUEST_CHANNEL, L42) — observer → here
  - `gmp:detail:response` (RESPONSE_CHANNEL, L43) — here → observer
  - `gmp:detail:flag-state` (FLAG_STATE_CHANNEL, L48) — MAIN→ISOLATED flag
    broadcast (`window.__gmpEnableDetailFetch` is unreadable from
    ISOLATED, hence the bridge)
  - `gmp:detail:flag-request` (FLAG_REQUEST_CHANNEL, L49) — observer asks
    for a fresh flag broadcast at `start()`
  - `gmp:detail:config-state` (CONFIG_STATE_CHANNEL, S2 FIX 2026-08-18) —
    ISOLATED→MAIN push of the extension-side enablement
    (`CONFIG.detailFetch.enabled` + ISOLATED console toggle, both invisible
    from MAIN world), sent by `observer.js start()`; latched into the
    closure var `extensionConfigEnabled`
  - `gmp:detail:kill-switch` (KILL_SWITCH_CHANNEL, L96) — B2-4 broadcast
    of kill-switch state to ISOLATED → SW → sidepanel
- **CONFIG** (L78–L91) — `concurrency: 3`, jitter `50–150 ms`,
  `timeoutMs: 10000`, `maxRetries: 2`, `backoffBaseMs: 2000`
  (2 s / 4 s / 8 s), `killSwitchAfterFails: 3`,
  `killSwitchCooldownMs: 120000` (M1 half-open probe cadence).
- **queue** `[]` and **inflight** `0` (L99–L100) — concurrency limiter.
- **killSwitchTripped** (L103) — `boolean`, in-memory only (NOT
  `chrome.storage.session` — per-page-load).
- **consecutiveFails** (L104) — counter, reset to 0 on any success
  (L460).
- **killSwitchTrippedAt** + **halfOpenProbeInflight** (M1 FIX
  2026-08-18) — closure-private half-open state: the trip timestamp
  anchoring the cooldown, and a boolean guaranteeing at most ONE
  half-open probe per window even under racing requests.
- **extensionConfigEnabled** (S2 FIX 2026-08-18) — closure-latched
  boolean mirror of the ISOLATED-side enablement, deny-by-default until
  the `gmp:detail:config-state` push arrives.
- **stats** (L121–L129) — `{requested, succeeded, failed, retried,
  rateLimited, latencyMs: number[]}`. The latency array is bounded to
  200 entries (L479–L480) to cap memory.
- **DEBUG** (L67) — verbose-logging toggle. Two enable paths:
  `localStorage.gmp.detailFetcherDebug === '1'` (persists) or
  `window.__gmpDetailFetcherDebug = true` (volatile).

## Public API
None as exports (IIFE, no module system). Surface is:
- `window.__ghostMapDetailFetcherStats()` (L716–L730) — returns the
  `stats` object enriched with `inflight`, `queued`, `killSwitch`,
  `consecutiveFails`, and p50/p95/p99/avg latency.
- `window.__ghostMapDetailFetcherReset()` (L731–L750) — clears kill
  switch + counter, broadcasts a `tripped: false` event so the UI
  banner clears (B2-4, L738–L749).
- postMessage listeners on `gmp:detail:request` and
  `gmp:detail:flag-request` (L615, L569).

## Internal helpers

### Feature-flag plumbing (L60–L77, L550–L582)
- `lsFlag(key)` (L60–L66) — safe localStorage read; returns `false` on
  exception (private browsing).
- `isFeatureEnabled()` (L74–L77) — OR of
  `localStorage.gmp.detailFetchEnabled === '1'` and
  `window.__gmpEnableDetailFetch`. Re-evaluated on every broadcast so
  DevTools toggles take effect on the next observer query.
- `broadcastFlagState()` (L550–L559) — postMessage to ISOLATED world
  with the current enabled bit. Fired at install (L564) and on
  `gmp:detail:flag-request` (L569–L582).

### URL construction (L131–L155) — the /maps/preview/place protocol
- `buildDetailUrl({cid, fid, placeId, lat, lng, locale='it',
  country='it', query='place'})` — assembles the `pb` parameter, the
  encoded form of Maps' internal protobuf. Notable structure:
  - `!1m21` header
  - `!1s${cidEnc}` — place CID
  - `!3m9!1m3!1d11022!2d${lng}!3d${lat}!2m0!3m2!1i624!2i744!4f13.1` —
    viewport block (numbers are pixel sizes + zoom, NOT secret tokens)
  - `!4m2!3d${lat}!4d${lng}` — duplicate lat/lng
  - `!15m6!1m5!1s${cidEnc}!4s${fidEnc}!5s${pidSafe}!6s0!7s0` — second
    CID + FID + placeId
  - `!6s${querySafe}` — query keyword
- URL form: `https://www.google.com/maps/preview/place?authuser=0&hl={locale}
  &gl={country}&pb={pb}&q={query}`.
- `querySafe` is regex-sanitized to `[a-zA-Z0-9_-]` (L135) to prevent
  injection into the pb position.

### Response parsing (L156–L362)
- `parseXssiJson(text)` (L156–L171) — strips the Google XSSI prefix
  `)]}'\n` and `JSON.parse`. Returns `null` on shape mismatch — caller
  treats as soft rate-limit. **Defined but not invoked from the hot
  path** — `extractFieldsFromBody` regex-mines the raw string directly.
  May be dead code, kept for diagnostic use.
- `extractFieldsFromBody(text)` (L172–L362) — regex-based field
  extraction over the raw response text. Five fields:
  1. **phone** (L174–L182): E.164 first (`+CC ...`), then IT national
     format (leading `0`, 4+ digits).
  2. **address** (L183–L214): three-layer cascade.
     - **Layer 1 (2026-05-08 fix):** ZIP-anchored pb 2-tuple
       `"<street>","<5digits> <City> <PR>"` — structural, immune to
       review-prose false positives.
     - **Layer 2:** full IT/EU street prefix word list (Viale, Vicolo,
       Via, Piazzale, Piazza, Corso, Largo, Strada, Lungomare, Salita,
       Vico, Calata, Discesa, Traversa, Galleria, Riva). `\b` anchors
       to prevent "Vico" matching "Vicolo".
     - **Layer 3:** italian abbreviated prefixes (Str., V.le, Vle,
       P.zza, P.za, Pza, C.so, Cso, Vic., L.go, Lgo).
  3. **website** (L215–L238): scans all `"https?://..."` matches,
     skips google/gstatic/googleapis/youtube/ggpht/googlemapsurl plus
     ad/tracking networks (googlesyndication, doubleclick,
     googleadservices, googletagmanager, google-analytics). First
     non-excluded URL wins. **2026-05-08 fix:** the prior char class
     `[^"\\]+` excluded backslashes, but Maps serializes URLs with
     `=` (`=`) and `&` (`&`) — the regex aborted at the
     first escape. Fix: drop `\` exclusion (the website regex is now
     `"(https?://[^"]+?)"`), then post-decode the two specific
     escapes. Pre-fix, basically every business website with
     a query string was silently dropped (Bar Pizzeria Anna fixture
     scanned 25 URLs, accepted 0).
  4. **rating** + **reviewCount** (L239–L304): anchor on the structural
     `null,null,null,<rating>,<reviewCount>` pb pattern. **2026-05-08
     fix:** prior `\b([1-5][.,]\d)\b` matched `1,4` inside
     `[null,1,4.9]` (array commas as decimal!) and returned 1.4 for a
     place actually rated 4.3. Anchored regex eliminates the 6+ false
     positives that appear before the real rating block. **BUG-2 /
     DF-PARSE-1 fix (2026-07-07):** the anchor used `text.match()`
     (FIRST match on the whole body), so a neighbour-place aggregate tuple
     of the same shape serialized earlier (related-places carousel) made
     the subject inherit the NEIGHBOUR's reviewCount (and the rating that
     rides the same tuple). Now collects ALL tuples via `matchAll` and
     prefers the one whose reviewCount is corroborated by a displayed
     "<N> recensioni"/"<N> reviews" string (separators stripped so
     "2.442 recensioni" corroborates raw `2442`). **X2 / ATP-MEDIUM fix
     (2026-07-17):** emission now requires an UNAMBIGUOUS pick — exactly
     ONE distinct corroborated aggregate (identical duplicates count as
     one) → use it; ≥2 DISTINCT corroborated tuples (carousel cards each
     rendering their own count) → emit NOTHING (first-corroborated-wins
     would return a neighbour with false confidence); no corroboration →
     single-tuple bodies keep the prior fallback, multi-tuple bodies emit
     nothing (tuple[0] is often a neighbour — a wrong rating in the CSV
     is worse than a missing one). Test mirror:
     `tests/run-reviews-count-bug2-node.mjs` (§c),
     `tests/run-atp-medium-x1-x2-node.mjs` (§x2) and
     `tests/run-detail-fields-parser-node.mjs` (§D, LAST-SYNCED).
  5. **hoursRaw** + **hoursDaysFound** (L305–L362): cluster-detection
     algorithm. Finds the 600-char window containing the maximum
     number of distinct day-name keys (mon/tue/.../sun). Required
     because day names also appear in reviews ("siamo stati un
     sabato"). Real hours blocks are dense (~82 chars per day on
     fixture); review mentions are sparse. If cluster contains all 7
     days, slice `[start, min(end+100, start+1000)]` as `hoursRaw`.
     Otherwise leave `hoursRaw` undefined and emit `hoursDaysFound` as
     telemetry. `\b` after `ì` would fail (non-ASCII) — uses
     `(?![a-zA-Z])` lookahead instead (L318, L328).

> **Downstream forwarding (updated 2026-07-07):** the 2026-05-28 note that
> `reviewCount`/`hoursRaw`/`hoursDaysFound` "never reach the SW/DB" is now
> STALE — the DEBT-CSV-1 fix (2026-06-11) added the whitelist forwards in
> `observer.js:550-552` (`reviewCount`, `hoursRaw`, `hoursDaysFound` guarded
> `!= null`), so all three now reach `business_enrichment` and the
> `_doEnrichmentMerge` hole-filling in `background/index.js`. This is why the
> BUG-2 / DF-PARSE-1 reviewCount correctness fix above matters end-to-end.
> See `FINDINGS.md Appendix D (DEBT-CSV-1)`.

### HTTP layer (L367–L414)
- `jitter()` (L367–L373) — promisified `setTimeout` for
  50–150 ms. Applied **before** each fetch, not after, to spread the
  start of bursty parallel calls.
- `fetchWithTimeout(url, ms)` (L374–L390) — `AbortController` +
  `setTimeout(() => ctrl.abort(new DOMException(..., 'AbortError')))`.
  Explicit `'AbortError'` name preserved (OBS-1, L376–L381) so the
  classifier at L412 can distinguish `timeout` from generic fetch
  errors.
- `tryFetchOnce(url)` (L391–L414) — one HTTP attempt. Returns
  `{ok, status, latencyMs, fields?, bodyKB?, rateLimited?, error?}`.
  Rate-limit signals:
  - `r.status === 429 || 503` → `rateLimited: true`
  - `!ct.includes('application/json') || !text.startsWith(")]}'")` →
    `rateLimited: true` (soft rate-limit / CAPTCHA), unless 400
  - 400 with HTML body → `rateLimited: false`, non-retryable

### Retry + kill-switch (L416–L513)
- `fetchPlaceDetail(payload, isHalfOpenProbe = false)` (L446–L513) —
  top-level retry loop.
  - Short-circuits with `{ok:false, error:'kill_switch_tripped'}` if
    killSwitchTripped is set AND the call is not the designated M1
    half-open probe — requests queued before the trip are still refused
    at dequeue time.
  - Retries up to `CONFIG.maxRetries = 2` (so 3 total attempts).
    Exponential backoff `backoffBaseMs * 2^(attempt-1)` → 2 s, 4 s, 8 s
    (L495).
  - Non-retryable: `status === 400 && !rateLimited` (L488).
  - On success: `consecutiveFails = 0`, push latency (L460, L479–L480). If the
    call was a half-open probe (M1): breaker fully closed —
    `killSwitchTripped = false`, `killSwitchTrippedAt = 0`, probe slot
    released, and a `tripped:false` KILL_SWITCH_CHANNEL broadcast so the
    UI banner clears (B2-4 parity with the console reset hook).
  - On terminal failure: `consecutiveFails++`, then `tripKillSwitch()`
    when the call was a half-open probe (UNCONDITIONAL, R1 FIX
    2026-08-18) OR when the counter hits `killSwitchAfterFails = 3`.
    The original M1 comment relied on the invariant "while tripped
    `consecutiveFails` never drops below the threshold" — FALSE: a
    request dispatched before the trip that resolves with SUCCESS after
    it zeroes the counter, so a failed probe could skip the threshold
    block and leak `halfOpenProbeInflight = true` forever (every future
    probe refused until page reload). Probe completion is now its own
    path.
- `tripKillSwitch()` (L428–L441, R1 FIX 2026-08-18) — single named (re-)trip path:
  `killSwitchTripped = true`, re-anchor `killSwitchTrippedAt =
  Date.now()` (fresh cooldown, constant, no growing backoff), release
  the probe slot, broadcast `KILL_SWITCH_CHANNEL` `tripped:true` (B2-4).
  Called from the generic threshold trip, the unconditional probe-failure
  re-trip, and the dispatch-completion escape hatch below.

### Concurrency limiter (L516–L539)
- `dispatch(task)` (L516–L528) — enqueues `task` (with resolve
  capture), calls `pump()`. Errors inside `task()` are converted to
  `{ok:false, error}` rather than rejecting — keeps the dispatcher
  rejection-free.
- `pump()` (L530–L539) — synchronous loop: while `inflight <
  concurrency=3` and `queue.length > 0`, pop a task, `inflight++`,
  invoke; `.finally` decrements and pumps again. Classic worker-pool
  pattern, **no semaphore primitive** — uses the counter directly.

### Payload validation (SEC-01, L583–L612)
- `isValidDetailPayload(p)` (L594–L610) — **strict schema/format**
  validator run on the inbound `gmp:detail:request` payload **before** it
  drives the authenticated `/maps/preview/place` fetch. `event.source ===
  window` is not enough: any script co-located on the Maps page can forge
  the message, and `placeId`/`lat`/`lng` are interpolated **RAW** into the
  pb param (`buildDetailUrl`, no `encodeURIComponent`), so a forged payload
  could otherwise inject arbitrary query state into the credentialed
  request. Rules (each mirrors exactly what `observer.js:_idsFromUrl`
  emits, so no legitimate request is rejected):
  - **lat** (L597): `number`, `Number.isFinite`, `-90 ≤ lat ≤ 90`.
  - **lng** (L598): `number`, `Number.isFinite`, `-180 ≤ lng ≤ 180`.
  - **placeId** (L600–L601): `string`, length `1–256`, charset
    `/^[A-Za-z0-9_-]+$/` (interpolated raw via `String()`).
  - **cid** (L603–L604): `string`, length `≤ 64`,
    `/^0x[0-9a-f]+:0x[0-9a-f]+$/i` (the `0xHEX:0xHEX` shape `observer.js`
    always emits).
  - **fid** (L607–L608): `string`, length `1–128`, no pb-delimiter /
    control chars (`/[\x00-\x1f!?&#]/`) — variable shape (`/g/…`,
    `/0x..:0x..`), `encodeURIComponent`'d downstream.
  - Returns `false` on any miss; `true` only for the exact shape.
- Exposed as `window.__ghostMapValidateDetailPayload` (L612) for
  diagnostics / tests (cf. `window.__ghostMapDetailFetcherStats`).

### Request listener (L615–L710)
- `window.addEventListener('message', …)` filters `event.source ===
  window` (same-frame guard, L616), `msg.type === REQUEST_CHANNEL`, and
  requires `id`/`payload` presence (L618–L620). **S2 FIX (2026-08-18)**: the
  handler then re-checks, ON EVERY REQUEST and before any queueing:
  - feature flag — `isFeatureEnabled() || extensionConfigEnabled`; if off,
    replies `{ok:false, error:'feature_disabled'}`, ZERO fetch. Pre-fix the
    flag only gated the ISOLATED sender, so any well-formed forged page
    message drove an authenticated fetch even with the feature disabled.
  - kill-switch — if `killSwitchTripped` AND (a probe is already in
    flight OR the M1 cooldown has not elapsed), replies
    `{ok:false, error:'kill_switch_tripped'}` at the handler (previously
    only inside `fetchPlaceDetail`). If the cooldown HAS elapsed, the
    request proceeds and — after SEC-01 validation, so garbage can never
    consume the slot — is claimed as the single half-open probe
    (`halfOpenProbeInflight = true`, passed to
    `fetchPlaceDetail(payload, true)`).
  Honest threat model (documented inline): a page script that knows the
  extension internals can still re-open the gate (window flag,
  localStorage, or forging the config-state push) — the documented console
  toggles live in page context by design; the guarantee is only that with
  the feature disabled a forged request ALONE causes no fetch, and the
  closure-private kill-switch is enforced at the point of action.
  The payload is then run through
  `isValidDetailPayload` (L671); on failure it replies immediately with
  `{ok:false, error:'invalid_payload'}` (L671–L679) — **SEC-01** replaced
  the prior looser presence-only `'missing_fields'` check. On success it
  bumps `stats.requested`, dispatches to the limiter, and posts the result
  on `RESPONSE_CHANNEL` (L685–L710). **R1 FIX (2026-08-18)** escape hatch
  in the dispatch `.then`: if the settled request was the half-open probe
  and `halfOpenProbeInflight` is somehow still claimed (the probe THREW
  before reaching the failure accounting — e.g. `encodeURIComponent`
  URIError in `buildDetailUrl` on a lone-surrogate `fid` that passes
  SEC-01), `tripKillSwitch()` re-trips and releases the slot. Every probe
  completion path (success / final failure after internal retries /
  timeout-as-failure / throw) therefore releases the slot.

## Kill-switch (B2-4) detail
- **Threshold:** 3 consecutive terminal failures (L509, `CONFIG.
  killSwitchAfterFails`). Note: each retry-exhausted attempt
  increments `consecutiveFails` by **1** (L498), not by the number of
  retries — so 3 distinct enrichment requests must fail to trip it.
- **State location:** in-memory only (`let killSwitchTripped` at L103).
  **Not persisted** to `chrome.storage.session` — a content-script
  reload (page navigation, extension reload) resets it implicitly.
  Manual reset via `window.__ghostMapDetailFetcherReset()` (L731).
- **Recovery (M1 FIX 2026-08-18, temporal half-open):** after
  `killSwitchCooldownMs = 120 s` from the trip, the next legitimate
  (validated) request is attempted as a single probe: success ⇒ full
  reset + `tripped:false` broadcast; failure ⇒ immediate re-trip with a
  fresh cooldown. Constant cooldown, no growing backoff. Deliberately NO
  ISOLATED-side reset channel (page-forgeable ⇒ would defeat the
  rate-limit); anti-abuse budget: a hostile page spamming forged
  requests at a tripped switch gets at most 1 probe (≤3 HTTP attempts
  with retries) per 120 s window instead of 0 — negligible vs the
  3-concurrent continuous traffic available while untripped. The header
  comment previously claimed a nonexistent "reset() called from
  ISOLATED"; corrected. Test:
  `tests/run-m1-killswitch-halfopen-node.mjs` (23 assert).
- **Broadcast:** B2-4 fix (now inside `tripKillSwitch`, L428–L441,
  2026-05-10). Pre-fix the trip was silent — sidepanel kept showing
  "scraping in progress" while all enrichments returned
  `kill_switch_tripped`.
- Reset broadcasts `tripped: false` so the UI banner clears
  (L738–L749).

## Persistence
- `localStorage`: read-only of the two debug flags
  (`gmp.detailFetcherDebug`, `gmp.detailFetchEnabled`) via `lsFlag()`.
- Window-globals: `__ghostMapDetailFetcherInstalled`,
  `__ghostMapDetailFetcherStats`, `__ghostMapDetailFetcherReset`.
- No `chrome.storage.*` (this file runs in MAIN world and has no
  `chrome.runtime` access).

## Fixes referenced
- **M1** (2026-08-18, reliability): temporal half-open recovery for the
  kill-switch — closure-private `killSwitchTrippedAt` +
  `halfOpenProbeInflight`, `CONFIG.killSwitchCooldownMs = 120000`; one
  validated probe per window, success ⇒ reset + `tripped:false`
  broadcast, failure ⇒ re-trip with fresh cooldown; console reset hook
  unchanged; lying header comment ("reset() from ISOLATED") corrected.
  Pinned by `tests/run-m1-killswitch-halfopen-node.mjs`.
- **R1** (2026-08-18, reliability — adversarial review of M1): the M1
  probe re-trip relied on a FALSE invariant (a pre-trip request
  resolving with success after the trip zeroes `consecutiveFails`), so a
  failed probe with a poisoned counter leaked `halfOpenProbeInflight`
  forever — enrichment dead until reload. Fix: probe completion is its
  own path — unconditional `tripKillSwitch()` on probe final failure +
  escape hatch in the dispatch `.then` for probes that throw before the
  failure accounting; symmetric late pre-trip FAILURE verified harmless
  (re-anchors cooldown, no leak). Pinned by
  `tests/run-r1-killswitch-probe-slot-leak-node.mjs` (24 assert).
- **S2** (2026-08-18, security): request handler re-checks feature flag +
  kill-switch on every `gmp:detail:request` (defence in depth vs forged
  same-page messages); new `gmp:detail:config-state` ISOLATED→MAIN bridge
  for the MAIN-invisible `CONFIG.detailFetch.enabled`. Pinned by
  `tests/run-s2-detail-request-flag-gate-node.mjs`.
- **2026-05-06** (L9–L10): empirical verification that MAIN-world
  fetch works without SAPISIDHASH.
- **2026-05-08 (Bar Pizzeria Anna fixture)** — three address/website/
  rating bugs fixed in one pass:
  - **Address ZIP-anchor first** (L194–L214): pb-tuple over prefix
    regex eliminates review-prose matches.
  - **Website URL escape** (L215–L238): drop `\` exclusion + decode
    `=` / `&`. Pre-fix all URLs with query strings dropped.
  - **Rating anchor** (L239–L304): `null,null,null,X.Y,N` instead of
    bare `[1-5][.,]\d` (which matched array commas as decimals).
- **BUG-2 / DF-PARSE-1** (2026-07-07, reviewCount anchor): replaced the
  whole-body `text.match()` first-match with `matchAll` + display-count
  corroboration, so a neighbour-place tuple serialized earlier can no longer
  make the subject inherit its reviewCount/rating. Test:
  `tests/run-reviews-count-bug2-node.mjs`. The SelectorEngine half of BUG-2
  (list-card reviews strategies) is documented in `lib/SelectorEngine.md`.
- **B2-4** (2026-05-10, L96, L428–L441, L738–L749): broadcast
  kill-switch trips to ISOLATED → SW → sidepanel UI.
- **OBS-1** (2026-05-17, L376–L381): set explicit `'AbortError'` reason
  on timeout so classifier at L412 can distinguish from other errors.
- **SEC-01** (2026-06-09, L583–L612, L615–L710): added
  `isValidDetailPayload(p)` — strict schema/format validation of the
  inbound `gmp:detail:request` payload before driving the authenticated
  `/maps/preview/place` fetch (lat/lng range, placeId charset, cid
  `0xHEX:0xHEX`, fid bounded/no-control-chars). Request listener now
  replies `{ok:false, error:'invalid_payload'}` on failure (was a looser
  presence-only `'missing_fields'` check). Validator exposed as
  `window.__ghostMapValidateDetailPayload` for diagnostics/tests.

## Dead code / unused exports
- `parseXssiJson` (L156–L171) — defined but the hot path
  (`extractFieldsFromBody`) operates on the raw response text via
  regex, never invoking the JSON parser. Likely retained for
  diagnostic / future structured-extraction work. **Candidate for
  archive or wiring into a future `subjectSubTree` extractor** (TODO
  at L300–L306 mentions exactly this Wave 2 direction).

## Cross-references
- Counterpart in ISOLATED world: `content/gmb/observer.js` (the
  consumer of `gmp:detail:response`, sender of
  `gmp:detail:request`).
- Sibling MAIN-world: `content/gmb/maps-state-watcher.js`.
- Docs: `docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md` (referenced at
  L32–L33).

## Bug-Hunter supplementary pass (2026-05-27) — CT-1

`fetchPlaceDetail` (L446–L513) double-increment del kill-switch fixato.
Pre-fix il branch non-retryable (status 400 && !rateLimited) eseguiva
`stats.failed++` + `consecutiveFails++` PRIMA del break, e il post-loop
ripeteva le stesse increment — risultato: ogni status-400 contava come
2 failure, quindi `killSwitchAfterFails: 3` trippava dopo 2 failure
reali invece di 3. Post-fix: il branch non-retryable fa solo `break`,
il post-loop è l'unica sede di counting. Test:
`tests/run-ct1-detail-fetcher-killswitch-double-increment-node.mjs`
(12/12). Test di kill-switch signal pre-esistente (53 assert) ancora
verde. Vedi `docs/codebase-map/FINDINGS.md` Appendix C.

## Census §5.2 (2026-08-19)

`parseXssiJson` rimossa (zero call site, warning eslint `no-unused-vars`): il
flusso detail non ha mai parsato il body XSSI-JSON strutturalmente — usa regex
su testo raw (`extractFieldsFromBody`), scelta deliberata per la fragilità
dello shape JSPB. Tombstone comment lasciato in sede (~riga 152). Pin
anti-resurrezione: `tests/run-census-dead-code-node.mjs`.

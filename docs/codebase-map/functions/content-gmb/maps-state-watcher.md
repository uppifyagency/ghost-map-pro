# content/gmb/maps-state-watcher.js (860 LOC)

> **Role:** MAIN-world content script that reverse-engineers Google Maps' internal `window.APP_INITIALIZATION_STATE`. It finds the XSSI-prefixed JSPB payload Google embeds inline (~890KB for a typical pizzeria search), parses it, and decodes it into structured per-business records keyed by CID. It accumulates results across the session and bridges them to the ISOLATED-world observer via `window.postMessage`. It also (a) auto-reloads "anemic" SPA-navigation states that lack the JSPB blob and (b) hardens history-API monkey-patches so Maps cannot silently lose the hook on SPA navigation. NO tabs opened, NO DOM rendered.
> **Hotspot:** 15 commits / 860 LOC.
> **World:** MAIN (has access to `window.APP_INITIALIZATION_STATE`).
> **Loaded by:** `manifest.json` content_scripts entry — `matches: https://www.google.com/maps/*`, `world: MAIN`, `run_at: document_start` (paired with `content/gmb/detail-fetcher.js`; see `manifest.json:50-60`). CO-8 (2026-05-10) restricted matches from `<all_urls>` to Maps origins to prevent fingerprinting via `<script src="chrome-extension://...">`.

---

## Module-level

### IIFE wrapper — `gmpMapsStateWatcher` (lines 107-860)
Single-shot installer guard at lines 110-111 via `window.__gmpMapsStateWatcherInstalled`. Idempotent — repeated injections are no-ops.

### Constants (lines 113-116)
- `CHANNEL = 'gmp:state-map'` — `postMessage` event type sent to ISOLATED world.
- `POLL_INTERVAL_MS = 4000` — tick cadence (4 s).
- ~~`MAX_POLL_MS`~~ — **REMOVED (M5 fix, 2026-08-18)**. The 5-min self-shutoff made the poll die silently whenever the ISOLATED observer's B2-1 4-min re-arm was missing (observer dead/restarted, or background-tab timer throttling clamping ISOLATED timers to ≥1/min). Post-S1 the no-change tick is O(1) at the publish check, so the poll now runs for the tab's lifetime (GC'd with the page context). Test: `tests/run-m2-m5-watcher-drift-ship-poll-survival-node.mjs`.
- `CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i` — canonical Maps CID validator (line 116).
- `NODE_BUDGET = 200_000` (line 165, CO-9 fix) — hard cap on number of nodes visited by the JSPB-payload search inside `findJspbPayload`. Bound prevents attacker-shaped state (1000-key × 1000-key × … under depth 20) from hanging the script (worst case pre-fix: N^19 calls at depth 19).
- `ACCUMULATOR_CAP = 5000` (line 148) — per-session safety bound on `accumulatedBusinesses`.
- `RELOAD_MAX_PER_SESSION = 2` (line 671) — global per-tab hard cap on auto-reloads, belt-and-suspenders for `_normalizedReloadKey` failures.
- `CANARY_POSTCODE_IT_RE = /^\d{5}$/`, `CANARY_COUNTRY_RE = /^[A-Z]{2}$/` — drift-canary plausibility predicates (BR-2).
- `FIELD_PATHS` (W1, gosom-hardening 2026-07-22) — declarative candidate table for the drift-prone fields wired through `getFirstValid`. Each entry: `{ paths: [[idx…], …], validate, canaryOnMiss }`. Fields: `ratingDecimal` (finite 0–5, canaryOnMiss), `countryCode` (`^[A-Z]{2}$`, canaryOnMiss), `postcode` (type-only, NO canaryOnMiss — the `\d{5}` check is IT-gated downstream), `openStatusShort`/`openStatusFull`/`hoursWeeklyRoot` (type/array), `orderOnlineUrl` (W2, gosom-hardening 2026-07-22 — URL-validated `/^https?:\/\//`, paths RELATIVE to the selected `inner[75][0]` action entry; see `extractOrderOnline`). **Every field is single-candidate today**: an empirical probe of the real list-state fixture (`maps-jspb-pizzerie-milano-2026-05-29`, n=18) showed gosom's legacy hours/status alternates do NOT exist here (`[34]` 0/18 populated; `[88][0]` holds a description string, not status/hours), so no unverified alternate is invented. Candidates grow later, verified via the ledger loop.

### Drift LEDGER (`_driftStats`, W1)
`_driftStats = { canaryFailures: {}, fallbackRecoveries: {}, recordsChecked: 0 }` (module-level). Two buckets sharing one ≤30 s rate-limited `console.warn` channel (`_lastCanaryWarnAt`):
- `canaryFailures[field]` — an implausible value was DROPPED (last-line defense; written by `_recordCanaryFailure`).
- `fallbackRecoveries['<field>:fellback[<i>]']` — a primary index path missed but a KNOWN ALTERNATE candidate `#i` (i>0) recovered the value (written by `_recordFallbackRecovery`). This is the earliest signal of a live Google index migration — the primary already moved yet the record is still correct — so the operator can promote the alternate to primary BEFORE exports corrupt. **M2 fix (2026-08-18):** BOTH buckets are now attached (shallow copies) to `payload.drift` in `tick()` — pre-fix only `canaryFailures` traveled; `fallbackRecoveries` lived exclusively in the MAIN-world console.warn, invisible to ISOLATED/SW/UI. Deliberately NOT routed into the H7 `selector_telemetry` SW sink (that sink is reset-on-ack delta-based; a cumulative ledger there would re-create the M8 double-counting shape). Test: `tests/run-m2-m5-watcher-drift-ship-poll-survival-node.mjs`.
  **R3-C1a de-inflation (2026-08-18):** all three counters are now per-record EVENTS. Pre-fix the 4 s tick re-extracted every already-accumulated record (the first-occurrence-wins check ran AFTER `extractBusiness`), so one drifted record bumped its counter on every tick, forever — quantitatively meaningless. Post-fix (a) an unchanged payload is never re-merged (identity gate in `mergeFromInitialState`) and (b) a changed payload skips extraction for CIDs already accumulated (CID peek in `mergeFromParsedJspb`), so a drift event is counted exactly once, at first extraction. Consumer: since R3-C1b the ISOLATED observer ingests `payload.drift` (`_ingestDriftTelemetry` → `getStats().drift` + rate-limited warn). Test: `tests/run-r3-observer-watcher-completions-node.mjs`.

### Debug toggle (lines 125-128)
- `lsFlag(key)` — safe `localStorage` read wrapped in try/catch.
- `DEBUG` resolved at install time. Enabled either via `localStorage.gmp.stateWatcherDebug='1'` (persistent) or `window.__gmpStateWatcherDebug=true` (volatile). Only `warn`-level diagnostics fire unconditionally; `info`/`debug` are gated.

### Module-level mutable state (lines 130-132, 147, 497, 784-788)
- `accumulatorVersion` / `lastPublishedVersion` — **S1 perf fix (2026-08-18)**: monotonic dirty-counter bumped at the accumulator's SINGLE write point (the first-occurrence-wins insert in `mergeFromParsedJspb`); the poll publishes only when `accumulatorVersion !== lastPublishedVersion` (O(1)). Replaces the former `lastMapJson` full-accumulator `JSON.stringify` compare, which serialized multi-MB every 4 s at the 5000-business cap (main-thread jank). Because records are never rewritten in place nor deleted, the counter tracks content change exactly (no missed, no spurious publishes). Any FUTURE accumulator write path MUST bump `accumulatorVersion`. Test: `tests/run-s1-accumulator-version-poll-node.mjs` (vm harness on the REAL source, `JSON.stringify` spy).
- ~~`pollStartedAt`~~ — REMOVED with the M5 fix (it existed only as the `MAX_POLL_MS` shutoff baseline).
- ~~poll interval id~~ — REMOVED (R3-C2a, 2026-08-18). The former variable was write-only after M5: the request-handler's `if (!<id>)` "defensive re-arm" could never fire (the id is assigned synchronously at install, before any message task; nothing clears it; an external clearInterval sweep leaves it truthy). The interval id is no longer kept — nothing may stop the poll.
- `_lastMergedRawPayload` — **R3-C2b (2026-08-18)**: the last JSPB payload string merged. Identity gate: strings are immutable, so `raw === _lastMergedRawPayload` ⇒ byte-identical content ⇒ the 4 s tick skips `JSON.parse`(~890KB)+walk entirely on an unchanged payload (pre-fix that cost recurred every tick forever). No false negatives possible; a parse-failing payload fails deterministically, so caching before the parse attempt is safe.
- `accumulatedBusinesses` (line 147) — `{[cid]: business}` accumulator across initial state + any future merges. First-occurrence-wins (rationale at lines 437-441: deeper duplicates are usually leaner "related searches" variants).
- `lastDiagWarnedAt` (line 497) — 30 s rate-limit timestamp for the anemic-state diagnostic warn.
- `_hookInstalled`, `_ourPushWrapper`, `_ourReplaceWrapper`, `_origPush`, `_origReplace` (lines 784-788) — closure-scoped, page-invisible state for the CO-1 hardened history monkey-patch.

---

## Sub-systems

### 1. Polling loop
- Cold start: `tick()` runs immediately at the bottom of the IIFE, then `setInterval(tick, POLL_INTERVAL_MS)` (the id is deliberately not kept — R3-C2a).
- Soft restart: the `gmp:state-map-request` handler forces a republish (`lastPublishedVersion = -1`) and re-runs `tick()`. There is NO re-arm: the poll can never be stopped from inside this file (the former dead defensive re-arm was removed by R3-C2a).
- ~~Auto-stop~~: **REMOVED (M5 fix, 2026-08-18)** — the poll no longer self-clears after 5 min; it runs for the tab's lifetime. Rationale: the ISOLATED observer's B2-1 re-arm normally reset the deadline, but observer death or background-tab timer throttling silently killed capture; post-S1 the idle tick's publish check is O(1), so keeping the poll alive costs ~nothing.

### 2. History monkey-patch hardening — CO-1 fix (commit 57ee1c2, 2026-05-11)
Code at lines 784-837; rationale at lines 764-783.

**Original (pre-fix):** Idempotency tracked via `window.__gmpUrlChangeHooked` (page-observable). Two vulnerabilities:
1. Any same-page actor (Maps itself, or a colliding extension) could pre-set the flag to truthy and cause the installer to early-return, never hooking `pushState`/`replaceState`. Net effect: the auto-reload guard would never re-fire after the initial install, so SPA-navigation into a search URL stayed silently in anemic state forever.
2. No defense against the page re-assigning `history.pushState` AFTER our install — Maps' SPA layer could overwrite our wrapper at any later route change, silently losing the hook.

**Hardening protocol:**
1. **Closure-scoped idempotency** — `_hookInstalled` (line 784) is a local var. The page cannot read or pre-set it.
2. **Originals captured once** — `_origPush` and `_origReplace` (lines 801-802) are snapshotted before patching. Even if the page later reassigns `history.pushState` to its own wrapper, we still have the genuine original to call through to.
3. **Re-entry self-heal** — if `installUrlChangeWatcher` is called again after install (line 791), it does *not* early-return blindly: it verifies `history.pushState === _ourPushWrapper` and reapplies if mismatched.
4. **Periodic integrity check** — `setInterval` every 5 s (lines 826-835) compares `history.pushState`/`replaceState` to our stored wrappers and re-assigns if Maps overwrote them. Cost: 12 identity comparisons per minute. Recovery latency: ≤5 s.

**Signal flow:** Wrappers call the original then `window.dispatchEvent(new Event('gmp:urlchange'))`. `onChange` listener (lines 815-819) catches both `popstate` and `gmp:urlchange` and invokes `maybeAutoReloadForState()`.

### 3. JSPB decoder — `findJspbPayload(state)` (lines 150-209)
- **Entry:** called from `mergeFromInitialState()` (line 471) and the diagnostic branch (line 544).
- **Walk strategy:** depth-first recursive descent through arrays and plain objects, depth-capped at 20 (line 177).
- **Heuristic:** any string with `length > 1000` starting with `")]}'\"` (Google's XSSI prefix) is a candidate (lines 178-182). The longest such string wins.
- **NODE_BUDGET enforcement (CO-9):** Counter `visitedCount` incremented at line 173 *before* any per-node work. On overflow, sets `budgetExhausted = true` and returns. Every child-iteration (lines 187-189, 196-198) re-checks `budgetExhausted` and short-circuits. Cycle detection via `seen = new WeakSet()` (line 167) prevents revisiting the same object through cyclic references (lines 185-186, 193-195).
- **Failure surfacing:** on budget exhaustion, an always-visible `console.warn` is emitted (line 206) — silent misreport would mask either an attack or a legitimate jumbo state.

### 4. Business field extraction
The full per-business record is assembled by `extractBusiness(inner)` (lines 368-431). The 32+ field map below is the file's unique reverse-engineered knowledge.

#### JSPB FIELD MAP (per business, indices into `business[1][N]`)
*Reverse-engineered from a live audit of `pizzerie milano`, 2026-05-05 (header doc-block lines 22-88).*

**Identity**
- `cid`          ← `inner[10]`  — `"0x...:0x..."` canonical CID (validated by `CID_RE`).
- `title`        ← `inner[11]`  — `"Mani in Pasta"`.
- `placeId`      ← `inner[78]`  — `"ChIJ..."` Google Places ID.
- `knowledgeGraphId` ← `inner[89]` — `"/g/11t6ttgf2k"`.
- (Header references `[227][0]` for `allIdentifiers` — not extracted into the record.)

**Geography**
- `latitude`     ← `inner[9][2]`
- `longitude`    ← `inner[9][3]`
- `addressFormatted` ← `inner[39]` — `"Via Giovanni da Procida, 1, 20149 Milano MI"`.
- `addressFull`  ← `inner[18]` — name-prefixed full line.
- `addressLine1` ← `inner[2][0]`
- `addressLine2` ← `inner[2][1]`
- `street`       ← `inner[82][1]`
- `city`         ← `inner[166]`
- `postcode`     ← `inner[183][1][4]`
- `province`     ← `inner[183][1][5]` — `"Città metropolitana di Milano"`.
- `countryCode`  ← `inner[243]` — `"IT"`.
- `languageCode` ← `inner[110]` — `"it"`.
- `timezone`     ← `inner[30]` — `"Europe/Rome"`.
- `adminRegions` ← `inner[245][0][*][2][0][0]` via `extractAdminRegions` — `["Italia","Lombardia",...]`.

**Contact**
- `phone.digits`  ← `inner[178][0][3]` — `"3342887151"`.
- `phone.e164`    ← `inner[178][0][1][i][0]` where `i[1]===2` — `"+39 334 288 7151"`.
- `phone.display` ← `inner[178][0][0]` — `"334 288 7151"`.
- `phone.tel`     ← `inner[178][0][5][0]` — `"tel:3342887151"`.
- `website`       ← `inner[7][0]`
- `websiteDomain` ← `inner[7][1]`
- `reservationUrl`    ← `inner[46][0][0]` — `"https://...guestplan.io/"`.
- `reservationDomain` ← `inner[46][0][1]`.

**Business**
- `categoryNames`    ← `inner[13]` (filtered to strings).
- `primaryCategory`  ← `inner[13][0]`.
- `categoryCodes`    ← `inner[76]` via `extractCategoryCodes` — array of `{code, display}`; raw shape `[["pizza_restaurant","Pizza",2], ...]`.
- `searchResultType` ← `inner[88][1]` — `"SearchResult.TYPE_PIZZA_RESTAURANT"`.

**Popularity / price**
- `ratingDecimal`   ← `inner[4][7]` — `4.8`.
- `reviewsCount`    ← `inner[4][8]` (number) OR fallback parse of `reviewsText` via `parseReviewsCount`.
- `reviewsText`     ← `inner[4][3][1]` — `"3.898 recensioni"`.
- `reviewsUrl`      ← `inner[4][3][0]`.
- `priceRangeText`  ← `inner[4][2]` — `"20-30 €"`.
- `priceHistogram`  ← `inner[4][9][0]` via `extractPriceHistogram` — `[{bucket,longLabel,reviewCount,ratio,isPrimary}, ...]`.
- `reviewSnippet`   ← `inner[142][1][0][1][0][0]` — `"Simpatici e alla mano, pizze e tiramisù top!"` (M4 doc fix 2026-08-18: the file's header doc-block used to document a wrong 4th index (`0` instead of `1`); header and code now agree on `[142][1][0][1][0][0]`, pinned by `tests/run-m2-m5-watcher-drift-ship-poll-survival-node.mjs`).

**Status / hours**
- `openStatusShort` ← `inner[203][1][8][0]` — `"Aperto"`/`"Chiuso"`.
- `openStatusFull`  ← `inner[203][1][4][0]` — `"Aperto · Chiude alle ore 23"`.
- `hoursWeekly`     ← `inner[203][0]` via `extractWeeklyHours` — per-day `{dayName,dayIdx,date:{y,m,d},periods:[{display,structured}]}`.

**Media / owner**
- `primaryPhotoUrl` ← `inner[37][0][0][6][0]`.
- `ownerName`       ← `inner[57][1]` — `"Mani in Pasta (Proprietario)"`.
- `ownerId`         ← `inner[57][2]` — Google account id.
- `ownerPhotoUrl`   ← `inner[157]`.

**Amenities**
- `serviceOptions`  ← `inner[100][1]` via `extractServiceOptions` — flattened `[{category,name,present}]`. `opt[2][0] === 1` means present, `0` means absent.
- `creditCards`  ← `inner[100][1]` via `extractCreditCards` (W2, gosom-hardening 2026-07-22) — RELABEL of the same amenity tree. Matches the payments category on its **stable code** `cat[0] === 'payments'` (locale-independent; locale-fragile `/pagam|payment/i` on `cat[1]` only as fallback when the code is absent), collects the display NAMES of options with `opt[2][0] === 1` (accepted), deduped. Non-empty `string[]` or `null`. Probed 18/18 on the frozen fixture.

**Order-online (W2, gosom-hardening 2026-07-22)**
- `orderOnlineUrl` / `orderOnlineSource`  ← `inner[75]` via `extractOrderOnline`. List-state sub-shape DIFFERS from gosom's single-place `darray` (gosom's `[75][0][1][2]`/`[75][0][0][2]` are both **null** here — verified, NOT copied). Real shape: `inner[75][0]` = array of ACTION entries; each `E` has `E[0]` = numeric type (**4 = order-online** "Ordina online", `1` = reservation "Prenota un tavolo", already at `[46]`), `E[5][1][2][0]` = URL (wired via `FIELD_PATHS.orderOnlineUrl`, URL-validated `/^https?:\/\//`), `E[5][0]` = display label, `E[2][0][0][0]` = provider host (reservation aggregators only; order-online has none). Selects the first `type===4` entry; `source` = provider host if present else the (locale-dependent) display label. Probed 16/18 (the 2 misses are reservation-only).

#### Coverage caveat (header lines 90-96)
Across "pizzerie milano" + scroll, ~9 of 12 visible cards yield full detail. Sponsored card + top-2 organic results come from a separate cache without phone/deep fields — those three still rely on `extractDetailFields` (in `detail-fetcher.js`) when the user clicks in.

### 5. Bridge to ISOLATED world
- Inside `tick()` (lines 512-521): `window.postMessage({type: 'gmp:state-map', payload: {map, businesses, size, phoneSize, ts}}, location.origin)`.
- `targetOrigin = location.origin` is the cross-frame-leak shield.
- Payload shape:
  - `map` — legacy CID→`{formatted, canonical}` phone map (back-compat for older observer.js builds; see `buildCidPhoneMap` lines 485-495).
  - `businesses` — full record catalog keyed by CID.
  - `size` — `Object.keys(businesses).length`.
  - `phoneSize` — `Object.keys(map).length`.
  - `ts` — `Date.now()`.
  - `drift` — `{canaryFailures, fallbackRecoveries, recordsChecked}` (shallow copies of the drift ledger; `fallbackRecoveries` added by the M2 fix 2026-08-18).
- Inbound handshake: `gmp:state-map-request` (lines 589-596) restarts polling and triggers an immediate tick.

---

## Functions

### `lsFlag(key)` — line 125
Safe `localStorage.getItem` wrapped in try/catch. Returns `true` iff the stored string is exactly `'1'`. Used to load `DEBUG` flag.

### `findJspbPayload(state)` — line 150 (CO-9 fix)
Returns the longest XSSI-prefixed string (`)]}'…`, length > 1000) anywhere in `state`. Internal recursive `search(node, depth)` is bounded by `NODE_BUDGET=200_000` total visits, depth ≤ 20, and a `WeakSet` cycle guard. On budget exhaustion, sets `budgetExhausted` to short-circuit all in-flight loops and emits an always-visible `console.warn` (line 206).

### `get(root, path)` — line 214
Safe nested getter. Walks `path` array of keys/indices. Returns `null` as soon as any link is `null`/`undefined`. Used as the universal JSPB-index extractor throughout.

### `getFirstValid(root, paths, validate, fieldName, canaryOnMiss)` — W1 (gosom-hardening 2026-07-22)
Fallback-chain resolver. Iterates `paths` (index-path arrays in preference order: current primary first, known alternates next) and returns the first candidate whose value is non-null AND passes `validate`. Behavior:
- **Fallback telemetry:** if a non-primary candidate (`i > 0`) is the one that succeeds, records `_recordFallbackRecovery(fieldName, i)` — the drift early-warning signal.
- **Canary parity (`canaryOnMiss`):** for fields whose `validate` IS the authoritative plausibility predicate (rating, country), when every candidate is absent-or-implausible AND a value was actually PRESENT (drift, not a legitimately-missing field), it records the same `canaryFailures[fieldName]` the old inline guards + `applyDriftCanaries` used to produce. Since the value is already nulled, `applyDriftCanaries` (unchanged) sees `null` and does not double-count. This preserves the exact drift-count semantics of the pre-W1 code for single-candidate fields.
- **IT-gate preserved:** `postcode` sets `canaryOnMiss=false`; its `validate` here is type-only and its real `\d{5}`, IT-only check stays in `applyDriftCanaries` so foreign postcodes are never judged/dropped.
- Returns `null` when no candidate is present-and-valid (null-parity with the old per-field guards). The shipped VALUE is unchanged versus pre-W1 in every case.

### `_recordFallbackRecovery(fieldName, candidateIndex)` — W1
Increments `_driftStats.fallbackRecoveries['<fieldName>:fellback[<candidateIndex>]']` and emits a rate-limited (≤30 s, shared `_lastCanaryWarnAt`) `console.warn` naming the field and candidate — mirroring `_recordCanaryFailure`. A fallback recovery is treated as a first-class drift signal (Google may be migrating the index).

### `parseReviewsCount(text)` — line 227
Parses Italian (`"3.898 recensioni"`) and English (`"3,898 reviews"`) review counters. Matches first `[\d.,]+` token, strips both `.` and `,` (treating both as thousands separators), `parseInt` base 10. Fallback used when `inner[4][8]` isn't a number.

### `pickE164(subtree)` — line 240
Extracts E.164 form from `subtree[0][1]` — array of `[number, variantTag]` pairs. Returns the entry where `[1] === 2` (Maps' tag for international form). Used by `extractPhone`.

### `extractPhone(inner)` — line 252
Builds `{digits, e164, display, tel}` from `inner[178]`. Returns `null` only when ALL of `digits`/`tel`/`display` are missing (E.164 alone is not sufficient to claim a usable phone).

### `extractServiceOptions(inner)` — line 273
Flattens `inner[100][1]` (categories with sub-options) into `[{category, name, present}]`. `present = opt[2][0] === 1`. Returns `null` on empty.

### `extractPriceHistogram(inner)` — line 296
Decodes `inner[4][9][0]` buckets. Each bucket: `[[code, shortLabel, longLabel], [reviewCount, ratio, isPrimary]]`. `isPrimary` is `stats[2] === 1`.

### `extractCategoryCodes(inner)` — line 317
Maps `inner[76]` entries `[code, display, _]` into `{code, display}` objects.

### `extractWeeklyHours(inner)` — line 332
Decodes the weekly-hours root into per-day rows `{dayName, dayIdx, date:{y,m,d}, periods:[{display, structured}]}`. **W1:** the root is now resolved via `getFirstValid(inner, FIELD_PATHS.hoursWeeklyRoot.paths, …)` (currently single-candidate `[203][0]`) rather than a direct `get(inner, [203,0])`, so a future verified alternate participates in the fallback chain + ledger.

### `extractAdminRegions(inner)` — line 353
Pulls region-name strings from `inner[245][0][*][2][0][0]`. Returns `null` on empty.

### `extractBusiness(inner)` — line 368
Master record builder. Refuses (returns `null`) when `inner` isn't an array of length ≥ 11 OR `inner[10]` isn't a `CID_RE`-matching string. CID is lowercased before storage. All field reads use `get(...)` + explicit `typeof` check to avoid leaking non-string values into the output. Composes all the per-field helpers above.
**BR-2 (ATP 2026-07-17):** the returned record passes through `applyDriftCanaries(biz)` — plausibility canaries against PARTIAL JSPB index drift (a shift that keeps the CID slot intact would ship type-correct-but-wrong values into ~27 CSV columns, mute). Three anchors: `countryCode` `^[A-Z]{2}$`, `ratingDecimal` finite 0–5, `postcode` `^\d{5}$` **only when `countryCode === 'IT'`** (foreign postcodes are never dropped; the countryCode check runs first by design). An implausible anchor is counted in module-level `_driftStats.canaryFailures[field]` and NULLED (never shipped); a rate-limited (30 s) `console.warn` names the failing field. `tick()` attaches a shallow copy as `payload.drift` (additive — the poll's change-detection, now the S1 version counter, is untouched). Test: `tests/run-atp-medium-as1-as2-br2-br3-node.mjs` (vm harness on the REAL source).
**W1 (gosom-hardening 2026-07-22):** the drift-prone fields `ratingDecimal`, `countryCode`, `postcode`, `openStatusShort`, `openStatusFull` (and the `hoursWeekly` root, via `extractWeeklyHours`) are now read through `getFirstValid(inner, FIELD_PATHS.<field>.paths, …)` — a fallback-chain resolver that tries known alternate index paths and nulls only if all fail, logging any recovery to the drift ledger (`_driftStats.fallbackRecoveries`). All candidate lists are length-1 today (probe-confirmed, see `FIELD_PATHS` above); the scaffold + ledger make a live Google index migration visible before it corrupts exports. `applyDriftCanaries` is unchanged and remains the last line of defense (and the sole authority for the IT-gated postcode check). Test: `tests/run-watcher-index-fallback-node.mjs`.

### `mergeFromParsedJspb(parsed)` — line 443
Recursive walker over a parsed JSPB tree. At every array node, checks `node[1]` (the "inner" subtree); if it's a valid business and the CID isn't already in `accumulatedBusinesses`, inserts (subject to `ACCUMULATOR_CAP`). Returns count of newly-added businesses. Wrapped in try/catch so a malformed branch never aborts the walk.
**R3-C1a (2026-08-18):** the CID slot (`inner[10]`) is peeked BEFORE extraction — already-accumulated CIDs (and any candidate once the cap is reached) skip `extractBusiness` entirely. First-occurrence-wins made the discarded re-extraction harmless for DATA, but its `getFirstValid`/`applyDriftCanaries` calls re-bumped the drift ledger on every re-merge, inflating `canaryFailures`/`fallbackRecoveries`/`recordsChecked` per tick instead of per record. The accumulator size is tracked incrementally so the cap pre-check stays O(1) per node.

### `mergeFromInitialState(state)` — line 469
- Calls `findJspbPayload(state)`.
- **R3-C2b identity gate (2026-08-18):** if the returned payload string `===` the last merged one (`_lastMergedRawPayload`), returns 0 immediately — no parse, no walk. String immutability makes the gate provably lossless (`===` true ⇔ identical content).
- Otherwise strips up to the first newline (the XSSI prefix line) via `raw.slice(raw.indexOf('\n') + 1)`, `JSON.parse`s the remainder, delegates to `mergeFromParsedJspb`.
Idempotent — an unchanged payload short-circuits at the gate; a changed payload merges only not-yet-accumulated CIDs (first-occurrence wins, so existing records are never clobbered).

### `buildCidPhoneMap(businesses)` — line 485
Back-compat shim. For each `biz` with a `phone`, emits `{[cid]: {formatted: e164||display, canonical: digits}}`. Older observer.js builds consume this view; newer ones use the full `businesses` field.

### `tick()` — line 498
The polling worker.
1. Reads `window.APP_INITIALIZATION_STATE`.
2. `mergeFromInitialState(state)` — refreshes accumulator (idempotent; since R3-C2b an unchanged payload short-circuits before any parse/walk).
3. If accumulator non-empty: O(1) dirty check (`accumulatorVersion !== lastPublishedVersion`, S1 fix 2026-08-18 — no serialization of the accumulator); when dirty, build the phone map and `postMessage` the payload to ISOLATED world.
4. If accumulator empty: rate-limited (30 s via `lastDiagWarnedAt`) diagnostic — distinguishes three failure modes:
   - `!state`: no APP_INITIALIZATION_STATE yet (DEBUG-only).
   - State present, no JSPB payload, on `/maps/search/` or `/maps/place/`: WARN with explicit refresh advice (the SPA-anemic-state case).
   - State present, no JSPB, on `/maps` homepage: DEBUG-only (expected idle).
   - JSPB payload found but 0 businesses extracted: WARN — Maps may have shifted the schema; file a bug.
5. ~~After 5 min uptime, clears its own interval~~ — REMOVED (M5 fix, 2026-08-18): no self-shutoff; the poll runs for the tab's lifetime.

### `_normalizedReloadKey()` — line 644 (2026-05-15 fix)
Builds a sessionStorage key that's stable across Maps map-view mutations. Strips `/@lat,lng,zoom` map-position segments and `/data=...` suffixes from the pathname. Prevents a destructive reload-loop where each post-reload map re-center landed on a slightly-different `@lat,lng,zoom` and the sentinel keyed on the raw path treated it as a fresh URL.

### `maybeAutoReloadForState()` — line 657
Auto-reload guard for the SPA-anemic-state case.
1. Gate: only fires on `/maps/search/` or `/maps/place/`.
2. Per-URL sentinel check (`_normalizedReloadKey`) AND global per-session counter (`gmpAutoReloadCount`) capped at `RELOAD_MAX_PER_SESSION = 2`.
3. Deferred 1500 ms — gives async hydration a chance to finish so we don't false-trip on a slow-network race.
4. Re-checks: state ≥ 100 KB → bail (state is rich, not anemic). Empirical anchors at lines 692-697: homepage ≈ 32 KB, `/maps/search/<q>` ≈ 890 KB, `/maps/place/<x>` ≈ 324 KB.
5. Confirm anemia: `findJspbPayload` returns null.
6. **B2-2 fix:** if `accumulatedBusinesses` already has ≥ 20 entries (was 5 pre-fix), do NOT reload — low-yield queries (e.g. `"ferramenta in via Roma 1"` legitimately yields 3-4 businesses) would otherwise lose work to a spurious reload. Code comment notes a deferred hardening — explicit scrape-active lock signal via postMessage from `area-search.js` — out of scope here.
7. Set sentinel + bump counter.
8. **2026-05-15 navigation fix:** `location.replace(cleanUrl)` where `cleanUrl = origin + pathname + hash`. Strips ALL query params (notably `entry=ttu`, `g_ep=...`) that tell Maps' server to render the lightweight shell without the JSPB blob. Pre-fix `location.reload()` preserved those params and reloaded into the SAME anemic state — silent failure masked by the sentinel blocking a third reload. Navigation is deferred 50 ms so the WARN flushes first.

### `installUrlChangeWatcher()` — line 790 (CO-1 fix)
Hardened monkey-patch of `history.pushState` / `history.replaceState`. See "History monkey-patch hardening" above for the full protocol. Listens to `popstate` and the dispatched `gmp:urlchange` events; both invoke `maybeAutoReloadForState()`. The 5 s `setInterval` integrity check re-asserts the wrappers if any other actor (Maps SPA, colliding extension) has overwritten them.

### Message handler — line 589
`window` `'message'` listener for `gmp:state-map-request` events from same-window source. Sets `lastPublishedVersion = -1` (forces a fresh dispatch even if payload identical — S1 counter replaces the old `lastMapJson = ''` reset) and runs `tick()` immediately. **R3-C2a (2026-08-18):** the former "defensive re-arm" of the poll interval was removed as dead code — the id was assigned synchronously at install (before any message task can be delivered), nothing ever cleared it, and even an external clearInterval sweep would have left it truthy, so the guard could never fire.

**SEC-01 (2026-06-09):** A documenting comment (lines 591-596) records why no schema-validation is needed here: this request carries **NO payload** — it only starts the local `APP_INITIALIZATION_STATE` poll. The optional-chaining type guard `event.data?.type !== 'gmp:state-map-request'` (line 597) already rejects any non-object / wrong-type message, and there is no attacker-controlled value to validate. The data-bearing direction (the `gmp:state-map` RESPONSE posted by `tick()`) is validated by its consumer in `observer.js` (isolated world, CT-4). No behavioral change.

### Bottom-of-IIFE bootstrap
```
installUrlChangeWatcher();
maybeAutoReloadForState();
tick();
setInterval(tick, POLL_INTERVAL_MS);   // id deliberately not kept (R3-C2a)
```
Order matters: the URL-change watcher must be installed before the first auto-reload check so that subsequent SPA navigations also trigger it.

---

## Page integration (security-sensitive)

- **Window globals touched:**
  - Reads: `window.APP_INITIALIZATION_STATE` (the entire raison d'être), `location.href`, `location.pathname`, `location.origin`, `location.hash`, `localStorage`, `sessionStorage`, `history.pushState`, `history.replaceState`.
  - Writes: `window.__gmpMapsStateWatcherInstalled` (install guard — page-observable, but only as a boolean lockout); `history.pushState` / `history.replaceState` (the CO-1 hardened monkey-patch); `sessionStorage['gmpAutoReloaded:<pathkey>']` and `sessionStorage['gmpAutoReloadCount']` (auto-reload sentinels). `window.__gmpStateWatcherDebug` is READ, never written.
- **Cross-frame leak shield:** every `postMessage` uses `targetOrigin: location.origin` (line 521).
- **No raw state ever leaves this script:** only the derived business record map plus aggregate drift counters (`payload.drift` — small `{field: count}` maps, no values) are posted. No raw JSPB blob.
- **Idempotent install:** line 110-111 guards against double-execution.
- **CSP nonce dependency:** none. The script does not inject `<script>` tags or use `eval`/`new Function`.
- **JSPB schema-change failure mode:**
  - `findJspbPayload` continues to find the blob (it relies only on the XSSI prefix + length heuristic, not on field indices).
  - `extractBusiness` returns `null` for any entry whose `inner[10]` no longer matches `CID_RE` → 0 businesses extracted but no exception.
  - `tick()` detects this case (line 565-569) and emits the "JSPB payload found but 0 businesses extracted" warn so the operator opens an issue.
  - Individual field misses degrade gracefully — every read is guarded by `typeof` checks and yields `null`, never throws.

---

## Recent fixes referenced

- **R3-C1a / R3-C2a / R3-C2b (2026-08-18, adversarial review of the M2-M5 wave)** — runner `tests/run-r3-observer-watcher-completions-node.mjs` (vm harness on the REAL source):
  - **C1a** — drift-ledger de-inflation: counters bump per RECORD event, not per tick (CID peek in `mergeFromParsedJspb` skips re-extraction of accumulated records; empirically pre-fix one drifted record went 1→4 canary counts across 3 idle ticks).
  - **C2a** — removed the dead `if (!<poll id>)` defensive re-arm (and the write-only interval-id variable) from the request handler; comments made honest.
  - **C2b** — payload-identity gate in `mergeFromInitialState`: the 4 s tick no longer re-runs `JSON.parse`(~890KB)+walk on an unchanged payload (string `===` is provably lossless). Request semantics (forced republish) preserved.
- **M2–M5 (ATOMIC_DATAFLOW_MAP §4, 2026-08-18)** — Four small findings, one runner (`tests/run-m2-m5-watcher-drift-ship-poll-survival-node.mjs`, vm harness on the REAL source):
  - **M2** — `payload.drift` now also ships `fallbackRecoveries` (shallow copy) next to `canaryFailures`; pre-fix the W1 fallback ledger was console-MAIN-only, invisible to ISOLATED/SW/UI. Not routed into the H7 `selector_telemetry` sink (delta-based, would recreate the M8 double-count shape).
  - **M3** — Doc-only: removed the lying comments claiming a live XHR/fetch network interceptor feeds the accumulator (removed in v9.8); APP_INITIALIZATION_STATE + the 4 s poll are the only ingestion path.
  - **M4** — Doc-only: header field-catalog path for `reviewSnippet` corrected to `[142][1][0][1][0][0]` (matches the code, which never changed).
  - **M5** — Removed the `MAX_POLL_MS` 5-min poll self-shutoff (and `pollStartedAt`); the poll now survives observer death / background-tab timer throttling. Forced-republish request semantics unchanged — pinned by `tests/run-s1-accumulator-version-poll-node.mjs`. (M5's leftover "defensive re-arm" branch was later removed as dead code — R3-C2a above.)
- **SEC-01 (2026-06-09)** — Documenting comment added to the `gmp:state-map-request` message listener (lines 591-596) explaining that this request carries NO payload (it only starts the local `APP_INITIALIZATION_STATE` poll), so there is nothing attacker-controlled to schema-validate here; the data-bearing direction (the `gmp:state-map` RESPONSE) is validated by its consumer in `observer.js` (isolated world, CT-4). No behavioral change.
- **CO-1 (2026-05-11, commit 57ee1c2)** — History monkey-patch hardening: idempotency moved off the page-observable `window.__gmpUrlChangeHooked` and into closure scope; original `pushState`/`replaceState` captured once; 5 s integrity-check `setInterval` self-heals if Maps (or any other actor) re-patches over us. See lines 764-837.
- **CO-9 (2026-05-10)** — `NODE_BUDGET=200_000` total-work cap added to `findJspbPayload`. Pre-fix the depth-20 cap bounded recursion but not branching factor; attacker-shaped state would have done N^19 work at depth 19. Also added `WeakSet` cycle detection. See lines 150-209.
- **CO-8 (2026-05-10)** — `manifest.json` matches narrowed from `<all_urls>` to Maps origins. Pre-fix any website could `<script src="chrome-extension://[ID]/content/gmb/maps-state-watcher.js">` to (a) execute the watcher in their page context and (b) use `script.onload` as a binary oracle to fingerprint extension users and leak EXTENSION_ID. See `manifest.json:55` and inline `_comment_co_8`.
- **B2-2** — Auto-reload accumulator-floor threshold raised 5 → 20 (line 714) to stop spurious reloads dropping legitimate low-yield queries (3-4 businesses).
- **2026-05-15 reload-loop fix** — Two parts:
  1. `_normalizedReloadKey()` strips `/@lat,lng,zoom` and `/data=...` segments so map-pan/center jitter doesn't allocate a fresh sentinel key (lines 644-655).
  2. `location.replace(origin + pathname + hash)` instead of `location.reload()` so SPA-entry query params (`entry=ttu`, `g_ep=...`) that cause Maps to render the lightweight no-JSPB shell are stripped before the navigation (lines 735-744).
- **CO-11 (preserve subdomain chains)** — Not applicable to this file (URL/email-domain feature; see other modules).

## Notes on what is NOT here

- **SCROLL-CAPTURE was REMOVED in v9.8** (2026-05-06; doc block lines 839-854). Empirical refutation: 60 s scroll session produced 99 XHRs + 3 fetches, ZERO of which carried business records (only `batchexecute-201B`, `pegman`, `passiveassist`). Maps loads 17-19 cards into `APP_INITIALIZATION_STATE` up front and serves the rest only on detail-panel click. Enrichment beyond the initial batch is now handled exclusively by `content/gmb/detail-fetcher.js` (`/maps/preview/place` programmatic calls). See `docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md`.

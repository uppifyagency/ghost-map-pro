# HANDOFF — gosom→ghost_map hardening & coverage wave
**Implementation-grade brief for the next agent · 2026-07-22**

> Portable & self-contained. All paths are repo-relative and identical in the
> "nuovo ghost estensione" copy (Antigravity). No external state required.
> Source repo at authoring time: `uppifyagency/ghost-map-pro`, branch
> `fix/rimanenze-residuals-2026-07-07`, HEAD `f4660cb`, version **9.13.0**,
> suite **136/136**, `node tests/run-all-node.mjs`.

---

## 0. Mission

Steal, adapt, and harden four techniques observed in the competitor
`gosom/google-maps-scraper` (Go + Playwright, MIT, ~3.7k★). We take **robustness
patterns and low-cost fields**, NOT the architecture (see §8 — do NOT steal the
headless/proxy/queue model; it would destroy our anti-detection advantage).

Deliverables, in priority order:
- **W1 — Index fallback-chains** (highest ROI on robustness; small code).
- **W2 — Cheap new fields**: PlusCode, OrderOnline, Menu.
- **W3 — PopularTimes** (new richer field).
- **W4 — Extended reviews via RPC pagination** (biggest data gap; hardest).

Follow the house discipline: **RED test first → fix → verify** (see §6). Every
step: propose → first-principles steelman → senior-reviewer voice → execute.

---

## 1. ⚠️ CRITICAL — the coordinate-system trap (read before touching any index)

Both tools positionally parse Google's in-page `window.APP_INITIALIZATION_STATE`
JSPB payload (the `)]}'`-prefixed string). **But they parse DIFFERENT payloads:**

| | ghost_map `inner` | gosom `darray` |
|---|---|---|
| Source payload | **SEARCH-results** state (`/maps/search/<q>`, ~890 KB), one entry per card | **SINGLE-place** detail (`/maps/place/<x>`, ~324 KB), one place |
| How obtained | content script reads `window.APP_INITIALIZATION_STATE` live in the user's tab | `page.Goto(placeURL)` + `page.Eval` per place |
| Parser | `extractBusiness(inner)` — index paths | `EntryFromJSON(darray)` — index paths |

The two index spaces **overlap but are NOT interchangeable**. Confirmed overlap:
`title == [11]` in both. Confirmed divergence: gosom uses `[175][*]` for reviews
and `[75][*]` for order-online; ghost_map's `inner` uses `[4][*]` for
rating/reviews and `[142]` for the snippet — it never references `[175]`/`[75]`.

**Therefore every gosom index in this document is a HYPOTHESIS to verify against
a live ghost_map payload, never a copy-paste constant.** Some gosom fields live
in the SINGLE-PLACE payload and will only be reachable from ghost_map's
`detail-fetcher.js` (regex parser over `/maps/preview/place`), NOT from the
search-state `extractBusiness`. Per field you MUST decide the correct home:
- present in search-state `inner` → add to `extractBusiness` (index path + canary);
- only in the place-detail payload → add to `detail-fetcher.js` (regex).

**Mandatory verification protocol before wiring any new index:**
1. Capture a fresh sample. Either reuse the replay fixtures under
   `tests/runtime/` (see `run-watcher-replay-node.mjs`, `run-detail-fetcher-replay-node.mjs`)
   or capture live via Chrome DevTools MCP on a real `/maps/search/pizzerie+milano`
   and a `/maps/place/...` page: `JSON.stringify(window.APP_INITIALIZATION_STATE)`.
2. Probe the candidate path in a scratch node script and eyeball the value on
   ≥5 distinct businesses across ≥2 categories (restaurant + non-restaurant, and
   at least one non-IT locale) — the historical bugs (rating column-shift,
   address wrong-block) all came from single-sample confirmation.
3. Only then wire it, gated by a drift-canary (§4).

---

## 2. Prior verified facts (do not re-derive)

### ghost_map extraction (verified from code, 2026-07-22)
- **Primary source**: `content/gmb/maps-state-watcher.js`. `tick()` (:543) polls
  `window.APP_INITIALIZATION_STATE`; `findJspbPayload` (:195, node-budgeted,
  cycle-safe) → `JSON.parse` → `mergeFromParsedJspb` (:488) →
  `extractBusiness(inner)` (:413) does positional parse; accumulator written
  ONLY at :498 (`accumulatedBusinesses[biz.cid] = biz`, first-occurrence-wins).
- **No passive interceptor**: XHR/fetch scroll-capture was REMOVED in v9.8
  (:896-911) — empirically refuted (99 XHR/3 fetch in 60s carried ZERO business
  records). Comments at :137 and :547 mentioning a "network interceptor" are
  STALE; ignore them (candidate cleanup, see §7).
- **Tier-3 back-fill**: `content/gmb/detail-fetcher.js` actively fetches the
  reverse-engineered `/maps/preview/place?pb=...` (:110) with `{cid,fid,placeId,
  lat,lng}` from each card href, `fetch(url,{credentials:'include'})` (:348),
  concurrency cap 3 + jitter + exponential backoff, then parses the response
  with **regex** (:132 onward: `text.match(...)` for e164/zip/address/rating).
- **Drift-canaries** (BR-2, :150-193): `applyDriftCanaries(biz)` validates 3
  anchors (countryCode `[A-Z]{2}`, rating ∈ [0,5], IT-gated postcode `\d{5}`),
  NULLs implausible values, counts failures, warns ≤ every 30s. **It only
  detects + nulls — it does NOT recover.** W1 fixes exactly this.
- Fields already extracted (`extractBusiness` :413-476, header catalog :24-95):
  title, cid, placeId, kgId, allIdentifiers, lat/lon, addresses (formatted/full/
  line1/2/street/city), postcode `[183][1][4]`, province `[183][1][5]`,
  countryCode `[243]`, languageCode `[110]`, **timezone `[30]`**, adminRegions,
  phone (all forms), website/domain `[7]`, **reservationUrl/domain `[46]`**,
  categoryNames/codes/primary, searchResultType, rating `[4][7]`, reviewsCount
  `[4][8]`, reviewsText/url `[4][3]`, **priceRangeText `[4][2]`**, priceHistogram
  `[4][9][0]`, reviewSnippet `[142]`, openStatus short/full `[203][1]`,
  hoursWeekly `[203][0]`, primaryPhotoUrl `[37]`, owner name/id/photo `[57]/[157]`,
  serviceOptions `[100][1]`.

### gosom extraction (verified from `gmaps/entry.go` + `gmaps/place.go`, 2026-07-22)
- `EntryFromJSON(raw []byte)` + generic safe accessor
  `getNthElementAndCast[T any](arr []any, indexes ...int)` (zero-value on
  out-of-bounds/type-miss, never panics).
- **Fallback-chain patterns** (the thing to steal — §3):
  - OpenHours: `[203][0]` else `[34][1]`
  - Status: `[34][4][4]` else `[88][0]` (`"went dead ~2026-07"`)
  - OrderOnline: `[75][0][1][2]` else `[75][0][0][2]`
  - Reviews element: `[i][0]` else `[i]`
- Fields gosom has that we may lack: **PlusCode `[183][2][2][0]`** (read from
  payload, NOT computed from lat/lng), **OrderOnline / Menu** (LinkSource:
  url+source), **PopularTimes** (day→hour→% map), **UserReviewsExtended** (full
  review objects, ~300 via `AddExtraReviews(pages)` RPC, strips `)]}'`),
  ReviewsPerRating `[175][3][0..4]`, CreditCardsAccepted.

---

## 3. W1 — Index fallback-chains (PRIORITY 1)

**Goal:** upgrade the drift-canary from *detect + null* to *detect → try known
alternates → null only if all candidates fail*. This directly cures the shared
fragility class: when Google migrates an index, ghost_map self-repairs instead
of silently emptying ~27 columns.

**Files:** `content/gmb/maps-state-watcher.js` (extractor + canary), and
`content/gmb/detail-fetcher.js` if you add regex fallbacks there too.

**Design — new helper (add near `get()` at :259):**
```js
/**
 * Return the first candidate path whose value exists AND passes `validate`.
 * paths: array of index-path arrays, in preference order (current first,
 * known-legacy/alternate next). validate: (v) => boolean (default: non-null).
 * Records a canary failure (for drift telemetry) IFF the primary path missed
 * but a fallback succeeded — that is the early-warning signal of a live drift.
 */
function getFirstValid(root, paths, validate = (v) => v != null, fieldName) {
    for (let i = 0; i < paths.length; i++) {
        const v = get(root, paths[i]);
        if (v != null && validate(v)) {
            if (i > 0 && fieldName) _recordCanaryFailure(`${fieldName}:fellback[${i}]`);
            return v;
        }
    }
    return null;
}
```

**Wire the highest-value, drift-prone fields through it.** Start with the ones a
partial shift silently corrupts and for which a plausibility predicate exists
(reuse the canary predicates already in `applyDriftCanaries`):
- rating: `getFirstValid(inner, [[4,7]], v => typeof v==='number' && v>=0 && v<=5, 'ratingDecimal')`
  — currently `[4][7]` only (:421). Add a documented alternate ONLY if you
  observe one in a captured sample; do NOT invent alternates.
- openStatus / hoursWeekly: candidate `[203]...` with legacy `[34]...` (gosom's
  proven fallback) — **verify `[34]` exists in ghost_map's search-state sample
  first** (it lives in place-detail for gosom; may differ here).
- countryCode, postcode: keep the IT-gate; wrap in `getFirstValid`.

**Do NOT blanket-migrate all 40 fields.** Only fields that (a) are drift-prone
and (b) have a cheap validator. A fallback path with no validator is worse than
today's behavior — it can silently accept a wrong-but-present alternate.

**RED test contract** (`tests/run-watcher-index-fallback-node.mjs`, new):
- GIVEN a synthetic `inner` where the primary rating path `[4][7]` holds an
  out-of-range value (e.g. 42) AND a plausible value sits at a defined
  alternate → WHEN extracted → THEN `ratingDecimal` = the alternate, and
  `_driftStats.canaryFailures['ratingDecimal:fellback[1]']` incremented.
- GIVEN primary present & valid → THEN no fallback, no canary increment.
- GIVEN neither present/valid → THEN null (parity with today) + canary count.
- Property test: for any single-index deletion in a known-good record, either
  the value is recovered via fallback OR it is null — never a type-wrong value
  shipped. (This is the anti-regression invariant.)

**Acceptance:** suite stays 136/136 + new test green; lint clean; a manual
"delete `[4][7]`" fault-injection on a real captured sample recovers rating.

---

## 4. W2 — Cheap new fields: PlusCode, OrderOnline, Menu (PRIORITY 2)

**Evidence PlusCode is reachable in search-state:** ghost_map already reads the
`[183]` subtree (`postcode [183][1][4]`, `province [183][1][5]`). gosom reads
PlusCode at `[183][2][2][0]` — same subtree, sibling branch → high plausibility.
**Verify per §1 protocol**, then add to `extractBusiness` (:413-475):
```js
plusCode: typeof get(inner, [183, 2, 2, 0]) === 'string' ? inner[183][2][2][0] : null,
```
Guard with a canary: Open Location Code shape `/^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}/i`.

**OrderOnline / Menu**: gosom `[75][0][1][2]` fb `[75][0][0][2]`. ghost_map's
`inner` may NOT carry `[75]` (it's place-detail in gosom). **Check the sample.**
If absent from search-state → route to `detail-fetcher.js` regex instead
(look for `order`/`menu` LinkSource URLs in the response text). Add fields:
`orderOnlineUrl`, `orderOnlineSource`, `menuUrl`.

**CSV export — APPEND-ONLY (hard rule):** `background/data-exporter.js` headers
array (:268) is explicitly marked *"DO NOT REORDER, downstream consumers depend
on column index"*. New columns go at the **END** of both the `headers` array
(after the current last data column) AND the parallel row-values array
(~:350-455) — same index in both, or the CSV desyncs. Add e.g. `'Plus Code'`,
`'Order Online URL'`, `'Menu URL'`. Mirror in the JSON export path and, if
present, the Markdown exporter (use the existing SSOT cell-safety wrapper — do
not hand-roll escaping; formula-injection guard was closed in the ATP wave).

**DB migration:** if new fields are persisted to IndexedDB, bump
`CONFIG.db.version` in `lib/config.js` (README §Sviluppo notes this rule) and
add the store/field migration. New fields are additive → migration is a no-op
read-through, but the version bump is mandatory to avoid schema drift.

**RED test:** extend the CSV coverage suite (there is an existing
"CSV export coverage" runner — grep `tests/` for it) with the 3 new columns:
header present at expected tail index, value round-trips, empty when source null.

---

## 5. W3 — PopularTimes · W4 — Extended reviews (PRIORITY 3–4)

**W3 PopularTimes** (day→hour→traffic%). gosom exposes it as a nested map. Almost
certainly lives in the **place-detail** payload, not search-state → target
`detail-fetcher.js`. New field `popularTimes` (object) + a flattened CSV column
(e.g. JSON string, or a compact "Mon:0.2,0.5,..." encoding — pick one, document
it, keep it Excel-safe). Verify indices/regex against a captured place payload.

**W4 Extended reviews via RPC** (biggest gap, hardest). We already own the
muscle: `detail-fetcher.js` calls a reverse-engineered endpoint and strips the
XSSI prefix. gosom paginates reviews via a separate RPC (`AddExtraReviews`,
strips `)]}'`). Plan:
- Add a second reverse-engineered call in `detail-fetcher.js` for the reviews
  listing (the `listugcposts`/reviews RPC) — reuse the SAME concurrency cap (3),
  jitter, exponential backoff, and XSSI-strip already there. Do NOT open a new
  un-throttled path (would spike detection risk).
- Cap pages (e.g. ≤ N reviews) — log the cap explicitly (house rule: no silent
  truncation).
- New fields: `userReviews[]` {author, rating, text, tsMicros, ownerReply?}.
  CSV: keep it sane — a count + a JSON blob column, or a separate reviews export;
  do NOT explode into hundreds of columns.
- **Risk / gate:** this is the one item that increases request volume. Respect
  robots/ToS posture already in the codebase; keep it OFF by default behind a
  config flag (`CONFIG` toggle) so mass-review-fetch is opt-in. Reviewer must
  sign off on the throttle math before merge.

RED tests for W3/W4: replay-fixture based (`tests/runtime/`), assert parse from a
canned RPC payload → structured fields; assert throttle/cap honored; assert XSSI
strip on both `)]}'` and `)']` prefixes.

---

## 6. Cross-cutting rules & verification gates

**TDD discipline (mandatory):** each work item = a RED test that fails first,
then the fix, then GREEN. Commit RED and fix separately (mirror the existing
`test(...)` / `fix(...)` commit pairs in git log). Use `nw-bugfix` skill flow.

**Review loop (house standard):** propose → first-principles steelman → senior
Red-Hat/Google/NSA/bug-bounty reviewer voice → execute. Single-sample index
confirmation is the #1 historical defect source — never trust one business.

**Verification gates before ANY commit is considered done:**
1. `node tests/run-all-node.mjs` → **136/136 + your new tests**, 0 failed.
2. `npm run lint:strict` → 0 warnings.
3. Probe suite green (28/28 per prior waves — locate & run it).
4. Manual live smoke via Chrome DevTools MCP on a real search (new fields
   populate on ≥5 businesses; nothing regressed in existing columns).
5. Codebase-map sync: any production file touched → update
   `docs/codebase-map/` (house rule — every fix/feature PR must include it).

**CSV invariant:** never reorder existing headers; append only; headers[] and
row[] stay index-aligned; use the SSOT cell-safety wrapper.

**Drift-canary telemetry:** new fields get a canary predicate where one is cheap;
fallback recoveries increment a `:fellback[i]` counter so a live Google
migration is visible in logs before it corrupts exports.

---

## 7. Candidate cleanup (do only if trivially safe, with its own test)
- Stale comments in `maps-state-watcher.js` :137 and :547 reference a
  "network interceptor" that no longer exists. Reword to reflect state-poll +
  detail-fetch reality. Comment-only change; no behavior; still run the suite.

---

## 8. 🚫 Do NOT steal (anti-model — would break our advantage)
Playwright/headless navigation, paid proxies, stealth-mode, cookie-consent
auto-click, Postgres distributed job-queue, K8s, cloud provisioning, SaaS River
queue. gosom needs these because it scrapes cold from a server and must fight
detection. ghost_map runs inside the user's authentic Chrome session — there is
nothing to mask, and adopting that stack destroys the structural anti-detection
edge. Scale/distribution is a separate product decision, explicitly out of scope
here.

---

## 9. Sequencing & rollback
1. W1 (fallback helper + tests) — merge first; it de-risks W2–W4.
2. W2 (PlusCode → OrderOnline/Menu) — smallest, validates the field-add pipeline
   end-to-end (extract → accumulate → export → DB migration).
3. W3 PopularTimes.
4. W4 extended reviews (flagged off by default).
Each item is independently revertable (isolated fields + additive columns).
Rollback = revert the fix commit; the append-only CSV + additive DB migration
mean no downstream data corruption from a revert.

---

## 10. Source-of-truth appendix

**gosom index/patterns (place-detail `darray` — HYPOTHESES, verify before use):**
- PlusCode `[183][2][2][0]` · OrderOnline `[75][0][1][2]`→`[75][0][0][2]`
- Status `[34][4][4]`→`[88][0]` · OpenHours `[203][0]`→`[34][1]`
- Reviews inline `[175][9][0][0]`→`[175][9][0]` · per-rating `[175][3][0..4]`
- Helper: `getNthElementAndCast[T](arr, indexes...)` (safe, zero-value default)
- Extended reviews: `AddExtraReviews(pages)` RPC, strips `)]}'`/`)']`

**ghost_map anchors (this repo):**
- `content/gmb/maps-state-watcher.js`: `extractBusiness` :413 · `applyDriftCanaries`
  :174 · `_recordCanaryFailure` :159 · `get()` :259 · canary REs :155 · accumulator
  write :498 · removed-interceptor note :896 · state-size table :748
- `content/gmb/detail-fetcher.js`: endpoint build :96/:110 · fetch :348 · regex
  parse :132+ · payload validation :502+
- `background/data-exporter.js`: CSV headers :268 (APPEND-ONLY :269) · row values
  ~:350-455
- `lib/config.js`: `CONFIG.db.version` (bump on new persisted fields) · rate limits
- Tests: `tests/run-all-node.mjs` (136/136) · replay fixtures `tests/runtime/`

**Reference docs already in repo:** `docs/MAPS_STATE_FIELD_CATALOG.md`,
`docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md`.

---

## 11. ADDENDUM 2026-07-22 (sera) — verifica empirica list-state, CORREGGE §2/§4/§5/§10

Probed 20 businesses across categories on a live search-state payload. These
findings OVERRIDE the hypotheses above where they conflict.

**Resolution of the §1 trap:** the `inner` (list-state) and gosom's `darray`
(single-place) share the SAME entity schema — `[N]` means the same field in
both ([11] title, [7][0] website 20/20, [178] phone 19/20, [4][7]/[4][8]
rating/count, [183][1][4] postcode 20/20). What differs is slot POPULATION in
the list-state, and the WRAPPER indices (`jd[6]`, `jd[25]` Cid, `jd[2]`
reviews) which do NOT exist in list-state. Never feed a list `inner` to
gosom's `EntryFromJSON` framing assumptions.

**Population table (list-state, n=20):**
| Slot | Field | Populated | Consequence |
|---|---|---|---|
| `[75]` | order-online | **19/20** | TRUE quick-win — extract from `inner` (W2) |
| `[46]` | reservations | 10/20 | already extracted |
| `[32][1][1]` | description | 6/20 | optional |
| `[142]` | reviewSnippet | 20/20 | already extracted |
| `[38][0]/[38][1]` | **menu** (NOT `[75]`) | 0/20 | detail-fetch only |
| `[183][2][2][0]` | plus_code | 0/20 (`[183]` len=2 in list) | detail-fetch only |
| `[84][0]` | popular_times | 0/20 | detail-fetch only |
| `[171][0]` | image gallery | 0/20 | detail-fetch only |
| `[175][3]` / `[175][9]` | reviews per-rating / inline | 0/20 | RPC/detail ONLY — never in list-state |

**Corrections to prior sections:**
- §2/§10: Menu lives at `[38][0]/[38][1]`, NOT under `[75]` ([75] is
  order-online only; gosom entry.go:460,472-474).
- §2: gosom reviews are NOT "~300": pagination is unbounded
  (`for nextPageToken != ""`, 20/page, reviews.go:79-93). In-extension W4
  therefore REQUIRES a per-card cap (40-60), concurrency ≤3, backoff — this
  throttle discipline is the one legitimate "anti-detection" import (§8
  exception).
- §5/W4: the reviews RPC is `/maps/rpc/listugcposts?...&pb=` (reviews.go:256)
  — distinct from `/maps/preview/place`. XSSI strip reusable; URL build (pb +
  21-char request ID) is new work.
- Do NOT claim grid superiority: gosom HAS a haversine radius filter
  (entry.go:176-201,1019-1053).
- Identifier trap: ghost_map's `cid` (= `inner[10]` FID `0x…:0x…`) equals
  gosom's **DataID**, NOT gosom's decimal `Cid` (wrapper `jd[25]`, absent in
  list-state). Never join datasets on `cid`↔`Cid`.
- `[100]` note: creditCards is already captured inside `serviceOptions`
  (`[100][1]` tree) — isolating it is relabeling, not new extraction.
- §3+§4 are ONE system, not two: canary detects drift → ledger records the
  fallback/recovery → the verified new index becomes a `getFirstValid`
  candidate. gosom only knows alternates for hours/status; for the other ~27
  fields the candidate list starts at length 1 and grows via the ledger loop.
  Runtime AUTO-discovery of new indices is explicitly out of scope
  (wrong-but-plausible risk).

**Revised execution order:** W1 `getFirstValid`+ledger (risk zero) → W2
order-online `[75]` from inner (19/20) + creditCards relabel from `[100]` →
W3 detail-fetch fields (menu `[38]`, plus_code, popular_times — need capture
per §1 protocol) → W4 reviews RPC (flag OFF by default, capped).

---

## 12. PROGRESS 2026-07-22 (sera) — W1 + W2 DONE

Implemented by Opus subagents, adversarially reviewed (APPROVE-WITH-NITS,
0 HIGH/MED), all gates green. Commits on `fix/rimanenze-residuals-2026-07-07`
(NOT pushed): `d8469f6` W1-RED · `81459e5` W1-fix · `bbae678` W2-RED ·
`82035fb` W2-fix · `df5009b` NIT-1.

- **W1 ☑** `getFirstValid` + declarative `FIELD_PATHS` + drift ledger
  (`_driftStats.fallbackRecoveries`, `:fellback[i]` counters, shared 30s
  warn throttle). Wired: ratingDecimal, countryCode, postcode (IT-gate
  untouched), openStatusShort/Full, hoursWeekly root. **Fixture probe: `[34]`
  0/18 and `[88][0]` = description string in LIST-state → gosom's hours/status
  alternates do NOT exist here; all candidate lists start at length 1** and
  grow via the ledger loop (§11). Test-only hook `__gmpStateWatcherTestHooks`
  gated behind `__gmpStateWatcherExposeInternals`.
- **W2 ☑** list-state `[75]` sub-shape DIFFERS from gosom (coordinate-trap
  confirmed): `inner[75][0]` = action entries, `E[0]===4` is order-online
  (1 = reservation), URL at `E[5][1][2][0]`; gosom's `[75][0][1][2]`/`[75][0][0][2]`
  both null in list-state. Extracted `orderOnlineUrl` (http(s)-validated,
  16/18 fixture), `orderOnlineSource` (display label — no provider host in
  list-state), `creditCards` (stable code `cat[0]==='payments'`, 18/18;
  locale-name fallback only when code absent, `df5009b`). Whitelist hop
  updated in `content/gmb/observer.js:1193+` (the only stripping hop). CSV:
  3 columns appended at tail after 'Partita IVA (Raw/Unvalidated)' (index 53
  stable), escapeCsv on all. `CONFIG.db.version` 3→4 (no-op migration,
  MIGRATIONS[4] absent by design).
- **Gates:** suite **138/138** · probe **28/28** · `lint:strict` lint-neutral
  (46 pre-existing problems repo-wide, 1 parse error in `.claude/workflows/`,
  none introduced) · codebase-map synced (watcher, observer, exporter,
  config) · `graphify update` run.
- **Residuals (accepted, non-blocking):** LOW-1 orderOnline shape confirmed
  on one fixture family only (IT pizzerie, n=18) — validator guarantees
  worst-case null, ledger surfaces drift; re-probe on a second category +
  non-IT locale at next live smoke. LOW-2 test hook exposes live refs in
  MAIN world when the (production-unset) gate flag is pre-set — optional
  hardening: frozen/cloned view. Live Chrome-MCP smoke (§6 gate 4) NOT run
  this session — do it before release tagging.
- **Next:** W3 detail-fetch fields, W4 reviews RPC (`/maps/rpc/listugcposts`,
  cap 40-60/card, concurrency ≤3, flag OFF) — see §11 revised order.

*End of handoff.*

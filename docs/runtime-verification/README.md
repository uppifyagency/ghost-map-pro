# Runtime Verification — deterministic proof that the scrapers actually work

> **Created:** 2026-05-29
> **Status:** Seam #1 (Maps JSPB watcher) + Seam #2 (detail-fetcher `/preview/place`) implemented
> and proven against live Google Maps. Wired into the suite (`npm test` / `npm run test:runtime`).
> **Scope:** a verification layer that complements the `tests/run-*-node.mjs` runners.

---

## Why this exists (the gap it closes)

The existing Node suite is large (80 runners) but has three structural blind spots:

1. **It mostly tests *copies*, not the real code.** 55 of 80 runners carry a
   `LAST-SYNCED` / `replica` marker — they re-implement production logic inside
   the test file. A copy drifts silently from the source it claims to verify.
2. **Its fixtures are frozen snapshots.** When Google changes the JSPB schema,
   a frozen-fixture test stays **green** while production silently breaks — the
   exact "v9.8.1 silent loss" failure class the codebase explicitly forbids.
3. **Nothing crosses the runtime seam.** No test proved the watcher actually
   parses *today's* live Maps, that the `postMessage` bridge fires, or that the
   reverse-engineered JSPB field indices still resolve.

This layer attacks all three for the highest-risk seam: the **MAIN-world Maps
state watcher** (`content/gmb/maps-state-watcher.js`), whose ~40 reverse-engineered
JSPB field indices are the single most fragile thing in the product.

---

## The three legs

| Leg | File | Runs where | Catches | Determinism |
|---|---|---|---|---|
| **1. Live invariants** | `build-live-probe.mjs` → `.generated/watcher-live-probe.js` | real Chrome via chrome-devtools-mcp, on live Maps | "the watcher works on Maps *today*" | data-agnostic invariants (≥1 business, CID shape, ≥50% geo…) |
| **2. Replay** | `run-watcher-replay-node.mjs` | Node (CI, offline) | *our* regressions — a broken `extract*` or moved index | exact, frozen fixture |
| **3. Canary** | both | both | *Google's* schema drift — a field that was ~always present now reads 0 | baseline diff |

Leg 2 + 3 catch **our** breakage; Leg 1 + 3 catch **their** breakage. Each leg runs
the **real** `content/gmb/maps-state-watcher.js` — never a copy:

- **Leg 2** reads the source from disk and executes it inside a Node `vm` with a
  ~40-line browser (`window`) shim, feeding it the frozen JSPB payload.
- **Leg 1** reads the source from disk and embeds it verbatim into the probe that
  runs in the real page.

Edit the watcher → both legs pick up the change with no manual sync.

---

## How to run

### Leg 2 — Replay (the everyday CI gate, no browser)

```bash
node tests/runtime/run-watcher-replay-node.mjs          # assert (exit 0/1)
GMP_UPDATE_BASELINE=1 node tests/runtime/run-watcher-replay-node.mjs   # refresh baseline
```

Asserts, against the frozen fixture:
- `size`/`phoneSize` exact (18 / 17 for the pizzerie-milano fixture),
- every CID matches `/^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i`,
- **golden anchors** — hand-verified businesses (San Giorgio `+39 02 9194 7840` ⭐4.8,
  Nàpiz', Mani in Pasta) reproduced exactly,
- **per-field coverage** byte-stable vs `watcher-fieldmap-baseline.json`.

Proven to have teeth: mutating `inner[11]` (title) or `inner[4][7]` (rating) in a
copy drops coverage to 0 and fails the anchors.

### Leg 1 + 3 — Live probe + canary (chrome-devtools-mcp)

```bash
node tests/runtime/build-live-probe.mjs    # regenerate .generated/watcher-live-probe.js
```

Then, with the chrome-devtools-mcp browser:

1. `navigate_page` → `https://www.google.com/maps/search/pizzerie+milano`
2. `evaluate_script` with the **contents of `.generated/watcher-live-probe.js`** as the
   `function` argument.

Returns `{ ok, size, phoneSize, invariants, hardDrift, softDrift, liveCoverage, sample }`:
- `ok:true` ⟺ all invariants pass **and** `hardDrift` is empty,
- `hardDrift` lists any field the baseline says is ~always present (≥0.9) that now
  reads **0** live → **Google moved that JSPB index** (open an issue, re-audit),
- `softDrift` = present-but-degraded (warning, not failure).

**Last live result (2026-05-29, pizzerie milano):** 18 businesses, 17 phones, all
invariants pass, `hardDrift: []` — every reverse-engineered index still resolves.

---

## Seam #2 — detail-fetcher `/maps/preview/place`

Same philosophy, next seam. `content/gmb/detail-fetcher.js` enriches list-cards by GET-ing the
reverse-engineered `/maps/preview/place` endpoint and **regex-parsing** the response body for
phone/address/website/rating/hours. The legacy `run-detail-fields-parser-node.mjs` tests a COPY of
that parser against isolated slices (the LAST-SYNCED problem).

```bash
node tests/runtime/run-detail-fetcher-replay-node.mjs                          # assert (exit 0/1)
GMP_UPDATE_BASELINE=1 node tests/runtime/run-detail-fetcher-replay-node.mjs     # refresh baseline
```

The runner loads the REAL `detail-fetcher.js` into a Node `vm` and mocks **only the network** —
`fetch` returns a frozen `/preview/place` body captured live. Everything else is the real code:
the `gmp:detail:request` → `gmp:detail:response` message contract, the concurrency dispatcher +
jitter, `buildDetailUrl`, and the fragile `extractFieldsFromBody` regex parser.

Assertions are **golden anchors from an INDEPENDENT oracle**: the same business's fields as parsed
by the JSPB list-card parser (stored in the fixture's `groundTruth`). This cross-checks the regex
parser against the structural JSPB parser — if a regex anchor regresses or Google moves the field,
the value diverges from ground truth and this goes red.

- Fixture: `tests/runtime/fixtures/preview-place-san-giorgio-2026-05-29.json` (full body, PII-scrubbed).
- Baseline: `tests/runtime/detail-fetcher-baseline.json` (field-presence map + anchors).
- Proven to have teeth: breaking the website regex (`https?` → `httpsZZZ?`) drops the website to
  `undefined` and flips its presence → 2 failures. Reverting restores green.
- vm note: the detail-fetcher's handlers guard on `event.source !== window`. The contextified vm
  global is **not** identical to the host sandbox object, so the runner uses the real context global
  (`vm.runInContext('globalThis', sandbox)`) as the message source — passing the guard faithfully,
  not by patching it. (Seam #1 sidesteps this because its watcher posts at bootstrap, not on request.)

## Running the whole suite

The project had no committed orchestrator (the suite was a manual shell loop). Now:

```bash
npm test               # node tests/run-all-node.mjs  — every run-*.mjs in the tests tree (recursive)
npm run test:runtime   # node tests/run-all-node.mjs tests/runtime  — runtime seams only (clean gate)
```

`run-all-node.mjs` discovers recursively (so `tests/runtime/` is included), runs each runner as a
child with a 60s per-runner timeout (no hang can wedge CI), sequentially (runners share fixtures),
and exits nonzero if any fail. `npm run test:runtime` is the clean green gate (2/2). `npm test` is
honest about the **6 pre-existing red runners** (AST-shape / frozen-expectation tests, unrelated to
this layer) — it does not hide them.

## End-to-end walking skeleton (the REAL extension loaded)

`tests/e2e/walking-skeleton-e2e.mjs` (`npm run test:e2e`, or `npm run test:e2e:headful`) is a
different beast from the `tests/runtime/*` replays: instead of injecting source into a `vm`, it
launches **a real Chrome with the unpacked extension** (via `puppeteer-core`) and walks ONE business
through the live spine, reporting where it breaks:

```
load → service-worker alive → content-script INJECTION → watcher POST → extension STORAGE
```

**Browser requirement (2026-08-26).** Chrome stable 151+ accepts `--load-extension` and loads
nothing, so the run needs Chrome for Testing: `npx @puppeteer/browsers install chrome@stable`. The
test resolves the binary as `E2E_CHROME` → `./chrome` → system Chrome, and stage 1 now asserts the
worker belongs to Ghost Map Pro by reading its manifest name. The old loose check matched Chrome's
own Google Network Speech component worker and reported PASS on a browser where the extension had
never loaded (see FINDINGS.md E2E-HARNESS-1).

It is breadth-first (a thin slice across every seam, not a deep harness) and is **not** in `npm test`
(it drives a real browser). Launch strategy: we spawn Chrome ourselves with the proven flags
(`--headless=new --load-extension=…`) and attach puppeteer via `connect()` — puppeteer's own
`headless:true` did **not** load the extension's MAIN-world scripts; raw `--headless=new` loads the SW.

### Spine map (2026-05-29, first run)

| Stage | Result |
|---|---|
| 1. extension service-worker alive | ✅ SW `fignfif…` runs (headless & headful) |
| 2. Maps page reached | ⚠️ fresh profile hits Google's EU **consent wall**; auto-dismiss works headless, flaky headful |
| 3. content-script INJECTION (MAIN world) | ❌ **did not inject under `--headless=new`** (page main world confirmed visible; no `__gmpMapsStateWatcherInstalled`) |
| 4. watcher posts `gmp:state-map` | ❌ blocked by stage 3 |
| 5. SW storage snapshot | ⚠️ SW goes dormant / `chrome.storage` not reachable from the attached worker mid-run |

### What this E2E slice already taught us (the breadth payoff)

1. **The harness works** — the real extension loads and is drivable; foundation for all future E2E.
2. **`world:"MAIN"` content scripts don't inject under `--headless=new`** (matches the documented
   Chromium headless limitation). The watcher + detail-fetcher are MAIN-world → **an automated E2E
   that validates the actual scrape must run HEADFUL** (real display, or xvfb on Linux CI). This is a
   test-harness constraint, **not** a proven product bug — real users run headful Chrome.
3. **Fresh-profile / CI Chrome hits the EU consent wall** before any scrape. Worth knowing for both
   automated testing and genuine EU first-run users.
4. Open follow-ups to reach a green E2E: reliable headful + consent bypass (pre-set cookie), then
   trigger a scrape (UI/start message) and verify persistence (IndexedDB) → CSV → UI phase machine.

## Findings surfaced by this layer

- **detail-fetcher rating extractor is too rigid (2026-05-29, seam #2).** `extractFieldsFromBody`
  anchors rating on `null,null,null,<rating>,<reviewCount>` (3 leading nulls). Real bodies that carry
  a price-range serialize it as `"€€€",null,null,<rating>,<reviewCount>` (2 nulls), so the regex
  **misses rating + reviewCount** for those places (e.g. San Giorgio: oracle rating 4.8 / 3910
  reviews, parser returns nothing). The frozen-slice copy-test never caught this because its
  bar-anna slice happened to have 3 nulls. Not fixed here (production change needs its own review);
  tracked in the seam #2 baseline as `presence.rating=false` so the canary flags if it ever changes.

---

## When Maps legitimately changes (refresh procedure)

If `hardDrift` fires and you confirm Google really did move an index:

1. Fix the index in `content/gmb/maps-state-watcher.js`.
2. Re-capture a fresh fixture (see below) → update
   `tests/runtime/fixtures/maps-jspb-<query>-<date>.json` and point the replay at it.
3. `GMP_UPDATE_BASELINE=1 node tests/runtime/run-watcher-replay-node.mjs`.
4. Re-verify the golden anchors by hand against the live page.

### Re-capturing the raw JSPB fixture (via chrome-devtools-mcp)

`navigate_page` to a `/maps/search/<query>` page, then `evaluate_script` with the
capture snippet (saved with `filePath`) that walks `APP_INITIALIZATION_STATE` for the
longest `)]}'`-prefixed string > 1000 chars. See git history of
`fixtures/maps-jspb-pizzerie-milano-2026-05-29.json` for the exact snippet.

---

## Honest limits (what this does NOT yet prove)

- **The chrome-devtools-mcp browser launches with `--disable-extensions`.** So Leg 1
  verifies the watcher's **parser seam** (JSPB find + `extractBusiness`, the fragile
  part) by injecting the real source — it does **not** verify the manifest content-script
  **injection wiring** (world: MAIN, run_at: document_start). To verify that too, run a
  real Chrome with the unpacked extension + `--remote-debugging-port`, and attach
  chrome-devtools-mcp with `--browser-url http://localhost:9222`. Tracked as a follow-up.
- This covers **seam #1 (watcher JSPB) + seam #2 (detail-fetcher `/preview/place`)**. The same
  pattern (real-source-in-`vm` replay + live invariants/oracle + canary) extends to the remaining
  seams: `observer.js` R-STATE-FULL merge whitelist, the SW↔content↔UI message contract,
  IndexedDB-under-eviction, area-search tab lifecycle, and the CSV download.
- Seam #2 mocks `fetch` (network), so it verifies the parse + dispatch + message contract — not the
  real HTTP round-trip / rate-limit / kill-switch behaviour against live Maps (those have separate
  copy-based runners: `run-detail-fetcher-killswitch-signal-node.mjs` etc.).

---

## Files

```
tests/
├── run-all-node.mjs                       # suite orchestrator (npm test) — recursive discovery
└── runtime/
    ├── run-watcher-replay-node.mjs         # Seam #1 Leg 2 — real source in vm vs frozen JSPB
    ├── build-live-probe.mjs                # Seam #1 Leg 1+3 generator — embeds real source + baseline
    ├── watcher-fieldmap-baseline.json      # Seam #1 baseline (coverage + golden anchors)
    ├── run-detail-fetcher-replay-node.mjs  # Seam #2 — real source in vm, fetch mocked w/ frozen body
    ├── detail-fetcher-baseline.json        # Seam #2 baseline (field-presence + anchors)
    ├── fixtures/
    │   ├── maps-jspb-pizzerie-milano-2026-05-29.json    # Seam #1 frozen live JSPB (replay input)
    │   └── preview-place-san-giorgio-2026-05-29.json    # Seam #2 frozen live /preview/place body
    └── .generated/                         # gitignored — regenerate with build-live-probe.mjs
        └── watcher-live-probe.js            # paste into evaluate_script
```

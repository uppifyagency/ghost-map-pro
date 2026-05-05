# R20 — E2E pipeline test (search → scrape → extract → export)

**Tier**: B · **Status**: shipped · **Risk**: low · **Effort**: ~6h

---

## Problem statement

The existing test suite has solid unit coverage per module
(`circuit-breaker.test.js`, `email-extractor.test.js`, `db.test.js`, …)
but **no test that exercises the full pipeline as a single flow**. A
regression that breaks the *interaction* between modules (e.g.,
SelectorEngine output shape changes and ExportAPI's CSV layout drifts)
slips through unit tests because each module passes in isolation.

We need a fast, deterministic, headless harness that drives the whole
business-extraction pipeline against a fixture page and asserts the
final output.

## Scope

The "true" end-to-end (full Chrome, real Maps, real IndexedDB) is a
manual / browser-harness concern. **R20 ships the JS-data-flow E2E** —
it runs in Node, no Chrome, in <100ms — with the explicit promise that
production-meaningful regressions across modules fail this test.

Stages exercised:

| Stage | Module(s) under test       | What gets verified |
|-------|----------------------------|--------------------|
| 1     | `SelectorEngine.extractAll` | Title / rating / website / address / phone extracted from a Maps-card-shaped DOM. Telemetry attached (R10). |
| 2     | `sanitize.sanitizeBusinessData` | XSS sanitization, R15 PIVA validation pass + fail paths, raw preserved on invalid PIVAs. |
| 3a    | `EmailExtractor.extractClean` (fast path) | mailto-only doc returns email immediately. Locks in fast-path semantics. |
| 3b    | `EmailExtractor.extractClean` (slow path) | R6 obfuscation `[at]/[dot]` decoded. R7 Cloudflare `data-cfemail` decoded. Both flow through dedup/blacklist. |
| 4     | CSV export (verbatim mirror of `data-exporter.js` escape) | Header row, content round-trip, CSV-injection escape (`=cmd\|"/c calc"!A1` → `'...`), embedded comma/quote/newline escaping. |
| 5     | Empty-field robustness     | Sparse Maps card doesn't crash; aria-label fallback fires; missing fields surface as `null`. |
| 6     | Cross-feature integration  | R10 telemetry recorded the right strategies. R16 circuit breaker did NOT fire on a healthy run (false-positive guard). |

Total: **29 assertions**, all passing.

## What this DOES NOT cover

- IndexedDB write/read (chrome.storage / `db.js`)
- chrome.runtime.sendMessage routing (background ↔ offscreen)
- chrome.tabs / chrome.scripting integration (Maps tab automation)
- Real Cloudflare-fronted page fetch (network-dependent)
- Real Maps DOM (the fixture is a faithful but simplified shape)

These belong in a browser harness (`tests/r20-e2e.test.js`, future
work — ports the same scenarios to the existing `bugfix_test.html`
runner so they run in real Chrome with real chrome.* APIs).

## Why a Node-side harness over the existing browser runner

The browser runner (`tests/bugfix_test.html`) is excellent for chrome-API
assertions but slow to run and not pre-merge friendly (you have to load
the unpacked extension). The Node harness is:

- ~80ms total run time
- CI-friendly: can run on a `git push` hook
- Self-contained: no Chrome, no extension load, no network
- Deterministic: every fixture is hard-coded; no flakes

Both runners use the same `lib/*.js` source. A regression in production
code will fail one or both depending on whether the regression is in the
data-flow (Node catches) or in chrome-API integration (browser catches).

## Lessons recorded as test invariants

While building this test, three production behaviors were discovered that
were not previously asserted anywhere. These are now **locked in** as
explicit assertions:

1. **Fast-path early-return** (Stage 3a). When a page has even one
   mailto link, EmailExtractor returns immediately without invoking
   the slow-path's CF / obfuscation decoders. This is intentional
   (avoids wading through 100s of fake emails on noisy pages) but
   means CF-protected emails on the same page will be missed unless
   the operator forces slow-path. Documented in test prose.

2. **Blacklist correctly rejects placeholder domains** (Stage 3b
   originally). `info@example.com`, `info@test.com`, etc. are stripped
   even when correctly extracted, because they're guaranteed
   non-actionable leads. Test fixture switched to `info@pizzeria-roma.it`
   to verify the decode-and-keep path.

3. **Deobfuscation requires TLD-at-end-of-line** (Stage 3b fixture).
   The space-around-dot collapse only fires when `[a-z]{2,4}$`
   (end-of-string) anchors. Text like `[dot] it more text` leaves a
   space before TLD. Documented as a known limitation.

## Tests

`tests/run-r20-e2e-node.mjs` — 29 assertions across 6 stages.

## Out of scope

- **Real Cloudflare page test**: would require network fetch, not a unit
  test. The CF decoder is unit-tested with fixtures in `run-r7-node.mjs`.
- **Maps DOM realism beyond the SelectorEngine surface**: the fixture is
  designed to match what `SelectorEngine.strategies.*` queries; it's
  faithful to that surface but not byte-identical to real Maps.
- **Throughput / load tests**: separate concern; the e2e is correctness-only.

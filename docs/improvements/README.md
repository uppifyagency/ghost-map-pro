# Ghost Map Pro — Improvement Loop (TIER A + TIER B)

This directory documents the improvement loop executed against the
deep-assessment recommendations (see `XRAY_CODE_REVIEW.md` and the
session transcript). Each file describes one improvement, its trade-offs,
its tests, and what was intentionally left out.

## Status snapshot

| ID    | Title                                          | Tier | Status   | Tests | Doc |
|-------|------------------------------------------------|------|----------|-------|-----|
| R12+R3 | RobotsCompliance: UA alignment + strictMode   | A    | shipped  | 18 ✓ | [docs/improvements/R12-R3-robots-compliance.md](R12-R3-robots-compliance.md) |
| R15   | Italian VAT (PIVA) checksum validation         | A    | shipped  | 42 ✓ | [docs/improvements/R15-piva-validation.md](R15-piva-validation.md) |
| R10   | SelectorEngine telemetry                       | A    | shipped  | 22 ✓ | [docs/improvements/R10-selector-telemetry.md](R10-selector-telemetry.md) |
| R6    | Email obfuscation `[at]/[dot]` decoding        | A    | already implemented (verified) | n/a | (in [EmailExtractor.js](../../lib/EmailExtractor.js#L242) `deobfuscateText`) |
| R7    | Cloudflare email-protection decoder            | A    | shipped  | 18 ✓ | [docs/improvements/R7-cloudflare-email-decoder.md](R7-cloudflare-email-decoder.md) |
| R1    | Fingerprint pool 10 → 98 + auto-update         | B    | shipped  | 16 ✓ | [docs/improvements/R1-fingerprint-pool-expansion.md](R1-fingerprint-pool-expansion.md) |
| R16   | SelectorEngine per-strategy circuit breaker    | B    | shipped  | 19 ✓ | [docs/improvements/R16-selector-circuit-breaker.md](R16-selector-circuit-breaker.md) |
| R20   | E2E pipeline test (search → scrape → export)   | B    | shipped  | 29 ✓ | [docs/improvements/R20-e2e-pipeline-test.md](R20-e2e-pipeline-test.md) |
| C-1   | MX-validation enrichment (Cloudflare Worker)   | C    | **design only — decision pending** | n/a | [docs/improvements/TIER-C1-mx-validation.md](TIER-C1-mx-validation.md) |
| C-2   | VIES PIVA active-check (Cloudflare Worker)     | C    | **design only — decision pending** | n/a | [docs/improvements/TIER-C2-vies-piva-active-check.md](TIER-C2-vies-piva-active-check.md) |

**Total tests added: 175 (all passing).**

**Browser-harness coverage**: 7/7 improvement tickets now have
`tests/r*.test.js` ports wired into `tests/index.html`. The Node smoke
runners (`run-r*-node.mjs`) remain in place for fast pre-merge feedback.

**R10 production wire-up**: completed. `content/gmb/observer.js` flushes
`SelectorEngine.getTelemetry()` to the SW every 60 s via a
`selector_telemetry` chrome.runtime message; `background/index.js`
ingests via `Statistics.recordSelectorTelemetry(snapshot, { deltaMode: false })`.
End-to-end round-trip verified by `tests/run-r10-wireup-node.mjs` (11 cases).

**Regression check**: all 15 pre-existing `.test.js` files remain
syntax-valid; all 26 `lib/*.js` modules load cleanly under Node with a
chrome shim. No call-site changes were needed for back-compat
preservation (legacy 2-arg `extractField` and 1-arg `isAllowed`
signatures still work).

## Run the full smoke suite

```bash
for f in tests/run-r*-node.mjs tests/run-r20-e2e-node.mjs; do
    echo "=== $f ==="
    node "$f" 2>&1 | tail -3
done
```

Browser-harness ports: planned for `tests/r*-*.test.js` (the
`.mjs` files exist as Node-runnable mirrors for fast pre-merge feedback).

## Run the auto-update script (R1)

```bash
node scripts/update-fingerprint-versions.mjs --check    # CI guard
node scripts/update-fingerprint-versions.mjs --dry-run  # preview
node scripts/update-fingerprint-versions.mjs            # apply
```

## Files touched by this loop

```
lib/RobotsCompliance.js                                      [refactored]
lib/sanitize.js                                              [+ PIVA validators]
lib/SelectorEngine.js                                        [+ telemetry, breaker]
lib/Statistics.js                                            [+ telemetry ingest]
lib/EmailExtractor.js                                        [+ CF decoder]
lib/FingerprintGenerator.js                                  [+ profile pool gen]
lib/data/browser-versions.js                                 [NEW]
lib/config.js                                                [+ robotsCompliance block]
offscreen/parser.js                                          [+ inline CF decoder]
background/email-scraper-v2.js                               [robots reorder]

scripts/update-fingerprint-versions.mjs                      [NEW]

tests/run-r1-node.mjs                                        [NEW]
tests/run-r10-node.mjs                                       [NEW]
tests/run-r12-r3-node.mjs                                    [NEW]
tests/run-r15-node.mjs                                       [NEW]
tests/run-r16-node.mjs                                       [NEW]
tests/run-r20-e2e-node.mjs                                   [NEW]
tests/run-r7-node.mjs                                        [NEW]
tests/r12-r3-robots-compliance.test.js                       [NEW — browser harness]
tests/r15-piva-validation.test.js                            [NEW — browser harness]

docs/improvements/*.md                                       [NEW — this directory]
```

## What was deliberately NOT done

These were considered and rejected in the deep-assessment doc:

- **Apify fingerprint-suite swap** — incorrect tech fit for MV3 SW; the
  injection model targets headless Playwright, not real Chrome.
  The R1 expansion gives the realistic anti-detection benefit without
  the dependency.
- **Scrapling auto-healing selectors** — over-engineered for the actual
  failure mode. R10 (telemetry) + R16 (per-strategy circuit breaker)
  cover the same ground at much lower complexity.
- **Backend Crawlee migration** — would lose the residential-IP +
  real-Chrome advantages of MV3. Architecture-level downside dwarfs the
  hardening upside.
- **LLM-based selector repair** — non-deterministic, hallucination-prone
  for data extraction, and adds API cost per failure.
- **Marketto codice-fiscale-utils library** — 80 KB minified for a
  20-line PIVA Luhn check. R15 implements inline.
- **devmehq/email-validator-js (MX/SMTP)** — MX requires DoH which is a
  back-end concern; SMTP requires sockets that MV3 doesn't expose.
  TIER C-1 frames this as a deferred, decision-gated addition.

The "deep assessment" steelman tables in the session transcript are the
canonical record of why each rejection was made.

## Naming convention

`R<N>` numbers come from the deep-assessment "Real gaps" table, not from
the original recommendation list. The R<N> in the docs and tests
matches that table 1:1.

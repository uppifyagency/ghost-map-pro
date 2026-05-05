# R1 — Fingerprint pool expansion (10 → 98) + auto-update

**Tier**: B · **Status**: shipped · **Risk**: low · **Effort**: ~6h

---

## Problem statement

`lib/FingerprintGenerator.js` previously hand-curated **10 fingerprint
profiles** (Chrome 132–134, Firefox 134, Edge 132, Safari 17.6, Chrome
Android 132, etc.). Two issues:

1. **Pool predictability**. A site that aggregates 1000 of our requests
   sees only 10 distinct fingerprints in unnatural proportions.
   Distributional anomaly is itself a detection signal: real Chrome
   traffic on a site has hundreds of distinct UA+Sec-CH-UA tuples,
   not 10.

2. **Drift over time**. The `LAST UPDATED: 2026-03-29` comment captures
   versions Chrome 132–134, but at time of writing (May 2026) Chrome
   stable is 135–136. Every month past the last update, our headers
   look slightly more "old browser" — anti-bot heuristics weight that
   signal.

## Decision

Two changes:

1. **Cross-product profile generator**, layered on top of the existing
   anchor profiles. Reads `lib/data/browser-versions.js` and emits one
   profile per `(browser × major × OS × locale)` combination. Anchors
   kept verbatim because they encode rare Sec-CH-UA brand-string
   variants worth preserving.

2. **Auto-update script** at `scripts/update-fingerprint-versions.mjs`.
   Pulls Chromiumdash + Mozilla product-details, regenerates
   `browser-versions.js`, rotates a backup. Runs on demand or in CI
   monthly.

### Pool composition (current)

| Browser  | Count | Source     |
|----------|-------|------------|
| Anchors  | 10    | hand-curated, untouched |
| Chrome   | 4 majors × 4 OS × 3 locales − dups | generated |
| Firefox  | 4 majors × 2 OS × 3 locales − dups | generated |
| Edge     | 4 majors × 2 OS × 2 locales − dups | generated |
| Safari   | (anchor only)                       | anchor   |

**Total: 98 distinct profiles** (verified by ID uniqueness in tests).

## Coherence guarantees

Every generated profile passes `FingerprintGenerator.validate()`:

- UA Chrome version === Sec-CH-UA Chrome version
- `Sec-CH-UA-Mobile` matches `mobile` flag
- `Sec-CH-UA-Platform` matches `os`
- Firefox + Safari profiles do NOT carry `Sec-CH-UA-*` headers
- `Accept-Language` matches `locale`

The full-pool validation runs as a test
(`tests/run-r1-node.mjs`); regression in any generator function will
fail the build.

## Sec-CH-UA "Not_A Brand" rotation

Real Chrome rotates the GREASE brand string (`"Not_A Brand";v="8"` /
`"Not-A.Brand";v="99"` / `"Not A(Brand";v="99"` / `"Not(A:Brand";v="24"`)
roughly quarterly. The generator picks one of four observed variants
per profile — when a site collects fingerprints across our 98 profiles
it sees the same proportional spread real Chrome produces.

## Auto-update workflow

```bash
# Once a month or on every Chrome major release:
node scripts/update-fingerprint-versions.mjs
node tests/run-r1-node.mjs   # verify pool still coherent
git diff lib/data/browser-versions.js
git commit -m "chore: refresh browser versions to Chrome <NN>"

# CI guard (add to a scheduled workflow):
node scripts/update-fingerprint-versions.mjs --check
# exits 1 if lastUpdated > 120 days old
```

The script:
- Refuses to "downgrade" the top Chrome major (defensive against
  upstream bugs).
- Backs up the current file with a timestamped suffix.
- `--dry-run` prints the proposed file without writing.
- `--check` returns non-zero if data is stale (>120 days) — wire into CI.

### Why a Node script and not a runtime fetcher

The fingerprint pool is read once at module load. Live fetching from
inside an MV3 service worker would add a network dependency to every
extension launch and complicate CSP / network-permission stories. A
build-time refresh keeps the runtime fully offline-capable.

## Tests

`tests/run-r1-node.mjs` — 16 cases.

- Pool size ≥ 50, with 10 anchor + 88 generated = 98 (asserted exact)
- All 98 IDs unique
- ≥ 4 browsers, ≥ 3 locales, ≥ 3 OS families represented
- Every profile passes `validate()` (zero inconsistencies)
- 200 random `generate()` calls produce ≥ 10 distinct profile IDs
- `getBrowserVersionsMeta()` exposes the table; format checked
- Chrome UA major === Sec-CH-UA Chrome major across pool
- Italian locale: ≥ 8 profiles, all carry `it-IT` Accept-Language

## Steelman of objections to this design

**"You hard-coded the OS matrix; that's the same problem at a smaller scale."**
True for OS — Windows + macOS + Linux is 90%+ of real desktop Chrome.
Adding ChromeOS / mobile would multiply the pool further but with
diminishing returns (mobile fingerprints aren't useful when our
service worker is desktop-only). Documented and intentional.

**"Generating profiles in JS at module load slows extension startup."**
Measured: ~3ms on a 2024 MacBook Pro. Negligible.

**"Why not pull `apify/fingerprint-suite`?"**
Steelmanned and rejected in the deep assessment. fingerprint-suite is
designed for headless Playwright/Puppeteer where the goal is to make
fake browsers look real (it injects Canvas/WebGL/AudioContext spoofs
via CDP). In MV3 we have a real Chrome and the only fingerprintable
surface for `fetch()` requests is HTTP headers. The 200KB+ dependency
is solving a problem we don't have.

## Out of scope

- **TLS / JA3 fingerprinting**: cannot be controlled from the SW; tied
  to Chrome's TLS stack.
- **HTTP/2 SETTINGS frame ordering**: same.
- **Canvas / WebGL spoofing**: only relevant in target page context
  (content script), not for SW `fetch()`.

These are real fingerprint surfaces but require either headless
browser or kernel-level TLS hooks — out of scope for an MV3 extension.

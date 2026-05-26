# lib/FingerprintGenerator.js (893 LOC)

> **Role:** Anti-detection cornerstone. Produces internally-consistent browser fingerprints (User-Agent + `Sec-CH-UA*` + Accept-* + screen/timezone/hardware) so outbound HTTP requests look like real Chrome/Firefox/Edge/Safari traffic from real OSes and locales. Crawlee-inspired; the project's hardest-won knob against anti-bot stacks.
> **Consumed by:** `lib/SessionPool.js` (line 28 import; instantiated in constructor at line 109 — every session gets a fingerprint at creation); `tests/r1-fingerprint-pool.test.js`; `tests/performance.test.js`.

## Module-level

### Imports — lines 21–22
- `logger` from `./utils.js` — namespaced debug/info logging.
- `BROWSER_VERSIONS` from `./data/browser-versions.js` — drives the R1 programmatic expansion.

### Constants

#### `FINGERPRINT_PROFILES` — line 50 (length 10)
The **10 hand-curated anchor profiles**. Each is a fully baked fingerprint with:
- `id` (snake_case key, e.g. `chrome_win10_134`)
- `browser`, `browserVersion`, `os`, `osVersion`, `platform`, `mobile`, `locale`
- `userAgent` (RFC-shape string)
- `headers` object with the complete set of network headers that real Chrome/Firefox/Edge/Safari send for navigation requests

The 10 anchors (lines 54–342):
1. `chrome_win10_134` (line 55) — Windows 10, Chrome 134, en-US, `Not-A.Brand;v=99`
2. `chrome_win11_134` (line 85) — Windows 11, Chrome 134, en-US
3. `chrome_win10_132` (line 115) — Windows 10, Chrome 132, en-US, `Not_A Brand;v=8`
4. `chrome_win11_133` (line 145) — Windows 11, Chrome 133, en-US, `Not A(Brand;v=99`
5. `chrome_macos_132` (line 175) — macOS 14, Chrome 132, en-US, `Sec-CH-UA-Platform: "macOS"`
6. `firefox_win_134` (line 205) — Windows 10, Firefox 134 — **no `Sec-CH-*` headers** (explicit note at line 226)
7. `edge_win_132` (line 233) — Windows 10, Edge 132, `Sec-CH-UA` brand `"Microsoft Edge"`
8. `safari_macos_17` (line 263) — macOS 14, Safari 17.6 — **no `Sec-CH-*` and no `Sec-Fetch-User`** (note at line 281)
9. `chrome_win_it` (line 288) — Windows 10, Chrome 132, **`it-IT` locale** (the only curated Italian profile; critical for Italian-business scraping)
10. `chrome_android_132` (line 318) — Android 14 / SM-S928B / `mobile: true`, `Sec-CH-UA-Mobile: ?1`

Anchors are kept because they encode subtle Sec-CH-UA brand-string variants that rotate in real Chrome telemetry and would otherwise be lost when versions roll forward (see file comment lines 350–354).

#### `SEC_CH_UA_NOT_BRAND_VARIANTS` — line 361
Four observed Not-A-Brand tokens picked randomly at generation time (lines 362–366):
- `'"Not_A Brand";v="8"'`
- `'"Not-A.Brand";v="99"'`
- `'"Not A(Brand";v="99"'`
- `'"Not(A:Brand";v="24"'`

Per inline comment (lines 357–360), the value rotates ~quarterly in real Chrome — picking per-fingerprint matches that distribution.

#### `CHROME_OS_MATRIX` — line 368 (4 entries: Win10/Win11/macOS14/macOS15)
#### `FIREFOX_OS_MATRIX` — line 375 (2 entries: Win10/Linux x86_64; `uaPattern` contains `%V` placeholder for version)
#### `EDGE_OS_MATRIX` — line 380 (2 entries: Win10/Win11)
#### `PROFILE_LOCALES` — line 385: `['it-IT', 'en-US', 'en-GB']`

#### `EXPANDED_PROFILE_POOL` — line 555
Module-load constant: `_buildExpandedPool()` result. **The runtime profile pool**.

#### `SCREEN_RESOLUTIONS` — line 560
- `desktop`: 5 common resolutions (1920×1080, 2560×1440, 1366×768, 1536×864, 1440×900)
- `mobile`: 4 common resolutions (412×915, 390×844, 360×800, 414×896)

#### `TIMEZONES` — line 579
Per-locale TZ list: en-US has 4 (NY/Chicago/Denver/LA); it-IT has 1 (`Europe/Rome`); de/fr/es/en-GB one each.

### Module-level state
- `_instance` (line 872) — module-private singleton ref for `getFingerprintGenerator()`.

## Public API

### `class FingerprintGenerator` — line 592

#### `constructor(options)` — line 601
- **Params:** `options.browsers` (default `['Chrome','Firefox','Edge']`), `options.operatingSystems` (default `['Windows','macOS']`), `options.locales` (default `['it-IT','en-US']`), `options.devices` (default `['desktop']`).
- **Side-effects:** computes `this.eligibleProfiles` via `_filterProfiles()`; logs eligible count.
- **Notes:** Safari NOT in default `browsers` (curated `safari_macos_17` is filtered out by default).

#### `_filterProfiles()` — line 623 (private)
- **Returns:** array of profiles from `EXPANDED_PROFILE_POOL` whose `browser`, `os`, and (mobile? 'mobile':'desktop') all match the constructor whitelist.

#### `generate()` — line 636
- **Returns:** complete fingerprint object with: `profileId`, `browser`, `browserVersion`, `os`, `osVersion`, `platform`, `mobile`, `locale`, `userAgent`, `headers` (with `User-Agent` injected), `screen` (incl. `availHeight` minus 40px taskbar for desktop, line 681; `devicePixelRatio` heuristic line 684), `hardware` (`concurrency` from `[2,4,8,12,16]`, `deviceMemory` from `[2,4,8,16,32]`, lines 689–690), `timezone`, `timezoneOffset`, `generatedAt`.
- **Side-effects:** none (pure random).
- **Notes:** falls back to full `FINGERPRINT_PROFILES` when `eligibleProfiles` is empty (line 638–640).

#### `generateHeaders()` — line 708
- **Returns:** just the `headers` object (calls `generate()` and projects).

#### `generateHeadersForUrl(url, referrer = null)` — line 719
- **Returns:** headers + `Host` (from URL hostname) + optional `Referer`/`Sec-Fetch-Site: 'same-origin'` when referrer supplied.
- **Throws:** never — invalid URL caught silently (line 731).

#### `_getTimezoneOffset(timezone)` — line 744 (private)
- **Returns:** minutes offset between UTC and the named TZ, computed via `Date.toLocaleString` round-trip.
- **Notes:** falls back to `-60` (CET / Italy) on any error (line 751).

#### `validate(fingerprint)` — line 760
- **Returns:** `{ valid: boolean, issues: string[] }`.
- **Checks:**
  - UA's `Chrome/N` matches `Sec-CH-UA "Chrome";v="N"` (line 765–770)
  - Mobile flag matches `Sec-CH-UA-Mobile` (lines 774–779)
  - `os: 'Windows'` ↔ `Sec-CH-UA-Platform` contains `Windows` (line 782); same for `macOS` (line 787)
  - Firefox must NOT carry `Sec-CH-UA` (line 794)
  - Safari must NOT carry `Sec-CH-UA` (line 799)

#### `static getSupportedBrowsers()` — line 814
- **Returns:** unique list of `browser` values from the **anchor** `FINGERPRINT_PROFILES` (not the expanded pool).

#### `static getSupportedOS()` — line 823
- Same as above but for `os`.

#### `static getProfileCount()` — line 832
- **Returns:** `EXPANDED_PROFILE_POOL.length` — total profile count (anchors + generated).

#### `static getAnchorProfileCount()` — line 841
- **Returns:** `FINGERPRINT_PROFILES.length` (i.e. 10) — used by tests to verify R1 expansion didn't regress the anchor set.

#### `static listProfileIds()` — line 849
- **Returns:** array of all profile IDs (anchor + generated).

#### `static getBrowserVersionsMeta()` — line 858
- **Returns:** `{ lastUpdated, chromeMajors, firefoxMajors, edgeMajors }` (defensive shallow copies). Used by the auto-update script to verify a deploy rolled.

### `getFingerprintGenerator(options)` — line 880
- **Returns:** lazy singleton pre-configured for Italian business scraping (Chrome/Firefox/Edge × Windows/macOS × it-IT/en-US × desktop, lines 882–887).

### `export default FingerprintGenerator` — line 893

### Private helpers

#### `_pickNotBrand()` — line 387
Random pick from `SEC_CH_UA_NOT_BRAND_VARIANTS`.

#### `_localeAcceptLanguage(locale)` — line 393
Chrome-style cascade: `it-IT` → `'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7'`; `en-GB` → `'en-GB,en;q=0.9,en-US;q=0.8'`; else `'en-US,en;q=0.9'`.

#### `_firefoxLocaleAcceptLanguage(locale)` — line 414 (**LIB-18 FIX**)
Firefox-style cascade with monotonically decreasing q-values: `it-IT` → `'it-IT,it;q=0.8,en-US;q=0.5,en;q=0.3'`; `en-GB` → `'en-GB,en;q=0.5'`; else `'en-US,en;q=0.5'`.

#### `_buildChromeProfile(major, osCfg, locale)` — line 420
Constructs Chrome UA + headers from `BROWSER_VERSIONS.chrome.majors × CHROME_OS_MATRIX × PROFILE_LOCALES`. `Sec-CH-UA` is `${notBrand}, "Chromium";v="${major}", "Google Chrome";v="${major}"` (line 438).

#### `_buildFirefoxProfile(major, osCfg, locale)` — line 452
Firefox UA via `uaPattern.replace('%V', major.0)`. **Omits all `Sec-CH-*` headers** (correct — Firefox doesn't send them).

#### `_buildEdgeProfile(major, osCfg, locale)` — line 480
Edge UA includes `Edg/${major}.0.0.0` suffix. `Sec-CH-UA` brand is `"Microsoft Edge"` (line 498).

#### `_buildExpandedPool()` — line 517
Builds the R1 pool. Starts from `[...FINGERPRINT_PROFILES]`; iterates Chrome × OS-matrix × locale (line 522), Firefox × matrix × locale (line 532), Edge × Win10/Win11 × `['it-IT','en-US']` only (line 542). Skips ID collisions via `Set`. Returns the array.

## Domain knowledge

### The 10 hand-curated profiles structure
Each anchor is a snapshot of a **real-world browser at a real-world OS/locale**. The fields are not arbitrary — they encode:
1. The exact UA string Chrome/Firefox/Edge ships for that combination (don't invent variants — anti-bot stacks have UA-DB lookup tables).
2. The exact `Sec-CH-UA` brand-string format used at the time (Chrome rotates the Not-A-Brand variant ~quarterly; capturing four historical variants in `SEC_CH_UA_NOT_BRAND_VARIANTS` matches that distribution).
3. Browser-family-specific quirks: Firefox sends `Accept-Encoding: gzip, deflate, br` (no `zstd`); Safari omits `Sec-CH-*` AND `Sec-Fetch-User`; mobile sends `Sec-CH-UA-Mobile: ?1` instead of `?0`.

### Expansion strategy (10 → 50+)
R1 (TIER B) — `_buildExpandedPool()` (line 517) builds Cartesian products:
- **Chrome**: `BROWSER_VERSIONS.chrome.majors` (4) × `CHROME_OS_MATRIX` (4) × `PROFILE_LOCALES` (3) = **48 generated** + 6 Chrome anchors.
- **Firefox**: `firefox.majors` (4) × `FIREFOX_OS_MATRIX` (2) × locales (3) = **24 generated** + 1 anchor.
- **Edge**: `edge.majors` (4) × `EDGE_OS_MATRIX` (2) × 2 locales (it/en) = **16 generated** + 1 anchor.
- Total ≈ **88 profiles** (after de-dup on `id`). Test contract: `getAnchorProfileCount() === 10` and `getProfileCount() > 50`.
- Safari is anchor-only (no `_buildSafariProfile` exists).

### Sec-CH-UA header consistency rules (enforced by `validate()`)
1. **Chrome/Edge family**: UA's `Chrome/N` integer **must equal** `Sec-CH-UA "Chromium";v="N"` integer. Mismatch → anti-bot tell.
2. **Mobile flag**: `fingerprint.mobile === true` ⟺ `Sec-CH-UA-Mobile: ?1`. Cross-fingerprint mismatch is a high-signal detector.
3. **Platform**: `os: 'Windows'` ⟺ `Sec-CH-UA-Platform: "Windows"` (substring check). Same for macOS.
4. **Firefox/Safari**: must **not** ship any `Sec-CH-UA*` headers. Sending them is a "fake Chrome" tell.
5. **Accept-Language cascade**: q-values must be monotonically decreasing (see LIB-18 below).
6. **Accept-Encoding**: Chrome/Edge include `zstd`; Firefox/Safari do not (per anchors).

### LIB-18 (q-value monotonic rule) — `_firefoxLocaleAcceptLanguage` line 414
- **Bug (pre-fix):** the Firefox profile computed Accept-Language as `_localeAcceptLanguage(locale).replace(/0\.9/g, '0.5')`. This substituted **only the first `0.9`** (the primary `it;q=0.9`), leaving downstream q-values intact. For `it-IT` the result was `'it-IT,it;q=0.5,en-US;q=0.8,en;q=0.7'` — the **primary** preference (0.5) was now **lower** than the secondary (0.8).
- **Why it's a tell:** RFC 7231 §5.3.1 makes q-values relative weights; a real Firefox install ships a monotonically decreasing cascade. The inverted cascade was machine-detectable.
- **Fix:** hand-built per-locale strings with proper decreasing cascade, starting from a slightly lower top weight than Chrome (Firefox observed behaviour: top language unweighted, secondaries cascade). Verbatim from line 415: `'it-IT,it;q=0.8,en-US;q=0.5,en;q=0.3'`.

### SEC-12 finite-number guard
**Not present in this module.** The brief lists "SEC-12 finite-number guard" against FingerprintGenerator, but no `Number.isFinite` / `isFinite` / `SEC-12` references exist in this file at the time of mapping. The hardware-randomization values (line 689–690) read from fixed integer literals so a guard would be a no-op; the only place a non-finite could plausibly enter is `_getTimezoneOffset` (line 744), where the `try/catch` already falls back to `-60` on TZ error. Likely the guard lives in a consumer (SessionPool or RequestContext) or was renamed away.

## Cross-module knowledge

### SessionPool integration (`lib/SessionPool.js`)
- **Import:** line 28 — `import { FingerprintGenerator } from './FingerprintGenerator.js';`
- **Construction:** line 109 — `this.fingerprintGenerator = new FingerprintGenerator({ browsers:['Chrome','Firefox','Edge'], operatingSystems:['Windows','macOS'], locales:['it-IT','en-US'], devices:['desktop'] })` — same options as the `getFingerprintGenerator()` default singleton, but instantiated independently per pool.
- **Use:** session creation calls `this.fingerprintGenerator.generate()` (line 189) and stores `session.fingerprint` + `session.headers = fingerprint.headers`. Every outbound fetch from a session uses those headers. Session retirement (`markBad`) discards the fingerprint with it — one block-flagged session → one fingerprint permanently retired.
- The serialization path at lines 687, 741–748 round-trips `fingerprint` through chrome.storage so a SW wake can reconstitute the pool with the same fingerprints (avoiding the "fingerprint reset cliff" called out at line 49).

### NavigationHooks integration
None directly. FingerprintGenerator output flows to NavigationHooks only via the `context.headers` that scraper code passes into `executePreHooks`/`executePostHooks` — see `background/email-scraper-v2.js` lines 1067, 1119.

## Recent fixes referenced
- **R1 (TIER B)** — programmatic pool expansion (10 anchors → ~88 via `BROWSER_VERSIONS × OS × locale`). Lines 346–555.
- **LIB-18** (2026-05-10) — Firefox Accept-Language monotonic q-value cascade. Lines 399–418.
- **SL-007** — browser version maintenance guide banner (lines 25–43). Documentation-only.

# lib/urlNormalizer.js (260 LOC)

> **Role:** SINGLE SOURCE OF TRUTH for the IndexedDB primary key derived from a Google Maps URL. Implements the canonical 3-step pipeline (`normalizeGoogleMapsUrl` → force-https + strip-trailing-slash → `URL.searchParams.delete()` re-serialization) that was previously split between two files and silently dropped enrichments when the steps got out of sync. Also provides website-URL normalization (UTM/tracking-param stripping for the website-enrichment pipeline) and an `isSameGoogleMapsPlace` equality helper. Always returns a non-null string for valid inputs (legacy contract); falls back to a degraded basic-form transform on parse failure rather than returning null.
> **Consumed by:** `lib/db.js` (`saveBusiness`, `getBusiness`, `_normalizeGoogleMapsUrl` delegate), `background/services/area-search.js`, `background/services/enrichment.js` (handleBusinessEnrichment), `lib/ExportAPI.js`, `content/area-search/*` (tile dedup), bulk-import code paths handling the synthetic `import://` protocol.

## Module-level

### Imports
- `logger` from `./utils.js` — used only for `.debug` / `.warn` traces.

### Constants
- None at module level. The tracking-param list lives inline inside `normalizeWebsiteUrl`.

### Module-level state
- None — all functions are pure.

## Public API

### `normalizeGoogleMapsUrl(url)` — line 21
- **Params:** `url: string` (Google Maps place URL, or synthetic `import://` URL).
- **Returns:** `string|null` — canonical URL or `null` for invalid input.
- **Algorithm:**
  1. Type-guard non-strings → null.
  2. **IO7 passthrough:** if URL starts with `import://`, return unchanged.
  3. `new URL(url)`. Require pathname `/maps/place/`.
  4. Extract place identifier via `/\/maps\/place\/([^\/\?#@]+)/`.
  5. **BUG-URL-Idempotency-Cid (D.3 audit, 2026-05-09) + BUG-2 hardening (PR #69, commit `80f3f68`, 2026-05-26):** Look for place CID in TWO equivalent forms and accept either:
     - SERP data-param shape: `/!1s(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)(?=[!&/?#]|$)/`
     - Query-param form this function ITSELF emits as canonical: `/[?&]cid=(0x[0-9a-fA-F]+(?::|%3A)0x[0-9a-fA-F]+)(?=[!&/?#]|$)/i`
     - Capture group normalized `%3A → :` (raw form). The downstream URL parse in `getCanonicalDbKey` re-encodes back to `%3A`.
     - **Why this matters:** pre-fix only `!1s` was matched, so a second call on an already-canonical URL fell through to the placeIdentifier-only fallback and silently DROPPED the cid → produced a different DB key → caused the v9.8.1 80+ enrichments-dropped bug (commit `eb60ab4`).
     - **BUG-2 hardening (3 sub-fixes in one PR):**
       - (a) `[0-9a-fA-Fx]+` → `[0-9a-fA-F]+` — removes literal `x` from hex class (LIB-10 backport from `opportuni-auth.js` commit `ad41f1e`, never propagated here until 2026-05-26).
       - (b) Line-67 second group missed `0x` literal prefix (asymmetric vs line-68) — added for canonical `0xHEX:0xHEX` form.
       - (c) Positive-lookahead `(?=[!&/?#]|$)` requires CID to be terminated by a canonical Maps URL delimiter or end-of-string — rejects greedy-truncated matches (e.g. `0xdeadbeef:0xfooxbar` was being truncated to `0xdeadbeef:0xf`).
     - Returns `https://www.google.com/maps/place/<placeIdentifier>?cid=<placeId>`.
  6. **Fallback (no CID):** `encodeURIComponent(decodeURIComponent(placeIdentifier))` for consistency; return `https://www.google.com/maps/place/<normalizedIdentifier>`.
  7. **Final fallback (no `/maps/place/` regex match):** strip `search`+`hash`, strip trailing slashes, return `https://www.google.com<pathname>`.
- **Throws:** no — `try`/`catch` wraps `new URL`; logs warn and returns null on error.

### `normalizeWebsiteUrl(url)` — line 114
- **Params:** `url: string` — business website URL (raw, may be protocol-less).
- **Returns:** `string|null`.
- **Algorithm:**
  1. Trim; prepend `https://` if no `http(s)?://`.
  2. `new URL(...)`.
  3. Delete tracking params (hardcoded list): `utm_source|utm_medium|utm_campaign|utm_term|utm_content|fbclid|gclid|ref|source|mc_cid|mc_eid|_ga|_gl|hsCtaTracking|hsa_`. Additionally iterate all params and drop any starting with `utm_` or `hsa_`.
  4. Clear `urlObj.hash`.
  5. Lowercase hostname.
  6. Strip trailing slash from pathname (when pathname.length > 1).
  7. Return `urlObj.toString()`.
- Returns null on parse failure.

### `isSameGoogleMapsPlace(url1, url2)` — line 166
- Both URLs normalized via `normalizeGoogleMapsUrl`. Returns `false` if either is null. Else strict equality on canonical strings.

### `getCanonicalDbKey(url)` — line 207
- **Params:** `url: string` (or synthetic `import://`).
- **Returns:** `string` — **NEVER null** (legacy contract: empty input returns input as-is so callers' validation step still sees what they passed).
- **Algorithm — the 3-step canonicalization (the load-bearing contract):**
  - **Step 0:** Falsy/non-string → return as-is. `import://` → return as-is.
  - **Step 1:** `normalizeGoogleMapsUrl(url)` → place-identifier extraction, raw `:` form for cid. May return null → fall back to original `url` as `seed`.
  - **Step 2:** Force `http://` → `https://` (case-insensitive), strip trailing slashes.
  - **Step 3:** `new URL(s)` then call `searchParams.delete('hl'|'authuser'|'biw'|'bih'|'dpr')`. The delete forces re-serialization through `URLSearchParams`, which percent-encodes `:` → `%3A`. Even when none of those params is present, the call still triggers re-serialization. Return `u.toString()`.
- **Idempotent:** calling twice produces the same string (this is what BUG-URL-Idempotency-Cid restored).
- **Degraded fallback:** if `new URL` throws (truly malformed input), log warn and return `String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '')` — preserves "never returns null" contract.
- **CRITICAL** (lines 228–240): comment block explicitly forbids refactoring to `encodeURIComponent`/explicit encoder without (a) full key-migration script, (b) ≥100-URL regression corpus, (c) rollback flag for ≥1 release. The `URL.toString()` byte sequence IS the de-facto canonical contract; thousands of existing IndexedDB rows are keyed on it. Verified stable Chrome 120–136 (audit 2026-05-07).

### `export default` — line 255
- Object exporting all four functions.

## Internal helpers
None — all functions exported.

## Domain-specific knowledge captured

### The 3-step canonicalization (`getCanonicalDbKey`)

This is the load-bearing algorithm. Anything calling `saveBusiness` / `getBusiness` MUST route through here to hit the same key.

```
Step 1: normalizeGoogleMapsUrl(url)
        - parses /maps/place/<identifier>
        - extracts CID from !1s OR ?cid= (idempotent — D.3 fix)
        - emits: https://www.google.com/maps/place/<id>?cid=0xABC:0xDEF
                 (raw `:` form, NOT yet percent-encoded)

Step 2: regex-only normalization
        - /^http:\/\//i → 'https://'
        - /\/+$/        → ''

Step 3: structural re-serialization via URL API
        - new URL(s)
        - searchParams.delete(hl|authuser|biw|bih|dpr)
        - u.toString()
        → URLSearchParams percent-encodes `:` → `%3A`
        → Final canonical form is the byte sequence URL.toString() emits
```

Both Step 1 idempotence (matching `cid=` form on a second pass) and Step 3 forced-re-serialization are required for `getCanonicalDbKey(getCanonicalDbKey(url)) === getCanonicalDbKey(url)`.

### Why this module exists (history)
Pre-9.10 the pipeline lived as TWO functions (`normalizeGoogleMapsUrl` here + `db._normalizeGoogleMapsUrl`), with `handleBusinessEnrichment` manually replicating both. v9.8.1 (commit `eb60ab4`) forgot step 3 in one path → DB key mismatch → 80+ enrichments silently dropped. The D.3 audit (2026-05-09) found a similar second-call class of bugs where the cid was dropped on re-canonicalization because the regex only matched `!1s` and not `cid=`. `getCanonicalDbKey` collapses everything into one helper enforcing the contract.

### Synthetic `import://` protocol
IO7 bulk-import URL prefix. Skipped by both `normalizeGoogleMapsUrl` and `getCanonicalDbKey` — bulk-imported businesses use this synthetic key directly without canonicalization.

### Website tracking parameters dropped (`normalizeWebsiteUrl`)
- Marketing: `utm_*` (any), `fbclid`, `gclid`, `ref`, `source`, `mc_cid`, `mc_eid`
- Analytics: `_ga`, `_gl`
- HubSpot: `hsCtaTracking`, `hsa_*`

## Recent fixes referenced
- **AUDIT FIX #6 / MEDIUM FIX #8** — original normalization; returns null on invalid (was previously returning original URL).
- **IO7** — `import://` synthetic protocol passthrough.
- **v9.10 (2026-05-07)** — `getCanonicalDbKey` introduced as single source of truth.
- **v9.8.1 (commit `eb60ab4`)** — silent enrichment-drop bug from step-3 omission; root cause for `getCanonicalDbKey`.
- **BUG-URL-Idempotency-Cid (D.3 audit, 2026-05-09)** — idempotence fix: regex now matches BOTH `!1s` and `?cid=` (incl. `%3A`-encoded colon).

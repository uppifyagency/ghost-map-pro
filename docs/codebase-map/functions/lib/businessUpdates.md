# lib/businessUpdates.js (~175 LOC) (NEW — PIVA-01 2026-06-09; BUG-3 2026-07-07; BUG-7 2026-07-07)

> **Role:** Pure-function builder of the DB `updates` patch for an email-scrape result. Centralizes the rule that distinguishes **per-scrape** fields (rewritten every run) from **accumulative enrichment** fields (written ONLY when found this run). This guard exists because `updateBusiness()` in `lib/db.js` performs a full `put` — not a hole-filling merge — so any key present in `updates` overwrites the stored value. Emitting empty P.IVA / codice fiscale / social keys on a failed or empty re-scrape would erase enrichment saved by a previous run. Since BUG-3 it also owns the null-safe social merge semantics (`mergeSocialLinks`) used by the intra-job accumulator in `background/email-scraper-v2.js`. Since BUG-7 it is ALSO the single source of truth for the invalid-URL skip marker (`SKIPPED_INVALID_URL` + `buildInvalidUrlSkipUpdate()`), so the producer, the retry-set filter and the export status derivation all key off one constant.
> **Consumed by:** `background/email-scraper-v2.js` (`scrapeEmailForBusiness`) at BOTH save sites — the speculative early-exit save (~line 1574) and the final save (~line 2010) — and at the three social capture sites (homepage, page loop, tab fallback) via `mergeSocialLinks`. **BUG-7:** `background/index.js` (`addJobsInBatches` skip loop uses `buildInvalidUrlSkipUpdate()`; `getFailedBusinessesFromDB` filters on `SKIPPED_INVALID_URL`) and `background/data-exporter.js` (`deriveScrapeStatus` imports `SKIPPED_INVALID_URL`).

## Module-level

### Imports
None — fully self-contained.

### Constants
None.

### Module-level state
None — pure functions, no side effects.

## Public API

### `buildBusinessUpdates({ emailList, socialLinks, italianTaxCodes, scrapedFrom, lastError = null, existingSocial, existingPartitaIva } = {})` — line 42
> **BUG-4 #4.3 / BUG-3 #3.1 / BUG-8 (2026-07-07):** the three `background/email-scraper-v2.js` save sites now call this via the FUNCTION form `updateBusinessMerge(key, (current) => buildBusinessUpdates({ … existingSocial: current?.social, existingPartitaIva: current?.partitaIva }), business)` — `existingSocial`/`existingPartitaIva` are read from the CURRENT record INSIDE the merge tx, not the stale job-start snapshot, so a concurrently-written social platform is never dropped. `italianTaxCodes` also carries `partitaIvaRaw` (BUG-8 #8.1): the rejected checksum-invalid candidate is written to `partitaIvaRaw` when no valid P.IVA is found this run — but SUPPRESSED when `existingPartitaIva` is already valid (BUG-8 P2, avoids polluting export col 54).
- **Params:**
  - `emailList: string[]` — normalized emails found this run (non-array coerced to `[]`).
  - `socialLinks?: object` — `{ platform: url|url[] }` map; may be `{}` OR the parser's 6-key null-filled shape (see BUG-3 note).
  - `italianTaxCodes?: object` — `{ partitaIva, codiceFiscale }`; either may be `null`.
  - `scrapedFrom?: string` — page the result came from; falsy → `'failed'`.
  - `lastError?: Error` — last error; recorded only when this run produced NO email.
  - `existingSocial?: object` — the stored business's current `social` map (BUG-3); its non-null keys are preserved UNDER the values found this run when `updates.social` is emitted.
- **Returns:** `object` — an `updates` patch safe to spread over the stored business (`{ ...business, ...updates }`).
- **Algorithm:**
  1. Coerce `emailList` to an array; build the base patch with the **per-scrape** fields written EVERY run: `email` (comma-joined emails or `''`), `emailScraped: true`, `scrapedAt: Date.now()`, `scrapedFrom` (or `'failed'`).
  2. **Accumulative enrichment, conditional:** add `partitaIva` only if `italianTaxCodes.partitaIva` is truthy; add `codiceFiscale` only if `italianTaxCodes.codiceFiscale` is truthy. For social (BUG-3): compute `foundSocial = pickFoundSocial(socialLinks)` (drops `null`/`undefined`/`''`/`[]` values); emit `social` ONLY if at least one platform was actually found, and emit it as `mergeSocialMaps(existingSocial, socialLinks)` (**W1**, ATP 2026-07-17 — was `{ ...pickFoundSocial(existingSocial), ...foundSocial }`). An all-null or empty scrape emits no `social` key at all.
  - **W1 (ATP 2026-07-17) — `mergeSocialMaps(base, incoming)` SSOT:** the pre-fix REPLACE-per-platform spread dropped a previously-acquired URL when a later run re-found only a SUBSET of a multi-link (array) platform (`instagram:[home,contact]` → re-scrape `[home]` → `contact` lost). Reconciled merge, per platform: single-sided → preserved verbatim; both-sided scalar-vs-scalar → **found wins** (preserves the pinned BUG-3.5 invariant "latest scrape authoritative"); both-sided where EITHER is an array → **UNION** (found URLs first, then existing extras, deduped; collapses to a scalar when 1 URL). `mergeSocialLinks` (intra-job accumulator) now delegates to the same SSOT. Test: `tests/run-atp-low-lc1-w1-w2-br4-node.mjs`.
  3. **Error recording:** if `email === ''` (no email found) AND `lastError`, add `scrapeError: lastError.message`.
  4. **Error clearing (FORENSIC-2026-06-10 Fase 0 / RES-2):** if `email !== ''` (success), add `scrapeError: null` — the full `put` must explicitly overwrite a stale error from a previous failed run, or `getFailedBusinesses()` (truthiness filter) re-lists the business in "Retry Failed" forever.
  5. Return `updates`.
- **Notes:**
  - **KEY INVARIANT:** `partitaIva` / `codiceFiscale` / `social` are accumulative — written ONLY when found this run; `email` / `emailScraped` / `scrapedAt` / `scrapedFrom` represent the current scrape truth and are written every run.
  - **BUG-3 (2026-07-07):** the original PIVA-01 guard `Object.keys(socialLinks).length > 0` was vacuous — `offscreen/parser.js#extractSocialLinks()` ALWAYS returns a 6-key object (facebook/instagram/twitter/linkedin/youtube/tiktok) with `null` for platforms it did not find, so every successful re-scrape of a site without socials wrote `social = {facebook: null, …}` and the full put erased socials acquired by previous runs. Now only FOUND values count, and found values are merged per-key with `existingSocial` so platforms found by previous runs but not this one survive. Side benefit: legacy null-pollution in `existingSocial` (from pre-fix runs) is scrubbed on the next social-bearing save; legacy extra platforms (e.g. `pinterest`) with real values are preserved.
  - The dominant clobber trigger is the **"Retry Failed"** button, whose targets are exactly the businesses that carry a P.IVA in the footer but no email — a re-scrape that again finds no email (and may early-exit before the P.IVA-bearing page) must NOT overwrite the previously-extracted P.IVA with `null`.
  - `scrapeError` on success is emitted as an **explicit `null`** (RES-2, 2026-06-11). Pre-fix it was omitted, on the wrong assumption that omission "dropped" the prior error — with a full `put` of `{ ...business, ...updates }` omission PRESERVES the stale value instead. On a failed run with no `lastError` the key is still omitted on purpose: the business is still failed and the previous diagnosis is kept.
  - `existingSocial` is read from the caller's in-memory snapshot (`business.social`); staleness of that snapshot under concurrent writers is BUG-4, out of this module's scope.

### `mergeSocialLinks(base, incoming)` — line 123 (NEW — BUG-3)
- **Params:** `base?: object`, `incoming?: object` — platform → url|url[] maps, any producer shape (sparse, `{}`, null-filled, `null`/`undefined`).
- **Returns:** `object` — sparse merged map: `{ ...pickFoundSocial(base), ...pickFoundSocial(incoming) }`. Incoming FOUND values win per-key; null/empty keys never overwrite; never contains null keys.
- **Role:** null-safe intra-job accumulator for `background/email-scraper-v2.js` — replaces the raw `{ ...socialLinks, ...tabResult.socialLinks }` spread and the plain overwrites at the homepage/page-loop capture sites, which let a page without socials wipe values captured earlier in the same job.

### `SKIPPED_INVALID_URL` (const `'skipped_invalid_url'`) — NEW BUG-7
- **Role:** single source of truth for the marker flagging a business whose website was SKIPPED for email scraping because its URL is structurally un-scrapable (social/marketplace domain, no host dot, non-http; see `email-scraper-v2.isValidScrapableUrl`). The literal was previously duplicated across the producer (`index.js addJobsInBatches`), the retry-set filter (`getFailedBusinessesFromDB`) and — since BUG-7 — the export status derivation (`data-exporter.deriveScrapeStatus`). A typo in any copy would silently break the honesty invariant (export falls back to `'no_email'`), so it is centralized here.

### `buildInvalidUrlSkipUpdate()` — NEW BUG-7
- **Params:** none.
- **Returns:** `{ emailScraped: true, scrapedFrom: SKIPPED_INVALID_URL, scrapedAt: Date.now() }`.
- **Role:** build the DB patch marking a business as skipped for an un-scrapable URL. This is NOT a scrape outcome (the site is never fetched), so the record must be distinguishable from a real success and from a genuine `no_email`. Invariants: `emailScraped:true` → row leaves `getBusinessesForEmailScraping`'s `website && !emailScraped` candidate set → no infinite retry loop; `scrapedFrom:SKIPPED_INVALID_URL` → explicit reason the export surfaces and `getFailedBusinessesFromDB` uses to keep the row out of the retry count; `scrapedAt:Date.now()` → stamps the instant the row was processed/skipped so the "Scraped At" CSV column stops being permanently empty. Consumed by `index.js addJobsInBatches` via `updateBusinessMerge(url, buildInvalidUrlSkipUpdate(), business)`.

### `CIRCUIT_OPEN_ERROR` (const `'CIRCUIT_OPEN'`) / `CIRCUIT_OPEN_MARKER` (const `'circuit_open'`) — NEW S8 (2026-08-18)
- SSOT for the circuit-open outcome. `CIRCUIT_OPEN_ERROR` is the message of the retry-eligible error thrown by `background/email-scraper-v2.js`'s breaker gate (matched by `background/index.js onJobFailed`); `CIRCUIT_OPEN_MARKER` is the `scrapedFrom`/`scrapeError` value stamped on the row when retries run out.

### `buildCircuitOpenFailureUpdate()` — NEW S8 (2026-08-18)
- **Returns:** `{ emailScraped: true, scrapedFrom: CIRCUIT_OPEN_MARKER, scrapeError: CIRCUIT_OPEN_MARKER, scrapedAt: Date.now() }`.
- **Role:** DB patch marking a business whose email-scrape job exhausted ALL retries because the domain circuit breaker stayed open through every attempt. Pre-fix the circuit-open path returned `{skipped:true}` that the JobQueue counted SUCCESS — row untouched, business silently never enriched in the run. Invariants: `emailScraped:true` → out of the automatic candidate set (no loop on a gated domain); `scrapeError:'circuit_open'` → export shows the honest `scrape_failed` and the row stays in the "Retry Failed" set (user can retry after the breaker closes); deliberately NO `email:''` key — applied via `updateBusinessMerge`, prior enrichment preserved. Consumed by `background/index.js` `jobQueue.onJobFailed`.

### `export default { buildBusinessUpdates, mergeSocialLinks, buildInvalidUrlSkipUpdate, SKIPPED_INVALID_URL, buildCircuitOpenFailureUpdate, CIRCUIT_OPEN_ERROR, CIRCUIT_OPEN_MARKER }`

## Internal helpers

### `pickFoundSocial(social)` — line 96 (NEW — BUG-3)
- Returns a sparse copy with only FOUND values. A value counts as found when it is non-`null`/`undefined`, not `''`, and not `[]` (multi-link platforms come back as arrays, BLOCK-9/MED-011). Non-object / array / falsy inputs → `{}`.

## Tests
- `tests/run-skipped-invalid-url-bug7-node.mjs` — BUG-7 pin: `buildInvalidUrlSkipUpdate()` stamps `emailScraped:true` + `scrapedFrom:SKIPPED_INVALID_URL` + a finite `scrapedAt`; end-to-end via REAL `generateCSV` + `deriveScrapeStatus` the skipped row exports status `skipped_invalid_url` (never the `no_email` lie / `success`) with a populated "Scraped At"; distinguishable from a real success and a genuine `no_email`; a usable email still wins (BUG-5 invariant); and via REAL `db.getBusinessesForEmailScraping` (fake IndexedDB with working cursor) the skipped row is excluded from the scraping queue while a pending valid-URL row is a candidate.
- `tests/run-business-updates-piva01-node.mjs` — REAL module behavior: per-scrape fields always present; enrichment keys omitted on empty/null inputs (clobber-prevention) and present when found; `scrapeError` set on no-email + `lastError`, **explicit `null` on success** (RES-2).
- `tests/run-business-updates-social-bug3-node.mjs` — BUG-3 pin: parser all-null social object emits no `social` key (full-put preserves stored social); 1-found-of-6 merges per-key with `existingSocial` (no null keys leak); record without `social` field; legacy extra/polluted keys; array values; `mergeSocialLinks` accumulator semantics; source pin that email-scraper-v2 uses `mergeSocialLinks` at ≥3 capture sites and passes `existingSocial: business.social` at both save sites.
- `tests/run-forensic-phase0-residuals-node.mjs` — RES-2 end-to-end pin: stale `scrapeError` cleared by the merged full put, `getFailedBusinesses` filter replica no longer re-lists; failure paths unchanged (PIVA-01 interplay verified).
- `tests/probe_audit.mjs` — references this module as part of the PIVA-01 audit probe.
- `tests/run-s8-circuit-open-retry-node.mjs` — S8 pin (Test 5): `buildCircuitOpenFailureUpdate()` stamps `emailScraped:true` + `scrapedFrom`/`scrapeError:'circuit_open'` + finite `scrapedAt`, no `email` key; `deriveScrapeStatus` surfaces `scrape_failed`; static pin that `index.js onJobFailed` applies the patch.

## Recent fixes referenced
- **PIVA-01** (2026-06-09) — NEW module. Split per-scrape vs accumulative-enrichment fields so a failed/empty re-scrape can't clobber prior `partitaIva` / `codiceFiscale` / `social` via `updateBusiness`'s full `put`. Extracted from the two inline save sites in `background/email-scraper-v2.js`.
- **RES-2 / FORENSIC-2026-06-10 Fase 0** (2026-06-11) — clear stale `scrapeError` on success via explicit `null` (full-put semantics); fixes infinite re-listing in "Retry Failed".
- **BUG-3** (2026-07-07) — social null-clobbering closed: only found values count for the `social` guard; `updates.social` merged per-key with `existingSocial`; new `mergeSocialLinks` export powers the null-safe intra-job accumulation in `background/email-scraper-v2.js`. Same data-loss class PIVA-01 closed for P.IVA/C.F., which the parser's always-6-keys shape had silently reopened for social.
- **BUG-7** (2026-07-07) — invalid-URL skip = permanent masked empty closed: new `SKIPPED_INVALID_URL` constant + `buildInvalidUrlSkipUpdate()` builder centralize the skip marker and add the previously-missing `scrapedAt`. Pre-fix the skip patch (in `index.js`) set `{emailScraped:true, scrapedFrom:'skipped_invalid_url'}` with NO timestamp and nothing the export understood, so `deriveScrapeStatus` returned the lie `'no_email'` (implying we fetched the site) and "Scraped At" stayed empty. The builder makes the marker honest and the constant removes magic-string drift risk across producer/retry-filter/export.
- **S8** (2026-08-18) — circuit_open silent-success closed: new `CIRCUIT_OPEN_ERROR`/`CIRCUIT_OPEN_MARKER` constants + `buildCircuitOpenFailureUpdate()`. The email-scraper's breaker gate now throws a retry-eligible `CIRCUIT_OPEN` error (instead of a `{skipped:true}` return the JobQueue counted SUCCESS); when retries run out because the breaker never closed, `index.js onJobFailed` marks the row with this patch — visible `scrape_failed` in the export, listed in "Retry Failed", out of the automatic candidate set.

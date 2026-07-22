# background/data-exporter.js (573 LOC)

> **Role:** Generates the user-facing export artifacts from the IndexedDB business store: a CSV with 57 columns (core + R-DETAIL + R-STATE-FULL + `Comune` + `Address (Formatted)` + area-search `Distance From Center (km)` / `Out Of Radius` + **BUG-8 `Partita IVA (Raw/Unvalidated)`** + **W2 `Order Online URL` / `Order Online Source` / `Credit Cards`**), a deduplicated Markdown email list, and a deduplicated URL list. Owns the column ordering contract (downstream consumers index by position — comment line 234), the email-cleaning rules (shared between CSV and Markdown), and the Italian-aware Phone / Partita IVA / Codice Fiscale formatting. Formula-injection prevention is **delegated** to `lib/utils.js#escapeCsv` (HIGH FIX #7, M6-SEC1).
> **Loaded by:** `background/index.js` lines 50–54 (`exportData`, `exportEmailsMarkdown`, `exportUrls` imported and rewrapped at index.js lines 2111, 2118, 2125).
> **Singleton/stateful?** no — pure functions over `getBusinesses()`. No module-level mutable state.

## Module-level
### Imports
- `getBusinesses` from `../lib/db.js` (line 12) — full table read.
- `escapeCsv` from `../lib/utils.js` (line 13) — the formula-injection-safe escaper.
- `logger` from `../lib/utils.js` (line 14).
- `normalizePhone`, `formatPhoneForCsv`, `formatPartitaIvaForCsv` from `../lib/phone-normalizer.js` (line 15). **`normalizePhone` is imported but not referenced in this file** (see Flags).
- `CONFIG` from `../lib/config.js` (line 16).
- `haversineDistance` from `../lib/geo-grid.js` (line 17) — canonical great-circle helper reused by `radiusColumns` for the area-search distance columns (no duplicate implementation, per BG-13/OF-1 anti-duplication stance).
- `SKIPPED_INVALID_URL` from `../lib/businessUpdates.js` (**BUG-7, 2026-07-07**) — the shared invalid-URL skip marker; `deriveScrapeStatus` keys off the same constant the producer (`index.js`) stamps, so the export status stays honest without a magic-string copy. `businessUpdates.js` is zero-dependency, so this adds no import cycle.

### Constants
- `getEmailBlacklist` (line 19) is a thin arrow accessor returning `CONFIG.extraction.email.blacklist` — the single source of truth (BLOCK-M1 fix), used by both `cleanEmailsForCsv` and `exportEmailsMarkdown`.
- `DISCARD_OUT_OF_RADIUS` (module-level `const`, default **`true`**) — gates the Root Cause B hard-discard in `generateCSV`. When ON, provably out-of-radius rows are dropped from the CSV; flip to `false` to restore the legacy mark-but-keep behavior. Immutable constant, not runtime-mutable state.

### Module-level state
None.

### Side effects at load time
None. Pure module: only imports and function declarations.

## Public API

### `exportData()` — line 30
- exported async, no params. Returns `Promise<{status:'no_data'|'success'|'error', csv?:string, count?:number, discarded?:number, error?:string}>`.
- Calls `getBusinesses()`, then `generateCSV(businesses)`. Logs failures via `logger.error` and returns `{status:'error', error: message}` rather than throwing.
- **BUG-6 (2026-07-07):** `count` is now the **POST-filter** row total (`selectExportRows(businesses).emitted.length`) — the rows actually written to the CSV — not the pre-filter `businesses.length`. It also returns `discarded` (rows dropped for being out-of-radius). Previously `count = businesses.length` over-reported whenever `DISCARD_OUT_OF_RADIUS` dropped rows, and the user was never told any rows were removed; the toast in `ui/sidepanel.js` consumes both fields. `count` is sourced from the same `selectExportRows` partition `generateCSV` uses, so it can never drift from the file.
- Called by: `background/index.js` line ~2111 wrapper.

### `selectExportRows(businesses)` — line ~274 (**exported** since BUG-6, 2026-07-07)
- exported sync. Param: `businesses: Array<object>`. Returns `{ emitted: Array<object>, discarded: number }`.
- Single source of truth for the out-of-radius partition: `emitted` = rows that survive the discard filter (`DISCARD_OUT_OF_RADIUS ? list.filter(b => !isOutOfRadius(b)) : list`), `discarded` = `list.length - emitted.length`. Guards a non-array input to `[]`.
- Consumed by **both** `generateCSV` (row emission) and `exportData` (truthful `count` + `discarded`) so the reported count and the file contents share one filter and cannot diverge.
- **CF4/P7 guard preserved:** relies on `isOutOfRadius`, which returns `false` for any row missing finite coords / center / radius — so coord-less and non-area-search rows are always emitted and never counted as discarded.
- Tested by `tests/run-out-of-radius-count-bug6-node.mjs`.

### `deriveScrapeStatus(business, cleanedEmail)` — line ~145 (**exported** since BUG-5, 2026-07-07; **BUG-7** 2026-07-07)
- exported sync. Params: `business: {emailScraped?, scrapeError?, scrapedFrom?}`, `cleanedEmail: string` (the result of `cleanEmailsForCsv(business.email)`). Returns `'pending'|'success'|'skipped_invalid_url'|'scrape_failed'|'no_email'`.
- Single source of the `Scrape Status` cell, keyed off the POST-clean email so the status can never disagree with the Email cell. Evaluated in order:
  - `pending` — `!emailScraped` (not scraped yet).
  - `success` — `cleanedEmail` non-empty (a usable email survived the blacklist/garbage filter and is shown). Checked BEFORE the skip marker, so a usable email in the cell always wins (BUG-5 invariant preserved even for a row that also carries the skip marker).
  - `skipped_invalid_url` — **BUG-7:** `scrapedFrom === SKIPPED_INVALID_URL` and no usable email. The website was NEVER fetched (structurally un-scrapable URL); distinct from `no_email` (we DID scrape, found none) and `scrape_failed` (we tried and errored). Pre-fix this row returned the LIE `no_email`.
  - `scrape_failed` — scraped, no usable email, and `scrapeError` set (recorded by `buildBusinessUpdates` only when the raw email was empty).
  - `no_email` — scraped, no usable email, no error: the site had none OR everything found was blacklisted; either way the Email cell is empty, so this is truthful.
- Consumed by `generateCSV` (row map). Tested by `tests/run-scrape-status-bug5-node.mjs` and `tests/run-skipped-invalid-url-bug7-node.mjs` (behaviorally, through `generateCSV`).

### `generateCSV(businesses)` — line 232
- exported sync. Param: `businesses: Array<{title?, category?, phone?, website?, email?, rating?, reviews?, address?, social?:{facebook?,instagram?,twitter?,linkedin?}, googleMapsUrl, scrapedAt?, …}>` (full schema in JSDoc at lines 50).
- Returns: `string` — CRLF-free CSV with a header row plus one row per **emitted** business.
- The **header row** is hand-defined inline (lines 233–294). Comment at line 234 makes the contract explicit: **"DO NOT REORDER, downstream consumers depend on column index"**.
- **Out-of-radius discard (Root Cause B, 2026-05-28; refactored BUG-6, 2026-07-07):** before the row map, when `DISCARD_OUT_OF_RADIUS` is ON, the emitted set is computed via `selectExportRows(businesses).emitted` (the shared partition helper — was an inline `businesses.filter(b => !isOutOfRadius(b))` pre-BUG-6), dropping rows that are provably outside the stamped search radius. **CF4 guard:** `isOutOfRadius` returns `false` for any row missing finite `searchCenterLat`/`searchCenterLon`/`searchRadiusKm`/`latitude`/`longitude` — so coord-less rows (~81% of exports) and non-area-search rows are never dropped. The `Distance From Center (km)` / `Out Of Radius` annotation columns are still emitted for the surviving rows. Tested by `tests/run-export-radius-discard-node.mjs`.

**Full column list (in order):**
| # | Header | Source |
|---|---|---|
| 1 | `Title` | `b.title` via `escapeCsv` |
| 2 | `Category` | `b.category` via `escapeCsv` |
| 3 | `Phone` | `formatPhoneForCsv(b.phone)` — Italian-aware normalize+format |
| 4 | `Website` | `b.website` via `escapeCsv` |
| 5 | `Email` | `cleanEmailsForCsv(b.email)` computed once per row into `cleanedEmail`, then `escapeCsv` |
| 6 | `Scrape Status` | `deriveScrapeStatus(b, cleanedEmail)` → `'pending'`/`'success'`/`'skipped_invalid_url'`/`'scrape_failed'`/`'no_email'`. **BUG-5 (2026-07-07):** derived from the **POST-clean** `cleanedEmail` (the same value shown in the Email cell), NOT the raw `b.email`. Pre-fix ternary `emailScraped ? (email ? 'success':'no_email') : 'pending'` read raw email → a record whose only email was blacklisted showed an empty Email cell but `success`. **BUG-7 (2026-07-07):** a row skipped for an un-scrapable URL (`scrapedFrom === SKIPPED_INVALID_URL`) now exports the distinct `skipped_invalid_url` instead of the `no_email` lie. |
| 7 | `Partita IVA` | `formatPartitaIvaForCsv(b.partitaIva)` — Italian B2B |
| 8 | `Codice Fiscale` | `formatPartitaIvaForCsv(b.codiceFiscale)` — Italian B2B, same formatter |
| 9 | `Opening Hours` | `b.openingHours` via `escapeCsv` (legacy DOM hours snippet). The DEBT-CSV-1 `hoursRaw` fallback was **ROLLED BACK same day**: first real export showed hoursRaw is a raw 1000-char JSPB slice (PROVISIONAL telemetry input, not user-grade). |
| 10 | `Rating` | `escapeCsv(b.rating \|\| '')` — **F8-b (2026-07-07):** now escaped at the CSV mouth (was raw). escapeCsv is a no-op on a valid number (`String(4.7)==="4.7"`, no dangerous prefix/comma) so numeric output is byte-identical; a legacy/forged string ("4,4" / "=cmd") can no longer column-shift or inject. ⚠️ RATING-LOCALE-1 (open): Italian comma decimals truncated somewhere upstream → integer ratings. |
| 11 | `Reviews` | `escapeCsv(b.reviews \|\| '')` — **F8-b (2026-07-07):** now escaped (was raw). The DEBT-CSV-1 `reviewCount` fallback was **ROLLED BACK** (DF-PARSE-1: detail-fetcher anchor regex mis-parses — review counts equal to digits in business names). Both detail fields still reach DB + JSON export. |
| 12 | `Address` | `escapeCsv` |
| 13–16 | `Facebook`, `Instagram`, `Twitter`, `LinkedIn` | `b.social?.{facebook,instagram,twitter,linkedin}` via `escapeCsv` |
| 17 | `Google Maps URL` | `escapeCsv` |
| 18 | `Scraped At` | `new Date(b.scrapedAt).toISOString()` |
| 19–24 | R-DETAIL block: `Place ID`, `Description`, `Claim Status`, `Last Updated By Owner`, `Review Distribution`, `Review Themes` | last two via `serializeReviewDistribution` / `serializeReviewThemes` |
| 25 | `Knowledge Graph ID` | R-STATE-FULL identity |
| 26–34 | `Latitude`, `Longitude`, `Postcode`, `Comune`, `Province`, `Address (Formatted)`, `Country Code`, `Timezone`, `Admin Regions` | `serializeCoordinate(b.latitude/longitude)`, `escapeCsv(b.city)` (**`Comune` inserted after `Postcode` 2026-05-28**, `inner[166]`), `escapeCsv(b.addressFormatted)` (**`Address (Formatted)` inserted after `Province` 2026-05-28**, `inner[39]` — Google-normalized full address), both carried through via the observer R-STATE merge; `serializeAdminRegions(b.adminRegions)` |
| 35–37 | `Category Names`, `Category Codes`, `Search Result Type` | `serializeCategoryNames`, `serializeCategoryCodes` |
| 38–39 | `Price Range`, `Price Histogram` | `serializePriceHistogram` |
| 40–42 | `Open Status (Short)`, `Open Status (Full)`, `Hours Weekly` | `serializeHoursWeekly` |
| 43–45 | `Reservation URL`, `Reservation Domain`, `Primary Photo URL` | direct escape |
| 46–48 | `Owner Name`, `Owner ID`, `Owner Photo URL` | direct escape — **`ownerPhotoUrl` now populated by observer merge (2026-05-28); was a dead column** |
| 49–51 | `Review Snippet`, `Service Options`, `Website Domain` | middle uses `serializeServiceOptions`; **`Website Domain` now populated by observer merge (2026-05-28); was a dead column** |
| 52–53 | `Distance From Center (km)`, `Out Of Radius` | `radiusColumns(b)` — **area-search radius columns added 2026-05-28**. Both blank unless the row carries `searchCenterLat`/`searchCenterLon`/`searchRadiusKm` (stamped at scrape time by `area-search.js`) AND its own `latitude`/`longitude`. Distance = `haversineDistance(center, business)`; flag = `'Yes'` when `> searchRadiusKm`, else `'No'`. Surfaces the out-of-radius bug (Google returns results outside the searched viewport for sparse categories). |
| 54 | `Partita IVA (Raw/Unvalidated)` | `escapeCsv(b.partitaIvaRaw \|\| '')` — **BUG-8 (2026-07-07), appended at END** (was last until W2). Surfaces the raw P.IVA that `sanitizeBusinessData` (`lib/sanitize.js:280-289`) moved off `partitaIva` and onto `partitaIvaRaw` when the Italian checksum FAILED (col 7 only ever holds a checksum-valid value). Previously `partitaIvaRaw` was in no column, so a checksum false negative (OCR/typo on a real P.IVA, or a foreign-format VAT) emptied col 7 with no trace — silent data loss. Only populated on checksum failure, so a validated row leaves this cell empty; validated (col 7, wrapped by `formatPartitaIvaForCsv`) vs. unvalidated (this col, `escapeCsv`) stay strictly distinguishable. Uses `escapeCsv` — NOT `formatPartitaIvaForCsv` — because the raw is untrusted free text (its `="…"` wrapper doesn't double internal quotes and would column-shift on a raw containing `"`); `escapeCsv` is the same formula-injection-safe path as every other free-text column. Tested by `tests/run-piva-raw-export-bug8-node.mjs`. |
| 55–57 | `Order Online URL`, `Order Online Source`, `Credit Cards` | **W2 (gosom-hardening 2026-07-22), appended at END (append-only → cols 1–54 keep their indices)**. Sourced from the SEARCH-LIST state: `orderOnlineUrl`/`orderOnlineSource` from `inner[75]` (type===4 action entry) and `creditCards` from the `inner[100]` payments category — all via `content/gmb/maps-state-watcher.js` `extractOrderOnline`/`extractCreditCards`, carried through the observer state-merge whitelist (`observer.js:1191+`). `escapeCsv(b.orderOnlineUrl \|\| '')`, `escapeCsv(b.orderOnlineSource \|\| '')`, `escapeCsv(serializeCreditCards(b.creditCards))`. `serializeCreditCards` joins the accepted-payment names with `'; '` into a SINGLE escaped cell — an embedded comma/quote/formula-prefix can never shift columns (formula injection delegated to `escapeCsv` like every other free-text cell). JSON export (`lib/ExportAPI.js` `exportAsJSON`, spreads `{...b}`) carries the raw fields automatically. Tested by `tests/run-w2-order-online-creditcards-node.mjs`. |

**Total: 57 columns** (`headers.join(',')` is what becomes the literal first CSV line). Final assembly: `[headerRow, ...dataRows].join('\n')` — note newline only (no `\r\n`), consistent with `escapeCsv` stripping `\r\n` from each field at `utils.js:449`.

### `exportEmailsMarkdown()` — line 374
- exported async, no params. Returns `Promise<{status:'no_data'|'no_emails'|'success', markdown?:string, count?:number}>`.
- Builds a `Set<string>` from every business's `b.email`, **applying the same `cleanEmailsForCsv` filter** (lines 397–410) to guarantee Markdown output matches CSV exactly. Pre-fix (annotated 18 Dec 2025, lines 388–396) Markdown had its own laxer cleaner and surfaced strings like `info@domain.comwww.website.com`.
- Lower-cases each address before adding to the set (line 407) → dedup is case-insensitive.
- Output: sorted alphabetically, one address per line (line 420).
- Called by: `background/index.js` line ~2118 wrapper.

### `exportUrls()` — line 440
- exported async, no params. Returns `Promise<{status:'no_data'|'success', urls?:string, count?:number}>`.
- Builds a `Set<string>` from every business's `b.website`. **No normalization, no case folding** — uses the website string as-stored. Sorted alphabetically, one URL per line.
- Called by: `background/index.js` line ~2125 wrapper.

## Internal helpers

### `getEmailBlacklist()` — line 19 (private arrow)
- Returns `CONFIG.extraction.email.blacklist`. Indirection added by BLOCK-M1 to centralize the blacklist.

### `cleanEmailsForCsv(rawEmails)` — line 63 (**exported** since EXP-02, 2026-06-09)
- Splits on `,` or `;`, lowercases each candidate, drops:
  1. Empties / strings missing `@` (line 76).
  2. Strings with empty local-part or domain (line 81).
  3. Domains matching any entry in `getEmailBlacklist()` by **suffix-match** — `domain === d || domain.endsWith('.' + d)` (line 89). **EXP-02 (2026-06-09):** changed from the prior **substring** form (`domain.includes(d) || domain === d`), which wrongly dropped legitimate addresses whose domain merely *contains* a blacklist entry (e.g. `negoziowix.com` vs `wix.co`, `ecotest.com` vs `test.co`, `subdomain.com` vs `domain.co`). Those rows lived in the DB but vanished silently from CSV/Markdown exports. The suffix form now matches `offscreen/parser.js` and `background/index.js` exactly. Still catches tracking-noise like Sentry/Wixpress.
  4. **UUID/hash-like local parts** — `length >= 20 && /^[a-f0-9]+$/` (line 92).
  5. Truncated local parts `< 2` chars (line 95).
  6. Generic test patterns `user@domain.com` and `abc@xxx.com` (line 98).
- Returns a comma-joined cleaned string (note: emails kept in **original case** at line 100, only the comparison is lowercased).
- Used by both `generateCSV` (line 356) and `exportEmailsMarkdown` (line 458) — single source of truth. Now also part of the module's **public API** (exported), enabling direct unit testing of the blacklist/cleaning rules.

### Serializers (private)
All take a structured field and produce a `|`-separated string (because `,` and `;` collide with CSV delimiters in some locales):
- `serializeReviewThemes(themes)` — line 109. `Array<{theme, count}>` → `"theme: count | theme: count | …"`. Filters out malformed entries (`Number.isFinite(t.count)`); replaces literal `|` inside theme names with `/` to avoid breaking the separator.
- `serializeReviewDistribution(dist)` — line 126. `{5,4,3,2,1}` object → `"5★:953|4★:397|…"`. Always 5 buckets, even zeros preserved (signals rating-only-no-per-bucket data).
- `serializeCategoryNames(arr)` — line 142. `Array<string>` → `"A | B | …"`. R-STATE-FULL.
- `serializeCategoryCodes(arr)` — line 151. `Array<{code, display}>` → `"code=Display | code=Display"`. Pipe and `=` stripped from `display` to keep parsing reliable.
- `serializeAdminRegions(arr)` — line 163. `Array<string>` → `"Italia > Lombardia > Milano"`. Drops continental noise (`Eurasia`, `Europa`), caps at 6 levels.
- `serializePriceHistogram(arr)` — line 175. Bucket objects → `"10-20€:581(29.4%) | 20-30€:1021(51.6%)*PRIMARY | …"`. Asterisk-prefixed `*PRIMARY` tag marks the bucket Maps surfaces in UI.
- `serializeHoursWeekly(arr)` — line 192. 7-day-period array → `"lun:12:30-15,19-23 | mar:CLOSED | …"`. 3-letter day abbreviations; missing/empty periods emit `CLOSED`.
- `serializeServiceOptions(arr)` — line 207. `Array<{category, name, present}>` → `"Servizio:Tavoli all'aperto,Asporto;Accessibilità:Bagno"`. Only `present===true` flags emitted (absent flags add noise). Categories joined with ` ; `, options within a category with `,`. `,`/`;`/`|` stripped from `name`.
- `serializeCoordinate(n, precision=7)` — line 227. Number → fixed-precision float string; non-finite → empty.
- `isOutOfRadius(b)` — line ~240 (private). Returns `boolean`. Same finite-number guard as `radiusColumns` over `searchCenterLat`/`searchCenterLon`/`searchRadiusKm`/`latitude`/`longitude`; returns `false` if any is missing/non-finite (CF4: cannot judge → not out-of-radius → kept). Otherwise `true` when `haversineDistance(center, business) > searchRadiusKm`. Single source of the out-of-radius predicate — consumed by the `generateCSV` discard filter. Shares the `haversineDistance` import with `radiusColumns` (no duplicate distance math). Tested via `generateCSV` in `tests/run-export-radius-discard-node.mjs`.
- `radiusColumns(b)` — line ~256. Returns `[distanceKm, 'Yes'|'No'|'']` for the two area-search radius columns. Guard: all of `searchCenterLat`/`searchCenterLon`/`searchRadiusKm`/`latitude`/`longitude` must be finite numbers, else returns `['','']` (so non-area-search rows and coord-less rows stay blank). Distance via the imported `haversineDistance`; flag `'Yes'` when distance `> searchRadiusKm`. Values emitted raw (no `escapeCsv` — numeric / `Yes`/`No`/empty, no injection vector). Tested by `tests/run-csv-radius-columns-node.mjs`.

## Formula injection guards (M6-SEC1 / HIGH FIX #7)
Formula-injection prevention is **not implemented in this file**. It is owned by `lib/utils.js#escapeCsv` (lines 436–495) and applied implicitly to every field this file pipes through `escapeCsv`. The guard set (per `lib/utils.js`):

- **Dangerous leading-char prefixes** (lines 455–467 of `lib/utils.js`): `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, `|`, `%`, `!`, `^`.
- **DDE attack patterns** (lines 470–476 of `lib/utils.js`):
  - `/^cmd\|/i`
  - `/^powershell\|/i`
  - `/^MSEXCEL\|/i`
  - `/^\+\s*cmd/i`
  - `/^=\s*cmd/i`
- **Mitigation:** if any prefix or DDE pattern matches, the value is left-padded with a `'` character before any quoting (line 488 of `lib/utils.js`).
- **Quoting:** fields containing `,`, `"`, `\n`, `\r` are wrapped in `"…"` with embedded `"` doubled (lines 491–494 of `lib/utils.js`).
- **Null-byte / newline scrub** at lines 448–451 of `lib/utils.js`.

**Fields that DO NOT pass through `escapeCsv`** (and therefore rely on their formatter to be safe):
- Column 3 `Phone` — `formatPhoneForCsv(b.phone)` (from `lib/phone-normalizer.js`). Italian-aware, normalizes to `+39 …` form for CSV; expected to never produce a leading dangerous character because phone strings start with digits or `+`.
- Column 7 `Partita IVA` and Column 8 `Codice Fiscale` — `formatPartitaIvaForCsv` (same module). Italian VAT IDs / fiscal codes are alphanumeric so no formula-injection vector under normal data, but worth flagging that no defensive escape is layered on top.
- Column 18 `Scraped At` — ISO string from `Date#toISOString()` (line 315). Safe by construction.
- Columns 26–27 `Latitude`/`Longitude` — `serializeCoordinate` returns either a float-string or empty (line 230). Safe.

## CSV header-row format
Single line, comma-joined, no quoting (all header strings are plain ASCII without commas). 54 headers total (53 pre-BUG-8 + the appended `Partita IVA (Raw/Unvalidated)`). Terminator between header and data rows is `\n` only — no `\r\n`, no UTF-8 BOM. Consumers that want Excel-friendly output get newline handling from `escapeCsv`'s `\r\n` strip on each field.

## Persistence touch points
- IndexedDB (via `lib/db.js`): read-only `getBusinesses()` for all three exports. No writes from this module.

## chrome.* API usage
None. The download step (Blob construction, `chrome.downloads.download`) is performed in `background/index.js` after these functions return.

## Recent fixes referenced
- **BLOCK-M1** — centralized blacklist via `getEmailBlacklist()` accessor over `CONFIG.extraction.email.blacklist` (lines 18, 19, 66, 386).
- **HIGH FIX #7 / M6-SEC1** — formula-injection guards (delegated to `lib/utils.js#escapeCsv`).
- **P2-004** — `Scrape Status` column added: originally a `pending`/`success`/`no_email` ternary. **Superseded by BUG-5 (2026-07-07)** — the derivation moved into `deriveScrapeStatus` and now reads the post-clean email (see below).
- **BUG-5 — Scrape Status coherence + blacklist gap (2026-07-07)** — two defects fixed together. (1) The `Scrape Status` derivation was extracted into the exported `deriveScrapeStatus(business, cleanedEmail)` and now keys off the **POST-clean** email (the value the user actually sees in the Email cell), not raw `b.email`. Pre-fix, a record whose only stored address was blacklisted exported an empty Email cell yet `success` — the status lied. States are now `pending`/`success`/`scrape_failed`/`no_email` (`scrape_failed` surfaces the existing `scrapeError` field). `generateCSV`'s row map computes `cleanedEmail = cleanEmailsForCsv(b.email)` once and feeds it to both the Email cell and `deriveScrapeStatus`. (2) The email blacklist (`lib/config.js`) gained the template/theme placeholders and Italian menu/booking aggregators flagged in FINDINGS as export noise — `yourcompany.com`(+.co/.it), `inspiro.com`, `leggimenu`/`bookta`/`superagenda` (each .it/.com/.co) — matched by the same EXP-02 suffix-rule (no substring regression). Tested by `tests/run-scrape-status-bug5-node.mjs`.
- **BUG-7 — invalid-URL skip = permanent masked empty (2026-07-07)** — `deriveScrapeStatus` gained a `skipped_invalid_url` branch (checked after `success`, before `scrape_failed`) that fires when `scrapedFrom === SKIPPED_INVALID_URL` (imported from `lib/businessUpdates.js`). Pre-fix a row whose website was skipped for being un-scrapable (social/marketplace domain, no host dot, non-http) was marked `{emailScraped:true, scrapedFrom:'skipped_invalid_url'}` by `index.js` with NO `scrapedAt`; the export therefore returned `no_email` (implying we fetched the site and found nothing) with an EMPTY "Scraped At" — a permanent masked empty indistinguishable from a genuine no-email row. The producer now also stamps `scrapedAt` (via `buildInvalidUrlSkipUpdate()`), so the "Scraped At" column is honest too. Tested by `tests/run-skipped-invalid-url-bug7-node.mjs`.
- **BUG-8 — unvalidated raw P.IVA silently lost in export (2026-07-07)** — `generateCSV` gained a **54th column** `Partita IVA (Raw/Unvalidated)` (header + row cell `escapeCsv(b.partitaIvaRaw || '')`), **appended at the END** so cols 1–53 keep their indices (respects the "DO NOT REORDER" contract). Root cause: at ingest `sanitizeBusinessData` (`lib/sanitize.js:280-289`) sets `partitaIva = null` and moves the raw string to `partitaIvaRaw` whenever the Italian checksum fails, but `partitaIvaRaw` was in no CSV column — so a checksum false negative (OCR/typo on a real P.IVA, or a foreign-format VAT) emptied the validated `Partita IVA` cell (col 7) with no trace at all. The validated column stays pure (only checksum-valid values, still via `formatPartitaIvaForCsv`); the raw column carries the grezzo only on checksum failure and is escaped via `escapeCsv` (NOT the `="…"` wrapper, which would column-shift on a raw containing `"` — F8 regression guard). Column-count tests bumped 53 → 54 (`run-r-detail-csv-node.mjs`, `run-r-detail-e2e-node.mjs`, `run-debt-csv1-detail-fields-node.mjs`) and the radius-columns "last two" positional assertion relaxed (`run-csv-radius-columns-node.mjs` — radius is now second/third-to-last, raw is last). **Note: `lib/ExportAPI.js` (separate programmatic 13-col CSV path) has the SAME latent bug — `escapeCsvValue(b.partitaIva || '')` at line 640 — left untouched to avoid changing that API's fixed schema; flagged as residual.** Tested by `tests/run-piva-raw-export-bug8-node.mjs`.
- **F8-b — escape Rating/Reviews at the CSV mouth (2026-07-07)** — cols 10 `Rating` and 11 `Reviews` were the ONLY two data cells emitted RAW (`b.rating || ''`, `b.reviews || ''`); now wrapped with `escapeCsv(...)`. F8 closed the SOURCE (numeric type-guard in `lib/enrichmentMerge.js`), so today these are always numbers and `escapeCsv` leaves a valid number byte-identical (`String(4.7)==="4.7"`, no dangerous prefix/comma) — the current export is unchanged. Defense-in-depth for a legacy/forged record carrying a STRING: "4,4" (Italian decimal) would otherwise splice a comma → column-shift; "=cmd"/"@SUM" would inject a formula. Now both are contained at the writer. Tested by `tests/run-rating-reviews-escape-f8b-node.mjs` (hostile "4,4" keeps 54 cols; numeric 4.7/55 byte-identical; formula prefixed with quote guard).
- **R-DETAIL** (2026-05-05) — review-distribution / review-themes / claim-status / Place ID / description columns + serializers (lines 109–130, 253–259).
- **R-STATE-FULL** (2026-05-05) — full `APP_INITIALIZATION_STATE` catalog (lines 132–230, 260–293).
- **AREA-SEARCH RADIUS COLUMNS** (2026-05-28) — `Distance From Center (km)` + `Out Of Radius` (cols 52–53) via `radiusColumns` + imported `haversineDistance`. Visibility/audit tool (Step 1) for the area-search out-of-radius bug — non-destructive (marks, never drops rows). Depends on `area-search.js` stamping `searchCenterLat`/`searchCenterLon`/`searchRadiusKm` per business.
- **OUT-OF-RADIUS DISCARD — Root Cause B (2026-05-28, step 02-01)** — `generateCSV` now hard-discards provably out-of-radius rows via the `isOutOfRadius` predicate, gated behind `DISCARD_OUT_OF_RADIUS` (default ON). Companion to Fix A (geocoding centering, step 01-01): even with the correct center, Google ignores the `,14z` viewport hint and returns businesses 12–24 km outside the tile; those now drop instead of leaking into the CSV. CF4 guard preserved — coord-less / non-area-search rows are never dropped. Annotation columns kept. Tested by `tests/run-export-radius-discard-node.mjs`.
- **MARKDOWN-CSV ALIGNMENT FIX** (18 Dec 2025) — Markdown export reuses `cleanEmailsForCsv` to match CSV cleaning (lines 455–468). Pre-fix Markdown leaked `info@domain.comwww.website.com`-style concatenations.
- **BUG-6 — truthful export count + reported discards (2026-07-07)** — extracted the out-of-radius partition into the exported `selectExportRows(businesses) → { emitted, discarded }` helper, now used by both `generateCSV` and `exportData`. `exportData` reports `count = emitted.length` (POST-filter, matches the CSV) plus `discarded`. Fixes the lie where `count = businesses.length` (pre-filter) over-reported "Exported N records" whenever out-of-radius rows were dropped, with no indication any rows were removed. `generateCSV`'s public signature (returns a `string`) is unchanged — backward compatible with all existing callers/tests. CF4/P7 guard preserved (coord-less/non-area-search rows never dropped, never counted as discarded). Toast wiring in `ui/sidepanel.js:1114` consumes `count` (via `??`) and `discarded`. Tested by `tests/run-out-of-radius-count-bug6-node.mjs`.
- **EXP-02** (2026-06-09) — `cleanEmailsForCsv` is now **exported**, and its blacklist domain match changed from **substring** (`blockedDomains.some(d => domain.includes(d) || domain === d)`) to **suffix-match** (`domain === d || domain.endsWith('.' + d)`) at line 89, aligning with `offscreen/parser.js` and `background/index.js`. Stops legitimate addresses whose domain merely *contains* a blacklist entry (`negoziowix.com` vs `wix.co`, `ecotest.com` vs `test.co`) from being silently dropped from both CSV and Markdown exports (`exportEmailsMarkdown` reuses `cleanEmailsForCsv`).

## Flags (unused/dead-code)
- **`normalizePhone` is imported but never called** in this file (line 15). Only `formatPhoneForCsv` and `formatPartitaIvaForCsv` are actually used. Either remove from the import or wire it up.
- **Duplicate `logger` import line.** Lines 13 and 14 both pull from `../lib/utils.js`; the first imports `escapeCsv`, the second imports `logger`. These could be merged into one statement — cosmetic, no functional effect.
- **Generic test-pattern blacklist is hard-coded** (line 92). The values `user@domain.com` and `abc@xxx.com` are not in `CONFIG.extraction.email.blacklist`; moving them there would complete the BLOCK-M1 centralization.
- No TODO/FIXME comments found in this file.

# lib/exportSanitize.js (~110 LOC) (NEW — BUG-5 #5.1 2026-07-07)

> **Role:** Single source of truth (lib layer) for export-time email cleaning and honest Scrape-Status derivation. Extracted from `background/data-exporter.js` so BOTH export surfaces — the UI path (`data-exporter.js`) and the API-gated path (`lib/ExportAPI.js`) — apply IDENTICAL logic. Before this, `ExportAPI.js` hand-rolled a divergent, weaker copy (a hardcoded block list WITHOUT the CONFIG blacklist, a substring match that dropped legitimate look-alikes — the EXP-02 regression) and derived status from the RAW email, so a fully-blacklisted record exported an empty Email cell with a `success` status (the status lied). Placed in `lib/` (not `background/`) to avoid a `lib → background` layering inversion.
> **Consumed by:** `background/data-exporter.js` (imports + RE-EXPORTS `cleanEmailsForCsv`/`deriveScrapeStatus` for existing importers: `generateCSV`, and tests importing them from `data-exporter.js`) and `lib/ExportAPI.js` (`exportAsCSV`/`exportAsMarkdown`/`exportAsJSON`).

## Module-level

### Imports
- `CONFIG` from `./config.js` — the email blacklist source (`CONFIG.extraction.email.blacklist`).
- `SKIPPED_INVALID_URL` from `./businessUpdates.js` — the invalid-URL skip marker (BUG-7), so status can distinguish "never fetched" from "fetched, no email".

Both imports are pure leaves → the dependency graph stays acyclic.

## Public API

### `getEmailBlacklist()` — line ~22
- **Returns:** `string[]` — `CONFIG.extraction.email.blacklist` (single source of truth).

### `cleanEmailsForCsv(rawEmails)` — line ~30
- **Params:** `rawEmails: string` — comma/semicolon-separated email string from the DB.
- **Returns:** `string` — cleaned comma-separated emails (empty string if none survive).
- **Algorithm:** split on `[,;]`; drop entries without `@`; **EXP-02:** blacklist match is SUFFIX (`domain === d || domain.endsWith('.' + d)`), NOT substring — so `negoziowix.com` survives `wix.co`, `ecotest.com` survives `test.co`; drop 20+ hex UUID/hash local parts; drop local parts < 2 chars; drop generic test patterns (`user@domain.com`, `abc@xxx.com`).

### `deriveScrapeStatus(business, cleanedEmail)` — line ~100
- **Params:** `business: {emailScraped?, scrapeError?, scrapedFrom?}`, `cleanedEmail: string` — the result of `cleanEmailsForCsv(business.email)` (POST-filter — never the raw email).
- **Returns:** `'pending' | 'success' | 'skipped_invalid_url' | 'scrape_failed' | 'no_email'`.
- **Algorithm (honest, coherent with the Email cell):** not scraped → `pending`; a usable post-filter email present → `success` (so `success ⇔ non-empty Email cell`); `scrapedFrom === SKIPPED_INVALID_URL` → `skipped_invalid_url` (BUG-7: never fetched, distinct from `no_email`); `scrapeError` set → `scrape_failed`; else → `no_email`.

### `default` — `{ getEmailBlacklist, cleanEmailsForCsv, deriveScrapeStatus }`.

## Invariants
- `deriveScrapeStatus` returns `success` ONLY when `cleanedEmail` is truthy → the status can never claim success with an empty Email cell (BUG-5).
- Both export paths feed the SAME `cleanEmailsForCsv(b.email)` value into the Email cell AND `deriveScrapeStatus` → cell/status coherence holds identically for UI and API exports.

## Tests
- `tests/run-export-api-status-filter-bug5-node.mjs` (SSOT semantics + ExportAPI source-pin), `tests/run-scrape-status-bug5-node.mjs`, `tests/run-export-blacklist-suffix-exp02-node.mjs` (EXP-02 suffix-match).

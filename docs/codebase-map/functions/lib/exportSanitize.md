# lib/exportSanitize.js (~124 LOC) (NEW — BUG-5 #5.1 2026-07-07; E5 Markdown SSOT added C2-csv-cell 2026-07-17)

> **Role:** Single source of truth (lib layer) for export-time email cleaning, honest Scrape-Status derivation, AND Markdown table cell escaping. Extracted from `background/data-exporter.js` so BOTH export surfaces — the UI path (`data-exporter.js`) and the API-gated path (`lib/ExportAPI.js`) — apply IDENTICAL logic. Before this, `ExportAPI.js` hand-rolled a divergent, weaker copy (a hardcoded block list WITHOUT the CONFIG blacklist, a substring match that dropped legitimate look-alikes — the EXP-02 regression) and derived status from the RAW email, so a fully-blacklisted record exported an empty Email cell with a `success` status (the status lied). Also added `escapeMarkdownCell` (C2-csv-cell E5 fix) as a SSOT for Markdown table cell safety — the old code escaped `|` (pipe) on title/category but not website/phone, so a `|` in a URL shifted table columns. Placed in `lib/` (not `background/`) to avoid a `lib → background` layering inversion.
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

### `escapeMarkdownCell(value)` — line ~112 (C2-csv-cell E5 fix 2026-07-17)
- **Params:** `value: any` — a cell value (website, phone, email, title, category).
- **Returns:** `string` — the value with all `|` (pipe) chars replaced with `/` and all newlines (CR/LF) collapsed to a single space.
- **Purpose (Markdown table safety):** A raw `|` in a cell opens a new table column → shifts the row alignment. A raw newline breaks the row syntax. The old code applied `|` → `/` only to title/category but left website/phone raw, so a user adding a URL like `https://example.com|evil` or a phone with a line-feed would corrupt the Markdown table. `escapeMarkdownCell` is now the SSOT: every cell (email, title, category, website, phone) routes through it in `ExportAPI.js:exportAsMarkdown` (E5), ensuring consistent escaping.

### `default` — `{ getEmailBlacklist, cleanEmailsForCsv, deriveScrapeStatus, escapeMarkdownCell }`.

## Invariants
- `deriveScrapeStatus` returns `success` ONLY when `cleanedEmail` is truthy → the status can never claim success with an empty Email cell (BUG-5).
- Both export paths feed the SAME `cleanEmailsForCsv(b.email)` value into the Email cell AND `deriveScrapeStatus` → cell/status coherence holds identically for UI and API exports.

## Tests
- `tests/run-export-api-status-filter-bug5-node.mjs` (SSOT semantics + ExportAPI source-pin), `tests/run-scrape-status-bug5-node.mjs`, `tests/run-export-blacklist-suffix-exp02-node.mjs` (EXP-02 suffix-match).

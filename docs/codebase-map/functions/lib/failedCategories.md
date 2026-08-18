# lib/failedCategories.js (~100 LOC)

> **Role:** SINGLE SOURCE OF TRUTH for the "failed business" categorization shared by the Failed-Businesses modal (display) and the SW `get_failed_businesses` action (server-side filter). Created by **S11 (2026-08-18)** — the function moved here VERBATIM from `ui/failed-modal.js` so the modal no longer pulls the entire DB over sendMessage.

## Exports

### `categorizeFailure(business)` — pure
- Returns `'noEmail' | 'cloudflare' | 'error' | 'noWebsite' | null` (null = not a failure: usable email present, or pending).
- **E6 (ATP 2026-07-17) preserved:** "usable email" = `cleanEmailsForCsv(business.email)` (SSOT blacklist), never raw truthiness.
- Priority: usable-email → null; cloudflare error → 'cloudflare'; scraped+error → 'error' (**includes S8 `scrapeError:'circuit_open'` rows**); scraped+no-email → 'noEmail'; no-website → 'noWebsite'; else null.

## Consumers
- `background/index.js` `case 'get_failed_businesses'` — membership filter (`categorizeFailure(b) !== null`) over `getBusinesses()`; returns `{status, businesses, count, total}`.
- `ui/failed-modal.js` — category assignment for counts/sections/CSV export.

## Relation to the SW retry-set (documented divergences)
The retry-set (`lib/db.js getFailedBusinesses`, acted on by `retry_failed_businesses`: `hasWebsite && !isSkippedInvalidUrl && (hasScrapeError || scrapedButNoEmail)`) is the ACTIONABLE subset; this predicate is the DIAGNOSTIC set. Deltas (all pinned by `tests/run-s11-failed-modal-slim-payload-node.mjs`):
- **Display-only extras (not retryable):** `noWebsite` rows; `scrapedFrom:'skipped_invalid_url'` rows (BUG-7 — retrying would destroy the honest skip label; shown as 'noEmail'); blacklisted-only-email rows (E6 — retry-set's raw-email check skips them, pre-existing).
- **Retry-only (hidden here):** usable email + `scrapeError` — pre-existing, out of S11 scope.
- **In BOTH:** S8 `circuit_open`, cloudflare, scraped-no-email rows.

## Purity
No chrome/DOM at module-eval; import chain (exportSanitize → config → businessUpdates) equally pure — safe in SW, UI pages and node tests.

# lib/enrichmentMerge.js (~100 LOC)

> **Role:** Pure per-field merge policy for detail-fetch (enrichment) fields. Extracted from `background/index.js` `_doEnrichmentMerge` on 2026-07-07 (BUG-4 inverse fix) so the policy is (a) importable + unit-testable in Node and (b) runnable INSIDE a single IndexedDB readwrite transaction via `db.updateBusinessMerge(key, current => computeEnrichmentPatch(current, fields))`.
> **Consumed by:** `background/index.js` `_doEnrichmentMerge` (applies the patch atomically through `db.updateBusinessMerge`). Tested directly by `tests/run-enrichment-coords-exp01-node.mjs`, `tests/run-debt-csv1-detail-fields-node.mjs`, `tests/run-fullput-race-bug4-node.mjs`, `tests/run-enrichment-rating-guard-f8-node.mjs`.

## Module-level

### Imports
- `{ isValidPhone } from './utils.js'` (line 7, C2-csv-cell BR-1 fix 2026-07-17) — used as a guardrail on the `phone` hole-fill, symmetric with the `rating`/`reviewCount` numeric guards, to prevent page-forgeable MAIN-world bridge data from reaching the CSV export mouth.

## Functions

### `computeEnrichmentPatch(current, fields)` — line ~37
- **Visibility:** exported (named + default).
- **Returns:** a SPARSE object patch — only the fields this enrichment should change — meant to be spread over the current record: `{...current, ...computeEnrichmentPatch(current, fields)}`.
- **Why atomic matters (BUG-4 inverse):** the pre-fix `_doEnrichmentMerge` read its snapshot with `getBusiness`, built a merged object, then full-put `saveBusiness(merged)`. If the email-scraper wrote `email`/`emailScraped`/`social`/`partitaIva` between that read and that write, the full put REGRESSED them. Returning a patch that `updateBusinessMerge` applies against the CURRENT record inside the tx closes it — every field NOT in the patch is preserved.
- **Merge policy (unchanged from the inline pre-fix logic, but `phone` now guarded — C2-csv-cell BR-1 fix 2026-07-17):**
  - hole-fill scalars set only when current is empty: `placeId`, `description`, `address`, `website`, `lastUpdatedByOwner`, `hoursRaw`.
  - **`phone`: hole-fill WITH the `isValidPhone` guard** (NEW, BR-1 2026-07-17). The detail-fetch `fields.phone` arrives over the page-forgeable MAIN-world bridge (`observer.js:540` relays it raw) and lands in the CSV Phone cell. A forged value like `+39\",=cmd|…` would pass the old hole-fill gate (`!cur.phone && f.phone`) and reach `formatPhoneForCsv`, where the quote closes the CSV field early → column-shift + formula-injection. Now rejected: `isValidPhone` uses the same 9–15 digit digitCount gate `observer.js` applies at `:761/:1204/:1326`, so only valid IT/international phones hole-fill (symmetric with `rating`/`reviewCount` numeric guards).
  - `claimStatus`: set only when current is empty/`'unknown'` and incoming is a real (non-`'unknown'`) status.
  - `reviewThemes`: replace only when incoming length ≥ current length (richer wins, never shrink).
  - `reviewDistribution`: replace only when incoming totals ≥ current totals.
  - `latitude`/`longitude`: hole-fill with EXP-01 type+range guards, now routed through the shared predicates `isPlausibleLatitude`/`isPlausibleLongitude` from `lib/rangeGuards.js` (BR-3 2026-07-17 — same semantics, SSOT shared with `observer.js`'s state-map copy seam so the two bridge seams can't drift apart again). Same routing for `rating` (`isPlausibleRating`) and `reviewCount` (`isPlausibleReviewCount`).
  - `rating`: hole-fill with the F8 type+range guard (`typeof === 'number'`, `Number.isFinite`, `0 ≤ rating ≤ 5`) — never overwrite a populated rating (BUG-1). The guard is symmetric with `reviewCount`: `rating` also arrives over the page-forgeable MAIN-world bridge and lands UNESCAPED in the CSV "Rating" cell (`data-exporter.js` ~460: `b.rating || ''`), so a forged/legacy STRING rating like `"4,4"` (Italian decimal comma) would have column-shifted the CSV row. The `0–5` range matches the BUG-1 SelectorEngine acquisition validator and the coord range guards.
  - `reviewCount`: hole-fill with BUG-2/DEBT-CSV-1 numeric guard (`typeof === 'number'`, finite, `≥ 0`) — the MAIN-world bridge is page-forgeable and reviewCount lands UNESCAPED in the CSV Reviews cell.
  - `hoursDaysFound`: hole-fill with numeric+finite guard.
- **Note:** the `hoursFound`/`hoursDaysFoundSum` telemetry counters stay in `index.js` `_doEnrichmentMerge` (they depend only on the incoming fields, not the merge result, so they run outside the tx).

## Exports
- `computeEnrichmentPatch` (named) + `default { computeEnrichmentPatch }`.

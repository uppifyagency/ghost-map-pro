# R17 — Selector validators (plausibility checks)

**Date**: 2026-05-05
**Trigger**: real-world scrape produced `category="4,7"` (rating leak) and `rating="4"` (truncation) for 60/60 pizzerie. Root-cause audit revealed stale Maps DOM selectors.

## Bug summary

Two distinct issues compounded:

1. **Stale selectors**. Google Maps DOM evolved; the priority-2/3 fallback selectors `span.DkEaL`, `.fontBodyMedium > span > span`, `.W4Efsd:last-child …` no longer point to the category text. Two of them now leak rating ("4,7") or price chip ("·10-20 €") or CTA labels ("Aggiungi sito web").

2. **Comma decimal regex gap**. Maps in Italian renders `"4,7 stelle"`. Strategy regexes `(\d+(\.\d+)?)\s*stelle` required a `.` separator and never matched, so rating fell back to the literal-digit pattern `^(\d+)$` which captured only the integer part.

When the priority-1 selector `button[jsaction*="category"]` hadn't yet rendered (timing race during initial scrape), the engine fell through to the leaky priority-2 selector and persisted bad data.

## Empirical evidence

Full audit in [`opportuni-poc/scripts/maps_audit/audit-report.json`](../../opportuni-poc/scripts/maps_audit/audit-report.json), 3 real pizzerie via headless Playwright.

### Before fix

| Field | Selector | Hits | Sample |
|---|---|---|---|
| category | `span.DkEaL` | 1/3 | `"Aggiungi sito web"` (CTA chrome) |
| category | `.fontBodyMedium > span > span` | 3/3 | `"·10-20 €"` (price chip, NOT category) |
| rating | `aria-label/stelle` | 0/3 | regex required `.` |
| rating | `aria-label/stars` | 0/3 | EN-only pattern in IT locale |
| reviews | `span.F7nice` | 0/3 | obsolete class |
| reviews | aria-label/recensioni | 0/3 | aria-label not exposed in current DOM |

### After fix

| Field | Selector | Hits | Sample |
|---|---|---|---|
| category | `button[jsaction*="category"]` | 3/3 | `"Pizzeria"` |
| category | `.fontBodyMedium > span > span` | 3/3 | `"Pizzeria"` (validator skipped price chip, kept the category sibling) |
| rating | `span[aria-hidden="true"]` content | 3/3 | `"4,4"` (comma decimal accepted) |
| rating | `.MW4etd` | 2/3 | `"4.1"` (validator parsed both `,` and `.`) |
| reviews | `.UY7F9` content + `\((\d[\d.,]*)\)` | 2/3 | `"203"` (extracted from `(203)`) |

## Changes applied

[`lib/SelectorEngine.js`](../../lib/SelectorEngine.js):

1. **Strategies updated** with `validate` field per strategy:
   - rating/reviews/category strategies all carry a validator name
2. **`_validateFieldValue(value, validator)` added** — plausibility check before accepting an extraction. Implements:
   - `'rating'`: must parse to float in `[0, 5]`; normalizes `4,7` → `"4.7"`
   - `'integer'`: strips parens/separators, must yield non-negative int
   - `'category'`: rejects strings that look like rating (`\d+[.,]\d+`), currency (`€$£`), price ranges, or CTA labels (`Aggiungi/Add/Claim/...`)
3. **`extractField` patched** to consult the validator and skip strategies whose match doesn't pass the plausibility test, recording the attempt as a miss for telemetry/breaker math.
4. **Comma decimal support** in rating regex: `(\d+(?:[.,]\d+)?)\s*stelle`.
5. **Phone aria-label regex** widened to handle Italian `"Telefono: 02 …"`: `(?:call|chiama|telefono)\s*:?\s*(.+)`.

## Test coverage

- All 9 existing GMP node tests still pass (R1, R7, R10, R12-R3, R15, R16, R20, opportuni)
- Live audit script [`opportuni-poc/scripts/maps_audit/audit.js`](../../opportuni-poc/scripts/maps_audit/audit.js) re-runnable any time:
  ```sh
  cd opportuni-poc/scripts/maps_audit
  node audit.js ~/Downloads/<gmp_csv> 5
  ```
  Exits with structured report + per-strategy hit rates + saved HTML samples for offline replay.

## Limitations & next

1. **Sample size is 3**. Run audit on 20-50 URLs across categories to catch edge cases (palestre, bar, abitazioni, hotels — non-pizzerie may render differently).
2. **No regression test for the validators** in `tests/run-*-node.mjs` because adding jsdom failed (npm cache permission error on host). Workaround: the audit script *is* the regression test, but requires Playwright + a CSV. Future: clean cache + add `tests/run-r17-selectors-node.mjs` against saved HTML samples.
3. **Reviews regex** still misses 1/3 case (probably listing-card variant). Investigate when more samples available.
4. **Title**: 4 of 6 strategies are stale but kept as last-resort fallback (cheap to test). Could prune.

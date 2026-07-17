# lib/rangeGuards.js

> **Role:** Shared plausibility predicates for numeric fields that cross a page-forgeable bridge (MAIN-world state-map / enrichment) and land in the CSV export or in geo filters (`isOutOfRadius`). Born from BR-3 (ATP 2026-07-17): the enrichment seam (`lib/enrichmentMerge.js`) clamped rating/coords while the state-map seam (`content/gmb/observer.js`) only type-checked — the SSOT module makes the two seams structurally unable to drift apart again.
>
> **Consumed by:** `lib/enrichmentMerge.js` (hole-fill guards for `rating`, `reviewCount`, `latitude`, `longitude`) and `content/gmb/observer.js` (R-STATE state-map copy sites at ~:1132-1133 and ~:1165-1166). Tested by `tests/run-atp-medium-as1-as2-br2-br3-node.mjs` (br3a-br3l: predicate matrices + both-seam routing).

## Exports (all pure, no side effects)

- `isPlausibleRating(v)` — `typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 5`. Matches the BUG-1 SelectorEngine acquisition validator and the F8 merge guard.
- `isPlausibleReviewCount(v)` — finite number ≥ 0.
- `isPlausibleLatitude(v)` — finite number, `|v| ≤ 90` (EXP-01 range).
- `isPlausibleLongitude(v)` — finite number, `|v| ≤ 180` (EXP-01 range).
- Default export: object bundling the four.

## Notes

- `0` is a valid rating/reviewCount (the predicates use range checks, never truthiness).
- Strings are always rejected (`typeof` gate) — an Italian decimal-comma `"4,4"` from a forged bridge message can never column-shift the CSV.
- `content/gmb/maps-state-watcher.js` does NOT import this module (it is a MAIN-world injected IIFE, no ES imports): its BR-2 drift canaries duplicate the rating range inline by necessity.

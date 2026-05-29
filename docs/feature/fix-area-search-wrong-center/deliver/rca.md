# RCA — fix-area-search-wrong-center: Area Search (TURBO v3) centers on province centroid, not city

> **Severity:** HIGH (functional correctness — entire searches land ~54 km off-target)
> **Phase 1 output** (input for /nw-deliver Phase 3)
> **Date:** 2026-05-28
> **Workflow:** nw-troubleshooter (Toyota 5 Whys, multi-causal, evidence ≥5 levels)
> **Analyst:** Rex (RCA specialist)

## Problem statement (scoped)

User runs Area Search for `city="Salerno"`, `radiusKm=10`, `keyword="serramenti"`. The opened Google Maps windows and the scraped results land ~54 km **inland** (Cilento hill towns: Roccadaspide, Capaccio Paestum, Vallo della Lucania, Teggiano, Trentinara, Castelcivita, Petina, Serre), not on the coastal city of Salerno.

**In scope:** the geocoding → grid-center → search-URL path for `startTurboV3`, and the post-scrape radius accounting in the CSV exporter.
**Out of scope:** Google Maps' own viewport behavior (it is a downstream *amplifier*, not the origin), and the accumulated cross-search rows in the export CSV (Modena/Fiorano rows are from a separate run).

## Independently verified evidence

All key paths re-read from source and Nominatim re-probed live (2026-05-28), not trusted from the brief.

| # | Claim | Verification |
|---|---|---|
| E1 | UI sends `{city, radiusKm, keywords, spacingKm, parallelTabs}` | `ui/area-search-modal.js:630-639` (`action:'start_area_search'`) |
| E2 | Router dispatches to `startTurboV3` | `background/index.js:1098-1101` (`AreaSearch.start(payload)`); `background/area-search.js:3271-3272`, `:3295` (`start: startTurboV3`) |
| E3 | CITIES hardcoded table — Salerno ABSENT | `background/area-search.js:703-717` — keys: modena, bologna, milano, roma, firenze, venezia, torino, napoli, padova, verona, parma, genova, bari |
| E4 | `getCoords` fast-path returns hardcoded entry if present | `background/area-search.js:3048-3055` |
| E5 | Else Nominatim fetch with **`limit=1`**, no `addressdetails`, no class filter | `background/area-search.js:3076-3097` |
| E6 | Result blindly taken from `data[0]` and **cached into `CITIES[lower]`** | `background/area-search.js:3092-3102` |
| E7 | Nominatim `q=Salerno&limit=1` returns the **county/province** relation | LIVE: lat 40.4194, lon 15.3106, `addresstype=county`, `class=boundary`, `type=administrative`, importance 0.723, bbox span 0.858°×1.378° (~95×117 km) |
| E8 | The real **city** node ranks #2 (index 1) | LIVE: lat 40.6803, lon 14.7594, `addresstype=city`, importance 0.649, bbox span 0.101°×0.140° (~11×12 km) |
| E9 | Province centroid → real city distance | **54.9 km** (haversine) — matches observed offset |
| E10 | Grid math is correct (tile fully inside disc) | `background/area-search.js:3114-3160`, `:3136-3138` (`dist + tileRadius <= radiusKm`) |
| E11 | Center is stamped from the (wrong) geocoded coords | `background/area-search.js:912` (`centerLat: coords.lat`), `:1715-1716` (`biz.searchCenterLat/Lon = _runCfg.centerLat/Lon`) |
| E12 | CSV computes Distance/Out-Of-Radius but **never discards** | `background/data-exporter.js:240-245` — returns `[km, 'Yes'|'No']`; no filter on emit |
| E13 | Rows without coords return `['','']` and escape the flag | `background/data-exporter.js:242` |
| E14 | Ground-truth CSV SA-province rows | 3 SA rows with coords; dist-from-real-city min 40.9, median 45.1, max 49.5 km (rest of CSV is Modena run — cross-search accumulation confirmed) |

**Refuted option (important):** `featureType=settlement` does **NOT** fix it. LIVE probe `q=Salerno&limit=1&featureType=settlement` still returns the county relation (40.4194/15.3106). So the fix cannot rely on `featureType`.

---

## Root cause chain — PRIMARY (geocoding)

```
PROBLEM: Salerno area search centers 54.9 km inland on the province centroid.

WHY 1 (symptom): Windows/results land on Cilento interior, not coastal Salerno.
  [Evidence: E14 — SA rows median 45.1 km from real city; grid is correct (E10) so the offset is in the CENTER, not the grid]
WHY 2 (context): getCoords returned (40.4194, 15.3106) — the province centroid — as the search center.
  [Evidence: E9 province centroid == observed median; E11 that value is stamped as searchCenterLat/Lon]
WHY 3 (system): getCoords blindly trusts Nominatim data[0] with limit=1.
  [Evidence: E5, E6 — area-search.js:3076-3102, no class/type/bbox inspection]
WHY 4 (design): limit=1 + no result-type filter assumes "top importance result == the populated place."
  False: for any provincial capital, the province boundary relation outranks the city node by importance.
  [Evidence: E7 vs E8 — county importance 0.723 > city 0.649; same pattern for Modena (county ranks #1 too — see cross-validation)]
WHY 5 (root cause): The geocoder was written for a curated CITIES allow-list (E3) and the
  Nominatim fallback was added as a thin "works anywhere" afterthought (area-search.js:698-699
  comment: "FUTURE IMPROVEMENT: consider integrating a geocoding service") without modeling that
  free-text city queries are ambiguous across administrative levels.
  [Evidence: E3 allow-list of 13 cities; E5 the fallback never inspects addresstype/class/boundingbox]

  -> ROOT CAUSE A (technical, P0): getCoords selects the highest-importance Nominatim result
     (limit=1) without distinguishing a settlement from an oversized administrative area (county/
     region/state). For any city that shares its name with its province/region (every Italian
     provincial capital, many worldwide), the boundary relation wins and the centroid is tens of km
     from the city.
```

## Root cause chain — SECONDARY (no post-scrape distance discard)

```
WHY 1 (symptom): Out-of-radius results (12-24 km from even the wrong center, radius=10) are exported.
  [Evidence: E12 — radiusColumns flags Out Of Radius=Yes but still emits the row]
WHY 2 (context): radiusColumns is accounting-only; generateCSV maps every business unconditionally.
  [Evidence: data-exporter.js:240-245 returns a flag; emit loop at :316 has no filter]
WHY 3 (system): Google Maps ignores the @lat,lon,14z viewport hint and returns results from a
  wider area than the ~4 km effective tile, with nothing downstream filtering them.
  [Evidence: E10 grid tiles are <=radius, yet stamped distances reach 24 km -> overflow originates in Google's response, not the grid]
WHY 4 (design): the radius columns were added for *observability* (b884155 "surface Distance/Out
  Of Radius") not enforcement; the team deferred the discard decision.
  [Evidence: data-exporter.js:233-238 docstring — "distance + out-of-radius flag", no mention of filtering]
WHY 5 (root cause): There is no enforcement boundary between "scraped" and "in-radius accepted."
  The radius is treated as a UI hint to Google + a CSV annotation, never as a hard filter.
  [Evidence: no call to radiusColumns/haversine gates the emit path anywhere in data-exporter.js]

  -> ROOT CAUSE B (technical, P2): radius is advisory only. Out-of-radius rows are flagged but
     never discarded, so even after Root Cause A is fixed, Google's viewport overflow leaks
     12-24 km results into the export.
```

## Contributing factors

| CF | Factor | Evidence | Effect |
|----|--------|----------|--------|
| CF1 | Salerno absent from CITIES allow-list | E3 | Forces the buggy Nominatim fallback path |
| CF2 | Nominatim importance ranking puts province > city for capitals | E7/E8 | The wrong result is *deterministically* #1 |
| CF3 | Result cached into CITIES within SW lifetime (`CITIES[lower]=result`) | E6 (area-search.js:3100) | **Cache poisoning** — wrong centroid persists for all later "Salerno" runs until the service worker is recycled |
| CF4 | ~81% of exported rows lack coords (28/151 with coords, E14) | E13 (data-exporter.js:242) | Coordless rows return `['','']` and bypass the radius flag entirely, so even a discard-on-flag fix would not catch them |
| CF5 | Google Maps ignores `,14z` viewport hint | WHY 3B | Amplifies overflow; this is the partial cause the OLD memory captured (~10-25 km) while missing the dominant 54 km geocoding layer |
| CF6 | The hardcoded CITIES values *coincidentally* dodge the bug | cross-val below | Masks the defect for the 13 listed cities → low detection |

---

## Cross-validation

**Backwards chain (A):** If getCoords returns the province centroid (40.4194,15.3106), then generateGrid builds a 10 km disc around it (E10) → search URLs at `@40.4x,15.3x` (area-search.js:891) → Google returns Cilento businesses → stamped center = centroid → exported rows cluster at the centroid. Observed CSV median 40.44/15.23. **Matches.** ✓

**Backwards chain (B):** If radius is advisory-only, out-of-radius rows survive emit. CSV shows 26/28 flagged `Out Of Radius=Yes` yet present. **Matches.** ✓

**A + B consistency:** Non-contradictory and additive. A sets the *wrong* center (54 km error); B fails to clip the *residual* Google overflow (12-24 km) around whatever center is used. Fixing A alone leaves B's overflow; fixing B alone still searches the wrong place. Both required for full correctness. ✓

**Latent-scope validation (critical):** LIVE probe `q=Modena&limit=10` shows the **county also ranks #1** for Modena (44.5384,10.9359, span 0.899) — Modena only "works" today because it is hardcoded (CF6). Therefore Root Cause A affects **every non-allow-listed provincial capital worldwide**, not just Salerno. Severity is broader than a single city.

**Completeness:** All observed symptoms (54 km offset, Cilento clustering, out-of-radius rows) are explained by A + B + CF1-CF6. No unexplained residual.

---

## Proposed fix

Direction agreed: keep getCoords **universal** (no `countrycodes=it` — must work anywhere). Two independent changes.

### Fix A (P0) — rank-preserving settlement selection in `getCoords`

`background/area-search.js:3076-3102`. Replace the `limit=1` fetch + blind `data[0]` with: request more candidates + `addressdetails`, then pick the **first** result (preserving Nominatim's importance order) that is a settlement OR a non-oversized non-administrative area; fall back to `data[0]` only if none qualify.

Empirically validated selection algorithm (LIVE-tested on Salerno, Modena, London, Berlin, Los Angeles, Napoli, Roma, Milano — all returned the correct city):

```js
// area-search.js — replace the fetch block at ~3076
const SETTLEMENT_TYPES = new Set([
    'city', 'town', 'village', 'municipality', 'hamlet', 'suburb', 'locality'
]);
// addresstypes that are administrative AREAS (centroid is useless as a search center)
const ADMIN_AREA_TYPES = new Set([
    'county', 'state', 'region', 'province', 'state_district', 'administrative'
]);
// Reject only province/region-scale boundaries (~130 km). Deliberately LOOSE so legitimately
// large cities (London 0.84, Berlin 0.67, Los Angeles 0.68) are NOT false-rejected.
const MAX_AREA_SPAN_DEG = 1.2;

function bboxSpanDeg(r) {
    const bb = (r.boundingbox || []).map(parseFloat);
    if (bb.length !== 4 || bb.some(n => !Number.isFinite(n))) return Infinity;
    return Math.max(Math.abs(bb[1] - bb[0]), Math.abs(bb[3] - bb[2]));
}

function isUsableCenter(r) {
    const at = r.addresstype;
    if (SETTLEMENT_TYPES.has(at)) return true;          // always accept settlements (rank order wins)
    if (ADMIN_AREA_TYPES.has(at)) return false;         // reject province/region/state centroids
    return bboxSpanDeg(r) <= MAX_AREA_SPAN_DEG;          // accept other small features (poi, etc.)
}

const resp = await fetch(
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}` +
    `&format=json&addressdetails=1&limit=10`,
    { headers: { 'User-Agent': 'GhostMapPro/9.0 (contact@ghostmappro.com)',
                 'Accept-Language': 'en-US,en;q=0.9' } }
);
if (!resp.ok) throw new Error(`Geocoding API error: ${resp.status}`);
const data = await resp.json();

// Rank-preserving: first usable result in Nominatim's own importance order.
const chosen = Array.isArray(data) ? (data.find(isUsableCenter) || data[0]) : null;
if (chosen) {
    const result = { lat: parseFloat(chosen.lat), lon: parseFloat(chosen.lon) };
    console.log(`[GEOCODE] ✓ ${city} → ${result.lat.toFixed(4)},${result.lon.toFixed(4)} `
              + `(${chosen.addresstype}/${chosen.class}; ${chosen.display_name})`);
    CITIES[lower] = result;   // see CF3 mitigation below
    return result;
}
console.warn(`[GEOCODE] No results for: ${city}`);
return null;
```

**Why rank-preserving, not "smallest settlement":** a "prefer smallest span" heuristic picks the 1-sq-mile City of London (51.5156,-0.0919) over Greater London — wrong. A city-scale threshold (0.5°) false-rejects Berlin/LA → fallback to `data[0]` (which for those is already the city, but for Salerno is the county → re-breaks). Only the *rank-preserving + reject-admin-areas* form passed all 8 live cases.

### Fix A-CF3 (P1) — stop caching unverified geocodes as permanent CITIES entries

`background/area-search.js:3100`. Writing into `CITIES` poisons the table for the SW lifetime. Use a separate short-lived cache so a future code fix or a corrected entry can take effect, and so a bad result never masquerades as a curated value:

```js
// module scope, near CITIES:
const GEOCODE_CACHE = new Map();   // dynamic, distinct from curated CITIES
// in getCoords fast-path: check GEOCODE_CACHE.get(lower) too
// on success: GEOCODE_CACHE.set(lower, result);  // NOT CITIES[lower] = result
```

### Fix B (P2) — hard discard of out-of-radius rows in the exporter

`background/data-exporter.js:316` (the `businesses.map(...)`). Only discard rows that **have** stamped center+radius+coords and exceed the radius; leave coordless and non-area-search rows untouched (CF4 — they cannot be judged):

```js
// in generateCSV, before the map:
const inRadius = businesses.filter(b => {
    const haveAll = [b.searchCenterLat, b.searchCenterLon, b.searchRadiusKm,
                     b.latitude, b.longitude].every(v => Number.isFinite(v));
    if (!haveAll) return true;                      // CF4: cannot judge → keep (current behavior)
    return haversineDistance(b.searchCenterLat, b.searchCenterLon,
                             b.latitude, b.longitude) <= b.searchRadiusKm;
});
const rows = inRadius.map(b => [ /* ...existing... */ ]);
```

Recommend gating Fix B behind a config flag (default ON) since it changes export row counts — see risk R5. Keep the existing `radiusColumns` annotation columns for the rows that survive.

### Regression test (P0)

`tests/run-area-search-geocode-node.mjs`: stub fetch with recorded Nominatim payloads for Salerno/Modena/London/Berlin/Los Angeles/Roma; assert `getCoords` returns the city node (lat/lon within 0.05° of the known city) and never the county centroid. Locks Root Cause A.

---

## Files affected

| File | Lines | Change |
|------|-------|--------|
| `background/area-search.js` | 3076-3102 | Fix A — rank-preserving settlement selection (limit=10, addressdetails, isUsableCenter) |
| `background/area-search.js` | 703-717, 3049-3055, 3100 | Fix A-CF3 — GEOCODE_CACHE map; stop poisoning CITIES |
| `background/data-exporter.js` | 247-316 | Fix B — discard out-of-radius rows (flag-gated) |
| `tests/run-area-search-geocode-node.mjs` | new | Regression lock for Root Cause A |
| `docs/codebase-map/*` | — | Per project rule: update map for `area-search.js` + `data-exporter.js` in the fix PR |

No change to `ui/area-search-modal.js` or `background/index.js` (payload/router are correct — E1/E2).

---

## Risk assessment — overall **MEDIUM**

| ID | Risk | Likelihood | Impact | Mitigation |
|----|------|-----------|--------|------------|
| R1 | Regression for hardcoded cities (Modena etc.) | Very low | High | Fast-path E4 still hits CITIES first; getCoords logic only runs on cache miss. Live-verified Modena fallback ALSO resolves to correct city (44.6458 vs hardcoded 44.6471, 0.13 km). ✓ |
| R2 | International / ambiguous queries (e.g. "Roma" = Italy vs Texas) | Low | Medium | Rank-preserving keeps Nominatim importance order → Rome IT wins (live-verified). Genuinely ambiguous names remain ambiguous (pre-existing); not a regression. Recommend exposing display_name in UI confirmation as a follow-up. |
| R3 | bbox threshold false-rejects a legitimately large city | Low | Medium | Threshold set to 1.2° (province scale), NOT city scale. London 0.84 / Berlin 0.67 / LA 0.68 all pass as settlements regardless of span (SETTLEMENT_TYPES accepted unconditionally). The threshold only gates *non-settlement* features. |
| R4 | Nominatim usage policy / rate limits | Medium | Medium | limit=1→10 does not increase request COUNT (1 request/search, area searches are infrequent). Keep the existing descriptive User-Agent (policy-compliant). GEOCODE_CACHE reduces repeat calls. No change to request frequency. |
| R5 | Fix B changes export row counts (fewer rows) | Medium | Low-Med | Gate behind config flag (default ON). CF4: coordless rows (≈81%) are NOT discarded, so the visible reduction is bounded to coord-bearing out-of-radius rows. Document the behavior change. |
| R6 | Nominatim schema drift (`addresstype` field removed) | Very low | Medium | `isUsableCenter` degrades gracefully: missing addresstype → not in either set → falls to bbox check; missing bbox → span Infinity → rejected → `data.find` falls through to `data[0]` (current behavior). No worse than today. |

**Priority:** Fix A = P0 (correctness, broad latent scope across all provincial capitals). Fix A-CF3 = P1 (cache poisoning persistence). Fix B = P2 (residual Google overflow). Regression test = P0 (ship with Fix A).

---

## Prevention strategy

1. **Test the universal path, not just the allow-list** (addresses CF6 detection gap): the 13 hardcoded cities masked a defect present for every other city. Geocode regression suite must cover *non-hardcoded* inputs.
2. **Treat external-API top-result as untrusted** (addresses Root Cause A class): any "take result[0]" from a ranked external API should validate the result *type* against the domain need (here: settlement, not administrative area).
3. **Separate observability from enforcement** (addresses Root Cause B): the radius columns were added for visibility; the team should decide enforcement explicitly rather than leaving a flagged-but-unfiltered state.
4. **Ephemeral cache for unverified data** (addresses CF3): never promote a runtime geocode into a structure that reads as curated ground-truth.

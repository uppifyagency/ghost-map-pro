# lib/geo-grid.js (468 LOC)

> **Role:** Geo-grid search utility for the Area Search feature. Given a center lat/lon and radius, generates a hexagonal (preferred) or square grid of search points, builds a Google Maps `/maps/search/<kw>/@lat,lon,zoomz` URL for each (point × keyword) pair, estimates total search time, and provides a hard-coded lookup table of 65 Italian cities with Nominatim fallback for unknown names. Spacing and zoom are auto-tuned to radius.
> **Hotspot:** the centroid + radius is the user-facing input for Area Search; this module is the planner that decides how many tabs the popup-tab fan-out will open.

## Module-level
### Imports
None. Pure JS; `geocodeCity` uses global `fetch`.

### Constants
- **`EARTH_RADIUS_KM = 6371`** (line 11).
- **`ZOOM_COVERAGE`** (lines 17–24) — mapping zoom level → approximate km visible:
  - `10: 50km`, `11: 25km`, `12: 12km (cities)`, `13: 6km`, `14: 3km (neighborhoods)`, `15: 1.5km`.
- **`DEFAULT_CONFIG`** (lines 29–35): `{gridSpacingKm: 8, zoomLevel: 13, maxPointsPerSearch: 50, delayBetweenSearches: 5000ms, resultsPerLocation: 120}`.
- **`ITALIAN_CITIES`** (lines 291–353) — see full enumeration below. **61 entries** (slightly fewer than the 65+ stated header — count below).

## Class or function-based?
**Function-based.** All exports are free functions or the constants `ITALIAN_CITIES` / `DEFAULT_CONFIG`.

## Functions

### Math helpers (private)

#### `toRadians(deg)` — line 40 / `toDegrees(rad)` — line 47
Standard `* π/180` and `* 180/π`.

#### `haversineDistance(lat1, lon1, lat2, lon2)` — line 59 (exported)
- Spherical Earth distance in km. Standard Haversine: `a = sin²(dLat/2) + cos(lat1)·cos(lat2)·sin²(dLon/2); c = 2·atan2(√a, √(1-a)); d = R·c`.

#### `destinationPoint(lat, lon, bearing, distanceKm)` — line 80 (exported)
- Computes `{lat, lon}` reached from `(lat,lon)` by traveling `distanceKm` along `bearing` (0°=N, 90°=E).
- Standard spherical formula using `asin` for new latitude and `atan2` for new longitude.

### Grid generation

#### `generateHexagonalGrid(centerLat, centerLon, radiusKm, spacingKm = 8)` — line 112
- Exported. Returns `Array<{lat, lon, distanceFromCenter}>`.
- **Algorithm:** ring-based hex grid.
  1. Add center point (distance 0).
  2. `numRings = ceil(radiusKm / spacingKm)`.
  3. For each `ring` in `1..numRings`:
     - `ringRadius = ring * spacingKm`.
     - Skip if `ringRadius > radiusKm` (line 134).
     - **`pointsInRing = ring * 6`** — characteristic hex layout: 6 around ring 1, 12 around ring 2, etc.
     - For each `i` in `0..pointsInRing-1`: bearing = `(360 / pointsInRing) * i`, compute `destinationPoint(center, bearing, ringRadius)`, then `haversineDistance`-check against `radiusKm` before keeping.
- Vertical / horizontal spacing constants are declared (lines 123–124) but **NOT USED** in the actual ring expansion — `destinationPoint` directly handles spherical geometry. The unused constants are vestigial planar-hex bookkeeping.

#### `generateSquareGrid(centerLat, centerLon, radiusKm, spacingKm = 8)` — line 167
- Exported. Returns same shape as hex.
- **Algorithm:** `stepsPerSide = ceil(radiusKm * 2 / spacingKm)`. Two nested loops `i, j ∈ [-stepsPerSide, +stepsPerSide]`:
  - North offset `= i * spacingKm` (via `destinationPoint(center, 0, northOffset)`).
  - East offset `= j * spacingKm` from the intermediate (`bearing 90`).
  - Haversine-filter against `radiusKm`.
- Sorts by `distanceFromCenter` ascending (line 197) — hex grid does not sort.

### URL / batch

#### `generateSearchUrl(lat, lon, keyword, zoom = 13)` — line 211
- Exported. Returns `https://www.google.com/maps/search/<encodeURIComponent(keyword)>/@<lat6f>,<lon6f>,<zoom>z`. `.toFixed(6)` is the 6-decimal precision (~10cm).

#### `generateAllSearchUrls(config)` — line 229
- Exported. Returns array of `{url, keyword, lat, lon, pointIndex, distanceFromCenter}`.
- Calls `generateHexagonalGrid` (square grid is not used by this entry point).
- Cartesian product: `points × keywords`. So N points × M keywords = N·M URLs.
- `console.log` (NOT `logger`) at lines 242 and 260 — direct console because this file does not import `logger`.

#### `estimateSearchTime(numPoints, numKeywords, delaySeconds = 5)` — line 273
- Exported. Returns `{totalSearches, totalSeconds, formatted: "Xh Ym" or "Ym", estimatedBusinesses: totalSearches * 80}`. The `* 80` is the rough heuristic (~80 businesses per search).

### City lookup

#### `lookupCity(cityName)` — line 360
- Exported. Lowercases + trims input, returns `ITALIAN_CITIES[normalized]` or `null`.

#### `geocodeCity(cityName, country = 'Italy')` — line 371
- Exported, async. Returns `{lat, lon, displayName} | null`.
- **First** tries `lookupCity` (local table).
- **Fallback:** `https://nominatim.openstreetmap.org/search?q=<encoded>&format=json&limit=1` with `User-Agent: GhostMapPro/1.0`. Returns first result.
- `console.error` on fetch throw, returns null.

### Spacing / zoom auto-tuning

#### `calculateOptimalSpacing(radiusKm)` — line 418
- Exported. Step function:
  - `≤ 10km` → 3 km.
  - `≤ 25km` → 5 km.
  - `≤ 50km` → 8 km.
  - `≤ 100km` → 12 km.
  - else 15 km.

#### `calculateOptimalZoom(spacingKm)` — line 429
- Exported. Step function:
  - `≤ 3km spacing` → zoom 14.
  - `≤ 5km` → 13.
  - `≤ 10km` → 12.
  - else 11.

## Italian cities — 61 entries (`ITALIAN_CITIES`, lines 291–353)

| Key | lat | lon | Display name |
|---|---|---|---|
| roma | 41.9028 | 12.4964 | Roma |
| milano | 45.4642 | 9.1900 | Milano |
| napoli | 40.8518 | 14.2681 | Napoli |
| torino | 45.0703 | 7.6869 | Torino |
| palermo | 38.1157 | 13.3615 | Palermo |
| genova | 44.4056 | 8.9463 | Genova |
| bologna | 44.4949 | 11.3426 | Bologna |
| firenze | 43.7696 | 11.2558 | Firenze |
| bari | 41.1171 | 16.8719 | Bari |
| catania | 37.5079 | 15.0830 | Catania |
| venezia | 45.4408 | 12.3155 | Venezia |
| verona | 45.4384 | 10.9916 | Verona |
| messina | 38.1938 | 15.5540 | Messina |
| padova | 45.4064 | 11.8768 | Padova |
| trieste | 45.6495 | 13.7768 | Trieste |
| brescia | 45.5416 | 10.2118 | Brescia |
| parma | 44.8015 | 10.3279 | Parma |
| modena | 44.6471 | 10.9252 | Modena |
| reggio emilia | 44.6989 | 10.6297 | Reggio Emilia |
| reggio calabria | 38.1113 | 15.6474 | Reggio Calabria |
| perugia | 43.1107 | 12.3908 | Perugia |
| ravenna | 44.4184 | 12.2035 | Ravenna |
| livorno | 43.5485 | 10.3106 | Livorno |
| cagliari | 39.2238 | 9.1217 | Cagliari |
| foggia | 41.4621 | 15.5444 | Foggia |
| rimini | 44.0678 | 12.5695 | Rimini |
| salerno | 40.6824 | 14.7681 | Salerno |
| ferrara | 44.8381 | 11.6198 | Ferrara |
| sassari | 40.7259 | 8.5556 | Sassari |
| latina | 41.4676 | 12.9037 | Latina |
| giugliano | 40.9281 | 14.1956 | Giugliano in Campania |
| monza | 45.5845 | 9.2744 | Monza |
| siracusa | 37.0755 | 15.2866 | Siracusa |
| pescara | 42.4618 | 14.2161 | Pescara |
| bergamo | 45.6983 | 9.6773 | Bergamo |
| trento | 46.0748 | 11.1217 | Trento |
| forlì | 44.2227 | 12.0407 | Forlì |
| vicenza | 45.5455 | 11.5354 | Vicenza |
| terni | 42.5636 | 12.6427 | Terni |
| bolzano | 46.4983 | 11.3548 | Bolzano |
| novara | 45.4469 | 8.6220 | Novara |
| piacenza | 45.0526 | 9.6930 | Piacenza |
| ancona | 43.6158 | 13.5189 | Ancona |
| arezzo | 43.4633 | 11.8797 | Arezzo |
| udine | 46.0711 | 13.2346 | Udine |
| cesena | 44.1391 | 12.2464 | Cesena |
| lecce | 40.3516 | 18.1718 | Lecce |
| pesaro | 43.9096 | 12.9131 | Pesaro |
| alessandria | 44.9131 | 8.6150 | Alessandria |
| la spezia | 44.1025 | 9.8241 | La Spezia |
| pisa | 43.7228 | 10.4017 | Pisa |
| lucca | 43.8430 | 10.5027 | Lucca |
| como | 45.8081 | 9.0852 | Como |
| treviso | 45.6669 | 12.2420 | Treviso |
| varese | 45.8206 | 8.8257 | Varese |
| prato | 43.8777 | 11.1024 | Prato |
| taranto | 40.4644 | 17.2470 | Taranto |
| asti | 44.9007 | 8.2069 | Asti |
| ragusa | 36.9269 | 14.7255 | Ragusa |
| cremona | 45.1336 | 10.0245 | Cremona |
| cuneo | 44.3845 | 7.5427 | Cuneo |

**Caveats / observations:**
- Keys are lowercase ASCII, but `forlì` (line 328) retains the grave accent — `lookupCity('Forlì'.toLowerCase())` matches; `'forli'` would NOT.
- `giugliano` key (line 322) is the short form but display name is `Giugliano in Campania`.
- Multi-word keys `reggio emilia`, `reggio calabria`, `la spezia` are case-sensitive on the space (no aliasing).

## Bounding box vs centroid handling
This module is **centroid-based**: input is always `(centerLat, centerLon, radiusKm)`. Neither grid generator accepts a bounding box (N/S/E/W). Callers wanting bbox semantics must convert: take the centroid of the bbox and use half the diagonal as radius.

The Haversine post-filter inside each grid generator ensures generated points stay within a CIRCULAR region — the "radius" is true geodesic distance, not a planar approximation. Hex/square nominal positions can fall outside the circle near the corners; those are dropped.

## Exports
Named (lines 437–451): `generateHexagonalGrid, generateSquareGrid, generateSearchUrl, generateAllSearchUrls, estimateSearchTime, haversineDistance, destinationPoint, lookupCity, geocodeCity, calculateOptimalSpacing, calculateOptimalZoom, ITALIAN_CITIES, DEFAULT_CONFIG`.
Default (lines 454–467): convenience object **omits** `destinationPoint` and `generateSearchUrl` (probably oversight — both are useful externally and present in named exports).

## SW eviction
SAFE. All state is module-constant. No timers, no mutable singletons.

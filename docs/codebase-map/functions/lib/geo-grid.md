# lib/geo-grid.js (57 LOC)

> **Role:** Minimal geo utility module — exposes only the Haversine great-circle distance. Slimmed in GRID-01 (2026-06-10) from a ~460-LOC dead "GeoGrid Search Utility" fork: production never imported the grid/URL/geocoding machinery (the live grid is `generateGrid` in background/area-search.js; the live geocoder is `getCoords` there). Sole production consumer: background/data-exporter.js (radius filter on export rows) imports `haversineDistance`.

## Module-level
### Imports
None. Pure JS.

### Constants
- **`EARTH_RADIUS_KM = 6371`** (line 25) — module-private.

## Class or function-based?
**Function-based.** Two free functions; one exported.

## Public API

### `haversineDistance(lat1, lon1, lat2, lon2)` — line 42
- **Params:** latitudes/longitudes in decimal degrees.
- **Returns:** great-circle distance in kilometers (spherical Earth, R = 6371 km).
- **Algorithm:** standard Haversine — `a = sin²(dLat/2) + cos(lat1)·cos(lat2)·sin²(dLon/2); c = 2·atan2(√a, √(1-a)); d = R·c`.
- **Notes:** pure, no I/O, no state.

## Private helpers

### `toRadians(degrees)` — line 30
Standard `* π/180` conversion used by `haversineDistance`.

## Exports
- Named (line 55): `haversineDistance`.
- Default (line 57): `{ haversineDistance }`.

## SW eviction
SAFE. Module-constant state only. No timers, no mutable singletons.

## Recent fixes referenced
- **GRID-01 (2026-06-10):** deleted the entire dead fork — `generateHexagonalGrid` (hung forever at `spacingKm=0`: `numRings = ceil(r/0) = Infinity`, probe-confirmed), `generateSquareGrid`, `generateSearchUrl`/`generateAllSearchUrls`, `estimateSearchTime`, `lookupCity`, `geocodeCity` (duplicate Nominatim path), `calculateOptimalSpacing`/`calculateOptimalZoom`, `ITALIAN_CITIES`, `DEFAULT_CONFIG`, `destinationPoint`. Only `toRadians` + `haversineDistance` remain. `tests/verify_grid_logic.js`, which validated a THIRD copy of the grid logic, was also deleted. Old code recoverable from git history.

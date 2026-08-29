# lib/businessFoundGuards.js — function-level map

## Overview
**Role:** Chrome-free seams for BUG-4. The module keeps sender-side `business_found` dedupe separate from service-worker wiring and provides manually advanced, per-window counters.

## Constants
- `BUSINESS_FOUND_VOLATILE_FIELDS` (line 8) — fields excluded from the content fingerprint (`timestamp`).
- `DEFAULT_BUSINESS_FOUND_DEDUPE_CAP` (line 9) — default bounded sender state: 1000 identity+content entries.
- `DEFAULT_BUSINESS_FOUND_WINDOW_MS` (line 10) — default telemetry window: 60 seconds.

## Internal helpers
- `stableSerialize(value)` (line 12) — deterministic serialization with sorted object keys and circular-reference handling for content fingerprints.
- `firstPresentIdentity(business, identityFields)` (line 33) — selects the first non-empty identity field and returns its namespaced key.
- `contentWithoutIdentity(business, identityField, volatileFields)` (line 45) — removes the selected identity and volatile fields before fingerprinting.
- `boundedNumber(value, fallback)` (line 53) and `positiveFiniteNumber(value, fallback)` (line 57) — validate configurable caps and window durations.

## Public functions
### `createBusinessFoundDedupe(options)` — line 69
- **Returns:** `{shouldSend, observe, clear, size, getStateSize}`.
- **Decision:** `shouldSend(observation)` accepts the first identity+content pair, suppresses an identical repeat, and accepts a repeat when content adds a field. Observations without identity always pass.
- **Identity:** defaults to `googleMapsUrl`, `placeId`, then `cid`; identity is paired with stable serialized content, not used alone.
- **State:** an insertion-ordered `Map` capped by `maxEntries`/`cap` (default 1000). Repeated entries refresh recency; oldest entries are evicted over the cap. The content script owns this volatile per-page state.

### `createBusinessFoundTelemetry(options)` — line 123
- **Returns:** manually driven counters and aliases (`recordReceived`, `recordWrite`, `recordTimeout`, `rollover`, `tick`, `flush`, `snapshot`, `getReports`).
- **Counters:** `received`, `writes`, and `timeouts` are tracked independently for each window.
- **Scheduling:** creates no timer. The caller drives `tick()`/`flush()`, so the seam stays pure and usable across Node, content-script, and service-worker lifetimes.
- **Isolation:** `onWindow(report)` runs inside a guard; telemetry errors cannot alter message handling. Rollover resets the counters and reports the completed window.

## Consumers
- `content/gmb/index.js:14` imports the dedupe seam, constructs it at `content/gmb/index.js:22`, and gates sends at `content/gmb/index.js:308`.
- `background/index.js:46` imports telemetry, constructs and schedules it at `background/index.js:202`, `:208`, and records received/writes/timeouts at `:849`, `:857`, and `:962`.

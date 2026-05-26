# lib/enrichmentRetryQueue.js (201 LOC)

> **Role:** Closes the race between `business_found` (list-card scrape) and `business_enrichment` (`/maps/preview/place` fetch result). Both messages arrive at the SW from independent channels (DOM observer + MAIN-world fetch); when enrichment arrives BEFORE `saveBusiness` commits the row, the IDB lookup misses and the payload would otherwise be dropped silently (v9.9.0 measured ~2–3% loss). This module is the retry scheduler: enqueue `(dbKey, payload)` on miss, schedule 3 timer retries at 500 / 1000 / 2000 ms, hard-expire at 30 s, additively merge re-enqueues, cap at 200 in-flight entries with FIFO eviction.
> **Hotspot:** v9.10 (2026-05-07). On the data-integrity path (silently lost enrichments meant phone/website columns came back empty). B11-6 cluster re-evaluation downgraded this from HOT to SAFE-BY-SEMANTICS for SW persistence — see "SW eviction" below.

## Module-level
### Imports (line 33)
- `logger` from `./utils.js`.

### Constants
- **`MAX_QUEUE_SIZE = 200`** (line 35) — FIFO eviction triggers when queue would exceed this.
- **`MAX_AGE_MS = 30_000`** (line 36) — hard expiry per entry (covers SW dormancy edge case).
- **`RETRY_SCHEDULE_MS = [500, 1000, 2000]`** (line 37) — three retry timer offsets.

### Module-level state
- **`enrichmentRetryQueue`** (line 199, exported) — singleton instance of `EnrichmentRetryQueue`.
- **`EnrichmentRetryQueue`** class (line 199, also exported for tests).

## Class or function-based?
**Class-based.** `class EnrichmentRetryQueue` with one singleton instance.

## Class `EnrichmentRetryQueue`

### Constructor — line 70
- `this._items = new Map()` — `dbKey → entry` where `entry = {payload, attempts, firstSeenAt, timers}`.
- `this._stats = {enqueued, drained, expired, capacityHits}` — counters.

### Methods

#### `enqueue(dbKey, payload, onRetry)` — line 86
- Public, sync, returns `undefined`.
- **Type guard** (line 87): `!dbKey || !payload || typeof onRetry !== 'function'` → no-op.
- **Same-key re-enqueue → additive merge** (lines 89–101):
  - Looks up existing entry. If present, MERGES `payload.fields` into `existing.payload.fields`.
  - **Merge strategy (lines 92–98):** for each incoming `(k, v)`: only writes when `v != null && v !== ''` AND the existing slot is `null/undefined/''`. **Populated values are never overwritten with empty.** This is the "additive merge" — protects against a second snapshot that has fewer fields than the first.
  - Returns immediately — does NOT schedule new timers (the existing ones still fire for the merged payload).
- **Capacity check** (lines 103–108): if `size >= 200`, gets `keys().next().value` (oldest in insertion order — Map preserves insertion order, so this is FIFO) and `_dropEntry(oldestKey)`. Logs `[RETRY] queue full (200), evicted oldest: <key>` at INFO level — explicit canary for upstream issues.
- **Entry construction** (lines 110–124):
  - `{payload, attempts: 0, firstSeenAt: Date.now(), timers: []}`.
  - Three retry timers scheduled via `setTimeout(_fireRetry, ms)` for each `ms` in `[500, 1000, 2000]`. Timer handles appended to `entry.timers`.
  - One expiry timer scheduled via `setTimeout(_expire, 30000)`. Also appended to `entry.timers`.
  - Total: 4 timers per entry. `_dropEntry` clears all four on resolution.
- `_stats.enqueued++`.

#### `takeIfReady(dbKey)` — line 137
- Public, sync, returns the queued `payload` or `null`.
- **Purpose:** called from `handleBusinessFound` IMMEDIATELY after a successful save, to drain the queued enrichment synchronously without waiting for the next timer tick.
- If entry exists: computes `waitMs`, calls `_dropEntry(dbKey)` (clears all timers), increments `_stats.drained`, logs `[RETRY] drained <key> via post-save hook (waited <ms>ms)` at INFO, returns `entry.payload`.
- Caller is responsible for actually applying the merge against the freshly-saved record.

#### `_fireRetry(dbKey, onRetry)` — line 147
- Private, async. Timer callback for the 3-retry schedule.
- Re-fetches entry; if it's gone (drained by `takeIfReady` or a previous fire), early-return.
- `entry.attempts++`.
- `const ok = await onRetry(dbKey, entry.payload)` — caller-supplied retry handler returns true on success.
- On `ok === true`: same drain flow as `takeIfReady` (drop entry, increment drained, log timer-drain attempt count + waitMs).
- Catches `onRetry` throws → `logger.warn('[RETRY] callback threw for <key>: <msg>')`. Entry stays in queue; remaining timers may still succeed.

#### `_expire(dbKey)` — line 164
- Private, sync. Timer callback for the 30 s hard expiry.
- Drops entry, increments `_stats.expired`, logs `[RETRY] expired <key> after <ms>ms (3 attempts)` at INFO.

#### `_dropEntry(dbKey)` — line 173
- Private, sync. Central teardown: `clearTimeout` for each of the entry's 4 timers, then `_items.delete(dbKey)`. Idempotent.

#### `getStats()` — line 180
- Public, sync. Returns `{size: _items.size, enqueued, drained, expired, capacityHits}`.

#### `_reset()` — line 188
- Test-only. Clears all timers and all state.

## The 3-timer retry policy summarized
| Trigger | Action |
|---|---|
| t = 0 ms | enqueue, 4 timers scheduled |
| t = 500 ms | `_fireRetry` attempt 1 |
| t = 1000 ms | `_fireRetry` attempt 2 |
| t = 2000 ms | `_fireRetry` attempt 3 |
| t = 30000 ms | `_expire` — entry dropped, attempts logged |
| any time | `takeIfReady` (post-save hook) drains synchronously |

## Field merge strategy (additive)
- Lines 91–98. Per re-enqueue:
  - Source: `incoming = payload.fields || {}`.
  - Target: cloned `merged = { ...existing.payload.fields }`.
  - For each `[k, v]` in incoming: write `merged[k] = v` ONLY when `v` is non-null, non-empty-string AND target slot is null/empty.
- Result: never loses a populated value, never overwrites with empty, accumulates fields across multiple enrichment snapshots.

## 200-entry cap eviction
- FIFO based on Map insertion order (lines 103–108).
- `_items.keys().next().value` returns the oldest key; `_dropEntry` clears its timers + removes.
- Increments `_stats.capacityHits` — exposed via `getStats()` for telemetry dashboards.
- The eviction logs at INFO level deliberately ("a full queue is a canary for upstream issues" — header comment line 30).

## SW eviction — B11-6 cluster re-evaluation (2026-05-10)
**Classified SAFE-BY-SEMANTICS** (downgraded from HOT in §11.5 triage). See comment block at lines 39–67.

Two reasons not to persist:
1. **Race window is sub-second.** Items + timers exist only during the gap between `business_found` and `business_enrichment` messages, both arriving on independent channels during an active scrape. The continuous message stream keeps the SW alive; eviction during this sub-second window is statistically negligible.
2. **Architectural barrier:** items carry an `onRetry` callback (closure from `background/index.js`) that is NOT JSON-serializable. Persisting to `chrome.storage.session` would force an API change — register a default retry handler at module load — significant surface change for a sub-second race.

Marker comments:
- Line 66–68: `SW-EVICTION-SAFE: items + timers die with the SW; the design assumes eviction during a sub-second race is statistically negligible AND the onRetry callbacks are non-serializable (architectural barrier to fix).`
- Line 197–198: `SW-EVICTION-SAFE: singleton dies with SW; loss documented as acceptable by design`.

If production telemetry ever shows non-trivial loss on this path, the comment block flags it for revisit.

## Exports
- `export const enrichmentRetryQueue = new EnrichmentRetryQueue()` (line 199) — singleton.
- `export { EnrichmentRetryQueue }` (line 200) — class for tests.

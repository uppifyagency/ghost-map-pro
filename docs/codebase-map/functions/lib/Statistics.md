# lib/Statistics.js — Function Map

## Overview

Crawler telemetry singleton. Tracks request counts, durations (rolling
window of 100), per-domain success/failure, retry histogram, percentiles,
selector strategy decay (R10), error categorisation, and memory peak.

- **Path**: `lib/Statistics.js`
- **LOC**: 1117
- **MV3 SW eviction policy** (lines 39-65, 475-484): `SAFE-BY-SEMANTICS`.
  M8-BUG6 explicitly **removed** `persist()/restore()` because `restore()` was
  a no-op and `persist()` wrote unread data. Telemetry is ephemeral by design;
  re-instating persistence would reintroduce the anti-pattern.
- **Exports**: `setSessionPoolForStats`, `CrawlerStatistics` (class),
  `getStatistics`, `configureStatistics` (LC-4, ATP 2026-07-17: authoritative reconfigure),
  `resetStatistics`, `resetStatisticsForTest`, default `CrawlerStatistics`.

## Module-level

| Symbol | Lines | Purpose |
|---|---|---|
| `_sessionPoolRef` | 24 | Late-bound SessionPool ref to dodge circular import |
| `setSessionPoolForStats(sessionPool)` | 30-33 | Register SessionPool for `getStats()` to pull session counters from it |
| `_instance` (singleton) | 1088 | Backing var for `getStatistics()` |
| `getStatistics(options)` | 1095-1100 | Lazy singleton accessor |
| `configureStatistics(options)` | 1119-1135 | LC-4 (ATP 2026-07-17): authoritative reconfigure — creates or reconfigures live instance, guaranteeing config wins |
| `resetStatistics()` | 1140-1146 | SL-002 — calls `reset()` then `stop()` |
| `resetStatisticsForTest()` | 1149-1155 | Test-only reset — stop + nullify |

## `CrawlerStatistics` — Public API

### Lifecycle

| Method | Lines | Notes |
|---|---|---|
| `constructor(options)` | 72-80 | `logIntervalSecs ?? 60`, calls `reset()` |
| `reconfigure(options)` | 83-100 | LC-4 (ATP 2026-07-17): re-apply config to live instance (mirror of AutoScaler.reconfigure). Overwrites only keys present in `options` via generic `Object.keys()` loop. Does NOT re-arm timer (called before `start()` in real init sequence). |
| `reset()` | 105-180 | Re-initialises every counter (see Metrics table) |
| `start()` | 186-213 | Guarded by `_isStarted` to prevent leak from duplicate calls. Starts `setInterval(logProgress + every 5th call logCrawleeStats, logIntervalSecs * 1000)` |
| `stop()` | 218-227 | Clears interval, resets `_isStarted` so restart is allowed |

### Recording

| Method | Lines | Records |
|---|---|---|
| `recordRequest(data)` | 240-308 | `requestsTotal`, success/fail, retry, rolling `requestDurations[100]`, min/max/avg, bytes, emails, errors (via `_categorizeError`), domain stats (via `_updateDomainStats`), memory check |
| `recordSelectorTelemetry(snapshot, opts)` | 324-374 | R10 — see "R10 selector decay" below |
| `ingestSelectorTelemetryBatch(payload)` | ~394-440 | **M8 FIX (2026-08-18)** — idempotent wrapper over `recordSelectorTelemetry(…, {deltaMode:false})` for the SW `selector_telemetry` handler. Dedups on `payload.batchId` via `_seenTelemetryBatchIds` (Set, FIFO-pruned at 500 — ~8h of 60s batches). IN MEMORY BY DESIGN: the seen-set shares the lifetime of the counters it protects (M8-BUG6 removed persistence), so a post-eviction re-ingest of a retransmitted batch is RECOVERY of wiped counters, not double counting; persisting ids without counters would turn that into permanent loss. Payloads without `batchId` record unconditionally (legacy compat). Returns `{ok, deduped}`. Test: `tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs` (M8.4/M8.5). |
| `recordEmail(validated)` | 417-422 | Increments `emailsFound`, optionally `emailsValidated` |
| `recordWebsiteExtracted()` | 427-429 | Increments `websitesExtracted` |
| `recordBusinessProcessed(foundEmail)` | 435-440 | Increments `businessesProcessed`, optionally `businessesWithEmail` |
| `recordSessionEvent(event)` | 446-452 | `created` or `retired` |
| `recordRetrySuccess(retryCount)` | 462-474 | CRAWLEE 1.1 — bumps histogram bucket; logs milestone every 50 |

### Readers / reports

| Method | Lines | Returns |
|---|---|---|
| `getRetryDistribution()` | 480-490 | Array of `{retries, count, percentage, label}` |
| `logRetryHistogram()` | 495-508 | Logs distribution to logger |
| `calculatePercentiles()` | 518-546 | CRAWLEE 1.4 — returns `{p50,p75,p90,p95,p99}` or `null` if <5 samples |
| `logPercentiles()` | 551-559 | Prints percentiles |
| `getDomainHealth(domain)` | 570-586 | Per-domain `{successRate, avgDuration, isHealthy, consecutiveFailures}` |
| `getUnhealthyDomains(threshold=50)` | 593-615 | Domains with ≥3 requests AND (rate < threshold OR ≥3 consecutive fails) |
| `logDomainHealth()` | 620-635 | Logs top-3 unhealthy or "all healthy" |
| `getStats()` | 641-750 | Full summary aggregating all metrics + session pool ref |
| `getDomainStats(limit=10)` | 757-771 | Top N domains by total requests |
| `logProgress()` | 776-799 | Pretty-box console summary |
| `getCompactStats()` | 805-810 | One-line UI string |
| `logCrawleeStats()` | 820-862 | Combined CRAWLEE-features report |
| `getCrawleeStats()` | 868-880 | Structured CRAWLEE subset of `getStats()` |
| `getSelectorDecayReport()` | 384-411 | R10 — per-field `classShare` |

### Internal helpers

| Method | Lines | Purpose |
|---|---|---|
| `_updateDomainStats(domain, success, duration, emailsFound)` | 894-954 | Domain bucket update + P2-010 eviction + CRAWLEE 2.4 consecutive-failure tracking |
| `_getTopErrorDomains(limit)` | 960-971 | Sorted by `failed` desc |
| `_categorizeError(error)` | 977-1027 | Pattern-matches message to bucket (cloudflare/rate_limit/timeout/forbidden/not_found/server_error/network/dns/ssl/other) — see LIB-17 below |
| `_checkMemory()` | 1033-1040 | Reads `performance.memory.usedJSHeapSize`, updates peak |
| `_calculateAverage(arr)` | 1046-1049 | Mean |
| `_formatDuration(ms)` | 1055-1067 | Human-readable `Xh Ym Zs` |
| `_formatBytes(bytes)` | 1073-1081 | KB/MB/GB |

## Metrics tracked (per `reset()`, lines 88-177)

| Bucket | Type | Notes |
|---|---|---|
| `requestsTotal/Finished/Failed/Retried/Skipped` | counter | |
| `emailsFound/Validated`, `websitesExtracted`, `businessesProcessed/WithEmail` | counter | |
| `requestDurations[]` | array | Rolling window, capped at 100 (line 268) |
| `avgRequestDuration`, `min/maxRequestDuration` | scalar | Recomputed per request |
| `bytesDownloaded`, `pagesDownloaded` | counter | |
| `errorsByType` | `Map<string,number>` | Buckets from `_categorizeError` |
| `domainStats` | `Map<domain, stats>` | See eviction below |
| `sessionsCreated/Retired` | counter | |
| `rateLimitHits`, `cloudflareBlocks`, `timeouts` | counter | Cross-tagged from `_categorizeError` |
| `peakMemoryUsage` | scalar | |
| `retryHistogram[6]` | array | CRAWLEE 1.1 — buckets `[0,1,2,3,4,5+]` retries |
| `unhealthyDomains` | `Set<string>` | CRAWLEE 2.4 |
| `selectorHits` | `Map<sig, {hits,attempts,lastHitAt}>` | R10 |
| `selectorClassHitsByField` | `Map<field, number>` | R10 brittle-selector tally |
| `selectorTotalHits/Attempts` | scalar | R10 |

## P2-010 eviction policy (lines 894-917)

Implemented inside `_updateDomainStats`:

- `MAX_TRACKED_DOMAINS = 500` (line 902, intentionally local — SL-010 comment)
- `EVICTION_AGE_MS = 30 * 60 * 1000` (30 min, line 903)
- **Trigger**: only when `domainStats.size >= 500` AND on the next
  `_updateDomainStats` call.
- **Rule**: scans every entry; deletes any `now - s.lastSeen > 30 min`.
  No deletion if every domain is fresh — size cap is therefore soft.
- Logs eviction count at debug level (line 915).
- `lastSeen` is touched on every recorded request for that domain (line 938).

## BUG-Stats-Percentile-Falsy-Zero fix (lines 524-532)

In `calculatePercentiles`:
```js
const getPercentile = (p) => sorted[Math.floor(len * p)] ?? sorted[len - 1];
```

**Why `??` vs `||` matters**: pre-fix used `||`. For a sorted array
`[0,0,0,0,5000]`, `sorted[Math.floor(5*0.5)] === sorted[2] === 0` is
falsy, so `||` fell back to `sorted[len-1] === 5000`. Result: p50
reported as 5000 (the max) instead of 0. Legitimate zero-duration
samples (cached responses) poisoned every percentile.

With `??` the fallback only triggers on `undefined/null`. Since
`sorted` is dense, the fallback now only fires for `p=1.0`
(`Math.floor(len*1) === len` → out of bounds), which isn't requested.
Regression test: `tests/run-statistics-pure-logic-node.mjs` Test 1.

## R10 selector decay detection (lines 324-411)

**Purpose**: detect imminent Google Maps DOM changes by watching the ratio
of brittle CSS-class selectors vs. semantic-anchor selectors actually
producing hits.

**Algorithm in `recordSelectorTelemetry`**:

1. For each `{signature, hits, attempts, lastHitAt}` entry:
2. Default `deltaMode = true` → treat snapshot as a monotonic counter and
   accumulate `Math.max(prior, entry)` to prevent double-counting when the
   same engine instance is sampled twice (lines 336-339).
3. Compute `hitDelta` / `attemptDelta` from prior state.
4. Parse signature with regex `/^([^|]+)\|selector:(.+)$/` (line 360) →
   `field`, `selector`.
5. **Brittle classification** (lines 363-371): selector is brittle iff
   `/\.[A-Za-z0-9_-]+/` (has CSS class) AND NOT
   `/\[(?:aria-|role|data-)/i` (semantic anchor).
   Examples in comments: `h1.DUwDvf` BRITTLE, `[role=heading]` not brittle.
6. Brittle hits accumulate per-field in `selectorClassHitsByField`.

**`getSelectorDecayReport()`** returns `{totalHits, classHits, classShare,
byField}` where `byField[f].classShare = classHits / totalHits`. High
share = brittle fallbacks are bearing load = UI change imminent.

## CRAWLEE 1.1 retry histogram (lines 458-508)

- Fixed-size array of 6 buckets (`retryHistogram[0..5]`); retries beyond 5
  clamp to index 5 (line 463).
- Index 0 = "first attempt success", which `getRetryDistribution` labels
  specially (line 488).
- Every 50 total records, logs first-attempt rate to UI (lines 468-472).

## CRAWLEE 2.4 domain health (lines 562-635, 947-952)

- A domain becomes "unhealthy" when `consecutiveFailures >= 3` (added to
  `unhealthyDomains` Set at line 951) OR when success rate `< threshold`
  (default 50%) given ≥3 samples (lines 597-608).
- Success resets `consecutiveFailures = 0` (line 943).
- Warning logged exactly on the transition to 3 consecutive failures
  (lines 949-952) — not repeatedly.

## LIB-17 explicit network error keywords (lines 998-1018)

Pre-fix: `_categorizeError` "network" branch matched substring `'failed'`,
absorbing unrelated errors ("login failed", "validation failed", etc.).
Fix: explicit transport-layer keywords only:
`network`, `failed to fetch`, `net::err`, `connection refused`,
`econnrefused`, `econnreset`, `socket hang up`. DNS/SSL branches handle
their own buckets below.

## Fixes referenced

| Tag | Lines | What |
|---|---|---|
| M8-BUG6 | 39-65, 210, 882-884 | Removed broken `persist/restore` |
| SL-002 | 1103-1114 | `resetStatistics()` corrected from `stopAutoLog()` |
| SL-010 | 895-900 | `MAX_TRACKED_DOMAINS` kept local, not in CONFIG |
| P2-010 | 901-917 | 500-domain cap + 30-min eviction |
| CRAWLEE 1.1 | 150-153, 458-508, 729-732 | Retry histogram |
| CRAWLEE 1.4 | 510-559, 735-737 | Percentiles |
| CRAWLEE 2.4 | 155-159, 562-635, 947-952 | Domain health + consecutive-fail tracking |
| BUG-Stats-Percentile-Falsy-Zero | 524-532 | `??` vs `||` |
| R10 (TIER A) | 161-176, 324-411 | Selector decay |
| LIB-17 | 998-1018 | Explicit network keywords |
| B11-6 cluster | 39-65 | MV3 SW eviction classification |

# lib/RequestContext.js — Function Map

## Overview

Unified per-request context object passed to every handler. Encapsulates
request metadata, session ref, response, timing, extracted data, and a
context-aware logger that prefixes every line with `[<id8>|<domain>]`.
`RequestContextPool` is a companion singleton tracking active + recent
completed contexts.

- **Path**: `lib/RequestContext.js`
- **LOC**: 574
- **CRAWLEE feature**: 2.3
- **Exports**: class `RequestContext`, `createContext`,
  `createBusinessContext`, `createPageContext`, class `RequestContextPool`,
  `getContextPool`.

## `RequestContext` — Public API

### Construction (lines 40-118)

| Field | Initial | Notes |
|---|---|---|
| `request.id` | `options.id` or `_generateId()` | Format: `req_<base36 ts>_<7 random chars>` |
| `request.url` / `loadedUrl` | `options.url` | `loadedUrl` updated after redirects |
| `request.uniqueKey` | `options.uniqueKey` or `_normalizeUrl()` | Lowercase host + path, strip trailing slash |
| `request.method` | `options.method || 'GET'` | |
| `request.headers` / `userData` / `label` | options | `label` default `'default'` |
| `request.retryCount` / `maxRetries` | `0` / `3` | |
| `request.noRetry` | `false` | |
| `request.errorMessages[]` | `[]` | Per-attempt error entries |
| `request.handledAt` | `null` | Set in `complete()` to ISO string |
| `domain` / `protocol` / `pathname` | Parsed via `new URL()`, with try/catch fallback `'unknown'`/`'https:'`/`'/'` | lines 63-72 |
| `session` / `sessionId` | `options.session ?? null` / `options.session?.id \|\| null` | **BUG-Bulk-Falsy-Defaults** — line 78 |
| `response` / `html` / `contentType` / `contentLength` | `null` / `null` / `null` / `0` | Populated in `completeFetch` |
| `startTime` / `endTime` / `fetchDuration` / `processingDuration` | `Date.now()` / `null` / `null` / `null` | |
| `state` | `'pending'` | One of `pending/fetching/processing/completed/failed/skipped` |
| `wasRetried` / `skipReason` | `false` / `null` | |
| `extractedData` | `{emails:[], phones:[], socialLinks:{}, metadata:{}}` | |
| `log` | `_createLogger()` | Prefixed logger (see below) |

### Lifecycle / state transitions (lines 120-189)

| Method | Lines | State change | Side-effects |
|---|---|---|---|
| `startFetch()` | 127-130 | → `fetching` | Sets `fetchStartTime` |
| `completeFetch(response, html)` | 137-159 | → `processing` | Computes `fetchDuration`, stores response summary (status, ok, headers, redirected, url), html, contentType, contentLength; updates `loadedUrl` if redirected |
| `complete()` | 164-169 | → `completed` | Sets `endTime`, `handledAt` (ISO), computes `processingDuration` |
| `fail(error)` | 175-179 | → `failed` | Sets `endTime`, calls `pushErrorMessage(error)` |
| `skip(reason)` | 185-189 | → `skipped` | Sets `skipReason`, `endTime` |

### Error tracking (lines 191-224)

| Method | Lines | Purpose |
|---|---|---|
| `pushErrorMessage(error)` | 199-207 | Append `{message, stack, timestamp, retryCount}` to `request.errorMessages` |
| `getLastError()` | 213-216 | Tail of array or `null` |
| `hasErrors()` | 222-224 | `errorMessages.length > 0` |

### Data extraction (lines 226-274)

| Method | Lines | Notes |
|---|---|---|
| `addEmails(emails)` | 234-241 | Dedupes via `includes` (linear scan; OK for small lists) |
| `addPhones(phones)` | 247-254 | Same dedup pattern |
| `addSocialLink(platform, url)` | 261-265 | Single value per platform key |
| `addMetadata(key, value)` | 272-274 | Free-form |

### Metrics / utilities (lines 276-343)

| Method | Lines | Returns |
|---|---|---|
| `getDuration()` | 284-286 | `(endTime || Date.now()) - startTime` |
| `canRetry()` | 292-295 | `!noRetry && retryCount < maxRetries` |
| `incrementRetry()` | 300-303 | `retryCount++`, `wasRetried = true` |
| `toJSON()` | 309-333 | Serialisable summary (no html, no headers); used by Pool when archiving |
| `toString()` | 339-343 | `[id] domain/path (status, durationms)` |

### Private helpers (lines 345-409)

| Method | Lines | Purpose |
|---|---|---|
| `_generateId()` | 353-357 | `req_<ts base36>_<7-char rand>` |
| `_normalizeUrl(url)` | 363-373 | Lowercase host + path (drops trailing `/`); fallback lower-cased raw |
| `_extractHeaders(response)` | 379-394 | Only retains whitelist: `content-type`, `content-length`, `cf-ray`, `retry-after`, `x-robots-tag` |
| `_createLogger()` | 400-409 | Returns `{info, warn, error, debug}` each prefixing `[<last8 of id>|<domain>]` and delegating to `logger.*` in `utils.js` |

## Factory functions

| Function | Lines | Purpose |
|---|---|---|
| `createContext(url, options)` | 422-424 | Plain wrapper |
| `createBusinessContext(business, session)` | 432-443 | Sets `label='business_scrape'`, `userData={businessId, businessName, businessCategory}`, attaches session |
| `createPageContext(url, parentContext, pageType='other')` | 452-463 | Spreads parent `userData`, adds `pageType` + `parentRequestId`, shares session, `label='page_<type>'` |

## `RequestContextPool` (lines 469-560)

Tracks the in-flight set and a short tail of completed contexts.

### Construction (lines 470-478)

| Field | Default | Notes |
|---|---|---|
| `maxSize` | `options.maxSize ?? 1000` | **BUG-Bulk-Falsy-Defaults** — `??` preserves caller intent of `maxSize: 0` to disable cap; `\|\|` would override it |
| `contexts` | `new Map()` | id → `RequestContext` |
| `completedContexts` | `[]` | Array of `toJSON()` summaries |
| `maxCompleted` | `options.maxCompleted ?? 100` | Same `??` rationale |

### Methods

| Method | Lines | Behaviour |
|---|---|---|
| `add(context)` | 484-492 | Insert by `request.id`. **Eviction**: when `size > maxSize`, drops oldest insertion-order key (first key of `Map`) — this is FIFO by insertion, not by age (Map iterator order is insertion order in JS) |
| `get(id)` | 499-501 | Lookup |
| `complete(id)` | 507-518 | Remove from active, push `toJSON()` to history; trim history to `maxCompleted` by `shift()` |
| `getActive()` | 524-526 | `Array.from(contexts.values())` |
| `getStats()` | 532-551 | `{activeCount, completedCount, byState, byDomain, avgDuration}` |
| `clear()` | 556-559 | Wipe both buckets |

### Singleton (lines 562-574)

| Symbol | Lines | Purpose |
|---|---|---|
| `_poolInstance` | 563 | Backing var |
| `getContextPool()` | 569-574 | Lazy singleton, constructs with defaults (1000/100) |

## Context lifecycle

```
created ──startFetch()──▶ fetching ──completeFetch()──▶ processing ──complete()──▶ completed
                              │                                │
                              └────────fail()──────────────────┴───▶ failed
                                                                       │
                                              skip(reason) ──▶ skipped │
```

`incrementRetry()` is orthogonal — it can be invoked from any pre-complete
state when the outer driver re-runs the request.

## Integration with devLogger

**Indirect only.** `_createLogger()` (line 400) delegates to `logger.*`
from `utils.js`. That `logger` module is what mirrors broadcasts via
`devLog(level, args)` (lib/devLogger.js:107). RequestContext itself does
not import or reference `devLogger.js` — the contextual prefix
`[<id8>|<domain>]` therefore appears in the dev-log sink stream
verbatim because `utils.js`'s logger calls `devLog` after stringifying
args.

## Pool sizing rationale (header comment lines 466-468)

- Active cap `1000`: bounds memory while still allowing high-concurrency
  scraping. With ~5 KB/context (html stripped on completion), this is
  ~5 MB upper bound for in-flight set.
- Completed cap `100`: short tail for `getStats()` introspection only;
  `toJSON()` is far smaller (~500 bytes) so total is ~50 KB.

## Fixes referenced

| Tag | Lines | What |
|---|---|---|
| BUG-Bulk-Falsy-Defaults | 77-78, 471-477 | `\|\|` → `??` so explicit `null`/`0` from callers wins over defaults |
| CRAWLEE 2.3 | 1-21 | Whole-module classification |

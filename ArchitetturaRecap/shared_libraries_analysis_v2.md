# Ghost Map Pro v9.0.1 - Shared Libraries Analysis v2

> **Analysis Type:** Atomic-Level Deep Review (x50 Microscope) - Round 2  
> **Scope:** Shared libraries (22 files, ~6,700+ lines)  
> **Date:** December 16, 2025  
> **Core Files:** [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js), [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js), [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js), [FingerprintGenerator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/FingerprintGenerator.js), [EmailExtractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailExtractor.js), [AutoScaler.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js)

---

## 📁 File Overview

| File | Lines | Purpose | Complexity |
|------|-------|---------|------------|
| [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | 1,128 | IndexedDB operations | 🔴 Critical |
| [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | 1,000 | Crawlee-style metrics | 🔴 Critical |
| [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | 842 | Session management | 🔴 Critical |
| [utils.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/utils.js) | 766 | Core utilities | 🟠 High |
| [EmailExtractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailExtractor.js) | 663 | Email extraction | 🟠 High |
| [FingerprintGenerator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/FingerprintGenerator.js) | 627 | Browser fingerprints | 🟠 High |
| [SystemMonitor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SystemMonitor.js) | 451 | Memory/CPU monitoring | 🟠 High |
| [AutoScaler.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js) | 379 | Dynamic concurrency | 🟠 High |
| [config.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/config.js) | 320 | Centralized config | 🟢 Medium |
| [RequestContext.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/RequestContext.js) | ~500 | Request state | 🟢 Medium |
| [NavigationHooks.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/NavigationHooks.js) | ~500 | Request hooks | 🟢 Medium |
| [TimerRegistry.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/TimerRegistry.js) | ~280 | Timer management | 🟢 Medium |
| Other (10 files) | ~1,200 | Support utilities | ⚪ Simple |

---

## 🏗️ Architecture: Singleton Pattern

```mermaid
graph TB
    subgraph "Singleton Instances"
        SP["SessionPool<br/>(getSessionPool)"]
        ST["Statistics<br/>(getStatistics)"]
        AS["AutoScaler<br/>(getAutoScaler)"]
        SM["SystemMonitor<br/>(getSystemMonitor)"]
    end
    
    subgraph "Late-Bound Dependencies"
        SP -.->|setSessionPoolForStats| ST
    end
    
    subgraph "Consumers"
        BG["Background Layer"]
        ES["Email Scraper"]
        JQ["Job Queue"]
        TSF["Tab Fallback"]
    end
    
    BG --> SP
    BG --> ST
    ES --> SP
    ES --> ST
    ES --> AS
    JQ --> AS
    JQ --> SM
    TSF --> SP
    TSF --> ST
```

---

## 📄 Core File Analysis

### 1. db.js (Database Layer) - 1,128 lines

**Purpose:** Singleton IndexedDB manager with migration support and thread-safe operations.

#### Key Classes

| Class | Lines | Description |
|-------|-------|-------------|
| `BatchSaveMutex` | 64-111 | Queue-based lock for concurrent writes |
| `Database` | 201-1043 | Main database operations |

#### Database Class (75 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `init()` | 212-267 | Thread-safe singleton init |
| `_openDatabase()` | 278-323 | Migration-aware DB open |
| `_transaction()` | 325-358 | Promise-wrapped transactions |
| `saveBusiness()` | 360-430 | Single business save |
| `saveBatch()` | 432-530 | Mutex-protected batch save |
| `getBusinesses()` | 532-600 | Paginated retrieval |
| `getStats()` | 602-680 | Statistics aggregation |
| `updateBusiness()` | 682-750 | Partial record update |
| `deleteBusinesses()` | 752-820 | Batch deletion |
| `getFailedBusinesses()` | 850-920 | Failed entries retrieval |

#### Migration System

```javascript
const MIGRATIONS = {
    1: { name: 'Initial schema', up(db) { /* create stores */ } },
    2: { name: 'Performance indexes', up(db, tx) { /* add indexes */ } }
};
```

#### Business Schema

```typescript
interface Business {
    googleMapsUrl: string;  // Primary key
    title: string;
    category?: string;
    address?: string;
    phone?: string;
    website?: string;
    emails: string[];
    socialLinks?: object;
    emailScraped: boolean;
    scrapeError?: string;
    partitaIva?: string;     // Italian VAT (11 digits)
    codiceFiscale?: string;  // Italian tax (16 chars)
    openingHours?: string;
    timestamp: number;
}
```

#### Issues Identified

| ID | Severity | Description |
|----|----------|-------------|
| DB-V2-001 | 🟡 MEDIUM | Migration system lacks rollback capability |
| DB-V2-002 | 🟢 LOW | Some methods don't use the shared `_transaction` helper |

---

### 2. SessionPool.js (Crawlee-Inspired) - 842 lines

**Purpose:** Session management with automatic rotation, error tracking, and domain-level blocking detection.

#### SessionPool Class (36 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `constructor()` | 46-91 | Pool config with LRU tracking |
| `getSession()` | 93-143 | Get/create usable session |
| `_createSession()` | 145-174 | Create with fingerprint |
| `markGood()` | 176-205 | Reduce error score |
| `markBad()` | 207-242 | Increase error score |
| `retire()` | 244-275 | Remove session from pool |
| `handleStatusCode()` | 281-337 | Status-based actions |
| `setCookies()` / `getCookies()` | 371-397 | Cookie persistence |
| `isBlockedForDomain()` | 399-408 | Domain-level block check |
| `getSessionForDomain()` | 410-434 | Domain-aware session get |
| `_evictOldestSession()` | 484-505 | LRU eviction |
| `_enforceMemoryLimit()` | 534-557 | Memory protection |

#### Status Code Handling

```javascript
const BLOCKED_STATUS_CODES = {
    403: { action: 'markBad', reason: 'Forbidden', severity: 'high' },
    429: { action: 'retire', reason: 'Too Many Requests', severity: 'critical' },
    503: { action: 'markBad', reason: 'Service Unavailable', severity: 'medium' }
};
```

#### Session Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Created: _createSession()
    Created --> Active: getSession()
    Active --> Active: markGood()
    Active --> Degraded: markBad()
    Degraded --> Active: markGood()
    Degraded --> Retired: errorScore >= 3
    Active --> Retired: usageCount >= 30
    Active --> Retired: age >= 3600s
    Retired --> [*]
```

#### Issues Identified

| ID | Severity | Description |
|----|----------|-------------|
| SP-V2-001 | 🟢 LOW | Memory estimation is approximate |
| SP-V2-002 | 🟢 LOW | Singleton pattern may cause issues if config differs |

---

### 3. Statistics.js (Crawlee-Style Metrics) - 1,000 lines

**Purpose:** Comprehensive crawler statistics with histograms, percentiles, and domain health tracking.

#### CrawlerStatistics Class (41 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `reset()` | 58-139 | Initialize all counters |
| `start()` | 141-184 | Start auto-logging |
| `stop()` | 186-211 | Stop with race protection |
| `recordRequest()` | 213-292 | Full request metrics |
| `recordEmail()` | 294-303 | Email counting |
| `recordBusinessProcessed()` | 312-321 | Business completion |
| `recordRetrySuccess()` | 339-355 | Retry histogram |
| `getRetryDistribution()` | 357-371 | Retry analysis |
| `calculatePercentiles()` | 395-419 | P50/P95/P99 |
| `getDomainHealth()` | 438-459 | Per-domain stats |
| `getUnhealthyDomains()` | 461-488 | Problem domain list |
| `getStats()` | 510-623 | Complete summary |
| `persist()` / `restore()` | 750-850 | chrome.storage |

#### Metrics Tracked

- **Requests:** total, successful, failed, blocked, retried
- **Timing:** avgDuration, p50, p95, p99
- **Emails:** total, validated, unique
- **Businesses:** processed, withEmail, new
- **Sessions:** created, retired, active
- **Errors:** by type count

#### Issues Identified

| ID | Severity | Description |
|----|----------|-------------|
| STAT-V2-001 | 🟢 LOW | `_sessionPoolRef` late binding adds complexity |

---

### 4. config.js (Configuration Hub) - 320 lines

**Purpose:** Centralized configuration with environment detection and fallback chains.

#### Configuration Sections

| Section | Description |
|---------|-------------|
| `db` | Database name, version, stores |
| `rateLimits` | Gaussian delays, API limits |
| `selectors` | GMB DOM selectors (fallback chains) |
| `extraction.email` | Regex, blacklist, obfuscation patterns |
| `extraction.phone` | Phone patterns (US, EU, IT) |
| `emailScraping` | Pages to try, landing detection |
| `logging` | Environment-based debug |
| `errors` | Retry config, circuit breaker |
| `sessionPool` | Pool size, rotation limits |
| `features` | Feature flags |

#### Email Blacklist (30+ domains)

```javascript
blacklist: [
    // Placeholder
    'example.com', 'test.com', 'domain.com', 'email.com',
    // Italian placeholders
    'tuonome.it', 'tuaazienda.it', 'nomeattivita.it',
    // Tracking/service
    'sentry.io', 'wixpress.com', 'amazonaws.com',
    // Form services
    'jotform.com', 'mailchimp.com', 'hubspot.com'
]
```

---

### 5. EmailExtractor.js - 663 lines

**Purpose:** Robust email extraction with deobfuscation, TLD cleaning, and validation.

#### EmailExtractor Class (10 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `extractClean()` | 26-233 | Main extraction from DOM |
| `deobfuscateText()` | 235-271 | Handle `[at]`, `[dot]`, etc. |
| `cleanTLD()` | 273-339 | Fix truncated TLDs |
| `isValidEmail()` | 341-536 | Multi-tier validation |
| `cleanEmailPrefix()` | 538-634 | Remove `mailto:`, numbers |
| `sanitizeEmail()` | 636-659 | XSS prevention |

#### Extraction Sources

1. `mailto:` links (most reliable)
2. Visible text content
3. `href` and `data-*` attributes
4. Deobfuscated text

#### TLD Cleaning (Critical Fix)

```javascript
// Sorted by length descending to prevent .com → .co truncation
const VALID_TLDS = ['info', 'name', 'tech', 'shop', 'store', 
    'online', 'email', 'live', 'work', 'cloud', ...];

// Examples:
// info@example.comtel → info@example.com
// info@example.itfooter → info@example.it
```

#### Issues Identified

| ID | Severity | Description |
|----|----------|-------------|
| EE-V2-001 | 🟡 MEDIUM | TLD list is hardcoded, not from IANA |

---

### 6. FingerprintGenerator.js - 627 lines

**Purpose:** Coherent browser fingerprint generation for anti-detection.

#### Fingerprint Profiles (8+)

| Profile ID | Browser | OS | Locale |
|------------|---------|-------|--------|
| `chrome_win10_124` | Chrome 124 | Windows 10 | en-US |
| `chrome_win11_121` | Chrome 121 | Windows 11 | en-US |
| `chrome_macos_120` | Chrome 120 | macOS 14 | en-US |
| `firefox_win_119` | Firefox 119 | Windows 10 | en-US |
| `edge_win_120` | Edge 120 | Windows 10 | en-US |
| `safari_macos_17` | Safari 17 | macOS 14 | en-US |
| `chrome_it_121` | Chrome 121 | Windows 10 | it-IT |

#### Coherent Header Sets

```javascript
{
    id: 'chrome_win10_124',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)...',
    headers: {
        'Accept': 'text/html,...',
        'Accept-Language': 'en-US,en;q=0.9',
        'Sec-CH-UA': '"Chromium";v="124", "Google Chrome";v="124"',
        'Sec-CH-UA-Platform': '"Windows"',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
        // Firefox/Safari: NO Sec-CH-* headers
    }
}
```

---

### 7. AutoScaler.js (Crawlee-Inspired) - 379 lines

**Purpose:** Dynamic concurrency adjustment based on success rate.

#### AutoScaler Class (21 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `recordResult()` | 88-110 | Track success/failure |
| `getSuccessRate()` | 112-123 | Rolling window rate |
| `getWeightedSuccessRate()` | 125-145 | Recent results weighted |
| `evaluate()` | 151-228 | Adjust concurrency |
| `getConcurrency()` | 234-240 | Current level |
| `hasCapacity()` | 283-290 | Check for slots |

#### Scaling Algorithm

```javascript
// Scale UP if:
// - Success rate > 85%
// - System not under pressure
// - Cooldown elapsed

// Scale DOWN if:
// - Success rate < 60%
// - System memory pressure
// - Consecutive failures

// Bounds: min=1, max=10 (configurable)
```

---

### 8. utils.js (Core Utilities) - 766 lines

**Purpose:** Safe utilities for logging, timing, and common operations.

#### Key Functions (35 total)

| Function | Description |
|----------|-------------|
| `logger` | Environment-aware logging with UI broadcast |
| `randomGaussian()` | Box-Muller transform |
| `randomDelay()` | Gaussian-distributed delays |
| `sleep()` | Simple promise wrapper |
| `retry()` | Exponential backoff retry |
| `debounce()` / `throttle()` | Rate limiting |
| `normalizeUrl()` | Remove tracking params |
| `getDomain()` | URL parsing |
| `escapeCsv()` | CSV escaping |
| `serializeError()` | Error to JSON |

#### Logger with UI Broadcast

```javascript
export const logger = {
    error(...args) {
        console.error('[Ghost Map]', ...args);
        broadcastLog('error', args.join(' '));
    },
    // Throttled per-level broadcasting
};
```

---

## 🔗 Other Library Files

| File | Lines | Purpose |
|------|-------|---------|
| [SystemMonitor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SystemMonitor.js) | ~451 | Memory/CPU pressure detection |
| [NavigationHooks.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/NavigationHooks.js) | ~500 | Request pre/post hooks |
| [RequestContext.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/RequestContext.js) | ~500 | Request state tracking |
| [SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js) | ~260 | Fallback selector chains |
| [TimerRegistry.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/TimerRegistry.js) | ~280 | Centralized timer management |
| [TurboStateMachine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/TurboStateMachine.js) | ~280 | Area search state machine |
| [SitemapDiscovery.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SitemapDiscovery.js) | ~200 | Sitemap.xml parsing |
| [EmailValidator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailValidator.js) | ~200 | Email format validation |
| [RobotsCompliance.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/RobotsCompliance.js) | ~160 | Robots.txt parsing |
| [geo-grid.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/geo-grid.js) | ~400 | Hexagonal grid generation |
| [urlNormalizer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/urlNormalizer.js) | ~130 | URL standardization |
| [phone-normalizer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/phone-normalizer.js) | ~105 | Phone number formatting |
| [mutex.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/mutex.js) | ~50 | Simple mutex lock |
| [ServiceContainer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/ServiceContainer.js) | ~60 | DI container |

---

## ⚠️ Issues Summary

| ID | File | Severity | Description | Recommendation |
|----|------|----------|-------------|----------------|
| DB-V2-001 | db.js | 🟡 MEDIUM | No migration rollback | Add down() methods |
| EE-V2-001 | EmailExtractor.js | 🟡 MEDIUM | Hardcoded TLD list | Fetch from IANA |
| DB-V2-002 | db.js | 🟢 LOW | Inconsistent transaction use | Standardize |
| SP-V2-001 | SessionPool.js | 🟢 LOW | Approximate memory estimation | Add JSON.stringify |
| SP-V2-002 | SessionPool.js | 🟢 LOW | Singleton config mismatch risk | Validate options |
| STAT-V2-001 | Statistics.js | 🟢 LOW | Late-bound SessionPool | Document pattern |

---

## 🏆 Strengths

1. **Crawlee-Inspired:** SessionPool, Statistics, AutoScaler follow proven patterns
2. **Singleton Management:** Consistent `get*()` factory functions
3. **Comprehensive Metrics:** Histograms, percentiles, domain health
4. **Robust Email Extraction:** TLD cleaning, deobfuscation, XSS prevention
5. **Coherent Fingerprints:** Browser-specific header consistency
6. **Type Documentation:** JSDoc throughout

---

## 📊 Metrics

| Metric | Value |
|--------|-------|
| Total Files | 22 |
| Total Lines | ~6,700+ |
| Singleton Classes | 4 |
| Browser Profiles | 8 |
| Email Blacklist | 30+ domains |
| Migration Versions | 2 |

---

*Analysis completed: December 16, 2025*

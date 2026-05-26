# 📚 Shared Libraries Layer - Atomic (x50) Deep Analysis

## Executive Summary

This document provides an atomic-level (x50) analysis of all 6 Shared Libraries files (~4,563 lines total) that power Ghost Map Pro's core functionality. These libraries are the foundation upon which both Background scripts and UI components depend.

| File | Lines | Primary Purpose | Singleton Pattern |
|------|-------|-----------------|-------------------|
| [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | 1,052 | IndexedDB persistence layer | Yes |
| [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | 842 | Session rotation & fingerprinting | Yes |
| [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | 1,000 | Crawlee-style metrics tracking | Yes |
| [FingerprintGenerator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/FingerprintGenerator.js) | 627 | Browser fingerprint generation | Yes |
| [EmailExtractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailExtractor.js) | 663 | Email extraction with 18 filters | No |
| [AutoScaler.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js) | 379 | Adaptive concurrency control | Yes |

---

## 1. Database Layer ([db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js)) - 1,052 Lines

### 1.1 Architecture Overview

```mermaid
graph TB
    subgraph "Database Layer"
        DB[Database Class<br/>Singleton]
        Mutex[BatchSaveMutex<br/>Concurrency Protection]
        Migrations[MIGRATIONS Registry<br/>Schema Versioning]
    end
    
    subgraph "Storage"
        IDB[(IndexedDB)]
        Chrome[(chrome.storage.local)]
    end
    
    subgraph "Object Stores"
        Businesses[businesses<br/>Primary Store]
        Jobs[jobs<br/>Background Tasks]
        Settings[settings<br/>Configuration]
    end
    
    DB --> Mutex
    DB --> Migrations
    DB --> IDB
    DB --> Chrome
    IDB --> Businesses
    IDB --> Jobs
    IDB --> Settings
```

### 1.2 Critical Components

#### BatchSaveMutex (Lines 64-111)
```javascript
class BatchSaveMutex {
    locked: boolean           // Lock state
    queue: Array<Function>    // Waiting resolvers

    async acquire(): Promise<Function>  // Returns release function
    release(): void                      // Wakes next waiter
}
```
- **Purpose**: Queue-based mutex preventing concurrent batch writes
- **Pattern**: Fair locking with FIFO queue
- **Critical**: Must call [release()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#95-111) in `finally` block

#### MIGRATIONS Registry (Lines 130-195)
| Version | Name | Changes |
|---------|------|---------|
| 1 | Initial schema | businesses, jobs, settings stores + 4 indexes |
| 2 | Performance indexes | category, scrapedAt, compound emailScrapingIndex |

#### Database Class (Lines 201-966)

| Method | Type | Purpose |
|--------|------|---------|
| [init()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/animations.js#223-243) | async | Thread-safe singleton initialization with promise caching |
| [_openDatabase()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#278-324) | async | Handles migrations sequentially |
| [_transaction()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#325-359) | async | Promise wrapper for IndexedDB transactions |
| [saveBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#977-980) | async | Upsert with validation, quota handling |
| [getBusiness(url)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#985-988) | async | Primary key lookup |
| [getAllBusinesses()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#456-469) | async | ⚠️ WARNING: Returns entire dataset |
| [getBusinessesForEmailScraping()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#989-992) | async | Cursor-based filter (website + !emailScraped) |
| [getBusinessesWithoutWebsite()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#519-562) | async | Cursor-based filter |
| [getFailedBusinesses()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#1041-1045) | async | Filter businesses with scrapeError |
| [resetFailedForRetry()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#610-636) | async | Batch update to clear errors |
| [updateBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#997-1028) | async | Fetch + merge + save pattern |
| [deleteBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#660-668) | async | Single deletion |
| [clear()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#43-46) | async | Wipe object store |
| [getStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#510-624) | async | **ENHANCED**: Cursor scan with storage info |
| [_getStorageInfo()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#838-866) | async | navigator.storage.estimate() |
| [batchSave()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#1046-1049) | async | **MUTEX-PROTECTED** batch upsert |
| [_batchSaveInternal()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#898-956) | async | Single transaction for batch |
| [close()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#957-967) | sync | Close DB connection |

### 1.3 Legacy API Exports (Lines 973-1051)

| Function | Maps To |
|----------|---------|
| [initDB()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#972-976) | `dbInstance.init()` |
| [saveBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#977-980) | `dbInstance.saveBusiness()` |
| [getBusinesses()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#981-984) | `dbInstance.getAllBusinesses()` |
| [getBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#985-988) | `dbInstance.getBusiness()` |
| [updateBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#997-1028) | **ENHANCED** with validation |
| [batchSave()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#1046-1049) | `dbInstance.batchSave()` |

### 1.4 Critical Patterns & Fixes

| Fix ID | Description |
|--------|-------------|
| AUDIT FIX #1 | [updateBusiness](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#997-1028) validates null/undefined input |
| AUDIT FIX #3 | Wait for `transaction.oncomplete` before resolving |
| SECURITY FIX | Await [init()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/animations.js#223-243) before Promise constructor to prevent race |
| P3-002 FIX | Export [getFailedBusinesses](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#1041-1045) for retry functionality |
| PHASE 4 FIX #42 | Structured migration system |

### 1.5 Data Flow

```mermaid
sequenceDiagram
    participant Caller
    participant Database
    participant Mutex
    participant IDB as IndexedDB
    
    Caller->>Database: batchSave(businesses)
    Database->>Mutex: acquire()
    Note over Mutex: Wait if locked
    Mutex-->>Database: release function
    Database->>IDB: transaction('readwrite')
    loop Each business
        Database->>IDB: store.put(business)
    end
    IDB-->>Database: oncomplete
    Database->>Mutex: release()
    Database-->>Caller: {success, errors}
```

---

## 2. Session Pool ([SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js)) - 842 Lines

### 2.1 Architecture Overview

```mermaid
graph TB
    subgraph "SessionPool"
        SP[SessionPool Class]
        FPG[FingerprintGenerator]
        Stats[Session Statistics]
    end
    
    subgraph "Session State"
        Active[Active Sessions<br/>Map]
        Retired[Retired Session IDs<br/>Set]
    end
    
    subgraph "Blocked Detection"
        StatusCodes[BLOCKED_STATUS_CODES<br/>401, 403, 407, 429, 503]
    end
    
    SP --> FPG
    SP --> Active
    SP --> Retired
    SP --> StatusCodes
```

### 2.2 Configuration Constants

```javascript
BLOCKED_STATUS_CODES = {
    401: { action: 'markBad', reason: 'Unauthorized', severity: 'medium' },
    403: { action: 'markBad', reason: 'Forbidden', severity: 'high' },
    407: { action: 'retire', reason: 'Proxy Auth Required', severity: 'critical' },
    429: { action: 'retire', reason: 'Too Many Requests', severity: 'critical' },
    503: { action: 'markBad', reason: 'Service Unavailable', severity: 'medium' }
}
```

### 2.3 SessionPool Class Components

| Option | Default | Description |
|--------|---------|-------------|
| `maxPoolSize` | 20 | Maximum sessions |
| `maxUsageCount` | 30 | Max uses before retire |
| `maxErrorScore` | 3 | Max errors before retire |
| `maxAgeSecs` | 3600 | 1 hour max age |
| `maxMemoryBytes` | 50MB | Memory limit (FLAW-007 fix) |

#### Session Object Structure
```javascript
{
    id: string,                    // sess_<UUID>
    fingerprint: Object,           // From FingerprintGenerator
    headers: Object,               // HTTP headers
    cookies: Map<domain, cookies>,
    usageCount: number,
    errorScore: number,
    createdAt: number,
    lastUsedAt: number,
    blockedDomains: Set<string>,
    successfulDomains: Set<string>
}
```

### 2.4 Critical Methods

| Method | Lines | Purpose |
|--------|-------|---------|
| [getSession()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#93-144) | 97-143 | Get best available session or create new |
| [_createSession()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#145-175) | 150-174 | Create session with fingerprint |
| [markGood(id, domain)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#176-206) | 183-205 | Reduce error score (FIX-002: guard check) |
| [markBad(id, domain)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#207-243) | 214-242 | Increase error score (FIX-002: guard check) |
| [retire(id)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#244-276) | 249-275 | Remove session (FIX-002: atomic operation) |
| [handleStatusCode()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#281-338) | 288-337 | Take action based on HTTP status |
| [getSessionForDomain()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#410-435) | 415-434 | Get session not blocked for domain |
| [_isSessionUsable()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#436-455) | 442-454 | Check usage/error/age limits |
| [_cleanupExpiredSessions()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#456-483) | 460-482 | Remove expired sessions |
| [_evictOldestSession()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#484-506) | 489-505 | **LRU eviction** (FLAW-007 update) |
| [_estimateSessionSize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#507-533) | 513-532 | Memory size estimation |
| [_enforceMemoryLimit()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#534-558) | 538-557 | Evict LRU sessions if over limit |
| [persist()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#755-774) | 607-628 | Save to chrome.storage.local |
| [restore()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#775-795) | 634-668 | Load from storage |
| [startAutoPersist()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#707-728) | 711-727 | Auto-save every 60s |
| [stopAutoPersist()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#729-739) | 732-738 | Stop interval |
| [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js#179-202) | 747-764 | Full setup with restore + auto-persist |
| [shutdown()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#766-781) | 770-780 | Final persist before stop |

### 2.5 Session Selection Algorithm

```mermaid
flowchart TD
    A[getSession called] --> B[Cleanup expired sessions]
    B --> C{Find best available}
    C -->|Found| D[Score = maxUsage - usage - errorScore*10]
    C -->|None usable| E{Pool full?}
    E -->|No| F[Create new session]
    E -->|Yes| G[Evict LRU session]
    G --> F
    D --> H[Increment usage]
    F --> H
    H --> I[Enforce memory limit]
    I --> J[Return session]
```

### 2.6 Singleton Exports

| Export | Purpose |
|--------|---------|
| [getSessionPool(options)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#790-801) | Get singleton instance |
| [initializeSessionPool(options)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#802-818) | Initialize with persistence |
| [shutdownSessionPool()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#819-828) | Graceful shutdown |
| [resetSessionPool(clearStorage)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#829-840) | BUG-016 FIX: Factory reset |

---

## 3. Statistics ([Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js)) - 1,000 Lines

### 3.1 Architecture

```mermaid
graph TB
    subgraph "CrawlerStatistics"
        Core[Core Metrics]
        Domain[Domain Stats]
        Retry[Retry Histogram]
        Percentiles[Duration Percentiles]
    end
    
    subgraph "Integration"
        SP[SessionPool Ref<br/>Late-bound]
        Persist[chrome.storage.local]
    end
    
    Core --> Persist
    Domain --> Persist
    SP -.-> Core
```

### 3.2 Statistics Object Structure

```javascript
stats = {
    // Request metrics
    requestsTotal: number,
    requestsFinished: number,
    requestsFailed: number,
    requestsRetried: number,
    requestsSkipped: number,
    
    // Email scraping
    emailsFound: number,
    emailsValidated: number,
    websitesExtracted: number,
    businessesProcessed: number,
    businessesWithEmail: number,
    
    // Timing (rolling window of last 100)
    requestDurations: Array<number>,
    avgRequestDuration: number,
    minRequestDuration: number,
    maxRequestDuration: number,
    
    // Data transfer
    bytesDownloaded: number,
    pagesDownloaded: number,
    
    // Errors by type
    errorsByType: Map<string, number>,
    
    // Domain-specific (FLAW-007: eviction at 500 domains)
    domainStats: Map<string, DomainStats>,
    
    // Crawlee features
    retryHistogram: Array<number>[6],  // 0-5 retries
    unhealthyDomains: Set<string>,
    
    // Resources
    peakMemoryUsage: number
}
```

### 3.3 Crawlee-Inspired Features

#### Feature 1.1: Retry Histogram (Lines 339-389)
```javascript
recordRetrySuccess(retryCount: number)  // Track retry distribution
getRetryDistribution(): Array<{retries, count, percentage, label}>
logRetryHistogram(): void               // Log to console
```

#### Feature 1.4: Request Duration Percentiles (Lines 395-432)
```javascript
calculatePercentiles(): {p50, p75, p90, p95, p99} | null
logPercentiles(): void
```

#### Feature 2.4: Domain Health Tracking (Lines 438-508)
```javascript
getDomainHealth(domain): {
    domain: string,
    successRate: string,
    avgDuration: number,
    isHealthy: boolean,
    consecutiveFailures: number
}
getUnhealthyDomains(threshold = 50): Array
logDomainHealth(): void
```

### 3.4 Critical Methods

| Method | Purpose |
|--------|---------|
| [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | Reset all stats to initial state |
| [start()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#145-161) | Start intervals (with `_isStarted` guard) |
| [stop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#99-115) | Stop intervals (P1-001: `_isStopping` flag) |
| [recordRequest(data)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#213-293) | Main recording method |
| [recordEmail(validated)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#294-304) | Track email findings |
| [recordBusinessProcessed(foundEmail)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#312-322) | Track business processing |
| [recordSessionEvent('created'/'retired')](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#323-334) | Session events |
| [getStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#510-624) | **COMPREHENSIVE** summary object |
| [getDomainStats(limit)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#625-645) | Top domains by activity |
| [logProgress()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#646-673) | ASCII box to console |
| [getCompactStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#1574-1581) | One-line summary |
| [logCrawleeStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#689-736) | Detailed Crawlee report |
| [persist()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#755-774) | Save to chrome.storage.local |
| [restore()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#775-795) | Load from storage (if < 1 hour old) |

### 3.5 Error Categorization (Lines 881-913)

| Category | Detection Patterns |
|----------|-------------------|
| `cloudflare` | 'cloudflare', 'cf-', 'cf_chl' |
| `rate_limit` | '429', 'rate limit', 'too many' |
| `timeout` | 'timeout', 'abort' |
| `forbidden` | '403', 'forbidden' |
| `not_found` | '404', 'not found' |
| `server_error` | '500', 'server error' |
| `network` | 'network', 'fetch', 'failed' |
| `dns` | 'dns', 'resolve', 'enotfound' |
| `ssl` | 'ssl', 'certificate', 'tls' |
| `other` | Anything else |

### 3.6 Memory Management

| Fix | Description |
|-----|-------------|
| P2-010 FIX | Evict domain stats older than 30 minutes when > 500 domains |
| Rolling window | Keep only last 100 request durations |

---

## 4. Fingerprint Generator ([FingerprintGenerator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/FingerprintGenerator.js)) - 627 Lines

### 4.1 Profile Registry

| Profile ID | Browser | OS | Locale | Notes |
|------------|---------|-----|--------|-------|
| chrome_win10_124 | Chrome 124 | Windows 10 | en-US | Newest |
| chrome_win11_124 | Chrome 124 | Windows 11 | en-US | Newest |
| chrome_win10_120 | Chrome 120 | Windows 10 | en-US | Common |
| chrome_win11_121 | Chrome 121 | Windows 11 | en-US | Newer |
| chrome_macos_120 | Chrome 120 | macOS 14 | en-US | Mac |
| firefox_win_121 | Firefox 121 | Windows 10 | en-US | **No Sec-CH-\*** |
| edge_win_120 | Edge 120 | Windows 10 | en-US | Edge-specific UA |
| safari_macos_17 | Safari 17 | macOS 14 | en-US | **No Sec-CH-\***, No Sec-Fetch-User |
| chrome_win_it | Chrome 120 | Windows 10 | **it-IT** | Italian locale |
| chrome_android_120 | Chrome 120 | Android 13 | en-US | **Mobile** |

### 4.2 Header Consistency Rules

```mermaid
flowchart LR
    UA[User-Agent] --> Match1[Must match Sec-CH-UA version]
    Mobile[mobile flag] --> Match2[Must match Sec-CH-UA-Mobile]
    OS[os property] --> Match3[Must match Sec-CH-UA-Platform]
    Browser[browser type] --> Match4[Firefox/Safari: NO Sec-CH-* headers]
```

### 4.3 Fingerprint Object Structure

```javascript
{
    profileId: string,
    browser: string,
    browserVersion: string,
    os: string,
    osVersion: string,
    platform: string,
    mobile: boolean,
    locale: string,
    userAgent: string,
    headers: {
        'User-Agent': string,
        'Accept': string,
        'Accept-Encoding': string,
        'Accept-Language': string,
        'Cache-Control': string,
        'Sec-CH-UA': string,        // Chrome/Edge only
        'Sec-CH-UA-Mobile': string, // Chrome/Edge only
        'Sec-CH-UA-Platform': string, // Chrome/Edge only
        'Sec-Fetch-*': string,
        'DNT': '1',
        'Connection': 'keep-alive'
    },
    screen: {
        width, height, availWidth, availHeight,
        colorDepth: 24,
        pixelDepth: 24,
        devicePixelRatio: number
    },
    hardware: {
        concurrency: [2,4,8,12,16],
        deviceMemory: [2,4,8,16,32]
    },
    timezone: string,
    timezoneOffset: number,
    generatedAt: number
}
```

### 4.4 Validation Method (Lines 524-571)

Checks for internal consistency:
- User-Agent Chrome version matches Sec-CH-UA version
- Mobile flag consistent with Sec-CH-UA-Mobile
- OS matches Sec-CH-UA-Platform
- Firefox/Safari don't have Sec-CH-* headers

### 4.5 Screen Resolutions

**Desktop**: 1920x1080, 2560x1440, 1366x768, 1536x864, 1440x900
**Mobile**: 412x915, 390x844, 360x800, 414x896

### 4.6 Timezone Support

| Locale | Timezones |
|--------|-----------|
| en-US | America/New_York, Chicago, Denver, Los_Angeles |
| it-IT | **Europe/Rome** |
| de-DE | Europe/Berlin |
| fr-FR | Europe/Paris |
| es-ES | Europe/Madrid |
| en-GB | Europe/London |

---

## 5. Email Extractor ([EmailExtractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailExtractor.js)) - 663 Lines

### 5.1 Extraction Pipeline

```mermaid
flowchart TD
    Input[HTML Document] --> FastPath{Fast Path}
    FastPath -->|"Mailto found"| Return1[Return emails]
    FastPath -->|"Regex < 20 matches"| Return2[Return first 5]
    FastPath -->|"No results"| SlowPath[Slow Path: Full DOM]
    
    SlowPath --> Sources
    Sources --> S1[1. Strict regex on text]
    Sources --> S2[2. Simple regex on text]
    Sources --> S3[3. Mailto links]
    Sources --> S4[4. Data attributes]
    Sources --> S5[5. URL-encoded hrefs]
    Sources --> S6[6. HTML source]
    Sources --> S7[7. Deobfuscated text]
    
    S1 & S2 & S3 & S4 & S5 & S6 & S7 --> Dedupe[Deduplicate]
    Dedupe --> Clean[Clean Prefix]
    Clean --> CleanTLD[Clean TLD]
    CleanTLD --> Validate[18 Validation Filters]
    Validate --> Output[Unique Valid Emails]
```

### 5.2 Extraction Sources

| Source | Lines | Description |
|--------|-------|-------------|
| Mailto | 39-49 | Fast path: `mailto:` links in raw HTML |
| Regex | 52-63 | Fast path: Simple regex on raw HTML |
| Strict Regex | 79-95 | DOM text with boundary requirements |
| Mailto DOM | 98-110 | `<a href="mailto:">` elements |
| Data Attrs | 113-124 | `data-email`, `data-mail`, `data-contact` |
| URL Encoded | 127-140 | `%40` encoded emails in hrefs |
| HTML Source | 142-152 | Full HTML (excluding .js/.css) |
| Deobfuscation | 155-160 | [at] → @, [dot] → . patterns |

### 5.3 Deobfuscation Patterns (Lines 247-270)

| Pattern | Replacement |
|---------|-------------|
| `[at]`, `{at}`, `<at>`, [(at)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1453-1456), ` at ` | `@` |
| `[dot]`, `{dot}`, `<dot>`, [(dot)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1453-1456), ` dot ` | `.` |
| `&#64;` | `@` (HTML entity) |
| `&#46;` | `.` (HTML entity) |

### 5.4 TLD Cleaning Algorithm (Lines 282-339)

**Critical Fix**: TLDs sorted by LENGTH DESC to prevent `.com` → `.co` truncation

```javascript
// Order: 4+ chars first, then 3 chars, then 2 chars
validTLDs = ['info', 'name', 'mobi', ..., 'com', 'org', 'net', ..., 'it', 'uk', ..., 'co', 'me']
```

**Examples**:
- `info@example.ittel` → `info@example.it`
- `info@example.comlucca` → `info@example.com`
- `info@domain.com.tatsu` → `info@domain.com`

### 5.5 Tiered Validation (18 Filters)

#### TIER 1: Instant Reject Regex (Lines 358-362)
```javascript
INSTANT_REJECT = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot)$|@\d+x[\.\\$]|^[\d\.\-]{6,}|@(example|test|placeholder|sample)\.|@www\./i;
```

#### TIER 2: Individual Filters

| # | Filter | Catches |
|---|--------|---------|
| 1 | File extensions | .png, .jpg, .css, .js, etc |
| 1b | Image size patterns | image@2x, icon@3x |
| 2 | Blacklist | User-configured domains |
| 3 | Example domains | esempio.it, example.com, test., demo. |
| 4 | Long TLD | TLD > 12 chars |
| 5 | Phone+text prefix | 0238231226info@ |
| 6 | Numeric prefix | 6+ leading digits |
| 7 | Artifact suffixes | bottom, scrivici, sendsuccess |
| 8 | CMS emails | wordpress, wp-, admin@localhost |
| 9 | System emails | noreply@, no-reply@, postmaster@ |
| 10 | Third-party | sentry.io, wixpress.com, mailchimp.com |
| 11 | Sample emails | abc@xxx.com, test@test.com |
| 11b | UUID/Hash | 20+ hex chars in local part |
| 12 | Malformed | Missing local, leading/trailing dots |
| 13 | Long local | > 40 characters |
| 15 | Single char | a@example.com |
| 16 | Numeric only | 123@mail.com |
| 17 | Placeholders | mail@mail.com |
| 18 | www in domain | user@www.example.com |
| 14 | Domain repeated | ilgrappolotuscanyilgrappolotuscany@ |

### 5.6 Prefix Cleaning (Lines 544-634)

**Patterns removed**:
- URL: `%20`, `mailto:`, `email:`, `mail:`, `e-mail:`
- Unicode: `u003c`, `u003e`
- Phone numbers: `02-66106053info@` → `info@`
- Labels: `web`, `contact:`, `information`, `informazioni`

**Smart extraction**: If common starts ([info](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js#17-18), `contact`, `hello`) found mid-string with clearly garbage prefix (numeric or single char), extract from that point.

### 5.7 Security: sanitizeEmail() (Lines 642-659)

Removes XSS-dangerous characters:
- Quotes and angle brackets: `'"<>`
- `javascript:` protocol
- Event handlers: `onXXX=`
- Control characters: `[\x00-\x1F]`

---

## 6. AutoScaler ([AutoScaler.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js)) - 379 Lines

### 6.1 Adaptive Concurrency Algorithm

```mermaid
flowchart TD
    Start[evaluate called] --> GetRates
    GetRates[Calculate success rates<br/>Simple + Weighted]
    GetRates --> EffRate[effectiveRate = min of both]
    
    EffRate --> CheckDown{shouldScaleDown?}
    CheckDown -->|"isOverloaded OR<br/>rate < 70% OR<br/>critical state"| ScaleDown[Scale DOWN]
    CheckDown -->|No| CheckUp{canScaleUp?}
    
    CheckUp -->|"!overloaded AND<br/>rate >= 90% AND<br/>cooldown passed AND<br/>error cooldown passed AND<br/>< max AND >= 5 samples"| ScaleUp[Scale UP]
    CheckUp -->|No| NoChange[No change]
    
    ScaleDown --> Return[Return desiredConcurrency]
    ScaleUp --> Return
    NoChange --> Return
```

### 6.2 Configuration Options

| Option | Default | Description |
|--------|---------|-------------|
| `minConcurrency` | 1 | Minimum concurrent tasks |
| `maxConcurrency` | 10 | Maximum concurrent tasks |
| `desiredConcurrency` | 3 | Starting level |
| `scaleUpStepSize` | 1 | Increment per scale up |
| `scaleDownStepSize` | 1 | Decrement per scale down |
| `scaleUpIntervalMs` | 10,000 | Min time between scale ups |
| `scaleDownIntervalMs` | 5,000 | Min time between scale downs |
| `successRateThresholdUp` | 0.9 | 90% needed to scale up |
| `successRateThresholdDown` | 0.7 | Below 70% triggers scale down |
| `windowSize` | 20 | Rolling window size |
| `errorCooldownMs` | 30,000 | Wait after errors before scale up |

### 6.3 Key Methods

| Method | Purpose |
|--------|---------|
| [recordResult(success, metadata)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#88-111) | Add to rolling window |
| [getSuccessRate()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#112-124) | Simple average |
| [getWeightedSuccessRate()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#125-146) | Recent results weighted higher |
| [evaluate(systemStatus)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#151-229) | Main decision function |
| [getConcurrency()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#234-241) | Get current level |
| [setConcurrency(n)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#250-266) | Manual override (clamped) |
| [pause()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#162-169) / [resume()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#275-282) | Temporarily disable |
| [hasCapacity(active)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#283-291) | Check if can take more work |
| [getAvailableSlots(active)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#292-300) | How many more tasks |
| [getStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#510-624) | Comprehensive stats object |
| [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | Return to initial state |
| [toString()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#341-349) | Summary string for logging |

### 6.4 Weighted Success Rate

Uses linear weighting where recent results matter more:
```javascript
weight[i] = i + 1  // First result: weight 1, Last result: weight N
weightedRate = Σ(result[i] × weight[i]) / Σ(weight[i])
```

### 6.5 Scale Down Behavior

- **Critical state**: Uses `stepSize × 2` for faster reduction
- **Normal overload**: Uses normal `stepSize`
- Logs reason: "system overloaded" or "low success rate (X%)"

---

## 7. Dependency Graph

```mermaid
graph TD
    subgraph "Level 0: No Dependencies"
        Logger[utils.js/logger]
    end
    
    subgraph "Level 1: Core Utilities"
        FP[FingerprintGenerator]
        Logger --> FP
    end
    
    subgraph "Level 2: Building Blocks"
        SP[SessionPool]
        Stats[Statistics]
        AS[AutoScaler]
        EE[EmailExtractor]
        
        FP --> SP
        Logger --> SP
        Logger --> Stats
        Logger --> AS
        Logger --> EE
    end
    
    subgraph "Level 3: Data Layer"
        DB[db.js]
        Logger --> DB
        Config[config.js] --> DB
    end
    
    subgraph "Late Binding"
        Stats -.->|"setSessionPoolForStats"| SP
    end
```

---

## 8. Cross-Library Communication Patterns

### 8.1 Singleton Pattern Usage

All major classes use singleton pattern with:
1. Private module-level `_instance = null`
2. `getXXX(options)` function that creates on first call
3. `resetXXX()` function for factory reset

### 8.2 Late Binding (Statistics ↔ SessionPool)

```javascript
// In Statistics.js
let _sessionPoolRef = null;
export function setSessionPoolForStats(sessionPool) {
    _sessionPoolRef = sessionPool;
}

// In initialization code
import { getSessionPool } from './SessionPool.js';
import { setSessionPoolForStats } from './Statistics.js';
setSessionPoolForStats(getSessionPool());
```

**Purpose**: Avoid circular import while allowing Statistics to access SessionPool metrics.

### 8.3 Configuration Flow

```
config.js → db.js (DB name, version, store names)
         → All libs via logger in utils.js
```

---

## 9. Identified Issues

### 9.1 HIGH Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| SL-001 | db.js | [getAllBusinesses()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#456-469) returns entire dataset without pagination | Memory exhaustion with large datasets |
| SL-002 | Statistics.js | [resetStatistics()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#1604-1610) calls `_instance.stop()` but comment says `stopAutoLog()` was wrong method | Potential incorrect behavior during factory reset |

### 9.2 MEDIUM Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| SL-003 | db.js | Line 246: DB name differs between production and dev (`AppDataStore_<id>` vs `GhostMapDB_Dev`) | Different databases in different environments |
| SL-004 | SessionPool.js | [_generateId()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#559-577) has crypto.randomUUID fallback that still uses Math.random | Not cryptographically secure in older browsers |
| SL-005 | Statistics.js | `_sessionPoolRef` is accessed without null check in [getStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#510-624) | Could cause issues if SessionPool not registered |
| SL-006 | EmailExtractor.js | No singleton pattern - new instance created on each use | Inefficient if config could be shared |
| SL-007 | FingerprintGenerator.js | Browser versions hardcoded (Chrome 120-124) | Will become outdated |

### 9.3 LOW Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| SL-008 | db.js | Magic numbers in cursor queries (e.g., limit handling) | Readability |
| SL-009 | SessionPool.js | `maxMemoryBytes = 50MB` hardcoded in constructor | Not configurable via CONFIG |
| SL-010 | Statistics.js | `MAX_TRACKED_DOMAINS = 500` hardcoded | Not configurable via CONFIG |
| SL-011 | EmailExtractor.js | Some filters have overlap with TIER 1 regex | Minor inefficiency |
| SL-012 | AutoScaler.js | `successWindow` can grow unbounded between evaluations | Memory concern in edge cases |

---

## 10. Critical Integration Points

### 10.1 Database ↔ Background Scripts

| Usage | Files | Pattern |
|-------|-------|---------|
| Save businesses | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js), [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | `db.saveBusiness()`, `db.batchSave()` |
| Query for scraping | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `db.getBusinessesForEmailScraping()` |
| Update after scraping | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `db.updateBusiness()` |
| Factory reset | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | `db.clear()` |

### 10.2 SessionPool ↔ HTTP Requests

| Usage | Files | Pattern |
|-------|-------|---------|
| Get session headers | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `sessionPool.getSession()` → `session.headers` |
| Mark success/failure | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `sessionPool.markGood()` / `sessionPool.markBad()` |
| Handle status codes | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `sessionPool.handleStatusCode()` |

### 10.3 Statistics ↔ All Scrapers

| Usage | Files | Pattern |
|-------|-------|---------|
| Record requests | All scrapers | `statistics.recordRequest({...})` |
| Record emails | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `statistics.recordEmail()` |
| Record business | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | `statistics.recordBusinessProcessed()` |
| Get stats for UI | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | `statistics.getStats()` |

### 10.4 AutoScaler ↔ JobQueue

| Usage | Files | Pattern |
|-------|-------|---------|
| Get concurrency | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | `autoScaler.getConcurrency()` |
| Record result | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | `autoScaler.recordResult()` |
| Evaluate on completion | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | `autoScaler.evaluate()` |

---

## 11. Summary

The Shared Libraries layer provides a robust foundation with:

✅ **Strengths**:
- Crawlee-inspired patterns for session management and statistics
- Comprehensive fingerprint generation with consistency validation
- 18-layer email validation with tiered performance optimization
- Adaptive concurrency with weighted success rates
- Mutex protection for concurrent database operations
- LRU eviction and memory limits for session pool
- Domain health tracking and retry histograms

⚠️ **Areas for Improvement**:
- Pagination for large dataset queries
- Configurable limits via central CONFIG
- Updated browser fingerprint profiles
- Singleton pattern for EmailExtractor
- Better null safety in Statistics ↔ SessionPool integration

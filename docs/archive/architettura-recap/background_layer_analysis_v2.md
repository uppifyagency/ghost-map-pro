# Ghost Map Pro v9.0.1 - Background Service Worker Layer Analysis v2

> **Analysis Type:** Atomic-Level Deep Review (x50 Microscope) - Round 2  
> **Scope:** Background layer only (10 files, ~8,592 lines total)  
> **Date:** December 16, 2025  
> **Files Analyzed:** [sw.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/sw.js), [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js), [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js), [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js), [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js), [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js), [data-exporter.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/data-exporter.js), [offscreen-manager.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js), [website-extractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/website-extractor.js), [PerformanceMonitor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/PerformanceMonitor.js)

---

## 📁 File Overview

| File | Lines | Bytes | Purpose | Complexity |
|------|-------|-------|---------|------------|
| [sw.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/sw.js) | 3 | 89 | Entry point wrapper | ⚪ Trivial |
| [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | 1,769 | 65,561 | Message router & orchestrator | 🔴 Critical |
| [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | 2,321 | 101,609 | Turbo Area Search engine | 🔴 Critical |
| [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | 1,659 | 72,204 | Email scraping with anti-detection | 🔴 Critical |
| [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | 1,048 | 39,147 | Job queue with persistence | 🟠 High |
| [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js) | 778 | 33,997 | JavaScript rendering fallback | 🟠 High |
| [data-exporter.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/data-exporter.js) | 299 | 10,551 | CSV/Markdown export | 🟢 Medium |
| [website-extractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/website-extractor.js) | 461 | 15,369 | GMB website extraction | 🟢 Medium |
| [offscreen-manager.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js) | 150 | 5,393 | Offscreen document management | 🟢 Medium |
| [PerformanceMonitor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/PerformanceMonitor.js) | 77 | 2,004 | Metrics tracking | ⚪ Simple |

**Total:** ~8,565 lines | ~345 KB

---

## 🏗️ Architecture Diagram

```mermaid
graph TB
    subgraph "Entry Layer"
        SW["sw.js<br/>(Entry Point)"]
    end
    
    subgraph "Message Router"
        IDX["index.js<br/>(56 functions, 30+ handlers)"]
    end
    
    subgraph "Core Modules"
        AS["area-search.js<br/>(92 functions, Turbo Mode)"]
        ES["email-scraper-v2.js<br/>(34 functions, Email Extraction)"]
        JQ["jobQueue.js<br/>(34 methods, Queue Management)"]
        TSF["TabScraperFallback.js<br/>(21 functions, JS Rendering)"]
    end
    
    subgraph "Support Modules"
        DE["data-exporter.js<br/>(7 functions)"]
        WE["website-extractor.js<br/>(19 functions)"]
        OM["offscreen-manager.js<br/>(5 functions)"]
        PM["PerformanceMonitor.js<br/>(4 methods)"]
    end
    
    subgraph "Shared Singletons"
        SP["SessionPool"]
        ST["Statistics"]
        AUTO["AutoScaler"]
        SYSM["SystemMonitor"]
        TR["TimerRegistry"]
    end
    
    subgraph "External"
        UI["UI Layer"]
        CS["Content Scripts"]
        OS["Offscreen Document"]
        DB["IndexedDB"]
    end
    
    SW --> IDX
    IDX --> AS
    IDX --> ES
    IDX --> JQ
    IDX --> DE
    IDX --> WE
    IDX --> OM
    ES --> TSF
    
    AS --> SP
    AS --> ST
    ES --> SP
    ES --> ST
    ES --> AUTO
    JQ --> AUTO
    JQ --> SYSM
    IDX --> PM
    
    IDX <--> UI
    IDX <--> CS
    IDX --> OS
    IDX <--> DB
```

---

## 📄 File-by-File Deep Analysis

### 1. sw.js (Entry Point) - 3 lines

**Purpose:** Service worker entry point that delegates all logic to [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js).

```javascript
import './index.js';
console.log('[Ghost Map] Service Worker Loaded via sw.js wrapper');
```

**Assessment:** ⚪ No issues. Clean separation of concerns.

---

### 2. index.js (Message Router & Orchestrator) - 1,769 lines

**Purpose:** Central nervous system - handles all message routing, initialization, and coordination.

#### Key Functions (56 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `initialize()` | 145-215 | Defensive startup with retry logic, SystemMonitor integration |
| `handleMessage()` | 380-700 | 30+ action handlers in giant switch statement |
| `startEmailScraping()` | 781-865 | Non-blocking batch email scraping starter |
| `addJobsInBatches()` | 867-931 | Yielding batch job addition |
| `handleBusinessBatch()` | 746-779 | Batch save with deduplication |
| `loadSettings()` | 223-248 | Chrome.storage settings loader |
| `setupQueueCallbacks()` | 250-296 | Job queue event handlers |

#### Message Actions Handled (30+)

| Category | Actions |
|----------|---------|
| **Lifecycle** | `ping`, `heartbeat`, `update_config`, `factory_reset` |
| **Business** | `business_found`, `save_business_batch` |
| **Email Scraping** | `start_email_scraping`, `stop_email_scraping`, `resume_email_scraping`, `retry_failed_businesses` |
| **Area Search** | `start_area_search`, `pause_area_search`, `resume_area_search`, `stop_area_search`, `get_area_search_status` |
| **Website Extraction** | `extract_website_extraction`, `pause_website_extraction`, `resume_website_extraction` |
| **Export** | `export_data`, `export_emails_markdown`, `export_urls` |
| **Stats/Data** | `get_stats`, `get_live_stats`, `clear_data`, `delete_business`, `get_storage_breakdown` |

#### Critical Security Patterns

1. **Global Error Handler**
   ```javascript
   self.addEventListener('error', (event) => {
       console.error('[GLOBAL ERROR HANDLER]', {
           message: event.message,
           filename: event.filename,
           lineno: event.lineno, colno: event.colno,
           error: event.error
       });
   });
   ```

2. **chrome.tabs API Validation**
   ```javascript
   if (!chrome.tabs || !chrome.tabs.onUpdated) {
       console.error('[CRITICAL] chrome.tabs API not available');
   }
   ```

3. **P0-002 FIX: sendResponse Timeout Guard**
   - Prevents calling sendResponse on closed channel
   - 30-second timeout protection

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| IDX-V2-001 | 🟡 MEDIUM | Large switch statement (30+ cases) - consider command pattern | Lines 380-700 |
| IDX-V2-002 | 🟡 MEDIUM | `parseHTMLDirect` has duplicated email blacklist | Lines ~1065-1246 |
| IDX-V2-003 | 🟢 LOW | Console statements in production code | Multiple |

---

### 3. area-search.js ( 2,321 Turbo Area Search Engine) -lines

**Purpose:** NSA-grade automated area search with grid generation, parallel scrolling, and anti-detection.

#### Architecture: 6-Layer System

```mermaid
graph LR
    subgraph "Area Search Engine"
        L1["Layer 1: HumanBehavior"] --> L2["Layer 2: CaptchaDetector"]
        L2 --> L3["Layer 3: Security Validation"]
        L3 --> L4["Layer 4: Multi-Window Manager"]
        L4 --> L5["Layer 5: NSA Scroll Engine"]
        L5 --> L6["Layer 6: Extraction & Save"]
    end
```

#### Key Components (92 functions)

| Component | Lines | Description |
|-----------|-------|-------------|
| `HumanBehavior` | 56-91 | Gaussian delays (`gaussianDelay`), shuffle, jitter coordinate |
| `CaptchaDetector` | 104-172 | Circuit breaker (5min cooldown), failure tracking |
| `validateAreaSearchConfig()` | 323-441 | NSA-grade input validation (XSS, injection, DoS prevention) |
| `startTurboV3()` | 447-525 | Main entry point, grid generation |
| `createTabsWithRecovery()` | 525-668 | Popup window creation with error recovery |
| `runTurboV3()` | 916-1148 | Main batch processing loop |
| NSA Scroll Engine | 1426-2056 | Injected state machine script |

#### Security Limits

```javascript
const SECURITY_LIMITS = {
    MAX_TABS: 12,           // Never open more than 12 windows
    MAX_RADIUS_KM: 200,     // 200km max area
    MAX_KEYWORDS: 20,       // Maximum keywords
    MAX_CITY_LENGTH: 50     // City name sanitization
};
```

#### Grid Optimizer

```javascript
const GRID_OPTIMIZER = {
    GOOGLE_EFFECTIVE_RADIUS_KM: 4,    // Maps returns ~4km radius
    HEX_PACKING_FACTOR: Math.sqrt(3), // Optimal: 1.732
    MIN_OPTIMAL_SPACING: 6.9,         // 4 * √3 ≈ 6.9km
    DUPLICATE_THRESHOLD: 30.0,        // Skip grid if 30%+ duplicates
    EARLY_TERMINATION_CHECKS: 5       // Check every 5 batches
};
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| AS-V2-001 | 🟡 MEDIUM | `normalizePhone` duplicated inline vs lib/phone-normalizer.js | Lines ~1242-1272 |
| AS-V2-002 | 🟡 MEDIUM | Hardcoded CITIES object (13 Italian cities only) | Lines 291-319 |
| AS-V2-003 | 🟢 LOW | Console.log inside injected script (should use silent mode) | Multiple |

---

### 4. email-scraper-v2.js (Email Extraction Engine) - 1,659 lines

**Purpose:** Core email scraping with SessionPool, circuit breaker, and tab fallback integration.

#### Key Components (34 functions)

| Component | Lines | Description |
|-----------|-------|-------------|
| `isCircuitOpen()` | 119-152 | Check if domain is in cooldown |
| `recordCircuitSuccess()` | 154-173 | Record successful domain access |
| `recordCircuitFailure()` | 175-208 | Track domain failures with error type |
| `getPagePriority()` | 245-278 | Classify pages (homepage/contact/about/other) |
| `prioritizePages()` | 294-367 | Smart page ordering by likelihood |
| `isHighConfidenceEmail()` | 369-402 | Check if email is worth stopping early |
| `fetchWebsiteHTML()` | 687-902 | Session-aware HTTP fetch |
| `scrapeEmailForBusiness()` | 961-1560 | Main orchestration function |

#### Adaptive Circuit Breaker

| Error Type | Cooldown | Rationale |
|------------|----------|-----------|
| `CLOUDFLARE_PROTECTED` | 5 min | Hard block, needs human |
| `CAPTCHA` | 5 min | Same as Cloudflare |
| `HTTP_429` | 1 min | Rate limit, brief wait |
| `HTTP_403` | 2 min | Soft block |
| `HTTP_503` | 30s | Temporary unavailable |
| `TIMEOUT` | 15s | Network issue |
| `EMPTY_HTML` | 30s | SPA site, tab fallback handles |
| `DEFAULT` | 3 min | Unknown error |

#### Page Priority System

```javascript
const PAGE_PRIORITY = {
    homepage: { priority: 0, patterns: [] },
    contact: { 
        priority: 1, 
        patterns: ['/contact', '/contatti', '/kontakt', '/contacto', '/contactez-nous']
    },
    about: { 
        priority: 2, 
        patterns: ['/about', '/chi-siamo', '/about-us', '/team', '/company']
    },
    other: { priority: 3 }
};
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| ES-V2-001 | 🟡 MEDIUM | `isCircuitOpen` exported but import in TabScraperFallback may be fragile | Line 170 |
| ES-V2-002 | 🟡 MEDIUM | Memory limits are constants, not configurable | Lines 69-71 |
| ES-V2-003 | 🟢 LOW | Italian tax codes extracted but not always returned | Lines 1054-1063 |

---

### 5. jobQueue.js (Queue Management) - 1,048 lines

**Purpose:** Advanced job queue with rate limiting, retry logic, AutoScaler integration, and persistence.

#### JobQueue Class (34 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `constructor()` | 19-98 | Initialize with AutoScaler, burst limiting, domain tokens |
| `add()` | 100-144 | Add job with priority and options |
| `start()` / `pause()` / `resume()` / `stop()` | 146-209 | Lifecycle control |
| `_processQueue()` | 258-411 | Mutex-protected main loop |
| `_executeJob()` | 413-539 | Job execution with backoff |
| `_checkDomainRetryBudget()` | 541-569 | Domain failure budget tracking |
| `calculateBackoff()` | 674-699 | Exponential backoff with jitter |
| `registerJobType()` / `addTypedJob()` | 769-831 | Typed job persistence support |
| `saveQueue()` / `loadQueue()` | 833-938 | chrome.storage persistence |

#### Rate Limiting Stack (5 Layers)

1. **Burst Limiting:** Max N requests per burst window
2. **Per-Domain Tokens:** 5 requests/domain/minute
3. **Same-Domain Delay:** 2s between same-domain requests
4. **Domain Retry Budget:** Max 5 failures/domain/hour
5. **Gaussian Delay:** 500-5000ms between jobs

#### AutoScaler Integration

```javascript
this.autoScaler = getAutoScaler({
    minConcurrency: 2,
    maxConcurrency: 8,
    successRateThresholdUp: 0.85,   // Scale up at 85%+
    successRateThresholdDown: 0.6   // Scale down below 60%
});
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| JQ-V2-001 | 🟡 MEDIUM | `testMode` warning uses `window` (undefined in service worker) | Line 26 |
| JQ-V2-002 | 🟢 LOW | Magic numbers for retry budgets (should use CONFIG) | Lines 81-82 |

---

### 6. TabScraperFallback.js (JavaScript Rendering) - 778 lines

**Purpose:** Fallback mechanism for sites requiring JavaScript rendering (SPAs, Cloudflare-protected).

#### Key Functions (21 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `shouldRetryWithTab()` | 125-148 | Check if error qualifies for tab retry |
| `scrapeWithTab()` | 150-377 | Main entry with timeout protection |
| `createTab()` | 383-404 | Create Chrome tab |
| `waitForPageLoad()` | 406-447 | Wait for complete status |
| `navigateToPage()` | 449-463 | Navigate existing tab |
| `extractEmailsFromTab()` | 465-496 | Execute injection script |
| `extractEmailsFromDOM()` | 498-652 | DOM extraction (injected) |
| `cleanupTab()` | 654-676 | Safe tab cleanup |
| `getOrderedPages()` | 682-747 | Priority-based page ordering |

#### Retry Eligible Errors (20+ patterns)

```javascript
const RETRY_ELIGIBLE_ERRORS = [
    'cloudflare', 'captcha', 'challenge',
    'net::ERR_BLOCKED_BY_CLIENT', 'net::ERR_ABORTED',
    'ERR_TOO_MANY_REDIRECTS', 'ERR_CONNECTION_REFUSED',
    '403', '429', '503',
    'socket hang up', 'session retired',
    'empty_html'  // SPA/JS-rendered
];
```

#### Page Priorities (12 paths)

| Priority | Paths |
|----------|-------|
| 0 (Homepage) | `/` |
| 1 (Contact) | `/contact`, `/contatti`, `/kontakt`, `/contacto` |
| 2 (About) | `/about`, `/chi-siamo`, `/about-us` |
| 3 (Other) | `/impressum`, `/team`, `/company` |

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| TSF-V2-001 | 🟡 MEDIUM | Timeout on page load resolves instead of rejects | Lines 413-419 |
| TSF-V2-002 | 🟢 LOW | `PAGE_PRIORITIES` hardcoded (should be configurable) | Lines 53-63 |

---

### 7. data-exporter.js (Export Module) - 299 lines

**Purpose:** Handles CSV, Markdown, and URL export functionality.

#### Functions (7 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `exportData()` | 17-41 | CSV export with all business fields |
| `cleanEmailsForCsv()` | 43-105 | Email filtering (removes Sentry, UUIDs, test emails) |
| `generateCSV()` | 107-154 | CSV generation with proper escaping |
| `exportEmailsMarkdown()` | 156-246 | Clean unique emails as Markdown list |
| `exportUrls()` | 248-291 | Website URLs only |

#### Email Cleaning for Export

```javascript
// Removes:
// - Sentry/Wixpress tracking emails
// - UUID patterns (8-4-4-4-12 format)
// - Test emails (test@, example@)
// - Truncated emails (.co instead of .com)
// - Single-character local parts
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| DE-V2-001 | 🟢 LOW | Email cleaning duplicates blacklist from config.js | Lines 60-80 |

---

### 8. offscreen-manager.js (Offscreen Document Manager) - 150 lines

**Purpose:** Manages offscreen document lifecycle with race condition prevention.

#### Functions (5 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `setupOffscreenDocument()` | 21-82 | Create with atomic lock pattern (FIX-001) |
| `ensureOffscreenReady()` | 84-120 | Ping with up to 25 attempts (5s total) |
| `closeOffscreenDocument()` | 122-143 | Safe cleanup |

#### Atomic Lock Pattern (FIX-001)

```javascript
// Check is INSIDE the lock for true atomicity
offscreenCreating = (async () => {
    const existingContext = await chrome.runtime.getContexts({...});
    if (existingContext.length > 0) return;
    
    await chrome.offscreen.createDocument({...});
    await ensureOffscreenReady();
})();
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| OM-V2-001 | 🟢 LOW | Fixed 25 attempts/5s timeout not configurable | Lines 95-96 |

---

### 9. website-extractor.js (GMB Website Extraction) - 461 lines

**Purpose:** Extracts website URLs from Google Maps business detail pages (for hotels that hide website in list view).

#### Functions (19 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `extractMissingWebsites()` | 91-215 | Main batch processor with parallel workers |
| `extractWebsiteFromGMB()` | 221-263 | Single business extraction |
| `extractWebsiteFromPage()` | 265-358 | Injected page extraction script |
| State control | 37-85 | `pause/resume/stop/getStatus` |

#### Extraction Strategy

1. Opens GMB URL in background tab
2. Waits for page load
3. Injects extraction script that:
   - Checks `aria-label` attributes for "Website" buttons
   - Scans for external links
   - Filters out social media domains
   - Validates domain format

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| WE-V2-001 | 🟡 MEDIUM | Hardcoded excluded domains list | Lines 15-24 |
| WE-V2-002 | 🟢 LOW | Commented out DB helper function | Lines 401-440 |

---

### 10. PerformanceMonitor.js (Metrics Tracking) - 77 lines

**Purpose:** Lightweight system health and scraping metrics tracker.

#### PerformanceMonitor Class (4 methods)

| Method | Lines | Description |
|--------|-------|-------------|
| `constructor()` | 6-16 | Initialize metrics object |
| `recordJob()` | 23-33 | Record completion with duration |
| `recordError()` | 39-44 | Track error by type |
| `getStats()` | 50-60 | Return metrics with uptime and memory |
| `reset()` | 65-75 | Reset all metrics |

#### Metrics Tracked

```javascript
{
    startTime: Date.now(),
    jobsCompleted: number,
    jobsFailed: number,
    totalProcessingTime: number,
    averageProcessingTime: number,
    errors: { [type]: count },
    memoryUsage: 'N/A' | '123 MB',
    uptime: '3600s'
}
```

#### Issues Identified

| ID | Severity | Description | Location |
|----|----------|-------------|----------|
| PM-V2-001 | 🟢 LOW | `performance.memory` not available in all contexts | Lines 52-53 |

---

## 🔄 Critical Data Flows

### 1. Business Discovery (Area Search)

```mermaid
flowchart LR
    A[User Config] --> B[validateAreaSearchConfig]
    B --> C[generateHexGrid]
    C --> D[createTabsWithRecovery]
    D --> E[injectScrollEngine]
    E --> F[extractEnhanced]
    F --> G[handleBusinessBatch]
    G --> H[broadcastProgress]
```

### 2. Email Scraping

```mermaid
flowchart LR
    A[JobQueue] --> B[scrapeEmailForBusiness]
    B --> C{Circuit Open?}
    C -->|No| D[fetchWebsiteHTML]
    D --> E[parseHTMLInOffscreen]
    E --> F{Email Found?}
    F -->|No| G{Tab Eligible?}
    G -->|Yes| H[scrapeWithTab]
    H --> I[updateBusiness]
    F -->|Yes| I
```

### 3. Message Flow

```mermaid
flowchart TB
    UI[UI Layer] -->|sendMessage| IDX[index.js]
    CS[Content Script] -->|sendMessage| IDX
    IDX -->|response| UI
    IDX -->|execute| AS[area-search.js]
    IDX -->|execute| ES[email-scraper-v2.js]
    ES -->|fallback| TSF[TabScraperFallback.js]
    IDX -->|add job| JQ[jobQueue.js]
    JQ -->|callback| IDX
```

---

## ⚠️ Issues Summary

### By Severity

| Severity | Count | Description |
|----------|-------|-------------|
| 🔴 HIGH | 0 | None detected in this round |
| 🟡 MEDIUM | 8 | Code duplication, hardcoded values, fragile patterns |
| 🟢 LOW | 10 | Minor improvements, configurable constants |

### All Issues Table

| ID | File | Severity | Issue | Recommendation |
|----|------|----------|-------|----------------|
| IDX-V2-001 | index.js | 🟡 MEDIUM | Large switch statement | Consider command pattern |
| IDX-V2-002 | index.js | 🟡 MEDIUM | Duplicated email blacklist | Use shared CONFIG |
| AS-V2-001 | area-search.js | 🟡 MEDIUM | Duplicated normalizePhone | Import from lib |
| AS-V2-002 | area-search.js | 🟡 MEDIUM | Hardcoded CITIES | Use Nominatim API exclusively |
| ES-V2-001 | email-scraper-v2.js | 🟡 MEDIUM | Fragile isCircuitOpen import | Verify export |
| ES-V2-002 | email-scraper-v2.js | 🟡 MEDIUM | Hardcoded memory limits | Move to CONFIG |
| TSF-V2-001 | TabScraperFallback.js | 🟡 MEDIUM | Timeout resolves vs rejects | Document or fix behavior |
| WE-V2-001 | website-extractor.js | 🟡 MEDIUM | Hardcoded excluded domains | Move to CONFIG |
| IDX-V2-003 | index.js | 🟢 LOW | Console statements | Remove for production |
| AS-V2-003 | area-search.js | 🟢 LOW | Console.log in injected | Use silent mode |
| ES-V2-003 | email-scraper-v2.js | 🟢 LOW | Tax codes not always returned | Verify return path |
| JQ-V2-001 | jobQueue.js | 🟢 LOW | `window` reference invalid | Remove or check context |
| JQ-V2-002 | jobQueue.js | 🟢 LOW | Magic numbers | Use CONFIG constants |
| TSF-V2-002 | TabScraperFallback.js | 🟢 LOW | Hardcoded page priorities | Make configurable |
| DE-V2-001 | data-exporter.js | 🟢 LOW | Duplicated blacklist | Use shared CONFIG |
| OM-V2-001 | offscreen-manager.js | 🟢 LOW | Fixed retry config | Make configurable |
| WE-V2-002 | website-extractor.js | 🟢 LOW | Commented code | Remove or implement |
| PM-V2-001 | PerformanceMonitor.js | 🟢 LOW | performance.memory check | Add context check |

---

## 🏆 Strengths

1. **Robust Error Handling:** Circuit breakers, retry logic, graceful degradation
2. **5-Layer Anti-Detection:** SessionPool, fingerprint rotation, Gaussian delays
3. **Queue Persistence:** Survives service worker restarts
4. **Modular Design:** Clear separation between scraping strategies
5. **Italian B2B Features:** P.IVA and C.F. extraction across all paths
6. **Memory Management:** Progressive cleanup in area search
7. **Atomic Lock Pattern:** Race condition prevention in offscreen-manager

---

## 📊 Metrics

| Metric | Value |
|--------|-------|
| Total Lines | ~8,565 |
| Total Functions | ~268 |
| Message Actions | 30+ |
| Anti-Detection Layers | 5 |
| Circuit Breaker Types | 2 (domain, global) |
| Retry Strategies | 3 (immediate, backoff, tab fallback) |
| Persistence Points | 2 (JobQueue, SessionPool) |

---

## 📋 Comparison with v1 Analysis

| Aspect | v1 Analysis | v2 Analysis | Delta |
|--------|-------------|-------------|-------|
| Files Analyzed | 6 | 10 | +4 new files |
| Total Lines | ~7,620 | ~8,565 | +945 lines |
| HIGH Issues | 2 | 0 | Fixed |
| MEDIUM Issues | 9 | 8 | -1 (improvements) |
| LOW Issues | 6 | 10 | +4 (more thorough) |

> [!NOTE]
> Previous HIGH issues (duplicate `initialize()` and missing `isCircuitOpen` export) appear to have been resolved since v1 analysis.

---

*Analysis completed: December 16, 2025*

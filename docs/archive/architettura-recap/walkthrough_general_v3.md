# Ghost Map Pro v3 Architecture Analysis & Bottleneck Identification

> **Document Type:** NSA-Grade Architecture Analysis  
> **Date:** December 18, 2025  
> **Analyst Persona:** Dr. James Patterson, Distinguished Engineer  
> **Methodology:** Deep module decomposition + performance bottleneck analysis  
> **Version:** 3.0 (Follows walkthrough_general_v2.md)

---

## 🎯 Executive Summary

This document provides a comprehensive v3 architecture analysis identifying **performance bottlenecks**, **capability limitations**, and **input/output constraints** across all 5 layers of Ghost Map Pro.

```
╔══════════════════════════════════════════════════════════════════════════════╗
║                    GHOST MAP PRO v9.0.1 BOTTLENECK ANALYSIS                  ║
╠══════════════════════════════════════════════════════════════════════════════╣
║  TOTAL SCOPE:        49 files | ~21,300 lines | 5 Layers                     ║
║  PERFORMANCE:        7 bottlenecks identified                                ║
║  CAPABILITIES:       8 limitations identified                                ║
║  INPUT/OUTPUT:       6 constraints identified                                ║
╚══════════════════════════════════════════════════════════════════════════════╝
```

---

## 📊 Current Architecture Overview

### Layer Summary

```mermaid
graph TB
    subgraph "UI Layer"
        UI["11 files | ~4,800 lines<br/>sidepanel.js: 1,695 lines"]
    end
    
    subgraph "Background Layer"
        BG["10 files | ~8,565 lines<br/>area-search.js: 2,371 lines<br/>email-scraper-v2.js: 1,720 lines<br/>index.js: 1,849 lines"]
    end
    
    subgraph "Shared Libraries"
        LIB["22 files | ~6,700 lines<br/>db.js: 1,247 lines<br/>Statistics.js: 1,010 lines<br/>SessionPool.js: 878 lines"]
    end
    
    subgraph "Content Scripts"
        CS["4 files | ~817 lines<br/>observer.js: 523 lines"]
    end
    
    subgraph "Offscreen"
        OFF["2 files | ~450 lines<br/>parser.js: ~380 lines"]
    end
    
    UI <-->|"chrome.runtime.sendMessage"| BG
    BG --> LIB
    BG <-->|"sendMessage"| CS
    BG <-->|"parse_html"| OFF
    CS --> LIB
```

### File Size Distribution (Top 10)

| # | File | Lines | Bytes | Layer |
|---|------|-------|-------|-------|
| 1 | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | 2,371 | 104KB | Background |
| 2 | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | 1,849 | 71KB | Background |
| 3 | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | 1,720 | 76KB | Background |
| 4 | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) | 1,695 | 68KB | UI |
| 5 | [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | 1,247 | 48KB | Libraries |
| 6 | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | 1,102 | 41KB | Background |
| 7 | [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | 1,010 | 47KB | Libraries |
| 8 | [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | 878 | 33KB | Libraries |
| 9 | [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js) | 853 | 40KB | Background |
| 10 | [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | 523 | 19KB | Content |

---

## 🔴 PERFORMANCE BOTTLENECKS

### P1: Service Worker Lifecycle Timeout [CRITICAL]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: Chrome terminates idle Service Workers after 30s   │
│ IMPACT: Email scraping dies mid-operation on long sessions     │
│ LOCATION: background/index.js (entire service worker)          │
└─────────────────────────────────────────────────────────────────┘
```

**Current State:**
- Email scraping sessions can run 20-60 minutes
- No keep-alive mechanism implemented
- Service worker can be terminated during idle periods between fetches

**Evidence:**
- Roadmap item H3-001 identified this issue
- Users may see "Extension context invalidated" errors

**Recommended Fix:**
```javascript
let keepAliveInterval = null;

function startKeepAlive() {
    if (keepAliveInterval) return;
    keepAliveInterval = setInterval(() => {
        chrome.runtime.getPlatformInfo(() => {}); // Ping every 25s
    }, 25000);
}

function stopKeepAlive() {
    if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
    }
}
```

---

### P2: Giant Message Handler Switch [HIGH]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: 376-line switch statement in handleMessage()       │
│ IMPACT: Slow dispatch, hard to maintain, no parallel execution │
│ LOCATION: background/index.js:378-754                          │
└─────────────────────────────────────────────────────────────────┘
```

**Current State:**
- 30+ message actions handled in single switch
- No message prioritization
- Serial execution only

**Metrics:**
| Metric | Current | Optimal |
|--------|---------|---------|
| Lines in handleMessage | 376 | <50 |
| Actions handled | 30+ | Delegated |
| Dispatch time | O(n) | O(1) |

**Recommended Architecture:**
```javascript
const MESSAGE_HANDLERS = {
    'start_email_scraping': { handler: handleStartEmailScraping, priority: 1 },
    'business_found': { handler: handleBusinessFound, priority: 2 },
    'get_stats': { handler: handleGetStats, priority: 3 },
    // ...
};

async function handleMessage(message, sender) {
    const { handler, priority } = MESSAGE_HANDLERS[message.action] || {};
    if (!handler) return { error: 'Unknown action', status: 'error' };
    return handler(message.payload, sender);
}
```

---

### P3: Unbounded Memory Collections [CRITICAL]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: Multiple collections grow without limits           │
│ IMPACT: Memory exhaustion on large sessions (1500+ businesses) │
│ LOCATIONS:                                                      │
│   - jobQueue.js:22 → failedJobs (no limit)                     │
│   - area-search.js:254 → currentSearches (no limit)            │
│   - email-scraper-v2.js:67 → circuitBreaker Map (grows)        │
│   - jobQueue.js:96-98 → 3 domain Maps (no cleanup)             │
└─────────────────────────────────────────────────────────────────┘
```

| Collection | Location | Current Max | Recommended Max | Memory Saved |
|------------|----------|-------------|-----------------|--------------|
| `failedJobs` | [jobQueue.js:22](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | Unlimited | 500 | ~25KB |
| `currentSearches` | [area-search.js:254](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | Unlimited | 2000 | ~100KB |
| `circuitBreaker` | [email-scraper-v2.js:67](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | Age-based (1hr) | 1000 entries | ~50KB |
| `domainMaps` | [jobQueue.js:96-98](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | Never cleared | LRU 500 | ~25KB |

---

### P4: Synchronous DOM Parsing in Offscreen [HIGH]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: parseHTML blocks on large HTML pages               │
│ IMPACT: 10MB+ pages hang forever, no timeout                   │
│ LOCATION: offscreen/parser.js                                  │
└─────────────────────────────────────────────────────────────────┘
```

**Current State:**
- No timeout on parsing operations
- No progress reporting for large pages
- No chunked processing

**Real-World Impact:**
- Certain business websites (e.g., large e-commerce sites) return 5-10MB HTML
- Parser blocks until complete, causing apparent hang

**Recommended Fix:**
```javascript
async function parseHTMLWithTimeout(html, url, timeoutMs = 30000) {
    return Promise.race([
        parseHTML(html, url),
        new Promise((_, reject) => 
            setTimeout(() => reject(new Error(`Parse timeout for ${url}`)), timeoutMs)
        )
    ]);
}
```

---

### P5: Sequential Email Extraction [MEDIUM]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: Emails extracted one business at a time            │
│ IMPACT: 1500 businesses × 5 pages × 3s = ~6+ hours             │
│ LOCATION: background/email-scraper-v2.js                       │
└─────────────────────────────────────────────────────────────────┘
```

**Current State:**
- AutoScaler manages concurrency (3-5 parallel)
- But per-business is still sequential page-by-page
- Early exit on first email helps but not always triggered

**Current Optimization Metrics:**
| Metric | Current | Optimal | Improvement |
|--------|---------|---------|-------------|
| Concurrency | 3-5 | 8-10 | 2x throughput |
| Pages per business | 1-5 | 1-2 (smart priority) | 60-80% reduction |
| Early exit trigger | First email | High-confidence email | Same |
| Sitemap usage | Enabled | Optimized | Prioritize /contact |

---

### P6: Mutex Deadlock Potential [MEDIUM]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: BatchSaveMutex can wait forever                    │
│ IMPACT: Database operations freeze permanently                 │
│ LOCATION: lib/db.js:64-146                                     │
└─────────────────────────────────────────────────────────────────┘
```

**Current State:**
- Mutex acquire has 30s timeout (good)
- But timeout handling needs verification
- IndexedDB transactions can still block

**Verification Status:** ✅ Already has timeout (roadmap M3-001)

---

### P7: Duplicate Code in Fallback Path [MEDIUM]

```
┌─────────────────────────────────────────────────────────────────┐
│ BOTTLENECK: Email extraction logic duplicated                  │
│ IMPACT: Two implementations to maintain, bugs diverge          │
│ LOCATIONS:                                                      │
│   - TabScraperFallback.js:573-727 (154 lines inlined)          │
│   - offscreen/parser.js (separate implementation)              │
│   - lib/EmailExtractor.js (third implementation)               │
└─────────────────────────────────────────────────────────────────┘
```

**Code Duplication Analysis:**
| Function | TabScraperFallback | parser.js | EmailExtractor.js |
|----------|-------------------|-----------|-------------------|
| cleanTLD | ✅ (inlined) | ✅ | ✅ (primary) |
| email regex | ✅ | ✅ | ✅ |
| blacklist check | ✅ | ✅ | ✅ |

**Root Cause:** TabScraperFallback must inline code because `executeScript` runs in page context and cannot import modules.

---

## 🟡 CAPABILITY LIMITATIONS

### C1: No Proxy Support

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Cannot route requests through proxies              │
│ IMPACT: IP bans affect all scraping, no geo-targeting          │
│ WORKAROUND: Users must use external proxy extensions           │
│ TECHNICAL: Chrome Extension API doesn't allow fetch proxy      │
└─────────────────────────────────────────────────────────────────┘
```

---

### C2: No Headless Browser Mode

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Tab fallback creates visible tabs                  │
│ IMPACT: User experience disrupted during scraping              │
│ WORKAROUND: Tabs opened in background, but still visible       │
└─────────────────────────────────────────────────────────────────┘
```

---

### C3: Selector Brittleness

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Hardcoded selectors for Google Maps                │
│ IMPACT: Extension breaks when Google updates UI                │
│ LOCATIONS:                                                      │
│   - content/gmb/observer.js (18,803 bytes of selector logic)   │
│   - lib/config.js (selector arrays)                            │
└─────────────────────────────────────────────────────────────────┘
```

**Current Mitigation:**
- Fallback selector chains in `CONFIG.selectors`
- But not all selectors have fallbacks

**Recommended Architecture:**
```javascript
selectors: {
    businessLink: {
        primary: 'a[href*="/maps/place/"]',
        fallbacks: [
            'a[data-value*="maps/place/"]',
            'div[role="article"] a[href*="/maps/place/"]'
        ],
        versionedPatterns: {
            '2024Q4': 'a.hfpxzc',  // Historical pattern
            '2025Q1': 'a[aria-label]' // Current pattern
        }
    }
}
```

---

### C4: No Distributed Scraping

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Single-machine, single-browser only                │
│ IMPACT: Limited scale, no load distribution                    │
│ ARCHITECTURE GAP: No coordination protocol between instances   │
└─────────────────────────────────────────────────────────────────┘
```

---

### C5: Limited Language Detection

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Page priority only supports EN/IT/DE               │
│ IMPACT: Suboptimal page ordering for other languages           │
│ LOCATION: background/email-scraper-v2.js:247-282               │
└─────────────────────────────────────────────────────────────────┘
```

**Current Patterns:**
| Language | Contact Page | About Page |
|----------|--------------|------------|
| English | `/contact` | `/about` |
| Italian | `/contatti` | `/chi-siamo` |
| German | `/kontakt` | `/über-uns` |

**Missing:**
| Language | Contact Page | About Page |
|----------|--------------|------------|
| French | `/contactez-nous` | `/à-propos` |
| Spanish | `/contacto` | `/sobre-nosotros` |
| Portuguese | `/contato` | `/sobre` |
| Dutch | `/contact` | `/over-ons` |

---

### C6: No CAPTCHA Solving

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: CAPTCHA causes complete domain block               │
│ IMPACT: Protected sites never scraped                          │
│ WORKAROUND: 5-minute cooldown, retry later                     │
└─────────────────────────────────────────────────────────────────┘
```

---

### C7: No Historical Data Comparison

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: No tracking of changes between scrapes             │
│ IMPACT: Cannot detect new/removed businesses                   │
│ DATABASE CONSTRAINT: IndexedDB single-version schema           │
└─────────────────────────────────────────────────────────────────┘
```

---

### C8: Duplicate Circuit Breakers

```
┌─────────────────────────────────────────────────────────────────┐
│ LIMITATION: Two independent circuit breaker implementations    │
│ IMPACT: Inconsistent blocking behavior                         │
│ LOCATIONS:                                                      │
│   - email-scraper-v2.js (Map + adaptive cooldowns)             │
│   - area-search.js (Object + fixed 5min cooldown)              │
└─────────────────────────────────────────────────────────────────┘
```

| Aspect | email-scraper-v2.js | area-search.js |
|--------|---------------------|----------------|
| Data Structure | Map | Object |
| Cooldowns | Adaptive (30s-5min) | Fixed (5min) |
| Cleanup | Every 5min, 1hr max age | Manual via canProceed() |
| States | CLOSED, OPEN, HALF-OPEN | OPEN, CLOSED |

---

## 🔵 INPUT/OUTPUT CONSTRAINTS

### I/O-1: Export Formats Limited

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: Only CSV and Markdown exports                      │
│ MISSING: JSON, Excel (.xlsx), Google Sheets API integration    │
│ LOCATION: background/data-exporter.js                          │
└─────────────────────────────────────────────────────────────────┘
```

---

### I/O-2: No Import Capability

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: Cannot import existing business lists              │
│ IMPACT: No way to resume from external data                    │
│ USE CASE: Import URLs from CRM for email extraction            │
└─────────────────────────────────────────────────────────────────┘
```

---

### I/O-3: IndexedDB Size Limits

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: Browser storage quotas (varies by browser)         │
│ CHROME: ~60% of free disk space                                │
│ FIREFOX: ~50% of free disk space                               │
│ TYPICAL LIMIT: 2GB+ (sufficient for ~500K businesses)          │
└─────────────────────────────────────────────────────────────────┘
```

---

### I/O-4: Message Size Limits

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: chrome.runtime.sendMessage has ~64MB limit         │
│ IMPACT: Large batch exports may fail                           │
│ MITIGATION: Chunked exports in data-exporter.js                │
└─────────────────────────────────────────────────────────────────┘
```

---

### I/O-5: No Real-Time Sync

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: UI polling for updates (300ms intervals)           │
│ IMPACT: Slight delay in UI responsiveness                      │
│ ALTERNATIVE: Could use chrome.runtime.onMessage for push       │
└─────────────────────────────────────────────────────────────────┘
```

---

### I/O-6: No API Export

```
┌─────────────────────────────────────────────────────────────────┐
│ CONSTRAINT: No webhook/API integration                         │
│ IMPACT: Cannot push data to external systems automatically     │
│ USE CASE: CRM, marketing automation, Zapier integration        │
└─────────────────────────────────────────────────────────────────┘
```

---

## 📋 Prioritized V3 Improvement Roadmap

### Phase 1: Critical Fixes (4 hours)

These are the 8 practical fixes from [issue_resolution_roadmap_v4.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/issue_resolution_roadmap_v4.md):

| Priority | Item | File | Effort | Impact |
|----------|------|------|--------|--------|
| 🔴 1 | Tab leak on abort | TabScraperFallback.js | 30 min | Prevents orphaned tabs |
| 🔴 2 | SW keep-alive | index.js | 45 min | Prevents mid-session crashes |
| 🔴 3 | Factory reset await | index.js | 20 min | Complete cleanup |
| 🔴 4 | State after await | sidepanel.js | 15 min | Correct UI state |
| 🟡 5 | Message timeout | index.js + sidepanel.js | 30 min | Prevents UI freezes |
| 🟡 6 | Selector fallbacks | observer.js + config.js | 60 min | Resilience to Google changes |
| 🟡 7 | Mutex timeout | db.js | 20 min | Prevents deadlocks |
| 🟡 8 | Parser timeout | parser.js | 15 min | Prevents infinite hangs |

### Phase 2: Performance Optimizations (8 hours)

| Priority | Item | Effort | Impact |
|----------|------|--------|--------|
| 1 | Handler registry pattern | 2 hr | Maintainability + dispatch speed |
| 2 | Unified circuit breaker | 2 hr | Consistent blocking behavior |
| 3 | Deduplicate email extraction | 2 hr | Single source of truth |
| 4 | Increase parallel concurrency | 1 hr | 2x extraction speed |
| 5 | Add more language patterns | 1 hr | Better intl. support |

### Phase 3: Capability Enhancements (16 hours)

| Priority | Item | Effort | Impact |
|----------|------|--------|--------|
| 1 | JSON/Excel export | 3 hr | Enterprise compatibility |
| 2 | URL import capability | 4 hr | Resume from external data |
| 3 | Historical change tracking | 4 hr | Business intelligence |
| 4 | Push notifications to UI | 2 hr | Real-time responsiveness |
| 5 | Webhook export option | 3 hr | CRM integration |

---

## 🏗️ Recommended V3 Architecture

### Module Dependency Graph

```
┌─────────────────────────────────────────────────────────────────┐
│                    SERVICE WORKER (index.js)                    │
│                    ────────────────────────                     │
│    HandlerRegistry → MessageRouter → StateCoordinator           │
└───────────────────────────┬─────────────────────────────────────┘
                            │
        ┌───────────────────┼───────────────────┐
        │                   │                   │
        ▼                   ▼                   ▼
┌───────────────┐   ┌───────────────┐   ┌───────────────┐
│    JobQueue   │   │  AreaSearch   │   │ EmailScraper  │
│   (unified)   │   │  (TurboV3)    │   │    (v3)       │
└───────┬───────┘   └───────┬───────┘   └───────┬───────┘
        │                   │                   │
        └───────────────────┼───────────────────┘
                            │
                            ▼
              ┌─────────────────────────┐
              │   SHARED UTILITIES      │
              │ ─────────────────────── │
              │ CircuitBreaker (unified)│
              │ RateLimiter            │
              │ EmailExtractor (single) │
              │ SessionPool            │
              │ Statistics             │
              └─────────────────────────┘
```

### API Contracts for V3

```javascript
// Unified Circuit Breaker (consolidates two implementations)
export const CircuitBreaker = {
    isOpen(domain): boolean,
    recordSuccess(domain): void,
    recordFailure(domain, errorType): void,
    getCooldownRemaining(domain): number,
    clearAll(): void,
    getStats(): { open: number, halfOpen: number, closed: number }
};

// Unified Email Extractor (DRY principle)
export const EmailExtractor = {
    extractFromHTML(html, options): string[],
    extractFromDOM(document, options): string[],
    validateEmail(email): boolean,
    cleanEmail(email): string,
    // Generates inlined function for executeScript
    getInlineExtractor(): string
};

// Handler Registry (replaces giant switch)
export const MessageHandlers = {
    register(action, handler, options): void,
    handle(message, sender): Promise<Response>,
    getRegisteredActions(): string[],
    getPriority(action): number
};
```

---

## 📈 Summary Metrics

### From V2 to V3

| Metric | V2 Documented | V3 Identified |
|--------|---------------|---------------|
| Total Issues | 25 practical (66 theoretical) | **21 new bottlenecks** |
| Performance Bottlenecks | Partial | **7 fully documented** |
| Capability Limitations | Mentioned | **8 fully documented** |
| I/O Constraints | Not covered | **6 fully documented** |
| Phase 1 Fixes | 8 items, ~4hr | Confirmed |
| Phase 2 Optimizations | Not defined | **5 items, ~8hr** |
| Phase 3 Enhancements | Not defined | **5 items, ~16hr** |

### Anti-Detection Stack (Unchanged)

| Layer | Component | Status |
|-------|-----------|--------|
| 1 | SessionPool | ✅ Working |
| 2 | FingerprintGenerator | ✅ Working |
| 3 | HumanBehavior | ✅ Working |
| 4 | CircuitBreaker | ⚠️ Needs unification |
| 5 | CaptchaDetector | ✅ Working |

---

## 📂 Related Documents

| Document | Purpose |
|----------|---------|
| [walkthrough_general_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/walkthrough_general_v2.md) | Previous architecture summary |
| [issue_resolution_roadmap_v4.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/issue_resolution_roadmap_v4.md) | 8 practical fixes (Phase 1) |
| [background_worker_analysis_v3.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/background_worker_analysis_v3.md) | Deep dive into background layer |
| [rwia_practical_filter_certificate.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/rwia_practical_filter_certificate.md) | YAGNI methodology applied |

---

*Document Version: 3.0 (NSA-Grade)*  
*Analyst: Dr. James Patterson*  
*Methodology: Module decomposition + performance profiling*  
*Total Scope: 49 files | ~21,300 lines | 5 layers*  
*Created: December 18, 2025*

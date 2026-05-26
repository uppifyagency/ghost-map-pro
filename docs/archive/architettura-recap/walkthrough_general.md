# 🔬 Ghost Map Pro v9.0.1 - Deep Application Analysis

**Analysis Date:** December 16, 2025  
**Purpose:** Comprehensive review of workflows, data flows, functions, and internal dependencies

---

## 📊 Executive Overview

| Metric | Value |
|--------|-------|
| **Total Lines of Code** | ~15,000+ (excluding tests/docs) |
| **Background Modules** | 10 files |
| **Library Modules** | 22 files |
| **Content Scripts** | 4 files |
| **UI Components** | 11 files |
| **Workflows** | 10 NSA-grade workflows |
| **Extension Version** | 9.0.1 (Manifest V3) |

---

## 🏗️ Architecture Layers

```mermaid
flowchart TB
    subgraph UI["📱 UI LAYER"]
        SP["Sidepanel (1585 lines)"]
        ASM["Area Search Modal"]
        FM["Failed Modal"]
        SM["Storage Modal"]
    end

    subgraph BG["⚙️ BACKGROUND SERVICE WORKER"]
        SW["sw.js (Entry)"]
        IDX["index.js (1799 lines)<br/>Message Router"]
        AS["area-search.js (2309 lines)<br/>Turbo Mode"]
        ES["email-scraper-v2.js (1659 lines)"]
        JQ["jobQueue.js (1077 lines)"]
        TSF["TabScraperFallback.js (778 lines)"]
    end

    subgraph LIB["📚 SHARED LIBRARIES"]
        DB["db.js (1052 lines)<br/>IndexedDB"]
        SESS["SessionPool.js (842 lines)"]
        STAT["Statistics.js (1000 lines)"]
        FP["FingerprintGenerator.js (627 lines)"]
        EXT["EmailExtractor.js (663 lines)"]
        AUTO["AutoScaler.js (379 lines)"]
    end

    subgraph OFF["🔒 OFFSCREEN"]
        PARSE["parser.js (430 lines)"]
    end

    subgraph CS["📄 CONTENT SCRIPTS"]
        OBS["observer.js (448 lines)"]
        IX["index.js"]
        LD["loader.js"]
    end

    UI --> BG
    BG --> LIB
    BG --> OFF
    BG --> CS
```

---

## 🔄 Core Data Flows

### 1. Business Discovery Flow (Area Search)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        TURBO AREA SEARCH PIPELINE                            │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  USER INPUT                                                                  │
│  ┌──────────┐                                                                │
│  │ City     │ → validateAreaSearchConfig()                                   │
│  │ Radius   │   - Max 50 char city name                                      │
│  │ Keywords │   - Max 100km radius                                           │
│  │ Tabs     │   - Keyword sanitization                                       │
│  └──────────┘                                                                │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ generateHexGrid() - Honeycomb Pattern                                 │   │
│  │ • ~6.9km optimal spacing (4km effective radius × √3)                  │   │
│  │ • Coordinate jittering for anti-pattern                               │   │
│  │ • Grid optimization based on area size                                │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ processBatch() - Parallel Tab Execution                               │   │
│  │ • 6 tabs default (configurable 1-10)                                  │   │
│  │ • HumanBehavior.humanDelay() for timing                               │   │
│  │ • CaptchaDetector monitoring                                          │   │
│  │ • createTabsWithRecovery() with timeout handling                      │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ executeScript() - Per Tab Extraction                                  │   │
│  │ • Up to 150 scroll iterations                                         │   │
│  │ • extractEnhanced() data extraction                                   │   │
│  │ • Inline phone/website normalization                                  │   │
│  │ • Opening hours extraction                                            │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ handleBusinessBatch() → IndexedDB                                     │   │
│  │ • URL normalization (trailing slash handling)                         │   │
│  │ • Duplicate detection via processedUrls LRU cache                     │   │
│  │ • BatchSaveMutex for concurrent write protection                      │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

### 2. Email Scraping Flow

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         EMAIL SCRAPING PIPELINE                              │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  START: startEmailScraping()                                                 │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ getBusinessesForEmailScraping()                                       │   │
│  │ • Filter: website !== null                                            │   │
│  │ • Filter: emailScraped === false                                      │   │
│  │ • Filter: isValidScrapableUrl() - exclude socials                     │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ JobQueue.add() - Priority Scheduling                                  │   │
│  │ • Domain-level rate limiting (2s same-domain delay)                   │   │
│  │ • Gaussian delays (2-20s range)                                       │   │
│  │ • Concurrency controlled by AutoScaler                                │   │
│  │ • Domain retry budgets (max 3 failures per domain)                    │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ scrapeEmailForBusiness()                                              │   │
│  │ │                                                                     │   │
│  │ ├─► isCircuitOpen(domain) - Check domain cooldown                     │   │
│  │ │                                                                     │   │
│  │ ├─► fetchWebsiteHTML()                                                │   │
│  │ │   • SessionPool.getSession() for headers                            │   │
│  │ │   • FingerprintGenerator for coherent fingerprint                   │   │
│  │ │   • 30s timeout with AbortController                                │   │
│  │ │                                                                     │   │
│  │ ├─► isCloudflareChallenge() - Multi-indicator detection               │   │
│  │ │   • "cf-" class detection                                           │   │
│  │ │   • Meta content checks                                             │   │
│  │ │   • False positive mitigation                                       │   │
│  │ │                                                                     │   │
│  │ └─► [On Success] parseHTMLInOffscreen()                               │   │
│  │     [On Failure] shouldRetryWithTab() → scrapeWithTab()               │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ Offscreen Document (parser.js)                                        │   │
│  │ • Receives: { action: 'parse_html', target: 'offscreen', html, url }  │   │
│  │ • EmailExtractor.extractClean()                                       │   │
│  │ • cleanTLD() - Fix truncated TLDs                                     │   │
│  │ • Email blacklist filtering                                           │   │
│  │ • Italian tax codes (Partita IVA, Codice Fiscale)                     │   │
│  │ • Social links extraction                                             │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│       │                                                                      │
│       ▼                                                                      │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │ updateBusiness() → IndexedDB                                          │   │
│  │ • emails[], socialLinks{}, emailScraped=true                          │   │
│  │ • Statistics.recordRequest()                                          │   │
│  │ • Statistics.recordBusinessProcessed()                                │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│                                                                              │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

### 3. Tab Fallback Flow (JavaScript Sites)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                    TAB-BASED SCRAPER FALLBACK                                 │
│              (For JS-rendered sites, CAPTCHAs, Cloudflare)                    │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                               │
│  TRIGGER CONDITIONS (shouldRetryWithTab):                                     │
│  • 'net::ERR_BLOCKED_BY_CLIENT'                                               │
│  • 'cloudflare' challenge detected                                            │
│  • 'captcha' keywords                                                         │
│  • 'empty_html' (SPA/JS-rendered)                                             │
│  • 'socket hang up'                                                           │
│  • 'session retired'                                                          │
│                                                                               │
│       │                                                                       │
│       ▼                                                                       │
│  ┌────────────────────────────────────────────────────────────────────────┐  │
│  │ scrapeWithTab(business, options)                                       │  │
│  │                                                                        │  │
│  │ 1. createTab(url, config) - Open background tab                        │  │
│  │ 2. waitForPageLoad() - Wait for 'complete' status                      │  │
│  │ 3. getOrderedPages() - Prioritized page list:                          │  │
│  │    • Homepage (priority 0)                                             │  │
│  │    • /contact, /contatti (priority 1)                                  │  │
│  │    • /about, /chi-siamo (priority 2)                                   │  │
│  │    • Other pages (priority 3)                                          │  │
│  │                                                                        │  │
│  │ 4. For each page (max 4):                                              │  │
│  │    ├─► navigateToPage()                                                │  │
│  │    ├─► waitForPageLoad()                                               │  │
│  │    └─► extractEmailsFromTab() → chrome.scripting.executeScript()       │  │
│  │                                                                        │  │
│  │ 5. extractEmailsFromDOM() - Page context function:                     │  │
│  │    • mailto: links extraction                                          │  │
│  │    • Visible text regex matching                                       │  │
│  │    • data-* attributes scanning                                        │  │
│  │    • cleanTLD() for each email                                         │  │
│  │    • Blacklist filtering                                               │  │
│  │                                                                        │  │
│  │ 6. cleanupTab() - Always close tab                                     │  │
│  └────────────────────────────────────────────────────────────────────────┘  │
│                                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 🔐 Anti-Detection Architecture

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                           5-LAYER ANTI-DETECTION STACK                         │
├───────────────────────────────────────────────────────────────────────────────┤
│                                                                                │
│  LAYER 1: SessionPool (Crawlee-inspired)                                       │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • Max 20 concurrent sessions                                              │ │
│  │ • Session rotation after 30 uses (maxUsageCount)                          │ │
│  │ • Error score tracking → retire after 3 errors (maxErrorScore)            │ │
│  │ • 30-minute max session age (1800s)                                       │ │
│  │ • Per-domain blocking detection (403, 429, 503)                           │ │
│  │ • Cookie persistence per session/domain                                   │ │
│  │ • LRU eviction for memory management                                      │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  LAYER 2: FingerprintGenerator                                                 │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • 8+ browser profiles (Chrome Win10/11/macOS, Firefox, Edge, Safari)      │ │
│  │ • Coherent User-Agent + Sec-CH-* headers                                  │ │
│  │ • Locale support: en-US, it-IT                                            │ │
│  │ • Browser-specific header omissions (Firefox: no Sec-CH-*, etc.)          │ │
│  │ • Profile rotation with consistency within session                        │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  LAYER 3: HumanBehavior (area-search.js)                                       │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • gaussianDelay() - Box-Muller transform for natural timing               │ │
│  │ • humanDelay(min=500, max=2000) - Variable delays                         │ │
│  │ • occasionalPause(probability=0.15, pause=3000) - Random pauses           │ │
│  │ • jitterCoordinate() - Coordinate randomization                           │ │
│  │ • Array shuffling to break sequential patterns                            │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  LAYER 4: CircuitBreaker (email-scraper-v2.js)                                 │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • Domain-level failure tracking                                           │ │
│  │ • Adaptive cooldowns based on error type:                                 │ │
│  │   - RATE_LIMITED: 60s    - CLOUDFLARE: 120s                               │ │
│  │   - BLOCKED: 300s (5m)   - CAPTCHA: 300s (5m)                             │ │
│  │   - SOCKET_ERROR: 30s    - EMPTY_HTML: 30s                                │ │
│  │ • Circuit opens after consecutive failures                                 │ │
│  │ • Half-open state for recovery testing                                     │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  LAYER 5: CaptchaDetector (area-search.js)                                     │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • Google CAPTCHA detection in page content                                 │ │
│  │ • Cloudflare challenge detection (multi-indicator)                         │ │
│  │ • Consecutive failure counter (openCircuit after threshold)               │ │
│  │ • 5-minute cooldown period                                                 │ │
│  │ • getRemainingCooldown() for UI feedback                                   │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## 📨 Message Routing System

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                          MESSAGE ARCHITECTURE                                  │
├───────────────────────────────────────────────────────────────────────────────┤
│                                                                                │
│  SIDEPANEL → BACKGROUND (chrome.runtime.sendMessage)                           │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • start_email_scraping     → startEmailScraping()                         │ │
│  │ • stop_email_scraping      → jobQueue.stop()                              │ │
│  │ • start_area_search        → AreaSearch.startTurboV3()                    │ │
│  │ • export_data              → exportDataModule()                           │ │
│  │ • export_emails_markdown   → exportEmailsMarkdownModule()                 │ │
│  │ • get_stats                → dbInstance.getStats()                        │ │
│  │ • retry_failed_businesses  → retryFailedBusinesses()                      │ │
│  │ • clear_database           → dbInstance.clear()                           │ │
│  │ • delete_businesses        → dbInstance.deleteBusinesses()                │ │
│  │ • get_storage_breakdown    → dbInstance.getStorageBreakdown()             │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  BACKGROUND → OFFSCREEN (message.target = 'offscreen')                         │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • parse_html               → parseHTML() in parser.js                     │ │
│  │ • ping                     → Health check response                        │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  BACKGROUND → CONTENT SCRIPT (chrome.tabs.sendMessage)                         │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • start_scraping           → DOMObserver.start()                          │ │
│  │ • stop_scraping            → DOMObserver.stop()                           │ │
│  │ • force_collect_all        → DOMObserver.forceCollectAll()                │ │
│  │ • get_observer_stats       → DOMObserver.getStats()                       │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  CONTENT SCRIPT → BACKGROUND (chrome.runtime.sendMessage)                      │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • business_found           → handleBusinessFound()                        │ │
│  │ • debug_log                → console.log forwarding                       │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  BROADCAST: BACKGROUND → ALL (chrome.runtime.sendMessage)                      │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ • email_progress           → UI progress updates                          │ │
│  │ • area_search_progress     → Area search status updates                   │ │
│  │ • queue_status             → Job queue status                             │ │
│  │ • stats_update             → Real-time statistics                         │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## 💾 Database Schema

```
┌───────────────────────────────────────────────────────────────────────────────┐
│                     INDEXEDDB: GhostMapPro_v9                                  │
├───────────────────────────────────────────────────────────────────────────────┤
│                                                                                │
│  STORE: businesses                                                             │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ keyPath: googleMapsUrl                                                    │ │
│  │                                                                          │ │
│  │ INDEXES:                                                                  │ │
│  │ • hasWebsite (boolean)                                                   │ │
│  │ • hasEmail (boolean)                                                     │ │
│  │ • emailScraped (boolean)                                                 │ │
│  │ • category (string)                                                      │ │
│  │ • timestamp (number)                                                     │ │
│  │ • website (string, unique: false)                                        │ │
│  │                                                                          │ │
│  │ SCHEMA:                                                                   │ │
│  │ {                                                                        │ │
│  │   googleMapsUrl: string,      // Primary key                             │ │
│  │   title: string,              // Business name                           │ │
│  │   category: string,           // Business category                       │ │
│  │   address: string,            // Physical address                        │ │
│  │   phone: string,              // Normalized phone                        │ │
│  │   website: string,            // Website URL (normalized)                │ │
│  │   emails: string[],           // Scraped emails                          │ │
│  │   socialLinks: object,        // { facebook, instagram, ... }            │ │
│  │   emailScraped: boolean,      // Has been processed                      │ │
│  │   scrapeError: string,        // Error message if failed                 │ │
│  │   partitaIva: string,         // Italian VAT (11 digits)                 │ │
│  │   codiceFiscale: string,      // Italian tax code (16 chars)             │ │
│  │   openingHours: string,       // GMB opening hours                       │ │
│  │   timestamp: number           // Save timestamp                          │ │
│  │ }                                                                        │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
│  STORE: settings                                                               │
│  ┌──────────────────────────────────────────────────────────────────────────┐ │
│  │ keyPath: key                                                              │ │
│  │                                                                          │ │
│  │ KEYS:                                                                     │ │
│  │ • scrapeStats (Statistics persistence)                                    │ │
│  │ • userSettings (Extension settings)                                       │ │
│  │ • dbInstanceId (Unique database identifier)                               │ │
│  └──────────────────────────────────────────────────────────────────────────┘ │
│                                                                                │
└───────────────────────────────────────────────────────────────────────────────┘
```

---

## ⚠️ Critical Issues & Flaws

### 🔴 HIGH Priority Issues

| ID | Issue | Location | Impact |
|----|-------|----------|--------|
| **H-001** | innerHTML without sanitization | [ui/sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js), [ui/failed-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/failed-modal.js) | Potential XSS if user-controlled data reaches innerHTML |
| **H-002** | Broad host permissions | [manifest.json](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/manifest.json) | `http://*/*`, `https://*/*` required for email scraping but overly permissive |
| **H-003** | Memory leak in area search | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | `TURBO_STATE.searches[]` accumulates during large searches |

---

### 🟠 MEDIUM Priority Issues

| ID | Issue | Location | Description |
|----|-------|----------|-------------|
| **M-001** | Console statements in production | Multiple | 164 console statements cause info disclosure |
| **M-002** | Missing promise catch handlers | [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js), [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js), [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | Unhandled rejections can crash extension |
| **M-003** | setTimeout without cleanup | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | 15+ instances without clearTimeout |
| **M-004** | AbortController not tracked | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js), [SitemapDiscovery.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SitemapDiscovery.js) | Request cancellation unreliable |
| **M-005** | Singleton initialization race | [SessionPool](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#45-782), [Statistics](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#39-969) | Fragile pattern if params differ |
| **M-006** | WeakMap memory management | [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | Elements may be GC'd before processing |
| **M-007** | Race in JobQueue resume | `jobQueue.js:173-183` | isPaused and isProcessing race window |
| **M-008** | DB version mismatch risk | [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | Version bumps without migrations |

---

### 🟡 LOW Priority Issues

| ID | Issue | Description |
|----|-------|-------------|
| L-001 | Magic numbers | Hardcoded values without constants |
| L-002 | Inconsistent error handling | Mixed patterns across modules |
| L-003 | Large function sizes | Functions >200 lines (hard to maintain) |
| L-004 | Deep nesting | >4 levels in area-search.js |
| L-005 | Missing TypeScript | No type safety |
| L-006 | Duplicate code patterns | Email extraction in multiple places |
| L-007 | Test coverage gaps | Limited automated tests |

---

## 🔗 Internal Dependencies Graph

```
                    ┌─────────────────────────────────────────────┐
                    │                  index.js                    │
                    │            (Background Router)               │
                    └──────────────────────┬──────────────────────┘
                                           │
           ┌───────────────────────────────┼───────────────────────────────┐
           │                               │                               │
           ▼                               ▼                               ▼
┌──────────────────────┐     ┌─────────────────────────┐     ┌─────────────────────┐
│    area-search.js    │     │   email-scraper-v2.js   │     │     jobQueue.js     │
│    (2309 lines)      │     │     (1659 lines)        │     │    (1077 lines)     │
└──────────┬───────────┘     └───────────┬─────────────┘     └──────────┬──────────┘
           │                             │                              │
           │         ┌───────────────────┼───────────────────┐         │
           │         │                   │                   │         │
           ▼         ▼                   ▼                   ▼         ▼
    ┌──────────────────────────────────────────────────────────────────────┐
    │                         SHARED LIBRARIES                              │
    │                                                                       │
    │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  │
    │  │ SessionPool │  │ Statistics  │  │  AutoScaler │  │SystemMonitor│  │
    │  │ (842 lines) │  │ (1000 lines)│  │ (379 lines) │  │ (451 lines) │  │
    │  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  │
    │         │                │                │                │         │
    │         ▼                │                │                │         │
    │  ┌─────────────────┐     │                │                │         │
    │  │  Fingerprint    │     ▼                ▼                ▼         │
    │  │   Generator     │   ┌────────────────────────────────────────┐    │
    │  │  (627 lines)    │   │              utils.js                  │    │
    │  └─────────────────┘   │           (logger, sleep, etc.)        │    │
    │                        └────────────────────────────────────────┘    │
    │                                          │                           │
    │                                          ▼                           │
    │                               ┌──────────────────┐                   │
    │                               │     config.js    │                   │
    │                               │  (320 lines)     │                   │
    │                               └──────────────────┘                   │
    └───────────────────────────────────────────────────────────────────────┘
```

---

## 🔧 Key Communication Points

### Critical Integration Points

1. **Service Worker ↔ Offscreen Document**
   - Only communication: `parse_html` and [ping](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js#356-376) actions
   - Target validation: `message.target === 'offscreen'`
   - Failure mode: Falls back to `parseHTMLDirect()` in background

2. **Background ↔ Content Script**
   - Content script injection: `chrome.scripting.executeScript()`
   - Message passing: `chrome.tabs.sendMessage()`
   - Critical for area-search scroll coordination

3. **JobQueue ↔ AutoScaler**
   - JobQueue queries `autoScaler.getConcurrency()`
   - AutoScaler adjusts based on success rate
   - SystemMonitor provides memory pressure signals

4. **SessionPool ↔ Statistics**
   - Late-bound via [setSessionPoolForStats()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#26-34)
   - Avoids circular import
   - Statistics pulls session retirement counts

---

## 📋 Workflow Summary

| Workflow | Description | Agent Role |
|----------|-------------|------------|
| `/nsa-requirements` | Analyze and expand requirements | Dr. Sarah Chen |
| `/nsa-ux-design` | Design UI and experience | Marcus Rodriguez |
| `/nsa-architecture` | Define modular structure | Dr. James Patterson |
| `/nsa-implement` | Generate production code | Alexandra Volkov |
| `/nsa-security-review` | NSA-grade security audit | Col. Michael Torres |
| `/nsa-compliance` | Chrome Web Store validation | Lisa Chen |
| `/nsa-fix-bugs` | Fix identified issues | David Kim |
| `/nsa-test` | Browser testing | Jennifer Walsh |
| `/nsa-package` | Create final package | Robert Martinez |
| `/nsa-full-cycle` | Run all workflows in sequence | Master |

---

## 📊 Code Quality Metrics

| Module | Lines | Functions | Complexity | Quality |
|--------|-------|-----------|------------|---------|
| [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | 2,309 | 91 | VERY HIGH | ⚠️ Needs refactoring |
| [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | 1,799 | 56 | HIGH | ⚠️ Large file |
| [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | 1,659 | 34 | HIGH | ✅ Well-structured |
| [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) | 1,585 | 55 | HIGH | ⚠️ UI complexity |
| [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | 1,077 | 35 | MEDIUM | ✅ Good |
| [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | 1,052 | 75 | MEDIUM | ✅ Well-documented |
| [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | 1,000 | 41 | MEDIUM | ✅ Good |
| [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | 842 | 36 | MEDIUM | ✅ Crawlee-inspired |

---

## ✅ Strengths

1. **Robust Anti-Detection** - 5-layer stack inspired by Crawlee
2. **Good Separation of Concerns** - Clear module boundaries
3. **Comprehensive Error Handling** - Try-catch in most critical paths
4. **Well-Documented** - JSDoc comments, inline explanations
5. **Progressive Fixes** - Evidence of multiple security hardening iterations
6. **Sophisticated Rate Limiting** - Gaussian delays, domain budgets
7. **Graceful Fallbacks** - Tab fallback for JS sites

---

## ❌ Weaknesses

1. **innerHTML XSS Risk** - Should use DOMPurify
2. **Memory Management** - Accumulating arrays in long operations
3. **Promise Chain Gaps** - Missing catch handlers
4. **Test Coverage** - Limited automated testing
5. **Code Duplication** - Email extraction in multiple files
6. **Large Files** - Some files exceed 2000 lines

---

## 🎯 Conclusion

Ghost Map Pro v9.0.1 is a **mature, well-architected Chrome extension** with sophisticated anti-detection capabilities. The codebase shows evidence of multiple refactoring cycles (noted by "AUDIT FIX", "BUG FIX", "PHASE X FIX" comments).

**Security Score: 75/100** - Suitable for production with the noted improvements.

**Primary Recommendation:** Prioritize sanitizing innerHTML assignments and adding comprehensive promise error handling before next release.

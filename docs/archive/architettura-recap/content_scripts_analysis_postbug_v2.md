# 📄 Content Scripts Layer - Atomic (x50) Deep Analysis

## Executive Summary

This document provides an atomic-level (x50) analysis of all Content Scripts files (~817 lines total) plus their key dependency ([SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js) - 272 lines). These scripts run within Google Maps pages to extract business listings and communicate with the service worker.

| File | Lines | Bytes | Primary Purpose |
|------|-------|-------|-----------------|
| [loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js) | 28 | 1,083 | Dynamic ESM import loader |
| [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js) | 211 | 5,519 | State management & message handling |
| [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | 505 | 16,755 | DOM observation & business extraction |
| [scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js) | 73 | 1,886 | Manual mode utility stub |

**Key Dependency**:
- [SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js) | 272 lines | Field extraction strategies

---

## 1. Loader Script ([loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js)) - 28 Lines

### 1.1 Purpose

Entry point for content script injection. Uses dynamic ESM import to bypass module restrictions.

### 1.2 Complete Code Analysis

```javascript
// Lines 7-12: Intentional console.log (LOW-008 FIX)
// Runs BEFORE logger module loads - needed for bootstrap diagnostics
console.log('[CONTENT SCRIPT LOADER] Executing on:', window.location.href);

// Lines 14-27: Async IIFE with comprehensive error handling
(async () => {
    try {
        const src = chrome.runtime.getURL('content/gmb/index.js');
        await import(src);  // Dynamic ESM import
    } catch (error) {
        console.error('[CONTENT SCRIPT LOADER] ✗ Failed to load:', error);
        console.error('Error details:', { message: error.message, stack: error.stack });
    }
})();
```

### 1.3 Design Decision: Why console.log?

| Approach | Reason |
|----------|--------|
| `console.log` over `logger` | BLOCK-8 FIX: Logger module not yet available at bootstrap |
| Detailed error object | Stack traces critical for debugging injection failures |

---

## 2. Main Entry Point ([index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js)) - 211 Lines

### 2.1 Architecture

```mermaid
graph TB
    subgraph "State Variables"
        Observer["observer: DOMObserver"]
        IsMonitoring["isMonitoring: boolean"]
    end
    
    subgraph "Lifecycle Functions"
        Init["initialize()"]
        Start["startMonitoring()"]
        Stop["stopMonitoring()"]
        Reset["reset()"]
        GetStatus["getStatus()"]
    end
    
    subgraph "Communication"
        Handler["handleNewBusiness()"]
        Listener["chrome.runtime.onMessage"]
    end
    
    Init --> Observer
    Start --> Observer
    Stop --> Observer
    Handler -->|"sendMessage with retry"| BG["Background SW"]
    Listener --> Start & Stop & Reset & GetStatus
```

### 2.2 Functions Breakdown

| Function | Lines | Purpose | Returns |
|----------|-------|---------|---------|
| [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#953-985) | 25-37 | Create singleton DOMObserver | void |
| [startMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#39-63) | 42-62 | Start observer, set flag | `{status: 'started'}` |
| [stopMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#64-85) | 67-84 | Stop observer, return stats | `{status, stats}` |
| [getStatus()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#240-257) | 89-95 | Current state + page URL | `{isMonitoring, stats, pageUrl}` |
| [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | 100-106 | Clear processed URLs | `{status: 'reset'}` |
| [handleNewBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#108-139) | 111-138 | **BLOCK-8 FIX**: Send with retry | void |

### 2.3 BLOCK-8 FIX: SendMessage Retry Logic (Lines 114-138)

```javascript
const sendWithRetry = async (attempt = 1) => {
    try {
        await chrome.runtime.sendMessage({
            action: 'business_found',
            payload: business
        });
    } catch (error) {
        if (chrome.runtime.lastError || 
            error.message?.includes('Extension context invalidated')) {
            if (attempt < 3) {
                const delay = Math.pow(2, attempt) * 100; // 200ms, 400ms, 800ms
                await new Promise(r => setTimeout(r, delay));
                return sendWithRetry(attempt + 1);
            }
        }
        logger.error('Failed to save business after retries:', error);
    }
};
```

**Pattern**: Exponential backoff (200ms → 400ms → 800ms) on extension context invalidation.

### 2.4 Message Handler (Lines 144-205)

| Action | Handler | Response |
|--------|---------|----------|
| `start_scraping` | [startMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#39-63) | `{status}` |
| `force_collect_all` | [forceCollectAll()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#367-402) | `{status, found, added, alreadyProcessed}` |
| `stop_scraping` | [stopMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#64-85) | `{status, stats}` |
| `get_status` | [getStatus()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#240-257) | `{isMonitoring, stats, pageUrl}` |
| [reset](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | `{status}` |

#### AUDIT FIX #2: Message Filtering (Lines 145-153)

```javascript
// Ignore messages targeted to offscreen document
if (message.target === 'offscreen') return false;
if (message.action === 'parse_html' || message.action === 'ping') return false;
```

**Purpose**: Prevents race conditions with offscreen document messages.

---

## 3. DOM Observer ([observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js)) - 505 Lines

### 3.1 Architecture

```mermaid
graph TB
    subgraph "DOMObserver Core"
        MO["MutationObserver<br/>childList + subtree"]
        IO["IntersectionObserver<br/>Randomized threshold"]
        Queue["processingQueue<br/>MAX: 50,000"]
        LRU["LRUCache<br/>processedUrls"]
    end
    
    subgraph "Memory Protection (BLOCK-3)"
        Pending["_pendingElements<br/>Map with timestamps"]
        Cleanup["_cleanupInterval<br/>30s orphan cleanup"]
    end
    
    subgraph "Extraction"
        SE["SelectorEngine"]
        Phone["Phone Normalizer"]
        Hours["Opening Hours Parser"]
    end
    
    MO -->|"New nodes"| Check["checkForBusinesses()"]
    Check -->|"a[href*='/maps/place/']"| IO
    IO -->|"isIntersecting"| Queue
    Queue --> Extract["extractBusinessData()"]
    Extract --> SE
    Extract --> Phone
    Extract --> Hours
    Extract --> Callback["onNewBusiness()"]
    
    Pending --> Cleanup
```

### 3.2 LRUCache Class (Lines 24-50)

```javascript
class LRUCache {
    maxSize: number   // CONFIG.limits.LRU_CACHE_SIZE || 10000
    cache: Map<string, true>

    add(key): void    // Evict oldest if at capacity
    has(key): boolean
    clear(): void
    get size: number
}
```

**BUG-012 FIX**: Uses CONFIG value instead of hardcoded 10000.

### 3.3 DOMObserver Class Constants (Lines 53-57)

| Constant | Value | Purpose |
|----------|-------|---------|
| `MAX_PROCESSING_QUEUE_SIZE` | 50,000 | BLOCK-3 (MED-009): Extreme safety limit |
| `PENDING_ELEMENT_TIMEOUT` | 60,000ms | BLOCK-3 (CRIT-006): Orphan cleanup threshold |

### 3.4 Constructor Properties (Lines 59-75)

| Property | Type | Purpose |
|----------|------|---------|
| `config` | Object | Configuration from CONFIG |
| `onNewBusiness` | Function | Callback for extracted businesses |
| `observer` | MutationObserver | DOM mutation listener |
| `intersectionObserver` | IntersectionObserver | Viewport visibility |
| `processedUrls` | LRUCache | Deduplication (BUG-012) |
| `processingQueue` | Array | Pending extractions |
| `isProcessing` | boolean | Queue lock |
| `debouncedProcess` | Function | 500ms debounced processor |
| `selectorEngine` | SelectorEngine | Field extraction |
| `elementToUrl` | WeakMap | Element → URL (GC-friendly) |
| `_pendingElements` | Map | BLOCK-3: Element → {url, addedAt} |
| `_cleanupInterval` | number | BLOCK-3: Orphan cleanup timer |

### 3.5 start() Method (Lines 80-110)

```mermaid
flowchart TD
    A[start] --> B[Create MutationObserver]
    B --> C[Create IntersectionObserver]
    C --> D[Random rootMargin: 50-500px]
    D --> E[Random threshold: 0.05-0.15]
    E --> F[processExistingBusinesses]
    F --> G[Start cleanup interval: 30s]
```

**BUG-013 FIX**: Randomized intersection parameters for anti-detection:
- `rootMargin`: 50-500px (was 100-300px)
- `threshold`: 0.05-0.15 (randomized)

### 3.6 stop() Method (Lines 115-134)

1. Disconnect MutationObserver
2. Disconnect IntersectionObserver
3. BLOCK-3 (CRIT-006): Clear cleanup interval
4. Clear `_pendingElements` Map

### 3.7 handleMutations() (Lines 139-149)

For each mutation with added nodes:
- Check if node is `ELEMENT_NODE`
- Call [checkForBusinesses(node)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#179-204)

### 3.8 handleIntersection() (Lines 154-169)

```javascript
entries.forEach(entry => {
    if (entry.isIntersecting) {
        const url = this.elementToUrl.get(entry.target);
        if (url && !this.processedUrls.has(url)) {
            this.addToProcessingQueue(entry.target, url);
            this.intersectionObserver.unobserve(entry.target);
            this.elementToUrl.delete(entry.target);
            // BLOCK-3: Remove from pending tracking
            this._pendingElements.delete(entry.target);
        }
    }
});
```

### 3.9 checkForBusinesses() (Lines 182-203)

| Step | Operation |
|------|-----------|
| 1 | Query `a[href*="/maps/place/"]` links |
| 2 | For each unprocessed URL: store in WeakMap, track in `_pendingElements`, observe |
| 3 | Fallback: check `CONFIG.selectors.businessLink` |

### 3.10 addToProcessingQueue() - BLOCK-3 FIX (Lines 231-241)

```javascript
// MED-009: Prevent unbounded queue growth
if (this.processingQueue.length >= DOMObserver.MAX_PROCESSING_QUEUE_SIZE) {
    logger.warn(`[Queue] Max size (50000) reached, dropping oldest 10%`);
    const removeCount = Math.floor(50000 * 0.1);
    this.processingQueue.splice(0, removeCount);
}
this.processingQueue.push({ element, url });
this.debouncedProcess();
```

### 3.11 processQueue() (Lines 246-281)

```javascript
while (this.processingQueue.length > 0) {
    const { element, url } = this.processingQueue.shift();
    if (!this.processedUrls.has(url)) {
        this.processedUrls.add(url);
        const business = await this.extractBusinessData(element, url);
        if (business) this.onNewBusiness(business);
    }
    await new Promise(r => setTimeout(r, 10));  // Yield to main thread
}
```

### 3.12 extractBusinessData() (Lines 287-396) - **CRITICAL**

```mermaid
flowchart TD
    Start["Find container<br/>role='article' | div[jsaction] | parent²"]
    Start --> SE["SelectorEngine.extractAll(container)"]
    SE --> Business["Create business object"]
    Business --> Phone{"Phone validation"}
    Phone -->|"Array"| NormArray["Deduplicate + normalize each"]
    Phone -->|"String"| NormStr["Validate + normalize"]
    Phone -->|"Missing"| FallbackPhone["Regex fallback"]
    NormArray & NormStr & FallbackPhone --> Category{"Category?"}
    Category -->|"Missing"| CatFallback["jsaction or .fontBodySmall"]
    Category --> Hours["Extract Opening Hours"]
    Hours --> DevCheck{"isDevelopment?"}
    DevCheck -->|"Yes"| RawText["Add rawText (500 chars)"]
    DevCheck -->|"No"| Return["Return business"]
    RawText --> Return
```

**Business Object Structure**:
```javascript
{
    googleMapsUrl: string,
    timestamp: number,
    emailScraped: false,
    title: string,
    rating: number | null,
    reviews: number | null,
    website: string | null,
    phone: string | null,      // Normalized via phone-normalizer.js
    address: string | null,
    category: string,
    openingHours?: string,     // Italian B2B feature
    rawText?: string           // Development only
}
```

**Italian B2B Opening Hours Patterns** (Lines 356-383):

| Pattern | Example |
|---------|---------|
| [(Chiuso\|Aperto) · Apre/Chiude...alle ore HH:MM](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js#160-193) | `Chiuso · Apre mar alle ore 09:30` |
| `Aperto 24 ore` | 24-hour locations |
| `Orario: ...` | `Orario: Lun-Ven 9-13 / 15-19` |
| `HH:MM - HH:MM` | `09:00 - 18:00` |

### 3.13 forceCollectAll() - Turbo Mode (Lines 402-432)

Bypasses IntersectionObserver for immediate collection:
1. Find ALL `/maps/place/` links on page
2. Add all unprocessed directly to queue
3. Process immediately (no debounce)
4. Return: `{found, added, alreadyProcessed}`

### 3.14 extractPhone() (Lines 437-453)

Uses `CONFIG.extraction.phone.gmbPatterns` with:
- `isValidPhone()` validation
- [normalizePhone()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1254-1308) from centralized module

**BUG-012 FIX**: Phone normalization moved to [lib/phone-normalizer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/phone-normalizer.js)

### 3.15 _cleanupOrphanedElements() - BLOCK-3 CRIT-006 (Lines 462-481)

```javascript
// Called every 30 seconds
_cleanupOrphanedElements() {
    const now = Date.now();
    for (const [element, data] of this._pendingElements.entries()) {
        if (now - data.addedAt > 60000) {  // 60s timeout
            this.elementToUrl.delete(element);
            this._pendingElements.delete(element);
            this.intersectionObserver.unobserve(element);
        }
    }
}
```

**Purpose**: Prevents memory leaks from elements that were added to IntersectionObserver but never became visible.

### 3.16 getStats() & reset() (Lines 486-501)

```javascript
getStats() {
    return {
        processed: this.processedUrls.size,
        queued: this.processingQueue.length,
        isProcessing: this.isProcessing
    };
}

reset() {
    this.processedUrls.clear();
    this.processingQueue = [];
}
```

---

## 4. Scroller ([scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js)) - 73 Lines

### 4.1 Purpose

**BLOCK-8 (LOW-007)**: Intentionally kept as utility stub for future features.

### 4.2 HumanScroller Class

| Method | Lines | Purpose |
|--------|-------|---------|
| [constructor(containerSelector)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/animations.js#223-224) | 18-22 | Store selector, log manual mode |
| [start()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#68-98) | 27-30 | **No-op**: Logs "scroll manually" |
| [stop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#196-210) | 35-38 | Set `isScrolling = false` |
| [isAtEnd()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#40-50) | 43-49 | Check if scrolled to bottom (50px threshold) |
| [scrollToTop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#51-60) | 54-59 | Smooth scroll to top |
| [scrollToBottom()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#61-70) | 64-69 | Smooth scroll to bottom |

---

## 5. SelectorEngine ([lib/SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js)) - 272 Lines

### 5.1 Strategy Registry (Lines 20-85)

| Field | Strategies (Priority Order) |
|-------|----------------------------|
| `title` | aria-label → h1.DUwDvf → .fontHeadlineLarge → [role="heading"] → .qBF1Pd → .NrDZNb |
| `rating` | aria-label pattern (stars/stelle) → span content → .ceNzKf → .MW4etd |
| `reviews` | aria-label pattern → content pattern → .F7nice → .UY7F9 |
| `website` | authority link → aria-label → data attributes → **text_pattern** (Hotels) |
| `phone` | button[data-item-id^="phone"] → **text_pattern** (Italian formats) |
| `address` | button[data-item-id="address"] → **text_pattern** (Via/Viale/Corso...) |
| `category` | button[jsaction*="category"] → .DkEaL → various selectors |

### 5.2 Strategy Types

| Type | Method | Description |
|------|--------|-------------|
| `attribute` | [extractAttribute()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#140-161) | Get attribute value with optional pattern |
| `selector` | [extractSelector()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#174-187) | Query selector + text content |
| [content](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content) | [extractContent()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#188-231) | Pattern match on visible text |
| `text_pattern` | [extractTextPattern()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#232-246) | Regex on entire container text |

### 5.3 Key Methods

| Method | Lines | Purpose |
|--------|-------|---------|
| [extractAll(container)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#88-100) | 91-99 | Extract all fields using strategies |
| [extractField(container, strategies)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#101-123) | 104-122 | Try strategies until success |
| [executeStrategy(container, strategy)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#124-139) | 127-138 | Dispatch to strategy method |
| [extractAttribute()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#140-161) | 143-160 | Attribute extraction with multi support |
| [extractSelector()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#174-187) | 177-186 | Selector text extraction |
| [extractContent()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#188-231) | 191-230 | Content pattern matching |
| [extractTextPattern()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#232-246) | 235-245 | Full text regex scan |
| [looksLikeUrl(str)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#247-255) | 250-254 | URL validation helper |
| [isExcludedDomain(domain)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#256-270) | 259-269 | Filter social/booking sites |

### 5.4 Excluded Domains (Lines 260-267)

```javascript
const excluded = [
    'google.', 'goo.gl', 'maps.', 'googleapis.',
    'facebook.', 'fb.com', 'instagram.', 'twitter.', 'x.com',
    'youtube.', 'linkedin.', 'tiktok.', 'pinterest.',
    'booking.com', 'tripadvisor.', 'expedia.', 'hotels.com',
    'airbnb.', 'yelp.', 'paginegialle.', 'tuttocitta.',
    'apple.com', 'play.google', 'android.com'
];
```

---

## 6. Data Flow

```mermaid
sequenceDiagram
    participant Page as Google Maps Page
    participant Loader as loader.js
    participant Index as index.js
    participant Observer as DOMObserver
    participant SE as SelectorEngine
    participant BG as Background SW
    
    Page->>Loader: Content script injected
    Loader->>Index: Dynamic import()
    Index->>Observer: new DOMObserver()
    Index->>Observer: observer.start()
    
    loop On scroll / DOM change
        Page->>Observer: MutationObserver callback
        Observer->>Observer: checkForBusinesses()
        Note over Observer: Track in _pendingElements
        Observer->>Observer: IntersectionObserver
        Note over Observer: Remove from _pendingElements
        Observer->>Observer: processQueue()
        Observer->>SE: extractAll(container)
        SE-->>Observer: {title, rating, website, phone...}
        Observer->>Index: onNewBusiness(business)
        Index->>BG: sendMessage with retry (max 3)
    end
    
    loop Every 30 seconds
        Observer->>Observer: _cleanupOrphanedElements()
    end
```

---

## 7. Applied Fixes Summary

| ID | File | Fix Description |
|----|------|-----------------|
| **BUG-012** | observer.js | Use CONFIG for LRU cache size |
| **BUG-012** | observer.js | Centralized phone normalization |
| **BUG-013** | observer.js | Wider randomization for anti-detection |
| **BLOCK-3 MED-009** | observer.js | Max queue size (50,000) with 10% eviction |
| **BLOCK-3 CRIT-006** | observer.js | Orphan element cleanup (60s timeout) |
| **BLOCK-8 MED-008** | index.js | SendMessage retry with exponential backoff |
| **BLOCK-8 LOW-007** | scroller.js | Intentional stub preservation |
| **BLOCK-8 LOW-008** | loader.js | Intentional console.log for bootstrap |
| **AUDIT FIX #2** | index.js | Message filtering for offscreen |

---

## 8. Identified Issues (Post-Fixes)

### 8.1 MEDIUM Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| CS-001 | observer.js | Container search fallbacks not logged | Debugging difficulty |
| CS-002 | SelectorEngine.js | Hardcoded CSS class selectors (e.g., `h1.DUwDvf`) | Brittle to Google UI changes |

### 8.2 LOW Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| CS-003 | scroller.js | Entire class is unused stub | ~70 lines of dead code |
| CS-004 | observer.js | `rawText` in dev mode could leak if CONFIG check fails | Minor data exposure |
| CS-005 | SelectorEngine.js | No caching of extracted results | Repeated extractions if called multiple times |

---

## 9. Anti-Detection Measures

| Feature | Location | Description |
|---------|----------|-------------|
| Random rootMargin | observer.js:94 | 50-500px randomization |
| Random threshold | observer.js:99 | 0.05-0.15 randomization |
| Debounced processing | observer.js:69 | 500ms debounce |
| Human-like delays | observer.js:277 | 10ms yield between extractions |
| Viewport triggering | observer.js:95-102 | Only extract visible elements |
| LRU deduplication | observer.js:65 | Configurable cache size |

---

## 10. Message Communication

### 10.1 Outbound (Content → Background)

| Message | Payload | Retry Logic |
|---------|---------|-------------|
| `business_found` | Business object | 3 retries, exponential backoff |

### 10.2 Inbound (Background → Content)

| Message | Handler | Response |
|---------|---------|----------|
| `start_scraping` | Start monitoring | `{status}` |
| `force_collect_all` | Turbo mode | `{status, found, added}` |
| `stop_scraping` | Stop monitoring | `{status, stats}` |
| `get_status` | Get state | `{isMonitoring, stats, pageUrl}` |
| [reset](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js#321-340) | Clear cache | `{status}` |

### 10.3 Filtered Messages

```javascript
// Ignored by content script:
- {target: 'offscreen', ...}   // For offscreen document
- {action: 'parse_html', ...}  // For offscreen document  
- {action: 'ping', ...}        // Health check
```

---

## 11. Summary

The Content Scripts layer provides:

✅ **Strengths**:
- Dual observer pattern (Mutation + Intersection) for efficient detection
- LRU cache with configurable size prevents memory growth
- Anti-detection randomization in viewport parameters
- WeakMap + Map for comprehensive element tracking
- BLOCK-3 fixes: Queue limits + orphan cleanup
- BLOCK-8 fixes: Retry logic + message filtering
- Italian B2B features (opening hours, phone normalization)
- SelectorEngine with multiple fallback strategies

⚠️ **Areas for Improvement**:
- Replace hardcoded CSS selectors in SelectorEngine with data attributes
- Consider removing scroller.js or documenting future use case
- Add logging for which container fallback was used
- Cache SelectorEngine results per container

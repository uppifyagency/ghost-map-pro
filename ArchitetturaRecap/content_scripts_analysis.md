# 📄 Content Scripts Layer - Atomic (x50) Deep Analysis

## Executive Summary

This document provides an atomic-level (x50) analysis of all Content Scripts files (~739 lines total) that run within Google Maps pages to extract business listings. These scripts operate in the page context and communicate with the service worker via `chrome.runtime.sendMessage`.

| File | Lines | Primary Purpose |
|------|-------|-----------------|
| [loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js) | 25 | Dynamic ESM import loader |
| [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js) | 196 | State management & message handling |
| [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | 448 | DOM observation & business extraction |
| [scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js) | 70 | Manual mode utility stub |

**Dependencies**:
- [lib/config.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/config.js) → CONFIG, getElements
- [lib/utils.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/utils.js) → logger, debounce, isInViewport, isValidPhone
- [lib/SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js) → SelectorEngine (field extraction strategies)
- [lib/phone-normalizer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/phone-normalizer.js) → normalizePhone

---

## 1. Loader Script ([loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js)) - 25 Lines

### 1.1 Purpose

Entry point for content script injection. Uses dynamic ESM import to load the main content script.

### 1.2 Code Structure

```javascript
// Line 8-9: Security logging
console.log('[CONTENT SCRIPT LOADER] Executing on:', window.location.href);

// Lines 11-24: Async IIFE with error handling
(async () => {
    try {
        const src = chrome.runtime.getURL('content/gmb/index.js');
        await import(src);  // Dynamic ESM import
        console.log('[CONTENT SCRIPT LOADER] ✓ Main content script loaded successfully');
    } catch (error) {
        console.error('[CONTENT SCRIPT LOADER] ✗ Failed to load:', error);
    }
})();
```

### 1.3 Why Dynamic Import?

| Approach | Pros | Cons |
|----------|------|------|
| Static `<script>` | Simpler | No ESM modules support |
| **Dynamic `import()`** | ESM support, tree-shaking | Requires `web_accessible_resources` in manifest |

---

## 2. Main Entry Point ([index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js)) - 196 Lines

### 2.1 Architecture

```mermaid
graph TB
    subgraph "Content Script State"
        Observer[DOMObserver Instance]
        IsMonitoring[isMonitoring Flag]
    end
    
    subgraph "Lifecycle"
        Init[initialize]
        Start[startMonitoring]
        Stop[stopMonitoring]
        Reset[reset]
    end
    
    subgraph "Communication"
        Listener[chrome.runtime.onMessage]
        SendMsg[chrome.runtime.sendMessage]
    end
    
    Init --> Observer
    Start --> Observer
    Stop --> Observer
    Reset --> Observer
    Listener --> Start & Stop & Reset
    Observer -->|handleNewBusiness| SendMsg
```

### 2.2 State Variables

```javascript
let observer = null;      // DOMObserver instance
let isMonitoring = false; // Active monitoring flag
```

### 2.3 Functions

| Function | Lines | Purpose |
|----------|-------|---------|
| [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js#145-216) | 25-37 | Create DOMObserver instance (singleton pattern) |
| [startMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#39-63) | 42-62 | Start observer.start(), set `isMonitoring = true` |
| [stopMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#64-85) | 67-84 | Stop observer, return stats |
| [getStatus()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#239-256) | 89-95 | Return current state + page URL |
| [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1521-1524) | 100-106 | Clear processed URLs cache |
| [handleNewBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#108-124) | 111-123 | Send `business_found` message to background |

### 2.4 Message Handling (Lines 129-190)

| Action | Handler | Response |
|--------|---------|----------|
| `start_scraping` | [startMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#39-63) | `{status: 'started'}` |
| `force_collect_all` | `observer.forceCollectAll()` | `{status: 'collected', found, added, alreadyProcessed}` |
| `stop_scraping` | [stopMonitoring()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#64-85) | `{status: 'stopped', stats}` |
| `get_status` | [getStatus()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#239-256) | `{isMonitoring, stats, pageUrl}` |
| [reset](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1521-1524) | [reset()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1521-1524) | `{status: 'reset'}` |

#### Message Filtering (AUDIT FIX #2)

```javascript
// Lines 131-138: Ignore messages not for this script
if (message.target === 'offscreen') return false;
if (message.action === 'parse_html' || message.action === 'ping') return false;
```

**Purpose**: Prevents race conditions with offscreen document messages.

### 2.5 Auto-Initialize

```javascript
// Line 193: Initialize on load
initialize();
```

---

## 3. DOM Observer ([observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js)) - 448 Lines

### 3.1 Architecture

```mermaid
graph TB
    subgraph "DOMObserver"
        MO[MutationObserver<br/>childList + subtree]
        IO[IntersectionObserver<br/>Viewport Detection]
        Queue[processingQueue]
        LRU[LRUCache<br/>Processed URLs]
    end
    
    subgraph "Extraction"
        SE[SelectorEngine]
        Phone[Phone Normalizer]
        Hours[Opening Hours Parser]
    end
    
    MO -->|"New nodes"| CheckBiz[checkForBusinesses]
    CheckBiz -->|"a[href*='/maps/place/']"| IO
    IO -->|"isIntersecting"| Queue
    Queue --> Extract[extractBusinessData]
    Extract --> SE
    Extract --> Phone
    Extract --> Hours
    Extract --> Callback[onNewBusiness callback]
```

### 3.2 LRUCache Class (Lines 24-50)

```javascript
class LRUCache {
    maxSize: number          // Default: CONFIG.limits.LRU_CACHE_SIZE || 10000
    cache: Map<string, true>

    add(key): void    // Remove oldest if at capacity
    has(key): boolean
    clear(): void
    get size(): number
}
```

**BUG-012 FIX**: Uses CONFIG value instead of hardcoded 10000.

### 3.3 DOMObserver Class (Lines 52-447)

#### Constructor (Lines 53-66)

| Property | Type | Purpose |
|----------|------|---------|
| `config` | Object | Configuration from CONFIG |
| `onNewBusiness` | Function | Callback for extracted businesses |
| `observer` | MutationObserver | DOM mutation listener |
| `intersectionObserver` | IntersectionObserver | Viewport visibility |
| `processedUrls` | LRUCache | Deduplication cache |
| `processingQueue` | Array | Pending extraction queue |
| `isProcessing` | boolean | Queue processing lock |
| `debouncedProcess` | Function | 500ms debounced queue processor |
| `selectorEngine` | SelectorEngine | Field extraction strategies |
| `elementToUrl` | WeakMap | Element → URL mapping (GC-friendly) |

#### start() (Lines 71-97)

1. Create MutationObserver on `document.body` (childList + subtree)
2. Create IntersectionObserver with **anti-detection randomization**:
   - **BUG-013 FIX**: Random rootMargin (50-500px instead of 100-300px)
   - Random threshold (0.05-0.15)
3. Process existing businesses on page

#### stop() (Lines 102-114)

Disconnects both observers and sets to null.

#### handleMutations() (Lines 119-129)

For each added element node, calls [checkForBusinesses()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js#157-180).

#### handleIntersection() (Lines 134-147)

When element enters viewport:
1. Get URL from WeakMap
2. If not processed, add to queue
3. Unobserve element
4. Delete from WeakMap

#### checkForBusinesses() (Lines 160-179)

1. Find all `a[href*="/maps/place/"]` links
2. For each unprocessed URL:
   - Store in WeakMap
   - Observe with IntersectionObserver
3. Also check fallback selectors from CONFIG

#### extractBusinessUrl() (Lines 184-202)

```javascript
// Extract from href or data-value attribute
// Normalize to origin + pathname only
return urlObj.origin + urlObj.pathname;
```

#### processQueue() (Lines 215-250)

```javascript
// Processing loop with queue lock
while (queue.length > 0) {
    const { element, url } = queue.shift();
    if (!processedUrls.has(url)) {
        processedUrls.add(url);
        const business = await extractBusinessData(element, url);
        if (business) onNewBusiness(business);
    }
    await sleep(10);  // Yield to main thread
}
```

#### extractBusinessData() (Lines 256-364) - **CRITICAL**

```mermaid
flowchart TD
    Start[Find container<br/>role='article' or div[jsaction]] --> SE[SelectorEngine.extractAll]
    SE --> Business[Create business object]
    Business --> Phone{Phone validation}
    Phone -->|Array| Normalize[Deduplicate + normalize]
    Phone -->|String| ValidateStr[Validate + normalize]
    Phone -->|Missing| Fallback[Regex fallback on containerText]
    Normalize & ValidateStr & Fallback --> Category{Category?}
    Category -->|Missing| CatFallback[Check jsaction, .fontBodySmall]
    Category --> Hours[Extract Opening Hours]
    Hours --> Return[Return business]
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
    phone: string | null,
    address: string | null,
    category: string,
    openingHours?: string,  // Italian B2B feature
    rawText?: string        // Development only
}
```

**Italian B2B Opening Hours Feature** (Lines 320-352):

| Pattern | Example |
|---------|---------|
| Chiuso/Aperto + Apre/Chiude | `Chiuso · Apre mar alle ore 09:30` |
| 24 hours | `Aperto 24 ore` |
| Orario label | `Orario: Lun-Ven 9-13 / 15-19` |
| Time range | `09:00 - 18:00` |

#### forceCollectAll() (Lines 371-401) - **Turbo Mode**

Bypasses IntersectionObserver for immediate collection:
1. Find ALL `/maps/place/` links
2. Add all unprocessed to queue directly
3. Process queue immediately (skip debounce)
4. Return stats: `{found, added, alreadyProcessed}`

#### extractPhone() (Lines 406-422)

Uses `CONFIG.extraction.phone.gmbPatterns` for extraction with validation and normalization.

#### getStats() (Lines 429-435)

```javascript
return {
    processed: this.processedUrls.size,
    queued: this.processingQueue.length,
    isProcessing: this.isProcessing
}
```

#### reset() (Lines 440-444)

Clears processedUrls cache and processingQueue.

---

## 4. Scroller ([scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js)) - 70 Lines

### 4.1 Purpose

**Stub class** kept for potential future use. Currently not used in manual scrolling mode.

### 4.2 HumanScroller Class

| Method | Lines | Purpose |
|--------|-------|---------|
| [constructor(containerSelector)](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js#46-92) | 15-19 | Store selector, log manual mode |
| [start()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js#141-185) | 24-28 | **No-op**: Logs "scroll manually" message |
| [stop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#195-209) | 32-36 | Set `isScrolling = false` |
| [isAtEnd()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#37-47) | 40-46 | Check if scrolled to bottom (50px threshold) |
| [scrollToTop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#48-57) | 51-56 | Smooth scroll to top |
| [scrollToBottom()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js#58-67) | 61-66 | Smooth scroll to bottom |

---

## 5. SelectorEngine Integration (Dependency)

The [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) depends on [SelectorEngine](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#17-271) from [lib/SelectorEngine.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js) for robust field extraction.

### 5.1 Extraction Strategies

| Field | Strategy Priority |
|-------|-------------------|
| `title` | aria-label → heading selector → data-text |
| `rating` | aria-label pattern → span.content → text pattern |
| `reviews` | aria-label pattern → span.content |
| `website` | href + text pattern → text pattern fallback |
| `phone` | href pattern → aria-label → text pattern |
| `address` | aria-label → text content |
| `category` | selector → text content |

### 5.2 Strategy Types

| Type | Method | Description |
|------|--------|-------------|
| `attribute` | [extractAttribute()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#140-161) | Get attribute value with optional pattern |
| `selector` | [extractSelector()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#174-187) | Query selector + text content |
| [content](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content) | [extractContent()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#188-231) | Pattern match on visible text |
| `textPattern` | [extractTextPattern()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SelectorEngine.js#232-246) | Regex on entire container text |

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
        Observer->>Observer: IntersectionObserver (viewport check)
        Observer->>Observer: processQueue()
        Observer->>SE: extractAll(container)
        SE-->>Observer: {title, rating, website, phone...}
        Observer->>Index: onNewBusiness(business)
        Index->>BG: sendMessage({action: 'business_found'})
    end
```

---

## 7. Anti-Detection Measures

| Feature | Location | Description |
|---------|----------|-------------|
| Random rootMargin | observer.js:85-91 | 50-500px randomization (BUG-013 FIX) |
| Random threshold | observer.js:90 | 0.05-0.15 randomization |
| Debounced processing | observer.js:63 | 500ms debounce on queue processing |
| Human-like delays | observer.js:246 | 10ms yield between extractions |
| Viewport triggering | observer.js:86-93 | Only extract visible elements |

---

## 8. Identified Issues

### 8.1 HIGH Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| CS-001 | observer.js | `elementToUrl` WeakMap entries could orphan if IntersectionObserver never fires | Memory leak potential |

### 8.2 MEDIUM Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| CS-002 | index.js | [handleNewBusiness()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js#108-124) doesn't wait for sendMessage response | No retry on failure |
| CS-003 | observer.js | `processingQueue` has no size limit | Memory concern with rapid scrolling |
| CS-004 | observer.js | Line 267: Container search uses multiple fallbacks but no logging of which succeeded | Debugging difficulty |

### 8.3 LOW Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| CS-005 | scroller.js | Entire class is stub with no functionality | Dead code |
| CS-006 | loader.js | Uses `console.log` instead of logger | Inconsistent logging |
| CS-007 | observer.js | Lines 354-356: `rawText` stored in dev mode leaks to production if CONFIG.isDevelopment check fails | Minor data leak |

---

## 9. Message Communication

### 9.1 Outbound (Content → Background)

| Message | Payload | Response Expected |
|---------|---------|-------------------|
| `business_found` | Business object | `{success: true}` |

### 9.2 Inbound (Background → Content)

| Message | Handler | Response |
|---------|---------|----------|
| `start_scraping` | Start monitoring | `{status}` |
| `force_collect_all` | Turbo mode collect | `{status, found, added}` |
| `stop_scraping` | Stop monitoring | `{status, stats}` |
| `get_status` | Get state | `{isMonitoring, stats, pageUrl}` |
| [reset](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js#1521-1524) | Clear cache | `{status}` |

### 9.3 Filtered Messages (AUDIT FIX #2)

```javascript
// These messages are ignored by content script:
- {target: 'offscreen', ...}  // For offscreen document
- {action: 'parse_html', ...} // For offscreen document
- {action: 'ping', ...}       // Health check
```

---

## 10. Summary

The Content Scripts layer provides:

✅ **Strengths**:
- Dual observer pattern (Mutation + Intersection) for efficient detection
- LRU cache prevents unbounded memory growth
- Anti-detection randomization in viewport threshold
- WeakMap for GC-friendly element tracking
- SelectorEngine strategies for robust extraction with fallbacks
- Italian B2B specific features (opening hours, phone normalization)
- Message filtering to prevent race conditions with offscreen

⚠️ **Areas for Improvement**:
- Add queue size limit for processingQueue
- Add retry logic for failed sendMessage calls
- Consider removing scroller.js stub or implementing auto-scroll
- Use consistent logger instead of console.log
- Add orphan detection for WeakMap entries

# Ghost Map Pro v9.0.1 - Content Scripts Analysis v2

> **Analysis Type:** Atomic-Level Deep Review (x50 Microscope) - Round 2  
> **Scope:** Content Scripts (4 files, ~817 lines)  
> **Date:** December 16, 2025  
> **Files:** [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js), [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js), [loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js), [scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js)

---

## 📁 File Overview

| File | Lines | Purpose | Complexity |
|------|-------|---------|------------|
| [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | 505 | DOM observation & data extraction | 🔴 Critical |
| [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js) | 211 | Entry point & message handling | 🟠 High |
| [scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js) | 73 | Scroll utilities (stub) | ⚪ Simple |
| [loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js) | 28 | ES module bootstrap | ⚪ Simple |

---

## 🏗️ Architecture

```mermaid
graph LR
    subgraph "Content Script Layer"
        LD["loader.js<br/>(Bootstrap)"]
        IX["index.js<br/>(Controller)"]
        OBS["observer.js<br/>(DOM Observer)"]
        SCR["scroller.js<br/>(Utilities)"]
    end
    
    subgraph "External"
        BG["Background<br/>Service Worker"]
        GMB["Google Maps<br/>Page DOM"]
    end
    
    LD --> IX
    IX --> OBS
    IX --> SCR
    OBS <--> GMB
    IX <-->|chrome.runtime.sendMessage| BG
```

---

## 📄 File-by-File Analysis

### 1. observer.js (DOM Observer) - 505 lines

**Purpose:** Robust business listing detection with MutationObserver and IntersectionObserver.

#### Key Classes

| Class | Lines | Description |
|-------|-------|-------------|
| `LRUCache` | 24-50 | Memory-safe URL deduplication |
| `DOMObserver` | 52-502 | Main observation logic |

#### DOMObserver Methods (20+)

| Method | Lines | Description |
|--------|-------|-------------|
| `constructor()` | 59-75 | Initialize observers, queue, cache |
| `start()` | 77-110 | Start MutationObserver + IntersectionObserver |
| `stop()` | 112-134 | Disconnect observers |
| `handleMutations()` | 136-149 | Process DOM mutations |
| `handleIntersection()` | 151-169 | Viewport visibility detection |
| `checkForBusinesses()` | 179-203 | Find business elements |
| `extractBusinessUrl()` | 205-226 | Get GMB URL from element |
| `addToProcessingQueue()` | 228-241 | Queue for extraction |
| `processQueue()` | 243-281 | Process queued items |
| `extractBusinessData()` | 283-396 | Full data extraction |
| `forceCollectAll()` | 398-432 | Turbo mode immediate collect |
| `extractPhone()` | 434-453 | Phone number extraction |
| `_cleanupOrphanedElements()` | 457-481 | Memory cleanup |

#### LRU Cache (Memory Safety)

```javascript
class LRUCache {
    constructor(maxSize) {
        this.maxSize = maxSize;  // Default: 10,000
        this.cache = new Map();
    }
    
    add(key) {
        if (this.cache.size >= this.maxSize) {
            const oldest = this.cache.keys().next().value;
            this.cache.delete(oldest);
        }
        this.cache.set(key, Date.now());
    }
}
```

#### Business Data Schema

```javascript
{
    googleMapsUrl: string,  // Primary identifier
    title: string,
    category: string,
    address: string,
    phone: string,         // Normalized via phone-normalizer.js
    website: string,
    rating: string,
    reviews: string,
    openingHours: string,
    timestamp: number
}
```

---

### 2. index.js (Controller) - 211 lines

**Purpose:** Content script entry point with message handling and state management.

#### Functions (12 total)

| Function | Lines | Description |
|----------|-------|-------------|
| `initialize()` | 22-37 | Create DOMObserver |
| `startMonitoring()` | 39-62 | Start observation |
| `stopMonitoring()` | 64-84 | Stop observation |
| `getStatus()` | 86-95 | Return current state |
| `reset()` | 97-106 | Clear processed URLs |
| `handleNewBusiness()` | 108-138 | Send to background with retry |

#### Message Handling

```javascript
// Supported actions
case 'start_scraping':    // → startMonitoring()
case 'force_collect_all': // → observer.forceCollectAll()
case 'stop_scraping':     // → stopMonitoring()
case 'get_status':        // → getStatus()
case 'reset':             // → reset()

// Ignored (not for content script)
if (message.target === 'offscreen') return false;
if (message.action === 'parse_html') return false;
```

#### Retry Logic (BLOCK-8 FIX)

```javascript
const sendWithRetry = async (attempt = 1) => {
    try {
        await chrome.runtime.sendMessage({
            action: 'business_found',
            payload: business
        });
    } catch (error) {
        if (attempt < maxRetries) {
            const delay = Math.pow(2, attempt) * 100; // 200, 400, 800ms
            await sleep(delay);
            return sendWithRetry(attempt + 1);
        }
    }
};
```

---

### 3. loader.js (Bootstrap) - 28 lines

**Purpose:** ES module dynamic import for content script.

```javascript
(async () => {
    try {
        const src = chrome.runtime.getURL('content/gmb/index.js');
        await import(src);
        console.log('[CONTENT SCRIPT LOADER] ✓ Loaded');
    } catch (error) {
        console.error('[CONTENT SCRIPT LOADER] ✗ Failed:', error);
    }
})();
```

> [!NOTE]
> Console.log is intentionally used here because the logger module hasn't loaded yet.

---

### 4. scroller.js (Utility Stub) - 73 lines

**Purpose:** Preserved for potential future use. Manual scroll mode doesn't use auto-scroll.

#### HumanScroller Class

| Method | Description |
|--------|-------------|
| `start()` | Stub (manual mode message) |
| `stop()` | Set isScrolling = false |
| `isAtEnd()` | Check scroll position |
| `scrollToTop()` | Utility function |
| `scrollToBottom()` | Utility function |

---

## ⚠️ Issues Summary

| ID | Severity | Description |
|----|----------|-------------|
| CS-V2-001 | 🟢 LOW | scroller.js is mostly unused |

---

## 🏆 Strengths

1. **LRU Cache:** Prevents memory leaks from processed URLs
2. **Dual Observers:** MutationObserver + IntersectionObserver
3. **Orphan Cleanup:** BLOCK-3 FIX for pending elements
4. **Message Filtering:** Ignores offscreen-targeted messages
5. **Retry Logic:** Exponential backoff for sendMessage
6. **Phone Normalization:** Uses centralized lib

---

## 📊 Metrics

| Metric | Value |
|--------|-------|
| Total Lines | ~817 |
| Classes | 3 |
| Functions | ~35 |
| Max Cache Size | 10,000 |
| Processing Queue | 50,000 |

---

*Analysis completed: December 16, 2025*

# RWIA - Area 6: Content Scripts Analysis

**Component:** Content Scripts (`content/gmb/observer.js`, `content/gmb/index.js`)  
**Status:** ✅ VERIFIED (NSA-Grade)  
**Overall Quality Rating:** ⭐⭐⭐⭐⭐ (5/5)

---

## 🛡️ Confirmed Good Patterns

### 1. Advanced Anti-Detection Measures
The `DOMObserver` implements human-like variation in its internal observation logic:
- **Randomized Observers:** Uses random `rootMargin` (50-500px) and `threshold` (0.05-0.15) for `IntersectionObserver`, making its footprint unpredictable for heuristics.
- **Location:** `content/gmb/observer.js#L94-101`

### 2. Memory Safety & Leak Prevention
- **LRU Cache:** Prevents `processedUrls` Map from growing indefinitely during long sessions. (`observer.js#L24-50`)
- **WeakMap:** Uses `WeakMap` for element-to-URL mapping, allowing garbage collection of removed DOM elements. (`observer.js#L71`)
- **Orphan Cleanup (`CRIT-006`):** Proactively removes elements from `IntersectionObserver` that never fired, a common source of memory leaks in long-lived content scripts. (`observer.js#L486-509`)

### 3. Reliable Communication Bridge (`BLOCK-8`)
`handleNewBusiness` implements a robust `sendWithRetry` logic with exponential backoff, specifically designed to handle "Extension context invalidated" errors during updates or crashes.
- **Location:** `content/gmb/index.js#L114-138`

### 4. Multi-Strategy Extraction
Uses a tiered approach to locate business containers (Article Role → JSAction → Parent Traversal), ensuring stability even if Google Maps UI undergoes minor updates.
- **Location:** `content/gmb/observer.js#L293-317`

### 5. Unbounded Queue Protection
Implements `MAX_PROCESSING_QUEUE_SIZE` with automatic eviction of oldest entries, preventing memory exhaustion if the background script is slower than the discovery rate.
- **Location:** `content/gmb/observer.js#L232-238`

---

## 📊 Area 6 Verdict
The Content Scripts are highly optimized for speed, stability, and stealth. They respect browser resources and provide a resilient bridge between the Google Maps DOM and the extension background.

**System Impact:** Negligible (Verified non-blocking debounced processing)  
**Stealth Rating:** High (Verified randomized observation patterns)  
**Resilience Score:** Excellent (Verified retry and cleanup patterns)  

# 🛠️ Ghost Map Pro v9.0.1 - Comprehensive Bug Roadmap

> **Analysis Date:** December 16, 2025  
> **Scope:** Full codebase review (~20,500 lines)  
> **Purpose:** Prioritized bug fixes for sales-ready release

---

## 📊 Quick Stats

| Layer | Files | Lines | Critical | Medium | Low |
|-------|-------|-------|----------|--------|-----|
| [Background](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background) | 6 | 7,620 | 2 | 9 | 6 |
| [Content Scripts](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content) | 4 | 739 | 1 | 3 | 3 |
| [Offscreen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen) | 3 | 590 | 1 | 3 | 2 |
| [Libraries](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib) | 6 | 4,563 | 2 | 5 | 5 |
| [UI](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui) | 11 | 7,000 | 3 | 8 | 4 |
| **TOTAL** | **30** | **~20,500** | **9** | **28** | **20** |

---

## 🔴 CRITICAL BUGS (Must Fix Before Sales)

### CRIT-001: Duplicate [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#952-984) Method in JobQueue
| Attribute | Details |
|-----------|---------|
| **File** | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) |
| **Lines** | 960-983 (first), 1024-1044 (duplicate) |
| **Impact** | Second method shadows first - only partial initialization runs |
| **Fix** | Delete lines 1016-1044 (the duplicate definition) |

```javascript
// DELETE THIS DUPLICATE (lines 1016-1044):
/**
 * Initialize queue with persistence
 * Loads any saved jobs and starts auto-save
 * @param {Object} options - Initialization options
 * @param {number} options.autoSaveIntervalMs - Auto-save interval (default: 30000)
 * @param {boolean} options.loadFromStorage - Whether to load saved jobs (default: true)
 * @returns {Promise<number>} Number of jobs loaded
 */
async initialize(options = {}) {
    // ... duplicate code ...
}
```

---

### CRIT-002: [isCircuitOpen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#119-153) Not Exported
| Attribute | Details |
|-----------|---------|
| **File** | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) |
| **Lines** | 125-152 (function), imported in TabScraperFallback.js:170 |
| **Impact** | TabScraperFallback can't check circuit state - may hammer blocked domains |
| **Fix** | Add `export` keyword to [isCircuitOpen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#119-153) function |

```javascript
// Line 125 - Add export:
export function isCircuitOpen(domain) {
    // ...existing code...
}
```

---

### CRIT-003: innerHTML XSS Risk in Activity List
| Attribute | Details |
|-----------|---------|
| **File** | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) |
| **Lines** | 1061-1068 |
| **Impact** | Malicious business names could inject scripts |
| **Fix** | Use DOM manipulation instead of innerHTML |

```javascript
// REPLACE innerHTML with createElement/textContent pattern
```

---

### CRIT-004: innerHTML XSS Risk in Failed Modal
| Attribute | Details |
|-----------|---------|
| **File** | [failed-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/failed-modal.js) |
| **Lines** | 236-243 |
| **Impact** | Error messages could contain executable content |
| **Fix** | Apply escapeHtml before rendering |

---

### CRIT-005: EMAIL_BLACKLIST Duplicated (Sync Risk)
| Attribute | Details |
|-----------|---------|
| **File** | [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) lines 43-73, vs [config.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/config.js) |
| **Impact** | Updates to one blacklist don't apply to other - inconsistent filtering |
| **Fix** | Document as intentional (required for standalone offscreen) OR add build step to sync |

---

### CRIT-006: WeakMap Memory Leak in Content Scripts
| Attribute | Details |
|-----------|---------|
| **File** | [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) |
| **Lines** | ~194 (elementToUrl WeakMap) |
| **Impact** | If IntersectionObserver never fires, entries remain orphaned |
| **Fix** | Add timeout cleanup for unobserved entries |

---

### CRIT-007: getAllBusinesses Returns Entire Dataset
| Attribute | Details |
|-----------|---------|
| **File** | [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) |
| **Lines** | 456-469 |
| **Impact** | With 50,000+ businesses, UI freezes and memory exhaustion |
| **Fix** | Add pagination parameters or cursor-based iteration |

---

### CRIT-008: Memory Leak - liveStatsInterval
| Attribute | Details |
|-----------|---------|
| **File** | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) |
| **Lines** | 1090 (interval), no cleanup on unload |
| **Impact** | Interval keeps running after sidepanel closes |
| **Fix** | Add `beforeunload` listener to clear interval |

---

### CRIT-009: Statistics resetStatistics() Method Bug
| Attribute | Details |
|-----------|---------|
| **File** | [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) |
| **Lines** | Comment mentions `stopAutoLog()` but calls [stop()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#195-209) |
| **Impact** | Factory reset may not properly stop statistics |
| **Fix** | Verify correct method name and behavior |

---

## 🟡 MEDIUM BUGS (Should Fix)

| ID | File | Issue | Line(s) |
|----|------|-------|---------|
| MED-001 | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | Email blacklist duplicated inline (parseHTMLDirect) | 650-700 |
| MED-002 | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | `normalizePhone` duplicated inline instead of import | 1249-1271 |
| MED-003 | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | BUG-004 WARNING comment notes sync requirement | 1245-1247 |
| MED-004 | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | SPA detection uses hash-based duplicate check (false positives) | 1185-1207 |
| MED-005 | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | Italian tax codes extracted but not always returned | 1054-1063 |
| MED-006 | [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js) | Timeout on page load resolves instead of rejects | 413-419 |
| MED-007 | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | `testMode` warning uses `window` (undefined in SW) | 26 |
| MED-008 | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/index.js) | `handleNewBusiness` doesn't wait for sendMessage response | ~118 |
| MED-009 | [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | `processingQueue` has no size limit | ~215 |
| MED-010 | [offscreen-manager.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js) | 50 attempts × 200ms = 10s max wait (long timeout) | 84-119 |
| MED-011 | [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | socialLinks extraction returns first match only | 272-297 |
| MED-012 | [db.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/db.js) | DB name differs between prod and dev | 246 |
| MED-013 | [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | `_generateId` fallback uses Math.random (not crypto) | 559-577 |
| MED-014 | [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | `_sessionPoolRef` accessed without null check | ~580 |
| MED-015 | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) | No error boundary around [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#952-984) | 182 |
| MED-016 | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) | Duplicate message handlers for completion | 1449 & 1485 |
| MED-017 | [sidepanel.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js) | No debouncing on `updateStats()` | 696 |
| MED-018 | [area-search-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/area-search-modal.js) | Modal injection timing may fail if DOM not ready | 606 |
| MED-019 | [area-search-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/area-search-modal.js) | 100+ inline styles in template | Multiple |
| MED-020 | [animations.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/animations.js) | SmartTips feature disabled but code remains | 274 |
| MED-021 | [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | DOMParser created per call (should be singleton) | 134 |

---

## 🟢 LOW BUGS (Nice to Fix)

| ID | File | Issue | Line(s) |
|----|------|-------|---------|
| LOW-001 | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | Hardcoded CITIES object (13 Italian cities only) | 291-305 |
| LOW-002 | [area-search.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/area-search.js) | console.log used inside injected script | Multiple |
| LOW-003 | [email-scraper-v2.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js) | Memory limits are constants, not configurable | 69-71 |
| LOW-004 | [jobQueue.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js) | Magic numbers for retry budgets | 81-82 |
| LOW-005 | [TabScraperFallback.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/TabScraperFallback.js) | PAGE_PRIORITIES hardcoded | 53-63 |
| LOW-006 | [index.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js) | Console.log statements remain in production | Multiple |
| LOW-007 | [scroller.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/scroller.js) | Entire class is a stub with no functionality | All |
| LOW-008 | [loader.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/loader.js) | Uses console.log instead of logger | ~8-9 |
| LOW-009 | [observer.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/content/gmb/observer.js) | rawText stored in dev mode may leak to production | 354-356 |
| LOW-010 | [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | Uses console.log via inline logger | 16-21 |
| LOW-011 | [index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html) | Target div `<div id="target">` is unused | 7 |
| LOW-012 | [SessionPool.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/SessionPool.js) | `maxMemoryBytes = 50MB` hardcoded | Constructor |
| LOW-013 | [Statistics.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/Statistics.js) | `MAX_TRACKED_DOMAINS = 500` hardcoded | ~438 |
| LOW-014 | [EmailExtractor.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/EmailExtractor.js) | Some filters have overlap with TIER 1 regex | ~358-362 |
| LOW-015 | [AutoScaler.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/AutoScaler.js) | `successWindow` can grow unbounded between evaluations | ~88 |
| LOW-016 | [FingerprintGenerator.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/FingerprintGenerator.js) | Browser versions hardcoded (Chrome 120-124) | ~50-100 |
| LOW-017 | [storage-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/storage-modal.js) | Uses native alerts instead of toasts | Multiple |
| LOW-018 | Multiple | Magic numbers (1500, 2000, 600 delays) | Multiple |
| LOW-019 | Multiple | Console statements in production | All |
| LOW-020 | [failed-modal.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/failed-modal.js) | CSS malformed (orphaned properties) | 741-744 |

---

## 🔧 IMPLEMENTATION BLOCKS

Each block contains 3 related fixes that can be implemented together without breaking the app.

---

### Block 1: Critical Core Bugs
**Priority:** 🔴 URGENT  
**Risk Level:** Low (isolated changes)  
**Estimated Time:** 30 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| CRIT-001 | Delete duplicate [initialize()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/jobQueue.js#952-984) method | jobQueue.js | 1016-1044 |
| CRIT-002 | Add `export` to [isCircuitOpen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/email-scraper-v2.js#119-153) function | email-scraper-v2.js | 125 |
| MED-007 | Remove `window` reference in testMode check | jobQueue.js | 26 |

**Verification:**
```bash
# Check extension loads without errors
# Verify job queue initializes correctly
# Run email scraping - should respect circuit breaker
```

---

### Block 2: XSS Security Fixes
**Priority:** 🔴 CRITICAL  
**Risk Level:** Medium (DOM changes)  
**Estimated Time:** 45 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| CRIT-003 | Replace innerHTML with DOM manipulation in activity list | sidepanel.js | 1061-1068 |
| CRIT-004 | Apply escapeHtml to error messages in failed modal | failed-modal.js | 236-243 |
| MED-015 | Add try-catch error boundary around initialize() | sidepanel.js | 182-201 |

**Verification:**
```bash
# Test with malicious business name containing <script>
# Verify activity list renders safely
# Test error display in failed modal
```

---

### Block 3: Memory Management Fixes
**Priority:** 🟡 HIGH  
**Risk Level:** Medium  
**Estimated Time:** 1 hour

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| CRIT-006 | Add timeout cleanup for WeakMap entries | observer.js | ~194 |
| CRIT-008 | Add beforeunload listener to clear interval | sidepanel.js | 1090 |
| MED-009 | Add MAX_QUEUE_SIZE limit to processingQueue | observer.js | ~215 |

**Verification:**
```bash
# Long-running test (30+ minutes)
# Monitor memory usage in DevTools
# Verify intervals cleared on sidepanel close
```

---

### Block 4: Database Performance
**Priority:** 🟡 HIGH  
**Risk Level:** High (API change)  
**Estimated Time:** 2 hours

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| CRIT-007 | Add pagination to getAllBusinesses() | db.js | 456-469 |
| MED-014 | Add null check for _sessionPoolRef | Statistics.js | ~580 |
| CRIT-009 | Fix resetStatistics() method call | Statistics.js | Comment conflict |

**Verification:**
```bash
# Test with 10,000+ businesses
# Verify export works with pagination
# Test factory reset
```

---

### Block 5: Code Deduplication
**Priority:** 🟡 MEDIUM  
**Risk Level:** Low  
**Estimated Time:** 45 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-001 | Remove inline blacklist, use CONFIG | index.js | 650-700 |
| MED-002 | Import normalizePhone from lib | area-search.js | 1249-1271 |
| MED-003 | Add integration test for BUG-004 sync | area-search.js | 1245-1247 |

**Verification:**
```bash
# Run email scraping - verify blacklist works
# Run area search - verify phone normalization
# Check output consistency across paths
```

---

### Block 6: Offscreen Reliability
**Priority:** 🟡 MEDIUM  
**Risk Level:** Medium  
**Estimated Time:** 30 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-010 | Reduce ping timeout (10s → 5s, faster fail) | offscreen-manager.js | 84-119 |
| MED-021 | Make DOMParser a singleton | parser.js | 134 |
| LOW-011 | Remove unused target div | index.html | 7 |

**Verification:**
```bash
# Test offline document responsiveness
# Verify faster failure detection
# Check parsing performance
```

---

### Block 7: UI Robustness
**Priority:** 🟡 MEDIUM  
**Risk Level:** Low  
**Estimated Time:** 1 hour

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-016 | Remove duplicate completion handlers | sidepanel.js | 1449 & 1485 |
| MED-017 | Add debounce to updateStats() | sidepanel.js | 696 |
| MED-018 | Add DOMContentLoaded check for modal injection | area-search-modal.js | 606 |

**Verification:**
```bash
# Run email scraping to completion
# Verify single completion notification
# Test rapid stats updates
```

---

### Block 8: Content Script Hardening
**Priority:** 🟢 LOW  
**Risk Level:** Low  
**Estimated Time:** 30 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-008 | Add retry logic for sendMessage | index.js (content) | ~118 |
| LOW-007 | Either implement scroller functionality or remove file | scroller.js | All |
| LOW-008 | Use logger instead of console.log | loader.js | ~8-9 |

**Verification:**
```bash
# Test business discovery in Maps
# Verify reliable message delivery
# Check console for clean logging
```

---

### Block 9: Italian Tax Code Fixes
**Priority:** 🟢 LOW  
**Risk Level:** Low  
**Estimated Time:** 30 minutes

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-005 | Ensure tax codes always returned in response | email-scraper-v2.js | 1054-1063 |
| MED-011 | Extract ALL social links, not just first | parser.js | 272-297 |
| LOW-001 | Document or expand CITIES object | area-search.js | 291-305 |

**Verification:**
```bash
# Scrape Italian business website
# Verify P.IVA and C.F. captured
# Check multiple social links extracted
```

---

### Block 10: Cleanup & Polish
**Priority:** 🟢 LOW  
**Risk Level:** Very Low  
**Estimated Time:** 2 hours

| Bug ID | Fix | File | Line(s) |
|--------|-----|------|---------|
| MED-20 | Remove disabled SmartTips code | animations.js | 212-360 |
| LOW-017 | Replace native alerts with toast notifications | storage-modal.js | Multiple |
| LOW-020 | Fix orphaned CSS properties | failed-modal.js | 741-744 |

**Verification:**
```bash
# Visual inspection of all modals
# Test storage cleanup operations
# Verify toast notifications appear
```

---

## 📋 Recommended Execution Order

1. **Block 1** - Critical Core Bugs (must fix first)
2. **Block 2** - XSS Security Fixes (security critical)
3. **Block 4** - Database Performance (affects scalability)
4. **Block 3** - Memory Management Fixes (stability)
5. **Block 6** - Offscreen Reliability (email scraping)
6. **Block 7** - UI Robustness
7. **Block 5** - Code Deduplication (maintainability)
8. **Block 8** - Content Script Hardening
9. **Block 9** - Italian Tax Code Fixes
10. **Block 10** - Cleanup & Polish

---

## ✅ Definition of Done

For each block:
- [ ] Code changes implemented
- [ ] Extension loads without console errors
- [ ] Basic manual testing passed
- [ ] No regression in existing functionality

---

## 📝 Notes

> [!IMPORTANT]
> This is a **review-only document**. No implementation has been performed.

> [!WARNING]
> Block 4 (Database Performance) has highest risk due to API changes. Consider feature flag or phased rollout.

> [!TIP]
> Blocks 1-3 are safest to implement first - they fix critical bugs with isolated changes.

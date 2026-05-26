# Ghost Map Pro v9.1.0 - Issue Resolution Roadmap V4 (RWIA)

> **Document Type:** Pragmatic Implementation Planning  
> **Date:** December 18, 2025  
> **Methodology:** Real-World Impact Analysis (RWIA) Applied  
> **PRACTICAL Issues:** 8 fixes | **~4 hours total**  
> **Status:** ✅ Filtered from 66 theoretical to 8 practical

---

## 🎯 RWIA Summary

```
┌─────────────────────────────────────────────────────────────────┐
│ BEFORE RWIA: 66 issues, ~20 hours                               │
│ AFTER RWIA:  8 issues,  ~4 hours                                │
│ REDUCTION:   88% scope reduction                                │
│                                                                 │
│ YAGNI Applied: Array caps, Map cleanup, code consolidation     │
│ FOCUS: Real user-impacting bugs only                           │
└─────────────────────────────────────────────────────────────────┘
```

---

## 📋 THE 8 PRACTICAL FIXES

### Priority Order (Do These)

| # | Issue | File | Problem | Time |
|---|-------|------|---------|------|
| 1 | **H1-001** | `TabScraperFallback.js` | Tab leak on abort | 30 min |
| 2 | **H3-001** | `index.js` | Service worker dies mid-scrape | 45 min |
| 3 | **C3-002** | `index.js` | Factory reset incomplete | 20 min |
| 4 | **C3-003** | `sidepanel.js` | State set before await | 15 min |
| 5 | **H4-003** | `index.js` | No message timeout (UI freeze) | 30 min |
| 6 | **M2-ALL** | `observer.js` | Selectors brittle to Google changes | 60 min |
| 7 | **M3-001** | `db.js` | Mutex can deadlock | 20 min |
| 8 | **M3-002** | `parser.js` | Large pages hang forever | 15 min |

**Total: ~4 hours**

---

## 🔧 FIX 1: Tab Leak on Abort (H1-001)

**File:** `background/TabScraperFallback.js`  
**Problem:** When user aborts, orphaned tabs remain  
**Impact:** Users see random tabs accumulating

### Fix

```javascript
// Wrap scraping in try/finally
async function scrapeWithTab(business, options = {}) {
    let tabId = null;
    try {
        tabId = await createTab(url, config);
        if (tabId) activeTabs.add(tabId);
        // ... scraping logic
        return result;
    } finally {
        // ALWAYS cleanup, even on abort/error
        if (tabId) {
            try { await chrome.tabs.remove(tabId); } catch {}
            activeTabs.delete(tabId);
        }
    }
}
```

### Verification
- [ ] Start email scrape, click Stop, verify no orphaned tabs

---

## 🔧 FIX 2: Service Worker Keep-Alive (H3-001)

**File:** `background/index.js`  
**Problem:** Chrome kills service worker after 30s idle during long operations  
**Impact:** Email scraping dies mid-operation

### Fix

```javascript
let keepAliveInterval = null;

function startKeepAlive() {
    if (keepAliveInterval) return;
    keepAliveInterval = setInterval(() => {
        chrome.runtime.getPlatformInfo(() => {});
    }, 25000); // Ping every 25s (timeout is 30s)
}

function stopKeepAlive() {
    if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
    }
}

// In start_email_scraping handler:
case 'start_email_scraping':
    startKeepAlive();
    // ... start scraping
    break;

// In stop/complete handlers:
case 'stop_email_scraping':
case 'email_scraping_complete':
    stopKeepAlive();
    // ... handle
    break;
```

### Verification
- [ ] Run 30+ minute email extraction, verify no "Extension context invalidated"

---

## 🔧 FIX 3: Factory Reset Await (C3-002)

**File:** `background/index.js`  
**Problem:** Reset doesn't await all cleanup, data may persist  
**Impact:** User thinks data is cleared but it's not

### Fix

```javascript
case 'factory_reset':
    try {
        // Stop operations FIRST
        await jobQueue.stop();
        if (crawlerStats) await crawlerStats.stop();
        
        // Clear all data with Promise.all
        await Promise.all([
            db.clear(),
            chrome.storage.local.clear()
        ]);
        
        // Reset singletons
        resetAutoScaler();
        
        return { success: true };
    } catch (error) {
        logger.error('[RESET] Failed:', error);
        return { success: false, error: error.message };
    }
```

### Verification
- [ ] Factory reset, reload, verify all data gone

---

## 🔧 FIX 4: State After Await (C3-003)

**File:** `ui/sidepanel.js`  
**Problem:** UI state set BEFORE message confirmed  
**Impact:** UI shows "Extracting" but backend didn't start

### Fix

```javascript
// Around line 460 - move state update AFTER await
async function startWebsiteExtraction() {
    try {
        const response = await chrome.runtime.sendMessage({
            action: 'start_website_extraction',
            payload: { ... }
        });
        
        // Only update state on SUCCESS
        if (response?.status === 'started') {
            state.isExtractingWebsites = true;
            state.isWebsiteExtractionPaused = false;
            elements.websiteProgressSection.style.display = 'block';
        } else {
            showToast('Failed to start', 'error');
        }
    } catch (error) {
        showToast('Connection error', 'error');
    }
}
```

### Verification
- [ ] Start extraction, immediately close panel, reopen - state should be correct

---

## 🔧 FIX 5: Message Timeout (H4-003)

**File:** `background/index.js` and `ui/sidepanel.js`  
**Problem:** Messages can hang forever, freezing UI  
**Impact:** User sees frozen UI, has to reload

### Fix

```javascript
// Add utility function
function withTimeout(promise, ms, errorMsg = 'Timeout') {
    return Promise.race([
        promise,
        new Promise((_, reject) => 
            setTimeout(() => reject(new Error(errorMsg)), ms)
        )
    ]);
}

// Usage in sidepanel.js
const response = await withTimeout(
    chrome.runtime.sendMessage({ action: 'get_stats' }),
    10000, // 10 second timeout
    'Background not responding'
);
```

### Verification
- [ ] Disable background script, click UI button, should show error not hang

---

## 🔧 FIX 6: Selector Fallback Chain (M2-ALL)

**File:** `content/gmb/observer.js` and `lib/config.js`  
**Problem:** Hardcoded selectors break when Google updates UI  
**Impact:** Extension stops finding businesses after Google change

### Fix

```javascript
// In lib/config.js - add fallback chains
selectors: {
    container: {
        primary: '[role="feed"] > div',
        fallbacks: [
            'div[jsaction*="mouseover"]',
            'div[data-value]',
            '.Nv2PK'
        ]
    },
    category: {
        primary: 'button[jsaction*="category"]',
        fallbacks: [
            '.fontBodySmall',
            'span[jsaction*="category"]'
        ]
    }
}

// In observer.js - use fallback pattern
function findContainer(element) {
    for (const selector of [
        CONFIG.selectors.container.primary,
        ...CONFIG.selectors.container.fallbacks
    ]) {
        const match = element.closest(selector);
        if (match) {
            logger.debug(`Container via: ${selector}`);
            return match;
        }
    }
    return null;
}
```

### Verification
- [ ] Extension still finds businesses (no regressions)

---

## 🔧 FIX 7: Mutex Timeout (M3-001)

**File:** `lib/db.js`  
**Problem:** Mutex acquire waits forever if not released  
**Impact:** Database operations freeze permanently

### Fix

```javascript
// In BatchSaveMutex.acquire()
async acquire(timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(new Error('Mutex acquire timeout'));
        }, timeoutMs);
        
        // Existing acquire logic...
        this._queue.push(() => {
            clearTimeout(timeout);
            resolve(release);
        });
        
        if (!this._locked) this._next();
    });
}
```

### Verification
- [ ] Concurrent saves don't deadlock

---

## 🔧 FIX 8: Parser Timeout (M3-002)

**File:** `offscreen/parser.js`  
**Problem:** Huge HTML pages (10MB+) parse forever  
**Impact:** Email extraction hangs on certain sites

### Fix

```javascript
// Add timeout wrapper to parseHTML
async function parseHTMLWithTimeout(html, url, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(new Error(`Parse timeout for ${url}`));
        }, timeoutMs);
        
        try {
            const result = parseHTML(html, url);
            clearTimeout(timeout);
            resolve(result);
        } catch (error) {
            clearTimeout(timeout);
            reject(error);
        }
    });
}
```

### Verification
- [ ] Very large pages timeout gracefully instead of hanging

---

## ⚪ YAGNI - Skipped Issues

These issues were identified but **do not require fixes** based on real-world usage:

| Block | Issues | Reason Skipped |
|-------|--------|----------------|
| C1 | Array caps | Reset workflow clears; max ~1500 items |
| C2 | Map cleanup | Existing cleanup sufficient for sessions |
| H2 | Circuit consolidation | Works fine, just DRY violation |
| H4-001/002 | Switch refactoring | Works, maintainability only |
| M1 | Config sync | Documentation task, not bug |
| M4-M6 | Various | Edge cases, not user-impacting |
| L1-L10 | All low priority | Polish, not bugs |

---

## ✅ MASTER CHECKLIST

```
PRACTICAL FIXES (4 hours total)
===============================
[ ] FIX 1: Tab leak (30 min)
    [ ] Add try/finally to scrapeWithTab
    [ ] Test abort flow

[ ] FIX 2: SW keep-alive (45 min)
    [ ] Add startKeepAlive/stopKeepAlive
    [ ] Call in scraping handlers
    [ ] Test 30+ min session

[ ] FIX 3: Reset await (20 min)
    [ ] Add await to all cleanup calls
    [ ] Test factory reset

[ ] FIX 4: State after await (15 min)
    [ ] Move state.isExtracting after response
    [ ] Test cancel immediately after start

[ ] FIX 5: Message timeout (30 min)
    [ ] Add withTimeout utility
    [ ] Apply to critical messages
    [ ] Test with disabled background

[ ] FIX 6: Selector fallbacks (60 min)
    [ ] Add fallback chains to CONFIG
    [ ] Update observer.js
    [ ] Verify extraction works

[ ] FIX 7: Mutex timeout (20 min)
    [ ] Add timeout to acquire()
    [ ] Test concurrent saves

[ ] FIX 8: Parser timeout (15 min)
    [ ] Wrap parseHTML with timeout
    [ ] Test large page handling

FINAL VERIFICATION
==================
[ ] Reload extension
[ ] Scrape 50 businesses
[ ] Extract emails from 20 sites
[ ] Export CSV
[ ] No console errors
```

---

## 📅 SESSION PLAN

| Session | Fixes | Time |
|---------|-------|------|
| **Session 1** | FIX 1-4 | 1h 45min |
| **Session 2** | FIX 5-8 | 2h 5min |

**Total: 2 focused sessions, ~4 hours**

---

*Roadmap Version: 4.2 (RWIA Applied)*  
*Created: December 17, 2025*  
*RWIA Filter Applied: December 18, 2025*  
*Practical Issues: 8 | Time: ~4 hours*  
*YAGNI Skipped: 58 theoretical issues*

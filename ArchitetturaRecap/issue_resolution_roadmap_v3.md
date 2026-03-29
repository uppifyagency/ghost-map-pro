# Ghost Map Pro v9.0.2 - Issue Resolution Roadmap v3

> **Document Type:** Implementation Planning (Review Only)  
> **Date:** December 17, 2025  
> **Based On:** Post-Bug Architecture Analysis Files  
> **Issues:** 5 HIGH + 14 MEDIUM + 17 LOW = 36 Total  
> **Strategy:** Blocks of 3 related issues to prevent breaking changes

---

## 📊 Issue Summary by Layer

| Layer | HIGH | MEDIUM | LOW | Total |
|-------|------|--------|-----|-------|
| 🔵 Background Worker | 3 | 5 | 3 | 11 |
| 📚 Shared Libraries | 2 | 4 | 5 | 11 |
| 🎨 UI Layer | 0 | 3 | 6 | 9 |
| 🔒 Offscreen | 1 | 3 | 2 | 6 |
| 📄 Content Scripts | 0 | 2 | 3 | 5 |

---

## 🧱 Block Structure

Each block contains **3 related issues** organized to:
- Minimize cross-file dependencies
- Allow isolated testing
- Prevent cascading breakage
- Enable atomic rollback

---

## 🔴 HIGH Priority Blocks

### Block H1: Memory Leak Prevention
**Risk:** 🔴 HIGH | **Files:** 3 | **Estimated Effort:** 90 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| BGW-H1 | `email-scraper-v2.js` | `circuitBreaker` Map never fully cleaned | Memory growth over time |
| SL-001 | `lib/db.js` | `getAllBusinesses()` returns entire dataset | Memory exhaustion risk |
| BGW-H2 | `jobQueue.js` | Timer registry not visible, orphaned timers | Partial fix only |

#### WHY Fix This?
- **Memory growth:** Circuit breaker entries accumulate without cleanup
- **Performance:** Loading entire dataset blocks UI thread
- **Stability:** Orphaned timers can cause unexpected behavior

#### WHERE Is The Problem?
```
background/email-scraper-v2.js:~150    → circuitBreaker Map, no eviction
lib/db.js:456-469                      → getAllBusinesses() returns ALL records
background/jobQueue.js:~300            → Timer references need tracking
```

#### HOW To Fix

1. **email-scraper-v2.js:** Add periodic cleanup for circuit breaker entries > 1 hour old
   ```javascript
   function cleanupCircuitBreaker() {
       const now = Date.now();
       const ONE_HOUR = 3600000;
       for (const [domain, state] of circuitBreaker.entries()) {
           if (now - state.lastUpdated > ONE_HOUR) {
               circuitBreaker.delete(domain);
           }
       }
   }
   setInterval(cleanupCircuitBreaker, 300000); // Every 5 min
   ```

2. **db.js:** Add pagination to `getAllBusinesses()` 
   ```javascript
   async getAllBusinessesPaginated(limit = 100, offset = 0) { /* cursor implementation */ }
   ```

3. **jobQueue.js:** Create explicit timer registry with cleanup in `stop()`

#### Verification
- Monitor memory usage during long scraping sessions
- Test `getAllBusinesses` with 10,000+ records
- Verify no orphaned timers after queue stop

---

### Block H2: Tab & Resource Cleanup
**Risk:** 🔴 HIGH | **Files:** 2 | **Estimated Effort:** 60 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| BGW-H3 | `area-search.js` | Tab leak on abort - race condition possible | Mitigated but not fixed |
| OFF-001 | `offscreen/parser.js` | EMAIL_BLACKLIST duplicated from lib/config.js | Manual sync required |

#### WHY Fix This?
- **Tab leaks:** Orphaned tabs consume system resources
- **Maintenance:** Blacklist drift causes inconsistent email filtering
- **Debugging:** Sync issues are hard to trace

#### WHERE Is The Problem?
```
background/area-search.js:2276-2314   → stopTurbo() cleanup with race risk
offscreen/parser.js:48-78             → Duplicate EMAIL_BLACKLIST
lib/config.js:114-138                 → Master blacklist
```

#### HOW To Fix

1. **area-search.js:** Add mutex-protected tab cleanup with verification
   ```javascript
   async cleanupTabsSafe() {
       await this.cleanupMutex.runExclusive(async () => {
           const tabs = [...TURBO_STATE.openTabs];
           for (const tabId of tabs) {
               try { await chrome.tabs.remove(tabId); } catch {}
               TURBO_STATE.openTabs.delete(tabId);
           }
       });
   }
   ```

2. **parser.js:** Pass blacklist via message payload OR document sync requirement
   ```javascript
   // Option A: In parse_html message
   { action: 'parse_html', payload: { html, url, blacklist: CONFIG.extraction.email.blacklist } }
   
   // Option B: Add sync date comment and CI check
   // SYNC-REQUIRED: Must match lib/config.js CONFIG.extraction.email.blacklist
   // Last synced: 2024-12-17
   ```

#### Verification
- Abort area search multiple times, verify no orphaned tabs
- Add new domain to blacklist, verify consistent filtering

---

## 🟡 MEDIUM Priority Blocks

### Block M1: Code Duplication Cleanup
**Risk:** 🟡 MEDIUM | **Files:** 3 | **Estimated Effort:** 60 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| BGW-C1 | `area-search.js` | `normalizePhone()` duplicated in injected script | Lines 1266-1307 |
| OFF-002 | `offscreen/parser.js` | Valid TLDs hardcoded (not from CONFIG) | Inconsistent with EmailExtractor |
| OFF-005 | `offscreen/parser.js` | Social CONFIG duplicated from lib/config.js | Minor sync burden |

#### WHY Fix This?
- **DRY violation:** Same logic in multiple places
- **Bug risk:** Fix in one place may not apply to others
- **Consistency:** Different edge cases handled differently

#### HOW To Fix

1. **area-search.js:** Serialize phone normalizer for injection
   ```javascript
   // Create injectable version of normalizePhone
   const injectableNormalizePhone = `(${normalizePhone.toString()})`;
   ```

2. **parser.js:** Document TLD sync requirement, add to CI checks
3. **parser.js:** Document social config sync requirement

#### Verification
- Phone normalization works in both area search and observer
- TLD cleaning produces same results across all modules

---

### Block M2: UI XSS & Performance
**Risk:** 🟡 MEDIUM | **Files:** 3 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| UI-001 | `sidepanel.js` | Error state uses `innerHTML` with escaped error | Minor XSS risk |
| UI-002 | `failed-modal.js` | `escapeHtml(b.website)` in `href` could allow `javascript:` | XSS via malicious URL |
| UI-003 | `storage-modal.js` | Loop sends individual `delete_business` messages | Performance issue |

#### WHY Fix This?
- **Security:** XSS vulnerabilities even if unlikely
- **Performance:** Individual deletes are O(n) network calls

#### HOW To Fix

1. **sidepanel.js:** Use `textContent` for error messages
2. **failed-modal.js:** Validate URLs before using in href
   ```javascript
   function safeHref(url) {
       if (!url || url.startsWith('javascript:')) return '#';
       if (!url.match(/^https?:\/\//i)) return 'https://' + url;
       return url;
   }
   ```
3. **storage-modal.js:** Batch delete messages
   ```javascript
   await chrome.runtime.sendMessage({ action: 'delete_business_batch', ids: [...] });
   ```

#### Verification
- Test with malicious URLs in failed modal
- Bulk delete 100+ records, measure time improvement

---

### Block M3: Message Router Refactoring
**Risk:** 🟡 MEDIUM | **Files:** 1 | **Estimated Effort:** 90 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| BGW-C2 | `index.js` | Large switch statement (30+ cases) in `handleMessage()` | ~350 lines |
| BGW-M5 | `index.js` | Email deobfuscation may miss new techniques | Limited patterns |
| SL-002 | `Statistics.js` | `resetStatistics()` calls `_instance.stop()` incorrectly | Potential incorrect behavior |

#### WHY Fix This?
- **Maintainability:** 30+ case switch is hard to navigate
- **Extensibility:** Adding new actions requires editing giant function
- **Correctness:** Statistics reset may have side effects

#### HOW To Fix

1. **index.js:** Create action handler registry
   ```javascript
   const ACTION_HANDLERS = {
       'ping': handlePing,
       'business_found': handleBusinessFound,
       'start_email_scraping': handleStartEmailScraping,
       // ... grouped by feature
   };
   
   function handleMessage(message, sender, sendResponse) {
       const handler = ACTION_HANDLERS[message.action];
       if (handler) return handler(message, sender, sendResponse);
       logger.warn(`Unknown action: ${message.action}`);
   }
   ```

2. **Statistics.js:** Fix reset method to use correct cleanup

#### Verification
- All 30+ message types still work after refactor
- Factory reset clears statistics correctly

---

### Block M4: Singleton & Initialization Issues
**Risk:** 🟡 MEDIUM | **Files:** 3 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| SL-003 | `lib/db.js` | DB name differs between prod and dev | Different databases in environments |
| SL-004 | `SessionPool.js` | `_generateId()` fallback uses Math.random | Not cryptographically secure |
| SL-005 | `Statistics.js` | `_sessionPoolRef` accessed without null check | Could crash if not registered |

#### WHY Fix This?
- **Consistency:** Same DB should be used in all environments
- **Security:** Math.random for IDs is predictable
- **Robustness:** Null access causes crashes

#### HOW To Fix

1. **db.js:** Use consistent DB name, flag dev mode differently
2. **SessionPool.js:** Always use crypto.randomUUID with better fallback
3. **Statistics.js:** Add null guard for sessionPoolRef

#### Verification
- DB works in both dev and prod
- Session IDs are unique under load
- Statistics work before SessionPool registration

---

### Block M5: Offscreen & Logging
**Risk:** 🟡 MEDIUM | **Files:** 2 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| OFF-003 | `offscreen/parser.js` | Logger has no log level filtering | Debug spam in production |
| OFF-004 | `offscreen/parser.js` | No validation of incoming HTML size | Memory risk with large pages |
| BGW-M1 | `email-scraper-v2.js` | Sitemap page filtering after logging | Log confusion |

#### WHY Fix This?
- **Noise:** Debug logs cluttering production console
- **Memory:** Large HTML can crash offscreen document
- **Debugging:** Misleading log counts

#### HOW To Fix

1. **parser.js:** Add log level check
   ```javascript
   const LOG_LEVEL = 'warn'; // Set via message or default
   const logger = {
       debug: (...args) => LOG_LEVEL === 'debug' && console.log('[Ghost Map]', ...args),
       // ...
   };
   ```

2. **parser.js:** Validate HTML size before parsing
   ```javascript
   if (html.length > 5 * 1024 * 1024) { // 5MB limit
       throw new Error('HTML too large: ' + Math.round(html.length / 1024) + 'KB');
   }
   ```

3. **email-scraper-v2.js:** Log valid page count, not raw sitemap count

#### Verification
- Production console is clean
- Large pages are rejected gracefully
- Logs show accurate page counts

---

### Block M6: Content Script Improvements
**Risk:** 🟡 MEDIUM | **Files:** 2 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| CS-001 | `observer.js` | Container search fallbacks not logged | Debugging difficulty |
| CS-002 | `SelectorEngine.js` | Hardcoded CSS class selectors | Brittle to Google UI changes |
| SL-006 | `EmailExtractor.js` | No singleton pattern - new instance each use | Inefficient |

#### WHY Fix This?
- **Debugging:** Hard to know which fallback was used
- **Brittleness:** Google changes break extraction
- **Performance:** Repeated instantiation overhead

#### HOW To Fix

1. **observer.js:** Log which container strategy succeeded
2. **SelectorEngine.js:** Document selector update process, add version tracking
3. **EmailExtractor.js:** Add singleton getter

#### Verification
- Logs show container strategy on extraction
- Document selector update workflow
- EmailExtractor works as singleton

---

## 🟢 LOW Priority Blocks

### Block L1: Dead Code & Stubs
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| CS-003 | `scroller.js` | Entire class is unused stub | ~70 lines dead code |
| UI-007 | `animations.js` | Empty SmartTips class kept for compatibility | Dead code |
| UI-008 | `sidepanel.js` | `emailScrapeComplete` case only has `break;` | Incomplete handler |

#### HOW To Fix
1. Document future use case for scroller OR remove
2. Remove SmartTips or implement properly
3. Complete or remove emailScrapeComplete handler

---

### Block L2: UI Polish
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| UI-004 | `sidepanel.js` | Stats interval ID not stored for cleanup | Memory leak on reopen |
| UI-005 | `area-search-modal.js` | Uses `alert()` for completion | Could use toast |
| UI-006 | `failed-modal.js` | CSS orphaned `}` after comment | Syntax warning |

#### HOW To Fix
1. Store interval ID, clear on unload
2. Replace alert with toast notification
3. Fix orphaned CSS brace

---

### Block L3: Logging & Magic Numbers
**Risk:** ⚪ LOW | **Files:** 4 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| BGW-L1 | All background | Inconsistent logging prefixes | Mix of styles |
| BGW-L2 | `area-search.js` | Some thresholds hardcoded | Not in CONFIG |
| OFF-006 | `offscreen/parser.js` | No metrics/timing for parsing | Limited observability |

#### HOW To Fix
1. Standardize to `[BG:MODULE]` format
2. Move thresholds to CONFIG
3. Add optional timing metrics

---

### Block L4: Configuration Hardcoding
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| SL-007 | `FingerprintGenerator.js` | Browser versions hardcoded (Chrome 120-124) | Will become outdated |
| SL-009 | `SessionPool.js` | `maxMemoryBytes = 50MB` hardcoded | Not configurable |
| SL-010 | `Statistics.js` | `MAX_TRACKED_DOMAINS = 500` hardcoded | Not configurable |

#### HOW To Fix
1. Document browser version update process
2. Move memory limit to CONFIG
3. Move domain limit to CONFIG

---

### Block L5: Minor Improvements
**Risk:** ⚪ LOW | **Files:** 4 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| SL-008 | `lib/db.js` | Magic numbers in cursor queries | Readability |
| SL-011 | `EmailExtractor.js` | Some filters overlap with TIER 1 regex | Minor inefficiency |
| SL-012 | `AutoScaler.js` | `successWindow` can grow unbounded | Edge case memory |
| UI-009 | `storage-modal.js` | IndexedDB size uses hardcoded 500 bytes/record | Inaccurate estimate |

#### HOW To Fix
1. Extract magic numbers to named constants
2. Review and deduplicate filters
3. Cap successWindow size
4. Use actual record size estimation

---

### Block L6: Development & Debug Features
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| CS-004 | `observer.js` | `rawText` in dev mode could leak if check fails | Minor data exposure |
| CS-005 | `SelectorEngine.js` | No caching of extracted results | Repeated extractions |
| BGW-M2 | `jobQueue.js` | Test mode warning but still enabled | Non-test environments affected |

#### HOW To Fix
1. Ensure dev mode check is robust
2. Add extraction caching per container
3. Disable test mode in production builds

---

## 📋 Implementation Order

| Order | Block | Priority | Risk | Estimated Time |
|-------|-------|----------|------|----------------|
| 1 | **H1** | HIGH | HIGH | 90 min |
| 2 | **H2** | HIGH | HIGH | 60 min |
| 3 | **M2** | MEDIUM | MEDIUM | 45 min |
| 4 | **M1** | MEDIUM | LOW | 60 min |
| 5 | **M3** | MEDIUM | MEDIUM | 90 min |
| 6 | **M4** | MEDIUM | LOW | 45 min |
| 7 | **M5** | MEDIUM | LOW | 30 min |
| 8 | **M6** | MEDIUM | LOW | 45 min |
| 9 | **L1** | LOW | LOW | 30 min |
| 10 | **L2** | LOW | LOW | 30 min |
| 11 | **L3** | LOW | LOW | 45 min |
| 12 | **L4** | LOW | LOW | 30 min |
| 13 | **L5** | LOW | LOW | 30 min |
| 14 | **L6** | LOW | LOW | 30 min |

**Total Estimated Time:** ~11 hours

---

## ✅ Pre-Implementation Checklist

Before starting any block:

- [ ] Create git branch: `fix/block-[ID]-[description]`
- [ ] Run extension in dev mode to establish baseline
- [ ] Note any existing console errors
- [ ] Test core flows: scrape, email, export

After each block:

- [ ] Reload extension
- [ ] Check for console errors
- [ ] Test affected functionality
- [ ] Run quick smoke test (scrape 1 business, extract email)

---

## 🔄 Rollback Plan

If any block breaks functionality:

1. **Revert git commit** for that block
2. **Reload extension**
3. **Verify functionality restored**
4. **Investigate root cause before retry**

---

## 📊 Issue Cross-Reference

### By Source Analysis File

| Analysis File | Issues Included |
|--------------|-----------------|
| `background_worker_analysis_postbug_v2.md` | BGW-C1, BGW-C2, BGW-H1, BGW-H2, BGW-H3, BGW-M1-M5, BGW-L1-L3 |
| `shared_libraries_analysis_postbug_v2.md` | SL-001 to SL-012 |
| `ui_layer_analysis_postbug_v2.md` | UI-001 to UI-009 |
| `offscreen_layer_analysis_postbug_v2.md` | OFF-001 to OFF-006 |
| `content_scripts_analysis_postbug_v2.md` | CS-001 to CS-005 |

---

*Roadmap created: December 17, 2025*  
*Based on: X50 Atomic Post-Bug Architecture Analysis*

# Ghost Map Pro v9.0.1 - Issue Resolution Roadmap v2

> **Document Type:** Implementation Planning (Review Only)  
> **Date:** December 16, 2025  
> **Issues:** 10 MEDIUM + 15 LOW = 25 Total  
> **Strategy:** Blocks of 3 to prevent breaking changes

---

## 📊 Issue Summary

| Severity | Count | Categories |
|----------|-------|------------|
| 🟡 MEDIUM | 10 | Code duplication, hardcoded values, fragile patterns |
| 🟢 LOW | 15 | Configurable constants, minor improvements, cleanup |

---

## 🧱 Block Structure

Each block contains **3 related issues** organized to:
- Minimize cross-file dependencies
- Allow isolated testing
- Prevent cascading breakage
- Enable atomic rollback

---

## 🟡 MEDIUM Priority Blocks

### Block M1: Email Blacklist Consolidation
**Risk:** ⚪ LOW | **Files:** 4 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| IDX-V2-002 | `background/index.js` | Duplicated email blacklist in `parseHTMLDirect()` | ~20 entries inline |
| DE-V2-001 | `background/data-exporter.js` | Duplicated blacklist in `cleanEmailsForCsv()` | ~15 entries inline |
| OFF-V2-001 | `offscreen/parser.js` | Duplicated `EMAIL_BLACKLIST` constant | ~30 entries inline |

#### WHY Fix This?
- **Maintenance nightmare:** Adding a domain requires editing 4+ files
- **Inconsistency risk:** Different files may have different blacklists
- **Bundle size:** Same data repeated ~4 times

#### WHERE Is The Problem?
```
background/index.js:1065-1090       → inline BLACKLIST array
background/data-exporter.js:60-80  → inline blacklist check
offscreen/parser.js:43-75          → EMAIL_BLACKLIST constant
lib/config.js:114-138              → CONFIG.extraction.email.blacklist (MASTER)
```

#### HOW To Fix

1. **Use `lib/config.js` as single source of truth** (already exists)
2. **Remove duplicate declarations** from:
   - `index.js`: Replace inline array with `CONFIG.extraction.email.blacklist`
   - `data-exporter.js`: Import from config
   - `offscreen/parser.js`: Import from config (requires script restructuring or message passing)

> [!WARNING]
> `offscreen/parser.js` is **standalone** (no ES6 imports). Cannot import directly. Options:
> - Pass blacklist via message payload
> - Keep in sync manually (document clearly)
> - Convert offscreen to module (may break)

#### Verification
- Export CSV, verify Sentry/Wixpress emails are filtered
- Test email extraction, verify blacklist works
- No new console errors

---

### Block M2: Phone Normalization Deduplication
**Risk:** ⚪ LOW | **Files:** 2 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| AS-V2-001 | `background/area-search.js` | Inline `normalizePhone()` function | ~30 lines duplicated |
| (Related) | `content/gmb/observer.js` | Imports from `lib/phone-normalizer.js` | ✓ Correct |

#### WHY Fix This?
- **Code duplication:** Same function in 2 places
- **Bug risk:** Fix in one place may not apply to other
- **Consistency:** Different edge case handling possible

#### WHERE Is The Problem?
```
background/area-search.js:1242-1272  → inline normalizePhone()
lib/phone-normalizer.js:15-85        → export function normalizePhone() (MASTER)
content/gmb/observer.js:17           → import { normalizePhone } (CORRECT)
```

#### HOW To Fix

1. **Remove inline function from `area-search.js`**
2. **Add import at top:**
   ```javascript
   import { normalizePhone } from '../lib/phone-normalizer.js';
   ```
3. **Find all usages** of inline function and verify import works

#### Verification
- Turbo Area Search: verify phone numbers are normalized correctly
- Check extracted businesses have clean phone formats
- No import errors in console

---

### Block M3: Configuration Centralization
**Risk:** 🟡 MEDIUM | **Files:** 4 | **Estimated Effort:** 60 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| ES-V2-002 | `background/email-scraper-v2.js` | Hardcoded memory limits | `MAX_RESULT_ITEMS: 500` inline |
| WE-V2-001 | `background/website-extractor.js` | Hardcoded excluded domains | ~10 social domains inline |
| AS-V2-002 | `background/area-search.js` | Hardcoded CITIES object | 13 Italian cities inline |

#### WHY Fix This?
- **Flexibility:** Users can't tune limits without code changes
- **A/B Testing:** Can't experiment with different values
- **Internationalization:** Cities list is Italy-only

#### WHERE Is The Problem?
```
background/email-scraper-v2.js:69-71   → MAX_RESULT_ITEMS, MEMORY_LIMIT
background/website-extractor.js:15-24 → EXCLUDED_DOMAINS array
background/area-search.js:291-319     → CITIES = { modena, bologna... }
lib/config.js (missing sections)
```

#### HOW To Fix

1. **Add new config sections to `lib/config.js`:**
   ```javascript
   export const CONFIG = {
       // ... existing
       
       emailScraping: {
           maxResultItems: 500,
           memoryLimitMB: 50,
           // ...
       },
       
       websiteExtraction: {
           excludedDomains: ['facebook.com', 'instagram.com', ...],
       },
       
       areaSearch: {
           // Keep Nominatim as primary
           fallbackCities: { modena: {...}, bologna: {...} },
       }
   };
   ```

2. **Update files to import from CONFIG**

#### Verification
- Email scraping works with configured limits
- Website extraction filters social domains
- Area search uses Nominatim first, falls back to cities

---

### Block M4: Pattern Improvements
**Risk:** 🟡 MEDIUM | **Files:** 3 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| IDX-V2-001 | `background/index.js` | Large switch statement (30+ cases) | ~320 lines single switch |
| TSF-V2-001 | `background/TabScraperFallback.js` | Timeout resolves instead of rejects | Promise anti-pattern |
| ES-V2-001 | `background/email-scraper-v2.js` | Fragile isCircuitOpen import | Cross-file dependency |

#### WHY Fix These?
- **Maintainability:** Switch statement is hard to extend
- **Debugging:** Timeout behavior is confusing
- **Robustness:** Import chain may break silently

#### WHERE Is The Problem?
```
background/index.js:380-700          → giant switch(message.action)
background/TabScraperFallback.js:413-419 → resolve({timeout: true}) instead of reject
background/email-scraper-v2.js:170   → export { isCircuitOpen }
```

#### HOW To Fix

1. **index.js:** Create action handlers map
   ```javascript
   const ACTION_HANDLERS = {
       'ping': handlePing,
       'start_email_scraping': handleStartEmailScraping,
       // ...
   };
   
   // In handleMessage:
   const handler = ACTION_HANDLERS[message.action];
   if (handler) return handler(message, sendResponse);
   ```

2. **TabScraperFallback.js:** Document timeout behavior (or fix)
   ```javascript
   // Option A: Document that timeout returns {timeout: true}
   // Option B: reject(new Error('Navigation timeout'))
   ```

3. **email-scraper-v2.js:** Add explicit export verification
   ```javascript
   // At end of file, verify exports
   console.assert(typeof isCircuitOpen === 'function', 'isCircuitOpen export missing');
   ```

#### Verification
- All message types still work
- Tab fallback timeout behavior is consistent
- No import errors for circuit breaker

---

## 🟢 LOW Priority Blocks

### Block L1: Console Statement Cleanup
**Risk:** ⚪ LOW | **Files:** 4 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| IDX-V2-003 | `background/index.js` | Console statements in production | ~15 console.log |
| AS-V2-003 | `background/area-search.js` | Console.log in injected script | Multiple in NSA engine |
| PM-V2-001 | `background/PerformanceMonitor.js` | performance.memory not available | No context check |

#### WHY Fix This?
- **Production logs:** Clutters user's console
- **Performance:** String concatenation overhead
- **Errors:** May throw in restricted contexts

#### HOW To Fix

1. **Replace `console.log` with `logger.debug`** (respects environment)
2. **For injected scripts:** Add silent mode flag
3. **Add context check for performance.memory:**
   ```javascript
   const memoryUsage = typeof performance !== 'undefined' && performance.memory 
       ? (performance.memory.usedJSHeapSize / 1024 / 1024).toFixed(1) + ' MB'
       : 'N/A';
   ```

---

### Block L2: Magic Numbers → CONFIG
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| JQ-V2-002 | `background/jobQueue.js` | Magic numbers for retry budgets | `5`, `3600000` inline |
| OM-V2-001 | `background/offscreen-manager.js` | Fixed retry config | `25`, `200` hardcoded |
| TSF-V2-002 | `background/TabScraperFallback.js` | Hardcoded page priorities | Array of paths inline |

#### HOW To Fix

1. **Move to `lib/config.js`:**
   ```javascript
   export const CONFIG = {
       jobQueue: {
           maxRetriesPerDomain: 5,
           retryBudgetWindowMs: 3600000,
       },
       offscreen: {
           pingMaxAttempts: 25,
           pingIntervalMs: 200,
       },
       tabFallback: {
           pagePriorities: [
               { path: '/', priority: 0 },
               { path: '/contact', priority: 1 },
               // ...
           ],
       },
   };
   ```

2. **Import and use in respective files**

---

### Block L3: Database & Session Improvements
**Risk:** ⚪ LOW | **Files:** 3 | **Estimated Effort:** 45 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| DB-V2-002 | `lib/db.js` | Inconsistent transaction helper use | Some methods skip `_transaction()` |
| SP-V2-001 | `lib/SessionPool.js` | Approximate memory estimation | Uses heuristics |
| SP-V2-002 | `lib/SessionPool.js` | Singleton config mismatch | No options validation |

#### HOW To Fix

1. **db.js:** Audit all methods, use `_transaction()` consistently
2. **SessionPool.js:** Use `JSON.stringify(session).length` for better estimate
3. **SessionPool.js:** Add config validation in singleton getter

---

### Block L4: Documentation & Cleanup
**Risk:** ⚪ LOW | **Files:** 4 | **Estimated Effort:** 30 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| STAT-V2-001 | `lib/Statistics.js` | Late-bound SessionPool | Undocumented pattern |
| WE-V2-002 | `background/website-extractor.js` | Commented code | Dead code ~40 lines |
| ES-V2-003 | `background/email-scraper-v2.js` | Tax codes not always returned | Conditional return |
| JQ-V2-001 | `background/jobQueue.js` | `window` reference in service worker | Will throw if accessed |

#### HOW To Fix

1. **Statistics.js:** Add JSDoc explaining late binding pattern
2. **website-extractor.js:** Remove commented helper function
3. **email-scraper-v2.js:** Ensure consistent tax code return path
4. **jobQueue.js:** Remove or guard `window` reference

---

### Block L5: TLD & Email Hardcoding
**Risk:** 🟡 MEDIUM (but tagged LOW for scope) | **Files:** 2 | **Estimated Effort:** 60 min

| ID | File | Issue | Current State |
|----|------|-------|---------------|
| EE-V2-001 | `lib/EmailExtractor.js` | Hardcoded TLD list | ~50 TLDs inline |
| DB-V2-001 | `lib/db.js` | No migration rollback | up() only, no down() |

#### WHY Fix This?
- **TLD list:** New TLDs added yearly, list gets stale
- **Migrations:** Can't safely revert schema changes

#### HOW To Fix

1. **EmailExtractor.js:** 
   - Option A: Fetch from mozilla public suffix list (https://publicsuffix.org/)
   - Option B: Use npm package `psl` or bundle static list from IANA
   - Option C (simplest): Move to config, document update process

2. **db.js:**
   - Add `down()` methods to migrations
   - Keep as documentation for now (no auto-rollback)

---

## 📋 Implementation Order

| Order | Block | Priority | Risk | Estimated Time |
|-------|-------|----------|------|----------------|
| 1 | **M2** | MEDIUM | LOW | 30 min |
| 2 | **L1** | LOW | LOW | 30 min |
| 3 | **M1** | MEDIUM | LOW | 45 min |
| 4 | **L2** | LOW | LOW | 30 min |
| 5 | **M3** | MEDIUM | MEDIUM | 60 min |
| 6 | **L3** | LOW | LOW | 45 min |
| 7 | **M4** | MEDIUM | MEDIUM | 45 min |
| 8 | **L4** | LOW | LOW | 30 min |
| 9 | **L5** | LOW | MEDIUM | 60 min |

**Total Estimated Time:** ~6 hours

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

*Roadmap created: December 16, 2025*

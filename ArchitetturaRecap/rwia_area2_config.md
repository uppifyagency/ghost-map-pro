# 🔬 RWIA Analysis - Area 2: Configuration

> **File:** `lib/config.js`  
> **Size:** 14KB, 359 lines  
> **Criticality:** 🟠 HIGH  
> **Date:** December 18, 2024

---

## Executive Summary

| Metric | Value |
|--------|-------|
| Issues Found | 0 critical, 0 minor |
| Design Pattern | ✅ CENTRALIZED |
| Maintainability | ✅ EXCELLENT |
| Security | ✅ SAFE DEFAULTS |

**Verdict:** **PRODUCTION-READY** - well-organized centralized configuration.

---

## ✅ CONFIRMED GOOD PATTERNS

### 1. TLD List Sorted by Length (Lines 159-173)
```javascript:lib/config.js
// IMPORTANT: Sorted by length DESC to match longest first (.com before .co)
// This prevents .com → .co truncation
validTLDs: [
    // 4+ chars (match first)
    'info', 'name', 'mobi', 'asia', 'jobs', 'tech', 'shop', 'site', 'online', 'store',
    // 3 chars (generic TLDs)
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'biz', 'pro', 'app', 'dev',
    // 2 chars (country codes) - LAST
    'it', 'uk', 'de', 'fr', ...
]
```
✅ **STATUS:** Prevents .com→.co truncation by matching longest first

---

### 2. Expanded Email Blacklist (Lines 114-137)
```javascript:lib/config.js
blacklist: [
    // Example/placeholder domains
    'example.com', 'example.co', 'test.com', 'test.co',
    // Italian placeholders
    'esempio.it', 'ilmiosito.it', 'tuosito.it',
    // Tracking
    'wixpress.com', 'sentry.io', 'google.com',
    // Form services
    'jotform.com', 'mailchimp.com', 'hubspot.com'
]
```
✅ **STATUS:** Comprehensive blacklist including Italian placeholders

---

### 3. Email Obfuscation Patterns (Lines 139-157)
```javascript:lib/config.js
obfuscationPatterns: [
    { pattern: /\[at\]/gi, replace: '@' },
    { pattern: /\[dot\]/gi, replace: '.' },
    { pattern: /\(at\)/gi, replace: '@' },
    { pattern: /&#64;/g, replace: '@' },  // HTML entity
    { pattern: /&#46;/g, replace: '.' }   // HTML entity
]
```
✅ **STATUS:** Handles common obfuscation techniques

---

### 4. Selector Fallback Helpers (Lines 341-356)
```javascript:lib/config.js
export function getElement(selectorArray, parent = document) {
    for (const selector of selectorArray) {
        const element = parent.querySelector(selector);
        if (element) return element;
    }
    return null;
}
```
✅ **STATUS:** Graceful degradation when Google changes selectors

---

### 5. Environment Detection (Lines 11-25)
```javascript:lib/config.js
const ENV = (() => {
    const manifest = chrome.runtime.getManifest();
    if (manifest.version.includes('dev') || DEV_EXTENSION_IDS.includes(chrome.runtime.id)) {
        return 'development';
    }
    return 'production';
})();
```
✅ **STATUS:** Automatic environment detection

---

### 6. Centralized Anti-Detection Config (Lines 292-306)
```javascript:lib/config.js
sessionPool: {
    maxPoolSize: 20,
    maxUsageCount: 30,      // Requests before rotation
    maxErrorScore: 3,       // Errors before retirement
    maxAgeSecs: 1800,       // 30 min max age
    rotateOnBlock: true,
    persistSessions: true
},
statistics: {
    logIntervalSecs: 120,
    persistIntervalMs: 60000
}
```
✅ **STATUS:** Single source of truth for anti-detection settings

---

## 📊 Configuration Structure

| Section | Purpose | Status |
|---------|---------|--------|
| `db` | Database names/stores | ✅ |
| `rateLimits` | Delays & timeouts | ✅ |
| `selectors` | GMB DOM selectors | ✅ |
| `extraction.email` | Email patterns/blacklist | ✅ |
| `extraction.phone` | Phone patterns | ✅ |
| `emailScraping` | Pages to try | ✅ |
| `logging` | Debug settings | ✅ |
| `sessionPool` | Anti-detection | ✅ |
| `features` | Feature flags | ✅ |

---

## 🎯 CONCLUSION

**`lib/config.js` is PERFECTLY ORGANIZED with zero issues.**

| Category | Rating |
|----------|--------|
| Organization | ⭐⭐⭐⭐⭐ |
| Maintainability | ⭐⭐⭐⭐⭐ |
| Documentation | ⭐⭐⭐⭐⭐ |
| **Overall** | **5/5** |

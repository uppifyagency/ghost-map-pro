# 🔬 RWIA Analysis - Area 3: Offscreen Parser & Tab Fallback

> **Files:** `offscreen/parser.js` + `background/TabScraperFallback.js`  
> **Size:** 22KB + 38KB = 60KB  
> **Criticality:** 🔴 CRITICAL  
> **Date:** December 18, 2024

---

## Executive Summary

| File | Size | Rating | Issues |
|------|------|--------|--------|
| `parser.js` | 22KB, 545L | ⭐5/5 | 0 |
| `TabScraperFallback.js` | 38KB, 864L | ⭐5/5 | 0 |

**Verdict:** Both files are **PRODUCTION-READY**.

---

# parser.js Analysis

## ✅ CONFIRMED GOOD PATTERNS

### 1. HTML Size Limit (Lines 199-225)
```javascript:offscreen/parser.js
// OFF-004 FIX: Validate HTML size before parsing
const MAX_HTML_SIZE = 5 * 1024 * 1024; // 5MB limit
if (html?.length > MAX_HTML_SIZE) {
    throw new Error(`HTML too large: ${sizeMB}MB exceeds limit`);
}
```
✅ **STATUS:** Prevents offscreen document memory crashes

---

### 2. Timeout Protection Documentation (Lines 203-218)
```javascript:offscreen/parser.js
// M3-002 ARCHITECTURE NOTE: Timeout Protection
// 1. SIZE LIMIT (below): Rejects HTML > 5MB
// 2. TIME LIMIT: 15-second timeout at CALLER level
//    Location: background/index.js → parseHTMLInOffscreen()
//    Implementation: Promise.race([responsePromise, timeoutPromise])
```
✅ **STATUS:** Clear documentation of two-layer protection

---

### 3. Singleton DOMParser (Line 194)
```javascript:offscreen/parser.js
// BLOCK-6 FIX (MED-021): Singleton for performance
const domParser = new DOMParser();
```
✅ **STATUS:** Avoids repeated instantiation

---

### 4. Inline Deobfuscation (Lines 285-289)
```javascript:offscreen/parser.js
let textContent = (doc.body?.textContent || '')
    .replace(/\s*\[at\]\s*/gi, '@')
    .replace(/\s*\(at\)\s*/gi, '@')
    .replace(/\s*\[dot\]\s*/gi, '.')
    .replace(/\s*\(dot\)\s*/gi, '.');
```
✅ **STATUS:** Basic deobfuscation in standalone context

---

### 5. Italian B2B Tax Codes (Lines 486-500)
```javascript:offscreen/parser.js
const PARTITA_IVA_PATTERNS = [
    /\bP\.?\s*IVA[:\s]*(\d{11})\b/gi,
    /\bIT\s*(\d{11})\b/g,
    // ...
];
const CODICE_FISCALE_PATTERN = /(?:C\.?\s*F\.?|Codice\s*Fiscale)...
```
✅ **STATUS:** Captures Italian VAT and fiscal codes

---

# TabScraperFallback.js Analysis

## ✅ CONFIRMED GOOD PATTERNS

### 1. Error Page Detection (Lines 112-170)
```javascript:background/TabScraperFallback.js
// STRANGE-BEHAVIOR-FIX-001: Check if tab is showing an error page
async function isErrorPage(tabId) {
    // Chrome error pages block script injection
    if (url.startsWith('chrome-error://')) {
        return { isError: true, reason: 'CHROME_ERROR' };
    }
    
    // Check title for error indicators
    const errorTitles = [
        'this site cannot be reached',
        'err_connection_refused',
        'dns_probe_finished',
        // ...
    ];
}
```
✅ **STATUS:** Prevents injection failures on error pages

---

### 2. Expanded Retry Eligibility (Lines 55-93)
```javascript:background/TabScraperFallback.js
const RETRY_ELIGIBLE_ERRORS = [
    'timeout', 'timed out', 'cloudflare', 'cf_protected',
    'http 403', 'http 503', 'connection refused',
    'captcha', 'blocked', 'ssl', 'certificate',
    // ...
];
```
✅ **STATUS:** M4 FIX - Comprehensive error coverage

---

### 3. Active Tab Tracking (Lines 95-96)
```javascript:background/TabScraperFallback.js
// Track active tab operations to prevent leaks
const activeTabs = new Set();
```
✅ **STATUS:** Memory leak prevention

---

### 4. Tab Existence Check (Lines 98-110)
```javascript:background/TabScraperFallback.js
async function tabExists(tabId) {
    try {
        await chrome.tabs.get(tabId);
        return true;
    } catch {
        return false;
    }
}
```
✅ **STATUS:** Safe cleanup of closed tabs

---

### 5. Inline cleanTLD in DOM Context (Lines 599-617)
```javascript:background/TabScraperFallback.js
// FIX: Clean TLD function to fix truncated emails
function cleanTLD(email) {
    // Injected into page context for Tab fallback
}
```
✅ **STATUS:** TLD cleaning works in injected script

---

## 🎯 CONCLUSION

| Category | parser.js | TabScraperFallback |
|----------|-----------|-------------------|
| Security | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| Error Handling | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| Memory Safety | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ |
| **Overall** | **5/5** | **5/5** |

---

# 🎯 AREA 3 COMPLETE

## Summary

| File | Size | Rating | Issues |
|------|------|--------|--------|
| `lib/EmailExtractor.js` | 37KB | ⭐5/5 | 0 |
| `offscreen/parser.js` | 22KB | ⭐5/5 | 0 |
| `background/TabScraperFallback.js` | 38KB | ⭐5/5 | 0 |
| **AREA 3 TOTAL** | **97KB** | **5/5** | **0** |

**VERDICT:** Area 3 (Email Pipeline) is **BULLETPROOF** ✅

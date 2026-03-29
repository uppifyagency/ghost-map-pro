# Ghost Map Pro v9.0.1 - Strange Behaviors Deep Analysis (x50 Microscope)

> **Analysis Type:** Critical Issue Investigation  
> **Date:** December 16, 2025  
> **Focus:** 5 Strange Behaviors identified in runtime logs  
> **Status:** Read-Only Analysis (No Implementation)

---

## 📊 Executive Summary

| # | Issue | Severity | Root Cause Identified |
|---|-------|----------|----------------------|
| 1 | Tab Fallback Always Fails | 🔴 CRITICAL | Chrome error page blocks script injection |
| 2 | Session Retirement Too Aggressive | 🟡 MEDIUM | Low error threshold (3) + Cloudflare blocks |
| 3 | Duplicate Business Processing | 🟡 MEDIUM | No http/https URL normalization |
| 4 | Guessed URLs Always 404 | 🟢 LOW | Sites don't match Italian path patterns |
| 5 | P.IVA Found But No Email | 🟢 LOW | Tax code extraction works, email fails due to #1 |

---

## 🔴 Issue #1: Tab Fallback Completely Broken

### Symptom
```
[TAB] Extraction failed: Frame with ID 0 is showing error page
[TAB] ✗ No emails on 🏠 Homepage
│ Emails found: 0
```

Every Tab Fallback attempt returns 0 emails.

### Root Cause Analysis

#### Location: `TabScraperFallback.js:472-496`

```javascript
async function extractEmailsFromTab(tabId, url, config) {
    try {
        // 🔴 THIS FAILS when tab shows error page
        const results = await chrome.scripting.executeScript({
            target: { tabId },
            func: extractEmailsFromDOM,
            args: [CONFIG.extraction.email.pattern.source, CONFIG.extraction.email.blacklist]
        });
        // ...
    } catch (error) {
        // 🔴 SILENTLY RETURNS EMPTY - no retry, no alternative
        logger.warn(`[TAB] Extraction failed: ${error.message}`);
        return { emails: [], socialLinks: {} };
    }
}
```

#### What Happens

```mermaid
sequenceDiagram
    participant TSF as TabScraperFallback
    participant Chrome as Chrome Browser
    participant Site as Target Website
    
    TSF->>Chrome: createTab(url)
    Chrome->>Site: HTTP Request
    Site-->>Chrome: Connection refused / SSL error / DNS fail
    Chrome->>Chrome: Show chrome-error://chromewebdata/ error page
    TSF->>Chrome: executeScript(tabId, extractEmailsFromDOM)
    Chrome-->>TSF: ❌ "Frame with ID 0 is showing error page"
    TSF->>TSF: return { emails: [], socialLinks: {} }
```

#### Why It Fails

1. **Website is unreachable** (SSL error, DNS failure, connection refused)
2. Chrome displays **chrome-error://chromewebdata/** page
3. `chrome.scripting.executeScript` **cannot inject into error pages**
4. Error is caught and **silently returns empty** result
5. Logging says "Extraction failed" but **doesn't recognize it as a site issue**

#### Evidence from Logs

```
[TAB] Creating new tab...
[TAB] ✓ Tab created (id: 1234)
[TAB] Waiting for page to load...
[TAB] Waiting 2000ms for JS execution...  ← PAGE ACTUALLY IS ERROR PAGE
[TAB] Extracting emails from DOM...
[TAB] Extraction failed: Frame with ID 0 is showing error page  ← HERE
[TAB] ✗ No emails on 🏠 Homepage
```

#### Missing Detection

The code **does not detect** if the page actually loaded successfully:

```javascript
// TabScraperFallback.js:412-446
async function waitForPageLoad(tabId, config) {
    // ⚠️ Only waits for 'complete' status
    // ⚠️ Chrome error pages ALSO fire 'complete'!
    const listener = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
            // 🔴 DOES NOT CHECK IF IT'S AN ERROR PAGE
            resolve();
        }
    };
}
```

### Recommended Fix

```javascript
// After waitForPageLoad, check if it's an error page
async function isErrorPage(tabId) {
    try {
        const tab = await chrome.tabs.get(tabId);
        // Chrome error pages have special URLs
        return tab.url.startsWith('chrome-error://') || 
               tab.url.startsWith('chrome://') ||
               tab.url === 'about:blank';
    } catch {
        return true;
    }
}

// Use before extraction:
if (await isErrorPage(tab.id)) {
    logger.warn(`[TAB] Site unreachable - error page shown`);
    recordCircuitFailure(domain, 'CONNECTION_ERROR');
    return { emails: [], socialLinks: {}, error: 'SITE_UNREACHABLE' };
}
```

---

## 🟡 Issue #2: Session Retirement Too Aggressive

### Symptom
```
[SessionPool] Session sess_abc12345... RETIRED (usage: 8, errors: 3.0)
[SessionPool] Session sess_def67890... RETIRED (usage: 11, errors: 3.0)
```

Sessions are being retired after only 8-11 uses, far below the `maxUsageCount: 30` limit.

### Root Cause Analysis

#### Location: `SessionPool.js:54-59`

```javascript
constructor(options = {}) {
    this.maxUsageCount = options.maxUsageCount || 30;  // 30 uses
    this.maxErrorScore = options.maxErrorScore || 3;   // 🔴 ONLY 3 ERRORS
    // ...
}
```

#### What Happens

1. Session is created with `errorScore: 0`
2. Each Cloudflare/CAPTCHA block calls `markBad(sessionId, domain)`
3. `markBad` increments `errorScore` by 1 (not 0.5)
4. After just **3 blocked requests**, `errorScore >= maxErrorScore`
5. Session is retired even with only 8-11 total uses

#### Location: `SessionPool.js:214-242`

```javascript
markBad(sessionId, domain = null) {
    // ...
    session.errorScore++;  // 🔴 Full increment (not 0.5)
    // ...
    if (session.errorScore >= this.maxErrorScore) {  // 🔴 3 hits = death
        this.retire(sessionId);
    }
}
```

#### Math Analysis

```
maxUsageCount = 30
maxErrorScore = 3

If 40% of requests hit Cloudflare blocks:
- 8 total uses × 40% = 3.2 errors → RETIRED at 8 uses

If 30% of requests hit Cloudflare blocks:
- 10 total uses × 30% = 3 errors → RETIRED at 10 uses
```

#### Additional Factor: Status Code Handling

```javascript
// SessionPool.js:33-39
const BLOCKED_STATUS_CODES = {
    403: { action: 'markBad', ... },   // Each 403 = +1 error
    429: { action: 'retire', ... },    // Immediate retirement!
    503: { action: 'markBad', ... }    // Each 503 = +1 error
};
```

A single **HTTP 429 (Too Many Requests)** causes **immediate retirement**.

### Recommended Fixes

**Option A: Increase error threshold**
```javascript
this.maxErrorScore = options.maxErrorScore || 5;  // Allow 5 errors instead of 3
```

**Option B: Use fractional scoring for soft errors**
```javascript
markBad(sessionId, domain, severity = 'medium') {
    if (severity === 'low') session.errorScore += 0.5;
    else if (severity === 'medium') session.errorScore += 1;
    else session.errorScore += 2;
}
```

**Option C: Per-domain error tracking (don't penalize session for single bad domain)**
```javascript
// Instead of retiring session, just blacklist domain for that session
session.blockedDomains.add(domain);
session.errorScore += 0.3;  // Smaller penalty
```

---

## 🟡 Issue #3: Duplicate Business Processing

### Symptom
```
"Enjoy Wedding" processed twice:
- http://www.enjoywedding.it
- https://www.enjoywedding.it
```

Same business scraped multiple times due to URL scheme differences.

### Root Cause Analysis

#### Location: `lib/db.js:137`

```javascript
db.createObjectStore(CONFIG.db.stores.businesses, {
    keyPath: 'googleMapsUrl'  // 🔴 Uses URL AS-IS as primary key
});
```

The database uses `googleMapsUrl` as the primary key **without normalization**.

#### No Normalization in Save

```javascript
// db.js:376-377
async saveBusiness(business) {
    if (!business.googleMapsUrl) {
        // ❌ NO NORMALIZATION HAPPENS
        // http:// and https:// create DIFFERENT records
    }
}
```

#### Also Missing in Content Script

```javascript
// content/gmb/observer.js - extractBusinessUrl()
extractBusinessUrl(element) {
    // Returns URL exactly as found in DOM
    // No http/https normalization
}
```

### Evidence

```javascript
// Two different records in IndexedDB:
{
    googleMapsUrl: "http://maps.google.com/place/Enjoy+Wedding...",
    title: "Enjoy Wedding"
}
{
    googleMapsUrl: "https://maps.google.com/place/Enjoy+Wedding...",
    title: "Enjoy Wedding"  // DUPLICATE
}
```

### Recommended Fix

Add URL normalization function:

```javascript
// lib/urlNormalizer.js - ADD THIS FUNCTION
function normalizeGoogleMapsUrl(url) {
    if (!url) return url;
    
    // 1. Force HTTPS
    url = url.replace(/^http:\/\//i, 'https://');
    
    // 2. Remove trailing slashes
    url = url.replace(/\/+$/, '');
    
    // 3. Remove common tracking params
    try {
        const urlObj = new URL(url);
        urlObj.searchParams.delete('hl');
        urlObj.searchParams.delete('authuser');
        return urlObj.toString();
    } catch {
        return url;
    }
}

// Apply in db.js:saveBusiness
business.googleMapsUrl = normalizeGoogleMapsUrl(business.googleMapsUrl);
```

---

## 🟢 Issue #4: Guessed URLs Always 404

### Symptom
```
[FETCH] ❌ 404 https://www.example.it/contatti
[FETCH] ❌ 404 https://www.example.it/contatto
[FETCH] ❌ 404 https://www.example.it/contact
```

All guessed URLs return 404 because sites don't have standard contact paths.

### Root Cause Analysis

#### Location: `email-scraper-v2.js:303-325`

```javascript
export function prioritizePages(homepageUrl, sitemapPages, guessedPages, maxPages = 5) {
    // FILTER: Only use guessed if NO sitemap pages found
    const useGuessedPages = validSitemapPages.length === 0;
    
    if (!useGuessedPages) {
        logger.info(`[PRIORITY] Sitemap found ${sitemapPages.length} pages - skipping guessed URLs`);
    }
    
    // ⚠️ BUT if sitemap is empty, guessed pages ARE used
    // And they often don't exist
}
```

#### Italian Sites Often Use Non-Standard Paths

| Expected Path | Actual Path on Many Sites |
|---------------|---------------------------|
| `/contatti` | `/contattaci` |
| `/contatto` | `/richiedi-info` |
| `/chi-siamo` | `/la-nostra-storia` |
| `/contact` | `/customer-service` |

### This Is Working As Designed

The system **correctly falls back to guessing** when no sitemap is found. The 404s are expected for sites without standard paths. This is **not a bug** but a limitation of the guessing strategy.

### Potential Improvement

Use sitemap more aggressively:
```javascript
// Try robots.txt for sitemap location
// Try /sitemap.xml, /sitemap_index.xml, /sitemap-index.xml
// Only guess if ALL sitemap attempts fail
```

---

## 🟢 Issue #5: P.IVA Found But No Email

### Symptom
```
[TAB] ✓ Found P.IVA: 03372240360
[TAB] ✗ No emails on 🏠 Homepage
```

Tax codes are extracted but emails are not.

### Root Cause Analysis

This is a **direct consequence of Issue #1**. The P.IVA is extracted from what little content the error page might have OR from a partially loaded page where email elements haven't rendered.

#### Location: `TabScraperFallback.js:610-632`

```javascript
// P.IVA extraction uses text patterns
const pivaPatterns = [
    /(?:P\.?\s*IVA|Partita\s*IVA|VAT...)[:\s]*(d{11})\b/gi,
    /\bIT[:\s]*(d{11})\b/g,
    // ...
];

// These patterns can match ANYWHERE in text
// Even in meta tags or script tags that might be partially visible

// EMAIL extraction requires:
// 1. mailto: links (need properly rendered DOM)
// 2. Visible text patterns (need document.body.innerText)
// 3. Data attributes (need fully loaded DOM)
```

#### Why P.IVA Succeeds Where Email Fails

| Source | P.IVA | Email |
|--------|-------|-------|
| `<meta>` tags | ✓ Often present | ❌ Never |
| `<script>` content | ✓ May contain | ❌ Rare |
| Footer HTML | ✓ Static | ✓ Static |
| Contact link | ❌ No | ✓ Yes |
| JavaScript-rendered | ❌ No | ✓ Often |

P.IVA is often in **static HTML** (footers, meta tags) while emails are often in **JavaScript-rendered** contact sections that don't load when the main content fails.

### No Fix Needed

This is **expected behavior**. Once Issue #1 is fixed, email extraction will improve. P.IVA extraction working is actually a **positive sign** that tax codes are in static HTML.

---

## 🔄 Dependencies Between Issues

```mermaid
graph TD
    A["#1: Tab Fallback Broken"] --> B["#5: P.IVA but No Email"]
    A --> C["#2: Aggressive Session Retirement"]
    D["#3: Duplicate URLs"] --> E["Wasted Scraping Resources"]
    F["#4: Guessed URL 404s"] --> C
```

- **Fixing #1 will improve #5** (more emails will be found)
- **Fixing #1 will reduce #2** (fewer false circuit breaker triggers)
- **Fixing #3 will prevent duplicate work**
- **Issue #4 cannot be fully fixed** (depends on site structure)

---

## 📋 Recommended Fix Priority

| Priority | Issue | Effort | Impact |
|----------|-------|--------|--------|
| 1️⃣ | #1 Tab Fallback Error Detection | Medium | HIGH |
| 2️⃣ | #3 URL Normalization | Low | MEDIUM |
| 3️⃣ | #2 Session Error Threshold | Low | MEDIUM |
| 4️⃣ | #4 Smarter URL Guessing | High | LOW |
| 5️⃣ | #5 (No fix needed) | - | - |

---

## 🔧 Proposed Fixes Summary

### Fix #1: Tab Error Page Detection
```javascript
// TabScraperFallback.js - Add after waitForPageLoad
async function isErrorPage(tabId) {
    const tab = await chrome.tabs.get(tabId);
    return tab.url.startsWith('chrome-error://');
}

// In scrapeWithTab, before extraction:
if (await isErrorPage(tab.id)) {
    recordCircuitFailure(domain, 'CONNECTION_ERROR');
    return { emails: [], error: 'SITE_UNREACHABLE' };
}
```

### Fix #2: Higher Error Threshold
```javascript
// email-scraper-v2.js:38-43
const sessionPool = getSessionPool({
    maxErrorScore: 5,  // UP from 3
    // ...
});
```

### Fix #3: URL Normalization
```javascript
// lib/db.js - In saveBusiness
business.googleMapsUrl = business.googleMapsUrl
    .replace(/^http:\/\//i, 'https://')
    .replace(/\/+$/, '');
```

---

*Analysis completed: December 16, 2025*

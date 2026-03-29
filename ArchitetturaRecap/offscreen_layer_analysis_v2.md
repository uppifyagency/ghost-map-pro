# Ghost Map Pro v9.0.1 - Offscreen Layer Analysis v2

> **Analysis Type:** Atomic-Level Deep Review (x50 Microscope) - Round 2  
> **Scope:** Offscreen Document (2 files, ~450 lines)  
> **Date:** December 16, 2025  
> **Files:** [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js), [index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html)

---

## 📁 File Overview

| File | Lines | Purpose | Complexity |
|------|-------|---------|------------|
| [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | 445 | Standalone HTML parsing | 🔴 Critical |
| [index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html) | ~5 | Offscreen document shell | ⚪ Simple |

---

## 🏗️ Architecture

```mermaid
graph TB
    subgraph "Background Layer"
        ES["email-scraper-v2.js"]
        OM["offscreen-manager.js"]
    end
    
    subgraph "Offscreen Document"
        HTML["index.html"]
        PARSER["parser.js<br/>(Standalone)"]
    end
    
    ES -->|"chrome.runtime.sendMessage<br/>{action: 'parse_html', target: 'offscreen'}"| PARSER
    PARSER -->|"{emails, socialLinks, italianTaxCodes}"| ES
    OM -->|"setupOffscreenDocument()"| HTML
    OM -->|"ping"| PARSER
```

---

## 📄 File Analysis

### 1. parser.js (Standalone Parser) - 445 lines

**Purpose:** Completely standalone HTML parser for safe DOM parsing in isolated context.

> [!IMPORTANT]
> **FIX-004:** Made completely standalone to avoid ES6 module loading issues in offscreen context. All dependencies are inlined.

#### Inlined Dependencies

```javascript
// Inline logger (no external import)
const logger = {
    info(...args) { console.log('[OFFSCREEN]', ...args); },
    debug(...args) { console.debug('[OFFSCREEN]', ...args); },
    warn(...args) { console.warn('[OFFSCREEN]', ...args); },
    error(...args) { console.error('[OFFSCREEN]', ...args); }
};

// Inline config
const CONFIG = { extraction: { email: { pattern: /.../ } } };
```

#### Key Functions (21 total)

| Function | Lines | Description |
|----------|-------|-------------|
| Message Listener | 81-125 | Handle `parse_html` and `ping` |
| `parseHTML()` | 135-158 | Main entry, returns all extracted data |
| `cleanTLD()` | 160-187 | Fix truncated TLDs |
| `extractEmails()` | 189-272 | Multi-source email extraction |
| `extractSocialLinks()` | 274-312 | Social media URLs |
| `findContactForm()` | 314-344 | Detect contact forms |
| `extractContactLinks()` | 346-389 | Contact page links |
| `extractItalianTaxCodes()` | 404-439 | P.IVA and C.F. extraction |

#### Message Handling

```javascript
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // CRITICAL: Only respond to messages explicitly targeted to offscreen
    if (message.action === 'parse_html' && message.target === 'offscreen') {
        parseHTML(message.payload.html, message.payload.url)
            .then(result => sendResponse(result));
        return true; // Async
    }
    
    if (message.action === 'ping' && message.target === 'offscreen') {
        sendResponse({ status: 'alive', timestamp: Date.now(), source: 'offscreen' });
        return false; // Sync
    }
    
    return false; // Not for us
});
```

#### Email Blacklist (30+ entries)

```javascript
const EMAIL_BLACKLIST = [
    // Wixpress tracking
    'wixpress.com', 'wixpress.co',
    'sentry-next.wixpress.com', 'sentry.wixpress.com',
    
    // Sentry error tracking
    'sentry.io', 'sentry.co',
    
    // Example/placeholder
    'example.com', 'test.com', 'domain.com',
    'tuonome.it', 'tuaazienda.it',  // Italian placeholders
    
    // Form services
    'jotform.com', 'mailchimp.com', 'hubspot.com'
];
```

#### TLD Cleaning (Critical Fix)

```javascript
// SORTED BY LENGTH DESC to prevent .com → .co truncation!
const VALID_TLDS = ['info', 'name', 'mobi', 'tech', 'shop', 'site', 
    'com', 'org', 'net', 'biz', 'pro', 'app', 'dev', 
    'it', 'de', 'fr', 'es', 'uk', 'eu', 'io', 'co', 'me', 'tv'];

function cleanTLD(email) {
    // Extract TLD from email
    // Check if TLD starts with a valid TLD but has garbage suffix
    // e.g., "info@example.comtel" → "info@example.com"
}
```

#### Italian Tax Code Patterns

```javascript
// Partita IVA (11 digits)
const PARTITA_IVA_PATTERNS = [
    /\bP\.?\s*(?:IVA|iva)[:\s]*(\d{11})\b/g,
    /\bIT\s*(\d{11})\b/g,
    /(?:Numero\s*IVA|N\.?\s*IVA)[:\s]*(\d{11})\b/gi,
    /\bPI[:\s]+(\d{11})\b/gi
];

// Codice Fiscale (16 alphanumeric)
const CODICE_FISCALE_PATTERN = /(?:C\.?\s*F\.?|Codice\s*Fiscale)[:\s]*([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])\b/gi;
```

#### Extraction Result Schema

```javascript
{
    emails: string[],           // Deduplicated, cleaned emails
    socialLinks: {
        facebook: string | null,
        instagram: string | null,
        twitter: string | null,
        linkedin: string | null,
        youtube: string | null
    },
    italianTaxCodes: {
        partitaIva: string | null,   // 11-digit VAT
        codiceFiscale: string | null // 16-char tax code
    },
    contactLinks: string[],     // Internal contact pages
    hasContactForm: boolean,
    source: 'offscreen',
    requestId: string
}
```

---

### 2. index.html (Shell) - ~5 lines

**Purpose:** Minimal HTML document for offscreen context.

```html
<!DOCTYPE html>
<html>
<head><title>Offscreen</title></head>
<body><script src="parser.js"></script></body>
</html>
```

---

## 🔄 Data Flow

```mermaid
sequenceDiagram
    participant ES as email-scraper-v2.js
    participant OM as offscreen-manager.js
    participant OFF as parser.js (Offscreen)
    
    Note over OM: setupOffscreenDocument()
    OM->>OFF: createDocument()
    OM->>OFF: ping {target: 'offscreen'}
    OFF-->>OM: {status: 'alive', source: 'offscreen'}
    
    Note over ES: scrapeEmailForBusiness()
    ES->>OFF: {action: 'parse_html', target: 'offscreen', payload: {html, url}}
    OFF->>OFF: parseHTML(html, url)
    OFF->>OFF: extractEmails()
    OFF->>OFF: extractSocialLinks()
    OFF->>OFF: extractItalianTaxCodes()
    OFF-->>ES: {emails, socialLinks, italianTaxCodes, ...}
```

---

## ⚠️ Issues Summary

| ID | Severity | Description |
|----|----------|-------------|
| OFF-V2-001 | 🟢 LOW | Email blacklist duplicated from config.js |
| OFF-V2-002 | 🟢 LOW | VALID_TLDS list could be shared |

---

## 🏆 Strengths

1. **Completely Standalone:** No ES6 imports, avoids loading issues
2. **Explicit Target Check:** Only responds to `target: 'offscreen'`
3. **Singleton DOMParser:** Performance optimization
4. **Italian B2B Support:** P.IVA and C.F. extraction
5. **TLD Cleaning:** Length-sorted to prevent truncation
6. **Source Verification:** Includes `source: 'offscreen'` in responses

---

## 📊 Metrics

| Metric | Value |
|--------|-------|
| Total Lines | ~450 |
| Functions | 21 |
| Blacklist Entries | 30+ |
| Valid TLDs | 23 |
| Tax Code Patterns | 5 |
| Social Platforms | 5 |

---

*Analysis completed: December 16, 2025*

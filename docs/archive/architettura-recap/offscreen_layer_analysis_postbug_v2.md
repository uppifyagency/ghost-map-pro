# 🔒 Offscreen Layer - Atomic (x50) Deep Analysis

## Executive Summary

This document provides an atomic-level (x50) analysis of the Offscreen Document layer (461 lines total). The offscreen document provides isolated DOM parsing capabilities for HTML response processing, running in a separate context from the service worker.

| File | Lines | Bytes | Primary Purpose |
|------|-------|-------|-----------------|
| [index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html) | 11 | 206 | Minimal HTML shell |
| [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | 450 | 16,181 | Standalone HTML parser |

**Key Design Decision**: Completely standalone (no ES6 imports) to ensure message listener is always registered.

---

## 1. Architecture Overview

```mermaid
graph TB
    subgraph "Background Service Worker"
        SW[email-scraper-v2.js]
    end
    
    subgraph "Offscreen Document"
        HTML[index.html]
        Parser[parser.js]
        
        subgraph "Inlined Dependencies"
            Logger[logger object]
            Config[CONFIG object]
            Blacklist[EMAIL_BLACKLIST]
            TLDs[VALID_TLDS]
        end
        
        subgraph "Parsing Functions"
            ParseHTML[parseHTML]
            ExtractEmails[extractEmails]
            ExtractSocial[extractSocialLinks]
            FindForm[findContactForm]
            ExtractContacts[extractContactLinks]
            ExtractTax[extractItalianTaxCodes]
        end
    end
    
    SW -->|"sendMessage(parse_html)"| Parser
    Parser -->|"Response: emails, social, etc."| SW
```

---

## 2. HTML Shell ([index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html)) - 11 Lines

### 2.1 Complete Structure

```html
<!DOCTYPE html>
<html>
  <head>
    <title>Ghost Map Parser</title>
    <script src="parser.js"></script>  <!-- Non-module script -->
  </head>
  <body>
    <!-- BLOCK-6 FIX (LOW-011): Removed unused #target div -->
  </body>
</html>
```

### 2.2 Design Decisions

| Decision | Rationale |
|----------|-----------|
| Non-module `<script>` | FIX-004: Avoid ES6 module loading issues in offscreen context |
| Empty body | BLOCK-6: Removed unused DOM elements |
| Minimal HTML | Offscreen doesn't render - only provides DOM parsing APIs |

---

## 3. Parser Script ([parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js)) - 450 Lines

### 3.1 File Structure

| Section | Lines | Purpose |
|---------|-------|---------|
| Inline Logger | 16-21 | Console logging wrapper |
| Inline CONFIG | 26-38 | Social platform domains |
| Email Blacklist | 48-78 | Tracking/placeholder domains |
| Valid TLDs | 80-82 | For TLD cleaning algorithm |
| Message Listener | 87-131 | Chrome message handler |
| Parsing Functions | 140-444 | HTML extraction logic |
| Initialization | 449 | Startup log |

---

## 4. Inlined Dependencies

### 4.1 Logger (Lines 16-21)

```javascript
const logger = {
    info: (...args) => console.log('[Ghost Map]', ...args),
    debug: (...args) => console.log('[Ghost Map]', ...args),
    warn: (...args) => console.warn('[Ghost Map]', ...args),
    error: (...args) => console.error('[Ghost Map]', ...args)
};
```

**Note**: No log levels - all debug logs go to console.

### 4.2 CONFIG (Lines 26-38)

```javascript
const CONFIG = {
    extraction: {
        social: {
            platforms: {
                facebook: ['facebook.com'],
                instagram: ['instagram.com'],
                twitter: ['twitter.com', 'x.com'],
                linkedin: ['linkedin.com'],
                youtube: ['youtube.com']
            }
        }
    }
};
```

### 4.3 Email Blacklist (Lines 48-78)

> [!WARNING]
> **SYNC REQUIREMENT (BLOCK-M1)**: Must stay in sync with [lib/config.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/lib/config.js)

```javascript
const EMAIL_BLACKLIST = [
    // Wixpress tracking - ALL variants including .co truncated
    'wixpress.com', 'wixpress.co',
    'sentry-next.wixpress.com', 'sentry-next.wixpress.co',
    'sentry.wixpress.com', 'sentry.wixpress.co',
    'sentry.io', 'wix.com', 'wix.co', 'editorx.com',
    
    // Form services
    'jotform.com', 'mailchimp.com', 'hubspot.com',
    'sendgrid.net', 'mailgun.org', 'sparkpostmail.com',
    
    // Placeholder domains (Italian + English)
    'esempio.it', 'esempio.co', 'esempio.com',  // "example" in Italian
    'example.com', 'test.com', 'domain.com', 'domain.co',
    'ilmiosito.com', 'ilmiosito.it',  // "my site"
    'tuosito.it', 'tuodominio.it',    // "your site/domain"
    'miosito.it', 'yoursite.com', 'sample.com'
];
```

### 4.4 Valid TLDs (Line 82)

```javascript
// CRITICAL: Sorted by LENGTH DESC to prevent .com → .co truncation!
const VALID_TLDS = [
    'info', 'name', 'mobi', 'tech', 'shop', 'site',  // 4+ chars first
    'com', 'org', 'net', 'biz', 'pro', 'app', 'dev', // 3 chars
    'it', 'de', 'fr', 'es', 'uk', 'eu', 'io', 'co', 'me', 'tv'  // 2 chars LAST
];
```

---

## 5. Message Listener (Lines 87-131)

### 5.1 Message Handler Flow

```mermaid
flowchart TD
    Receive[Receive message] --> Check{action + target?}
    Check -->|"parse_html + offscreen"| Parse[Async parse]
    Check -->|"ping + offscreen"| Pong[Return alive status]
    Check -->|"Other"| Ignore[return false]
    
    Parse --> Try{Try parsing}
    Try -->|Success| Success["Response: {success: true, data, emails}"]
    Try -->|Error| Error["Response: {success: false, error, emails: []}"]
    
    Success --> Send[sendResponse]
    Error --> Send
```

### 5.2 Parse HTML Handler (Lines 89-121)

```javascript
if (message.action === 'parse_html' && message.target === 'offscreen') {
    const requestId = message.requestId || null;
    
    (async () => {
        try {
            const { html, url } = message.payload;
            const result = parseHTML(html, url);
            
            sendResponse({
                success: true,
                data: result,
                emails: result.emails,
                source: 'offscreen',
                requestId: requestId
            });
        } catch (error) {
            sendResponse({
                success: false,
                error: error.message,
                emails: [],
                socialLinks: {},
                source: 'offscreen',
                requestId: requestId
            });
        }
    })();
    
    return true;  // Keep channel open for async
}
```

### 5.3 Ping Handler (Lines 124-127)

```javascript
if (message.action === 'ping' && message.target === 'offscreen') {
    sendResponse({ status: 'alive', timestamp: Date.now(), source: 'offscreen' });
    return false;  // Synchronous response
}
```

---

## 6. Parsing Functions

### 6.1 parseHTML() - Main Entry (Lines 140-163)

```javascript
// BLOCK-6 FIX (MED-021): Singleton DOMParser
const domParser = new DOMParser();

function parseHTML(html, url) {
    const doc = domParser.parseFromString(html, 'text/html');
    
    return {
        url,
        emails: extractEmails(doc),
        socialLinks: extractSocialLinks(doc),
        contactForm: findContactForm(doc),
        contactLinks: extractContactLinks(doc, url),
        italianTaxCodes: extractItalianTaxCodes(doc),
        title: doc.title || ''
    };
}
```

### 6.2 cleanTLD() - TLD Cleaning (Lines 170-192)

```mermaid
flowchart TD
    Input["email@domain.comtel"] --> Split["Split at @"]
    Split --> GetTLD["currentTLD = 'comtel'"]
    GetTLD --> Valid{In VALID_TLDS?}
    Valid -->|Yes| Return["Return as-is"]
    Valid -->|No| Loop["For each valid TLD"]
    Loop --> Starts{currentTLD.startsWith?}
    Starts -->|"'comtel'.startsWith('com')"| Clean["Replace with 'com'"]
    Starts -->|No match| Next[Try next TLD]
    Clean --> Result["email@domain.com"]
```

**Critical**: TLDs sorted by length DESC to prevent `.com` → `.co` truncation.

### 6.3 extractEmails() (Lines 194-277) - **CRITICAL**

```mermaid
flowchart TD
    Start[Get body.textContent] --> Deobfuscate["Replace [at]/[dot] → @/."]
    Deobfuscate --> Mailto["Add mailto: link contents"]
    Mailto --> Regex["Match emailRegex"]
    Regex --> Loop["For each match"]
    
    Loop --> Clean1["Remove unicode (u003c/u003e)"]
    Clean1 --> Clean2["Remove %20 prefix"]
    Clean2 --> Clean3["Remove phone prefixes"]
    Clean3 --> Clean4["Remove label prefixes"]
    Clean4 --> Clean5["Remove leading dots"]
    Clean5 --> MultiExt["FIX-007: Extract multi-ext"]
    MultiExt --> CleanTLD["Clean TLD suffix"]
    CleanTLD --> Filter1{Image file?}
    Filter1 -->|Yes| Skip[Skip]
    Filter1 -->|No| Filter2{Local part valid?}
    Filter2 -->|"≤1 char or numeric"| Skip
    Filter2 -->|Valid| Filter3{www. in domain?}
    Filter3 -->|Yes| Skip
    Filter3 -->|No| Blacklist{In blacklist?}
    Blacklist -->|Yes| Skip
    Blacklist -->|No| Add["Add to Set"]
    
    Add --> Return["Return Array"]
```

**Email Cleaning Pipeline**:

| Step | Pattern | Example |
|------|---------|---------|
| Unicode escape | `^u003[ce]` | `u003einfo@` → `info@` |
| URL space | `^%20` | `%20info@` → `info@` |
| Phone prefix | `^[\d.\-]{1,15}(?=[a-zA-Z])` | `02-661info@` → `info@` |
| Label prefix | `^(information\|informazioni\|...)` | `informazioniinfo@` → `info@` |
| Leading dots | `^\.+` | `.info@` → `info@` |
| Multi-extension | FIX-007 regex | `info@x.comContattaci` → `info@x.com` |
| TLD cleanup | [cleanTLD()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js#165-193) | `info@x.comtel` → `info@x.com` |

**Validation Filters**:

| Filter | Catches |
|--------|---------|
| Image extensions | `.png`, `.jpg`, `.gif` |
| Short local part | Single char `a@` |
| Numeric-only local | `123@domain.com` |
| www in domain | `user@www.example.com` |
| Blacklisted domains | sentry.io, wixpress, etc. |

### 6.4 extractSocialLinks() (Lines 279-317)

```javascript
// BLOCK-9 FIX (MED-011): Store arrays of ALL social links
const social = {
    facebook: [],   // Can be array, string, or null
    instagram: [],
    twitter: [],
    linkedin: [],
    youtube: []
};

// For backward compatibility:
// - Empty array → null
// - Single item → string
// - Multiple items → array
```

### 6.5 findContactForm() (Lines 319-349)

```mermaid
flowchart TD
    Forms["Get all <form> elements"] --> Loop["For each form"]
    Loop --> Keywords{"Contains keywords?<br/>contact, email, message, inquiry, touch"}
    Keywords -->|No| Next[Next form]
    Keywords -->|Yes| EmailInput{"Has email input?"}
    EmailInput -->|No| Next
    EmailInput -->|Yes| Return["{found: true, action, method}"]
    Next --> Loop
    Loop -->|Done| NotFound["{found: false}"]
```

**Checked locations**: textContent, action, id, class

### 6.6 extractContactLinks() (Lines 351-394)

**Keywords** (multilingual):

| Language | Keywords |
|----------|----------|
| English | contact, about, touch, support, team, help, career, job |
| Italian | contatti, contatto, chi siamo, storia, azienda, scrivici |
| Spanish | contacto, nosotros, quienes, historia, equipo |
| French | propos, histoire, equipe |
| German | kontakt, uber, impressum |

**Logic**:
1. Get all `<a href>` elements
2. Skip javascript:, mailto:, tel:
3. Resolve to absolute URL
4. Filter internal links only
5. Match keywords in text or URL

### 6.7 extractItalianTaxCodes() (Lines 409-444)

#### Partita IVA Patterns (Lines 400-405)

| Pattern | Matches |
|---------|---------|
| `P\.?\s*IVA\|Partita\s*IVA\|VAT` | P.IVA: 12345678901 |
| `\bIT\s*(\d{11})\b` | IT 12345678901 |
| `Numero\s*IVA\|N\.?\s*IVA` | N. IVA: 12345678901 |
| `\bPI[:\s]+(\d{11})\b` | PI: 12345678901 |

#### Codice Fiscale Pattern (Line 407)

```javascript
// Standard Italian fiscal code format
/(?:C\.?\s*F\.?|Codice\s*Fiscale)[:\s]*([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])/gi
```

**Format**: `RSSMRA85M01H501Z` (16 alphanumeric chars)

---

## 7. Response Object Structure

```javascript
{
    url: string,
    emails: string[],
    socialLinks: {
        facebook: string | string[] | null,
        instagram: string | string[] | null,
        twitter: string | string[] | null,
        linkedin: string | string[] | null,
        youtube: string | string[] | null
    },
    contactForm: {
        found: boolean,
        action?: string,
        method?: string
    },
    contactLinks: string[],
    italianTaxCodes: {
        partitaIva: string | null,
        codiceFiscale: string | null
    },
    title: string
}
```

---

## 8. Applied Fixes Summary

| ID | Type | Description |
|----|------|-------------|
| **FIX-003** | Blacklist | Added wixpress tracking domains |
| **FIX-004** | Architecture | Standalone (no ES6 imports) |
| **FIX-006** | Blacklist | Added `.co` variant placeholders |
| **FIX-007** | Email | Pre-cleanTLD multi-extension extraction |
| **BLOCK-6 MED-021** | Performance | Singleton DOMParser |
| **BLOCK-6 LOW-011** | Cleanup | Removed unused #target div |
| **BLOCK-9 MED-011** | Social | Store arrays of all links |

---

## 9. Message Communication

### 9.1 Inbound (Background → Offscreen)

| Action | Target | Payload | Response |
|--------|--------|---------|----------|
| `parse_html` | [offscreen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen) | `{html, url}` | `{success, data, emails, source}` |
| [ping](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js#382-402) | [offscreen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen) | - | `{status: 'alive', timestamp}` |

### 9.2 Message Filtering

Only responds to messages with **both**:
- `action === 'parse_html'` or `action === 'ping'`
- `target === 'offscreen'`

All other messages return `false` (not handled).

---

## 10. Data Flow

```mermaid
sequenceDiagram
    participant SW as email-scraper-v2.js
    participant OFF as offscreen/parser.js
    
    SW->>SW: fetch(website)
    SW->>OFF: sendMessage({action: 'parse_html', target: 'offscreen', payload: {html, url}})
    
    OFF->>OFF: domParser.parseFromString(html)
    OFF->>OFF: extractEmails() with cleaning pipeline
    OFF->>OFF: extractSocialLinks()
    OFF->>OFF: findContactForm()
    OFF->>OFF: extractContactLinks()
    OFF->>OFF: extractItalianTaxCodes()
    
    OFF-->>SW: {success: true, emails: [...], socialLinks: {...}, ...}
    
    SW->>SW: Process results, save to DB
```

---

## 11. Identified Issues

### 11.1 HIGH Severity

| ID | Issue | Impact |
|----|-------|--------|
| OFF-001 | EMAIL_BLACKLIST duplicated from lib/config.js | Manual sync required - risk of drift |

### 11.2 MEDIUM Severity

| ID | Issue | Impact |
|----|-------|--------|
| OFF-002 | Valid TLDs hardcoded (not from CONFIG) | Inconsistent with EmailExtractor.js |
| OFF-003 | Logger has no log level filtering | Debug spam in production |
| OFF-004 | No validation of incoming HTML size | Memory risk with large pages |

### 11.3 LOW Severity

| ID | Issue | Impact |
|----|-------|--------|
| OFF-005 | Social CONFIG duplicated from lib/config.js | Minor sync burden |
| OFF-006 | No metrics/timing for parsing performance | Limited observability |

---

## 12. Sync Requirements

> [!IMPORTANT]
> **BLOCK-M1**: These items must be kept in sync:

| Offscreen (parser.js) | Canonical Source (lib/config.js) |
|-----------------------|----------------------------------|
| `EMAIL_BLACKLIST` | `CONFIG.extraction.email.blacklist` |
| `VALID_TLDS` | `CONFIG.extraction.email.validTLDs` |
| Social platforms | `CONFIG.extraction.social.platforms` |

**Last synced**: 2024-12-17 (per comment in parser.js)

---

## 13. Summary

The Offscreen layer provides:

✅ **Strengths**:
- Isolated DOM parsing (can't affect page)
- Comprehensive email cleaning pipeline (7+ steps)
- Multi-extension TLD fix prevents truncation
- Italian B2B tax code extraction
- Multiple social link capture (BLOCK-9)
- Singleton DOMParser for performance
- Clear message filtering by target

⚠️ **Areas for Improvement**:
- Centralize EMAIL_BLACKLIST to avoid duplication
- Add HTML size validation before parsing
- Add log level filtering
- Consider exposing parsing metrics
- Document sync requirements in code comments (partially done)

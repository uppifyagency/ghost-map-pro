# 🔒 Offscreen Layer - Atomic (x50) Deep Analysis

## Executive Summary

This document provides an atomic-level (x50) analysis of the Offscreen Document layer (~590 lines total) that handles HTML parsing in an isolated context. Offscreen documents are a Manifest V3 feature that allows DOM manipulation without a visible window.

| File | Lines | Primary Purpose |
|------|-------|-----------------|
| [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) | 430 | Standalone HTML parser with message handling |
| [index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html) | 11 | Minimal HTML loader |
| [offscreen-manager.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js) | 149 | Document lifecycle management |

**Key Design Decision**: [parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js) is **completely standalone** with all dependencies inlined. This is a deliberate choice (FIX-004) to avoid ES6 module loading issues that could prevent the message listener from registering.

---

## 1. Architecture Overview

```mermaid
graph TB
    subgraph "Background Service Worker"
        SW[Service Worker]
        OM[offscreen-manager.js]
    end
    
    subgraph "Offscreen Document"
        HTML[index.html]
        Parser[parser.js]
        DOM[DOMParser API]
    end
    
    SW -->|"setupOffscreenDocument()"| OM
    OM -->|"chrome.offscreen.createDocument()"| HTML
    HTML -->|"<script src>"| Parser
    SW -->|"sendMessage({action: 'parse_html'})"| Parser
    Parser -->|"sendResponse({emails, ...})"| SW
    Parser --> DOM
```

---

## 2. Offscreen Manager ([offscreen-manager.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js)) - 149 Lines

### 2.1 Purpose

Manages the lifecycle of the offscreen document with robust race condition prevention.

### 2.2 State Variables

```javascript
let offscreenCreating = null;  // Promise lock for atomic creation
```

### 2.3 Functions

| Function | Lines | Purpose |
|----------|-------|---------|
| [setupOffscreenDocument()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js#1247-1253) | 21-82 | Create offscreen with atomic lock pattern |
| [ensureOffscreenReady()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/index.js#1254-1260) | 84-119 | Ping until offscreen responds |
| [closeOffscreenDocument()](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/background/offscreen-manager.js#121-143) | 121-142 | Graceful cleanup |

### 2.4 Atomic Lock Pattern (FIX-001)

```mermaid
sequenceDiagram
    participant Caller1
    participant Caller2
    participant Manager
    participant Chrome
    
    Caller1->>Manager: setupOffscreenDocument()
    Note over Manager: offscreenCreating = new Promise
    Caller2->>Manager: setupOffscreenDocument()
    Note over Manager: await offscreenCreating (blocked)
    Manager->>Chrome: getContexts()
    Chrome-->>Manager: [] (no document)
    Manager->>Chrome: createDocument()
    Chrome-->>Manager: success
    Manager->>Manager: ensureOffscreenReady()
    Note over Manager: offscreenCreating = null
    Manager-->>Caller1: resolved
    Manager-->>Caller2: resolved (reuses existing)
```

**Key Fix**: Context check is performed **inside** the lock to prevent race where two calls both pass pre-lock check.

### 2.5 ensureOffscreenReady() Details

```javascript
// Ping loop with verified source
const maxAttempts = 50;  // 10 seconds total
const delay = 200;       // ms

// BUG-001 FIX: Verify response.source === 'offscreen'
// Prevents content script from accidentally responding
```

---

## 3. HTML Loader ([index.html](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/index.html)) - 11 Lines

```html
<!DOCTYPE html>
<html>
  <head>
    <title>Ghost Map Parser</title>
    <script src="parser.js"></script>
  </head>
  <body>
    <div id="target"></div>
  </body>
</html>
```

**Note**: Uses standard script tag (not `type="module"`) because parser.js is standalone.

---

## 4. Parser ([parser.js](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen/parser.js)) - 430 Lines

### 4.1 Inlined Dependencies

| Dependency | Lines | Reason for Inlining |
|------------|-------|---------------------|
| `logger` | 16-21 | Console wrapper |
| `CONFIG` | 26-38 | Social platform URLs only |
| `EMAIL_BLACKLIST` | 43-73 | Full blacklist (FIX-003) |
| `VALID_TLDS` | 77 | TLD validation list |

**FIX-004**: All dependencies inlined to ensure message listener registers immediately without module loading delays.

### 4.2 Message Handling (Lines 82-126)

```mermaid
flowchart TD
    Msg[Message Received] --> Check{action + target?}
    Check -->|"parse_html + offscreen"| Parse[Async parseHTML]
    Check -->|"ping + offscreen"| Pong[Sync: {status: 'alive'}]
    Check -->|Other| Ignore[return false]
    
    Parse --> Response[sendResponse with<br/>emails, socialLinks, etc.]
```

#### Message Types

| Action | Target | Handler | Response |
|--------|--------|---------|----------|
| `parse_html` | [offscreen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen) | Async parseHTML | `{success, data, emails, source, requestId}` |
| [ping](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js#356-376) | [offscreen](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/offscreen) | Sync pong | `{status: 'alive', timestamp, source}` |

**Critical**: `target === 'offscreen'` check prevents other contexts from handling these messages.

### 4.3 Main Parsing Pipeline

```javascript
function parseHTML(html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    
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

### 4.4 Email Extraction (Lines 187-270)

```mermaid
flowchart TD
    Start[Get textContent] --> Deobfuscate["Replace [at]/[dot]"]
    Deobfuscate --> Mailto[Add mailto: links]
    Mailto --> Regex[Match emailRegex]
    Regex --> Clean[Clean each match]
    
    subgraph "Cleaning Pipeline"
        Clean --> Unicode[Remove u003e prefix]
        Unicode --> URLSpace[Remove %20 prefix]
        URLSpace --> Phone[Remove phone prefixes]
        Phone --> Labels[Remove text labels]
        Labels --> Dots[Remove leading dots]
        Dots --> MultiExt[Extract valid email from garbage]
        MultiExt --> TLD[cleanTLD for edge cases]
    end
    
    TLD --> Validate{Validation}
    Validate -->|Pass| Add[Add to Set]
    Validate -->|Fail| Skip[Skip]
    Add --> Return[Return Array]
```

#### Email Validation Filters

| Filter | What it catches |
|--------|----------------|
| Image files | `.png`, `.jpg`, `.gif` |
| Short local | length ≤ 1 |
| Numeric local | `/^\d+$/` |
| www. domain | `domain.startsWith('www.')` |
| Blacklist | EMAIL_BLACKLIST domains |

### 4.5 TLD Cleaning (Lines 163-185)

**Critical Fix**: VALID_TLDS sorted by length DESC to prevent `.com` → `.co` truncation.

```javascript
VALID_TLDS = ['info', 'name', 'mobi', ..., 'com', ..., 'co', ...]
// 'com' comes before 'co' so 'something.com' won't become 'something.co'
```

**Algorithm**:
1. If TLD is valid, return email unchanged
2. If TLD starts with valid TLD + garbage, truncate garbage
3. Example: `info@example.combuttonclick` → `info@example.com`

### 4.6 Multi-Extension Cleanup (Lines 228-235)

**FIX-007**: Process BEFORE cleanTLD to handle over-captures.

```javascript
// Regex captures up to valid TLD, discards rest
const multiExtMatch = clean.match(/^(.+@[...]+\.(?:info|...|com|...|co))(?:[^a-zA-Z].*)?$/i);
```

**Example**: `info@domain.comContattaci` → `info@domain.com`

### 4.7 Social Links Extraction (Lines 272-297)

Extracts first link for each platform:
- Facebook (`facebook.com`)
- Instagram (`instagram.com`)
- Twitter/X (`twitter.com`, `x.com`)
- LinkedIn (`linkedin.com`)
- YouTube (`youtube.com`)

### 4.8 Contact Form Detection (Lines 299-329)

```javascript
// Keywords in form text/action/id/class
contactKeywords = ['contact', 'email', 'message', 'inquiry', 'touch']

// Must also have email input
form.querySelector('input[type="email"], input[name*="email"]')
```

**Returns**: `{found: true, action, method}` or `{found: false}`

### 4.9 Contact Links Extraction (Lines 331-374)

Multi-language contact page keywords:

| Language | Keywords |
|----------|----------|
| English | contact, about, touch, support, team, help |
| Italian | contatti, contatto, chi siamo, scrivici |
| Spanish | contacto, nosotros, quienes |
| French | propos, histoire, equipe |
| German | kontakt, uber, impressum |

**Filter**: Only internal links (same hostname or subdomain).

### 4.10 Italian Tax Codes (Lines 376-424)

#### P.IVA (Partita IVA) - Lines 380-385

```javascript
const PARTITA_IVA_PATTERNS = [
    /(?:P\.?\s*IVA|Partita\s*IVA|VAT...)[:\s]*(?:IT)?\s*(\d{11})\b/gi,
    /\bIT\s*(\d{11})\b/g,
    /(?:Numero\s*IVA|N\.?\s*IVA)[:\s]*(\d{11})\b/gi,
    /\bPI[:\s]+(\d{11})\b/gi
];
```

**Validation**: Must be exactly 11 digits.

#### Codice Fiscale - Line 387

```javascript
// Format: 6 letters + 2 digits + 1 letter + 2 digits + 1 letter + 3 digits + 1 letter
/(?:C\.?\s*F\.?|Codice\s*Fiscale)[:\s]*([A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z])\b/gi
```

**Sources checked**: Body text + meta tag contents.

---

## 5. Email Blacklist (Complete)

| Category | Domains |
|----------|---------|
| **Wix/Tracking** | wixpress.com, sentry.io, wix.com, editorx.com |
| **Form Services** | jotform.com, mailchimp.com, hubspot.com, sendgrid.net |
| **Italian Placeholders** | esempio.it, ilmiosito.com, tuosito.it, miosito.it |
| **English Placeholders** | example.com, test.com, domain.com, mysite.com |

**FIX-006**: Added `.co` variants to catch truncated TLDs.

---

## 6. Data Flow

```mermaid
sequenceDiagram
    participant SW as Service Worker
    participant OM as offscreen-manager
    participant OS as Offscreen Document
    participant DOM as DOMParser
    
    SW->>OM: setupOffscreenDocument()
    OM->>Chrome: createDocument()
    Chrome-->>OS: Load index.html + parser.js
    OM->>OS: ping
    OS-->>OM: {status: 'alive', source: 'offscreen'}
    OM-->>SW: Ready
    
    SW->>OS: {action: 'parse_html', html, url}
    OS->>DOM: parseFromString(html)
    OS->>OS: extractEmails()
    OS->>OS: extractSocialLinks()
    OS->>OS: extractItalianTaxCodes()
    OS-->>SW: {emails, socialLinks, italianTaxCodes, ...}
```

---

## 7. Return Value Structure

```javascript
{
    success: true,
    data: {
        url: string,
        emails: string[],
        socialLinks: {
            facebook: string | null,
            instagram: string | null,
            twitter: string | null,
            linkedin: string | null,
            youtube: string | null
        },
        contactForm: { found: boolean, action?: string, method?: string },
        contactLinks: string[],
        italianTaxCodes: {
            partitaIva: string | null,
            codiceFiscale: string | null
        },
        title: string
    },
    emails: string[],  // Duplicate for convenience
    source: 'offscreen',
    requestId: string | null
}
```

---

## 8. Identified Issues

### 8.1 HIGH Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| OS-001 | parser.js | EMAIL_BLACKLIST is duplicated from lib/config.js | Maintenance burden - changes must be synced |

### 8.2 MEDIUM Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| OS-002 | parser.js | Line 134: DOMParser created per call | Minor performance - could be singleton |
| OS-003 | offscreen-manager.js | 50 attempts × 200ms = 10s max wait | Long timeout may delay error reporting |
| OS-004 | parser.js | socialLinks extraction returns first match only | Could miss profile links, only gets generic links |

### 8.3 LOW Severity

| ID | File | Issue | Impact |
|----|------|-------|--------|
| OS-005 | parser.js | Uses console.log via inline logger | Inconsistent with lib/utils.js logger |
| OS-006 | index.html | Target div `<div id="target">` is unused | Dead code |

---

## 9. Security Considerations

### 9.1 Message Filtering

```javascript
// Line 84: Strict target check
if (message.action === 'parse_html' && message.target === 'offscreen')
```

**Prevents**: Content scripts or other contexts from handling parse_html messages.

### 9.2 BUG-001 FIX: Source Verification

```javascript
// offscreen-manager.js:105
if (response?.source === 'offscreen')
```

**Prevents**: Race condition where content script responds to ping before offscreen.

### 9.3 Input Sanitization

- Email extraction uses regex with length limits
- Local part validation (not empty, not numeric)
- Domain validation (not starting with www.)
- Blacklist filtering

---

## 10. Why Standalone?

**FIX-004 Context**: ES6 module loading in offscreen documents can be delayed or fail, which would prevent the message listener from registering. By inlining all dependencies:

1. ✅ Message listener registers synchronously on script load
2. ✅ No import failures possible
3. ✅ Guaranteed responsive to [ping](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ui/sidepanel.js#356-376) messages
4. ⚠️ Trade-off: Code duplication with lib/config.js

---

## 11. Summary

The Offscreen layer provides isolated HTML parsing capabilities:

✅ **Strengths**:
- Atomic lock pattern prevents race conditions in document creation
- Standalone parser ensures reliable message handling
- Comprehensive email cleaning pipeline with TLD fixes
- Multi-language contact link detection
- Italian B2B support (P.IVA, Codice Fiscale)
- Source verification prevents context confusion

⚠️ **Areas for Improvement**:
- Consolidate EMAIL_BLACKLIST with lib/config.js (via build step)
- Consider caching DOMParser instance
- Reduce ping timeout for faster failure detection
- Extract all social profile links, not just first

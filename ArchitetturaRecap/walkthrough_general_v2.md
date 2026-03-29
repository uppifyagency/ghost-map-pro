# Ghost Map Pro v9.0.1 - Master Walkthrough v2

> **Analysis Type:** System-Wide Architecture Overview - Round 2  
> **Date:** December 16, 2025  
> **Total Scope:** 49 files, ~21,300+ lines  
> **Version:** 9.0.1

---

## 📊 Architecture Summary

Ghost Map Pro is a Chrome extension for automated B2B data collection from Google Maps Business listings, featuring:

- **Turbo Area Search:** Multi-window parallel scraping with hexagonal grid coverage
- **Email Extraction:** Queue-based with anti-detection and fallback mechanisms
- **Italian B2B Support:** P.IVA (VAT) and Codice Fiscale extraction
- **Crawlee-Inspired:** SessionPool, Statistics, AutoScaler patterns

---

## 🗂️ Layer Overview

```mermaid
graph TB
    subgraph "UI Layer"
        UI["11 files | ~4,800 lines"]
    end
    
    subgraph "Background Layer"
        BG["10 files | ~8,565 lines"]
    end
    
    subgraph "Shared Libraries"
        LIB["22 files | ~6,700 lines"]
    end
    
    subgraph "Content Scripts"
        CS["4 files | ~817 lines"]
    end
    
    subgraph "Offscreen"
        OFF["2 files | ~450 lines"]
    end
    
    UI <-->|chrome.runtime.sendMessage| BG
    BG --> LIB
    BG <-->|sendMessage| CS
    BG <-->|parse_html| OFF
    CS --> LIB
```

---

## 📁 Layer Analysis Documents

| Layer | Document | Files | Lines | Key Components |
|-------|----------|-------|-------|----------------|
| Background | [background_layer_analysis_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/background_layer_analysis_v2.md) | 10 | ~8,565 | SW, Router, Area Search, Email Scraper, Job Queue |
| Libraries | [shared_libraries_analysis_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/shared_libraries_analysis_v2.md) | 22 | ~6,700 | DB, SessionPool, Statistics, FingerprintGenerator |
| UI | [ui_layer_analysis_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/ui_layer_analysis_v2.md) | 11 | ~4,800 | Sidepanel, Modals, Animations |
| Content | [content_scripts_analysis_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/content_scripts_analysis_v2.md) | 4 | ~817 | DOM Observer, Message Handling |
| Offscreen | [offscreen_layer_analysis_v2.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/offscreen_layer_analysis_v2.md) | 2 | ~450 | Standalone HTML Parser |

---

## 🔑 Core Data Flows

### 1. Business Discovery Flow

```mermaid
sequenceDiagram
    participant GMB as Google Maps
    participant CS as Content Script
    participant BG as Background
    participant DB as IndexedDB
    
    GMB->>CS: DOM mutation (new listing)
    CS->>CS: DOMObserver.extractBusinessData()
    CS->>BG: {action: 'business_found', payload}
    BG->>DB: db.saveBusiness()
    BG-->>CS: {success: true}
```

### 2. Email Extraction Flow

```mermaid
sequenceDiagram
    participant UI as Sidepanel
    participant BG as Background
    participant OFF as Offscreen
    participant TAB as Tab Fallback
    
    UI->>BG: {action: 'start_email_scraping'}
    BG->>BG: JobQueue.add(emailJob)
    
    loop For each business
        BG->>BG: fetch(website) with fingerprint
        alt Success
            BG->>OFF: {action: 'parse_html', target: 'offscreen'}
            OFF-->>BG: {emails, socialLinks}
        else Blocked/JS Required
            BG->>TAB: scrapeWithTab()
            TAB-->>BG: {emails, socialLinks}
        end
        BG->>BG: db.updateBusiness()
    end
```

### 3. Turbo Area Search Flow

```mermaid
sequenceDiagram
    participant UI as Area Modal
    participant BG as Background
    participant W1 as Window 1
    participant W2 as Window 2
    
    UI->>BG: {action: 'start_turbo_area_search', config}
    BG->>BG: generateHexagonalGrid()
    
    par Parallel Windows
        BG->>W1: Create + navigate to grid[0]
        BG->>W2: Create + navigate to grid[1]
    end
    
    loop Each Grid Point
        W1->>W1: NSA Scroll Engine (inject)
        W1-->>BG: force_collect_all results
        BG->>BG: Process next grid point
    end
```

---

## 🛡️ Anti-Detection Stack

| Layer | Component | Purpose |
|-------|-----------|---------|
| 1 | **SessionPool** | Session rotation, domain blocking |
| 2 | **FingerprintGenerator** | Coherent browser headers |
| 3 | **HumanBehavior** | Gaussian delays, jitter |
| 4 | **CircuitBreaker** | Domain-level cooldowns |
| 5 | **CaptchaDetector** | Cloudflare/CAPTCHA detection |

---

## 📊 Issues Summary (All Layers)

### By Severity

| Severity | Count | Examples |
|----------|-------|----------|
| 🔴 HIGH | 0 | None identified in v2 |
| 🟡 MEDIUM | 10 | Duplicate email blacklists, hardcoded TLDs |
| 🟢 LOW | 15 | Console logs, inline styles, unused code |

### Key Issues

| ID | Layer | Description |
|----|-------|-------------|
| BG-V2-001 | Background | Email blacklist duplicated across files |
| BG-V2-002 | Background | normalizePhone duplicated |
| EE-V2-001 | Libraries | Hardcoded TLD list |
| DB-V2-001 | Libraries | No migration rollback |
| SP-V2-001 | UI | Large sidepanel.js file |

---

## 🏆 Key Strengths

1. **Crawlee Patterns:** SessionPool, Statistics, AutoScaler from proven library
2. **Queue Persistence:** Jobs survive service worker restarts
3. **Fallback Chain:** Tab fallback for JS-rendered/blocked sites
4. **Memory Safety:** LRU caches, periodic cleanup
5. **Italian B2B:** P.IVA and Codice Fiscale extraction
6. **XSS Prevention:** escapeHtml throughout UI layer
7. **Phase-Based UX:** Clear 4-phase workflow

---

## 📈 Metrics Summary

| Metric | Value |
|--------|-------|
| **Total Files** | 49 |
| **Total Lines** | ~21,300+ |
| **Total Functions** | ~600 |
| **Singleton Services** | 4 |
| **Message Actions** | 30+ |
| **Browser Profiles** | 8 |
| **Email Blacklist** | 30+ domains |
| **Anti-Detection Layers** | 5 |

---

## 📂 Previous Analysis Documents

For reference, v1 analysis documents are also available:
- [background_layer_analysis.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/background_layer_analysis.md)
- [shared_libraries_analysis.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/shared_libraries_analysis.md)
- [walkthrough_general.md](file:///Users/vladvrinceanu/Desktop/ARKE%20SITO/Scraper%20funzionanti/NUOVA%20UI/ghost_map_pro%20Final%207dic%20JS_PIVA/ArchitetturaRecap/walkthrough_general.md)

---

*Master walkthrough completed: December 16, 2025*

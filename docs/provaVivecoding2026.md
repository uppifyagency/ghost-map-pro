# 🔬 GHOST MAP PRO — Sub-Atomic Architecture Blueprint
### Version 9.0.1 | Manifest V3 | NSA-Grade Analysis
---

> **Documento di analisi architetturale completa.** Ogni modulo, processo, flusso dati e meccanismo di sicurezza è documentato a livello sub-atomico.

---

## 📋 INDICE

1. [Missione e Visione](#1-missione)
2. [Stack Tecnologico](#2-stack)
3. [Mappa dei File](#3-file-map)
4. [Architettura a Livelli](#4-livelli)
5. [LAYER 1: Manifest & Permessi](#5-manifest)
6. [LAYER 2: Background Service Worker](#6-background)
7. [LAYER 3: Job Queue Engine](#7-jobqueue)
8. [LAYER 4: Email Scraper v2](#8-email-scraper)
9. [LAYER 5: Area Search (Turbo v3)](#9-area-search)
10. [LAYER 6: Tab Scraper Fallback](#10-tab-fallback)
11. [LAYER 7: Website Extractor](#11-website-extractor)
12. [LAYER 8: Offscreen Document & Parser](#12-offscreen)
13. [LAYER 9: Content Scripts & DOM Observer](#13-content)
14. [LAYER 10: UI Side Panel](#14-ui)
15. [LAYER 11: Librerie Core (24 moduli)](#15-lib)
16. [LAYER 12: Database & Persistenza](#16-database)
17. [LAYER 13: Sicurezza](#17-sicurezza)
18. [LAYER 14: Protocollo Messaggi](#18-messaggi)
19. [LAYER 15: Flussi Operativi End-to-End](#19-flussi)
20. [Diagramma Dipendenze](#20-dipendenze)

---

## 1. MISSIONE {#1-missione}

Ghost Map Pro è un'estensione Chrome di **scraping intelligente** per Google Maps, progettata per:

- **Scoprire** attività commerciali navigando Google Maps (Phase 1)
- **Estrarre** email, social, P.IVA, C.F. dai siti web (Phase 2)
- **Esportare** dati in CSV/Markdown (Phase 3)

**Principi fondamentali:**
- 🔒 Sicurezza NSA-grade (isolamento contesti, validazione input, zero `innerHTML`)
- 🧩 Modularità estrema (24 librerie specializzate)
- 🤖 Anti-detection (delay gaussiani, fingerprint rotation, humanization)
- ⚡ Performance adattiva (AutoScaler, circuit breaker, session pool)

---

## 2. STACK TECNOLOGICO {#2-stack}

| Componente | Tecnologia |
|---|---|
| Runtime | Chrome Extension Manifest V3 |
| Background | Service Worker (ES Modules) |
| Storage | IndexedDB (singleton + migrations) |
| Parsing HTML | Offscreen Document API |
| UI | Side Panel API (CSS custom) |
| Content | Content Scripts con MutationObserver |
| Concurrency | Mutex, Promise.race, TimerRegistry |

---

## 3. MAPPA DEI FILE {#3-file-map}

```
ghost_map_pro/
├── manifest.json                    # Configurazione estensione (63 righe)
├── background/
│   ├── sw.js                        # Entry point service worker (3 righe)
│   ├── index.js                     # Core orchestrator (1947 righe)
│   ├── jobQueue.js                  # Motore coda lavori (1102 righe)
│   ├── email-scraper-v2.js          # Scraper email avanzato (1878 righe)
│   ├── area-search.js               # Turbo Area Search v3 (2384 righe)
│   ├── TabScraperFallback.js        # Fallback tab-based (901 righe)
│   ├── website-extractor.js         # Estrattore siti GMB (412 righe)
│   ├── data-exporter.js             # Export CSV/MD (265 righe)
│   ├── offscreen-manager.js         # Gestione offscreen doc (200 righe)
│   └── PerformanceMonitor.js        # Metriche performance (77 righe)
├── content/
│   └── gmb/
│       ├── index.js                 # Content script loader
│       └── observer.js              # DOM Observer (533 righe)
├── offscreen/
│   ├── offscreen.html               # Template pagina offscreen
│   └── parser.js                    # Parser HTML standalone
├── ui/
│   ├── sidepanel.html               # Layout UI
│   ├── sidepanel.js                 # Logica UI (1921 righe)
│   └── sidepanel.css                # Stili
├── lib/                             # 24 moduli libreria
│   ├── config.js                    # Configurazione centralizzata (359 righe)
│   ├── db.js                        # Database layer (1247 righe)
│   ├── utils.js                     # Utility generiche
│   ├── AutoScaler.js                # Scaling dinamico concorrenza
│   ├── CircuitBreaker.js            # Circuit breaker pattern
│   ├── SessionPool.js               # Pool sessioni anti-detection
│   ├── Statistics.js                # Statistiche runtime
│   ├── SystemMonitor.js             # Monitor risorse sistema
│   ├── SelectorEngine.js            # Motore selettori CSS
│   ├── NavigationHooks.js           # Hook navigazione
│   ├── RequestContext.js            # Contesto richieste
│   ├── TimerRegistry.js             # Registry timer con cleanup
│   ├── mutex.js                     # Mutual exclusion lock
│   ├── phone-normalizer.js          # Normalizzazione telefoni
│   ├── urlNormalizer.js             # Normalizzazione URL
│   ├── geo-grid.js                  # Generazione griglia geografica
│   ├── SitemapDiscovery.js          # Scoperta sitemap
│   ├── RobotsCompliance.js          # Rispetto robots.txt
│   ├── FingerprintGenerator.js      # Generazione fingerprint
│   ├── EmailExtractor.js            # Estrazione email
│   ├── EmailValidator.js            # Validazione email
│   ├── ExportAPI.js                 # API esportazione
│   ├── ServiceContainer.js          # Dependency injection
│   └── TurboStateMachine.js         # State machine Turbo mode
└── docs/
    └── provaVivecoding2026.md       # Questo documento
```

---

## 4. ARCHITETTURA A LIVELLI {#4-livelli}

```
┌─────────────────────────────────────────────────────────┐
│                    UI SIDE PANEL                         │
│              (sidepanel.js — 1921 righe)                 │
│    Phase 1: Discovery │ Phase 2: Extract │ Phase 3: Export│
└───────────────────────┬─────────────────────────────────┘
                        │ chrome.runtime.sendMessage
┌───────────────────────▼─────────────────────────────────┐
│              BACKGROUND SERVICE WORKER                   │
│                (index.js — 1947 righe)                   │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌────────────┐ │
│  │ JobQueue │ │EmailScrpr│ │AreaSearch│ │TabFallback │ │
│  │ 1102 loc │ │ 1878 loc │ │ 2384 loc │ │  901 loc   │ │
│  └──────────┘ └──────────┘ └──────────┘ └────────────┘ │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐                │
│  │WebExtract│ │Exporter  │ │Offscreen │                │
│  │  412 loc │ │  265 loc │ │Manager   │                │
│  └──────────┘ └──────────┘ └──────────┘                │
└───────────────────────┬─────────────────────────────────┘
                        │ imports
┌───────────────────────▼─────────────────────────────────┐
│                   LIB LAYER (24 moduli)                  │
│  config │ db │ utils │ AutoScaler │ CircuitBreaker │ ... │
└───────────────────────┬─────────────────────────────────┘
                        │
┌───────────────────────▼─────────────────────────────────┐
│    CONTENT SCRIPTS          │    OFFSCREEN DOCUMENT      │
│  (observer.js — 533 loc)    │  (parser.js — standalone)  │
│  MutationObserver + LRU     │  HTML parsing isolato      │
└─────────────────────────────┴───────────────────────────┘
```

---

## 5. LAYER 1: MANIFEST & PERMESSI {#5-manifest}

**File:** `manifest.json` (63 righe)

### Configurazione Core
| Campo | Valore | Scopo |
|---|---|---|
| `manifest_version` | `3` | Formato più sicuro e moderno |
| `name` | `"Ghost Map Pro"` | Nome estensione |
| `version` | `"9.0.1"` | Versione corrente |

### Permessi Richiesti
| Permesso | Motivazione |
|---|---|
| `activeTab` | Accesso tab attiva per content script injection |
| `scripting` | Injection script in tab (TabFallback, WebsiteExtractor) |
| `storage` | Persistenza configurazione e sessioni |
| `offscreen` | Creazione documento offscreen per parsing HTML |
| `sidePanel` | Apertura pannello laterale UI |
| `tabs` | Gestione tab per scraping parallelo |
| `alarms` | Timer periodici (cleanup, stats) |

### Host Permissions
```json
"host_permissions": [
    "https://www.google.com/maps/*",  // Google Maps scraping
    "http://*/*",                       // Fetch siti business (HTTP)
    "https://*/*"                       // Fetch siti business (HTTPS)
]
```

### Content Scripts
- **Match:** `https://www.google.com/maps/*`
- **File:** `content/gmb/loader.js` → carica `observer.js`
- **Run at:** `document_idle`

---

## 6. LAYER 2: BACKGROUND SERVICE WORKER {#6-background}

**File:** `background/index.js` (1947 righe)
**Entry:** `background/sw.js` → `import './index.js'`

### 6.1 Ruolo

Il Service Worker è il **cervello centrale** dell'estensione. Gestisce:
- Routing messaggi (30+ azioni)
- Orchestrazione scraping multi-fase
- Stato globale dell'applicazione
- Coordinamento tra tutti i moduli

### 6.2 Funzione `handleMessage()` — Router Centrale

La funzione più critica: riceve **ogni** messaggio dall'UI, content scripts e interno.

**Azioni gestite (lista completa):**

| Azione | Sorgente | Descrizione |
|---|---|---|
| `get_stats` | UI | Ritorna statistiche DB + coda |
| `start_monitoring` | UI | Attiva monitoraggio Google Maps |
| `stop_monitoring` | UI | Ferma monitoraggio |
| `new_businesses` | Content | Riceve nuovi business dal DOM |
| `start_email_extraction` | UI | Avvia Phase 2 scraping email |
| `stop_email_extraction` | UI | Ferma estrazione email |
| `export_data` | UI | Genera CSV |
| `export_emails_markdown` | UI | Genera Markdown |
| `factory_reset` | UI | Cancella tutti i dati |
| `start_area_search` | UI | Avvia Turbo Area Search v3 |
| `stop_area_search` | UI | Ferma ricerca area |
| `start_website_extraction` | UI | Avvia estrazione siti web |
| `retry_failed` | UI | Ritenta business falliti |
| `import_urls` | UI | Importa URL Google Maps |
| `get_queue_status` | UI | Stato coda JobQueue |
| `ping` | Offscreen | Heartbeat offscreen document |

### 6.3 Pattern di Sicurezza nel Router

```javascript
// 1. TIMEOUT GUARD su ogni azione
const HANDLER_TIMEOUT = 30000;
const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('Handler timeout')), HANDLER_TIMEOUT)
);
const result = await Promise.race([actualHandler(), timeoutPromise]);

// 2. TRY-CATCH globale con logging strutturato
// 3. Validazione action prima di eseguire
// 4. Rate limiting implicito via JobQueue
```

### 6.4 Stato Globale

```javascript
let isMonitoring = false;        // Phase 1 attiva
let isExtractingEmails = false;  // Phase 2 attiva
let isAreaSearching = false;     // Turbo mode attivo
let isExtracting = false;        // Website extraction attiva
```

---

## 7. LAYER 3: JOB QUEUE ENGINE {#7-jobqueue}

**File:** `background/jobQueue.js` (1102 righe)

### 7.1 Architettura

Il JobQueue è un **motore di esecuzione asincrono** con:
- Priorità per dominio
- Concorrenza adattiva (AutoScaler)
- Retry con backoff esponenziale
- Delay gaussiani per humanization
- Circuit breaker integration
- Burst limiting

### 7.2 Ciclo di Vita di un Job

```
   ┌──────────┐
   │  add()   │ → Assegna ID, priorità, dominio
   └────┬─────┘
        ▼
   ┌──────────────┐
   │ _processQueue│ → Loop con mutex lock
   └────┬─────────┘
        ▼
   ┌──────────────────┐
   │ Gaussian Delay   │ → meanDelay ± jitter (distribuzione normale)
   └────┬─────────────┘
        ▼
   ┌──────────────────┐
   │ Circuit Check    │ → isCircuitOpen(domain)?
   └────┬──────┬──────┘
        │      │ OPEN → skip, schedule retry
        ▼      ▼
   ┌──────────────────┐
   │ Burst Check      │ → burstCount < burstLimit?
   └────┬──────┬──────┘
        │      │ EXCEEDED → cooldown
        ▼      ▼
   ┌──────────────────┐
   │ Execute Job      │ → job.fn() con timeout
   └────┬──────┬──────┘
        │      │
     SUCCESS  FAILURE
        │      │
        ▼      ▼
   ┌─────┐ ┌──────────────┐
   │Done │ │calculateBackoff│ → retry con exponential backoff + jitter
   └─────┘ └──────────────┘
```

### 7.3 Delay Gaussiano (Sub-Atomic)

```javascript
_gaussianRandom() {
    // Box-Muller transform per distribuzione normale
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

getNextDelay() {
    const gaussian = this._gaussianRandom();
    const delay = this.meanDelay + gaussian * this.stdDev;
    // Clamp: [GAUSSIAN_MIN_DELAY, GAUSSIAN_MAX_DELAY] = [2000, 20000]
    return Math.max(CONFIG.limits.GAUSSIAN_MIN_DELAY,
                    Math.min(CONFIG.limits.GAUSSIAN_MAX_DELAY, delay));
}
```

### 7.4 Backoff Esponenziale

```javascript
calculateBackoff(retryCount) {
    const base = CONFIG.rateLimits.emailScraping.retryDelayBase; // 2000ms
    const delay = base * Math.pow(2, retryCount);                // 2s, 4s, 8s, 16s...
    const jitter = Math.random() * delay * 0.5;                  // ±50% randomizzazione
    return Math.min(delay + jitter, 60000);                       // Cap a 60s
}
```

### 7.5 Domain Rate Limiting

```javascript
// Ogni dominio ha budget limitato:
// - DOMAIN_RETRY_BUDGET: 10 tentativi
// - DOMAIN_RETRY_WINDOW_MS: 3600000ms (1 ora)
// Superato il budget → dominio in blacklist temporanea
```

---

## 8. LAYER 4: EMAIL SCRAPER V2 {#8-email-scraper}

**File:** `background/email-scraper-v2.js` (1878 righe)

### 8.1 Pipeline di Estrazione

```
Business con website
        │
        ▼
┌───────────────────┐
│ Circuit Breaker   │ → Dominio bloccato? Skip.
│ Check             │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Session Pool      │ → Seleziona sessione con fingerprint
│ Selection         │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Robots.txt        │ → Controlla /robots.txt
│ Compliance        │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Page Priority     │ → Homepage → Contact → About → Other
│ (Language-aware)  │   Rilevamento lingua per /contatti, /kontakt, /contacto
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Fetch + Parse     │ → fetch() → Offscreen parser → Email extraction
│ per ogni pagina   │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Tab Fallback?     │ → Se fetch fallisce → TabScraperFallback
│ (JS-rendered)     │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Confidence Score  │ → Punteggio qualità email (min 45)
│ Validation        │
└────────┬──────────┘
         ▼
   Salvataggio DB
```

### 8.2 Circuit Breaker Adattivo

Il circuit breaker usa **cooldown variabili** basati sul tipo di errore:

| Tipo Errore | Cooldown | Motivo |
|---|---|---|
| `CLOUDFLARE_PROTECTED` | 300s (5 min) | Protezione attiva, inutile riprovare |
| `CAPTCHA` | 600s (10 min) | Richiede tempo per resettare |
| `HTTP_429` | 180s (3 min) | Rate limiting, attesa moderata |
| `HTTP_403` | 120s (2 min) | Accesso negato, potrebbe essere temporaneo |
| `CONNECTION_ERROR` | 60s (1 min) | Problema di rete, probabile recovery |
| Default | 60s (1 min) | Errore generico |

**Stati del Circuit Breaker:**
```
CLOSED → OPEN (dopo N fallimenti consecutivi)
OPEN → HALF-OPEN (dopo cooldown scaduto)
HALF-OPEN → CLOSED (successo) | OPEN (fallimento)
```

### 8.3 Prioritizzazione Pagine Multilingua

```javascript
// Rilevamento lingua automatico per ottimizzare pagine da visitare
const CONTACT_PATTERNS = {
    it: ['/contatti', '/chi-siamo', '/chi-sono'],
    de: ['/kontakt', '/uber-uns', '/impressum'],
    fr: ['/contact', '/a-propos', '/qui-sommes-nous'],
    es: ['/contacto', '/sobre-nosotros', '/quienes-somos'],
    en: ['/contact', '/about', '/about-us']
};

// Ordine: Homepage → Contact (lingua) → About (lingua) → Other
```

### 8.4 Confidence Score Email

Ogni email riceve un punteggio di qualità:

| Criterio | Punteggio |
|---|---|
| Da `mailto:` link | +30 |
| Prefisso business (info@, contact@) | +20 |
| Dominio corrisponde al sito | +25 |
| Provider gratuito (gmail, yahoo) | -10 |
| Pattern sospetto (numeri random) | -15 |
| **Soglia minima:** | **45** |

---

## 9. LAYER 5: AREA SEARCH — TURBO V3 {#9-area-search}

**File:** `background/area-search.js` (2384 righe)

### 9.1 Concetto

Turbo Area Search divide un'area geografica in una **griglia di punti** e apre tab paralleli per cercare business su Google Maps in ciascun punto.

### 9.2 Pipeline

```
Configurazione Area (bounds + keyword)
        │
        ▼
┌───────────────────┐
│ Validazione       │ → Sanitizzazione input, limiti sicurezza
│ & Security        │   maxParallelTabs ≤ 5, maxGridPoints ≤ 500
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Grid Generation   │ → geo-grid.js: divide area in punti equidistanti
│ (geo-grid.js)     │   Calcolo distanza con formula Haversine
└────────┬──────────┘
         ▼
┌───────────────────┐
│ URL Generation    │ → Per ogni punto: google.com/maps/search/{keyword}/@{lat},{lng},{zoom}
└────────┬──────────┘
         ▼
┌───────────────────┐
│ createTabsWithRecovery │ → Popup windows (non tab normali!)
│ (Popup Strategy)       │   Motivo: evitare throttling tab background
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Scroll + Collect  │ → Content script fa scroll + raccoglie business
│ per ogni tab      │   forceCollectAll() bypassa IntersectionObserver
└────────┬──────────┘
         ▼
┌───────────────────┐
│ CAPTCHA Detection │ → Se rilevato → pausa + cleanup tutti i tab
│ & Recovery        │
└────────┬──────────┘
         ▼
┌───────────────────┐
│ Cleanup           │ → Chiudi tutti i popup/tab con timeout safety
│ (cleanupTabs)     │
└────────┬──────────┘
         ▼
   Business salvati in DB
```

### 9.3 Humanization

```javascript
// Delay gaussiano tra operazioni tab
const humanDelay = 2000 + Math.random() * 3000; // 2-5s

// Pausa occasionale (simula utente che si distrae)
if (Math.random() < 0.1) { // 10% di probabilità
    const pause = 5000 + Math.random() * 10000; // 5-15s
    await sleep(pause);
}

// Shuffle ordine batch per evitare pattern sequenziali
shuffleArray(searchUrls);
```

### 9.4 Popup Window Strategy

```javascript
// Ogni tab è creato come POPUP WINDOW, non come tab nel browser
// Motivo: Chrome throttles tab non attivi (background)
// Con popup, ogni "tab" è la sua finestra attiva → no throttling

const popup = await chrome.windows.create({
    url: searchUrl,
    type: 'popup',
    width: 800, height: 600,
    focused: false  // Non rubare focus utente
});
```

---

## 10. LAYER 6: TAB SCRAPER FALLBACK {#10-tab-fallback}

**File:** `background/TabScraperFallback.js` (901 righe)

### 10.1 Quando si Attiva

Il TabFallback interviene quando il fetch-based scraping fallisce per:
- Timeout / Cloudflare / CAPTCHA
- HTTP 403/503/429
- Errori di rete (DNS, SSL, connection refused)
- Siti JavaScript-rendered (HTML vuoto)
- Sessione ritirata

### 10.2 Processo

1. **Controllo Circuit Breaker** → skip se dominio bloccato
2. **Crea tab Chrome** → `chrome.tabs.create({ active: false })`
3. **Attendi caricamento** → listener `onUpdated` + timeout 10s
4. **Verifica error page** → Chrome mostra error page? → Circuit failure
5. **Per ogni pagina prioritaria:**
   - Naviga → attendi JS (2s settle) → inject script estrazione
   - Script estrae: email, social links, P.IVA, C.F.
   - Se email trovate su pagina contatto → early exit
6. **Cleanup tab** → sempre eseguito (try/finally)

### 10.3 Estrazione DOM Iniettata

La funzione `extractEmailsFromDOM()` viene serializzata e iniettata nel tab:

```javascript
// 4 fonti di email:
// 1. Link mailto: (confidenza massima)
// 2. Testo visibile (document.body.innerText)
// 3. Attributi data (data-email, data-mail, input hidden)
// 4. HTML raw per social links

// Pulizia TLD: scan left-to-right, taglia al primo TLD valido
// "altolario@hotmail.comwww.agenziaaltolario.com" → "altolario@hotmail.com"
```

### 10.4 Estrazione Italian Tax Codes (P.IVA / C.F.)

```javascript
// P.IVA: 11 cifre con prefissi multipli
// "P.IVA: IT03372240360" → "03372240360"
// "PI 03372240360" → "03372240360" (formato corto)

// C.F.: 16 caratteri alfanumerici con pattern specifico
// Pattern: [A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]
```

---

## 11. LAYER 7: WEBSITE EXTRACTOR {#11-website-extractor}

**File:** `background/website-extractor.js` (412 righe)

Estrae URL di siti web dalle pagine dettaglio business di Google Maps per i business che non mostrano il sito nella lista (es. hotel).

**Strategia:**
1. Apri tab con URL Google Maps del business
2. Attendi caricamento pagina
3. Inietta script che cerca link al sito web nel DOM
4. Chiudi tab
5. Salva website nel DB

**Concurrency:** MAX 3 tab paralleli per evitare sovraccarico.

---

## 12. LAYER 8: OFFSCREEN DOCUMENT & PARSER {#12-offscreen}

### 12.1 Offscreen Manager

**File:** `background/offscreen-manager.js` (200 righe)

Gestisce il ciclo di vita del documento offscreen:

```javascript
// Creazione con protezione race condition
async function setupOffscreenDocument() {
    // 1. Controlla se esiste già
    // 2. Se no → chrome.offscreen.createDocument()
    // 3. Ping per verificare readiness (max 25 tentativi, 200ms intervallo)
    // 4. Throw se non risponde entro timeout
}
```

### 12.2 Parser HTML (Standalone)

**File:** `offscreen/parser.js`

Il parser è **completamente standalone** (no ES6 imports) perché l'offscreen document ha limitazioni nel caricamento moduli.

**Sicurezza:**
- Limite dimensione HTML: **5MB** max
- Validazione TLD prima di accettare email
- Nessun `eval()` o `innerHTML` con contenuti esterni
- Sandbox isolato dal service worker

**Funzioni principali:**
- `parseHTML(html)` → estrae email, social, P.IVA, C.F.
- Email pattern matching con regex validata
- Deobfuscazione: `[at]` → `@`, `[dot]` → `.`, HTML entities

---

## 13. LAYER 9: CONTENT SCRIPTS & DOM OBSERVER {#13-content}

**File:** `content/gmb/observer.js` (533 righe)

### 13.1 Classe `DOMObserver`

```javascript
class DOMObserver {
    static MAX_PROCESSING_QUEUE_SIZE = 50000;  // Safety limit
    static PENDING_ELEMENT_TIMEOUT = 60000;     // 60s orphan cleanup

    constructor(config, onNewBusiness) {
        this.processedUrls = new LRUCache(10000); // Deduplica
        this.processingQueue = [];
        this.selectorEngine = new SelectorEngine(config);
        this.elementToUrl = new WeakMap();         // No memory leak
        this._pendingElements = new Map();         // Orphan tracking
    }
}
```

### 13.2 Pipeline Osservazione

```
MutationObserver (document.body, childList + subtree)
        │ Nuovo nodo DOM
        ▼
checkForBusinesses(node)
        │ Cerca a[href*="/maps/place/"]
        ▼
IntersectionObserver (viewport check)
        │ Elemento visibile?
        ▼ Sì
addToProcessingQueue(element, url)
        │
        ▼
processQueue() [debounced 500ms]
        │
        ▼
extractBusinessData(element, url)
        │ Container strategy: role=article → jsaction → parent²
        │ SelectorEngine.extractAll(container)
        ▼
onNewBusiness(business) → sendMessage → Background
```

### 13.3 LRU Cache

```javascript
class LRUCache {
    constructor(maxSize = 10000) { this.cache = new Map(); }
    add(key) {
        if (this.cache.has(key)) this.cache.delete(key);
        else if (this.cache.size >= this.maxSize)
            this.cache.delete(this.cache.keys().next().value); // Rimuovi più vecchio
        this.cache.set(key, true);
    }
}
```

### 13.4 Anti-Detection nell'Observer

```javascript
// Margine IntersectionObserver randomizzato: 50-500px
const randomMargin = Math.floor(Math.random() * 450) + 50;
// Threshold randomizzato: 0.05 - 0.15
threshold: 0.05 + Math.random() * 0.1
```

### 13.5 Estrazione Orari (Italian B2B)

Pattern riconosciuti:
- `"Chiuso · Apre mar alle ore 09:30"`
- `"Aperto · Chiude alle ore 19:30"`
- `"Aperto 24 ore"`
- `"Orario: Lun-Ven 9-13 / 15-19"`

---

## 14. LAYER 10: UI SIDE PANEL {#14-ui}

**File:** `ui/sidepanel.js` (1921 righe)

### 14.1 Architettura 3 Fasi

| Phase | Funzione | Elementi UI |
|---|---|---|
| **Phase 1: Discovery** | Monitoraggio Google Maps | Hero counter, activity feed, stats |
| **Phase 2: Extraction** | Scraping email | Progress bar, ETA, success rate, current item |
| **Phase 3: Export** | Esportazione dati | Quality gauge, preview, CSV/MD buttons |

### 14.2 Comunicazione con Background

```javascript
// Timeout protection su ogni messaggio
async function sendMessageWithTimeout(message, timeout = 10000) {
    return Promise.race([
        chrome.runtime.sendMessage(message),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Message timeout')), timeout)
        )
    ]);
}
```

### 14.3 Animazioni e UX

- **Counter animato:** easeOutCubic con `requestAnimationFrame`
- **Milestone celebrations:** confetti a 10, 25, 50, 100, 250, 500, 1000 business
- **Sparkle effects:** su nuove scoperte
- **Smart tips:** suggerimenti contestuali basati sullo stato
- **Quality gauge:** SVG arc con punteggio data quality (email 40%, website 30%, phone 30%)
- **Debounced stats:** aggiornamento ogni 100ms con debounce

### 14.4 Sicurezza UI

```javascript
// SEMPRE textContent, MAI innerHTML con dati utente
element.textContent = business.title;  // ✓ Sicuro
// element.innerHTML = business.title; // ✗ XSS!

// Unica eccezione: activity feed con escapeHtml()
function escapeHtml(str) {
    return str.replace(/[&<>"']/g, c => ({
        '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;'
    })[c]);
}
```

---

## 15. LAYER 11: LIBRERIE CORE (24 MODULI) {#15-lib}

### 15.1 `config.js` (359 righe) — Configurazione Centralizzata

**Ambiente:** Detection automatico dev/prod via `chrome.runtime.getManifest()`

**Sezioni principali:**
- `db`: Nome DB, versione, stores (businesses, jobs, settings)
- `rateLimits`: Delay email scraping (mean 1.2s, jitter 400ms, max concurrent 5)
- `selectors`: Chain di fallback per selettori Google Maps (5 selettori business link)
- `extraction.email`: Pattern regex, priority prefixes (info, contact, hello...), blacklist (36 domini), obfuscation patterns (16 pattern), TLD validi
- `extraction.phone`: Pattern GMB internazionali
- `extraction.social`: Platform URL patterns (Facebook, Instagram, Twitter, LinkedIn, YouTube, TikTok)
- `emailScraping`: Pagine da provare (homepage, /contact, /contatti, /about, /kontakt, /contacto)
- `limits`: Costanti centralizzate (MAX_LOG_ENTRIES: 200, LRU_CACHE_SIZE: 10000, etc.)
- `sessionPool`: maxPoolSize 20, maxUsageCount 30, maxErrorScore 3, maxAge 30min
- `features`: Feature flags (autoScrapeEmails, cloudFlareDetection, sitemapDiscovery)

### 15.2 `db.js` (1247 righe) — Database Layer

**Pattern:** Singleton IndexedDB con connection management

**Componenti:**
- `BatchSaveMutex`: Mutex con timeout (30s) per proteggere batch writes
- `MIGRATIONS`: Sistema migrazioni sequenziali (v1: schema iniziale, v2: indici performance)
- `Database` classe: init, saveBusiness, getBusiness, getAllBusinesses (con paginazione), getBusinessesForEmailScraping, getBusinessesWithoutWebsite, getFailedBusinesses
- `getAllBusinessesPaginated()`: Async generator per streaming grandi dataset
- URL normalization: HTTPS forzato, rimozione tracking params (hl, authuser, biw, bih, dpr)

**Indici IndexedDB:**
| Indice | Campo | Tipo | Uso |
|---|---|---|---|
| email | email | Non-unique | Filtraggio per email |
| emailScraped | emailScraped | Non-unique | Query pending scraping |
| timestamp | timestamp | Non-unique | Ordinamento cronologico |
| title | title | Non-unique | Ricerca per nome |
| category | category | Non-unique | Filtro categoria (v2) |
| scrapedAt | scrapedAt | Non-unique | Date range queries (v2) |
| emailScrapingIndex | [emailScraped, website] | Compound (v2) | Ottimizzazione query scraping |

### 15.3 `AutoScaler.js` — Scaling Dinamico

Regola automaticamente la concorrenza basandosi su:
- **Memory usage** (via `performance.memory` o stima)
- **Success rate** degli ultimi N job
- **Error rate** per dominio

```
Se successRate > 80% E memory < 70% → incrementa concorrenza
Se successRate < 50% O memory > 85% → riduci concorrenza
Range: [1, maxConcurrent] (default max: 5)
```

### 15.4 `CircuitBreaker.js` — Circuit Breaker Pattern

Implementazione classica con 3 stati: CLOSED, OPEN, HALF-OPEN.
Threshold configurabile: 10 fallimenti consecutivi → apertura circuito.
Timeout reset: 60s (adattivo per tipo errore nel email-scraper).

### 15.5 `SessionPool.js` — Pool Sessioni Anti-Detection

```
Pool di sessioni (max 20), ciascuna con:
- User-Agent ruotato
- Fingerprint univoco
- Contatore utilizzo (max 30 requests)
- Error score (max 3 prima di retirement)
- Età massima (30 minuti)
- Rotazione automatica su block detection
- Persistenza in chrome.storage per recovery
```

### 15.6 `SelectorEngine.js` — Motore Selettori

Motore di estrazione dati dal DOM con **fallback chain** di selettori CSS multipli per ogni campo (title, rating, reviews, website, phone, address, category).

### 15.7 `TimerRegistry.js` — Registry Timer

Tracking centralizzato di tutti i `setTimeout/setInterval` con cleanup garantito. Previene memory leak da timer orfani.

### 15.8 `mutex.js` — Mutual Exclusion

Lock asincrono con queue-based acquisition per operazioni critiche (database writes, offscreen setup).

### 15.9 `geo-grid.js` — Generazione Griglia Geografica

Divide un'area rettangolare (bounds) in punti equidistanti usando la **formula di Haversine** per calcolo distanze su superficie sferica.

### 15.10 `RobotsCompliance.js` — Rispetto robots.txt

Fetch e parsing del file `/robots.txt` per ogni dominio. Se il percorso è disallowed, lo scraping viene saltato.

### 15.11 `FingerprintGenerator.js` — Generazione Fingerprint

Genera fingerprint browser realistici per le sessioni: User-Agent, Accept headers, viewport dimensions.

### 15.12 Altre Librerie

| Modulo | Funzione |
|---|---|
| `Statistics.js` | Contatori runtime (email trovate, fallimenti, tempi) |
| `SystemMonitor.js` | Monitoraggio CPU/memoria |
| `NavigationHooks.js` | Hook pre/post navigazione |
| `RequestContext.js` | Contesto per richieste HTTP |
| `SitemapDiscovery.js` | Scoperta sitemap.xml per pagine rilevanti |
| `EmailExtractor.js` | Estrazione email standalone |
| `EmailValidator.js` | Validazione formato email |
| `ExportAPI.js` | API pubblica per esportazione |
| `ServiceContainer.js` | Dependency injection container |
| `TurboStateMachine.js` | State machine per Turbo mode |
| `phone-normalizer.js` | Normalizzazione numeri telefono (E.164) |
| `urlNormalizer.js` | Normalizzazione URL |
| `utils.js` | Logger, debounce, sleep, isValidPhone, escapeHtml |

---

## 16. LAYER 12: DATABASE & PERSISTENZA {#16-database}

### 16.1 Schema Business

```typescript
interface Business {
    googleMapsUrl: string;     // PRIMARY KEY (normalizzato HTTPS)
    title: string;
    category?: string;
    phone?: string;            // Formato E.164
    website?: string;
    email?: string;            // Comma-separated
    rating?: number;           // 0-5
    reviews?: number;
    address?: string;
    social?: {
        facebook?: string;
        instagram?: string;
        twitter?: string;
        linkedin?: string;
    };
    emailScraped: boolean;
    timestamp: number;         // Unix ms
    scrapedAt?: number;
    scrapeError?: string;
    partitaIva?: string;       // 11 cifre
    codiceFiscale?: string;    // 16 alfanumerici
    openingHours?: string;
}
```

### 16.2 Persistenza DB ID

Il DB usa un ID random persistente in `chrome.storage.local`:
```
Nome DB: "AppDataStore_" + dbId (8 char random)
```
Questo previene perdita dati al riavvio del service worker.

---

## 17. LAYER 13: SICUREZZA {#17-sicurezza}

### 17.1 Threat Model

| Minaccia | Mitigazione | Layer |
|---|---|---|
| **XSS** | `textContent` sempre, `escapeHtml()` per rendering | UI |
| **DoS (self)** | Burst limiting, circuit breaker, queue size limits | JobQueue |
| **Memory leak** | LRU cache, WeakMap, timer cleanup, paginated queries | Content, DB |
| **Race condition** | Mutex con timeout, promise caching singleton | DB, Offscreen |
| **Tab leak** | try/finally cleanup, activeTabs tracking, forceCleanup | TabFallback |
| **Detection** | Gaussian delays, fingerprint rotation, session pool | Email Scraper |
| **Oversized input** | HTML 5MB limit, MAX_LINE_LENGTH 800 | Offscreen Parser |
| **Data corruption** | URL normalization, duplicate prevention, batch mutex | DB |
| **Hanging calls** | `Promise.race` timeout su ogni operazione esterna | Tutti |
| **Quota exceeded** | Detection + user notification | DB |

### 17.2 Principi di Sicurezza

1. **Isolamento contesti:** Service Worker ↔ Content Script ↔ Offscreen ↔ UI comunicano solo via messaggi
2. **Zero librerie esterne:** Nessuna dipendenza npm, tutto codice interno
3. **Defensive async:** Ogni `await` ha timeout alternativo
4. **Input validation:** Ogni funzione valida i parametri in ingresso
5. **Output encoding:** `textContent` per dati, `escapeHtml()` per rendering
6. **Least privilege:** Permessi minimi necessari nel manifest

---

## 18. LAYER 14: PROTOCOLLO MESSAGGI {#18-messaggi}

### 18.1 Formato Standard

```javascript
// Request (UI/Content → Background)
{ action: 'start_email_extraction', data: { ... } }

// Response (Background → Caller)
{ status: 'success', data: { ... } }
{ status: 'error', error: 'Error message' }
```

### 18.2 Broadcast (Background → UI)

```javascript
// Stats update periodico
{ action: 'stats_update', stats: { total, withEmail, withWebsite, ... } }

// Progress email extraction
{ action: 'email_progress', current: 5, total: 100, businessName: '...' }

// Activity feed
{ action: 'activity', name: '...', detail: '...', status: 'success|error' }
```

---

## 19. LAYER 15: FLUSSI OPERATIVI END-TO-END {#19-flussi}

### 19.1 Phase 1: Discovery

```
Utente apre Google Maps → Content Script si attiva
        │
MutationObserver rileva nuovi nodi DOM
        │
IntersectionObserver verifica visibilità
        │
SelectorEngine estrae dati (title, phone, website, category, hours)
        │
sendMessage({action: 'new_businesses', businesses: [...]})
        │
Background riceve → db.saveBusiness() per ciascuno
        │
Broadcast stats_update → UI aggiorna hero counter + activity feed
```

### 19.2 Phase 2: Email Extraction

```
Utente clicca "Start Extraction"
        │
Background: getBusinessesForEmailScraping()
        │
Per ogni business → JobQueue.add(emailScraperJob)
        │
JobQueue: gaussian delay → circuit check → burst check → execute
        │
email-scraper-v2: session → robots.txt → prioritize pages → fetch
        │
Per ogni pagina: fetch HTML → offscreen parser → email extraction
        │
Se fetch fallisce → TabScraperFallback.scrapeWithTab()
        │
Risultati → db.saveBusiness(updated) → broadcast progress
```

### 19.3 Phase 3: Export

```
Utente clicca "Export CSV" o "Export MD"
        │
Background: db.getAllBusinesses()
        │
data-exporter: cleanEmailsForCsv() → generateCSV() / generateMarkdown()
        │
Risposta con contenuto file → UI crea Blob → download automatico
```

---

## 20. DIAGRAMMA DIPENDENZE {#20-dipendenze}

```
                    ┌──────────────┐
                    │  manifest.json│
                    └──────┬───────┘
                           │
              ┌────────────┼────────────┐
              ▼            ▼            ▼
     ┌────────────┐ ┌──────────┐ ┌──────────┐
     │ background/│ │ content/ │ │   ui/    │
     │   sw.js    │ │ gmb/     │ │sidepanel │
     └─────┬──────┘ └────┬─────┘ └────┬─────┘
           │              │            │
           ▼              │            │
   ┌───────────────┐      │            │
   │  index.js     │◄─────┘            │
   │  (router)     │◄──────────────────┘
   └───┬───┬───┬───┘
       │   │   │
  ┌────┘   │   └────────────────────┐
  ▼        ▼                        ▼
┌────┐ ┌────────┐ ┌──────┐ ┌────────────┐
│Job │ │Email   │ │Area  │ │TabScraper  │
│Que │ │Scraper │ │Search│ │Fallback    │
└─┬──┘ └──┬─────┘ └──┬───┘ └──┬─────────┘
  │        │          │        │
  └────────┼──────────┼────────┘
           ▼
    ┌──────────────┐
    │  LIB LAYER   │
    │  (24 moduli) │
    ├──────────────┤
    │ config.js    │
    │ db.js        │
    │ utils.js     │
    │ AutoScaler   │
    │ CircuitBrkr  │
    │ SessionPool  │
    │ ...          │
    └──────────────┘
```

---

> **Generato il:** 2026-03-12
> **Analisi di:** ~13.000+ righe di codice sorgente
> **Moduli analizzati:** 40+ file
> **Autore analisi:** Antigravity AI (NSA-Grade Architecture Review)

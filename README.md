# Ghost Map Pro

**Estrazione lead B2B da Google Maps + Google Business Profile**, con email discovery e export CSV.
Estensione Chrome (Manifest V3), ottimizzata per il mercato italiano (P.IVA, locale `it_IT`, validazione decimali con virgola).

> **Status:** v9.0.1 · Manifest V3 · Chrome ≥ 116 · Tested 2026-05-05 contro Google Maps live

---

## Indice

- [Cosa fa](#cosa-fa)
- [Funzionalità principali](#funzionalità-principali)
- [Installazione](#installazione)
- [Uso](#uso)
- [Architettura](#architettura)
- [Colonne CSV esportate](#colonne-csv-esportate)
- [R-DETAIL: deep-extraction CSV-only](#r-detail-deep-extraction-csv-only-2026-05-05)
- [Configurazione](#configurazione)
- [Struttura del progetto](#struttura-del-progetto)
- [Testing](#testing)
- [Anti-detection / rate-limiting](#anti-detection--rate-limiting)
- [Privacy & ToS](#privacy--tos)
- [Sviluppo](#sviluppo)
- [Licenza](#licenza)

---

## Cosa fa

Ghost Map Pro trasforma una sessione di ricerca su Google Maps in un **CSV strutturato di lead B2B**: nome attività, telefono, sito web, email (estratta direttamente dal sito), indirizzo, rating, recensioni, P.IVA italiana, orari, descrizione, signal di "qualità lead" (claim status, ultima modifica del proprietario, distribuzione recensioni, temi più citati).

Tre modi d'uso:
1. **Manual scrolling**: scrolli i risultati di Maps, l'estensione cattura silenziosamente.
2. **Force-collect**: bottone "Turbo" cattura tutti i risultati visibili immediatamente.
3. **Detail enrichment**: quando apri il pannello dettagli di un place, l'estensione arricchisce la riga corrispondente con i 6 campi deep (R-DETAIL).

Email scraping: per ogni business con sito web, l'estensione scarica e parse-a la pagina principale + link `/contatti`, `/about`, `/privacy`, e estrae email business filtrate (esclusi gmail.com/yahoo/wixpress tracking, email anti-bot Cloudflare obfuscate, placeholder `info@example.com`).

Output: CSV pronto per CRM/HubSpot/Salesforce con 24 colonne strutturate (vedi sotto).

---

## Funzionalità principali

### Scraping Google Maps
- **DOM extraction multi-strategy** (`lib/SelectorEngine.js`): per ogni campo (titolo, rating, recensioni, telefono, sito web, indirizzo, categoria) prova più selettori in ordine di stabilità (aria-label > data-attributes > role > CSS classes).
- **Telemetria selettori (R10)**: traccia hit-rate per ogni strategia → quando una classe Google cambia (es. `.DUwDvf` → `.NewClass`), il dashboard alerta prima che la copertura cali.
- **Circuit breaker (R16)**: dopo 30 missing consecutivi su una strategia, viene saltata per 100 chiamate (CPU saving).
- **Plausibility validation (R17)**: rifiuta valori improbabili (rating fuori [0–5], categoria con simbolo €, integer non-numerico). Catches stale selectors che catturano DOM sbagliato.

### Email scraping
- **Smart fallback chain** (`lib/EmailExtractor.js`): regex pattern multipli con confidence score, scartando UUID-like locals, email troncate, blacklist domini (configurabile in `lib/config.js`).
- **Cloudflare obfuscation decoder (R7)**: decodifica le email protette da `data-cfemail`.
- **Robots.txt compliance (R12)**: rispetta `Disallow` lette al primo accesso al dominio.
- **Auto-scaler (`lib/AutoScaler.js`)**: regola dinamicamente la concorrenza (3-5 paralleli) in base al success rate.

### Italian B2B
- **P.IVA validation (R15)**: 11 cifre + algoritmo di Luhn modificato; PIVA invalide vengono salvate in `partitaIvaRaw` per retry futuri (es. controllo VIES).
- **Codice Fiscale**: 16 caratteri alfanumerici con controllo struttura.
- **Decimal locale**: rating "4,7 stelle" parsed come 4.7; preservato il formato in CSV.
- **Phone normalization (`lib/phone-normalizer.js`)**: gestisce +39, prefissi 0XX (fisso) / 3XX (mobile), formati dittamento "02 5830 6292".

### Export
- **CSV completo** (`background/data-exporter.js`): 24 colonne con escape quote/comma/newline + formula-injection prevention (`'=SUM(...)`).
- **Markdown email-only**: lista deduplicata pulita per cold outreach.
- **URL-only**: URL dei siti web per pipeline di scraping esterne.
- **Failed exports**: filter delle righe che non hanno avuto email scraping success, con motivo (Cloudflare, no website, timeout).

### Sicurezza & resilienza
- **Mutex** sui write batch al DB (`BatchSaveMutex` in `lib/db.js`) con timeout 30s.
- **MessageValidator** (`background/message-validator.js`): respinge messaggi da extension ID estranee.
- **sanitize.js**: strip `__proto__`/`constructor` per prevenire prototype pollution.
- **Sender validation** sui chrome.runtime.onMessage handlers.

---

## Installazione

### Prerequisiti

- Chrome ≥ 116 (o Edge/Brave/Vivaldi recenti — qualunque Chromium con supporto MV3 + Side Panel API)
- macOS / Linux / Windows
- (Opzionale) Node ≥ 20 per eseguire i test localmente

### Caricare l'estensione (unpacked)

```bash
git clone https://github.com/<your-username>/ghost-map-pro.git
cd ghost-map-pro
```

1. Apri Chrome → `chrome://extensions/`
2. Toggle **Modalità sviluppatore** (alto a destra)
3. Click **Carica estensione non pacchettizzata**
4. Seleziona la cartella del repo
5. L'icona "Ghost Map" appare nella toolbar — pinnala per accesso rapido

### Verifica

- Cliccando l'icona si apre il **side panel** sulla destra
- Lo status mostra "Ready" e il counter dei business salvati a 0
- Aprendo `chrome://extensions/` → Ghost Map Pro → **Service worker (Inspect)** → console: deve loggare `Content script ready` su una tab Maps

---

## Uso

### Workflow tipico (lead generation Italia B2B)

1. Apri **Google Maps** e cerca: `pizzeria milano` (o `dentista roma`, `palestra torino`, ecc).
2. Clicca l'icona Ghost Map → **Start Scraping** nel side panel.
3. **Scrolla manualmente** la lista dei risultati. L'estensione cattura i business in viewport (anti-detection: il pattern di scroll è "umano").
4. Per ogni business cliccato (per aprirne il dettaglio), 6 campi extra vengono arricchiti (vedi [R-DETAIL](#r-detail-deep-extraction-csv-only-2026-05-05) sotto).
5. Quando hai abbastanza lead, **Stop**.
6. Click **Extract Websites** → l'estensione visita ogni sito web e estrae email business (background, parallelizzato).
7. Click **Export CSV** → download `ghost-map-export-<timestamp>.csv`.

### Modalità Turbo (force-collect)

Per page con tutti i risultati visibili, click **Force Collect All** → bypassa l'IntersectionObserver e cattura tutti i `[role="article"]` immediatamente.

### Area Search (large-scale)

Per coprire una città intera con grid geografico, vedi `background/area-search.js` (workflow avanzato — copre quadrato di lat/lon con ricerche multiple, deduplica per googleMapsUrl).

---

## Architettura

```
┌─────────────────────────────────────────────────────────────────┐
│  Google Maps (tab)                                              │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │  Content Script (content/gmb/)                          │    │
│  │  - observer.js   → MutationObserver + IntersectionObs.  │    │
│  │  - SelectorEngine → 32 strategy chains × 7 fields       │    │
│  │  - Detail watcher → enrichment 6 CSV-only fields         │    │
│  └────────────┬────────────────────────────────────────────┘    │
└───────────────┼─────────────────────────────────────────────────┘
                │ chrome.runtime.sendMessage
                │ { action: 'business_found' | 'business_enrichment' }
                ▼
┌─────────────────────────────────────────────────────────────────┐
│  Service Worker (background/index.js)                           │
│  ┌──────────────────┐  ┌──────────────────┐  ┌───────────────┐  │
│  │ JobQueue         │  │ Statistics       │  │ MessageValid. │  │
│  │ (rate-limiting)  │  │ (telemetry)      │  │ (security)    │  │
│  └──────────────────┘  └──────────────────┘  └───────────────┘  │
│  ┌──────────────────────────────────────────────────────────┐   │
│  │  IndexedDB (lib/db.js) — businesses store                │   │
│  └──────────────────────────────────────────────────────────┘   │
└──────────────┬──────────────────────────────┬───────────────────┘
               │                              │
               ▼                              ▼
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ Offscreen Document           │   │ Side Panel (ui/)             │
│ (offscreen/)                 │   │ - sidepanel.html / .js       │
│ - DOM parser per email       │   │ - Stats live, controls       │
│   scraping isolato           │   │ - Storage modal, Failed mod. │
└──────────────────────────────┘   └──────────────────────────────┘
```

**Perché Offscreen?** Service Worker non ha accesso al DOM API. Per parse-are HTML scaricato da fetch, il SW delega all'offscreen document via `chrome.runtime.sendMessage({target: 'offscreen'})`.

**Perché Side Panel invece di popup?** UX: il pannello rimane aperto durante lo scrolling, mostra contatori live, e Maps si adatta alla larghezza ridotta.

---

## Colonne CSV esportate

| # | Header | Origine | Esempio |
|---|---|---|---|
| 1 | Title | DOM aria-label / h1.DUwDvf | `Antica Pizzeria Fiorentina` |
| 2 | Category | `button[jsaction*=category]` | `Pizzeria` |
| 3 | Phone | aria-label `Telefono:` | `02 5830 6292` |
| 4 | Website | `a[data-item-id="authority"]` | `http://www.anticapizzeriafiorentina.it/` |
| 5 | Email | scraped from website | `info@anticapizzeriafiorentina.it` |
| 6 | Scrape Status | derived | `success` / `pending` / `no_email` |
| 7 | Partita IVA | regex from website + R15 validator | `04123456789` |
| 8 | Codice Fiscale | regex from website | `RSSMRA80A01H501Z` |
| 9 | Opening Hours | regex from list card text | `Chiuso · Apre mer alle ore 12` |
| 10 | Rating | aria-label `\d+,\d+ stelle` | `4.4` |
| 11 | Reviews | aria-label `\d+ recensioni` | `1537` |
| 12 | Address | `button[data-item-id=address]` | `V.le Bligny, 41, 20136 Milano MI` |
| 13 | Facebook | scraped from website | `https://facebook.com/...` |
| 14 | Instagram | scraped from website | `https://instagram.com/...` |
| 15 | Twitter | scraped from website | `https://twitter.com/...` |
| 16 | LinkedIn | scraped from website | `https://linkedin.com/...` |
| 17 | Google Maps URL | normalized origin+pathname | `https://www.google.com/maps/place/Antica+...` |
| 18 | Scraped At | ISO timestamp | `2026-05-05T08:00:00.000Z` |
| **19** | **Place ID** | URL `!1s<HEX>:<HEX>` | `0x4786c41bb9e249fb:0x94df58be86ed5a88` |
| **20** | **Description** | detail panel button text | `Piatti classici toscani, bistecche fiorentine...` |
| **21** | **Claim Status** | corpus heuristic | `claimed` / `unclaimed` / `unknown` |
| **22** | **Last Updated By Owner** | detail panel orari aria-label | `6 giorni fa` |
| **23** | **Review Distribution** | histogram `5★:N\|4★:N\|...` | `5★:953\|4★:397\|3★:100\|2★:41\|1★:46` |
| **24** | **Review Themes** | radio chips `theme: count \| ...` | `pizza al trancio: 187 \| croccante: 34 \| storica: 16` |

Le ultime 6 colonne (R-DETAIL, in **grassetto**) compaiono **solo nel CSV**, non nel side panel UI — sono signal di qualificazione lead pensati per filtri Excel/HubSpot.

---

## R-DETAIL: deep-extraction CSV-only (2026-05-05)

L'estensione monitora i cambi URL di Maps (override su `history.pushState`/`replaceState` + listener `popstate`). Quando l'utente apre un pannello `/maps/place/X`, dopo 1200ms di debounce viene eseguito `SelectorEngine.extractDetailFields(main, url)` e i 6 campi vengono inviati al SW via messaggio `business_enrichment`.

Il SW fa **merge "fill the holes"** sul record esistente (mai sovrascrive valori popolati), keyed by `googleMapsUrl` normalizzato. Se il business non è ancora nel DB, l'enrichment è no-op (architettura "list first").

### I 6 campi

1. **placeId** — derivato dall'URL pattern `!1s0x<HEX>:0x<HEX>` (CID stabile dal 2018) o fallback `?cid=` query param.
2. **description** — testo prosa dalla prima `region[aria-label^="Informazioni"]`, filtrato da:
   - Rimozione Material Symbols icon glyphs (U+E000–U+F8FF private-use)
   - Strip tail "Prevede la consumazione…/Offre il servizio…/Effettua consegne…"
   - Bullet-cut su "· Consumazione/Asporto/Consegna/…" 
   - Reject struct-prefix (Indirizzo:, Telefono:, weekday names, "Ulteriori informazioni…")
   - Reject service-flag-only chips
3. **claimStatus** — heuristic su corpus (textContent + tutti gli aria-label):
   - "rivendica" / "sei il proprietario" / "claim this business" → `unclaimed`
   - "aggiornato da questa attività" / "updated by this business" → `claimed`
   - altrimenti → `unknown`
4. **lastUpdatedByOwner** — regex su aria-label che contiene "Aggiornato da questa attività X giorni/settimane/mesi/anni fa" (IT + EN).
5. **reviewThemes** — array `{theme, count}` da `[role="radio"][aria-label*="citato in"]` (cap 50). Es: `[{theme: "pizza al trancio", count: 187}, ...]`.
6. **reviewDistribution** — oggetto `{5,4,3,2,1}` da `[role="img"][aria-label*="stelle,"]`. Defense vs polysemia: prende sempre la **prima** occorrenza per bucket (la histogram è prima delle "Ricerche correlate").

### Privacy

I 6 campi non vengono renderizzati nel side panel UI — appaiono **solo** nel CSV exportato. Questa segregazione è verificata per costruzione (`ui/sidepanel.js` legge solo `state.stats.*` aggregate; nessun riferimento ai 6 campi).

---

## Configurazione

### Rate limiting (`lib/config.js`)

```js
rateLimits: {
  emailScraping: {
    meanDelayMs: 1200,        // delay medio Gaussiano
    jitterStdDev: 400,         // variance
    maxConcurrent: 5,          // paralleli max
    burstLimit: 15,            // burst prima del cooldown
    burstCooldownMs: 15000,
    retryAttempts: 3,
    retryDelayBase: 2000,      // exponential backoff
    timeout: 30000             // 30s per richiesta
  }
}
```

### Email blocklist

Lista placeholder/tracking domains (linea 116+ di `lib/config.js`):

```js
blacklist: [
  'example.com', 'test.com', 'domain.com', 'mysite.com',
  'esempio.it', 'tuosito.it', 'wixpress.com',
  'sentry.wixpress.com', 'sentry-next.wixpress.com',
  // ... 30+ entries
]
```

### Selettori custom (override via Chrome storage)

L'estensione supporta un override runtime dei selettori via:

```js
chrome.runtime.sendMessage({
  action: 'update_config',
  config: { selectors: { businessLink: ['a.NewClass'] } }
});
```

`safeMerge` previene prototype pollution sull'oggetto CONFIG.

---

## Struttura del progetto

```
ghost_map_pro/
├── manifest.json                  # Manifest V3
├── background/
│   ├── index.js                   # Service worker entry, message router
│   ├── sw.js                      # Importer (1 line)
│   ├── data-exporter.js           # CSV / Markdown / URL export
│   ├── jobQueue.js                # Email scraping queue
│   ├── area-search.js             # Geo-grid bulk search
│   ├── email-scraper-v2.js        # Email scraping orchestrator
│   ├── website-extractor.js       # Per-business website fetcher
│   ├── offscreen-manager.js       # Offscreen document lifecycle
│   ├── PerformanceMonitor.js      # Memory / CPU telemetry
│   ├── TabScraperFallback.js      # Fallback when offscreen fails
│   └── message-validator.js       # M2-SEC1 sender validation
├── content/gmb/
│   ├── loader.js                  # Module shim per content_scripts
│   ├── index.js                   # Content script entry
│   ├── observer.js                # DOMObserver + R-DETAIL watcher
│   └── scroller.js                # HumanScroller helpers
├── lib/
│   ├── config.js                  # Configurazione centrale (CONFIG)
│   ├── db.js                      # IndexedDB wrapper (BatchSaveMutex)
│   ├── SelectorEngine.js          # 32 strategy chains + R-DETAIL
│   ├── EmailExtractor.js          # Email scraping con confidence
│   ├── EmailValidator.js          # Validation + Cloudflare decoder
│   ├── RobotsCompliance.js        # robots.txt parser/cache (R12)
│   ├── CircuitBreaker.js          # General-purpose breaker (R16)
│   ├── AutoScaler.js              # Concorrenza adattiva
│   ├── SessionPool.js             # Browser session pooling (R1)
│   ├── FingerprintGenerator.js    # Anti-fingerprint (R1)
│   ├── Statistics.js              # Selector telemetry (R10)
│   ├── SystemMonitor.js           # Memory leak detection
│   ├── TimerRegistry.js           # Cleanup centralizzato
│   ├── TurboStateMachine.js       # Force-collect state
│   ├── ServiceContainer.js        # DI container
│   ├── RequestContext.js          # Per-request context
│   ├── NavigationHooks.js         # SPA URL change detection
│   ├── ExportAPI.js               # Public export API
│   ├── SitemapDiscovery.js        # Discover /contatti, /about, …
│   ├── geo-grid.js                # Lat/lon grid per area search
│   ├── infrastructure.js          # Shared infrastructure utilities
│   ├── mutex.js                   # Generic Mutex/AsyncLock
│   ├── opportuni-auth.js          # Auth con cloud sync (PoC)
│   ├── phone-normalizer.js        # Phone +39/0/3 normalization
│   ├── sanitize.js                # Prototype-pollution defense
│   ├── urlNormalizer.js           # Maps URL → canonical form
│   └── utils.js                   # Logger, debounce, isInViewport, ...
├── ui/
│   ├── sidepanel.html             # Side panel root
│   ├── sidepanel.js               # Side panel controller
│   ├── sidepanel.css
│   ├── design-system.css          # Design tokens
│   ├── animations.js              # Micro-interactions
│   ├── storage-modal.js           # Chrome storage details
│   ├── failed-modal.js            # Failed business export modal
│   ├── area-search-modal.js       # Area search controls
│   ├── welcome.html / .css / .js  # First-run onboarding
│   └── ...
├── offscreen/                     # Offscreen document for DOM parsing
├── icons/                         # 16/48/128 PNG icons
├── tests/
│   ├── test-utils.js              # Custom test framework (browser)
│   ├── data-exporter.test.js      # CSV export
│   ├── email-extractor.test.js
│   ├── db.test.js
│   ├── ... ~20 test files
│   ├── run-r10-node.mjs           # Node smoke runners
│   ├── run-r-detail-extraction-node.mjs   # NEW R-DETAIL extraction (33 tests)
│   ├── run-r-detail-csv-node.mjs          # NEW R-DETAIL CSV (40 tests)
│   └── run-r-detail-e2e-node.mjs          # NEW R-DETAIL end-to-end (35 tests)
└── docs/                          # Architecture decisions, audits
```

---

## Testing

### Unit tests (Node, no jsdom)

I test usano un DOM shim minimale inline (vedi `tests/run-r10-node.mjs` per il pattern). Selectors supportati: `tag`, `.class`, `[attr]`, `[attr=val]`, `[attr*=val]`, `[attr^=val]`, `[attr*=val i]`, descendant combinator.

```bash
# R-DETAIL extraction (33 tests)
node tests/run-r-detail-extraction-node.mjs

# R-DETAIL CSV serialization (40 tests)
node tests/run-r-detail-csv-node.mjs

# R-DETAIL end-to-end with real live samples (35 tests)
node tests/run-r-detail-e2e-node.mjs

# Altri smoke runner
node tests/run-r10-node.mjs        # Selector telemetry
node tests/run-r1-node.mjs         # Fingerprint pool
node tests/run-r15-node.mjs        # PIVA validation
node tests/run-r16-node.mjs        # Circuit breaker
node tests/run-r20-e2e-node.mjs    # End-to-end pipeline
```

Totale R-DETAIL: **108 test, 100% pass rate**.

### Browser tests (Karma-style)

I file `*.test.js` usano `tests/test-utils.js` (DOM API mock). Aprire `tests/index.html` in Chrome per eseguirli interactively.

### Live audit con Chrome DevTools MCP

Il file `.nwave/maps_dom_audit_2026-05-05.md` documenta un audit live (NSA-grade) eseguito con `chrome-devtools` MCP contro Google Maps reale. Per ri-eseguirlo dopo un cambio Google:

```bash
# Vedere docs/playbook-maps-audit.md (se presente)
node opportuni-poc/scripts/maps_audit/audit.js  # Non incluso nel pacchetto pubblico
```

---

## Anti-detection / rate-limiting

L'estensione implementa varie misure per evitare di essere identificata come scraper automatizzato:

- **Gaussian delay distribution** (`meanDelayMs: 1200, jitterStdDev: 400`): simula tempi di reazione umani.
- **Burst limiter**: max 15 richieste back-to-back, poi cooldown 15s.
- **Random margins / thresholds**: `IntersectionObserver` usa rootMargin random tra 50-500px e threshold 0.05-0.15 (BUG-013 fix in `observer.js`).
- **Manual scrolling**: l'estensione **non** scrolla automaticamente — l'utente lo fa, l'estensione osserva. `lib/HumanScroller` è uno stub solo per future feature.
- **Session pool (R1)**: ogni richiesta usa un fingerprint diverso (User-Agent, Accept-Language, viewport).
- **Robots.txt compliance (R12)**: respinge URL Disallowed prima di toccarli.
- **R7 Cloudflare decode**: gestisce email obfuscation senza triggerare anti-bot.

---

## Privacy & ToS

⚠️ **Disclaimer legale**: L'uso di scraper su Google Maps può violare i ToS Google. Questo progetto è fornito **per scopi educativi e di ricerca**. L'autore declina ogni responsabilità per uso improprio.

**Best practices**:
- Usa rate limit conservativi su domini di terze parti
- Rispetta robots.txt (l'estensione lo fa di default)
- Non condividere i dati estratti senza basi legali GDPR (interesse legittimo / contratto)
- Per dati personali (email di persone fisiche): conserva solo se necessario, applica retention limits, fornisci diritto di cancellazione
- I dati B2B (ditte individuali con P.IVA, società) hanno protezione minore ma seguono comunque GDPR per i contatti email personali

**Cosa NON viene esposto**:
- ❌ Testo integrale delle review (solo aggregate: count, distribution, themes)
- ❌ Foto degli utenti / commenti privati
- ❌ ID Google account dei recensori
- ❌ Coordinate precise tracking (solo lat/lon del business)

---

## Sviluppo

### Prerequisiti dev

```bash
node --version    # ≥ 20
chrome://version/ # ≥ 116
```

### Workflow di modifica

1. Modifica i file in `content/`, `background/`, `lib/`, o `ui/`
2. `chrome://extensions/` → Ghost Map Pro → **Reload** (icona freccia circolare)
3. Per le modifiche al content script: ricarica anche la tab Maps
4. Per i test: `node tests/run-*-node.mjs`

### Aggiungere un nuovo selettore Google Maps

Quando Google rinomina una classe (es. `.DUwDvf` → `.NewClass`):

1. Apri Chrome DevTools su una page Maps
2. Identifica selettori stabili in ordine di preferenza:
   - `[data-*]` attribute (massima stabilità)
   - `[aria-*]` attribute
   - `[role=*]` attribute
   - `[jsaction=*]` pattern
   - CSS class (last resort)
3. Aggiungi il nuovo selettore in **front** dello strategy array in `lib/SelectorEngine.js`
4. Mantieni i vecchi come fallback (cheap to test)
5. Aggiorna `// VERSION` nel header del file e testa contro 100+ businesses
6. Esegui `node tests/run-r10-node.mjs` per verificare la telemetria

### Style guide

- ES Modules (`import`/`export`) ovunque
- No `console.log` diretto: usa `logger` da `lib/utils.js`
- Tutti i message handler devono passare per `validateMessageSender`
- Nuovi DB store → bump `CONFIG.db.version` per migration
- Test obbligatori per nuove feature (Node smoke runner pattern)

---

## Licenza

MIT — vedi [LICENSE](LICENSE)

---

## Author

Built by [@uppifyagency](https://github.com/uppifyagency) · 2025–2026

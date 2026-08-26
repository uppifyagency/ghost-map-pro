# Ghost Map Pro

**Estrazione lead B2B da Google Maps + Google Business Profile**, con email discovery, deep state extraction e export CSV.
Estensione Chrome (Manifest V3), ottimizzata per il mercato italiano (P.IVA, locale `it_IT`, validazione decimali con virgola).

> **Status:** v9.13.0 · Manifest V3 · Chrome ≥ 116 · Aggiornato 2026-07-22 · 49 colonne CSV · 136/136 test suite verde

> Storico completo delle versioni in **[CHANGELOG.md](CHANGELOG.md)**.

### Cosa è nuovo in v9.13.0 — Reliability & hardening

Tre passaggi di review avversariale (audit 2026-06, forensic 2026-06, ATP 2026-07) sotto questa versione. Highlight:

- **Concorrenza & lifecycle MV3**: auto-recovery del circuit breaker della JobQueue + persistenza atomica; keepalive del service worker vincolato allo start confermato; reconfigure autoritativo dei singleton di ghost-config; cleanup dei tab che sfoltisce i tracker solo su chiusura confermata.
- **Data integrity**: merge array-union dei social via SSOT (`lib/enrichmentMerge.js`), enrichment con fallback null (niente "resurrezione" di dati), drain post-save che ri-accoda in caso di fallimento.
- **Bridge / JSPB**: canaries di drift (count + null + warn) e guardie di range condivise (`lib/rangeGuards.js`) su entrambe le seam del bridge.
- **Export**: cell-safety CSV/MD via wrapper SSOT (anti formula-injection), `scrapeStatus` in JSON export, guardia rating a singolo decimale.
- **Extraction**: rating emesso solo su corroborazione non ambigua; email breaker con backoff esponenziale (×2, cap ×16) allineato a `lib/CircuitBreaker`.

### Cosa è nuovo in v9.7

- **R-STATE-SCROLL: network interceptor JSPB**. Maps stream-loada nuovi business via XHR/fetch incrementali (`/maps/preview/*`, `/maps/rpc/*`) man mano che l'utente scrolla — e quei payload **non aggiornano** mai `APP_INITIALIZATION_STATE`. Il watcher ora wrappa `window.fetch` + `XMLHttpRequest.prototype.open/send` (read-only, response `clone()`-ata) e mergea in tempo reale ogni JSPB intercettato. Risolve un miss-rate empirico di ~66% sul telefono per scroll lunghi (Salerno bars/pubs: 31/47 mancanti pre-fix → previsti 0-2 mancanti post-fix). Vedi [docs/MAPS_STATE_FIELD_CATALOG.md](docs/MAPS_STATE_FIELD_CATALOG.md) e sezione [R-STATE-FULL](#r-state-full-zero-tab-field-extraction-2026-05-05).
- **Hero card UI: contatore telefoni** accanto a emails e websites. Sotto "Businesses Found" ora vedi `📧 emails • 🌐 websites • 📞 phones` con highlight on-change. Stat già tracciato in `state.stats.withPhone` (mancava solo il render).
- **Diagnostica state-watcher URL-aware**: il warning "FIX: refresh page" parte solo su `/maps/search/` o `/maps/place/`. Sulla bare `/maps` homepage (nessuna search attiva) emette un `console.debug` informativo invece di spammare warn ogni 30s.

### Cosa è nuovo in v9.6

- **R-STATE-FULL**: estrazione di **30+ campi per business direttamente da `window.APP_INITIALIZATION_STATE`** — telefono, decimal rating, review count, price histogram, hours weekly, owner info, service options, lat/lon, postcode, province, ecc. Tutto **senza aprire un singolo tab di dettaglio** per ciascun business.
- **Auto-reload SPA-quirk**: detecta automaticamente quando state è anemico (es. tab loaded su `/maps` poi search via SPA) e fa un page-reload una volta sola con sentinel anti-loop. Zero conoscenza tecnica richiesta dall'utente.
- **49 colonne CSV** (era 24): aggiunte Knowledge Graph ID, Latitude/Longitude, Postcode, Province, Country Code, Timezone, Admin Regions, Category Names/Codes, Search Result Type, Price Range, Price Histogram, Open Status, Hours Weekly, Reservation URL/Domain, Primary Photo URL, Owner Name/ID/Photo URL, Review Snippet, Service Options, Website Domain.
- **Phone fix per ristoranti/pizzerie/pub**: la list-card DOM Maps NON espone il telefono per queste categorie. Ora estratto via state.

---

## Indice

- [Cosa fa](#cosa-fa)
- [Funzionalità principali](#funzionalità-principali)
- [Installazione](#installazione)
- [Uso](#uso)
- [Architettura](#architettura)
- [Colonne CSV esportate](#colonne-csv-esportate)
- [R-DETAIL: deep-extraction CSV-only](#r-detail-deep-extraction-csv-only-2026-05-05)
- [R-STATE-FULL: zero-tab field extraction](#r-state-full-zero-tab-field-extraction-2026-05-05)
- [R-STATE-SCROLL: network interception](#r-state-scroll-network-interception-2026-05-06)
- [Configurazione](#configurazione)
- [Struttura del progetto](#struttura-del-progetto)
- [Testing](#testing)
- [Anti-detection / rate-limiting](#anti-detection--rate-limiting)
- [Privacy & ToS](#privacy--tos)
- [Sviluppo](#sviluppo)
- [Changelog](CHANGELOG.md)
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
- **State extraction zero-tab (R-STATE-FULL)** (`content/gmb/maps-state-watcher.js`): MAIN-world content script che decodifica il payload JSPB in `window.APP_INITIALIZATION_STATE` e estrae 30+ campi per business (telefono canonico, rating decimale, hours weekly strutturate, price histogram, owner info, lat/lon, ecc.). Usa CID `0xHEX:0xHEX` come chiave deterministica. Niente tab di dettaglio aperti, niente DOM rendering — tutto dal client-side state già caricato. Vedi [docs/MAPS_STATE_FIELD_CATALOG.md](docs/MAPS_STATE_FIELD_CATALOG.md).
- **Telemetria selettori (R10)**: traccia hit-rate per ogni strategia → quando una classe Google cambia (es. `.DUwDvf` → `.NewClass`), il dashboard alerta prima che la copertura cali.
- **Circuit breaker (R16)**: dopo 30 missing consecutivi su una strategia, viene saltata per 100 chiamate (CPU saving).
- **Plausibility validation (R17)**: rifiuta valori improbabili (rating fuori [0–5], categoria con simbolo €, integer non-numerico). Catches stale selectors che catturano DOM sbagliato.
- **Auto-reload SPA-quirk handler**: quando lo state è anemico su URL search/place (caso comune: tab loaded su `/maps` + SPA-search), reload UNA volta con `sessionStorage.gmpAutoReloaded` sentinel. Zero intervento utente.

### Email scraping
- **Smart fallback chain** (`lib/EmailExtractor.js`): regex pattern multipli con confidence score, scartando UUID-like locals, email troncate, blacklist domini (configurabile in `lib/config.js`).
- **Cloudflare obfuscation decoder (R7)**: decodifica le email protette da `data-cfemail`.
- **Sitemap discovery** (`lib/SitemapDiscovery.js`): legge `robots.txt` solo per trovare URL `Sitemap:` e ampliare la copertura; non lo usa come gate di permesso.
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
| **25** | **Knowledge Graph ID** | state `inner[89]` | `/g/11t6ttgf2k` |
| **26** | **Latitude** | state `inner[9][2]` | `45.4790387` |
| **27** | **Longitude** | state `inner[9][3]` | `9.1628567` |
| **28** | **Postcode** | state `inner[183][1][4]` | `20149` |
| **29** | **Province** | state `inner[183][1][5]` | `Città metropolitana di Milano` |
| **30** | **Country Code** | state `inner[243]` | `IT` |
| **31** | **Timezone** | state `inner[30]` | `Europe/Rome` |
| **32** | **Admin Regions** | state `inner[245]` hierarchy | `Italia > Lombardia > Milano` |
| **33** | **Category Names** | state `inner[13]` pipe-joined | `Pizzeria \| Ristorante italiano \| Pizzeria a domicilio` |
| **34** | **Category Codes** | state `inner[76]` `code=display` | `pizza_restaurant=Pizza \| italian_restaurant=Italiana` |
| **35** | **Search Result Type** | state `inner[88][1]` | `SearchResult.TYPE_PIZZA_RESTAURANT` |
| **36** | **Price Range** | state `inner[4][2]` | `20-30 €` |
| **37** | **Price Histogram** | state `inner[4][9][0]` review-perception buckets | `10-20€:581(29.4%) \| 20-30€:1021(51.6%)*PRIMARY \| 30-40€:225(11.4%)` |
| **38** | **Open Status (Short)** | state `inner[203][1][8][0]` | `Aperto` / `Chiuso` |
| **39** | **Open Status (Full)** | state `inner[203][1][4][0]` | `Aperto · Chiude alle ore 23` |
| **40** | **Hours Weekly** | state `inner[203][0]` 7-day schedule | `mar:12:30–15,19:30–23 \| mer:12:30–15 \| lun:CLOSED` |
| **41** | **Reservation URL** | state `inner[46][0][0]` | `https://maninpasta.guestplan.io/` |
| **42** | **Reservation Domain** | state `inner[46][0][1]` | `guestplan.io` |
| **43** | **Primary Photo URL** | state `inner[37][0][0][6][0]` | `https://lh3.googleusercontent.com/gps-cs-s/...` |
| **44** | **Owner Name** | state `inner[57][1]` | `Mani in Pasta (Proprietario)` |
| **45** | **Owner ID** | state `inner[57][2]` Google account ID | `114910747184612631499` |
| **46** | **Owner Photo URL** | state `inner[157]` | `https://lh3.googleusercontent.com/-gYY.../photo.jpg` |
| **47** | **Review Snippet** | state `inner[142][1][0][1][0][0]` top quote | `"Simpatici e alla mano, pizze e tiramisù top!"` |
| **48** | **Service Options** | state `inner[100][1]` ~50 boolean flags | `Servizio:Tavoli all'aperto,Asporto ; Proposte:Vino,Birra ; Accessibilità:Bagno…` |
| **49** | **Website Domain** | state `inner[7][1]` (display domain) | `maniinpastagroup.com` |

Le colonne 19-24 (R-DETAIL) richiedono apertura del detail panel da parte dell'utente per essere popolate.
Le colonne 25-49 (R-STATE-FULL) sono estratte **automaticamente** dal client-side state durante il normale scrolling — nessun click richiesto. Coverage misurata: ~75% delle list-card visibili.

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

## R-STATE-FULL: zero-tab field extraction (2026-05-05)

Per **ristoranti, pizzerie, pub** il telefono **non è presente** nella DOM della list-card (verificato empiricamente 0/12 cards). Maps lo embedda solo nel **client-side state**: `window.APP_INITIALIZATION_STATE` contiene un payload JSPB-serialized di ~890KB con i dati di tutti i business della search corrente, telefoni inclusi.

R-STATE-FULL legge quel payload **direttamente dal browser** — niente tab di dettaglio aperti, niente XHR aggiuntive.

### Architettura

```
manifest.json:
  content_scripts: [
    { js: ["loader.js"],            world: ISOLATED }   ← observer.js
    { js: ["maps-state-watcher.js"], world: MAIN }      ← decode JSPB payload
  ]

MAIN world (maps-state-watcher.js):
  • Auto-reload guard: detect anemic state (< 100KB on /maps/search/) e reload una volta sola
  • Poll APP_INITIALIZATION_STATE ogni 4s
  • Network interceptor (R-STATE-SCROLL, v9.7): wrap di window.fetch e
    XMLHttpRequest.prototype.open/send. Ogni response a URL `/maps/*`
    o `/_/Maps*` viene clone()-ata e controllata per il prefisso XSSI
    `)]}'`. Quando matcha → JSON.parse → walk → merge nei business
    accumulati (CIDs già visti vengono skippati: first-occurrence wins).
  • findJspbPayload(): trova string XSSI-prefixed (`)]}'`) più grande nello state tree
  • Strip prefix → JSON.parse → walk del tree
  • Per ogni nodo con shape `[_, inner]` dove `inner.length > 178`:
      cid           = inner[10]   (validato regex `0xHEX:0xHEX`)
      title         = inner[11]
      placeId       = inner[78]
      phone subtree = inner[178][0]  → digits, e164, display, tel:
      website       = inner[7][0..1]
      lat/lon       = inner[9][2..3]
      hoursWeekly   = inner[203][0]  (per-day {dayName, dayIdx, date, periods})
      ... (30+ campi totali, vedi catalog completo)
  • Accumulator persistente (cap 5000 business/sessione)
  • postMessage({type: 'gmp:state-map', payload: {map, businesses}}, location.origin)
  • Memoizzazione JSON-equality: re-post solo quando il map cambia

ISOLATED world (observer.js):
  • addEventListener('message') with origin filter (cross-world MV3 robust)
  • Cache in `_stateCidPhoneMap` + `_stateBusinessMap`
  • Public method: lookupStateBusiness(url) ritorna il record completo
  • In extractBusinessData: state-derived fields fillano i null lasciati dal DOM

Fallback paths se manifest world:MAIN non si registra:
  1. Self-injection: <script src="chrome-extension://EXTID/content/gmb/maps-state-watcher.js">
     dopo 3s di silenzio (web_accessible_resource già dichiarato)
  2. Visible diagnostic in console (ogni 30s) che spiega il problema in chiaro
```

### Coverage

Pre-v9.7 (solo APP_INITIALIZATION_STATE):
- 18 CIDs in state (Maps prefetcha ~6 ahead-of-viewport)
- 9-12 visible list-cards al primo render
- ~75% mapped al primo render — sponsored + top-2 organici fall-back al detail-panel
- **Drop dopo scroll lungo**: lo state non si aggiorna mai per scroll-loaded cards. Empirical Salerno bars: 31/47 (66%) senza telefono dopo ~2min di scroll.

Post-v9.7 (state + R-STATE-SCROLL network interceptor):
- L'accumulator si popola dal merge di TUTTI i payload JSPB intercettati durante la sessione
- Coverage attesa: ~99% per scroll arbitrari; sponsored card residuali fall-back al detail-panel
- Cap di safety: 5000 business per sessione

### R-STATE-SCROLL: network interception (2026-05-06)

Problema individuato (audit Salerno bars/pubs, 47 business, 31 senza telefono): `APP_INITIALIZATION_STATE` viene popolato server-side **una sola volta** al document load. Maps stream-loada nuovi list-card via XHR/fetch incrementali a endpoints come `/maps/preview/place`, `/maps/rpc/listentitiesbyarea`, `/_/MapsLocationServiceLightUi/...` — quei JSPB non rientrano mai nello state. Risultato: scroll oltre il primo viewport perde tutti i campi state-derived (telefono in primis).

Soluzione: il watcher wrappa `window.fetch` e `XMLHttpRequest.prototype.open/send` in MAIN world. Per ogni response a URL Maps:

1. URL pre-filter `/maps/|\/_\/Maps` (cheap, evita di clonare response di tile/photo CDN)
2. `response.clone().text()` — non-invasive, caller riceve la response intatta
3. Check XSSI prefix `)]}'`
4. Strip prefix → `JSON.parse` → walk → `extractBusiness(inner)` per ogni nodo valido
5. Merge nell'accumulator (first-occurrence wins, dedup per CID)

Posture sicurezza:
- **Read-only**: zero mutazione delle response originali
- **Best-effort**: ogni step in try/catch, fallimento non rompe Maps
- **Idempotente**: `__gmpNetIntercepted` blocca double-wrap su extension reload
- **Diagnostic**: ogni merge nuovo emette `console.debug([+N businesses from <url-path>])`

Diagnostica utente: in DevTools console filtrando `intercepted` si vede in tempo reale il merge mentre si scrolla. Ogni `posted map: N businesses, M phones` riflette il totale cumulato.

### NON estraibile da state (richiede detail-panel)

- Plus Code (`F53C+5W Milano`)
- Description owner-pubblicata
- Review themes filter chips (`pizza al trancio: 187`)
- Distribuzione recensioni per stelle (`5⭐: 2213, 4⭐: 789, …`)
- Galleria foto completa (>1)
- claimStatus, lastUpdatedByOwner
- Email — Maps non lo espone mai

Catalog campi completo con paths JSPB: [docs/MAPS_STATE_FIELD_CATALOG.md](docs/MAPS_STATE_FIELD_CATALOG.md).

### Auto-reload SPA-quirk

Bug UX risolto: Maps server-renderizza APP_INITIALIZATION_STATE basandosi sull'URL della **navigazione iniziale**. Se l'utente apre `/maps` (homepage) e cerca via search bar in-page, Maps fa SPA-navigation a `/maps/search/<q>` ma lo state RESTA quello della homepage (32KB, niente JSPB). Risultato: estrazione vuota, CSV con colonne tutte empty.

Fix: il watcher rileva state anemico (size < 100KB && no JSPB payload) su URL `/maps/(search|place)/`, setta `sessionStorage.gmpAutoReloaded = '1'`, e chiama `location.reload()` UNA VOLTA. Il flag previene loop infiniti. Costo: un singolo reload all'inizio della prima scrape, completamente automatico.

### Privacy

Il watcher posta solo il **mapping derivato** (CID + campi business strutturati) — mai il blob raw `APP_INITIALIZATION_STATE` che contiene telemetria account utente. `targetOrigin: location.origin` blocca leak cross-frame.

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
# R-STATE-FULL: APP_INITIALIZATION_STATE parser (79 tests)
node tests/test_maps_state_parser.js

# R-STATE-FULL CSV export coverage (64 tests, every new column)
node tests/test_csv_export_full_state.js

# Phone end-to-end pipeline: state → observer → sanitize → CSV (37 tests)
node tests/test_phone_e2e_pipeline.js

# Phone restaurant regression: regex + isValidPhone (19 tests)
node tests/test_phone_restaurant_regression.js

# Phone normalization: IT 06/07 disambiguation (12 tests)
node tests/test_phone_normalization.js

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

Totale: **211 test (R-STATE-FULL + phone) + 108 test (R-DETAIL) = 319 test, 100% pass rate**.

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
- **Sitemap discovery** (`lib/SitemapDiscovery.js`): legge `robots.txt` per individuare URL `Sitemap:`; non blocca le richieste in base a `Disallow`.
- **R7 Cloudflare decode**: gestisce email obfuscation senza triggerare anti-bot.

---

## Privacy & ToS

⚠️ **Disclaimer legale**: L'uso di scraper su Google Maps può violare i ToS Google. Questo progetto è fornito **per scopi educativi e di ricerca**. L'autore declina ogni responsabilità per uso improprio.

**Best practices**:
- Usa rate limit conservativi su domini di terze parti
- Nota: l'estensione non usa `robots.txt` come gate di permesso; la sua sola lettura serve a scoprire URL `Sitemap:`.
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

# 02 · Capacità della codebase Ghost Map Pro per uno snapshot Italia

Cosa la codebase **può** estrarre, a quale ritmo, con quali identificatori
stabili, e dove sono i limiti hard-coded di sicurezza.

---

## 1. Per-business: schema estratto

`SelectorEngine` + `extractItalianTaxCodes` + `EmailExtractor` producono per
ogni business un record di questa forma:

```ts
type Business = {
    googleMapsUrl:   string,         // normalizzato (place ID o identifier)
    title:           string,
    rating:          number | null,
    reviews:         number | null,
    website:         string | null,
    phone:           string | string[],
    address:         string | null,
    category:        string,
    location:        { lat: number, lng: number } | null,  // dal pannello dettaglio Maps
    email:           string | null,         // da scraping sito web (post-processing)
    partitaIva:      string | null,         // R15 validata Luhn
    codiceFiscale:   string | null,
    timestamp:       number,                // ms epoch
    emailScraped:    boolean,
    scrapeError:     string | null,
    _strategies:     {                       // R10 telemetry per strategy hit
        title: 'title|attribute:aria-label' | 'title|selector:h1.DUwDvf' | ...
    }
};
```

**Source of truth**: `lib/SelectorEngine.js:strategies` + `offscreen/parser.js:parseHTML` + `lib/sanitize.js:sanitizeBusinessData`.

## 2. Identificatore stabile (la chiave per il diff)

`lib/urlNormalizer.js:normalizeGoogleMapsUrl` estrae:

1. **Hex Place ID** dal data parameter Maps: pattern `/!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)/`
   - Esempio: `0x80dcd7d12b3b5e6b:0x2ef62f8418225cfa`
   - Forma canonica: `https://www.google.com/maps/place/<identifier>?cid=<hexID>`
2. **Fallback**: place identifier (URL-encoded business name) se hex non disponibile.

**Stabilità**: l'hex Place ID è il **CID Google** (Customer ID), stabile nel tempo.
Cambia solo se Google fa merge/split del POI. Tasso atteso di rottura ~1-3%
annuo basato su pratica.

→ Questa è la **chiave primaria** per identificare se un business al tempo T₀
è lo stesso al tempo T₁.

## 3. Throughput attuale (numeri reali)

Dai log dell'ultima sessione di test (Maranello, 14 aziende, 1m 34s):

| Metrica | Valore |
|---|---|
| Requests totali | 52 |
| Success rate | 28.8% |
| Avg duration per request | 1625 ms |
| **Req/secondo** | **0.16** |
| **Req/giorno (24/7)** | **~14.000** |
| Email recovery rate | 92.9% |
| Cloudflare blocks | 4 (auto-recovery via tab fallback) |
| Sessions retired | 5/6 |

Estrapolando linearmente (con cautela — vedi steelman):

```
Throughput osservato:    14.000 req/giorno
Italy POI Maps target:    3.000.000 business
Tempo single-machine:    214 giorni continui (no pause, no ban)
Tempo realistico:        7-12 mesi (con pause/ban recovery)
```

## 4. Coverage strategy: hexagonal grid (area-search)

`background/area-search.js` implementa grid esagonale per coprire un'area:

```
SECURITY_LIMITS = {
    MAX_RADIUS_KM:        200,          // raggio massimo per singola search
    MIN_SPACING_KM:        5,           // spacing minimo grid points
    MAX_PARALLEL_TABS:    12,           // popup window in parallelo
    MAX_KEYWORDS:         20,           // keyword per session
    MAX_GRID_POINTS:    1000,           // points totali per session
    MAX_TOTAL_SEARCHES: 5000            // searches totali per session
}
```

**Hex packing**: documentazione interna riporta "~75% reduction in grid points" rispetto a grid quadrato → migliore coverage / cost ratio.

### Calcolo per Italia

Italia: ~301.000 km² → cerchio circoscritto ~617 km diametro.

Con `MIN_SPACING_KM = 5` e packing esagonale:

```
area_per_hex   ≈ 21.6 km²            (area di un esagono con spacing 5km)
hex_for_italy  ≈ 301.000 / 21.6      ≈ 13.900 grid points
```

→ **~14.000 grid points** per coprire Italia a granularità 5km.

A `MAX_GRID_POINTS = 1000` per session = **14 sessioni** di area-search da
configurare manualmente, oppure rilassare il limite.

### Keywords per grid point

Ogni grid point richiede multiple query Maps con keyword diverse per estrarre
TUTTI i business (Maps non espone "tutti i POI in questa zona"):

```
Keywords ATECO categories:    ~50-150 macro-categorie
Pages per query (paginazione): 1-3 (fino a 120 risultati per query)
Total queries per grid point:  50-150 × 1-3 = 50-450 query
Total queries Italia:          14k grid × 100 keyword medio = 1.4M query
```

→ A 14k req/giorno = **100 giorni** continui per coprire 1.4M query.

Ma OGNI query restituisce 5-30 business unici (con sovrapposizioni tra grid),
quindi 1.4M query produce ~3-7M business records (con duplicati).

## 5. Anti-detection layer (R1 + R12 + R3)

**Codebase è pronta**:
- 98 fingerprint profiles (R1) con auto-update browser versions
- Robots.txt enforcement con UA alignment (R12)
- StrictMode configurabile (R3)
- Per-domain CircuitBreaker proattivo (pre-existing)
- SessionPool con error scoring + retire (pre-existing)
- Tab fallback su CAPTCHA (pre-existing)
- Gaussian humanization delays (pre-existing)

**Stato**: questa è la migliore protezione che si può ottenere in MV3 da un
single user. Non c'è di meglio finché si resta in MV3.

## 6. Storage attuale: IndexedDB locale per utente

`lib/db.js` (1250 LOC) gestisce IndexedDB con:
- mutex protetti (M3-001 fix: 30s timeout)
- batch saves
- index su `googleMapsUrl` (primary key) + `category` + `scrapedAt` (compound)
- CSV/JSON/Markdown export via `lib/ExportAPI.js`

**Limitazioni per snapshot SaaS**:
- Non c'è meccanismo di **diff between snapshots**
- Non c'è export cumulativo verso un cloud storage
- Non c'è time-series schema (solo "current state" per business)

→ Questi gap sono **parte del lavoro per il PoC** (vedi `06-poc-architecture.md`).

## 7. Ghost Map Pro come "feeder distribuito"

Possibilità identificate (vedi `01-conversation-recap.md` — Strategia D):

1. **Endpoint upload**: aggiungere un nuovo `case 'sync_to_opportuni'` in `background/index.js` che invia batch businesses a un cloud endpoint
2. **Opt-in dichiarato**: UI nel sidepanel con consenso esplicito GDPR-compliant
3. **De-identification**: filtrare email/telefono/social PRIMA dell'upload (resta tutto locale)
4. **Crediti utente**: in cambio di contributi, l'utente ottiene crediti su Opportuni Pro

**Effort stimato**: ~3-5 giorni di development (back-end endpoint + UI consent + auth flow). I pattern sono già supportati dalla codebase (message router, ServiceContainer, RobotsCompliance).

## 8. Ciò che la codebase fa **bene** per uno snapshot

- ✅ **Identificatori stabili**: hex Place ID estratto correttamente
- ✅ **Anti-detection**: pool fingerprint + session pool + CircuitBreaker
- ✅ **Quality control**: validazione PIVA Luhn + email validation + telemetry
- ✅ **Italian-specific**: detection P.IVA + indirizzi italiani + ATECO inference
- ✅ **Tab fallback**: gestisce CAPTCHA via JS rendering
- ✅ **Compliance baseline**: robots.txt + GDPR sanitization

## 9. Ciò che la codebase **non** fa (vedi steelman)

- ❌ Snapshot diff engine
- ❌ Time-series storage (solo current state)
- ❌ Cloud sync / aggregation pipeline
- ❌ ATECO inference standardizzata (ora è solo categoria Maps)
- ❌ Geo-binning per zone OMI (richiede polygon overlay)
- ❌ Throughput sufficiente per Italia in tempo utile da single user

Questo è il delta da colmare nel PoC + MVP.

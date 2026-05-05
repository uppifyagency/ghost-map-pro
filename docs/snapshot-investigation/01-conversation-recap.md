# 01 · Recap della conversazione precedente

Storia condensata di tutto quello che è stato analizzato/deciso/implementato
prima di questo loop. Cosa è già fatto, cosa è ancora aperto.

---

## Fase A — Discovery di Ghost Map Pro

L'utente ha chiesto se il repo `zohaibbashir/Google-Maps-Scrapper` (Python +
Playwright, 601⭐, abbandonato) potesse rimpiazzare la codebase. **Verdetto:
no.** È un giocattolo a confronto: nessun email scraping, nessun anti-detect,
selettori XPath statici. Ghost Map Pro è 10× più maturo (12.4k LOC, MV3,
SessionPool, FingerprintGenerator, CircuitBreaker, RobotsCompliance,
EmailExtractor con tier-based deobfuscation).

## Fase B — Assessment iniziale (poi auto-confutato)

Prodotto un primo assessment che identificava 12 aree migliorabili e
13 raccomandazioni esterne. **L'utente ha poi richiesto un assessment NSA-grade
con first-principles e steelman contro le mie stesse raccomandazioni.**

Il secondo assessment ha rilevato che il primo agente Explore aveva
**riportato erroneamente** 5 punti chiave:

| Affermazione iniziale (FALSA) | Realtà verificata |
|---|---|
| "FingerprintGenerator non randomizza per richiesta" | Randomizza eccome (`generate()` su 10 profili pre-canti) |
| "RobotsCompliance loggato ma non bloccante" | Block effettivo: `throw new Error('ROBOTS_TXT_DISALLOWED')` a riga 923 |
| "CircuitBreaker reattivo (post-failure)" | Proattivo: check a riga 1210 PRIMA del fetch |
| "EmailValidator: solo regex + blacklist statica" | RFC-5322 + scoring 0-100 + role-based + tracking patterns |
| "EmailExtractor: regex generica" | Boundary regex strict + fast path mailto + slow path DOM |

Lezione operativa salvata: **verificare ogni claim di un agent leggendo le
righe ±20 dal punto citato, prima di costruirci sopra raccomandazioni.**

## Fase C — Implementazione TIER A + B (175 test passing)

L'utente ha approvato i 7 ticket di lift effettivo (post-steelman):

| Ticket | Descrizione | File toccati | Test |
|---|---|---|---|
| **R12+R3** | RobotsCompliance: UA alignment con session headers + `strictMode` configurabile + RFC 9309 longest-match + Crawl-delay parsing | `lib/RobotsCompliance.js`, `lib/config.js`, `background/email-scraper-v2.js` | 18 ✅ |
| **R15** | Validazione Partita IVA Luhn (DM 23/12/1976) inline in `sanitize.js`, integrata in `sanitizeBusinessData` | `lib/sanitize.js` | 42 ✅ |
| **R10** | Telemetry per-strategy in `SelectorEngine` + ingest in `Statistics` con metrica "class share". Wire-up content-script ↔ SW via `selector_telemetry` message ogni 60s | `lib/SelectorEngine.js`, `lib/Statistics.js`, `content/gmb/observer.js`, `background/index.js` | 22 + 11 wire-up ✅ |
| **R7** | Cloudflare email-protection decoder: `data-cfemail` XOR + `/cdn-cgi/l/email-protection` link form. Wired sia in `EmailExtractor.extractClean` sia in `offscreen/parser.js` | `lib/EmailExtractor.js`, `offscreen/parser.js` | 18 ✅ |
| **R1** | Fingerprint pool da 10 → **98 profili** generati programmaticamente (Chrome × OS × locale × browser). Auto-update script `scripts/update-fingerprint-versions.mjs` | `lib/FingerprintGenerator.js`, `lib/data/browser-versions.js`, `scripts/update-fingerprint-versions.mjs` | 16 ✅ |
| **R16** | Per-strategy circuit breaker in `SelectorEngine`: dopo N consecutive miss skippa la strategy per K extractions | `lib/SelectorEngine.js` | 19 ✅ |
| **R20** | E2E pipeline test: search → scrape → sanitize → CF decode → CSV export con anti-injection escape | `tests/run-r20-e2e-node.mjs`, `tests/r20-e2e-pipeline.test.js` | 29 ✅ |

**Totale**: 175 test Node-side passing, 20 file `.test.js` browser-harness sintatticamente validi, 26 moduli `lib/` caricano senza errori. Documentation completa in `docs/improvements/`.

## Fase D — Tier C (decisione gated, non implementato)

Due design doc prodotti che richiedono decisioni di prodotto:

- **C-1: MX validation enrichment** (Cloudflare Worker + DoH lookup) — bloccato da decisione GDPR data-processor + cost
- **C-2: VIES Partita IVA active-check** — bloccato da decisione su rate limit VIES + processor PII

Status: documenti pronti, decisioni utente in attesa. Non blockers per il
piano snapshot.

## Fase E — Indagine deployment + log runtime

Estensione copiata in `~/Desktop/PROGETTI ANTYGRAVITY/ghost_map_pro/` per
caricamento Chrome unpacked.

Log runtime esaminati su una sessione di test (Maranello, 14 aziende):
- **92.9% recovery rate** (13/14 con email)
- 4 CF blocks → tab fallback funzionante
- ROBOTS_TXT_DISALLOWED su `motorsportitalia.it` (comportamento corretto post-R12)
- 2 punti emersi: opzione "bypass robots" se l'utente vuole + log spam dell'offscreen

## Fase F — Discovery del prodotto SaaS visualizzazione

L'utente ha presentato l'idea: "Immobiliare.it delle opportunità di business".
Mappa Italia drill-down regione → comune → quartiere con:
- Densità business per ATECO
- Trend storici aperture/chiusure
- Saturazione competitiva
- Cross con prezzi €/m²

Prodotti 2 documenti macro:
1. Piano completo SaaS con architettura, stack, roadmap, costi (Pass 1)
2. Steelman contro ogni decisione + revisione finale (Pass 2 e 3)

**Findings chiave**:
- Stack free + safe per MVP: ISTAT (CC-BY 3.0) + OSM/Overpass (ODbL) + OMI (license-grey)
- Paid layer richiede Openapi.com (€100-500/mese) o Atoka enterprise (€10k+/anno)
- Hard gate: parere legale OMI display commerciale
- Nessun competitor combina (companies + ATECO trends + real estate prices) su zona unificata → questa è la wedge

## Fase G — Discovery di Obscura

L'utente ha chiesto se Obscura (`h4ckf0r0day/obscura`, Rust headless browser) potesse rimpiazzare l'apertura di tab nell'area search.

**Verdetto**: no. Obscura è server-side (Rust binary, daemon), non gira in MV3.
Per usarla servirebbe migration backend = perdita IP residenziale = anti-pattern.
GMP usa già `chrome.windows.create({type: 'popup'})` che NON viene throttled
da Chrome (popup attive). Quick-win: aggiungere `state: 'minimized'`.

Ricerca estensiva su **alternative** ha rivelato:
- Internal endpoint Maps `search?tbm=map&pb=...` esiste e funziona
- Decoder pb in JS (`david-r-edgar/google-maps-data-parameter-parser`) ✅
- **Encoder pb in JS NON ESISTE** in stato production-ready ❌
- 5 scraper Maps top di GitHub (gosom, noworneverev, omkarcloud, boltscraper, HasData) usano TUTTI **browser automation**, non endpoint diretti
- Strong market signal: anche chi ha libertà tech sceglie browser automation

## Fase H — Pivot strategico al SaaS basato su snapshot diff

L'utente ha proposto un'idea molto migliore della precedente: **costruire il
proprio dataset facendo snapshot periodici di Maps via GMP**, e derivarne
trend aperture/chiusure dal diff.

Vantaggi:
- Bypass OMI legal ambiguity
- Bypass InfoCamere licensing fees
- Sui generis db right ti protegge dai concorrenti
- Time-series emerge naturalmente

Ho proposto 4 strategie:
- 🟢 **A**: Bootstrap acquistato (Outscraper/Bright Data) + GMP per delta — €500-3k one-time
- 🟡 **B**: Distributed via utenti GMP — slow + biased
- 🔴 **C**: Cloud farm + proxy residenziali — €250-550/mese, alto rischio
- 🟢 **D**: Ibrido (A + B + C selettivo) — il migliore

E un'architettura time-series **event-sourced** (NON full snapshot diary):
- `businesses_current` (3M × 1KB = 3GB)
- `business_events` (TimescaleDB, 75-150MB/anno)

L'utente ora chiede di formalizzare tutto in `.md`, con cross-research e steelman ad ogni passaggio. Inizio di questo loop.

---

## Ciò che è ancora aperto

### Decisioni di prodotto in attesa
1. **Budget bootstrap dataset** (€500/€3k/€9k a seconda del provider)
2. **Refresh strategy** (cloud-only, GMP-only, ibrida)
3. **Snapshot granularity** (daily top-5, weekly top-50, monthly resto)
4. **Parere legale OMI** (verde/giallo/rosso)
5. **Pricing tier** (€29/49/€149/€499)
6. **Ruolo GMP nell'ecosistema** (entry funnel vs prodotto separato)

### Decisioni tecniche ancora da definire
1. **Bootstrap source preferito** (Outscraper API vs Bright Data Marketplace vs DataForSEO)
2. **Hosting backend** (Supabase Pro vs self-hosted Hetzner)
3. **Map tile provider** (Stadia Maps vs MapTiler vs Mapbox)
4. **Authentication** (Clerk vs Supabase Auth vs Auth0)
5. **Billing model** (Stripe + tier flat vs usage-based pricing)

Tutto da risolvere nei prossimi 3 turni di questo loop.

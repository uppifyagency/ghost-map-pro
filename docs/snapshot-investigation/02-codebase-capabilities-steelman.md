# 02 · STEELMAN — Codebase capabilities

Critica nuda di ogni claim del documento `02-codebase-capabilities.md`.
Nessun ammorbidimento. Se un claim è ottimistico o non verificato, esce qui.

---

## ⚔️ Steelman 1: "14k req/giorno è il throughput sostenibile"

**Critica**:

I 14k req/giorno sono un **estrapolazione lineare** da una sessione di **1m 34s**
in un comune piccolo (Maranello, 14 aziende). NON è dimostrato che questo
throughput sia sostenibile su:

1. **Continuità multi-ora**: Chrome MV3 service worker viene messo a riposo dopo
   30s di inattività; per scraping continuo serve un mechanism (alarms +
   message ping ogni 25s) che oggi GMP usa solo durante una session
   utente-iniziata. Non è scheduling cron-based persistente.

2. **Continuità multi-giorno**: hai zero evidenza che dopo 8-12h di scraping
   continuo il throughput resti costante. Più probabile:
   - Slowdown progressivo per Google rate limit (token bucket lato server)
   - Account/IP flagging crescente
   - SessionPool degrada (errors crescono)

3. **Densità urbana vs rurale**: Maranello è zona suburbana con ~14 business
   per query. Milano centro: 100+ business per query → meno query per zona
   ma più sforzo di paginazione. Sud rurale: 2-5 business per query → molte
   più query per coverage. Linearizzare 14k/giorno è **errore di Fermi**.

**Numero più realistico**:
- Burst: 14k/giorno per le prime 4-8 ore
- Steady-state: 5-8k/giorno dopo i primi 2-3 giorni di adattamento Google
- Post-flagging: 1-3k/giorno o ban completo

**Implicazione**: 7-12 mesi diventano **18-36 mesi** se sostenuto da single user.

---

## ⚔️ Steelman 2: "Hex Place ID è stabile"

**Critica**:

L'affermazione "stabile, change rate 1-3% annuo" è **non verificata** nella
codebase. È una congettura basata su pratica di altri scraper.

**Failure modes documentati nella community Google Maps scraping**:

1. **Merge di duplicati**: Google detecta due POI come stesso business e
   li merge → vecchio Place ID redirect a nuovo. Test diff naive marca
   "vecchio chiuso, nuovo aperto" = falso positivo doppio.

2. **Split di chain businesses**: una catena (es. McDonald's via X)
   improvvisamente diventa due Place IDs separati. Dataset cresce
   apparentemente senza nuove aperture reali.

3. **Riassegnazione Place ID dopo cessazione**: alcuni report dicono che
   Google riusa Place IDs dopo 2-3 anni di "permanently closed". Se vero,
   un futuro POI con stesso ID verrebbe trattato come "lo stesso business
   tornato in vita" — falso.

4. **Place ID per indirizzo, non per business**: certi POI hanno place ID
   legato all'indirizzo civico. Cambia inquilino → stesso Place ID, ma
   "business diverso". Diff naive non lo rileva.

**Mitigazione necessaria nel diff engine**:
- Fuzzy matching (name + address + lat/lng tolleranza 50m) come secondary key
- Confidence score per ogni "evento" (open/close/changed)
- Manual review queue per eventi ad alta confidence-bassa

**Effort aggiuntivo**: +30-50% del lavoro del diff engine. Non è "git diff" semplice.

---

## ⚔️ Steelman 3: "MV3 anti-detection è il meglio possibile"

**Critica**:

Tecnicamente vero per **single-user residential IP**. Ma per **uno snapshot
Italia in tempo utile** non basta:

1. **Single Google account flag**: anche con 98 fingerprint profiles, l'IP
   residenziale + cookie jar dell'utente è UNA identità. Google non
   guarda solo UA — correla IP + behavior + cookie + fingerprint Canvas.
   Pattern: 14k req/giorno per 30 giorni consecutivi da un IP residenziale
   che non lo aveva mai fatto = anomaly score sale.

2. **Captcha frequency aumenta nel tempo**: 4 CF blocks su 52 request
   (7.7%) → questa è già zona warning. Su 100k+ requests cumulative dello
   stesso IP, aspettatevi 30-50% block rate.

3. **No proxy rotation built-in**: la codebase NON gestisce proxy rotation.
   `chrome.proxy` API in MV3 esiste ma non è wired. Per snapshot Italia
   serve **ASSOLUTAMENTE** o multi-account o multi-IP.

**Conseguenza**: i 98 profile fingerprints sono **necessari ma non sufficienti**.
Per uno snapshot scale Italia serve infrastructure aggiuntiva (proxy o
distributed users) che la codebase non implementa.

---

## ⚔️ Steelman 4: "I 14.000 grid points coprono l'Italia"

**Critica**:

Calcolo accurato per **AREA**, ma sottostima il **lavoro reale** di tre OOM:

1. **Maps non espone "tutti i POI in zona"**: ogni query è basata su
   keyword. Con 50-150 keyword categories × 14k grid = 700k-2.1M query.

2. **Paginazione**: Maps mostra ~120 risultati per query, ma molti
   POI in zone dense richiedono 2-3 page scrolls. Triplica le interazioni.

3. **Coverage gaps**: zone industriali, aree non residenziali, e POI
   "indoor" (es. negozi in centri commerciali) sono spesso missed da
   keyword search. Per coverage 95%+ serve un secondo pass con keyword
   alternative ("attività", "negozio", "servizi") + grid points
   sub-comune addizionali nelle metropoli.

**Numero reale di query per coverage 90%+**:

```
Base grid (5km):       14.000 × 80 keywords    = 1.120.000 query
Sub-grid metropoli:    +2.000 × 80 keywords    =   160.000 query
Long-tail keywords:    20% del totale           =   256.000 query
Paginazione (avg 1.5x):                         × 1.5
─────────────────────────────────────────────────────
TOTAL:                                          ≈ 2.300.000 query
```

A 14k req/giorno (ottimistico) = **165 giorni**.
A 5k req/giorno (steady-state realistic) = **460 giorni**.

**Conclusione**: il numero "100 giorni" del documento principale è
ottimistico di un fattore 2-5x.

---

## ⚔️ Steelman 5: "GMP come feeder distribuito (Strategia B/D) risolve"

**Critica**:

L'idea "i miei utenti free contribuiscono dati e ottengono crediti" ha
problemi profondi:

1. **Bias geografico catastrofico**: i tuoi utenti scrapano dove vendono
   leads. Tipicamente: Milano, Roma, città medie del Nord-Centro. Sud
   Italia sotto-rappresentato per fattore 5-10x. Snapshot finale = mappa
   monca.

2. **Bias temporale**: utenti contribuiscono quando vendono, non quando
   serve a te. Refresh non controllato. Coverage timeline imprevedibile.

3. **Quality control distribuito è hard**:
   - Utente con extension misconfigured → dati corrotti
   - Utente che scrapa 1x al mese → dati stale
   - Utente che intenzionalmente carica junk per gaming il credit system
   - Duplicate detection cross-user → mutex lock + identity reconciliation = engineering significativo

4. **GDPR multi-controller**: l'utente è data controller dei dati che
   contribuisce. Tu diventi processor. Per OGNI utente contributore servono:
   - DPA firmato
   - Right to erasure operativo (se utente revoca, devi cancellare i SUOI dati)
   - Tracciabilità contributo

5. **Game theory negativa**: se utente Premium A paga e utente Free B contribuisce,
   B ottiene gratis quello che A paga. Free tier contributi minano valore Premium.

**Mitigazioni richieste** (non gratis):
- Limita contributi a Pro tier (€49/mese) — riduce volume
- Soft anonymization (drop email/phone, keep place metadata) — riduce DPA scope
- Reputation system per contributori (ban/throttle bad actors)
- Diff-merge logic con confidence scoring

**Effort aggiuntivo**: 2-4 settimane di development + lift legale.

---

## ⚔️ Steelman 6: "L'estensione MV3 può fare scheduling continuo"

**Critica**:

**MV3 service worker NON è progettato per scheduling lungo**:

1. **Service worker dies after 30s idle**. Sopravvive solo se invocato.
   Per scheduling continuo serve `chrome.alarms` con interval ≤ 1 min, e
   anche così Chrome può "park" l'estensione se l'utente non interagisce.

2. **No Reliable Background Tasks**: a differenza di MV2 background pages,
   non c'è garanzia che il SW resti vivo per ore. Snapshot multi-ora è
   fragile.

3. **Workaround richiesti**:
   - `chrome.alarms.create({periodInMinutes: 0.5})` per ping ogni 30s
   - Persistent state in `chrome.storage` (perché SW state è effimero)
   - Re-entry logic dopo SW restart

GMP attuale scrapa solo durante session UI-iniziata. Per scheduling
unattended (es. "scrapa Milano ogni notte alle 03:00") serve **architettura
diversa** o un companion sistema esterno.

---

## ⚔️ Steelman 7: "Single-user MVP è dimostrabile in 2-3 settimane"

**Critica**:

Forse per coverage di **una città**, non per Italia.

Stima onesta per "snapshot strutturato di Milano":

| Task | Stima |
|---|---|
| Diff engine + event sourcing schema | 1 sett |
| Cloud endpoint per upload (Supabase + auth) | 3 gg |
| GMP `sync_to_cloud` action + UI consent | 3 gg |
| Snapshot run Milano (50 keyword × ~200 grid points) | 7-10 gg di scraping continuo |
| Quality validation + duplicate detection | 1 sett |
| Reportistica diff (T₀ vs T₁ a settimana dopo) | 3 gg |
| **Totale** | **~5-6 settimane**, NON 2-3 |

**Per Italia intera**: moltiplicare snapshot run × 3-5 mesi.

---

## Sintesi: cosa la codebase NON ti dà gratis

| Capability mancante | Effort to build | Bloccante per PoC? |
|---|---|---|
| Diff engine + event sourcing | 1-2 settimane | ✅ SÌ |
| Cloud sync pipeline | 1 settimana | ✅ SÌ |
| Multi-IP / proxy rotation | 1-2 settimane + costi | ⚠️ Solo per snapshot Italia |
| Distributed user contribution | 2-4 settimane + GDPR | ⚠️ Solo per Strategia B/D |
| ATECO classifier | 1-2 settimane (ML o rule-based) | ⚠️ Per V1, non PoC |
| Zone OMI overlay | 3-5 giorni | ⚠️ Per V1 |
| Persistent unattended scheduling | 1 settimana (companion server) | ⚠️ Per V1 |

## Conclusione del steelman

La codebase Ghost Map Pro è una **base eccellente per il PoC su scala
città** (es. Milano, T₀ snapshot + T₁ a 1 settimana). Mostra il valore
del prodotto, dimostra il diff engine, valida il modello.

**Non è una base autosufficiente per snapshot Italia**. Quel passo richiede:
- Bootstrap esterno (vedi `04-paid-data-providers.md`)
- O orchestrazione cloud (vedi `06-poc-architecture.md`)
- O distributed users a scala 100+ paying contributors (vedi `01-recap` Strategia D)

Le prossime indagini (Turn 2-3) confronteranno opzioni esterne per il
bootstrap, applicando lo stesso steelman.

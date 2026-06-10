# AUDIT END-TO-END — Ghost Map Pro v9.12.13 (root)

**Data:** 2026-06-09 (v2 — sostituisce la versione troncata della sessione precedente)
**Scope:** estensione principale (esclusi `Trend_ghost/`, `docs/archive/`, `proposta/`, PoC)
**Metodologia:**
1. lettura integrale del codice (background, content scripts, offscreen, UI, lib) — 3 analisi indipendenti + verifica incrociata;
2. **probe runtime eseguiti** (`tests/probe_audit.mjs`, 15/15 check, contro i moduli REALI importati in Node con shim chrome) — a differenza della v1, qui ogni claim dinamico è stato dimostrato o refutato per esecuzione;
3. suite unit completa eseguita (`npm test`: 78/84 runner verdi; i 6 rossi diagnosticati uno per uno — tutti test stantii, nessun bug di produzione);
4. ogni finding ALTA/MEDIA ri-verificato da un secondo passaggio indipendente con tentativo attivo di refutazione.

Solo criticità **vere e verificate**. I finding della v1 refutati o ridimensionati dai probe sono dichiarati esplicitamente come tali.

**Riproduzione:** `node tests/probe_audit.mjs` (esce 0 se tutti i check passano).

---

## ✅ STATO INTERVENTI — risolto il 2026-06-10 (priorità 1–7 dell'audit)

Tutte le criticità della **lista di priorità suggerita (1–7)** sono state risolte e verificate (unit test dedicato + probe runtime + suite completa per ogni passaggio). Suite: **90/90 verde** (era 78/84); probe: **21/21**.

> **Doppio passaggio (2026-06-10):** 11 verificatori avversariali indipendenti + 1 critico di completezza hanno riletto il codice corrente, rieseguito i test (con mutation-check anti-tautologia) e cercato dove un fix non fosse riuscito. Esito: **10/11 CONFIRMED_FIXED**; 1 **REGRESSION_RISK su MAN-01** (la rimozione di `http://*/*` rompeva i siti http) → **risolto** con la coercizione http→https. Inoltre il test che importa il modulo REALE ha intercettato un **errore di sintassi di produzione** in `email-scraper-v2.js` (un `*/` in un commento JSDoc chiudeva il blocco) prima del rilascio — nessun runner importava quel modulo.

| ID | Esito | Fix | Verifica |
|---|---|---|---|
| **PHONE-01** 🔴 | ✅ FIXED | Default `country:'IT'` in `lib/phone-normalizer.js` + 4 call-site `observer.js` espliciti + copia inline `area-search.js` (06/07 → `+39`) | `test_phone_normalization.js` (12/12) + probe |
| **JQ-01** 🔴 | ✅ FIXED | `jobQueue.activeJobs` `Set`→`Map<id,job>` (`.set(job.id, job)`) → union-persist ora vivo | probe su JobQueue reale + 2 runner jobQueue |
| **PIVA-01** 🔴 | ✅ FIXED | Nuovo `lib/businessUpdates.js` (`buildBusinessUpdates`, scrive P.IVA/CF/social solo se trovati) usato nei 2 save di `email-scraper-v2.js` + ramo Cloudflare senza `social:{}` | `run-business-updates-piva01-node` (15/15) + probe |
| **EXP-02** 🔴 | ✅ FIXED | `data-exporter.js` `cleanEmailsForCsv` suffix-match (CSV+MD) | `run-export-blacklist-suffix-exp02-node` (7/7) + probe |
| **EXP-03** 🟡 | ✅ FIXED | BOM UTF-8 sul CSV in `sidepanel.downloadFile` (MD intatto) | contract test |
| **UI-01** 🟠 | ✅ FIXED | `failed-modal` allineato a `{success,count,noFailed}` | contract test |
| **UI-02** 🟠 | ✅ FIXED | `storage-modal` legge il `get_stats` flat | contract test |
| **UI-03** 🟡 | ✅ FIXED | feed legge `message.payload?.email` | contract test |
| **SEC-01** 🟠 | ✅ FIXED | `detail-fetcher` `isValidDetailPayload` (schema cid/fid/placeId/lat/lng) prima della fetch autenticata | `run-detail-fetcher-payload-validation-sec01-node` (19/19, IIFE reale) |
| **MAN-01** 🟠 | ✅ FIXED + follow-through | rimosso `http://*/*` da `host_permissions`. **Il doppio passaggio ha trovato che la sola rimozione regrediva** lo scraping dei siti `http://` (fetch bloccato da Chrome): aggiunto `toHttpsUrl` + coercizione di `business.website` all'ingresso di `scrapeEmailForBusiness` (realizza l'intento "Force HTTPS" già dichiarato) | `run-manifest-permissions-node` (9/9) + `run-force-https-man01-node` (10/10) |
| **WAR-01** 🟡 | ✅ PARZIALE | rimosso blocco morto `assets/*`; glob `*.js` **non** ristretti (grafo import dinamico — rischio rottura totale, BASSA severity) con motivazione documentata in manifest | `run-manifest-permissions-node` |
| Debito test (priorità 7) | ✅ FIXED | 6 runner stantii aggiornati al codice corrente | suite 89/89 |

**Codebase-map sincronizzata** (`docs/codebase-map/functions/**`): 12 doc aggiornate + `lib/businessUpdates.md` creata.

### Secondo lotto — cluster copertura + igiene (2026-06-10)

Suite: **95/95 verde**; probe: **28/28** (blocchi GRID-01 e MUTEX-01 flippati ad asserire il comportamento corretto).

| ID | Esito | Fix | Verifica |
|---|---|---|---|
| **AS-01** 🟠 | ✅ FIXED | `_closeOrphanWindows` (sweep mutex-protected di openTabs + ledger B3-3) estratto da `stopTurbo` e chiamato su TUTTI i boundary: stop, respawn post-eviction (prima del relaunch), `finishTurbo` (prima del reset). Batch interrotto = REDO deliberato (dedup idempotente), non skip | `run-area-search-orphan-cleanup-as01-node` (11/11, helper reale) |
| **AS-02** 🟡 | ✅ FIXED | guard `total>0` su percent + `startTime` null-check + pause/resume early-return `idle` a stato fermo | `run-area-search-idle-guards-as02-as03-node` (10/10) |
| **AS-03** 🟡 | ✅ FIXED | rimosso lo User-Agent custom (forbidden header) dalla fetch Nominatim | idem |
| **GRID-01** 🟡 | ✅ FIXED | `lib/geo-grid.js` 460→57 LOC: resta solo `haversineDistance` (unico import produzione); eliminati il fork morto con l'hang `spacingKm=0` e `tests/verify_grid_logic.js` (testava una TERZA copia) | probe GRID-01 flippata (5 check) |
| **EXP-01** 🟡 | ✅ FIXED | lat/lng propagati su entrambi i path enrichment (observer: ids→`fields.latitude/longitude`; panel: coords da URL dopo il gate) + fill-holes con range-check in `_doEnrichmentMerge`. Copertura coord ~21%→~100% per le righe detail-fetched | `run-enrichment-coords-exp01-node` (13/13, sorgente merge reale) |
| **IDX-01** 🟠 | ✅ FIXED | guard single-flight SINCRONO dentro `extractMissingWebsites` (`already_running`); respawn semplificato; chiuso anche il reset di `shouldStop` sul run vivo | `run-website-extractor-already-running-idx01-node` (3/3, modulo reale) |
| **UTL-01** 🟡 | ✅ FIXED | `normalizePhone` US-centrica ELIMINATA da `lib/utils.js` (zero importer; phone-normalizer unico owner) | `run-hygiene-utl01-tld02-mutex01-node` (14/14) |
| **TLD-02** 🟡 | ✅ FIXED | guard `length>320`/non-string in testa a `cleanTLD` | idem |
| **MUTEX-01** 🟡 | ✅ FIXED | `acquire(timeoutMs)` opzionale (reject `MUTEX_TIMEOUT`, waiter rimosso dalla queue; default invariato); eliminato `lib/TurboStateMachine.js` orfano | idem + probe MUTEX-01 flippata |

**Doppio passaggio avversariale (secondo lotto):** 6/6 verdetti **CONFIRMED_FIXED**. Due follow-through emersi e chiusi nella stessa sessione: (1) **TLD-02**: il guard `>320` di `cleanTLD` creava un bypass (garbage restituito NON pulito e `isValidEmail` senza max-length) → aggiunto reject `>254` in Filter 0; (2) **IDX-01**: la sidepanel mostrava un falso "Done! Found 0 websites" sulla risposta `already_running` → branch dedicato con toast info. Suite finale: **95/95**; probe: **28/28**.

**Residui dichiarati (fuori scope, da decidere):** EXP-01 "dichiarare la copertura coord in UI" + coords-only enrichment sul path fetch-fallita; IDX-01 "rispondere subito `started` per azioni lunghe" (cambio contratto UI); WAR-01 narrowing dei glob (richiede trace runtime in Chrome); drift descrittivo nei doc HTML (README/architecture/deep-dive citano ancora TurboStateMachine/geo-grid pre-slim — non eseguibile); valutare rimozione della copia legacy `Trend_ghost/` (non shippata); `acquire(0|NaN)` = attesa infinita (footgun latente, zero caller attuali).

---

## Architettura (sintesi)

`sw.js` → `index.js` (orchestratore: routing messaggi con `validateMessageSender`, init asincrona con gate `_waitForInit`, error handler globali). Lo stato a rischio eviction MV3 è persistito (Proxy su `chrome.storage.session` in area-search, `createSessionState` negli scraper, coda+circuit breaker in JobQueue) con keepalive via `chrome.alarms` 30s.

Estrazione: due content script su Maps — **MAIN world** (`maps-state-watcher.js` poll di `APP_INITIALIZATION_STATE`/payload JSPB; `detail-fetcher.js` endpoint `/maps/preview/place`) che parla via `postMessage` con l'**isolated world** (`observer.js`: MutationObserver + IntersectionObserver sulle card, merge CID-keyed, sanitizzazione, invio al SW). Enrichment email: JobQueue (concorrenza adattiva, rate-limit per dominio, circuit breaker) → fetch HTTP → parsing in **offscreen** (`DOMParser` inerte) → fallback tab reale. Export CSV/MD in `data-exporter.js`. UI sidepanel + modali.

---

## CRITICITÀ VERIFICATE

### 🔴 ALTA

#### PHONE-01 — Fissi italiani 06/07 salvati come cellulari francesi (+33) — **CONFERMATO A RUNTIME**
- **File:** `lib/phone-normalizer.js:47-62` + call-site `content/gmb/observer.js:688, 1115, 1119, 1241`, `background/area-search.js:2182`, **e** `formatPhoneForCsv` interno (`lib/phone-normalizer.js:99`, 6° call-site non rilevato dalla v1).
- **Probe:** `normalizePhone('06 8765 4321')` → `'+33687654321'`; `formatPhoneForCsv('06 8765 4321')` → `"=""+33687654321"""`. Con `{country:'IT'}` → `'+39 06 87654321'` (il ramo fix esiste e funziona, ma nessun call-site lo usa).
- **Evidenza aggravante:** `tests/test_phone_normalization.js:68-72` asserisce il comportamento buggato come atteso — il test verde *protegge* il bug.
- **Impatto:** ogni fisso a 10 cifre con prefisso 06 (Roma) o 07 raccolto da Maps finisce in DB/CSV come numero francese non chiamabile. Corruzione dati sistematica della piazza più grande d'Italia.
- **Fix:** passare `{ country: 'IT' }` nei 5 call-site esterni + dentro `formatPhoneForCsv`; aggiornare la copia inline di area-search (ramo IT assente); correggere il test. Valutare default `'IT'` (il prodotto è IT-centrico).

#### JQ-01 — `saveQueue()` non persiste mai i job attivi; crash del browser non recuperabile — **CONFERMATO A RUNTIME (classe reale)**
- **File:** `background/jobQueue.js:43, 618, 1380-1382`
- **Meccanismo:** `activeJobs` è un `Set` di **ID stringa** (`add(job.id)`, riga 618). `saveQueue()` itera i valori come oggetti: `.filter(job => job.persistable && job.type)` — su stringhe sempre `undefined` → `activeJobsArr` sempre `[]`. L'intero fix "serialize union(activeJobs, queue)" (commento righe 1356-1373) è codice morto.
- **Probe (JobQueue reale istanziata):** con 1 job attivo + 1 pending, `saveQueue()` scrive su `chrome.storage.local` solo il pending. Log del modulo durante il probe: `"Saved 1 jobs to storage (0 active + 1 pending)"`.
- **Impatto:** il meccanismo parallelo `_persistActiveJob` (B6-1) copre l'eviction del SW (`storage.session`) ma **non** riavvio/crash del browser: i job in volo a quel punto sono persi.
- **Fix:** `activeJobs` → `Map<jobId, job>` e aggiornare i 3 call-site; `Array.from(this.activeJobs.values())` tornerà oggetti reali.

#### PIVA-01 *(nuovo)* — Il retry dello scraping email cancella P.IVA/C.F./social già salvati
- **File:** `background/email-scraper-v2.js:1900-1908` (sink: `lib/db.js` `updateBusiness` = put completo, nessun fill-holes)
- **Meccanismo:** l'oggetto `updates` finale include **incondizionatamente** `partitaIva: italianTaxCodes.partitaIva || null`, `codiceFiscale: … || null`, `social: socialLinks`. Se un re-scrape fallisce (sito momentaneamente giù, Cloudflare, fetch error), `italianTaxCodes` resta `{null,null}` e `socialLinks` `{}` → `{...business, ...updates}` → `updateBusiness` **sovrascrive con null/vuoto** i valori validi del run precedente.
- **Trigger comune:** pulsante "Retry Failed" (sidepanel → `index.js:887-942`, resetta `emailScraped` e ri-accoda). I business senza email ma con P.IVA in footer (la maggioranza, per la diagnosi P.IVA del progetto) sono esattamente quelli che finiscono nei retry.
- **Controprova che è una svista:** il ramo Cloudflare (`:1778-1788`) NON include le chiavi P.IVA — l'inclusione incondizionata nel ramo finale è incoerente col resto.
- **Fix:** includere `partitaIva`/`codiceFiscale`/`social` in `updates` solo se non-null/non-vuoti, o usare `fillHolesMerge` col record esistente.

#### EXP-02 *(nuovo)* — La blacklist domini nell'export usa match a sottostringa: email legittime spariscono in silenzio da CSV/MD — **CONFERMATO EMPIRICAMENTE**
- **File:** `background/data-exporter.js:84` — `blockedDomains.some(d => domain.includes(d) || domain === d)`
- **Meccanismo:** i filtri a estrazione usano suffix-match corretto (`background/index.js:2153`, `offscreen/parser.js:428-429`: `domain === d || domain.endsWith('.' + d)`); l'export no. Con entry generiche in `lib/config.js:135-158` (`wix.co`, `test.co`, …), domini legittimi che le *contengono* vengono scartati.
- **Probe (generateCSV reale):** da `'info@twix.com, vendite@negoziowix.com, buono@ecotest.com, ok@realbar.it'` la colonna Email esporta **solo** `ok@realbar.it`. Le email sono in DB ma non escono mai nell'export — perdita invisibile all'utente.
- **Fix:** allineare al suffix-match dei parser.

### 🟠 MEDIA

#### SEC-01 — Listener `postMessage` MAIN-world senza validazione del payload — **CONFERMATO, fix della v1 corretto**
- **File:** `content/gmb/detail-fetcher.js:458-470`, `content/gmb/maps-state-watcher.js:589-596`
- **Meccanismo:** entrambi controllano solo `event.source !== window`. Qualunque script in esecuzione sulla pagina Maps può (a) pilotare il detail-fetcher (fetch autenticata con parametri arbitrari), (b) falsificare `gmp:state-map` → **data poisoning** di DB ed export.
- **Correzione rispetto alla v1:** il check `event.origin !== location.origin` proposto in v1 è **quasi inutile** — un attacker co-locato sulla pagina passa anche quello (stessa origin, stesso window). La mitigazione reale è la **validazione di schema del payload** (tipo/regex su cid/fid/lat/lng, range coordinate) prima dell'uso. L'observer isolated valida già (CT-4); i due script MAIN no.
- **Impatto:** reale ma con prerequisito (script terzo già in esecuzione su google.com/maps). Per uso personale: rischio principale = dati avvelenati silenziosamente.

#### UI-01 *(nuovo)* — "Retry Failed" dal failed-modal mostra SEMPRE errore, anche quando il retry parte
- **File:** `ui/failed-modal.js:421-435` vs `background/index.js:887-942`
- **Meccanismo:** il modal controlla `response.status === 'retrying'`/`'no_targets'`, ma l'handler `retry_failed_businesses` ritorna `{success, count}` / `{noFailed}` — mai `status`. Il modal fu scritto contro la shape della deprecata `retry_failed_jobs`. Il retry parte davvero, ma l'utente vede `alert('Error: Could not start retry')` → probabile doppio click / sfiducia nel dato. Il sidepanel usa la shape giusta (`ui/sidepanel.js:723-731`): il mismatch è solo nel modal.
- **Fix:** allineare il modal alla shape `{success, count, noFailed}`.

#### UI-02 *(nuovo)* — Storage Details mostra sempre "0 records / ~0.00 MB"
- **File:** `ui/storage-modal.js:232` vs `background/index.js:955-956`
- **Meccanismo:** il modal legge `statsResponse?.stats || {}`, ma `get_stats` ritorna l'oggetto **flat** di `getStatsWithQueue()` (il sidepanel infatti consuma `stats.total` direttamente). `stats` è sempre `{}` → conteggi e stima MB sempre a zero, qualunque sia il DB.
- **Fix:** `const stats = statsResponse || {}` (o wrappare la risposta nel SW, ma il sidepanel andrebbe aggiornato).

#### AS-01 — Area search: dopo eviction del SW il batch corrente riparte da capo e i popup del batch interrotto restano orfani — **CONFERMATO + aggravante**
- **File:** `background/area-search.js:489-503` (respawn), `:1665-1667` (slice da `currentBatch`), `:1965-1969` (avanzamento solo nel `finally`), `:3168` + `:681` (reset)
- **Meccanismo:** `currentBatch++` a fine batch; eviction a metà → respawn rifà l'intero batch. Dedup DB evita duplicati (merge fill-holes idempotente) ma il lavoro è rifatto e i popup in `openTabs` non vengono chiusi al respawn (solo `stopTurbo` li chiude).
- **Aggravante (non in v1):** `finishTurbo()` a completamento naturale NON chiude gli orfani e `resetTurboState()` azzera `openTabs` perdendo gli ID: dopo un run finito da solo, le finestre orfane non sono più chiudibili nemmeno da Stop (resta solo il ledger marker-based, consumato solo da `stopTurbo`).
- **Mitigante:** il keepalive (alarm 30s, `index.js:2743-2756`) rende l'eviction durante il run improbabile; lo scenario resta reale per crash/memory pressure.
- **Fix:** al respawn (e in `finishTurbo`) chiudere prima le finestre tracciate; persistere marker "batch-in-progress".

#### MAN-01 — `host_permissions` su tutto il web incluso `http://*/*` — **CONFERMATO**
- **File:** `manifest.json:20-24`
- **Meccanismo:** lo scraping email forza HTTPS (`isValidScrapableUrl`, `email-scraper-v2.js:640`), ma il manifest concede anche `http://*/*`; il tab-fallback naviga all'URL così com'è. Permessi eccedenti l'uso reale, a costo zero da rimuovere.
- **Fix:** eliminare `http://*/*`; valutare `optional_host_permissions`.

#### IDX-01 — Channel-timeout 25s: risponde `timeout` ma il lavoro continua — **CONFERMATO, perimetro preciso**
- **File:** `background/index.js:690-696` (nessun abort della promise dopo la risposta di timeout)
- **Perimetro verificato:** le azioni di avvio principali HANNO guard idempotente (`start_area_search` → `already_running`, `start_email_scraping` → check coda; `business_found`/batch → merge idempotente; `clear_data` idempotente per natura). L'esposizione reale è **`extract_missing_websites`** (`website-extractor.js:152-166`: nessun check "already running" → un retry post-timeout lancia un secondo worker-pool concorrente sugli stessi business) e, innocuo ma sprecone, `export_data` (read-only rigenerato).
- **Fix:** guard `isRunning` in `extractMissingWebsites`; per azioni lunghe rispondere subito `started`.

### 🟡 BASSA

| ID | Dove | Problema verificato | Fix |
|---|---|---|---|
| EXP-03 *(nuovo)* | `ui/sidepanel.js:1136-1137` | CSV principale **senza BOM UTF-8** benché Excel-targeted (idioma `="…"` per gli zeri): doppio-click in Excel → accentate garbled (`CaffÃ¨`). Il failed-modal il BOM lo mette (`ui/failed-modal.js:470`) — incoerenza interna che prova il difetto. | Prefissare `﻿` al CSV in `downloadFile` |
| UI-03 *(nuovo)* | `ui/sidepanel.js:1631-1639` vs `index.js:1911-1919` | L'activity feed non mostra mai l'indirizzo email trovato: il SW manda `payload:{email}`, la UI legge `message.email` → sempre il generico "Email found". | Leggere `message.payload?.email` |
| TLD-02 | `lib/EmailExtractor.js:518` | Backtracking quadratico **misurato** (4× input → 15× tempo: 2,4→36 ms tra n=500 e n=2000) ma su candidati multi-KB irrealistici; a dimensioni reali 0,1 ms. Rischio pratico ~nullo. | Guard `if (email.length > 320) return email;` (assicurazione a costo zero) |
| AS-02 | `background/area-search.js:3001-3005` | `percent = (current/0)*100` senza guard, **ma**: raggiungibile solo da `pauseTurbo`/`resumeTurbo` a stato idle (nessun guard `isRunning` a 3321-3322); e `NaN` serializzato via sendMessage arriva come `null` → la UI mostrerebbe "null%". Cosmetico. | Guard `total > 0` + guard `isRunning` su pause/resume |
| AS-03 | `background/area-search.js:3205-3212` | Nominatim: claim v1 fortemente ridimensionato. Flusso reale = **1 richiesta per avvio ricerca** (unico call-site, allow-list 13 città hardcoded, cache runtime, bypass "lat,lon", avvii concorrenti bloccati). Lo `User-Agent` custom è un forbidden header: Chrome lo ignora e manda lo UA del browser — compliance Nominatim imperfetta ma nessun rischio ban realistico. | Solo cosmesi: rimuovere l'header inutile |
| EXP-01 | `data-exporter.js:250-254` | `DISCARD_OUT_OF_RADIUS` **non** è no-op totale (v1 imprecisa): l'observer popola lat/lng dal catalogo JSPB (`observer.js:1079-1080`) → filtro operativo sul ~19-21% delle righe; il fail-open sull'81% senza coordinate è documentato e deliberato (mai scartare righe non giudicabili). Il detail-enrichment però NON merge-a le coordinate (`_doEnrichmentMerge`). | Propagare lat/lng nell'enrichment (leva `/preview/place` già individuata) e dichiarare la copertura in UI |
| WAR-01 | `manifest.json:62-87` | Quantificato: esposti **38 file** (6 content/gmb + 32 lib) su origin Google vs **8 necessari** (grafo import completo di loader/observer + watcher fallback). In più il blocco `assets/*` su `<all_urls>` matcha una directory **inesistente**: dead-config oggi, mina per domani. | Enumerare gli 8 file; eliminare il blocco `assets/*` |
| UTL-01 | `lib/utils.js:416-435` | Seconda `normalizePhone` omonima US-centrica (+1). Nessun importer attivo, ma la trappola è concreta: `observer.js` importa già `isValidPhone` da utils.js (riga 16) e `normalizePhone` da phone-normalizer.js (riga 19) — basta spostare un nome di import per attivare il +1 silenzioso. | Rinominare `normalizePhoneE164US` o eliminare |
| GRID-01 | `lib/geo-grid.js:127-131` | `spacingKm=0` → `numRings=Infinity` → **hang confermato dal probe** (kill a 3s). Ma il modulo è dead code: la produzione importa solo `haversineDistance`; la grid attiva (`area-search.js:3247`) è validata. `tests/verify_grid_logic.js` testa il fork morto (falsa fiducia). | Eliminare il dead code; puntare il test alla grid attiva |
| MUTEX-01 | `lib/mutex.js:30-47` | **Declassato da MEDIA** dopo audit call-site: il deadlock del primitivo `acquire()` senza timeout è reale (probe: waiter bloccato per sempre dopo throw del titolare), ma i 9 call-site diretti sono tutti in try/finally con sezioni critiche sincrone, dentro `TurboStateMachine.js` che è **codice orfano** (zero importer). Tutti i consumer vivi usano `runExclusive` (sicuro, verificato dal probe). Esposizione produzione: nessuna. | Igiene di libreria: `acquire(timeoutMs)`; valutare rimozione di TurboStateMachine |

### ❌ REFUTATI (claim della v1 smentiti dai probe)

| ID v1 | Claim | Esito |
|---|---|---|
| TLD-01 | "`parseHTMLDirect` (index.js:2110-2136) tronca `info@app.dev.example.com` → `info@app.dev`" | **REFUTATO dal probe**: il backtracking greedy parte dal punto più a destra → `info@app.dev.example.com` resta intatto; l'over-capture (`info@gmail.comContattaci` → `info@gmail.com`) è gestito correttamente. Nessun bug. |
| OBS-01 | "hook `pushState` in observer.js senza integrity-check: se Maps re-patcha, il back-fill muore" | **REFUTATO nel threat model**: observer.js gira in **isolated world** — la pagina non può né vedere né re-patchare il suo wrapper. Il difetto reale è opposto e innocuo: l'hook non intercetta comunque le pushState della pagina (MAIN world); i trigger effettivi sono `popstate` + fire iniziale. L'hook è peso morto, non una trappola. |

---

## Debito di test (6 runner rossi su 84 — nessun bug di produzione)

| Runner | Diagnosi |
|---|---|
| `run-sidepanel-message-timeout-node` (5 ❌) | Asserzioni statiche cercano la definizione dell'helper in `sidepanel.js`; è stato spostato in `ui/messaging.js` (refactor UI-3). Comportamento intatto e verificato. |
| `run-confirm-clear-all-await-node` (1 ❌) | Cerca `await chrome.runtime.sendMessage`; il codice ora usa `window.sendMessageWithTimeout` (migliorativo). |
| `run-server-side-cleanup-filter-node` (2 ❌) | Estrae il body di una funzione rinominata (`clearExportedBusinesses` → `clearOldEmailedBusinesses`); l'action e il `daysAgo:7` ci sono (storage-modal.js:289-290). |
| `run-r-detail-e2e-node` (1 ❌) | Asserisce header CSV = 24 colonne; oggi sono 53 (P.IVA, radius, ecc.). Allineamento header/righe verificato 53/53. |
| `run-r-detail-extraction-node` (1 ❌) | I default ora includono `phone: null` (campo aggiunto di recente); il test confronta la shape vecchia. |
| `run-url-normalizer-bug2-node` (1 ❌, E4) | Expectation **nata rotta** (verificato via git: mai passata in nessun commit): si aspetta che un cid degenere `0x:0x` sopravviva nella query; il normalizer lo scarta deterministicamente e idempotentemente. Correggere il test, non il codice. |
| *(non in suite)* `tests/test_phone_normalization.js` | Asserisce il bug PHONE-01 come comportamento atteso — da aggiornare insieme al fix. |

---

## Verificato e risultato SANO

**Sicurezza** — Nessun XSS dimostrabile nella UI: tutti gli `innerHTML` con dati scrapeati passano per `escapeHtml()` (`failed-modal.js:358-391`, `sidepanel.js:1262-1269`) e gli href per `safeHref()` (blocca `javascript:`/`data:`; schemi offuscati cadono nel prefisso `https://` → inerti); i modali usano `textContent`. `offscreen/parser.js`: `DOMParser` inerte, limite 5MB, validazione `sender.id`. Nessuna stringa non fidata in `executeScript` (sempre `func` statica + `args`). Prototype pollution coperta (`safeMerge`, strip `__proto__`). CSV injection coperta (`escapeCsv`). SSRF mitigato in `SitemapDiscovery` (pin host, no cross-origin).

**Dati** — `lib/db.js`: transazioni corrette (resolve su `transaction.oncomplete`), `batchSave` con `preventDefault` sul put error (un record cattivo non fa rollback del batch), dedup keyPath coerente via `getCanonicalDbKey`, `fillHolesMerge` mai sovrascrive campi popolati (la perdita dati di PIVA-01 sta nel chiamante, non in db.js). `lib/partitaIva.js`: verificato in Node — checksum corretto (P.IVA reali validate, check digit alterato scartato con prosecuzione dello scan), label composte estratte, nessuna regressione dal fix 9f46176.

**Messaggistica** — Confronto sistematico UI↔SW: tutte le 29 action inviate da `ui/*.js` hanno handler in `index.js`; tutti i case rispondono (wrapper con default `Unknown action`); nessun handler mancante. I difetti reali sono di *shape* della risposta (UI-01, UI-02, UI-03), non di routing.

**Pipeline email** — `fetchWebsiteHTML` con AbortController e timer ripuliti su entrambi i path; offscreen con requestId-correlation e timeout 15s; tab-fallback con try/finally + ledger persistito + `forceCleanupAllTabs`: nessun leak di tab dimostrabile; `allEmails` bounded.

**Export (struttura)** — Header/righe allineati 53/53 anche con virgole/virgolette/newline nei campi (verificato con parser quoted-aware); escaping corretto. I difetti reali dell'export sono EXP-02 (blacklist) ed EXP-03 (BOM).

**UI** — Nessun accumulo di listener su re-render (registrazioni one-shot, re-render via `innerHTML`).

**Eviction-resilience** — Pattern `createSessionState`/Proxy + keepalive 30s coerente in area-search, scraper, circuit breaker JobQueue (con l'eccezione JQ-01 per il riavvio browser).

---

## Priorità d'intervento suggerita

1. **PHONE-01** — 1 riga × 6 call-site + test: massimo rapporto impatto/sforzo (dati corrotti ogni giorno d'uso).
2. **PIVA-01** — guard non-null su 3 chiavi: ferma la distruzione di P.IVA esistenti a ogni retry.
3. **EXP-02** — allineare il match blacklist: recupera email legittime già in DB (basta ri-esportare).
4. **EXP-03 + UI-01 + UI-02 + UI-03** — fix UI/export da poche righe ciascuno.
5. **JQ-01** — `Map` al posto del `Set`: chiude il buco di persistenza su crash browser.
6. **SEC-01 (schema validation) + MAN-01 + WAR-01** — hardening a basso costo.
7. Debito di test: aggiornare i 6 runner stantii + `test_phone_normalization.js` (insieme al fix 1).

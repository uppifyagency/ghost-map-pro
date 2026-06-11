# 🔬 NSA DEEP FORENSIC CODE REVIEW — Ghost Map Pro v9.12.13

> **Data:** 2026-06-10 · **HEAD:** `5c59407` (working tree pulito) · **Suite:** 95/95 PASS (rieseguita durante l'audit)
> **Metodologia:** 7 agenti forensi paralleli (uno per sottosistema, codice come unica source of truth, docs usate solo per orientamento e per la lista degli issue già chiusi) → **19 verificatori avversariali indipendenti** col mandato di confutare i finding più pesanti → sintesi. Misurazioni empiriche eseguite due volte da agenti indipendenti dove possibile.
> **Report grezzi:** `docs/forensic-review-2026-06-10/raw/01-…08-*.md` (evidenze complete file:riga per ogni claim).
> **Esito verifica avversariale:** 14 CONFIRMED · 4 PARTIAL (nucleo giusto, dettagli corretti) · 1 REFUTED. Niente di quanto segue ripropone item già chiusi in FINDINGS.md Appendix B/C/D o nell'audit 2026-06-09.

---

## TL;DR

L'estensione è **matura e ben difesa nei punti storicamente battuti** (XSS neutralizzato a ogni sink, sender validation su ogni messaggio, layering pulito senza violazioni lib→app, eviction-safety MV3 progettata seriamente, suite Node solida). I problemi reali del 2026-06-10 stanno **altrove**, in tre famiglie:

1. **Configurazione fantasma** — interi sottosistemi di tuning girano coi default invece che con i valori configurati: l'AutoScaler gira a min:1/**max:10** invece di 2-8/1-5 (rischio anti-detection), il SessionPool ruota i fingerprint **a metà della frequenza progettata**, `maxConcurrent` dalle impostazioni utente è write-only, gli override selettori del settings UI non vengono mai letti. Causa comune: **singleton first-config-wins + inizializzazioni eager a module-load** che vincono sull'`initialize()` ufficiale, in silenzio.
2. **Resa persa in silenzio** — il trigger R-DETAIL è morto per la navigazione SPA (il flusso dominante!), il mismatch 12s/36s butta enrichment riusciti, un singolo errore transiente può bloccare un dominio per ore (half-open sotto-soglia), Cloudflare conta doppio, gli export API troncano a 1000 record con `success:true`, celle della griglia area-search vengono marcate "fatte" senza essere mai state visitate.
3. **Peso morto strutturale** — ~2.3 kLOC di moduli a zero importer in produzione (incluso il paradosso del "SSOT" `EmailExtractor.js` che è l'unica copia che NON gira), 4 copie vive della pipeline email, 2 circuit breaker con semantiche divergenti, l'harness browser dei test morto a HEAD.

Più un **DoS reale e misurato**: la regex P.IVA strict è quadratica su input controllato dall'attaccante (15.7 s di stallo del SW @100k spazi, misurato 2 volte indipendentemente).

**Nessun lint/format config esiste nel repo** — per ~38 kLOC di JS artigianale security-sensitive è il singolo gap di tooling più grande, e avrebbe intercettato da solo una decina dei finding qui sotto.

---

## 1. MACRO — l'architettura reale

### 1.1 Topologia (5 layer + 1)

```
manifest.json (MV3, v9.12.13)
│
├── background/  (12 file, ~13.1 kLOC) ── Service Worker "type: module"
│     sw.js (2 LOC shim) → index.js (2.865) = dispatcher unico onMessage (~45 azioni)
│     ├─ jobQueue.js (1.639): priority queue + token-bucket per dominio + AutoScaler + persistenza eviction-safe
│     ├─ area-search.js (3.504): macchina a stati TURBO (griglia esagonale → popup windows → scroll → extract → drain v9.11)
│     ├─ email-scraper-v2.js (2.062) ⇄ TabScraperFallback.js (1.405)  ← UNICO import circolare del repo
│     ├─ website-extractor.js, data-exporter.js (CSV 53 colonne), offscreen-manager.js, message-validator.js
│     └─ email-scraping-controller.js (34 LOC, MORTO in produzione)
│
├── content/gmb/  (6 file, ~3.3 kLOC) ── doppio mondo
│     ISOLATED: loader.js → import(chrome.runtime.getURL('index.js')) → observer.js (1.330, god-class)
│     MAIN:     maps-state-watcher.js (866, polling JSPB 4s) + detail-fetcher.js (562, /maps/preview/place)
│     Canali: window.postMessage (gmp:state-map, gmp:detail:*) + chrome.runtime (business_found/enrichment)
│
├── lib/  (33 file, ~15.9 kLOC) ── zero violazioni di layering (verificato: nessun import lib→background/ui)
│     persistenza: db.js (1.533, IndexedDB keyed da urlNormalizer.getCanonicalDbKey) + swState (session) + storage.local
│     anti-detection: SessionPool (1.029) + FingerprintGenerator (893) + CircuitBreaker (598) + RobotsCompliance
│     monitoring: Statistics (1.117) + SystemMonitor + AutoScaler — triangolo VIVO (feedback loop in jobQueue:792)
│     export: ExportAPI.js (1.827, API programmatica con API-key) ≠ data-exporter.js (export utente) — DUE pipeline parallele
│     god modules: utils.js (28 importer), config.js (18 importer)
│
├── ui/  (sidepanel 2.244 + 3 modali + welcome) ── script CLASSICI non-module: zero import da lib/, 29 azioni UI→SW verificate
└── offscreen/  parser.js (603) ── parser DOM primario per email/P.IVA
```

### 1.2 Flussi dati principali (verificati end-to-end)

- **Cattura Maps (v9.8+):** watcher MAIN polla `APP_INITIALIZATION_STATE` ogni 4s → decodifica JSPB con ~37 index-path hardcoded → postMessage a observer ISOLATED → join per CID con le card DOM (DOM vince, lo state riempie i buchi) → `business_found` al SW con retry + dead-letter localStorage → IndexedDB. Enrichment telefono via detail-fetcher (`/maps/preview/place`, pb handcrafted, concorrenza 3).
- **Enrichment email/P.IVA:** jobQueue → `scrapeEmailForBusiness` (618 LOC, la god-function del repo) → fetch diretto con sessione+fingerprint+robots → parse offscreen (15s) con fallback regex nel SW → escalation **incondizionata** a tab reale se 0 email. P.IVA: `lib/partitaIva.js` SSOT con checksum (il refactor 2026-05-29 è reale e funziona).
- **Area search:** griglia esagonale (fix centroide 2026-05-28 verificato presente) × keywords → batch di popup window → scroll in-page con state machine iniettata → extract → drain detail-fetcher (v9.11) → cleanup con mutex → persistenza TURBO_STATE su storage.session via Proxy (eviction-safe, batch interrotto rifatto by design).
- **Lifecycle MV3:** niente top-level await (documentato), init gate 10s, alarm keepalive 30s, onSuspend best-effort 4s onesto, stato eviction-safe su `chrome.storage.session` in 6 moduli.

### 1.3 Postura di sicurezza — verdetto

| Superficie | Stato | Evidenza |
|---|---|---|
| XSS da dati scraped | ✅ **PASS a ogni sink** | failed-modal e activity feed escapano tutto; URL via `safeHref` con blocco schemi. MA: la safety poggia su 2 copie locali di `escapeHtml`, `lib/sanitize.js` non è mai importato in ui/ |
| Sender validation | ✅ | `validateMessageSender` incondizionato in testa a `handleMessage`; azioni distruttive richiedono sender non-tab; **zero** `externally_connectable`/`onMessageExternal` nel repo |
| WAR / host_permissions | ✅ giustificati | `https://*/*` necessario al prodotto (HTTPS-only); WAR ristretto a 8 origini Google con razionale inline (WAR-01) |
| Trust boundary MAIN-world | ⚠️ rischio accettato (OBS-01 refutato dall'audit) ma 3 superfici nuove a costo zero: sentinelle di installazione page-settable, `localStorage['gmp:pending_businesses']` forgiabile dalla pagina, schema-validation assente sui 30+ campi di `gmp:state-map` (solo il telefono è ri-validato) | raw 04 §A.3 |
| Robots compliance | ❌ **bypassata dall'escalation tab** (P1, vedi §2) | raw 03 §A |
| ReDoS | ❌ **1 pattern quadratico reale misurato** (P.IVA strict) | §2, verificato 2× |

---

## 2. I BUG — finding funzionali verificati avversarialmente

Ordinati per priorità d'intervento (impatto × costo del fix). Tutti **CONFIRMED** dal passaggio avversariale salvo dove indicato PARTIAL (nucleo valido, dettagli corretti). Dettagli completi in `raw/08-adversarial-verification.md`.

### P0 — fix immediati (ognuno < 1 ora)

| # | Bug | Dove | Impatto | Fix |
|---|---|---|---|---|
| 1 | **Regex P.IVA quadratica (DoS)** — `'P.IVA' + spazi`: 10k=156ms, 50k=3.9s, **100k=15.7s** (misurato 2×). Input = contenuto pagina arbitrario; il timeout offscreen 15s fa failover su `parseHTMLDirect` che **ri-esegue lo stesso pattern nel thread del SW senza timeout** | `lib/partitaIva.js:31` (i due `[:\s]*` adiacenti attorno a `(?:IT)?`) | Una pagina avversaria/patologica stalla l'intero SW per minuti | Bound dei gap: `[:\s]{0,20}(?:IT)?[:\s]{0,20}` (la variante collassata misura 0.38ms @100k) + test di timing avversariale |
| 2 | **Trigger R-DETAIL morto per la SPA** — la patch di `history.pushState` vive nel mondo ISOLATED (non può vedere i pushState della pagina); il watcher MAIN emette `gmp:urlchange` che attraversa i mondi, ma l'observer ascolta solo il proprio `ghostmap:locationchange` che nessuno dispatcha. Il commento che promette il piggy-back sul MutationObserver mente (verificato: nessun percorso) | `content/gmb/observer.js:592-609` vs `maps-state-watcher.js:811,816` | Il flusso dominante (click su card → pannello dettaglio) non produce **mai** enrichment R-DETAIL; mascherato da popstate/R-STATE/detail-fetch | 5 righe: ascolta `gmp:urlchange` + `popstate`, elimina la patch ISOLATED |
| 3 | **`saveBusiness` wrapper droppa le options** — il wrapper legacy ha firma `(business)` e perde il `{retry:false}` che il drain DLQ passa | `lib/db.js:1447-1449` ← `background/index.js:880` | Ogni record DLQ transiente-fallito brucia fino a 3 tentativi × backoff del time-budget del drain; il commento "Single-attempt" a index.js:877 è falso a runtime | 1 riga: `(business, options) => dbInstance.saveBusiness(business, options)` |
| 4 | **Export API troncati a 1000** — `limit:10000` clampato da `maxLimit:1000` in `normalizeQueryParams`; nessun loop di paginazione; `success:true` senza warning | `lib/ExportAPI.js:38,208,593,679,790` | Qualunque consumatore `api_*` perde silenziosamente tutto oltre il record 1000 (il path utente data-exporter NON è affetto) | Bypass del clamp per gli `exportAs*` + regression test >1000 |
| 5 | **Keepalive leak post-area-search** — `startKeepAlive()` allo start, `stopKeepAlive()` SOLO nel handler di stop manuale; completamento naturale/abort non lo fermano mai | `background/index.js:1114,1125`; zero hit "keepalive" in area-search.js | Dopo ogni run completata da sola, l'alarm 30s tiene il SW vivo per sempre (batteria/risorse, vanifica il lifecycle MV3) | `stopKeepAlive()` in `finishTurbo` (o nel handler su `area_search_complete`) |
| 6 | **Harness browser test morto a HEAD** — `tests/email-scraper.test.js:2` importa `background/email-scraper.js` (cancellato) e `tests/sidepanel.test.js:28` importa `ui/sidepanel-debounce.js` (cancellato; un altro test ASSERISCE che non esista); un import fallito rigetta l'intero module graph di `tests/index.html` | `tests/index.html:165,167` | Tutti i 23 test browser non possono girare; il runner Node lo maschera perché esclude i `.test.js` | Ripuntare/rimuovere i 2 import; estendere lo scan orfani di run-wave4-cleanup a tests/ |
| 7 | **`finishTurbo` disonesto** — (a) su abort per 3 errori batch consecutivi, `startTime` è già null → duration epocale (~56 anni) nel dialog; lo stesso bug fu fixato in `broadcastProgress` ma non qui; (b) lo Stop utente passa SEMPRE per finishTurbo → alert "Area Search Complete! 🎉" anche su abort (nessun campo `reason` nel payload) | `area-search.js:3045,3174-3180`; `ui/area-search-modal.js:759` | UX ingannevole + stat finali corrotte | Guard su startTime + campo `reason: completed\|stopped\|aborted\|saturated` |
| 8 | **HTML malformato + funzione fantasma (UI)** — (a) `modal-footer` del settings annidato dentro `modal-body`, overlay `#settingsModal` mai chiuso (136 `<div` vs 135 `</div>`, contati meccanicamente); (b) `failed-modal.js:434` chiama `refreshStats()` che non esiste in tutto il repo — il typeof-guard lo rende un no-op silenzioso | `ui/sidepanel.html:604-703`; `ui/failed-modal.js:434` | DOM diverso dall'authored (padding/scroll del footer); stats non aggiornate dopo retry | Chiudere i div; sostituire con `window.GhostMapUI.loadStats()` |

### P1 — configurazione fantasma (la famiglia più importante della review)

Tutti e quattro condividono la stessa causa radice: **singleton first-config-wins + chiamate eager a module-load** che battono l'`initialize()` ufficiale, senza che il conflict-warning scatti (confronta solo chiavi presenti in `_authoritativeConfig`, che è `{}`).

| # | Bug | Verità verificata | Impatto |
|---|---|---|---|
| 9 | **AutoScaler gira coi DEFAULT, non con la config** (PARTIAL: il claim originale identificava il vincitore sbagliato) | Il vincitore non è jobQueue {min:2,max:8} né index.js {min:1,max:5}: è **`email-scraper-v2.js:61`** che chiama `getAutoScaler()` senza opzioni a module load, prima di tutti. Il singleton gira con i default del costruttore: **min=1, max=10, desired=3**. Entrambe le config "ufficiali" sono ignorate in silenzio; il commento M8-CONFLICT asserisce il contrario di ciò che accade | La concorrenza può scalare fino a **10** — il doppio del tetto di design (5) pensato per l'anti-detection |
| 10 | **`maxConcurrent` dalle impostazioni utente è write-only** | L'unica lettura in tutto il repo è la log line che fa eco al valore appena scritto (`[SETTINGS] maxConcurrent set to…`, index.js:1001). Il run loop legge esclusivamente `autoScaler.getConcurrency()` (jobQueue.js:546); nessun percorso chiama `autoScaler.setConcurrency()` dai settings. Bonus: la validazione settings ammette 1-10, il clamp AutoScaler è 2-8 — scollegati | Lo slider concorrenza nel settings UI **non fa nulla** (ma conferma "successo" nel log) |
| 11 | **SessionPool config-swallow** | `TabScraperFallback.js:89` chiama `getSessionPool()` a module load (catena: index→email-scraper-v2:36→TabScraperFallback), prima di `initializeSessionPool({maxErrorScore:5, maxAgeSecs:1800})` a index.js:344. Il pool gira con i default **3/3600**. Stessa classe del bug B4-1 già fixato nel modulo fratello — la regola documentata a email-scraper-v2:43-51 è violata dal vicino | I fingerprint ruotano **a metà della frequenza progettata**; le sessioni muoiono a 3 errori invece di 5 |
| 12 | **`loadConfig()` mai invocato** | Unica menzione fuori da config.js: un commento. La UI scrive `userConfig.selectors` su storage (sidepanel.js:1505) per un consumatore che non esiste | Gli **override selettori del settings UI sono una feature finta** — salvati e mai letti |

**Fix di famiglia (½ giornata):** vietare `getSessionPool()/getAutoScaler()` con e senza opzioni a module-load (lazy accessor dentro le funzioni), far sì che il conflict-detector warni anche con `_authoritativeConfig` vuota, collegare `update_settings` a `autoScaler.setConcurrency()`, chiamare `loadConfig()` nell'`initialize()` del SW (o rimuovere il write path dalla UI). Una regola ESLint custom (`no-restricted-syntax` sui getter singleton a top-level) previene le recidive.

### P1 — resa persa / compliance

| # | Bug | Verità verificata | Impatto |
|---|---|---|---|
| 13 | **Bypass robots via tab fallback** | `ROBOTS_TXT_DISALLOWED` viene lanciato per pagina, inghiottito dai catch, e il loop finisce con 0 email → `scrapeWithTab` parte **incondizionatamente** (trigger = `allEmails.size===0`, il reason loggato la etichetta erroneamente "possible JS obfuscation") e non controlla mai robots. In più `getCrawlDelay` è parsato e mai applicato (zero caller di produzione) | Compliance P1: i siti che vietano lo scraping via robots.txt vengono scrapati comunque con un tab reale. Inoltre ~1 popup window per ogni business senza email statica (≈50% dei batch) |
| 14 | **Half-open sotto-soglia in ENTRAMBI i circuit breaker** | Entry create con `openedAt:0` ⇒ il check elapsed-since-open è sempre vero e qualunque dominio con ≥1 failure entra in contabilità half-open; consumati i 2 tentativi, la copia email ritorna `true` per sempre (fino all'evict 1h) e la copia lib **escala a open con failures=5 e multiplier ×2**. Aggravante scoperta dal verificatore: in area-search `isCircuitOpen` è esposto come property **getter** ⇒ anche le sole letture consumano i tentativi half-open. Il check di soglia è su un ramo irraggiungibile in entrambe le copie | **Un singolo timeout transiente può bloccare un dominio intero** (e con esso tutti i business che lo condividono) per ore |
| 15 | **Double-accounting Cloudflare** (PARTIAL) | Path Cloudflare: markBad + recordCircuitFailure('CLOUDFLARE_PROTECTED') + recordRequest nel try, poi il throw atterra nel catch che li registra TUTTI di nuovo — e il secondo recordCircuitFailure usa il tipo DEFAULT, **sovrascrivendo lastError e degradando il cooldown da 5 a 3 min** (vanifica parzialmente il fix BUG-5). Correzione del verificatore: EMPTY_HTML invece registra **ZERO** circuit failure (né try né catch) ⇒ un dominio che ritorna sistematicamente HTML vuoto non va mai in cooldown — gap opposto e separato | 1 pagina Cloudflare = 2 failure di circuito + 2 error point di sessione (retire a 2 pagine invece di 3); combinato col #14, il falso blocco si amplifica |
| 16 | **Mismatch timeout 12s/36s detail-fetch** | L'observer aspetta 12s; il worst-case del fetcher è ~36.4s (3 tentativi × 10s + backoff 2s/4s + jitter) più l'attesa in coda a concorrenza 3 (il timer dei 12s parte al postMessage, PRIMA del dequeue). Al timeout il listener è rimosso, la risposta tardiva cade nel vuoto, e l'URL resta in `_detailFetchAttempted` per sempre. Aggravante: la risposta tardiva riuscita resetta `consecutiveFails`, mascherando la perdita anche dal kill-switch | Sotto pressione 429 la resa di enrichment degrada silenziosamente anche quando i fetch alla fine riescono |
| 17 | **Fallback R-STATE non inietta il detail-fetcher** (PARTIAL: perdita reale ma NON silenziosa — ogni timeout è loggato a info e broadcastato alla activity feed) | Il fallback (observer.js:303-323) inietta solo il watcher; nello scenario esatto per cui esiste (script MAIN del manifest non installati), ogni `gmp:detail:request` muore in timeout 12s | Niente enrichment telefono in scenario fallback | 
| 18 | **Celle griglia perse in silenzio (area search)** | I due `break` di `createTabsWithRecovery` abbandonano la coda non-tentata del batch senza traccia; `failedSearches` è solo loggato, mai ritentato; il `finally` fa comunque `completedSearches += batch.length`. In più: tab crashato = "scroll complete" e `extractEnhanced` ritorna `[]` su QUALUNQUE errore ⇒ i crash alimentano il contatore di early-termination come falsa "saturazione" | Celle mai visitate risultano completate; aree sotto-campionate senza alcun segnale |
| 19 | **factoryReset parzialmente disonesto** (PARTIAL) | `clearAllBusinesses` fallito → swallow + `status:'success'`; `deleteIndexedDB` **non rigetta mai internamente** (onerror/catch/timeout risolvono tutti). Correzioni del verificatore: 3 step sono fuori dai try/catch individuali e l'outer catch ritorna `error` se uno di quelli lancia — quindi non è "unconditional success", ma i due step più critici (DB) falliscono in silenzio | "Fresh start! 🎉" mostrato mentre i dati possono essere sopravvissuti |

### Derubricato dal passaggio avversariale

- **`onQueueEmpty` double-fire: REFUTED.** Il sito nel `finally` è guardato da `!this.isProcessing` e i due siti di fire sono complementi mutuamente esclusivi by design (commento H-3 nel codice). Il doppio fire nel drain naturale è provabilmente impossibile. Residuo: una finestra tripla-coincidenza solo su stop() utente durante la burst-cooldown sleep — merita al massimo un commento, non un refactor. *(Lezione: il guard c'era; il primo agente l'ha mancato. Il passaggio avversariale è servito.)*

---

## 3. MICRO — stato per sottosistema (sintesi; dettagli nei raw)

| Sottosistema | Salute | Punti di forza | Problemi chiave | Raw |
|---|---|---|---|---|
| **Background core** | 🟡 | Lifecycle MV3 onesto e documentato; message-validator pulito; persistenza eviction-safe esemplare (swState) | `handleMessage` = switch di 558 LOC/45 case con `const` che leakano tra i case; ~10 import morti; famiglia config-fantasma (§2 P1) | `01` |
| **Area search** | 🟡 | Eviction-safety (Proxy+respawn) ben progettata; fix geocodifica/AS-01/02/03 verificati presenti; griglia corretta | File da 3.504 LOC con god-loop da 360; integrità parziale dei risultati (#18); Stop bloccante fino a ~3.5 min; `getCoords` senza timeout di rete; CaptchaDetector che non guarda mai le pagine; SessionPool theater (sessioni consumate, fingerprint mai applicati ai popup) | `02` |
| **Scraping pipeline** | 🔴 | partitaIva SSOT reale; SessionPool/FingerprintGenerator ben strutturati; robots R12 allineato sull'UA (per il path fetch) | La famiglia più densa di bug funzionali (#1, #13-16); 4 copie vive dell'estrazione email + il canone morto; 2 circuit breaker divergenti; `scrapeEmailForBusiness` 618 LOC CC≥35; **fingerprint FF/Safari = bot-tell** (un UA Firefox esce con Sec-CH-UA Chromium veri: i forbidden headers non sono impostabili da `fetch()` — SUSPECTED spec-level, raccomandata wire capture) | `03` |
| **Content scripts** | 🟡 | SelectorEngine = il file meglio ingegnerizzato del repo (telemetria R10 + circuit breaker R16 + validatori R17); guard JSPB per-campo | Trigger R-DETAIL morto (#2); 35+ index JSPB hardcoded **senza alcuna telemetria di drift** (il pattern R10 esiste per i selettori DOM ma non per il layer più fragile); contatori `addressFound`/`ratingFound` dichiarati nei commenti e inesistenti nel codice; stringificazione multi-MB dell'accumulatore ogni 4s; CID_RE 16+16 hex strict nel watcher vs any-length altrove (join che può fallire silenziosamente) | `04` |
| **Lib infrastructure** | 🟢- | Layering pulito al 100%; urlNormalizer critico e ben difeso; sanitize.js ben fattorizzato; migrazioni DB pulite | `_saveBusinessOnce`/`_transaction` senza `transaction.onabort` (promise che non si settla mai su commit-abort — l'asimmetria col batch path è il tell); `getStats` = full-scan O(N) per ogni refresh 3s della UI; ~2.3 kLOC morte (vedi §5); webhook delivery interamente morta (registrabili, mai fired, e le azioni webhook bypassano l'API-key — QW-15 ancora aperto ma non sfruttabile oggi) | `05` |
| **UI** | 🟢- | XSS PASS a ogni sink; error boundary all'init; activity feed bounded | `handleBackgroundMessage` god-switch 354 LOC; polling 3s + push che triggera pull (IPC non debounced sotto burst); failed-modal carica l'INTERO DB e renderizza tutto in una stringa innerHTML; zero accessibilità modali (no Escape, no focus trap, no aria) | `06` |
| **Repo hygiene** | 🟡 | .gitignore ben commentato; devDeps pinnate; runner Node di qualità | **Zero ESLint/Prettier**; 7 `.DS_Store` + `.agent/` (34 file) + `package-lock.json` tracciati nonostante il gitignore; `Trend_ghost/` 4.4 kLOC archive-candidate; harness browser morto (#6); codebase-map: link rotto a TurboStateMachine.md + inventario LOC stantio | `07` |

---

## 4. NANO — le 15 funzioni più rischiose del repo

Classifica cross-sottosistema per (complessità × criticità × fragilità). LOC e ragioni complete nei raw.

| # | Funzione | Posizione | LOC | Perché |
|---|---|---|---|---|
| 1 | `scrapeEmailForBusiness` | email-scraper-v2.js:1352 | ~618 | God function: 4 strategie, 3 save path, circuit logic, mutazione dell'array del loop in corsa, 3 blocchi P.IVA-merge duplicati. CC≥35 |
| 2 | `injectHumanScroll` (closure in-page) | area-search.js:2375 | ~635 | Macchina a stati a 6 layer osservabile solo via window globals; non testabile; `HumanBehavior` omonimo del modulo con semantica diversa |
| 3 | `handleMessage` | background/index.js:752 | ~558 | Switch su ~45 azioni, handler inline misti a delegazioni, `const` senza graffe che leakano tra i case |
| 4 | `runTurboV3` | area-search.js:1652 | ~360 | 7 responsabilità in un try/catch/finally; la correttezza del `finally` dipende da commenti sparsi su 100 righe |
| 5 | `handleBackgroundMessage` | ui/sidepanel.js:1561 | ~354 | God-switch UI, dual-key `type`/`action`, payload flat/nested misti |
| 6 | `extractEnhanced` (closure in-page) | area-search.js:2018 | ~350 | `[]` su qualunque errore: crash indistinguibile da cella vuota; copia inline di normalizePhone (forzata, documentata) |
| 7 | `fetchWebsiteHTML` | email-scraper-v2.js:1045 | ~235 | Tripla responsabilità + la famiglia double-record (#15); l'unico choke-point di tutta l'anti-detection |
| 8 | `extractDetailFields` | SelectorEngine.js:573 | ~232 | 7 sotto-estrazioni locale-accoppiate (IT/EN), 7 `catch{}` silenziosi: il drift parziale del DOM è invisibile |
| 9 | `scrapeWithTab` | TabScraperFallback.js:558 | ~257 | Promise.race non-cancellabile; il timer 30s non viene MAI clearato → timer pendente + unhandled rejection a ogni fallback riuscito (il pattern di fix B4-5 esiste altrove e non fu applicato qui) |
| 10 | `extractEmailsFromDOM` (iniettata) | TabScraperFallback.js:1001 | ~210 | Serializzata: deve restare closure-free; 4ª copia di `_stripIdentifierPrefix`, 3ª di `cleanTLD` (senza parity gate) |
| 11 | `extractBusiness` | maps-state-watcher.js:368 | ~64 | 35+ JSPB index path in un return literal: la superficie più fragile dell'estensione, zero telemetria di drift |
| 12 | `extractFieldsFromBody` | detail-fetcher.js:137 | ~147 | Regex su corpo JSPB stringificato; anchor del rating auto-etichettato PROVISIONAL; i contatori di safety dichiarati nei commenti **non esistono** |
| 13 | `getStats` | lib/db.js:1137 | ~147 | Full-store cursor scan a ogni chiamata + `.then()` dentro callback del cursore; chiamata ogni 3s dalla UI |
| 14 | `_saveBusinessOnce` / `_transaction` | lib/db.js:642/548 | 51/24 | Manca `transaction.onabort`: un commit-abort (quota) = promise mai settled = pipeline DLQ appesa per sempre |
| 15 | `maybeAutoReloadForState` | maps-state-watcher.js:663 | ~92 | `location.replace` guidato da euristiche; la sola normalizzazione del sentinel-key sta tra l'utente e un reload-loop (già successo una volta) |

---

## 5. ATOMICO — duplicazioni, codice morto, idiomi

### 5.1 Codice morto (tutto grep-verificato, zero importer di produzione)

| Cosa | LOC | Nota |
|---|---|---|
| `lib/RequestContext.js` | 574 | Zero riferimenti ovunque, nemmeno commenti |
| `lib/EmailExtractor.js` | 977 | **Il paradosso del SSOT**: il "canone" documentato è l'unica copia che NON gira; l'audit ha persino hardenato (TLD-02) il file morto mentre le 4 copie vive divergono |
| `lib/TimerRegistry.js` | 398 | Nessuno crea MAI timer nel registry; l'unico consumer (area-search stop) svuota un bucket sempre vuoto — teatro |
| `lib/EmailValidator.js` | 277 | Zero import; l'unico "quality scoring" email del progetto è irraggiungibile |
| `ExportAPI.triggerWebhooks` + delivery | ~600 | I webhook si registrano/listano ma **non vengono mai chiamati**; il log "Webhooks Enabled" è fuorviante. Decidere: cablare o archiviare (e QW-15 con essa) |
| `db.batchSave` + `BatchSaveMutex` | ~150 | Production-dead; i fix B8-1/B8-5 proteggono un path che nessuno percorre |
| `background/email-scraping-controller.js` | 34 | Solo test |
| `content/gmb/scroller.js`, `ui/sidepanel-reset.js`, `forceCollectAll`, `parseXssiJson`, 13 export di utils.js, coda di metodi Statistics (~9), `AutoScaler.pause/resume`, 4 sottoalberi CONFIG, `getRotatingHeaders`+USER_AGENTS, cookie-API di SessionPool, `getCrawlDelay`, `CONFIG.detailFetch.maxHrefAgeMs`, `TAB_CONFIG.EXTRACTION_TIMEOUT`, … | ~700+ | Inventario completo nei raw 01-07 |
| **Totale stimato** | **≈ 3.7 kLOC** | + `Trend_ghost/` (4.4 kLOC, archive candidate confermata) e `scrapling-poc/` (6.7 MB non versionati, PoC concluso) |

### 5.2 Gruppi di cloni (cross-layer)

1. **Pipeline email ×4 vive + 1 morta** (DEBT-1, il debito più importante): offscreen / parseHTMLDirect / tab-injected / website-extractor + il canone morto. Capacità divergenti: il decoder Cloudflare-email esiste SOLO in offscreen — proprio il path di fallback (usato quando offscreen è in difficoltà) estrae di meno. `validTLDs` inline in index.js già divergente dal CONFIG.
2. **2 circuit breaker** con semantiche diverse (lib vs inline email-scraper); l'header di lib/CircuitBreaker.js dichiara una sostituzione mai avvenuta. Tabelle cooldown duplicate identiche → drifteranno.
3. **2 `parseHTMLInOffscreen`** (15s con requestId vivo vs 10s senza, morto ma esportato e importato).
4. **Prioritizzazione pagine ×3** con language-detection che disagree (`.ch` → tedesco vs subdomain analysis).
5. **UA pool ×3**: il sitemap fetch presenta una terza identità (Chrome 120 stantio) alla stessa origine nello stesso secondo della fetch fingerprintata — esattamente il tell di correlazione che R12 aveva eliminato per robots.txt.
6. **Box-Muller ×3**, **sleep ×2 evitabili**, **escapeHtml ×2 byte-identiche nella stessa pagina**, **CID-regex ×3** (quella di opportuni-auth senza il lookahead-hardening di BUG-2), **blocklist email export ×3** divergenti, **XSSI strip ×3**, **weekday parsing ×2**, **hours heuristics ×3**.

### 5.3 Idiomi

- **Magic numbers**: ~60 timeout/soglie inventariati nei raw, nessuna costante condivisa; la coppia 12s/10s è attivamente sbagliata insieme (#16).
- **Error handling in 4 dialetti**: string-sniffing con 4 liste diverse e overlap parziale (RETRY_ELIGIBLE_ERRORS / isBlockingError / isBlockingScale / getCooldownForError); tre contratti diversi per "failed" (rethrow / partial-result / swallow-and-save).
- **3 idiomi di lazy-singleton** diversi nello stesso layer + 1 eager — è l'eager a module-load la causa della famiglia P1.
- **Logging**: throttle che droppa (non coalizza) sopra 10 info/s; box-art di Statistics ogni 120s in broadcast; log "Module loaded" a ogni wake del SW.

---

## 6. PIANO DI REFACTORING — prioritizzato (impatto/rischio/effort)

### Fase 0 — Bug fix puntuali (1-2 giorni, rischio ~zero) ⚡
Gli 8 fix P0 di §2 + i 4 della famiglia config-fantasma + `transaction.onabort` in db.js + clear di `scrapeError` su successo in businessUpdates (re-listing infinito nel "Retry Failed"). Ognuno è ≤1h, indipendente, testabile. **Da fare prima di qualunque decomposizione.**

### Fase 1 — Purge del peso morto (1 giorno, rischio ~zero) 🧹
Cancellare i moduli a zero-importer (≈ −3.7 kLOC), archiviare `Trend_ghost/`, `git rm --cached` di `.DS_Store`×7/`.agent/`/`package-lock.json`, eliminare `proposta/` vuota, riparare l'harness browser (#6), sync `docs/codebase-map/` (link rotto TurboStateMachine, inventario, FINDINGS §7). **Decisione richiesta**: webhook delivery — cablare (+ chiudere QW-15) o archiviare i ~600 LOC.

### Fase 2 — Consolidamenti SSOT (3-4 giorni, rischio basso-medio) 🔗
1. **DEBT-1 finale**: rendere `lib/EmailExtractor` context-portable e importarlo da offscreen + parseHTMLDirect; la copia tab-injected resta inline (vincolo di serializzazione) ma con parity gate `cleanTLD` come quello esistente per `_stripIdentifierPrefix`. Porta il decoder Cloudflare su tutti i path. (2-3 gg)
2. **Unificare i circuit breaker** su lib/CircuitBreaker.js, fixando l'half-open sotto-soglia (#14) in un punto solo + dedup tabella cooldown. (1 gg)
3. **Spezzare il ciclo email-scraper⇄TabScraperFallback** (post-unificazione breaker) + rimuovere il `getSessionPool()` eager (#11). (2h)
4. **`classifyError()` tipizzato unico** al posto dei 4 dialetti string-sniffing; `recordOutcome()` chiamato una sola volta per tentativo (elimina strutturalmente la famiglia double-record #15). (1 gg)
5. Minori: pattern telefono SSOT (config→SelectorEngine), `PagePrioritizer` unico, escapeHtml condiviso, validTLDs da CONFIG, Box-Muller/sleep da utils, lookahead BUG-2 in opportuni-auth.

### Fase 3 — Decomposizioni strutturali (in ordine di ROI) 🏗️
| Target | Piano | Effort | Note |
|---|---|---|---|
| `handleMessage` → action table | ~12 handler inline estratti + `ACTION_HANDLERS` map; il dispatcher si riduce a validate→gate→lookup | 1 g | LOW risk, mechanical; fixa i `const` leak gratis. Il commento BGW-C2 nel codice già lo prescrive |
| `observer.js` → 4 moduli | state-bridge / detail-enrich / detail-fetch-bridge / url-ids (che uccide la triplicazione CID) | 1-2 gg | Già tutti ES module sotto il glob WAR — zero modifiche al manifest |
| `area-search.js` → 9 moduli | Façade che preserva l'intera superficie attuale (inclusi i 5 export test-only); ordine di migrazione in 5 step coi test verdi a ogni step (dettaglio completo in raw 02 §E) | 5-6 gg | ⚠️ 4+ test sono line-anchored o estraggono il sorgente via readFileSync: budgetare l'aggiornamento harness per step. La proposta archiviata in docs/archive/proposta ha i SEAM giusti ma codice da NON resuscitare (regredirebbe l'eviction-safety B3-1) |
| `sidepanel.js` → MessageBus + StatsStore + render puri | Pre-req abilitante: flip a `type="module"` (1h) che sblocca anche sanitize.js e il riuso di sidepanel-reset | 2-3 gg | + BaseModal condivisa (1g) che assorbe QW-8 e dà Escape/focus-trap/aria gratis |
| `ExportAPI.js` → 4 moduli | apiKeys / query / formats / webhooks lungo i banner esistenti; PRIMA decidere il destino dei webhook | 1-1.5 gg | |
| `jobQueue.js` → 3 moduli | persistence / domainLimiter / run-loop | 1.5 gg | MEDIUM risk: aggiungere test prima |
| `FetchStrategy` + `EscalationPolicy` | Il refactor strategico della pipeline scraping: direct/tab come strategie con contratto comune, parser come porta a 2 adapter, robots dentro la policy (chiude il bypass #13 strutturalmente) | 3-4 gg | Il più alto payoff singolo: fixa compliance + double-record + timeout drift in una mossa |

### Fase 4 — Miglioramenti strategici 🎯
1. **ESLint flat config** (devDep pinnata, project-local come da tua regola): `no-unused-vars` avrebbe trovato da solo ~15 finding; `import/no-cycle` il ciclo; regola custom anti-singleton-eager per la famiglia P1. **Il singolo investimento col miglior rapporto costo/prevenzione del repo.**
2. **Telemetria drift JSPB**: contatori per-campo non-null nel payload `gmp:state-map`, forward col flush `selector_telemetry` esistente, alert quando un campo >90% scende sotto soglia. Replica il pattern R10 (eccellente) sul layer più fragile che oggi ha zero rete di sicurezza. Implementare davvero (o cancellare) i contatori fantasma del detail-fetcher.
3. **Reality-check anti-detection**: wire capture una tantum per verificare il SUSPECTED F6 (forbidden headers: UA Firefox + Sec-CH-UA Chromium veri = bot tell). Se confermato: pool ristretto a profili Chrome-major-corrente o header rewrite via `declarativeNetRequest`.
4. **Re-enrichment queue**: i business 0-email sono terminali oggi; un retry post-cooldown (distinguendo sito-morto da transiente, cfr. diagnosi P.IVA: 19% siti morti, 5% fetch fail) recupererebbe resa misurabile.
5. **Performance**: `getStats` via contatori incrementali o cache (oggi full-scan O(N) ogni 3s); tick del watcher gated su visibility + dirty-flag (via la stringificazione multi-MB ogni 4s); drain/scroll-poll paralleli con `Promise.allSettled` (~12× sul wall time); failed-modal con fetch filtrata server-side + render incrementale.

---

## 7. Cosa NON toccare

- **`urlNormalizer.getCanonicalDbKey`** — critico, ben documentato, con warning do-not-refactor corretto. Ogni chiave primaria del DB passa di lì.
- **Il design eviction-safety di area-search** (Proxy + storage.session + respawn): il batch-redo è un trade-off deliberato e documentato. La decomposizione deve preservarlo, non "modernizzarlo".
- **`SelectorEngine`** — il file meglio ingegnerizzato del repo; da usare come modello (il piano telemetria JSPB è letteralmente "copia questo pattern").
- **`parseIPv6ToGroups`/guardia SSRF** — complessa ma fail-closed e pesantemente testata; non toccare senza la sua suite.
- **Il guard `onQueueEmpty`** — il passaggio avversariale ha dimostrato che il design è corretto (claim REFUTED).
- **Migrazioni db.js** — registry sequenziale pulito e guardato.

---

## 8. Indice degli artefatti

| File | Contenuto |
|---|---|
| `docs/forensic-review-2026-06-10/raw/01-background-core.md` | SW core: dispatcher, jobQueue, lifecycle, dead imports |
| `raw/02-area-search.md` | Macchina a stati TURBO, integrità risultati, piano split 9 moduli |
| `raw/03-scraping-pipeline.md` | Email/P.IVA/anti-detection, misure ReDoS, FetchStrategy |
| `raw/04-content-scripts.md` | Dual-world, JSPB, trust boundary, trigger morto |
| `raw/05-lib-infrastructure.md` | db/export/config/monitoring, dead modules, onabort |
| `raw/06-ui-layer.md` | Sidepanel/modali, taint analysis XSS, 29 azioni verificate |
| `raw/07-cross-cutting.md` | Dead weight, cloni, dependency graph, manifest, test health, tooling |
| `raw/08-adversarial-verification.md` | I 19 verdetti completi con evidenze e correzioni |

> **Nota di processo (regola codebase-map):** questo report è un artefatto di analisi, non un cambiamento di codice. Quando i fix della Fase 0/1 verranno implementati, ogni PR dovrà aggiornare `docs/codebase-map/` per i file di produzione toccati — incluse le correzioni già note: link rotto a `functions/lib/TurboStateMachine.md`, sezione fantasma in `layers/lib.md`, tabella inventario, FINDINGS §7 (coverage ormai migliorata), e i nuovi item qui scoperti da aggiungere a FINDINGS.

# GhostMap Pro — Mappa atomica dei flussi dati

> **Generata:** 2026-08-17 · review di secondo livello, 6 analisti paralleli, lettura integrale ~18k LOC produzione
> **Scopo:** ogni meccanismo, intreccio e passaggio di dati a livello atomico — con garanzie di consegna, connascence e failure modes per handoff.
> **Metodo:** ogni claim ha `file:line`; i sei report di segmento integrali sono in Parte II.
> **Nota:** questo documento è ANALISI, nessun fix applicato.

> ## ⚠️ Validità delle ancore — leggere prima di usare la Parte II
> Le ancore `file:line` di questo documento sono **esatte all'albero `fd44375~1`** (pre-wave di fix),
> verificato per campione il 2026-08-19. I 25 commit `fd44375..9af26cd` hanno spostato quasi tutto:
> su 43 ancore ricontrollate, **~12% risolve ancora, ~37% è drifted, ~51% descrive codice che non esiste più**
> (drift monotono per inserzioni a monte: `background/index.js` +114 righe a L724, +249 a L2893).
> Le ancore obsolete **non sono errori documentali**: sono i finding risolti.
> Per orientarsi nel codice ATTUALE usare i nomi dei simboli, non i numeri di riga.
> Stato per-finding: vedi §3 (colonna Stato, verificata a HEAD `9af26cd`).

---

# Parte I — Sintesi

## 1. La pipeline in 11 hop — garanzie di consegna

Il criterio che ordina tutto il sistema: **l'unico punto di idempotenza vera è IndexedDB** (merge atomico get+put su keyPath `googleMapsUrl`). Tutto ciò che a monte è at-least-once (retry, drain, duplicati) viene assorbito lì. Tutto ciò che è at-most-once **non ha rete di protezione**: dove si perde, si perde per sempre.

| # | Hop | Meccanismo | Garanzia | Dove si perde |
|---|---|---|---|---|
| 1 | `APP_INITIALIZATION_STATE` → accumulatore MAIN | lettura globale + DFS budgeted (msw:231-290) | best-effort snapshot | cambio framing XSSI = 0 risultati **silenzioso** (msw:742-750) |
| 2 | MAIN → ISOLATED (`gmp:state-map`) | postMessage, dedupe JSON ogni 4s | at-most-once, last-write-wins | listener non armato (mitigato da re-request) |
| 3 | observer → SW (`business_found`) | sendMessage + retry 3× + coda durevole localStorage | at-least-once* | *risposte errore applicative contate come successo (S3); race cross-tab sulla coda (S4) |
| 4 | SW → IndexedDB | `updateBusinessMerge` get+put in singola tx readwrite | **exactly-once effettivo** (dedup keyPath) | quota (fast-fail, mai DLQ); upgrade bloccato = init eterno (S5) |
| 5 | SW → jobQueue → email-scraper | typed jobs persistiti (local + ledger session) | at-least-once* | *finestra di backoff: job solo in closure `setTimeout` (S7); skip `circuit_open` = successo (S8) |
| 6 | scraper → siti esterni | fetch 8s / TabScraperFallback popup | best-effort con 3 circuit breaker | by design (72% dei siti non ha P.IVA, sito morto 19%) |
| 7 | HTML → parser | offscreen doc `parse_html` race 15s, fallback `parseHTMLDirect` | degradazione controllata | — (il fallback copre) |
| 8 | scraper → IndexedDB | `buildBusinessUpdates` dentro la tx | atomico, policy per-campo | — |
| 9 | detail-fetcher ISOLATED↔MAIN↔Google | postMessage correlato per `id`, timeout 40s | at-most-once per URL (`_detailFetchAttempted`) | enrichment sendMessage fallito = perso per la sessione (observer:573-582); kill-switch non persistito, reset senza canale |
| 10 | SW → UI | broadcast fire-and-forget, rate-limit 100ms, cap 64KB | lossy **by design** | drop burst + troncamento 64KB silenzioso; recuperato dal poll 3s |
| 11 | IndexedDB → CSV | `export_data` → risposta sendMessage → Blob download | — | **export API parallela = seconda verità** (13 colonne, senza filtro raggio) (S12) |

## 2. Gli intrecci cross-segmento

Questi sono i fili che attraversano più segmenti — dove i bug si annidano perché nessun modulo li vede per intero.

### I1. Il filo della chiave canonica (Connascence of Value, la più pericolosa del sistema)
`CID` (watcher, gate regex msw:637) → `googleMapsUrl` (observer) → `getCanonicalDbKey` (index.js:1469) → keyPath IndexedDB (db.js:112) → riga CSV. **Ogni** reader/writer deve canonicalizzare (index.js:1469, :1595, :1947, db.js:1093): la violazione storica ha causato la perdita silente enrichment v9.8.1. Nessun enforcement statico — solo disciplina.

### I2. Un solo punto di idempotenza, molte perdite senza rete
Duplicati assorbiti dal DB: retry `business_found`, drain coda durevole, LRU `processedUrls` (observer:68), batch rifatti post-eviction (AS:3550). Perdite **senza** recupero: enrichment R-DETAIL-FETCH fire-and-forget (observer:573), job in backoff a eviction (S7), risposte `init_pending`/`rejected` scambiate per successo (S3), append cross-tab sovrascritti (S4), kill-switch forward lossy (observer:219).

### I3. Cinque freni che non si parlano
CB per-dominio email (esv2:190, cooldown adattivo ×16), CB globale JobQueue (jobQueue:801), breaker per-worker website-extractor (we:237), breaker `_global_captcha_` area-search (AS:121), kill-switch detail-fetcher (df:417). Nessuna vista unificata; la UI vede solo `circuitOpen` del heartbeat fase-2. Il kill-switch non è persistito (index.js:1346 TODO) e il suo reset esiste solo come funzione console MAIN-world (df:581).

### I4. Connascence of Name a degree massimo, zero schema condiviso
~30 azioni UI + 59 case dispatcher + canali `gmp:*` + 32+ campi business + 57 colonne CSV: tutte stringhe duplicate a mano (unica eccezione: `API_MESSAGE_TYPES`, ExportAPI:50). Ogni rename è un cambiamento shotgun cross-world non verificabile dal compilatore.

### I5. Algoritmi duplicati (Connascence of Algorithm, sync manuale)
`_stripIdentifierPrefix` ×4 (EmailExtractor, parser.js:309, index.js:2097, TSF:1101 — DEBT-1); `cleanTLD` ×2; escaping CSV ×3 (utils.escapeCsv, failed-modal:552, wrapper `="…"`); `normalizePhone` inline nel page-realm (AS:2246) vs lib/phone-normalizer; `parseHTMLInOffscreen` ×2 con timeout diversi (index.js:2011 15s vs esv2:1377 10s); regex C.F. ×3.

### I6. Accoppiamento a superfici non possedute (Google/Chrome)
~40 indici posizionali JSPB con **3 sole canarie** su ~27 colonne CSV a rischio (msw:210-229; uno shift parziale che preserva lo slot CID spedisce valori plausibili-ma-sbagliati); formato `pb` di `/preview/place` hardcoded (df:96-115); matching per **substring dei messaggi d'errore Chrome** (content index.js:220-224); guardie install su flag `window.*` page-osservabili (msw:110, df:30).

### I7. Telemetria drift monca
`fallbackRecoveries` non è mai incluso nel payload postato (msw:793-796): il segnale "promuovi il path alternativo prima che gli export si corrompano" vive solo nella console MAIN. Le canarie nullano-e-contano ma il conteggio non raggiunge né SW né UI in forma persistente.

### I8. La pagina come attaccante tollerato
Il MAIN world è page-forgeable by design: flag install page-osservabili (msw:110, df:30), handler `gmp:detail:request` senza ricontrollo del feature-flag (df:534) — qualunque script della pagina può pilotare fetch autenticate verso `/maps/preview/place` (freni: concurrency 3 + kill-switch, che però scatta solo su *fail*). Le difese reali sono a valle: validazione payload SEC-01 (df:510-526), origin-check CT-4 (observer:191), range-guard BR-3 (observer:1167). È il modello di minaccia che lega I6 (guardie install su flag `window.*`) e il finding S2: il perimetro MAIN non è difendibile, la sicurezza effettiva vive nei validatori a valle.

## 3. Findings consolidati — SERI (12)

> **Stato fix:** tutti e 12 sono stati affrontati nella wave `fd44375..9af26cd` (piano: `SERI_FIX_PLAN.md`).
> La tabella qui sotto riporta l'esito di una **verifica avversariale indipendente a HEAD `9af26cd`**
> (2026-08-19): codice attuale letto per semantica, ricerca attiva di percorsi residui, esecuzione dei
> 12 test di regressione (tutti verdi). La descrizione originale del finding resta nella tabella successiva.

| # | Stato verificato | Residuo aperto (se presente) |
|---|---|---|
| S1 | ✅ CHIUSO | contatore `accumulatorVersion` + dirty-check O(1); resta uno `JSON.stringify(state)` solo sul ramo diagnostico 0-business (rate-limit 30s) |
| S2 | ⚠️ **CHIUSO-PARZIALE** | il gate esiste ma è **aperto nella configurazione di default**: `lib/config.js` `detailFetch.enabled: true` → `observer` posta `{enabled:true}` in `start()` → il latch `extensionConfigEnabled` non viene **mai** rimesso a false (nessun push `{enabled:false}`, nemmeno in `stop()`). Dopo l'avvio di una scrape lo scenario originale è di nuovo possibile. Vedi nota architetturale sotto. |
| S3 | ✅ CHIUSO | `_isDeliveredResponse` + tassonomia allineata al dispatcher; test comportamentale |
| S4 | ✅ CHIUSO (R6, `429f1d5`) | Web Lock + merge non distruttivo eliminano la sovrascrittura cross-tab. Il percorso di perdita segnalato dalla review (`setItem` solo dopo il grant del lock, chiamanti fire-and-forget) era reale ed è stato riprodotto: R6 riporta la scrittura **sincrona** in testa e tiene il lock solo per il reconcile (re-append se un altro tab l'ha cancellata). Copertura: `tests/run-r6-append-sync-durability-node.mjs`, 12 check incl. "tab ucciso mentre un altro tab tiene il lock" e pin sull'ordine sorgente |
| S5 | ✅ CHIUSO | `onblocked` + grace 3s, `onversionchange`, settle-once, reset di `initPromise` |
| S6 | ✅ CHIUSO | single-flight + primo batch accodato in-tick, con la rete di dedup M12 a valle |
| S7 | ✅ CHIUSO | persist **prima** del timer di retry + scrub su clear (no resurrezione) |
| S8 | ✅ CHIUSO | `circuit_open` ora lancia un errore retry-eligible invece di risolvere come successo |
| S9 | ✅ CHIUSO per rimozione | test solo source-grep (difendibile: il fix È una rimozione). Da registrare: l'area search non ha più alcun segnale di rotazione sessione — scelta consapevole, le finestre portano il fingerprint reale del browser |
| S10 | ✅ CHIUSO (S10-bis) | il segnale c'era già (warning per batch + `cellsNotSearched`); il rilievo sul breaker inarrivabile era corretto — `reportSuccess()` azzerava a ogni batch lo stesso contatore su cui S10 accumulava. Causa radice: un contatore per due segnali indipendenti ("Chrome ha aperto una finestra" non dice nulla su un interstitial di Google). Fix: contatore `consecutiveCaptchaHits` dedicato, reset solo su celle che hanno restituito risultati (evidenza reale contraria), soglia/broadcast invariati; `tests/run-s10bis-captcha-evidence-sticky-node.mjs` (11 check, incl. hit-hit-`reportSuccess()`-hit → breaker aperto) |
| S11 | ✅ CHIUSO | predicato condiviso lato SW + payload slim + wrapper con timeout |
| S12 | ✅ CHIUSO | `exportAsCSV` delega a `generateCSV` (parità byte-identica verificata dal test, BOM e scarto raggio inclusi). Resta un terzo generatore diagnostico a 6 colonne in `ui/failed-modal.js`, fuori scope |

**Nota architetturale su S2 (perché non è patchabile dove è stato patchato).** Il commento nel codice
è onesto: il canale `gmp:detail:config-state` è page-forgeable, ma forgiarlo non concede nulla che la
pagina non possa già fare impostando `window.__gmpEnableDetailFetch = true` — stesso dominio di fiducia.
Il punto è che **nessun gate posto nel MAIN world può chiudere S2**, e per la stessa ragione un "nonce
condiviso ISOLATED→MAIN" non aiuta (arriverebbe via postMessage, che la pagina può ascoltare).
È l'intreccio I8: il perimetro MAIN non è difendibile. L'unica chiusura reale è architetturale —
spostare la fetch autenticata fuori dal mondo della pagina (SW/offscreen, con l'ISOLATED che detiene
la capability) — quindi va trattata come decisione di prodotto, non come bug aperto.

| # | Segmento | Finding | Evidenza |
|---|---|---|---|
| S1 | Cattura | Change-detection via `JSON.stringify` dell'intero accumulatore ogni 4s sul main thread di Maps; multi-MB al cap 5000 business | msw:781 |
| S2 | Cattura | Handler `gmp:detail:request` non ricontrolla il feature-flag: qualunque script di pagina può pilotare fetch autenticate `/preview/place` (freni solo conc-3 + kill-switch su *fail*) | df:534-560 |
| S3 | Bridge | Risposte applicative d'errore del SW (`init_pending`, `rejected`) trattate come consegna riuscita: business **perso e rimosso** dalla coda durevole | content index.js:153-158, 184-188 ↔ bg index.js:806-824 |
| S4 | Bridge | Race cross-tab sulla coda localStorage: riscrittura di tab A cancella gli append di tab B (single-flight solo per-tab) | content index.js:102, 163 |
| S5 | Dispatcher | `_openDatabase` senza `onblocked`/`onversionchange`: upgrade bloccato = `initPromise` mai risolta, ogni azione risponde `init_pending` per sempre | db.js:396-434 |
| S6 | Dispatcher | TOCTOU su `startEmailScraping`: guard poi `await` multipli prima di `addJobsInBatches` → doppio start = job duplicati | index.js:1741-1803 |
| S7 | Arricchimento | Job in retry-backoff vive solo nella closure `setTimeout` (già rimosso da activeJobs e ledger): eviction nel backoff = job perso silenziosamente | jobQueue.js:762-778, 818-821 |
| S8 | Arricchimento | Skip `circuit_open` ritorna `{skipped:true}` senza save né retry; la JobQueue lo conta successo → business mai arricchito nella run | esv2:1468-1486 ↔ jobQueue:726-737 |
| S9 | Area search | SessionPool è teatro: la session ottenuta (AS:1134) non è mai consumata né marcata good/bad — churn di sessioni, zero effetto sul traffico reale | AS:1134, 1178, 1902 |
| S10 | Area search | `CaptchaDetector.checkForCaptcha` mai invocato: il breaker CAPTCHA scatta solo su fallimenti di creazione finestra; una pagina "unusual traffic" produce 0 estratti senza segnale | AS:126, 1205 |
| S11 | UI | failed-modal carica l'intero DB nella risposta sendMessage, due volte, con sendMessage raw senza timeout (anti-pattern già eliminato altrove da B10-3) | failed-modal:201, 474, 277 |
| S12 | Export | Export API divergente dall'export UI: 13 colonne vs 57, nessun filtro out-of-radius, niente BOM — stesso DB, due verità | ExportAPI:559-652 vs data-exporter:229, 273-277 |

**Verdetto editoriale — Nessun BLOCKER:** i path di scrittura critici (dedup, enrichment, DLQ) sono tutti su merge atomico con semantica di precedenza esplicita. Conteggio complessivo della review: 12 SERI · 17 MEDI · i minori restano nei report di segmento (Parte II).

## 4. Findings MEDI (17)

> **Stato fix:** vedi `SERI_FIX_PLAN.md` — molti finding qui descritti sono stati risolti dopo la stesura (2026-08-18); questo documento fotografa il pre-fix.

1. **Reset kill-switch inesistente dal lato giusto** — documentato "called from ISOLATED" ma esiste solo come `__ghostMapDetailFetcherReset` MAIN-world console; dopo 3 fail transitori (wifi flap) l'enrichment resta morto fino a reload (df:20-21, 581).
2. **`fallbackRecoveries` mai spedito** — telemetria drift solo in console MAIN (msw:793-796).
3. **Commento bugiardo sul network interceptor** rimosso in v9.8 nello stesso file (msw:775 vs 1124).
4. **Path `reviewSnippet` incoerente header vs codice** (msw:72 vs 687).
5. **Poll morto dopo 5 min** se nessun nuovo `gmp:state-map-request` (msw:858-879).
6. **Enrichment R-DETAIL-FETCH senza retry** e marker permanente (observer:517, 573-582).
7. **Filtro `gmp:detail:response` incoerente** — usa il source-check dichiarato inaffidabile nello stesso file, senza origin (observer:607 vs 178-185).
8. **Telemetria selettori a doppio conteggio** su ack perso (observer:866 ↔ index.js:855).
9. **`update_settings` si auto-annulla**: `loadSettings()` riapplica i raw persistiti sopra i valori appena clampati; `rateLimit` non clampato al load (index.js:1089, 611-617).
10. **`update_config` risponde `undefined`** (index.js:896).
11. **Refcount keepalive in-memory**: post-eviction il primo stop cancella l'alarm del flusso concorrente ancora attivo (index.js:2893).
12. **Nessuna dedup per canonicalUrl in coda job**: doppio start accoda lo stesso business N volte (jobQueue:1140-1182).
13. **Recovery ri-esegue job già completati**: la factory non controlla `fresh.emailScraped` (index.js:216-228).
14. **`ROBOTS_TXT_DISALLOWED` conteggiato come system-failure** per AutoScaler (esv2:1351-1355).
15. **Cella fallita in estrazione invisibile**: tab crashata = completata con 0 risultati, non entra in `cellsNotSearched` (AS:1869-1872, 2492).
16. **Run-state UI non ripristinato** alla riapertura sidepanel: "Idle" e Start abilitato durante run attivo (sidepanel:213-247); area-search-modal invece si risincronizza.
17. **Troncamento silenzioso broadcast >64KB** (index.js:2805-2811) + spacing utente >6.9 km non onorato coerentemente in validazione (AS:905 vs 3456) + progress `currentBatch` che salta indietro ogni 5 batch per il cleanup H-002 (AS:2094) + refresh fantasma post-area-search (modal:716-724).

## 5. Censimento codice morto / dormiente

| Elemento | Stato | Evidenza |
|---|---|---|
| `ui/sidepanel-reset.js` | **MORTO** — zero riferimenti in ui/ e manifest | grep 2026-08-17 |
| `parseXssiJson` | morto nel flusso runtime, commento fuorviante | df:121-129 |
| `CaptchaDetector.checkForCaptcha` | definito, mai invocato | AS:126 |
| 7 gruppi di case nel dispatcher sidepanel (`stats_update`, `scraping_failed`, `website_progress`, `website_extraction_complete`, `email_scrape_progress`, alias camelCase `newBusiness`/`emailFound`) | nessun mittente nel repo | sidepanel:1677-1790 |
| 13 handler SW senza mittente UI (tra cui `export_urls`, `update_config`, `drain_save_dead_letter`, `api_get_key`…) | raggiungibili solo via API/console; 9 marcati `@deprecated` dal 2026-05-07 e ancora vivi | index.js §routing |
| `offscreenCreating` in index.js:231 | shadow morto del lock reale in offscreen-manager | index.js:231 |
| Ramo Cloudflare homepage | irraggiungibile; se mai raggiunto contraddice `RETRY_ELIGIBLE_ERRORS` | esv2:1532-1534 |
| `parseHTMLInOffscreen` duplicato esportato | non usato nel flusso, drift latente (timeout 10s vs 15s) | esv2:1377 |
| `lib/EmailExtractor.js` (classe) | non usata nel segmento enrichment; il suo `_stripIdentifierPrefix` è una delle 4 copie | DEBT-1 |
| Ramo fallback `getFirstValid` | scaffolding dormiente **by design** (W1, path single-candidate) | msw:328-341 |
| `stats.withEmail` in area search | resettato senza il campo, mai incrementato | AS:1022 vs 308 |

Sul fronte "codice non commentato": non è un problema di questa codebase (densità 30–42% sui moduli caldi). Il problema reale è l'opposto: **commenti che mentono** (msw:775; df:20-21; commento "Also persist to storage" falso in index.js:1089; commento "every 5 seconds" errato in modal:720).

## 6. Priorità suggerite (ottica minimize-entropy)

1. **S3 + S4** (bridge): sono le uniche perdite di dati *raccolti* — ispezionare `response.status` prima di rimuovere dalla coda durevole; lock cross-tab (es. `navigator.locks` o chiave con nonce).
2. **S7 + S8** (arricchimento): persistere il job in backoff nel ledger; `circuit_open` → re-enqueue con delay, non successo.
3. **S5** (db): handler `onblocked`/`onversionchange` + timeout su `initPromise`.
4. **S9 + S10** (area search): o si cabla davvero SessionPool/CaptchaDetector o si rimuovono — lo stato attuale è il peggiore dei due mondi (costo senza beneficio, falsa fiducia).
5. **S12** (export): unificare le due verità (filtro e colonne condivisi tra UI e API).
6. **I4/I5** (connascence): estrarre le costanti action e de-duplicare i 4 `_stripIdentifierPrefix` — riduce il degree prima che il prossimo rename lo paghi.

---

# Parte II — Le sei mappe di segmento (integrali)

*Report degli analisti, verbatim. Ogni claim ha file:line.*

## II.1 — Cattura MAIN-world (maps-state-watcher, detail-fetcher, loader)

### Iniezione / bootstrap
- **manifest.json:53-58** — `maps-state-watcher.js` + `detail-fetcher.js` iniettati in `world: "MAIN"`, `run_at: document_start`, solo su origin Maps.
- **content/gmb/loader.js:14-19** — loader ISOLATED-world: `import(chrome.runtime.getURL('content/gmb/index.js'))` dinamico → carica observer.js e tutto il grafo ES-module (che deve restare in `web_accessible_resources`, manifest.json:64-67). Fallback errori solo `console.error` (loader.js:20-26) — se l'import fallisce (404 WAR) il lato ISOLATED muore silenziosamente per l'utente.
- Guardie idempotenza MAIN: `window.__gmpMapsStateWatcherInstalled` (msw:110-111), `window.__ghostMapDetailFetcherInstalled` (df:30-31). Sono flag **page-observable**: la pagina può pre-settarli e disattivare l'install.

### Handoff: `window.APP_INITIALIZATION_STATE` → accumulatore MAIN
- **Meccanismo**: lettura globale + `findJspbPayload` (msw:231-290): DFS depth≤20, `NODE_BUDGET=200_000` (msw:246), WeakSet anti-cicli; cerca la stringa più lunga >1000 char con prefisso XSSI `)]}'` (msw:260-261). Budget esaurito → warn `[R-STATE]` (msw:287) e candidato parziale.
- **`mergeFromInitialState`** (msw:742-750): `raw.slice(raw.indexOf('\n')+1)` → `JSON.parse` (catch → return 0, **perdita silenziosa** se Google cambia il framing XSSI) → `mergeFromParsedJspb` (msw:716-735): walk ricorsivo, riconosce business da `node[1]` array con `length>10` (Connascence of Position, msw:722) → `extractBusiness`; **first-occurrence-wins** per CID (msw:724), cap `ACCUMULATOR_CAP=5000` (msw:148,725).
- **Trigger/cadenza**: `tick()` ogni `POLL_INTERVAL_MS=4000` (msw:114,1160); stop dopo `MAX_POLL_MS=5min` (msw:115,858-863). **Re-arm**: messaggio `gmp:state-map-request` dall'ISOLATED (msw:866-879) resetta `lastMapJson=''`, `pollStartedAt`, riattiva l'interval e fa un tick immediato. Filtro solo `event.source !== window` (msw:867), nessun origin-check inbound (accettabile: request senza payload, SEC-01 msw:869-874).
- **Validazione**: gate CID `CID_RE=/^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i` su `inner[10]` (msw:116,637-638) — record senza CID valido scartato interamente.

### Estrazione JSPB — indici posizionali (CoP, strong, cross-org con Google, degree ~40 campi)
- Tutti i path sono `inner[N]...` documentati in header msw:26-87 e usati in `extractBusiness` (msw:635-704). Chiave: cid `[10]`, title `[11]`, placeId `[78]`, kgId `[89]`, lat/lng `[9][2]/[9][3]`, addr `[39]/[18]/[2][0-1]/[82][1]`, city `[166]`, province `[183][1][5]`, phone `[178][0][*]` (extractPhone msw:438-452; E.164 = variante con discriminatore `v[1]===2`, pickE164 msw:426-433 — CoM sul magic number 2), website `[7][0-1]`, reservation `[46][0]`, categorie `[13]/[76]`, rating `[4][7]`, reviews `[4][8]` con fallback parse da `[4][3][1]` (msw:643, parseReviewsCount msw:413-419 — CoA sui separatori it/en), priceHistogram `[4][9][0]` (msw:563-579), reviewSnippet `[142][1][0][1][0][0]` (msw:687 — **il path nel codice differisce dall'header** che dice `[142][1][0][0][0][0]`, msw:72), hours/status `[203]`, foto `[37][0][0][6][0]`, owner `[57]`, serviceOptions `[100][1]` (present = `opt[2][0]===1`, msw:471 — CoM), orderOnline `[75][0]` con discriminatore `E[0]===4` e URL a `E[5][1][2][0]` (msw:501-516), creditCards = relabel di `[100][1]` con `cat[0]==='payments'` + fallback locale-fragile `/pagam|payment/i` (msw:541-542).
- **FIELD_PATHS** (msw:355-407): tabella dichiarativa per i campi drift-prone, tutti **single-candidate**: ratingDecimal `[4,7]` (validator 0-5 finito, canaryOnMiss:true), countryCode `[243]`, postcode `[183,1,4]`, openStatusShort/Full `[203,1,8,0]/[203,1,4,0]`, hoursWeeklyRoot `[203,0]`, orderOnlineUrl `[5,1,2,0]` relativo all'entry (validator `HTTP_URL_RE`).
- **getFirstValid** (msw:328-341): primo candidato presente+valido; se vince un candidato i>0 → `_recordFallbackRecovery`; se tutti presenti-ma-invalidi e `canaryOnMiss` → `_recordCanaryFailure`. Con path singoli, oggi il ramo fallback è scaffolding morto (per design W1).
- **Drift canaries** (`applyDriftCanaries`, msw:210-229): 3 ancore — countryCode `^[A-Z]{2}$`, ratingDecimal ∈[0,5], postcode `^\d{5}$` solo se countryCode==='IT'. Valore implausibile → **nullato, mai spedito** + `_driftStats.canaryFailures[field]++`. Warn console rate-limited ≤1/30s. **Failure mode**: uno shift parziale d'indice che preserva lo slot CID spedisce valori type-correct-ma-sbagliati in ~27 colonne CSV per i campi NON coperti dalle 3 ancore (rischio dichiarato a msw:150-154).

### Handoff MAIN → ISOLATED (`gmp:state-map`)
- `window.postMessage({type:'gmp:state-map', payload:{ map, businesses, size, phoneSize, ts, drift:{canaryFailures, recordsChecked} }}, location.origin)` (msw:785-798). `map` = shim legacy CID→`{formatted, canonical}` (msw:758-768); `businesses` = catalogo completo keyed-by-CID lowercased.
- Post solo se `JSON.stringify({b,m})` differisce da `lastMapJson` (msw:781-783) — change-detection per serializzazione integrale, costo O(size) ogni 4s. `drift.fallbackRecoveries` **non incluso** nel payload.
- CoN (strong, cross-world): stringhe canale `'gmp:state-map'`/`'gmp:state-map-request'` e nomi campo; nessun versioning del contratto.

### Auto-reload SPA + hook history
- **maybeAutoReloadForState** (msw:940-1031): su `/maps/(search|place)/`, dopo 1500ms, se `JSON.stringify(state).length < 100_000` E nessun payload JSPB E accumulatore < 20 business → `location.replace` strippando i query param SPA-entry. Anti-loop: sentinel sessionStorage per pathname normalizzato + cap `RELOAD_MAX_PER_SESSION=2` (msw:954).
- **installUrlChangeWatcher** (msw:1075-1122): monkey-patch `history.pushState/replaceState`, dispatch `Event('gmp:urlchange')` — contratto cross-world implicito, è anche il trigger R-DETAIL dell'observer. Self-heal ogni 5s (interval mai clearato).

### Detail-fetcher
- **Trigger**: `{type:'gmp:detail:request', id, payload:{cid, fid, placeId, lat, lng}}` (df:531-560). Filtri: `event.source===window`, poi **isValidDetailPayload** (df:510-526): lat/lng in range, placeId `^[A-Za-z0-9_-]+$` ≤256, cid regex ≤64, fid ≤128 senza `[\x00-\x1f!?&#]`. **Nessun origin-check inbound**.
- **Endpoint**: `buildDetailUrl` (df:96-115) → `GET /maps/preview/place?...pb=!1m21!1s<cid>...` — CoA fortissima col formato pb (viewport hardcoded df:104). `fetch(url, {credentials:'include'})` timeout 10s.
- **Rate limiting**: concurrency 3 (df:439-463), jitter 50-150ms, retry ≤2 backoff 2s/4s/8s (df:414), 429/503/body non-XSSI = rate-limit; 400 non-retryable. **Kill-switch** dopo 3 fail consecutivi (df:417-435), broadcast `gmp:detail:kill-switch`; reset solo `window.__ghostMapDetailFetcherReset` MAIN-world (df:581-597).
- **Parsing**: regex sul body stringa (df:137-326) — phone E.164/nazionale, address ZIP-anchored con prefissi stradali solo italiani (CoA con lingua/paese), website con blocklist + de-escape, rating/reviews ancorati con corroborazione, hoursRaw cluster-detection 7 giorni. `parseXssiJson` (df:121-129) mai usata.
- **Uscita**: `{type:'gmp:detail:response', id, ok, status, fields:{phone?, address?, website?, rating?, reviewCount?, hoursRaw?, hoursDaysFound}, latencyMs, bodyKB, error}` (df:549-558). Flag bridge `gmp:detail:flag-state`/`flag-request` (df:488-498); il handler request **non ricontrolla il flag**.

### Problemi rilevati (II.1)
- **SERIO** — msw:781: stringify integrale ogni 4s (S1). **SERIO** — df:534-560: no re-check flag (S2).
- **MEDIO** — msw:72 vs 687 (path reviewSnippet incoerente); msw:793-796 (fallbackRecoveries non spedito); df:20-21+581 (reset kill-switch senza canale); msw:858-879 (poll morto dopo 5min).
- **MINORE** — flag install page-osservabili; parseXssiJson dead; interval integrity-check mai clearato.

## II.2 — Bridge ISOLATED-world (observer, content index, message-validator)

### H1. MAIN → ISOLATED: state-map
- `_stateMessageListener` (observer:174-252). Payload: `{type:'gmp:state-map', payload:{map:{<cid>:{formatted,canonical}}, businesses:{<cid>:{32+ campi}}}}`.
- Richiesta iniziale a observer:256; re-arm ogni 4 min (observer:282-293); fallback self-inject dopo 3s se mappa vuota (observer:312-327).
- **Garanzie**: at-most-once, last-write-wins: ogni post sostituisce integralmente `_stateCidPhoneMap`/`_stateBusinessMap` (observer:230, 240). Nessun ack. Idempotente.
- **Guardie**: strict origin equality (observer:191, CT-4); schema-check debole; range-guard BR-3 su lat/lng al consumo (observer:1167-1168) perché il bridge è page-forgeable by design.

### H2. Flag e kill-switch detail-fetcher
- `gmp:detail:flag-state` → cache locale (observer:199-203). `gmp:detail:kill-switch` → inoltro a SW `detail_fetcher_kill_switch` (observer:210-224); handler SW = log+forward (bg index:1349-1358). **At-most-once, lossy**: `.catch(()=>{})` a observer:219; persistenza annotata come TODO (bg index:1346-1347).

### H3. R-DETAIL-FETCH request/response
- Request `{type:'gmp:detail:request', id:'gmp_<ts>_<rand>', payload:{cid,fid,placeId,lat,lng,query}}` (observer:601-625); ids da `_idsFromUrl` (447-463). Response: listener one-shot correlato per `id`, filtro `event.source !== window` (607) — incoerente col commento 178-185, nessun check origin. Timeout 40s.
- At-most-once per URL via `_detailFetchAttempted` (516-518); solo `error==='timeout'` rimuove il marker (535-537). Gate a 4 vie flag (495-508) + skip se `business.phone` presente (510).
- Esito → SW `business_enrichment` `{googleMapsUrl, fields:{phone,website,address,rating,reviewCount,hoursRaw,hoursDaysFound,latitude,longitude}}` (observer:540-579). Fire-and-forget, nessun retry.

### H4. R-DETAIL (pannello dettaglio)
- Trigger: `popstate` + `gmp:urlchange` (observer:670-671), debounce 1200ms (715). Dedup sessione `_enrichedUrls` (836-843).
- Payload `{googleMapsUrl, fields:{placeId,description,claimStatus,lastUpdatedByOwner,reviewThemes,reviewDistribution,phone,…}}` (observer:780-803), sanitizzato, telefono validato.
- Quasi-at-least-once: marca enriched solo dopo callback senza `lastError` (805-817). Lato SW: retry-queue per la race enrichment-prima-di-found (bg index:1609-1610, ~2-3%).

### H5. `business_found` (uno-per-messaggio)
- MutationObserver (observer:122-129) → `checkForBusinesses` (974-995) → IntersectionObserver o fallback → `processingQueue` (cap 50.000, drop oldest 10% con solo warn, 1025-1030) → `processQueue` seriale pacing 10ms (1050-1078) → dedup `processedUrls` LRU 10k → `extractBusinessData` (merge DOM-wins/state-fills, 1121-1197) → `handleNewBusiness` (content index:177).
- `chrome.runtime.sendMessage({action:'business_found', payload})` non awaitato (240) → invii concorrenti, nessuna garanzia d'ordine. Retry 3× backoff 200/400/800ms solo su errori transient riconosciuti per substring (content index:219-231). Non-transient → coda durevole.
- At-least-once con duplicati possibili (assorbiti dal dedup keyPath DB).

### H6. Coda durevole PENDING_BUSINESSES
- `'gmp:pending_businesses'`, cap 100 entry (~100KB) FIFO-drop (content index:100-101, 117-130). Drain single-flight per-tab (102), invio sequenziale, re-queue falliti, riscrittura atomica (163). Trigger: load (257), interval 60s, visibilitychange, flush opportunistico, pagehide/beforeunload (271-279).
- Failure: quota localStorage → perdita silenziosa (125-129); JSON corrotto → coda azzerata (110-114).

### H7. `selector_telemetry`
- Flush 60s + flush in stop() (observer:151, 899-903). Reset contatori solo su `response.ok` (866-869). SW accumula additivamente (bg index:846-864). Ack perso + ingest riuscito → doppio conteggio.

### H8. Validazione lato SW
- `validateMessageSender` (message-validator:21-44): rifiuta `sender.id` mancante o ≠ runtime.id; azioni distruttive solo da pagine estensione (36-41). Non valida payload shape né sender.url. Rifiuto = risposta normale `{error, status:'rejected'}`. Init-gate 10s → `{status:'init_pending'}` (bg index:816-823).

### Problemi rilevati (II.2)
- **SERIO** — S3 (errori applicativi = successo, content index:184-188, 153-158). **SERIO** — S4 (race cross-tab, content index:102, 163).
- **MEDIO** — enrichment senza retry + marker permanente; filtro response incoerente; telemetria doppio conteggio.
- **MINORE** — quota localStorage silenziosa; kill-switch lossy; drop 10% processingQueue; duplicati oltre LRU 10k.

## II.3 — SW dispatcher + persistenza (index, db, swState, mutex, offscreen-manager)

### Topologia
- Listener unico `chrome.runtime.onMessage` → bg index:724, guardia `responseSent` + timeout canale 25s (728-735), `return true` (755). `handleMessage` (791): `validateMessageSender` (806), init-gate `_waitForInit(10000)` bypassato solo da ping/heartbeat (817-823). Init fire-and-forget `_initializePromise` (570) + retry via `chrome.alarms 'gmp-init-retry'` (476, 488).

### Routing — 59 case + default (826-1363)
- Lifecycle (3): ping, heartbeat, log_message. Cattura (6): business_found :834, business_enrichment :837, selector_telemetry :846, save_business_batch :868, import_url_batch :872, detail_fetcher_kill_switch :1349. Arricchimento (11): start/stop/resume_email_scraping :898-904, drain_save_dead_letter :918, retry_failed_businesses :930, extract_missing_websites :1196, pause/resume/stop_website_extraction :1199-1208, get_website_extraction_status :1212, get_businesses_without_website :1217. Area search (5): :1170-1192. Export/API (17): export_data :988, export_emails_markdown :991, export_urls :996, 11 `API_MESSAGE_TYPES.*` :1293-1304, api_get_key :1306, api_regenerate_key :1311, sync_to_opportuni :1316. Stats/UI (11). Settings/gestione dati (6): update_config :879 (deprecato), update_settings :1024, clear_data :1093, delete_business :1096, delete_business_batch :1111, factory_reset :1135. 9 case `@deprecated` ancora vivi.

### Flussi principali
1. `business_found` → `handleBusinessFound` :1459: canonicalizza :1469, `getBusiness` fuori tx :1476; merge `fillHolesPatch` :1493/:1515 (raced → `duplicate` :1524).
2. AreaSearch → `handleBusinessBatch` (DI via `setSaveHandler` :580) → loop seriale :1696; errore non-quota → DLQ :1721; quota → solo contatore :1717.
3. `business_enrichment` :1586: riga assente → `enrichmentRetryQueue` (500ms/1s/2s, expiry 30s) :1613; drain post-save :1532 con re-enqueue (BR-4) :1542; merge `computeEnrichmentPatch` in tx :1662-1666.
4. Email: `startEmailScraping` :1738 → cursor scan (db:760) → job tipizzati `{canonicalUrl,url}` (216-228, 1951 — factory ri-legge il record fresco al restore); URL invalidi → skip-update :1889.
5. Parse: SW → offscreen `{action:'parse_html', target:'offscreen', requestId, payload:{html,url}}` :2035-2039, race 15s, verifica source+requestId :2053-2057; fallback `parseHTMLDirect` :2126.
6. Progress: `onJobComplete` :641 → broadcast :659 + write-through debounced 200ms su session `email_progress.v1` :241-262; heartbeat fase-2 ogni 2s :2746-2784.
7. onSuspend :2962 → shutdown race budget 4s.

### IndexedDB (lib/db.js)
- `AppDataStore_<dbId>` (288-303), versione 4 (config:58; v4 additiva senza MIGRATIONS[4], loop 417-429 la salta legittimamente). Store `businesses` keyPath `googleMapsUrl` (112); indici v1-v3 (116-208, backfill v3 dentro la upgrade-tx). Store `jobs`, `settings`.
- `saveBusiness` (515): full put last-writer-wins, retry 3× solo transient (241), quota mai retry (246); resolve a `transaction.oncomplete` (609).
- `updateBusinessMerge` (1089): get+put nella STESSA readwrite tx (niente TOCTOU); chiave presente nel patch vince anche con null/'' ; assente → preservata; patch vuoto = zero write (1151); patch-function che lancia → reject reale (1143-1148); fallbackRecord null = mai resurrect (1131).
- `saveBusinessFillHoles` (1195): current-wins, single-attempt (drain DLQ).
- Chi vince: dedup/DLQ → current-wins; enrichment → policy per-campo; skip-invalid → patch esplicito; saveBusiness diretto → clobber totale.

### Stato
- session (`createSessionState`, swState:93 — RMW con Mutex per-chiave F3 :104-131): email_progress.v1, website-extraction, db_migration_failure. local: dbId, userSettings, ledger JobQueue (10s), SessionPool (30s), webhook. In-memory perso a eviction: enrichmentTelemetry :94, _activeBusinessNames :300, _keepAliveHolders :2893, BROADCAST_LIMITER :2691. Keepalive alarm 0.5min refcount (2900), armato solo su start confermato (AS-1).

### Offscreen (offscreen-manager)
- Lock promise sincrona (20, 83); getContexts dentro il lock (91); attesa bounded 15s + force-clear (67-77); ping-readiness ~30×100ms (202-215); fail → throw → degrada a parseHTMLDirect.

### Problemi rilevati (II.3)
- **SERIO** — S5 (no onblocked, db:396-434). **SERIO** — S6 (TOCTOU start, index:1741-1803).
- **MEDIO** — update_settings auto-annullato/bypass clamp (1089, 611-617); update_config risponde undefined (896); refcount keepalive in-memory (2893).
- **MINORE** — rate-limiter droppa senza coda (2713-2718); `offscreenCreating` morto (231); enrichmentTelemetry volatile (94-98); deleteIndexedDB retry non tracciato + factory_reset con delete BLOCKED → possibile DB orfano (esito riportato `partial` :2559).

## II.4 — Arricchimento (jobQueue, email-scraper-v2, website-extractor, TabScraperFallback, offscreen/parser)

### Flusso principale
```
UI start → index:961/1951 addEmailJob → jobQueue.addTypedJob('email_scrape',{canonicalUrl,url})
  → _processQueue (jq:499) → _executeJob:702 → factory (index:216-228) → getBusiness fresco
    → scrapeEmailForBusinessModule (esv2:1439)
      → fetchWebsiteHTML:1104 (robots + hooks + SessionPool + CF-heuristics)
      → parseWrapper = index:2011 parseHTMLInOffscreen → offscreen/parser:90
      → [0 email] → scrapeWithTab (TSF:589)
      → updateBusinessMerge(googleMapsUrl, buildBusinessUpdates(...)) (esv2:2062)
```

### Job queue
- Job shape typed: `{id, fn:factory, type:'email_scrape', params:{canonicalUrl,url}, priority, retries, maxRetries, addedAt, domain, persistable:true}` (jq:1146-1157). Job closure non persistabili (B6-2).
- Stati impliciti: pending = `queue[]` in-memory; running = `activeJobs` Map + ledger session `ghost_map_job_queue.active_jobs` (RMW sotto `_activeJobsMutex`, :1218); **retry = SOLO closure setTimeout** (762-778); failed = in-memory cap 500 (938).
- Persistenza: `saveQueue` :1398 → local (union active+pending, cap 500, auto-save 30s); `loadQueue` :1491 (maxAge 24h) + `_recoverOrphanedActiveJobs` :1295 (ledger session, maxAge 1h, dedup per id).
- Backoff exp 1s·2^n max 30s ±25% (1009). CB globale JobQueue: consecutiveFailures → open (801-805), persistito session `jobqueue_circuit.v1` (29-33), cooldown → auto-restart gated `_stoppedByCircuit` (550-567). Rate-limit dominio: token bucket 5/min (909), retry-budget (846), sameDomainDelay 2s (973), delay gaussiano 500-5000ms (460).

### Fetch e guardie (esv2)
- `fetchWebsiteHTML` :1104 — timeout 8s; RobotsCompliance con stesso UA (R12, 1127-1134); NavigationHooks; SessionPool markGood/markBad/handleStatusCode; CF-challenge ≥2 indicatori (1016-1079). Accounting singolo `_fetchAccounted` (1091, Forensic #15).
- CB per-dominio (session `email_circuit_breaker.v1`, mutex BG-2 :190): soglia 5 → open (410); cooldown adattivo per errore (CF/CAPTCHA 5min … TIMEOUT 15s) × multiplier exp max 16 (401); half-open 2 tentativi (314). Check pre-scrape :1468 → `{skipped:true, skipReason:'circuit_open'}`.
- Strategia pagine: prefetch homepage∥sitemap (1512-1517), priorità homepage→contact→about (515), path per lingua da TLD (927), early-exit high-confidence (1579), dedup SPA content-hash (1734), sentry-gate homepage (1899).

### Parser routing
- Produzione: index:2011 (race 15s, requestId; fallback parseHTMLDirect su setup-fail/timeout/mismatch :2054). Duplicato esportato non usato: esv2:1377 (10s, senza requestId).
- offscreen/parser: valida sender.id (84); rifiuta HTML >5MB (175); risultato `{url, emails[], socialLinks{6}, contactForm, contactLinks[], italianTaxCodes{partitaIva, partitaIvaRaw, codiceFiscale}, title}` (196-204). Pipeline: deobfusca [at]/[dot], mailto, cfemail XOR (280), `_stripIdentifierPrefix` (309), cleanTLD OF-1 (219-273), blacklist.
- P.IVA SSOT: `lib/partitaIva.js` `extractPartitaIvaWithRaw` (92) label-anchored + checksum; primo candidato respinto → `partitaIvaRaw`. Usato da parser:587 e TSF:1017.

### TabScraperFallback
- Trigger: esv2:1967 — `allEmails.size===0` (sempre); `shouldRetryWithTab` (TSF:563, pattern list 77-104) marca `blockingErrorOccurred`.
- Popup 200×200 non-focused (883), max 4 pagine (1380), `chrome.scripting.executeScript(extractEmailsFromDOM)` (1037) → `{emails[], socialLinks{4}, pageText≤200KB}`; P.IVA nel SW da `extractTaxCodesFromText` (1013). Timeout 30s race (642), page load 10s resolve-on-timeout (944).
- Circuit hooks iniettati (`setCircuitHooks`, esv2:51; default fail-open :38); error-page → CONNECTION_ERROR (683). Ledger tab session (143) + rollback (BG-16 911) + forceCleanup (1445).

### Merge verso DB
- `buildBusinessUpdates` (lib/businessUpdates:52): sempre `{email, emailScraped:true, scrapedAt, scrapedFrom||'failed'}`; partitaIva solo se trovata (azzera raw); raw solo se `!existing`; social union; scrapeError. Patch dentro la tx (BUG-4 #4.3).
- website-extractor: DB come coda idempotente; stato session + mirror (57-89); respawn post-eviction (369-405); 3 worker, breaker per-worker (237-317); scrive SOLO `{website}` (277). Single-flight `_runLoopActive` (157).
- enrichmentRetryQueue: in-memory, max 200 FIFO-evict, retry 500/1000/2000 + expiry 30s; perdita su eviction accettata by-design (header 40-68).

### Problemi rilevati (II.4)
- **SERIO** — S7 (backoff window, jq:762-778, 818-821). **SERIO** — S8 (circuit_open = successo, esv2:1468-1486).
- **MEDIO** — no dedup canonicalUrl in coda (jq:1140-1182); recovery ri-esegue completati (index:216-228); ROBOTS_DISALLOWED = system-failure per AutoScaler (esv2:1351-1355).
- **MINORE** — ramo CF irraggiungibile (esv2:1532-1534); social persi multi-pagina (TSF:752-754); doppio consumo half-open (esv2:314-322 + TSF:603); failedJobs solo in-memory (jq:791).

## II.5 — Area search + concorrenza/anti-detection

### Ciclo di vita
1. `start_area_search` → IX:1170 `AreaSearch.start`; keepalive solo su `status:'started'` (AS-1).
2. Validazione AS:838 — limiti AS:216-228 (12 tab max, 200 km, spacing 5, 1000 punti, 5000 ricerche).
3. Geocoding AS:3366: CITIES 13 città AS:735 → GEOCODE_CACHE AS:761 → "lat,lon" diretto AS:3382 → Nominatim AS:3400. Fix 2026-05-28: `selectGeocodeResult` AS:822 rank-preserving + `isUsableCenter` AS:799 (scarta boundary amministrativi).
4. Griglia AS:3448: hex-packing, spacing floor 6.9 km, strict outer bounds AS:3470-3472, shuffle AS:3493. `lib/geo-grid.js` post GRID-01 = solo `haversineDistance`, consumata SOLO da data-exporter:16.
5. Payload cella: punti×keyword AS:996-1005 → `{url, keyword, lat, lon}`; stato in `TURBO_STATE` (AS:1013).
6. Run loop AS:1748: slice di parallelTabs AS:1767 → `createTabsWithRecovery` AS:1068 → wait 3s → wake observer `start_scraping` (retry 3×200ms AS:1559) → `injectHumanScroll` AS:1824 (flag `__GHOST_SCROLL_COMPLETE__` AS:2512) → poll 2s max 180s AS:1832 → `extractEnhanced` AS:2143 (executeScript; dedup per-tab su `url.split('?')[0]` AS:2356, payload con URL pieno per H-01) → stamp contesto AS:1908-1912 (`searchKeyword, searchLocation, searchCenterLat/Lon, searchRadiusKm`) → saveBatch chunk 10 (AS:256).
7. Salvataggio: DI `setSaveHandler(handleBusinessBatch)` IX:580 → AS:1369 diretta; fallback messaging `save_business_batch` AS:1413 split ≤64KB AS:1453. Errori → DLQ (IX:1713-1727), quota esclusa.
8. Finalize AS:3185: drain DLQ budgeted (≤100 rec/3s, fill-holes) AS:3245 → riconciliazione DB-truth (OBS-4) AS:3259-3303 → `area_search_complete` con reason AS:3330 → sweep orfani AS:3348 → reset AS:3354.

### Parallelismo
- N tab = `config.parallelTabs` (default 6, clamp 1-12) — statico, deciso dall'utente. **AutoScaler NON usato dall'area search** (solo email-scraper e jobQueue; config IX:406, max 5).
- Ogni cella = popup 600×400 (AS:1156, tab attiva → no throttling). Timeout creazione 5s race AS:1171; race persa → `_bindOrphanWindowCleanup` AS:1050.
- Anti-detection: shuffle batch AS:1075, delay gaussiani AS:79-98, jitter coordinate ±0.0003° AS:1142, pause AS:1190; scroll umano AS:2500-3135 (multi-signal 3/5 AS:2739).

### Stato ed eviction
- `TURBO_STATE` = Proxy su `_turboInMemory` AS:474, persist debounced 100ms (BG-9) AS:365 su session (schema v1 AS:330). Mutazioni annidate richiedono clone-replace (B3-1, AS:287-296).
- Restore AS:491 (fire-and-forget): se `isRunning && searches.length>0` → sweep orfani → respawn `runTurboV3` AS:495-508; batch interrotto rifatto (idempotente per dedup, AS:3550-3556).
- Ledger finestre: marker sessione AS:548 + `tracked_windows` AS:582-671; `_forgetWindow` solo su chiusura confermata (AS-3).
- SessionPool: persist local 30-60s (SP:861, finestra perdita ~30s); restore tollerante (LIB-19, SP:747). CB: persist debounced session (CB:107), restore validato (LIB-12), suppression self-fire (LIB-5).

### Guardie
- Filtro distanza: NON in-run — all'export: `isOutOfRadius` (DE:240-242), `DISCARD_OUT_OF_RADIUS=true` DE:229; righe senza coordinate mai scartate (~81% CF4, DE:236).
- Dedup cross-cella: solo a livello DB; `businessesFound` = unique-saved (H-02 AS:1698); riconciliazione DB-truth in finalize (OBS-4).
- CB area search: globale, pseudo-dominio `_global_captcha_` AS:121; trip a 3 fail di creazione tab AS:155; max 3 attese poi abbandono batch (`circuit_open_abandoned`, AS:1111-1114); abort batch >50% fail AS:1209; abort run dopo 3 batch errati AS:1989.
- SessionPool rotation: `getSession()` a ogni tab AS:1134 — best-score (SP:151-162), retire usageCount≥30 (SP:500-511), LRU+tombstone (LIB-7, cap 1000 LC-6).

### Failure modes
- Tab chiusa: poll scroll `catch → completedCount++` (AS:1869-1872); `extractEnhanced` catch → `[]` AS:2492 → cella completata con 0 risultati, indistinguibile da cella vuota. Drain detail-fetcher invece distingue (`dead:true`, F-02, AS:1624).
- Cella senza risultati = `checkNoResults` AS:2690; fallita in creazione = `cellsNotSearched` AS:1785 → dialog AS:3302. Fallita in estrazione = il buco.
- Geocoding giù → `{status:'error'}` AS:986, nessun retry.

### Problemi rilevati (II.5)
- **SERIO** — S9 (SessionPool teatro: AS:1134/1178 vs 1902, zero markGood/markBad da AS). **SERIO** — S10 (CaptchaDetector mai invocato, AS:126).
- **MEDIO** — spacing validazione vs griglia (AS:905 vs 3456); H-002 resetta currentBatch (AS:2094); cella fallita in estrazione invisibile.
- **MINORE** — stats.withEmail perso (AS:1022); estimateBusinessSize incompleta (AS:1491, supplita da stringify reale :1513); jitter solo URL (AS:1142, margine assorbito dal tile 4 km).

## II.6 — UI ↔ SW + export

### Trasporto
- Request/response: `sendMessageWithTimeout` (messaging:31-46, 15s default). Eccezioni: failed-modal `sendMessageWithRetry` raw senza timeout (fm:272-291); area-search-modal raw (asm:498,630,663-677).
- Broadcast SW→UI: fire-and-forget, rate-limiter + guardia 64KB con troncamento silenzioso (bg index:2792-2830). Nessun port.
- UI→content: `chrome.tabs.sendMessage` start/stop scraping (sp:438, 483, target `state.currentTabId` UI-7).
- Polling: `loadStats` 3s (get_stats+get_queue_status, sp:232,843-845); live stats 2s on-demand (sp:1370-1425).

### Contratto UI→SW (conteggio esatto)
- sidepanel: 17 azioni runtime + 2 tabs. storage-modal: 5 (delete_business_batch timeout 30s, clear_data 60s). failed-modal: 2. area-search-modal: 6. **Totale 30 azioni distinte — tutte con case nel SW: zero contratti rotti UI→SW.**
- Handler SW senza mittente UI (13): export_urls (deprecato), stop_website_extraction, get_website_extraction_status, get_businesses_without_website, get_performance_stats, get_failed_jobs, retry_failed_jobs, get_failed_businesses_count, delete_business, drain_save_dead_letter, api_get_key, api_regenerate_key, update_config.

### Contratto SW→UI
- Case attivi con mittente verificato: log_message, business_found, email_found, scraping_progress, phase2_heartbeat, email_scraping_finished, queue_progress, queue_ready, reset_complete, website_extraction_progress/finished/paused/resumed, area_search_warning, area_search_captcha_detected, detail_fetcher_kill_switch.
- **Case MORTI (nessun mittente nel repo)**: stats_update/statsUpdate (sp:1790), scrapingFailed/scraping_failed (1781), websiteProgress/website_progress (1764), websiteExtractionComplete/website_extraction_complete (1774), emailScrapeProgress/email_scrape_progress (1701-1702), alias newBusiness (1677), emailFound (1688).
- area-search-modal listener (asm:397-412): area_search_progress/complete/warning/captcha — tutti con mittente. ACK `handled` incoerente: solo 3 case su ~17 (sp:1889,1903,1923 vs 1946-1950).

### Export end-to-end
- UI: click (sp:344) → export_data → exportData (DE:33) → getBusinesses (tutto il DB) → generateCSV → CSV nella risposta → downloadFile: BOM UTF-8 solo CSV (sp:1177-1180), Blob + `<a download>` (1181-1190) — niente chrome.downloads.
- **Headers: 57 colonne esatte** (DE:280-367): 18 CORE ("DO NOT REORDER" :281) + 6 R-DETAIL + 27 R-STATE-FULL + 2 radius + 1 P.IVA raw + 3 W2. Invariante append-only (355-366); row = 57 celle (radiusColumns spread :467).
- Filtro: `selectExportRows` (273-277, DISCARD_OUT_OF_RADIUS :229); righe senza coord mai scartate; count post-filtro (BUG-6 :48-58).
- Escaping: `escapeCsv` (utils:430-497): prefissi `= + - @ \t \r \n | % ! ^` + DDE → apostrofo; rating/reviews escapati alla bocca (F8-b DE:414-415); P.IVA wrapper `="…"` sicuro solo perché checksum-valid; raw via escapeCsv (468-476).
- **Percorso API parallelo**: `handleApiMessage` (ExportAPI:1715-1781, API-key constant-time :155-178). `exportAsCSV` (559-652): 13 colonne proprie (590-594), no BOM, **no filtro out-of-radius**. exportAsJSON full-fidelity by design (802-809). Webhook: mutex RMW (864), guardia SSRF fail-closed (962-1170), re-check fire-time (1510).
- Terzo builder CSV: failed-modal (fm:487-522): 6 colonne, `escapeCsvField` proprio (552-559).

### Stato UI
- Fonte contatori: poll get_stats 3s, shape flat (bg index:2321-2336, assunzione condivisa UI-02).
- **Run-state NON risincronizzato**: `initialize()` (sp:213-247) non interroga stato di run → bottoni Start ri-abilitati durante run attivo; mitigazioni: `already_running`, broadcast successivi. Area-search-modal SI risincronizza (asm:498-514, SW irraggiungibile → progress view difensiva 505-510).
- Completamento email inferito: euristica percent≥100 + delay 1500ms (802-814) oltre al broadcast — ridondante.

### Problemi rilevati (II.6)
- **SERIO** — S11 (failed-modal DB intero ×2 senza timeout). **SERIO** — S12 (export API divergente).
- **MEDIO** — run-state non ripristinato (sp:213-247); 7 gruppi case morti; refresh fantasma post-area-search (asm:716-724, commento "every 5 seconds" errato); troncamento 64KB silenzioso (bg index:2805-2811).
- **MINORE** — flag handled incoerente; stima 800 B/record (sm:245); `email_scraping_finished` found come current e total (sp:1805-1808); poll sovrapponibili (sp:232).

---

*Documento generato da review multi-agente (6 analisti paralleli + sintesi), sessione 2026-08-17. Nessuna modifica al codice applicata.*

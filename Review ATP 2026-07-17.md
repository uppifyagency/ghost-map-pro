# Review ATP — critical path, race condition, malfunzionamenti

**Data:** 2026-07-17
**Ambito:** revisione avversariale first-principles di TUTTI i critical path della codebase (god-node + hyperedge del grafo graphify), con lente *Agile Technical Practices Distilled* (Pedro Moreira Santos, Marco Consolaro, Alessandro Di Gioia).
**Metodo:** orientamento via graphify → 7 sub-agent adversariali Opus 4.8 in parallelo (uno per critical path, mandato di refutazione: file:linea + scenario di failure runtime + tentativo di refutazione + verdetto CONFIRMED/PLAUSIBLE + classificazione NEW/KNOWN-OPEN/REGRESSION). Le 4 HIGH ri-verificate a mano sul codice reale dal sintetizzatore.
**Baseline (NON ri-riportata):** `Review bug.md` + `rimanenze.md`. L'intero ledger BUG-1..8 + F8 risulta **realmente chiuso** (validator reali, non solo test — vedi §Refutato). Suite: 122/122 → ogni comportamento qui è **codificato**, non una regressione di test.

**Legenda:** 🔴 HIGH · 🟠 MEDIUM · 🟡 LOW · ℹ️ info/riconciliazione · Stato: ☐ APERTO · ☑ CHIUSO

**Chiusure 2026-07-17 (loop v2 contract-driven):** cluster C1 `6c66446` (F1+F2+F3+F5) · cluster C3 `ffb4ab5` (LC-1+LC-4) · cluster C2 `7d3b4ae` (BR-1+E1+E3+E5) · test RED `241e89c`. Gate finali: suite 129/129, probe 28/28.
**Chiusure 2026-07-17 (lotto MEDIUM):** cluster M-C1 `280923a` (X1+X2, test RED `62967e7`) · cluster M-C2 `714f919` (LC-2 backoff esponenziale `cooldownMultiplier` ×2 cap ×16 + LC-3 `AutoScaler.stop()` no-op deliberato — la delega a `pause()` è stata refutata in review: suspend annullata + nessun `resume()` in produzione = scaling congelato; test RED `3480a58`) · cluster M-C3 (AS-1 keepalive armato solo su `status==='started'` + AS-2 `_bindOrphanWindowCleanup` sul create late-resolved + BR-2 canary drift JSPB con `payload.drift` + BR-3 `lib/rangeGuards.js` SSOT su entrambi i seam bridge; test RED `d6639ab`). Gate finali lotto MEDIUM: suite 132/132, probe 28/28. **Tutti i 10 MEDIUM chiusi.**

---

## Riepilogo per gravità

| Gravità | Count | ID |
|---|---|---|
| 🔴 HIGH | 4 | F1, F2, BR-1, LC-1 |
| 🟠 MEDIUM | 10 | X1, E1, LC-2, LC-3, BR-2, BR-3, AS-1, AS-2, F3, X2 |
| 🟡 LOW | 15 | W1, W2, F4, F5, X3, X4, BR-4, E3, E4, E5, E6, AS-3, LC-4, LC-5, LC-6 |
| ℹ️ Riconciliazione | 1 | E2 (§5.1 già chiuso, body rimanenze.md stale) |

---

## Master table

| id | Stato | Gravità | Titolo | File:linea | ATP | Classe | Verdetto |
|----|:---:|:---:|--------|-----------|-----|--------|----------|
| F1 | ☑ | 🔴 | Circuit-breaker JobQueue non auto-recupera → coda congelata per sempre | jobQueue.js:531,536,278 | Execution-order + Value connascence | NEW | CONFIRMED (verificato) |
| F2 | ☑ | 🔴 | RMW non atomico persistenza active-jobs → job perso / ri-eseguito | jobQueue.js:1189-1242 (call 633,682,792) | Timing connascence + Common coupling + CQS | NEW | CONFIRMED (verificato) |
| BR-1 | ☑ | 🔴 | `phone` da bridge forgeable → wrapper CSV `="…"` non raddoppia quote → injection/column-shift | phone-normalizer.js:111 · enrichmentMerge.js:67 · observer.js:540 · data-exporter.js:362 | Asimmetria classe-F8 + Position connascence | NEW | CONFIRMED (verificato) |
| LC-1 | ☑ | 🔴 | `getSystemMonitor()` eager → callback `onCritical` (freno anti-OOM) scartato in silenzio | email-scraper-v2.js:74 vs SystemMonitor.js:492-497 + index.js:382 | Ghost-config / Execution-order connascence | NEW | CONFIRMED (verificato) |
| X1 | ☑ | 🟠 | Breaker R16 svuota rating/reviews di card che li HANNO (fino a 100 card) | SelectorEngine.js:303-306,436 + observer.js:72,1144 | Meaning connascence + SRP + Least Astonishment | NEW | CONFIRMED (meccanismo) |
| E1 | ☑ | 🟠 | `ExportAPI.exportAsCSV` Rating/Reviews non escapati → riapre F8 sul path API-key | ExportAPI.js:612,616 | Connascence of Algorithm @ distance | NEW | CONFIRMED (byte-level) |
| LC-2 | ☑ | 🟠 | Breaker email senza backoff esponenziale → re-probe cadenza fissa infinita | email-scraper-v2.js:388-396 vs CircuitBreaker.js:340,436 | Connascence of Algorithm @ distance | NEW (divergent dup) | CONFIRMED |
| LC-3 | ☑ | 🟠 | `shutdownInfrastructure` chiama `autoScaler.stop()` inesistente → telemetria mis-wire avvelenata | infrastructure.js:156-162 vs AutoScaler.js (no stop) | Least Astonishment + Name connascence | NEW | CONFIRMED |
| BR-2 | ☑ | 🟠 | Indici JSPB: telemetria solo per drift totale; drift parziale mappa valori errati in 27 colonne, muto | maps-state-watcher.js:368-431 vs 565-569 | Position connascence Google↔ext | NEW | CONFIRMED |
| BR-3 | ☑ | 🟠 | Bridge state-map senza clamp range coord/rating → riga droppata in silenzio | observer.js:1132-1133,1165-1166 | Asimmetria / Least Astonishment | NEW | PLAUSIBLE |
| AS-1 | ☑ | 🟠 | Keepalive alarm leaka a ogni `start_area_search` fallito | index.js:1170-1173 + area-search.js:947-952,965-966 | Timing connascence cross-module + CQS | NEW | CONFIRMED |
| AS-2 | ☑ | 🟠 | Popup orfana su race `WINDOW_CREATE_TIMEOUT` (create risolve dopo il reject) | area-search.js:1120-1145 | Timing connascence (side-effect vs tracking) | NEW | CONFIRMED (latente) |
| F3 | ☑ | 🟠 | `swState.patch()` get-then-set non atomico → patch concorrenti perdono un campo | swState.js:111-122 + website-extractor.js:97,114,129,307 | Timing connascence + CQS | NEW | PLAUSIBLE |
| X2 | ☑ | 🟠/🟡 | Fallback non-corroborato detail-fetcher porta il rating di un VICINO nella cella CSV del soggetto | detail-fetcher.js:246-249 + enrichmentMerge.js:87 + data-exporter.js:392 | Position connascence + Primitive Obsession | KNOWN-OPEN (sotto-scopato) | CONFIRMED (meccanismo) |
| W1 | ☑ | 🟡 | Merge social REPLACE-non-UNION → perde un URL già acquisito (no concorrenza) | businessUpdates.js:89,148 | Connascence of Algorithm (2 writer) | NEW | CONFIRMED |
| W2 | ☑ | 🟡 | Enrichment resuscita riga cancellata via fallback `existing` | index.js:1646 (+1606) | Timing connascence | NEW | PLAUSIBLE |
| F4 | ☐ | 🟡 | Un job dispatchato dopo lo Stop durante burst-cooldown | jobQueue.js:559-569→572,636 | Execution-order + Least Astonishment | NEW | CONFIRMED |
| F5 | ☑ | 🟡 | Persistenza active-job testata solo da mirror (non il codice reale, sequenziale) | run-jobqueue-active-job-persistence-node.mjs:20,56,153 | Tests-as-poka-yoke | NEW | CONFIRMED (test-gap) |
| X3 | ☐ | 🟡 | reviewCount raggiunge il JSON export (non "DB-only") | ExportAPI.js:792-806 + detail-fetcher.js:237 | Balanced Abstraction (leaky export) | KNOWN-OPEN (scope) | CONFIRMED |
| X4 | ☐ | 🟡 | Strategy rating accetta un numero "nudo" count-shaped ("1.234"→1.2) | SelectorEngine.js:147,376-382 | Meaning connascence | NEW | PLAUSIBLE |
| BR-4 | ☑ | 🟡 | `takeIfReady` droppa-poi-merge → un throw perde l'enrichment | index.js:1527-1534 + enrichmentRetryQueue.js:137-145 | CQS (query muta) + Execution-order | NEW | PLAUSIBLE |
| E3 | ☑ | 🟡 | Wrapper Excel `="…"` su Phone/P.IVA/CF assente in ExportAPI (stesso record → cella diversa) | ExportAPI.js:606,610,611 vs data-exporter.js:362,366,367 | Connascence of Algorithm + Least Astonishment | NEW | CONFIRMED |
| E4 | ☐ | 🟡 | `exportAsJSON` tiene `emailScraped:true` con email vuota, senza status derivato | ExportAPI.js:792-795 | CQS / coerenza status | NEW | PLAUSIBLE |
| E5 | ☑ | 🟡 | `exportAsMarkdown` escapa `\|` solo su title/category, non website/phone → MD column-shift | ExportAPI.js:730-735 | Escaping divergente | NEW | CONFIRMED |
| E6 | ☐ | 🟡 | failed-modal `categorizeFailure`/label su email RAW → sotto-conta i falliti | failed-modal.js:144,494 | Connascence of Algorithm @ distance | KNOWN (5.4) | CONFIRMED |
| AS-3 | ☐ | 🟡 | `cleanupTabs` untracka il ledger anche su close-failure reale + `openTabs` mai pruned | area-search.js:1234-1246 (+1140) | Connascence tra 2 tracker + SRP | NEW | PLAUSIBLE |
| LC-4 | ☑ | 🟡 | `getStatistics()` eager → `{logIntervalSecs:120}` scartato → cadenza 60s | TabScraperFallback.js:114 vs index.js:376 | Ghost-config (= LC-1) | NEW | CONFIRMED |
| LC-5 | ☐ | 🟡 | `AutoScaler.reset()` non resetta `_paused` → stop→reset da pausa freeza lo scaling | AutoScaler.js:397-412 | Reset-incompleteness / state leak | NEW | PLAUSIBLE (dormiente) |
| LC-6 | ☐ | 🟡 | `SessionPool.retiredSessionIds` cresce non-limitato per SW-lifetime | SessionPool.js:304,554 | Resource leak / SRP | NEW | CONFIRMED (basso impatto) |
| E2 | ☐ | ℹ️ | Residuo §5.1 in realtà già chiuso (`bd1b2a1`); body rimanenze.md §5.1 contraddice la sua tabella | rimanenze.md §5.1 | Doc drift | RICONCILIAZIONE | — |

---

## 5 temi trasversali (la stessa forza — System Entropy)

La lente ATP mostra che i finding non sono isolati: sono la stessa forza (Cohesion/Coupling/Connascence = gauge di entropia) in 5 cluster. **Fixare per cluster** è più economico che per finding.

1. **Tre circuit-breaker divergenti** (Connascence of Algorithm triplicata) — `lib/CircuitBreaker.js` (corretto, area-search) · inline email-scraper (**LC-2**, nessun backoff esponenziale) · inline JobQueue (**F1**, non recupera mai). Tre copie dello stesso concetto, tre difetti diversi. *Il più sistemico.* Fix a lungo termine: un solo breaker (SSOT).
2. **Ghost-config singleton eager** — **LC-1** (SystemMonitor, HIGH) + **LC-4** (Statistics, LOW). Pattern già chiuso per AutoScaler/SessionPool (Forensic #9/#11), mancato per due singleton. Stessa cura (getter lazy + `configureXXX()` reconfigure).
3. **Sicurezza cella CSV** — **BR-1** (phone, HIGH) + **E1** (ExportAPI Rating/Reviews) + E3/E5. Radice: il wrapper `="…"` non raddoppia mai le quote interne (`phone-normalizer.js:111`/`:133`), "sicuro" solo per invariante di validazione per-campo che il phone-da-enrichment rompe.
4. **RMW non atomico su `storage.session`** — **F2** (HIGH) + **F3**. Stessa Connascence of Timing / CQS. Il `Mutex` esiste (`lib/mutex.js`, già usato altrove nella JobQueue) ma qui non è applicato.
5. **Leak di lifecycle MV3** — **AS-1** (alarm keepalive su start fallito) + **AS-2** (popup orfana) + AS-3 + LC-6.

---

## Dettaglio HIGH (verificato su codice reale)

### F1 🔴 — Circuit-breaker JobQueue non auto-recupera mai
- **Dove:** `background/jobQueue.js`. `stop()` a `:278` setta `this.isPaused = true`. Il ramo circuit-open a `:531` fa `await this.stop()`, poi schedula il timer di restart il cui guard a `:536` è `if (this.queue.length > 0 && !this.isPaused)`. Dopo `break` a `:545` il loop esce; il check in-line che chiuderebbe il circuito (`:505-510`) è morto.
- **Meccanismo:** niente rimette `isPaused=false` tra `stop()` e lo scatto del timer → guard sempre falso → `circuitOpen` e `isPaused` restano true → coda congelata. Solo `resume()` manuale (che procede *perché* `isPaused` è true) o reload recupera. Il fix BG-8 (`:513-530`) risolse il timer *cancellato* da `stop()`, non il fatto che il timer sopravvissuto è neutralizzato dall'`isPaused` che `stop()` lascia settato.
- **Scenario:** host/rete flakey → 10 job esauriscono i retry → `circuitOpen=true` → trip → coda ferma "a N%" per sempre.
- **Refutato:** né `add()` (`:210` gated `!isPaused`) né il retry-timer (`:745` gated) riavviano. Nessun test copre il breaker *interno* della JobQueue (i test coprono `lib/CircuitBreaker.js`, un'altra cosa).
- **Fix ATP:** separare i due significati — togliere `!this.isPaused` dal guard `:536` (lascia che `start()` pulisca la pausa), oppure `stop()` setta un flag distinto `_hardStopped`/`_stoppedByCircuit` invece di sovraccaricare `isPaused`. + test che triggera il trip e asserisce il restart.

### F2 🔴 — RMW non atomico della persistenza active-jobs
- **Dove:** `_persistActiveJob` (`:1189-1218`) fa `get(:1192) → muta entries → set(:1208)`; `_unpersistActiveJob` (`:1227-1242`) fa `get → delete → set`. Stessa chiave `_activeJobsPersistKey`. Tutti i call-site fire-and-forget: dispatch `:633`, early-exit `:682`, finally `:792`.
- **Meccanismo:** `chrome.storage.session.get/set` sono async (IPC). Con `maxConcurrent` fino a 5, i completamenti si raggruppano. Lost-delete: `unpersist(A)`+`unpersist(B)` leggono `{A,B,C}`; A scrive `{B,C}`, B scrive `{A,C}` → A sopravvive pur completato → al risveglio SW `_recoverOrphanedActiveJobs` (`:1259`) lo ri-accoda = **doppio fetch a pagamento**. Lost-insert (direzione opposta) = job perso in silenzio all'eviction.
- **Refutato:** il delay gaussiano (`:641`) spazia i *dispatch*, ma `_unpersist` scatta al *completamento*, disaccoppiato → unpersist-vs-unpersist e unpersist-vs-persist si sovrappongono facilmente. Race strutturale.
- **Fix ATP:** serializzare ogni mutazione via il `Mutex` già posseduto (`this.mutex.runExclusive(...)`), collassando la Timing connascence in una locality unica. + runner che spara `_persist`/`_unpersist` sovrapposti via `Promise.all` (chiude anche F5).

### BR-1 🔴 — `phone` forgeable + wrapper CSV quote-unsafe
- **Dove:** merge write-path senza guard `enrichmentMerge.js:67` (`if (!cur.phone && f.phone) patch.phone = f.phone;`); relay forgeable senza `isValidPhone` `observer.js:540,611`; wrapper CSV `phone-normalizer.js:111` (`'"=""' + normalized + '"""'`) — il JSDoc dice "double internal quotes" ma il codice **non lo fa** (verificato); `normalizePhone` ritorna l'input invariato per stringhe `+`-prefissate (`:29`) e non-matchate (`:87`). Consumato non-escaped a `data-exporter.js:362`.
- **Meccanismo:** detail-fetch ON di default. Uno script MAIN-world (superficie dichiarata forgeable) risponde `gmp:detail:response` con `fields.phone:'+39",=cmd|calc!A1,x'` → stored raw (card phone-less = il caso enrichment) → export → la `"` non-raddoppiata chiude il campo CSV, la `,` diventa delimitatore → column-shift + formula in cella viva Excel/Sheets.
- **Asimmetria:** il path DOM valida (`observer.js:761 isValidPhone`); il path network no. Rating ebbe SIA write-guard SIA escape (F8/F8-b); phone non ha né l'uno né l'altro. Nota: `formatPartitaIvaForCsv` (`:133`) ha lo stesso difetto del wrapper, ma P.IVA/CF sono validati a cifre/alfanumerici → salvi per invariante (rimanenze #8.4 lo sapeva già).
- **Fix ATP:** ripristinare la simmetria F8 — (a) guard di tipo/forma su `phone` in `computeEnrichmentPatch` (specchio `isValidPhone`), e/o (b) rendere `formatPhoneForCsv` onesto (raddoppiare davvero le quote interne). + gate `run-phone-csv-injection` in parallelo a `run-rating-reviews-escape-f8b`.

### LC-1 🔴 — SystemMonitor ghost-config (freno anti-OOM morto)
- **Dove:** `background/email-scraper-v2.js:74` `const systemMonitor = getSystemMonitor();` — top-level, eseguito durante l'import graph (index.js:62 importa il file) **prima** di `initialize()`. `getSystemMonitor(options)` (`SystemMonitor.js:492-497`) applica le opzioni solo `if (!_instance)` → il primo call (eager, senza opzioni) vince → `onWarning=null, onCritical=null`. Dopo, `index.js:382 initializeSystemMonitor({... onCritical: () => getAutoScaler().setConcurrency(1) })` chiama `getSystemMonitor(options)` ma `_instance` già esiste → opzioni ignorate; `start()` gira comunque, ma `_evaluateState` colpisce `this.onCritical?.()` (`:315`) = no-op su null.
- **Ironia (verificata):** le righe 76-86 dello stesso file documentano che l'eager `getAutoScaler()` fu **rimosso** per esattamente questo motivo (Forensic #9 first-config-wins) — ma `getSystemMonitor()` è rimasto eager due righe sopra. Il commento a `:68-69` confonde "storage-restore" con "config-injection".
- **Scenario:** memoria browser >90% durante lo scrape → il monitor logga "critical" ma il throttle `setConcurrency(1)` **non scatta mai** → fino a 5 fetch concorrenti sotto pressione → rischio OOM/crash. Si ri-verifica a ogni risveglio SW (il modulo viene ri-valutato → l'eager rivince).
- **Refutato:** i default coincidono per soglie/intervallo, quindi si perdono *solo* i callback — ma i callback sono l'intero comportamento portante. Nessun setter esiste per ri-attaccarli.
- **Fix ATP:** getter lazy (`function _getSystemMonitor(){ return getSystemMonitor(); }`) + `configureSystemMonitor(options)` autoritativo che ri-applica opzioni/callback all'istanza viva (specchio di `configureAutoScaler`). Chiude anche LC-4 con lo stesso pattern.

---

## Dettaglio MEDIUM (sintesi azionabile)

- **X1** — `SelectorEngine` è un'istanza persistente per `DOMObserver` (`observer.js:72`), quindi `_circuitState` accumula tra tutte le card. Il breaker R16 conflagra due significati su un contatore (selettore-morto vs campo-legittimamente-assente, `:436`); dopo 30 card senza rating/reviews apre tutte le strategie per le successive 100 → una card che mostra "4,7 (128)" restituisce `null` (`:303 continue`) → per il ~25% di card senza JSPB state il fallback è pure null → cella CSV vuota per un'attività che li ha. *Fix:* non far alimentare l'assenza-di-campo al contatore selettore-morto (disabilitare il breaker per rating/reviews/phone opzionali, o forzare una probe validata); il breaker è una preoccupazione di *performance* e non deve poter cambiare i *dati* (SRP).
- **X2** — `detail-fetcher.js:246-249`: `chosen = ratingTuples.find(corroborato) || ratingTuples[0]`; rating E reviewCount cavalcano la stessa tupla. Senza corroborazione (count abbreviato "2,4 mila", o subject non renderizzato) → `ratingTuples[0]` = spesso un **vicino** del carosello (lo dice il commento `:217-227`). `rating` fluisce `enrichmentMerge.js:87 → b.rating → CSV cella` (`data-exporter.js:392`): valore *sbagliato* sul path UI, non solo mancante. rimanenze §2.3 lo scala LOW perché "reviewCount fuori dal CSV" — vero per reviewCount, ma il *rating* dalla stessa tupla ci arriva. *Fix:* su fallback non-corroborato non emettere neanche `rating` (simmetria con la cautela su reviewCount).
- **E1** — `ExportAPI.js:612,616`: `b.rating || ''` / `b.reviews || ''` sono le uniche 2 celle che bypassano `escapeCsvValue` (contrasto `data-exporter.js:392-393` che le escapa, con commento F8-b portante). Stessa precondizione (record legacy/forgiati) su entrambi i path, ma solo il path UI è difeso. *Fix:* `escapeCsvValue(b.rating||'')` / `(b.reviews||'')` + test gate.
- **LC-2** — breaker inline email (`email-scraper-v2.js:388-396`) ri-apre `failures=THRESHOLD, openedAt=now` **senza multiplier**; il lib (`CircuitBreaker.js:340,436`) escala `mult=min(mult*2,16)` (5→10→20→40→80 min). Un sito dietro Cloudflare/CAPTCHA viene ri-colpito a cadenza fissa 5-min per sempre, bruciando un fingerprint per probe. *Fix:* consumare il lib breaker (wrapper async), o portare il `cooldownMultiplier`; a minima estrarre `ADAPTIVE_COOLDOWNS`/soglie/`getCooldownForError` in un modulo unico.
- **LC-3** — `infrastructure.js:156-162`: `if (typeof autoScaler.stop === 'function') … else _recordMiswire('autoScaler')`; la classe AutoScaler non ha `stop()`. `onSuspend` MV3 frequente → mis-wire incrementato a ogni shutdown → `totalMiswires ≥ totalShutdowns` sempre → un mis-wire reale futuro è sepolto nel rumore. AutoScaler non possiede timer → funzionalmente innocuo, il danno è a osservabilità/poka-yoke. *Fix:* `stop()` no-op (onora il contratto) o escludere autoScaler dal conteggio mis-wire.
- **BR-2** — `maps-state-watcher.js:368-431` legge ~34 campi per posizione hardcoded; unico segnale di drift a `:565-569` ("0 businesses"), che scatta solo se il gate CID `:370-371` fallisce. Nessun contatore per-campo. Un inserimento di un elemento prima di `inner[166]` shifta la coda: CID matcha ancora → nessun warning, ma city/postcode/province/countryCode leggono slot vicini → **valori sbagliati in colonne dal nome giusto** (Block C, 27 colonne). I type-guard passano il valore shiftato-ma-dello-stesso-tipo. *Fix:* contatori per-campo found/missing (come li ha già il detail-fetcher) + canary di plausibilità su 2-3 ancore (postcode `^\d{5}$`, countryCode `^[A-Z]{2}$`, rating 0-5).
- **BR-3** — bridge enrichment clampa (rating 0-5 `enrichmentMerge.js:87-89`, lat/lng `:71-78`); il bridge state-map che scrive gli STESSI campi no (`observer.js:1132-1133,1165-1166`, solo `typeof number`). Una coord forgiata/driftata `latitude:9999` → `isOutOfRadius` la scarta silenziosamente dall'export. *Fix:* hoistare i range-guard del bridge enrichment nel copy state-map (un validatore condiviso chiamato da entrambi i seam).
- **AS-1** — `index.js:1170-1173`: `startKeepAlive('area-search')` prima di `AreaSearch.start`. I 3 early-return di `startTurboV3` (validation_failed `:947-952`, Location not found `:965-966`, already_running `:936`) non raggiungono mai `finishTurbo`→`stopKeepAlive`. L'holder resta nel Set + alarm 30s per sempre (defeat MV3 eviction), sticky (`stop_area_search` non premuto, altro `stopKeepAlive` non lo pulisce). Reintroduce la classe Forensic-#5 sul path start-failure. *Fix:* `const res = await AreaSearch.start(payload); if (res?.status==='started') startKeepAlive('area-search'); return res;` + test su start fallito.
- **AS-2** — `area-search.js:1120-1145`: `Promise.race([windowPromise, timeoutPromise(5s)])`; se il timeout vince, l'`await` throwa ma `chrome.windows.create` **risolve dopo** aprendo una popup mai tracciata (`openTabs`/ledger popolati solo sul ramo race-win) → sopravvive a `_closeOrphanWindows`. *Fix:* legare il create tardivo alla sua cleanup (`windowPromise.then(w => w?.id && chrome.windows.remove(w.id))` nel catch).
- **F3** — `swState.js:111-122` `patch()` = get→`{...current,...partial}`→set; due `patch()` sovrapposti sulla stessa chiave: il set successivo clobbera il campo dell'altro (es. `pause()` `{isPaused:true}` vs `stop()` `{shouldStop:true}` → uno perso → run stuck/non-stoppabile). *Fix:* mutex per-chiave interno o `mutate(fn)` che locka intorno a get→set.

---

## Dettaglio LOW (compatto)

- **W1** — `businessUpdates.js:89,148`: il merge social fa `{...pickFoundSocial(existing), ...found}` = REPLACE per-piattaforma, non UNION. Run 1 accumula `instagram:[urlHome,urlContact]`; run 2 (`stopOnFirstSuccess`) vede solo `[urlHome]` → merge → `urlContact` perso. Nessuna concorrenza necessaria; sopravvive al fix atomico 3.1/4.3 (la perdita è dentro `found`). *Fix:* union per-chiave (SSOT unica per `mergeSocialLinks` + `buildBusinessUpdates:89`).
- **W2** — `index.js:1646`: `updateBusinessMerge(dbKey, fn, existing)` — se la riga è cancellata tra read e tx, `base=existing` la re-inserisce (analogo DLQ 4.5 ma non documentato per l'enrichment). "Clear all" durante un enrichment in volo → 1 riga fantasma. *Fix:* passare `null` come fallback per l'enrichment (mai resuscitare su pure hole-fill).
- **F4** — `jobQueue.js:559-569`: dopo `await sleep(waitTime)` del burst-cooldown si cade su `shift()`/dispatch senza ricontrollare `isPaused` → un job in più dopo Stop (bounded 1, drenato da `stop()`). *Fix:* `if (this.isPaused) break;` dopo il sleep.
- **F5** — `run-jobqueue-active-job-persistence-node.mjs:20,56,153`: ridefinisce le funzioni localmente e awaita in sequenza → le righe reali di F2 non sono gated. *Fix:* runner sul vero JobQueue con `Promise.all` sovrapposti.
- **X3** — `ExportAPI.js:792-806` `{...b}` → reviewCount/hoursRaw arrivano al JSON export (API-key). La razionale "fuori dal CSV ⇒ LOW" va letta "fuori dal CSV UI; presente nel JSON".
- **X4** — `SelectorEngine.js:147,376-382`: la strategy `content` rating accetta il primo `span[aria-hidden]` numerico; un "1.234" (count senza parentesi) prima dello span rating → rating 1.2. *Fix:* corroborare che non sia un conteggio.
- **BR-4** — `enrichmentRetryQueue.js:137-145` `takeIfReady` droppa entry+timer PRIMA del merge; `index.js:1527-1534` su throw solo `warn` → enrichment perso (contrasto `_fireRetry:147-162` che droppa solo su ok). *Fix:* drop solo dopo merge risolto, o re-enqueue su catch.
- **E3** — `ExportAPI.js:606,610,611` niente wrapper `="…"` su Phone/P.IVA/CF (vs `data-exporter.js:362,366,367`): stesso record → `01234567890` apre come `1234567890` su Excel via API. *Fix:* riusare i formatter `phone-normalizer`, o documentare il path API come "raw text".
- **E4** — `ExportAPI.js:792-795`: JSON con `emailScraped:true` + email vuota, senza `deriveScrapeStatus`. *Fix:* aggiungere `scrapeStatus` derivato.
- **E5** — `ExportAPI.js:730-735`: escape `\|` solo su title/category, non website/phone → MD table shift. *Fix:* un helper unico per tutte le celle.
- **E6** (= baseline 5.4) — `failed-modal.js:144,494` usa `b.email` RAW → sotto-conta i falliti vs il CSV autoritativo. failed-modal è script classico (no import SSOT). *Fix (differito):* convertirlo a modulo e passare per `deriveScrapeStatus`.
- **AS-3** — `area-search.js:1234-1246`: untracka il ledger anche su close-failure reale + non prunea mai `openTabs` (drift 2-tracker). *Fix:* `_forgetWindow(windowId, tabId)` che aggiorna entrambi, solo su close confermata.
- **LC-4** — `TabScraperFallback.js:114` eager `getStatistics()` → `{logIntervalSecs:120}` scartato → cadenza 60s (= classe LC-1). *Fix:* getter lazy + `configureStatistics()`.
- **LC-5** (dormiente) — `AutoScaler.js:397-412` `reset()` non tocca `_paused`; `evaluate()` early-return se `_paused` (`:183`). Nessun caller vivo di `getAutoScaler().pause()` → dormiente. *Fix:* `this._paused = false;` in `reset()`.
- **LC-6** — `SessionPool.js:304,554` `retiredSessionIds` cresce senza prune (non persistito, wiped da `clear()`) → bounded a un SW-lifetime, ~40 byte/sessione ritirata. *Fix:* cap LRU/ring se sono attesi run lunghi.

---

## ✅ Refutato — risultato SOLIDO (con evidenza)

- **Write-path DB (dominio B):** enumerati tutti i 14 writer → ogni path vivo è atomic re-read+merge attraverso 3 sole sink in `db.js` (`:582` full-put, `:1159` merge, `:1220` fill-holes). I residui seam 3.1/4.2/4.3, l'asimmetria F8, il TOCTOU new-record sono **CHIUSI** (non LOW-aperti). I 2 full-put export (`db.js:515/582`, `:1503`) sono **dead code** (grep-confermato zero caller vivi).
- **Area Search (dominio F):** i 5 fix forensic **tengono** con evidenza — geocode-centroid (`selectGeocodeResult:801-804` rifiuta i centroidi provincia/regione), save-swallow/DLQ (`index.js:1675-1710`), cell-loss (drain prima di cleanup `:1959-1961`), keepalive natural-completion (`finishTurbo→_onRunFinished→stopKeepAlive`), BUG-6 count post-filtro (`selectExportRows:259-264` + log). Refutati anche: metric-mismatch grid↔filtro, distorsione alta-latitudine, memory-cleanup cell loss, idle-guard premature exit, coord-less rows scartate.
- **Estrazione (dominio C):** BUG-1 (validator `rating` su tutte le strategie, `parseFloat("4,7")=4` non vince più per ordine), BUG-2 (parens-letterali + `validate:'integer'`), BUG-3 (null-spread filtrato alla sorgente `pickFoundSocial`), F8 (guard simmetrico + escape cella), anchor detail-fetcher allargato, P.IVA raw propagata — tutti **reali**, non solo test.
- **Bridge (dominio D):** prototype-pollution safe (copia per named-assignment, `Map` keyed su CID, no spread di chiavi attacker); F8 rating/reviewCount doppia-difesa; stale-snapshot double-apply enrichment refutato (patch calcolato contro `current` in tx).
- **Anti-detection (dominio G):** `maxConcurrent` ghost CHIUSO (`configureAutoScaler` runtime); first-config AutoScaler/SessionPool CHIUSO; shutdown ordering benigno; fingerprint-rotation by-design; `SessionPool.clear()` resetta tutto.

---

## Ordine di fix consigliato (in TDD, RED→GREEN + adversarial)

1. **4 HIGH per cluster:** F1+F2 (concorrenza JobQueue) · BR-1+E1 (sicurezza cella CSV) · LC-1+LC-4 (ghost-config).
2. **MEDIUM ad alto impatto-dati:** X1, X2, BR-2, LC-2, LC-3.
3. **MEDIUM lifecycle:** AS-1, AS-2, F3, BR-3.
4. **LOW + riconciliazione:** W1 (dato perso), gli altri LOW, E2 (allineare body rimanenze.md §5.1).

**Nota di sync (regola codebase-map):** ogni fix DEVE aggiornare `docs/codebase-map/` per i file produzione toccati.

---

## Tracciabilità

- **Orientamento:** graphify (`graphify query` su critical path/race/god-node) + `Review bug.md` + `rimanenze.md`.
- **7 sub-agent Opus 4.8 in parallelo** (A concorrenza · B write-DB · C estrazione · D bridge cross-world · E export · F area-search · G anti-detection), mandato di refutazione, output strutturato con file:linea + scenario + verdetto.
- **4 HIGH ri-verificate a mano** dal sintetizzatore su codice reale (F1 jobQueue.js:278/531/536 · F2 jobQueue.js:1189-1242 · BR-1 phone-normalizer.js:111 + normalizePhone:29/87 · LC-1 email-scraper-v2.js:74 + SystemMonitor.js:492-497).
- **Nessuna modifica al codice** in questa sessione (a discrezione utente).

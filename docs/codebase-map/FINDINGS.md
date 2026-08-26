# GhostMap Pro — Findings (waste / race / ottimizzazioni / semplificazioni)

> **Generated:** 2026-05-26 (Wave 1) → **Updated:** 2026-05-26 (Wave 2A/2B/2C)
> **Source:** mappatura `docs/codebase-map/` (master + 6 layer + 58 file function-level) + hotspot git ultimo anno
> **Scope:** documento separato dalla mappa, opinionato.
> **Convenzioni:**
> - 📊 = fatto osservato dalla mappa, con citazione file:line
> - 🔍 = ipotesi da verificare
> - ✅ = ipotesi precedente *confermata* da Wave 2
> - ❌ = ipotesi precedente *smentita* da Wave 2
> - 🆕 = smell emerso solo durante Wave 2

> **Disclaimer:** I bug del bug-hunter scan 2026-05-10 sono **tutti chiusi**. Questo documento NON è una riproposizione di quel lavoro — sono findings *strutturali*, *di scala* e *di codice morto* emersi dalla mappa.

---

## Indice

1. [Hotspot ad alto rischio (P0)](#1-hotspot-ad-alto-rischio-p0)
2. [Smell concreti rilevati da Wave 2 (P0/P1)](#2-smell-concreti-rilevati-da-wave-2-p0p1)
3. [Dead code / file morti (P1)](#3-dead-code--file-morti-p1)
4. [Duplicazioni cross-modulo (P1)](#4-duplicazioni-cross-modulo-p1)
5. [Compute waste — ipotesi da profilare (P1)](#5-compute-waste--ipotesi-da-profilare-p1)
6. [Race conditions residue — ipotesi + verifiche Wave 2 (P2)](#6-race-conditions-residue--ipotesi--verifiche-wave-2-p2)
7. [Coverage gap critici (P1)](#7-coverage-gap-critici-p1)
8. [Frammentazione storage (P2)](#8-frammentazione-storage-p2)
9. [Semplificazioni architetturali (P2)](#9-semplificazioni-architetturali-p2)
10. [Quick wins](#10-quick-wins)

---

## 1. Hotspot ad alto rischio (P0)

📊 Top 3 file per churn × LOC.

### 1.1 `background/index.js` — 2.745 LOC, 37 commit/anno

❌ **Ipotesi Wave 1 ridimensionata.** Wave 2 ha documentato che il file è **"thin orchestration shell"** — la maggior parte dei 41 handler delega a moduli `lib/`. Non è un "god object" con logica inline.

Vedi `functions/background/index.md`:
- 31 funzioni totali (3 BROADCAST_LIMITER + helper privati)
- 41 action dispatcher catalogate (più delle 30 stimate inizialmente)
- 8 listener top-level
- 11-step boot sequence documentato

**Riconsiderazione raccomandazione:** invece di refactor invasivo, è sufficiente:
- Estrarre il *dispatcher routing* in `background/dispatcher/index.js` (lookup table action→handler invece del `switch` lineare)
- Mantenere le funzioni handler dove sono (sono già delegate sottili)
- Beneficio: dispatcher diventa < 200 LOC, le 41 action sono tabella esplicita

**Effort rivisto:** 1 giornata (era stimato 2-3).

---

### 1.2 `background/area-search.js` — 3.287 LOC, 18 commit/anno

📊 Conferma P0. Wave 2 documenta **16 sub-system** identificabili nel file singolo (`functions/background/area-search.md`):
- 2 namespace (`HumanBehavior`, `CaptchaDetector`)
- 11 gruppi di costanti
- 13 module-state entries
- 17 call site `chrome.tabs.*`/`chrome.windows.*`/`chrome.scripting.*`/`fetch`
- 24 fix ID referenziati nei commenti

**Raccomandazione invariata:** estrarre `areaSearch/{scheduler,captchaHandler,statsReconciler}.js`.

---

### 1.3 `ui/sidepanel.js` — 2.220 LOC, 14 commit/anno

📊 Conferma P0 con riserva. Wave 2 (`functions/ui/sidepanel.md`):
- **17 azioni SW** outgoing (non 23 come stimato in overview)
- ~20 broadcast types incoming, alcuni con alias legacy+nuovi
- Phase machine **non ha state-transition guards** una volta che `total > 0`

**Smell aggiuntivo:** mancanza di guard nella transizione di fase è una potenziale fonte di bug UX.

---

## 2. Smell concreti rilevati da Wave 2 (P0/P1)

Questi sono **fatti**, non ipotesi. Ogni voce ha citazione `file:line`.

### 2.1 🆕 `data-exporter.js` — 4 colonne bypass formula-injection guard (P0 sicurezza)

📊 In `background/data-exporter.js`, 4 colonne CSV (Phone, P.IVA, Rating, Reviews) **non passano** attraverso `lib/utils.js#escapeCsv` → residual vector per formula injection in Excel/Sheets.

**Mitigazione attuale:** le colonne sono numeriche/formattate, ma utenti malicious potrebbero iniettare via campi GMB se mai vengono refactored.

**Fix:** wrap explicit anche queste 4 colonne in `escapeCsv` (o equivalente number-safe wrapper).
**Effort:** 30 min.

### 2.2 🆕 `email-scraper-v2.js` — error tag perso nel circuit breaker (P1)

📊 In `background/email-scraper-v2.js`, le classificazioni Cloudflare/429/403 in `fetchWebsiteHTML` chiamano `recordCircuitFailure(domain)` **senza passare il tag d'errore** → la mappa adaptive cooldown (CAPTCHA=5min, 429=1min, default=3min) cade sempre sul default 3min.

**Conseguenza:** il sistema è meno reattivo del previsto sui Cloudflare blocks (3min invece di 5min) e meno paziente sui 429 (3min invece di 1min).

**Fix:** propagare `errorType` da `fetchWebsiteHTML` a `recordCircuitFailure`. Coerenza con `getCooldownForError`.
**Effort:** 1h + 1 test.

### 2.3 🆕 `jobQueue.js:1380` — `saveQueue` itera Set come Map (P2)

📊 In `background/jobQueue.js:1380`, `saveQueue` itera `activeJobs.values()` ma `activeJobs` è un `Set<string>` di ID. Il branch è **dead code**: la persistenza degli active job è coperta dal separato `_activeJobsPersistKey` (session storage) sul dispatch.

**Fix:** rimuovere il branch dead.
**Effort:** 15 min.

### 2.4 🆕 `TabScraperFallback.js` — 8 mirror mutabili di ownership state (P1)

📊 `background/TabScraperFallback.js:244-247` ha **commento TODO esplicito** che identifica come anti-pattern gli 8 mirror state. La consolidazione in singolo `_tabRegistry` è la fix raccomandata dal codice stesso.

**Effort:** 1 giornata.

### 2.5 ✅ `CircuitBreaker.js:91+580` — Map re-export RESOLVED (DEBT-3, PR #74, 2026-05-27)

📊 ~~In `lib/CircuitBreaker.js:542`, il `circuitBreaker` Map è re-exported direttamente.~~ **Chiuso da DEBT-3:** la Map è stata rinominata `_circuitBreakerStateMap` (lib/CircuitBreaker.js:91) e un nuovo export `circuitBreaker = Object.freeze({ isCircuitOpen, recordSuccess, recordFailure, ..., stopCleanupTimer })` espone la sola superficie API. Consumer esterni che semanticamente vogliono il namespace (es. `background/index.js`) importano `{ circuitBreaker }` e ottengono il frozen object; chi vuole la Map raw per test/introspection deve esplicitamente importare `{ _circuitBreakerStateMap }`. Il punto sul persist gating resta valido (qualsiasi mutazione esterna alla Map bypassa il debounce 100ms), ma è ora un trade-off esplicito riservato a `tests/` / DevTools.

Issue collegato: **Root Cause A di BUG-3 RCA** (mis-wire trap in shutdownInfrastructure) — chiuso strutturalmente dallo stesso patch.

Riferimenti: `lib/CircuitBreaker.js:544-580` block-comment + `docs/codebase-map/functions/lib/CircuitBreaker.md` §"Named re-exports".

### 2.6 🆕 `ExportAPI.js:1365-1372` — webhook actions fuori da `protectedActions` (P1 sicurezza)

📊 In `lib/ExportAPI.js`, le action webhook (registerWebhook/unregisterWebhook) non sono nella lista `protectedActions`. Significa che `message-validator.js` (M2-SEC1) potrebbe non applicare lo stesso gating destructive che applica a `factory_reset` / `clear_data`.

**Da verificare:** che ruolo ha M2-SEC1 qui? Chi è autorizzato a registrare webhook?
**Effort:** 1h verifica + decisione policy.

### 2.7 🆕 `SitemapDiscovery.js` — UA hard-coded fuori sync con FingerprintGenerator (P2)

📊 `lib/SitemapDiscovery.js` usa UA hard-coded (Chrome 120 / Firefox 121) invece di chiedere a `FingerprintGenerator`. Anti-correlation gap minor.

**Fix:** iniettare UA da FingerprintGenerator o riusare l'header set dell'attuale session.
**Effort:** 1h.

### 2.8 🆕 `offscreen/parser.js` — duplica EmailExtractor + EmailValidator inline (P0 manutenibilità)

📊 `offscreen/parser.js` ha implementazioni **inline** di Cloudflare XOR-hex decode (R7 TIER A, line 280–294), email regex, validation — **non importa** `lib/EmailExtractor` né `lib/EmailValidator`. Significa due copie da mantenere in sync per ogni bug fix dominio email.

**Verifica:** il file è ~577 LOC. Quanto duplica? Quanto è divergente da lib/EmailExtractor (~950 LOC) e lib/EmailValidator (~278 LOC)?

**Fix consigliato:** importare i lib/ moduli (offscreen document può importare ES modules). Costo iniziale: rimuovere duplicato + test di non-regressione.
**Effort:** 1-2 giornate (la maggior parte del costo è verificare equivalenza).

### 2.9 🆕 `area-search-modal.js` + `failed-modal.js` — non usano `messaging.sendMessageWithTimeout` (P2 SW-eviction risk)

📊 `ui/messaging.js` espone `sendMessageWithTimeout` (UI-3) come helper SW-eviction-safe. È usato da `sidepanel.js` (7+ chiamate) + `storage-modal.js` (6 chiamate). Ma:
- `ui/area-search-modal.js` usa raw `sendMessage` per `start_area_search` / `pause_area_search` / `resume_area_search` / `stop_area_search`
- `ui/failed-modal.js` ha proprio `sendMessageWithRetry` invece di importare da `messaging.js`

**Fix:** migrare i 2 modali al helper centralizzato.
**Effort:** 2-3h.

### 2.10 🆕 `geo-grid.js` — header dichiara "65+ città" ma sono 61 (P3 cosmetico)

📊 Dimensione: documentazione del file vs lista effettiva. Fix banale (correggere il commento o aggiungere città).

> **Nota:** l'audit completo della pipeline campi-scraping → CSV (tre confini, codice morto, campi droppati) è in **Appendix D**. Vedi anche `DEBT-CSV-1`/`DEBT-CSV-2` lì.

---

## 3. Dead code / file morti (P1)

Questi vanno **rimossi o archiviati** — sono codice non eseguito in produzione.

### 3.1 🆕 `content/gmb/scroller.js` — DEAD CODE (~?LOC)

📊 Conferma agente: header comment dichiara "intentionally kept as a utility stub" (BLOCK-8/LOW-007). Zero import in produzione. `tests/performance.test.js` ha copia inline.

**Azione:** archiviare in `archive/legacy/` o rimuovere.

### 3.2 🆕 `background/email-scraping-controller.js` (~35 LOC) — non consumato in produzione

📊 `background/index.js` inline la logica keepalive direttamente; il modulo è importato solo da test.

**Azione:** rimuovere import dai test (inline-ifare) e cancellare, OPPURE wirarlo se l'intent era riusabilità.

### 3.3 🆕 `ui/sidepanel-reset.js` — non loaded in produzione

📊 Usa `export` ES, ma `sidepanel.html` carica solo classic scripts. Solo `tests/sidepanel.test.js` lo importa. `resetAll()` è inline-duplicato in `sidepanel.js`.

**Azione:** wirarlo come ES module (richiede modifica HTML) o cancellarlo e tenere solo l'inline.

### 3.4 🆕 `ui/animations.js` — `SmartTips`/`smartTips` no-op stubs

📊 Documentati come stub (BLOCK-10 / MED-20). Dead code.

**Azione:** rimuovere.

### 3.5 🆕 `content/gmb/detail-fetcher.js: parseXssiJson` — defined ma mai invocato dal hot path

📊 Funzione XSSI-parser dichiarata, mai usata nel flow principale. Candidate dead.

**Azione:** verificare se mai serve in fallback, altrimenti rimuovere.

### 3.6 🆕 Vari import unused

📊 Identificati da Wave 2:
- `TabScraperFallback.js`: `sessionPool` (line 88), `EXTRACTION_TIMEOUT`, `BATCH_TIMEOUT`, `MAX_RETRIES_PER_PAGE`
- `SitemapDiscovery.js`: `CONFIG` import
- `data-exporter.js`: `normalizePhone`
- `website-extractor.js`: `WEBSITE_EXTRACTION_CONFIG.batchSize` (unused config)

**Azione:** rimuovere o usare. ESLint `no-unused-vars` regola attiva risolverebbe.

### 3.7 🆕 `storage-modal.js: clearExportedBusinesses` — dead alias backward-compat

📊 Mantenuto per compatibilità retroattiva. Verificare se ancora chiamato da clienti esterni (probabilmente no — è UI interno).

**Azione:** deprecare e poi rimuovere.

### 3.8 ✅ `Trend_ghost/` — 4.398 LOC archive candidate (confermato)

Confermato da Wave 1. **Azione invariata:** archive in `archive/poc-trend/`.

---

## 4. Duplicazioni cross-modulo (P1)

### 4.1 🆕 `offscreen/parser.js` ↔ `lib/EmailExtractor`/`EmailValidator`

Vedi §2.8. Più di 1.500 LOC potenzialmente duplicati tra parser inline e libs.

### 4.2 🆕 `background/website-extractor.js: sleep` ↔ `lib/utils.js#sleep`

📊 Helper `sleep` duplicato. **Fix:** rimuovere il locale, importare da utils.

### 4.3 🆕 `failed-modal.js: sendMessageWithRetry` ↔ `ui/messaging.js`

Vedi §2.9. **Fix:** unificare.

### 4.4 🆕 `ui/sidepanel-reset.js: resetAll` ↔ `ui/sidepanel.js: resetAll` (inline)

Vedi §3.3.

### 4.5 🆕 `background/PerformanceMonitor.js` — metrics-shape literal duplicato in constructor + reset

📊 Stesso oggetto definito due volte. Fix: estrarre `_initialMetrics()`.
**Effort:** 15 min.

### 4.6 🆕 Due implementazioni di Mutex

📊 `lib/mutex.js` (minimal, usato dai background) e `BatchSaveMutex` interno a `lib/db.js` (con M3-001 timeout + B8-5 default 60s). **Intenzionali** secondo Wave 2 — il secondo aggiunge timeout che il primo non ha.

**Decisione:** non unificare a meno di estendere `lib/mutex.js` con timeout opzionale (allora unificare).

---

## 5. Compute waste — ipotesi da profilare (P1)

🔍 Tutti i punti richiedono verifica nel codice corrente o profiling runtime.

### 5.1 🔍 `maps-state-watcher.js` polling fisso ogni 4s

Confermato dal Wave 2: NODE_BUDGET=200.000 + WeakSet cycle detection. Schema-change failure mode già gestito (warn). Ma il poll è **sempre attivo** finché Maps è aperto.

**Da verificare:** stop su `visibilitychange`? Idle-detect?
**Profiling:** 1h con DevTools Performance.

### 5.2 🔍 `area-search.js` overhead tab lifecycle per-cell

Conferma: 17 call site `chrome.tabs.*` / `chrome.windows.*` / `chrome.scripting.*`. Cell flow crea finestra dedicata.
**Mitigazione esistente:** alcune ottimizzazioni `chrome.windows.create({width:200,height:200,focused:false})` (fix 4aa4b8d).
**Verifica:** profile su area-search 10 celle, durata `tabs.create→first business_batch` vs un ipotetico `tabs.update`.

### 5.3 ❌ Dispatcher switch 30+ action — non un waste reale

Rivisto: 41 action, ma sono delegate sottili a lib/. Costo lookup linear è trascurabile vs lavoro reale.

### 5.4 🔍 `SessionPool` auto-persist ogni 30s

Wave 2 documenta che è intervallo periodico, non debounced. Persist anche se nulla è cambiato.
**Mitigazione possibile:** dirty-bit check prima del write.

### 5.5 ❌ `devLogger` spam in production — *NON è un problema*

✅ Wave 2 Group 4 ha **confermato gating** double-layer:
- `background/index.js:109` gated dietro `CONFIG.isDevelopment`
- `ui/dev-bootstrap.js` gated dietro `!manifest.update_url`

In build Chrome Web Store (con `update_url`), entrambi i bridge sono dead no-op. **Rimuovere dalla lista watcher.**

---

## 6. Race conditions residue — ipotesi + verifiche Wave 2 (P2)

### 6.1 ✅ Persistence multi-layer disallineamento — CONFIRMED + nuova evidenza

L'ipotesi Wave 1 (race tra flush debounced e SW eviction) ha trovato evidenza concreta in Wave 2:
- CircuitBreaker: re-export Map (§2.5) → mutazioni esterne bypassano il debounce 100ms
- SessionPool: persist periodico 30s (§5.4) — finestra di 30s di stato non flushato

**Mitigazione possibile:** `chrome.runtime.onSuspend` listener che forza flush sincrono. Verificare se esiste.

### 6.2 🔍 `ServiceContainer.get()` single-flight su async init

Wave 2 Group 5 ha documentato `loading` Map per *cycle detection*, ma **non per single-flight** su `Promise` di init in-flight. Significa: se factory è async e due chiamate `get(name)` avvengono in parallelo prima che la prima completi, può duplicare init.

**Da verificare:** quanti factory sono async in `lib/ServiceContainer.js`? Se nessuno → no problem.
**Fix se serve:** memoizzare la Promise nel `loading` Map, non solo il marker.

### 6.3 ❌ `detail-fetcher.js` kill-switch propagation tra tab — non è un problema

✅ Wave 2: kill-switch è **in-memory only**, non persistito. Quindi non c'è race cross-tab (ogni tab MAIN-world ha il suo). Documentato.

**Side effect:** kill-switch non sopravvive a reload del tab → ricomincia da 0 fallback. Trade-off accettato dal codice.

---

## 7. Coverage gap critici (P1)

📊 Dalla mappa `tests/`:

| File | LOC | Test count | Risk |
|---|---|---|---|
| `background/TabScraperFallback.js` | 1.334 | **0** | 🔴 + Wave 2 ha trovato 4 smell concreti (§2.4) |
| `background/email-scraper-v2.js` | 2.034 | **3** | 🟠 — Wave 2 ha trovato error-tag drop (§2.2) |
| `lib/ExportAPI.js` | 1.482 | **1** | 🟠 — Wave 2 ha trovato webhook actions fuori da protected (§2.6) |
| `lib/SessionPool.js` | 1.029 | 3 | 🟡 |
| `ui/sidepanel.js` | 2.220 | 5 | 🟡 — phase machine senza guard |

**Priorità rivista (con smell concreti):**
1. **ExportAPI** — webhook + SSRF + HMAC + API key compare = enorme superficie, test ridicolmente bassi
2. **TabScraperFallback** — 0 test su 1.334 LOC + 4 smell aperti = bomba a orologeria
3. **email-scraper-v2** — circuit breaker è il core dell'antiblock

---

## 8. Frammentazione storage (P2)

Vedi versione Wave 1, conferma. Wave 2 aggiunge:

- ✅ Pattern `chrome.storage.session` ripetuto in: `CircuitBreaker`, `SessionPool` (no, local), `TabScraperFallback`, `WebsiteExtractor`, `JobQueue`, `email-scraper-v2`, `detail-fetcher` (no, in-memory). Quindi 5 use site reali + 2 esclusi.
- Le primitives concorrenti differiscono: `swState` API uniforme (createSessionState pattern) esiste ma non è usata uniformemente — ogni modulo gestisce serialize/deserialize a modo proprio (`Map→Array`/`Set→Array` non centralizzato → fonte del bug fix `9bdc78c SessionPool rehydrate Map fields`).

**Raccomandazione invariata.** Effort: 4-5 giornate.

---

## 9. Semplificazioni architetturali (P2)

### 9.1 Message contract SSoT

Wave 2 conferma: 41 action SW + 17 outgoing UI + ~20 broadcast incoming. Sono accordo implicito.
**Proposta invariata:** `shared/messageContract.js`.

### 9.2 Pipeline scraping → strategy pattern

Wave 2 conferma: `EmailScraper` decide internamente fallback. Strategy estraibile.

### 9.3 🆕 `content/gmb/index.js` è il vero entry-point (correzione documentazione)

Wave 2 ha scoperto: `content/gmb/index.js` (non `observer.js`) possiede il queue durable B2-7 (`gmp:pending_businesses` localStorage, cap 100, single-flight drain) + il SW message bridge + 5 flush triggers (incluso CO-5 `pagehide`/`beforeunload`).

**Azione:** aggiornare l'overview Wave 1 (`docs/codebase-map/layers/background.md`) — è già fatto, qui solo nota di correzione.

### 9.4 🆕 `loader.js` è solo un 27-line shim — documentare come tale

Sempre da Wave 2. Niente da rifattorizzare: è già minimale. Solo documentare correttamente.

---

## 10. Quick wins

Cose fattibili in < 1 giornata ciascuna, con riferimento agli smell.

| # | Cosa | File | Effort | Smell ref |
|---|---|---|---|---|
| QW-1 | Audit con `nw-optimize-tests` per identificare test obsoleti post-fix | `tests/` | 30 min audit | §2.2 |
| QW-2 | Decidere fate di `Trend_ghost/` | repo root | 1h | §3.8 |
| QW-3 | Rimuovere dead code: `scroller.js`, `email-scraping-controller.js`, `SmartTips`, `parseXssiJson`, `sidepanel-reset.js`, `clearExportedBusinesses` | vari | 1h | §3.1-3.7 |
| QW-4 | Rimuovere import unused (6 file) | vari | 30 min | §3.6 |
| QW-5 | Fix `email-scraper-v2.js` error tag propagation | bg/email-scraper-v2 | 1h + 1 test | §2.2 |
| QW-6 | Fix `jobQueue.js:1380` dead Set iteration | bg/jobQueue | 15 min | §2.3 |
| QW-7 | Wrap 4 colonne escapeCsv | bg/data-exporter | 30 min | §2.1 |
| QW-8 | Migrare `area-search-modal` + `failed-modal` a `messaging.sendMessageWithTimeout` | ui | 2-3h | §2.9 |
| QW-9 | Estrarre `_initialMetrics()` in `PerformanceMonitor` | bg/PerformanceMonitor | 15 min | §4.5 |
| QW-10 | Sostituire local `sleep` con `lib/utils.js#sleep` in `website-extractor` | bg/website-extractor | 10 min | §4.2 |
| QW-11 | Verificare se `chrome.runtime.onSuspend` fa flush sincrono di CB/SessionPool | grep onSuspend | 30 min | §6.1 |
| QW-12 | Verificare se `ServiceContainer.get()` è single-flight su Promise async | `lib/ServiceContainer.js` | 30 min | §6.2 |
| QW-13 | Aggiungere phase-transition guards in `sidepanel.js` | ui/sidepanel | 1h | §1.3 |
| ~~QW-14~~ | ~~Freeze/incapsulate `circuitBreaker` Map export~~ ✅ DONE — DEBT-3 PR #74 2026-05-27 | lib/CircuitBreaker | 45 min | §2.5 |
| QW-15 | Decidere policy webhook actions vs protectedActions | lib/ExportAPI | 1h | §2.6 |
| QW-16 | UA SitemapDiscovery via FingerprintGenerator | lib/SitemapDiscovery | 1h | §2.7 |
| QW-17 | Correggere conteggio città in `geo-grid.js` header (61 non 65) | lib/geo-grid | 5 min | §2.10 |
| QW-18 | Profile area-search 10 celle: tabs.create vs tabs.update | runtime | 1h | §5.2 |
| QW-19 | Inventory `chrome.runtime.sendMessage` orfani (azioni inviate ma mai gestite) | grep | 1h | — |
| QW-20 | ✅ RISOLTO 2026-06-11 (decisione: WIRE) — observer inoltra i 3 campi, merge + telemetria vivi, numerici type-validati, CSV via fallback colonne esistenti. Vedi DEBT-CSV-1. | bg/index + content/observer + exporters | fatto | App. D / DEBT-CSV-1 |

**Quick wins totali:** ~12h (1.5 giornate). Coprono ~60% degli smell rilevati.

---

## Note metodologiche

- **Non ho riusato `.bug-hunter/triage.json`** — è obsoleto.
- Wave 2 ha **smentito 2 ipotesi Wave 1** (`devLogger` waste prod, `index.js` god object) e **confermato 1** (persistence multi-layer race).
- I findings con 📊 hanno citazione `file:line` nei file `functions/<layer>/<file>.md` corrispondenti.
- Le stime di effort sono per developer single-tasking; aggiungere 50% per integration/review.

---

# APPENDIX B — Doc-driven bug-hunt sprint outcome (2026-05-27)

> Sprint condotto leggendo la codebase-map come *primary source* per identificare bug latenti. **5 BUG originali + 5 DEBT/NEW post-audit** identificati e risolti, tutti mergiati in `main` lo stesso giorno. Questa appendice traccia gli outcome così che agent futuri vedano cosa è già stato chiuso.

## 5 BUG originali (doc-driven hunt)

| ID | Severity | Componente | PR | Status | Test net |
|---|---|---|---|---|---|
| **BUG-1** | CRITICAL CWE-918 CVSS 8.5 | `lib/ExportAPI.js::isPrivateOrSpecialAddr` — IPv6 SSRF bypass (4 RFC cat → 28 cat enumerate) | #73 | ✅ merged 10:19Z | 43/43 |
| **BUG-2** | HIGH | `lib/urlNormalizer.js` — CID regex over-permissive (`[0-9a-fA-Fx]+` + missing `0x` + greedy truncation) | #69 | ✅ merged 10:18Z | 19/20 (1 E4 pre-existing ortogonale) |
| **BUG-3** | P2 (declassed) | `lib/infrastructure.js::shutdownInfrastructure` — mis-wire trap latente (Map vs namespace ambiguity) | #72 | ✅ merged 10:18Z | 11/11 |
| **BUG-4** | HIGH | OBS-3 fix `_stripIdentifierPrefix` non backportato ai 2 runtime extractor (`offscreen/parser.js`, `background/index.js:parseHTMLDirect`) | #70 | ✅ merged 10:19Z | 24/24 (pre-NEW-3) |
| **BUG-5** | MEDIUM-HIGH | `background/email-scraper-v2.js` — CB cooldown `errorType` non propagato a 2 di 4 call site → DEFAULT 3min invece dell'adaptive band corretta | #71 | ✅ merged 10:18Z | 15/15 |

## 5 DEBT/NEW post-audit

Red Hat senior verification audit dopo il merge dei 5 BUG ha identificato 5 gap addizionali, tutti chiusi nelle 24h successive:

| ID | Tipo | Cosa | PR | Status |
|---|---|---|---|---|
| **NEW-1** | Extension BUG-1 | 4 prefissi IPv6 mancanti dal bitmask (6to4, Teredo, fec0, 2001:2) — non regressione ma RFC enumeration incompleta | #74 (commit `bbc5eab`) | ✅ |
| **NEW-2** | Extension BUG-1 | Two-layer webhook re-validation: (1) `cleanupInvalidWebhooks()` startup orchestration, (2) fire-time guard in `triggerWebhooks`. Chiude il gap "validation only at registration" | #73 (commit `bd38ae3`) | ✅ |
| **NEW-3** | Extension BUG-4 | 4° extractor mancante (`background/TabScraperFallback.js:extractEmailsFromDOM` — nested per page-context injection via `chrome.scripting.executeScript`). Necessario perché closures dal modulo scope sono droppate dalla serializzazione MV3 | #70 (commit `52ed9a3`) | ✅ |
| **NEW-4** | Extension BUG-3 | Telemetry counter + `getInfraMiswireTelemetry()` esposto via `globalThis` per visibility produzione del mis-wire warn (originalmente solo dev-console) | #78 | ✅ |
| **NEW-5** | Extension BUG-4 | CI parity gate `tests/run-strip-identifier-parity-ci.mjs` per le 4 copie di `_stripIdentifierPrefix` — regex-extract+eval+25-fixture grid, exit non-zero on drift. Insurance fino a DEBT-1 (unification) | #76 | ✅ |
| **DEBT-3** | Structural close BUG-3 RCA Root Cause A | Rename `circuitBreaker` Map → `_circuitBreakerStateMap`; espone `circuitBreaker` come `Object.freeze({...11 fn API...})`. Il defensive warn BUG-3 resta come belt-and-suspenders | #74 | ✅ |
| **DEBT-4** | Procedural | Appendix A in `docs/security-audit.md`: RFC enumeration checklist (15 IPv6 + 13 IPv4 prefix + parser correctness + validation discipline + mandatory test invocation) | #77 | ✅ |
| **DEBT-5** | Observability | Per-delivery structured webhook log: `[ExportAPI] webhook delivered\|FAILED\|ERROR host=… event=… id=… status=…\|reason=… ms=…`. Privacy invariant: hostname only, no path/query | #75 | ✅ |

## DEBT residui ancora aperti

| ID | Severity | Status | Note |
|---|---|---|---|
| **DEBT-1** | P2 strategic | ⏳ aperto | EmailExtractor unification — rendere `lib/EmailExtractor` portabile a offscreen + page context, collassare le 4 copie di `_stripIdentifierPrefix` in single import. ~2-3h, MEDIUM risk. Subsume NEW-5. |
| **DEBT-2** | P2 (richiede metrics gate) | ⏳ aperto | CB classifier completo per call site 1223 + 1925 in `email-scraper-v2.js`. Richiede feature flag `CONFIG.adaptiveCircuitBands` + 1 settimana metrics observation per banda. HIGHER risk per le aggressive bands (TIMEOUT 12× faster, HTTP_429 3× faster). |
| **DEBT-NEW-6** | P3 | ✅ chiuso 2026-05-27 PM | RFC 5737 documentation (192.0.2/24, 198.51.100/24, 203.0.113/24) + RFC 2544 benchmarking (198.18/15) aggiunti a `isBannedIPv4`. Test: `tests/run-debt-new-6-rfc-5737-2544-ipv4-node.mjs` (30/30, comprende v4-mapped IPv6 + 8 neighbour IPs anti-over-banning). SSRF IPv6 regression test (43/43) ancora verde. |

## Verification sweep totale (post-sprint)

Eseguito 2026-05-27 alle ~13:00Z: **357/358 GREEN** su 12 test runner. L'unico fail (E4 BUG-2 runner) è esplicitamente etichettato `PRE-EXISTING BROKEN on HEAD`, ortogonale ai 10 fix dello sprint. Dettagli in `docs/codebase-map/layers/tests.md` § "Aggiornamenti post bug-hunt sprint".

## Per agent futuri che leggono questa mappa

- **PRIMA di proporre fix per BUG-1/2/3/4/5 o per le sezioni §2.5 / §6.1 / etc.** consultare questa appendice — molti issue sono già chiusi.
- **PRIMA di toccare un SSRF guard** (qualunque file che chiami `fetch()` con hostname user-derived) consultare `docs/security-audit.md` Appendix A (RFC enumeration checklist, DEBT-4).
- **PRIMA di modificare `_stripIdentifierPrefix`** in QUALUNQUE delle 4 copie, eseguire `node tests/run-strip-identifier-parity-ci.mjs` — exit non-zero on drift.
- **PRIMA di modificare la wire-up di `shutdownInfrastructure`** verificare `lib/CircuitBreaker.js` line 545+ (DEBT-3 frozen namespace) e `getInfraMiswireTelemetry()` per misurare regressioni in produzione.

---

# APPENDIX C — Bug-Hunter supplementary pass outcome (2026-05-27 PM)

> Pass adversarial supplementare condotto su 58 file produzione documentati. 32 raw findings → 8 REAL_BUG ufficiali + 1 NEEDS_REVIEW. **Review unbiased ha riclassificato 2 false-positive (1 era declassed-by-comment, 1 era misreading)** prima dei fix.

## Confermati e fixati (6 di 8)

| ID | Sev orig → reale | File | Fix |
|---|---|---|---|
| **CT-1** | HIGH → HIGH | `content/gmb/detail-fetcher.js:360` | Rimossi `stats.failed++` + `consecutiveFails++` dal branch non-retryable (status 400). Pre-fix path 400 contava doppio → kill-switch trippava a 2 failure invece di 3. Test: `tests/run-ct1-detail-fetcher-killswitch-double-increment-node.mjs` (12/12) |
| **CT-4** | HIGH → MEDIUM | `content/gmb/observer.js:182` | Rimosso short-circuit `event.origin &&`. Falsy origin (`""`, `null`) ora rigettato. Sfruttabilità reale teorica (nessun sender legit produce falsy origin) ma fix zero-cost. Test: `tests/run-ct4-observer-origin-check-falsy-node.mjs` (6/6) |
| **OF-1** | MEDIUM → MEDIUM | `offscreen/parser.js:247` | **Fix proposto dal hunter era SBAGLIATO** (avrebbe reintrodotto BG-13). Fix corretto: rimosso completamente il trim su exact-match branch. Garbage `comwww` ancora catturato dal branch starts-with. Test: `tests/run-of1-parser-cleantld-uncommon-tld-node.mjs` (15/15) |
| **UI-2** | HIGH → LOW | `ui/area-search-modal.js:432-469` | Severity gonfiata: timer non accumula (riga 465 clera precedente), callback idempotente. Fix di hygiene: `clearTimeout` + null in `closeAreaSearchModal`. Test: `tests/run-ui2-area-search-warning-timer-cleanup-node.mjs` (3/3) |
| **BG-16** | HIGH → HIGH | `background/TabScraperFallback.js:1005-1047` | `_trackActiveTab` ora ritorna boolean + 1 retry transient; `createTab` rollback (chiusura popup) on track failure. Pre-fix silent fail orfanava il popup invisibile a `forceCleanupAllTabs`. Test: `tests/run-bg16-trackactivetab-silent-fail-orphan-node.mjs` (13/13) |
| **LIB-4** | MEDIUM → MEDIUM | `lib/ExportAPI.js:1597` | Counter merge in `triggerWebhooks` ora atomic sotto `_webhookMutex` via local deltas Map + re-read. HTTP fetches restano paralleli. Chiude debt esplicitamente noto (commento riga 849-854 pre-fix). Test: `tests/run-lib4-webhook-stats-race-node.mjs` (9/9) |

## Declassificati durante review unbiased (3 di 9)

| ID | Categoria | Razionale |
|---|---|---|
| **CT-2** | known-tradeoff | Race 1.5s anemic-state già etichettata `documented design choice (per comments 701-713)` dal findings.json stesso. NON è un bug, è una scelta. Non rifixarla. |
| **CT-3** | falso positivo | Commento `findJspbPayload` a riga 154-161 descrive lo stato PRE-FIX (`Pre-fix the depth-20 cap…`), seguito dal `Now: total-work cap (NODE_BUDGET)` a riga 162. Il bug-hunter ha letto solo metà del commento. Codice + commento corretti. |
| **BG-19** | known-tradeoff | Stop command race è scelta semantica esplicita (hard-stop vs graceful shutdown). `_executeJob` è bounded a job duration via `stop()` await. Già etichettato NEEDS_REVIEW + Skeptic/Referee concordi. |

## Extra findings emersi durante OF-1 — RESOLVED (2026-05-27 PM)

`cleanTLD` esisteva in **3 copie divergenti** nel codebase. Tutte e 3 ora fixate:

1. ✅ **`offscreen/parser.js:218`** — fixato in OF-1 pass (commit 39ac301)
2. ✅ **`background/TabScraperFallback.js:1005`** — fixato in follow-up PR (questo branch). Era versione pre-CO-11, VULNERABILE a BG-13 + OF-1.
3. ✅ **`lib/EmailExtractor.js:498`** — fixato in follow-up PR (questo branch). Aveva DUE punti vulnerabili: STEP 0 preprocessing regex (trailing class includeva il dot → eat subdomain chains) + main loop (exact-match trim). Entrambi corretti.

**EmailExtractor.cleanTLD STEP 0 trade-off**: il preprocessing era stato disegnato per catturare `.com.tatsu`-style template-builder garbage. Il fix lo stringe a single-segment trailing garbage (`.tatsu` ✓, `.tatsu-X-Y.tatsu` ✗). Pattern multi-dot raro per target italian-B2B; safety win per BG-13 / OF-1 prevale.

**Test totali**: 31/31 nuovi (TabScraperFallback 15/15 + EmailExtractor 16/16) + regression sweep 109/109 (email-validator, email-circuit-breaker, obs3-strip-identifier, tab-fallback-storage, bg16-orphan, of1-parser).

**DEBT-1 unification (cleanTLD)**: aggiunto come P2 strategic. Le 3 copie divergono per ragioni runtime (TabScraperFallback gira in page context via executeScript, drop module closures). Unification richiede portare `cleanTLD` come pure-function importabile in tutti e 3 i context (parallelo a `_stripIdentifierPrefix` DEBT-1).

## Severity reassessment summary

Il report del bug-hunter aveva:
- 4 HIGH, 3 MEDIUM, 1 LOW

Dopo review unbiased + verification:
- 2 HIGH (CT-1, BG-16) — correttamente classificate
- 2 MEDIUM downgrade (CT-4 da HIGH — exploit teorico; UI-2 da HIGH a LOW — no accumulo, no crash)
- 1 MEDIUM mantenuto (LIB-4 — lost telemetry update)
- 1 MEDIUM mantenuto (OF-1)
- 3 declassificati (CT-2, CT-3, BG-19)

**Hunter precision adjusted**: 6/32 = **18.75%** veri bug (vs 25% claimed). Skeptic+Referee accuracy: ~88% (1 falso positivo non rilevato — CT-3).

## Per agent futuri

- **PRIMA di toccare `cleanTLD`** in qualunque dei 3 file, leggere questo appendix C — unification è P2 strategic.
- **PRIMA di re-flaggare CT-2/BG-19** come bug, leggere il commento del codice che li dichiara known-tradeoff.
- **PRIMA di "fix" un commento di documentazione apparentemente sbagliato**, rileggere il commento intero — spesso il "post-fix" segue il "pre-fix" descritto.

---

# APPENDIX D — CSV field-completeness audit (2026-05-28)

> Audit dei campi "raccolti ma buttati": il watcher (`maps-state-watcher.extractBusiness`, ~37 campi) e il detail-fetcher producono dati che muoiono a uno di **tre confini scritti a mano**, prima di arrivare al CSV. Commit di chiusura: **`53abf9a`** (`feat(csv-export)`, pushed to `main`).

## I tre confini dove un campo muore

| # | Confine | File | Cosa filtra |
|---|---|---|---|
| 1 | Forward enrichment R-DETAIL-FETCH | `content/gmb/observer.js:497-500` | ricostruisce un `fields = {}` con SOLO `phone/website/address/rating` → scarta tutto il resto del detail-fetcher |
| 2 | Merge whitelist R-STATE-FULL | `content/gmb/observer.js:1076-1103` | copia riga-per-riga da `stateBiz`; ciò che non è elencato non viene mai salvato |
| 3 | Lista colonne CSV | `background/data-exporter.js:233-358` | un campo può sopravvivere al merge ma non avere colonna |

**Regola per agent futuri:** aggiungere un campo allo CSV richiede SIA una riga nel merge (confine 2) SIA una colonna (confine 3). Una colonna **senza** riga di merge = **colonna morta** (intestazione che dà falsa fiducia, sempre vuota in produzione).

## Chiuso da `53abf9a`

4 campi estratti dal watcher ma droppati al confine 2, ora cablati (+ test + mappa):

| Campo | Sorgente | Esito |
|---|---|---|
| `city` | `inner[166]` | nuova colonna **Comune** |
| `addressFormatted` | `inner[39]` | nuova colonna **Address (Formatted)** (street+CAP+comune+prov normalizzati da Google) |
| `websiteDomain` | `inner[7][1]` | **colonna morta chiusa** (esisteva, sempre vuota) |
| `ownerPhotoUrl` | `inner[157]` | **colonna morta chiusa** |

CSV: 49 → **51 colonne**. Fix collaterale: count-guard stale in `tests/run-r-detail-csv-node.mjs` (`24` → `51`; era rosso silenzioso su exit 0 da quando fu aggiunto R-STATE-FULL).

## Smentito durante l'audit

Un'analisi esterna sosteneva che `hoursRaw`/`reviewCount`/`hoursDaysFound` (detail-fetcher) fossero "salvati in DB" via `index.js:1551-1558`. **Falso.** Il detail-fetcher li produce, ma muoiono al **confine 1** (`observer.js:497-500` inoltra solo 4 campi). Quindi non raggiungono mai `_doEnrichmentMerge` → **il merge a `index.js:1551-1558` è codice morto** (verificato: zero occorrenze di quei campi in un payload `business_enrichment`). Nota: il `reviewCount` a `data-exporter.js:182` è un campo DIVERSO (la review-count per-fascia dell'istogramma prezzi, da `inner[4][9]`), non quello del detail-fetcher. **AGGIORNAMENTO 2026-06-11: il confine 1 è stato cablato (DEBT-CSV-1 risolto, vedi tabella sotto) — questo paragrafo descrive lo stato PRE-fix.**

## DEBT residui ancora aperti

| ID | Severity | Status | Note |
|---|---|---|---|
| **DEBT-CSV-1** | P2 | ✅ RISOLTO 2026-06-11 (WIRE) | Scelta (a), variante fallback: l'observer (`_maybeFireDetailFetch`) ora inoltra `reviewCount`/`hoursRaw`/`hoursDaysFound` (guard speculari al merge); `_doEnrichmentMerge` type-valida i numerici (standard EXP-01 — bridge postMessage forgiabile, `reviewCount` arriva non-escapato nella cella Reviews); CSV via **fallback nelle colonne same-semantics esistenti** (`Reviews` = `(b.reviews ?? b.reviewCount) \|\| ''`, `Opening Hours` = `b.openingHours \|\| b.hoursRaw \|\| ''`) invece di colonne near-duplicate — 53 colonne invariate. `hoursDaysFound` resta DB/telemetria-only. JSON export spreada il record intero (nessuna modifica). Test: `tests/run-debt-csv1-detail-fields-node.mjs` (25 check). Review avversariale: NON CONFUTATO; suoi rilievi (sync docs, misnomer `_tryEnrichDetail`→`_maybeFireDetailFetch`, hardening numerici) applicati pre-commit. Nota fuori scope: `lib/opportuni-auth.js` `reviews: safe.reviews ?? null` non fa back-fill da `reviewCount` (sync Opportuni può mandare null dove il CSV mostra il valore). |
| **DEBT-CSV-2** | P3 | ⏳ aperto (low value) | Campi watcher ancora estratti-ma-non-mergiati, valore basso: `addressFull` (`inner[18]`), `addressLine1/2` (`inner[2][0..1]`), `street` (`inner[82][1]`), `languageCode` (`inner[110]`), `reviewsText` (`inner[4][3][1]`), `reviewsUrl` (`inner[4][3][0]`). Lasciati intenzionalmente. **Correzione 2026-05-28:** `primaryCategory` (`inner[13][0]`) era elencato qui ma **non** è droppato — è consumato come fallback `category` a `observer.js:1050→1068` (`stateCategory`), stesso pattern-ombra di `addressFormatted` pre-fix: popola il campo condiviso `category` solo quando il valore DOM è vuoto, altrimenti è sovrascritto silenziosamente. Value-flow in campo rinominato, non drop (verificato via grep). |

---

# Forensic review 2026-06-10 — risoluzione (chiuso 2026-06-11)

> **Source:** `docs/forensic-review-2026-06-10/` (mega-report + 8 raw + verifica avversariale).
> **Esito:** 16/18 bug funzionali patchati in 3 ondate, ciascuna con suite + 28 probe + review avversariale indipendente (2 BLOCKER trovati e corretti nell'ondata P0). 2 item restano **decisioni di prodotto aperte** (sotto).
> **Commit:** `bcc7e40` (P0 #1-#8) · `ffe684a` (config-fantasma #9-#12) · `9d69af1` (resa/compliance #14-#19).
> Suite a fine lavoro: **103/103**, probe **28/28**.

## Chiusi

| # | Bug | Fix | File |
|---|---|---|---|
| 1 | ReDoS regex P.IVA (quadratica, 15.7s@100k) | gap `{0,20}` + collapse whitespace orizzontale pre-pass + timing test | `lib/partitaIva.js` |
| 2 | Trigger R-DETAIL morto per SPA (patch ISOLATED non vede i pushState della pagina) | ascolta `gmp:urlchange` dal MAIN watcher + `popstate`; rimossa patch ISOLATED morta | `content/gmb/observer.js`, `maps-state-watcher.js` |
| 3 | wrapper `saveBusiness` droppava le options (`{retry:false}` del drain DLQ ignorato) | firma `(business, options)` → forward | `lib/db.js` |
| 4 | Export API troncati a 1000 con `success:true` | `{maxLimit}` override sui 3 `exportAs*`; `api_query` resta cappato | `lib/ExportAPI.js` |
| 5 | Keepalive leak post-area-search (alarm mai fermato su completamento naturale) | hook `setOnRunFinished` in `finishTurbo` + **refcount per holder** (email vs area — fix BLOCKER review: i due flussi condividevano l'alarm) | `background/area-search.js`, `index.js` |
| 6 | Harness browser test morto (import di moduli cancellati rigettava l'intero graph) | re-point a `email-scraper-v2`, rimossi test del modulo debounce cancellato, net d'integrità import, scan wave4 esteso a `tests/` | `tests/*` |
| 7 | `finishTurbo` disonesto (duration epocale su abort + "Complete! 🎉" su ogni esito) | guard su `startTime` + campo `reason` (completed/stopped/aborted/saturated) + funnel del crash del run-loop | `background/area-search.js`, `ui/area-search-modal.js` |
| 8 | HTML malformato sidepanel (footer dentro body, overlay non chiuso) + `refreshStats()` fantasma | div bilanciati 136/136; `window.GhostMapUI.loadStats()` reale | `ui/sidepanel.html`, `ui/failed-modal.js` |
| 9 | AutoScaler girava coi default (max **10**, doppio del tetto anti-detection 5) per race singleton first-config-wins | `configureAutoScaler()` autoritativa (reconfigure live) + default costruttore 10→5 + accessor puri | `lib/AutoScaler.js`, `index.js`, `jobQueue.js`, `email-scraper-v2.js` |
| 10 | slider `maxConcurrent` write-only | `getAutoScaler().setConcurrency()` in `update_settings`/`loadSettings`; tetto UI 10→5 | `index.js`, `ui/sidepanel.html` |
| 11 | SessionPool coi default (3 err/3600s invece di 5/1800s) | `initialize()` ri-applica i knob all'istanza viva; rimosso `getSessionPool()` morto/eager in TabScraperFallback; area-search lazy | `lib/SessionPool.js`, `TabScraperFallback.js`, `area-search.js` |
| 12 | `loadConfig()` mai invocato (override selettori UI morti) — **metà tecnica** | `loadConfig()` ora awaited nel realm content-script (dove `CONFIG.selectors` è consumato). **Metà UI = decisione aperta** (sotto) | `content/gmb/index.js` |
| 14 | Half-open sotto-soglia in ENTRAMBI i circuit breaker (un singolo errore transiente escalava a aperto; il check soglia era irraggiungibile) | guard: macchina half-open solo per circuiti realmente aperti (`failures>=THRESHOLD && openedAt`) | `lib/CircuitBreaker.js`, `email-scraper-v2.js` (+ replica test allineata) |
| 15 | Double-accounting Cloudflare (cooldown degradato 5→3min) + zero-accounting EMPTY_HTML | single-accounting via errore taggato `_fetchAccounted`; il catch salta la tripla; EMPTY_HTML resta non-circuit (routing a tab fallback, deliberato) | `email-scraper-v2.js` |
| 16 | Mismatch timeout 12s/36s detail-fetch (fetch lenti-ma-riusciti persi, URL bloccato per sempre) | timeout 12s→40s (copre worst-case fetcher); su timeout libera `_detailFetchAttempted` per retry | `content/gmb/observer.js` |
| 17 | Fallback R-STATE non iniettava il detail-fetcher | helper `_injectMainWorldScript` inietta SIA watcher SIA detail-fetcher (specchia il manifest) | `content/gmb/observer.js` |
| 18 | Celle griglia perse in silenzio (coda batch abbandonata, contata come completata) | i 3 path di abort registrano la coda in `failedSearches`; stat `cellsNotSearched` accumulata, preservata in DB-truth, mostrata nel dialog | `background/area-search.js`, `ui/area-search-modal.js` |
| 19 | `factoryReset` disonesto (clear inghiottito, `deleteIndexedDB` mai rigetta) | `deleteIndexedDB` ritorna `{ok,failed,blocked,timedOut}`; `factoryReset` calcola `dataCleared` e ritorna `'partial'` se non confermato; UI onora lo status | `background/index.js`, `ui/sidepanel.js` |

**Refutato dalla review avversariale (nessun fix):** `onQueueEmpty` double-fire (guard H-3 già corretto by design).

**Corruzioni da edit interrotto trovate e riparate durante il lavoro** (non parte dei 18, ma scoperte e fixate): `lib/SessionPool.js` `initialize()` troncata, `lib/AutoScaler.js` costruttore con `maxConcurrency`/`desiredConcurrency` droppati. Entrambe colte da `node --check` + probe regression-gate.

## Residui Fase 0 (HANDOFF §3.B) — chiusi 2026-06-11

| ID | Bug | Fix | File |
|---|---|---|---|
| **RES-1** | `transaction.onabort` mancante: un abort a commit-time (quota al flush, abort() esplicito) emette SOLO "abort" — né `request.onerror` né `transaction.onerror` — quindi la promise di `_saveBusinessOnce` (resolve su `oncomplete`) non si settlava mai → pipeline save-DLQ appesa per sempre | handler `onabort` che rigetta preservando il nome errore (`QuotaExceededError` → dead-letter fast-fail; `AbortError` sintetico → retry transient, put idempotente); flag `alreadyRejected` anti log-triplo; handler difensivo anche in `_transaction` | `lib/db.js` |
| **RES-2** | `scrapeError` mai azzerato al successo: `updateBusiness` è full-put → l'errore stantio di un run fallito precedente sopravviveva al re-scrape riuscito e `getFailedBusinesses` (truthiness) ri-elencava il business per sempre in "Retry Failed" | `buildBusinessUpdates` emette `scrapeError: null` quando il run trova email (solo su successo — percorsi di fallimento e invariante PIVA-01 intatti); assert PIVA-01 aggiornato (chiave assente → null) | `lib/businessUpdates.js`, `tests/run-business-updates-piva01-node.mjs` |

Test dedicato: `tests/run-forensic-phase0-residuals-node.mjs` (static + replica commit-time-abort + end-to-end filtro Retry Failed). Review avversariale: RES-1/RES-2 NON CONFUTATI nel merito; razionale `_transaction` corretto su suo rilievo (lì non c'era hang — handler difensivo) e log-triplo deduplicato.

## Fase 1 purge — dead code rimosso (2026-06-11, HANDOFF §3.C)

Verifica "zero importer di produzione" rifatta a HEAD prima di ogni cancellazione. Rimossi:

| Cosa | LOC | Note |
|---|---|---|
| `lib/RequestContext.js` | 574 | zero importer; tolto anche dalla lista-scan di `run-bulk-falsy-defaults-lint-node.mjs` |
| `lib/EmailValidator.js` | 277 | quality-scoring irraggiungibile |
| `lib/TimerRegistry.js` | 398 | + drain-teatro in `area-search.stopTurbo` (H-002 metà registry): nessun sito registrava timer con owner `'area-search'`, bucket sempre vuoto |
| `content/gmb/scroller.js` | 109 | `performance.test.js` usa una INLINE COPY, non importa |
| `background/email-scraping-controller.js` | 34 | dead extraction mai cablata; rimosso anche il describe M2-BUG5 che testava solo il modulo morto |
| `db.batchSave` + `_batchSaveInternal` + `BatchSaveMutex` | ~150 | zero caller di produzione (ogni write passa da `saveBusiness`); rimossi anche `run-batchsave-preventdefault-node.mjs`, `run-batchsave-mutex-node.mjs` (testava copia inline della classe cancellata), 2 describe in `bugfix_test.js`, 1 test in `db.test.js` (caller browser-harness trovato dalla review avversariale) |
| `Trend_ghost/` (24 file), `proposta/` (solo .DS_Store) | 4.4k | archiviati (recuperabili da git history) |
| 7 `.DS_Store` + `.agent/` (34 file) | — | untracked via `git rm --cached` (gitignore già li copriva) |

**Lezioni conservate dal codice batchSave rimosso** (per chi dovesse reintrodurre scritture batch): B8-1 — in un batch IDB multi-put serve `event.preventDefault()` nel `request.onerror` o un singolo errore aborta l'intera transazione (MDN best practice); B8-5/M3-001 — un mutex con acquire senza timeout deadlocka per sempre se l'holder muore (default 60s, override per caller); M6-INT3 — ogni path di scrittura DEVE normalizzare `googleMapsUrl` come `saveBusiness` (oggi pinnato da `tests/url_canonical.test.js` + `run-url-normalizer-bug2-node.mjs`).

**Deliberatamente NON rimossi:** `lib/EmailExtractor.js` (reference dei parity-test `_stripIdentifierPrefix`, destinato a diventare SSOT vivo in DEBT-1); sottosistema webhook ExportAPI (QW-15 resta **decisione utente**: register/list/unregister sono API esterne funzionanti e il codice SSRF è nella lista don't-touch §7 — vedi sotto); `ui/sidepanel-reset.js` (vivo nei test); riferimenti già-morti a batchSave in `tests/security-tests.js` (file non caricato da nessun HTML — candidato a purge futuro).

## Fase 4.1 — ESLint flat config introdotto (2026-06-11, HANDOFF §3.F.1)

`eslint.config.mjs` + devDep pinnate project-local (`eslint@9.39.1`, `eslint-plugin-import@2.32.0`, `globals@16.5.0`, `@eslint/js@9.39.1`). Scope: solo produzione (lib/background/content/ui/offscreen); test esclusi by design. Politica severità: **error** per le classi che hanno GIÀ prodotto bug shippati (no-undef → forensic #8 `refreshStats` fantasma; no-dupe-keys; no-unreachable; import/no-duplicates — 1 trovato e fixato subito in data-exporter); **warn** per l'igiene progressiva (no-unused-vars). Baseline al setup: **0 errori, 47 warning**. Comandi: `npm run lint` (gate errori) / `npm run lint:strict` (target finale, warnings inclusi).

## Fase 2.3 — ciclo import rotto (2026-06-11, HANDOFF §3.D.3)

L'unico ciclo del codebase (`email-scraper-v2 ⇄ TabScraperFallback`, nato dal back-import HIGH-003 per `isCircuitOpen`/`recordCircuitFailure`) è rotto via **injection**: `TabScraperFallback` espone `setCircuitHooks()` con default fail-open (stesso comportamento osservabile del pre-fix `?.`); `email-scraper-v2` — suo unico importer — inietta le 2 funzioni a module-eval (hoisting → sicuro; SW restart → re-wiring automatico). `recordCircuitSuccess` non serve nel fallback: il successo è registrato by-design dall'orchestratore (esv2 ~:2017-2030). **`import/no-cycle` alzato warn → ERROR** (passa: 0 errori, 45 warning). Test: `tests/run-cycle-break-circuit-hooks-node.mjs` (17 check). Review avversariale: NON CONFUTATO su tutte le 7 linee.

## DEBT-CSV-1 ROLLBACK parziale + DF-PARSE-1 + RATING-LOCALE-1 (2026-06-11, sera — dal primo export reale)

L'analisi del primo CSV reale (run utente, pub Verona, 56 righe) ha smentito la metà *user-facing* di DEBT-CSV-1 e scoperto 2 bug dati:

| ID | Severity | Status | Evidenza e stato |
|---|---|---|---|
| **DEBT-CSV-1-ROLLBACK** | P2 | ✅ fatto | I fallback CSV (`Opening Hours ← hoursRaw`, `Reviews ← reviewCount`) sono stati REVERTITI: `hoursRaw` è uno slice JSPB grezzo da 1000 char (input di telemetria PROVISIONAL, mai pensato per l'utente) e `reviewCount` è mis-parsato (vedi DF-PARSE-1). Il forwarding observer→merge e la persistenza DB/JSON RESTANO (corretti); ri-abilitare i fallback solo dopo la validazione del parser. Test aggiornato (pin del rollback). |
| **DF-PARSE-1** | P2 | ⏳ aperto | La regex anchor `<rating>,<reviewCount>` di `content/gmb/detail-fetcher.js` (~:212-220) si aggancia male nel pb reale: nei business con numeri nel NOME il reviewCount = il numero del nome (evidenza empirica: 88TRE→88, Benaco 70→70, Pizzeria 80/90s→80, Pub 900→900); nelle altre righe rating==reviews (4,4 / 5,5). Il campo era marcato PROVISIONAL con telemetria apposta — la telemetria ora è raggiungibile (post DEBT-CSV-1 wire) e va letta su un run di smoke per ri-ancorare la regex. |
| **RATING-LOCALE-1** | P2 | ⏳ aperto | Rating sempre INTERO nell'export (4 o 5) mentre i rating reali sono 4,x: i decimali italiani con la VIRGOLA ("4,6") vengono troncati da `parseFloat`/`parseInt` da qualche parte nella catena card/state/detail (es. Art Café: istogramma prezzi con 163 recensioni ma Rating=4, Reviews=4). Pre-esistente, NON introdotto dalle ondate forensic. Root-cause da fare: cercare `parseFloat`/`parseInt` su testo localizzato in observer (card), state-catalog (`ratingDecimal`) e detail-fetcher. |

Nota positiva dallo stesso export: coordinate 56/56 (EXP-01 ✓), P.IVA estratte+formattate ✓, email reali ✓ (rumore da template: `office@yourcompany.com`, `hi@inspiro.com`, social wpzoom, piattaforme menu/booking leggimenu/bookta/superagenda — candidati blacklist), Hours Weekly strutturate ✓, status coerenti ✓, escaping RFC corretto anche sulle celle JSPB ✓.

## E2E-HARNESS-1 — walking-skeleton E2E rotto agli stadi 3-4 (pre-esistente, NON una regressione)

**Scoperto 2026-06-11 durante l'assessment di rilascio.** `npm run test:e2e` fallisce a "3. content-script INJECTION (MAIN world)" (`__gmpMapsStateWatcherInstalled` mai visto; solo `__gmpCaptured`, che è l'hook del test stesso) e di conseguenza a "4. watcher POSTS". Evidenza di triage:
- **Identico fallimento al commit pre-forensic `5c59407`** (worktree, stessa Chrome 149): stesso first-break, stessa diagnostica → NON causato dalle ondate forensic.
- Fallisce uguale in headless E headful; lo stadio 5 dà Protocol error (`Target.attachToTarget`) → fragilità dell'harness puppeteer, non della spine.
- **Smoke reale dell'utente lo stesso giorno (pub a Verona, profilo Chrome reale): l'estensione produce output** → l'iniezione MAIN-world via manifest funziona nel browser reale; il problema è il Chrome lanciato da puppeteer (content_scripts `world: MAIN` + `--load-extension` su Chrome 149 è una combinazione con regressioni note).

**Status:** ☑ CHIUSO 2026-08-26. Causa radice trovata, ed era doppia.

1. **Chrome stable non carica piu' l'estensione da CLI.** Chrome 151 accetta `--load-extension` e non carica nulla. Verificato provando quattro combinazioni di flag (`--disable-extensions-except`, `--enable-unsafe-extension-debugging`, `--silent-debugger-extension-api`, flag da solo): nessuna carica Ghost Map Pro. Su **Chrome for Testing 152** la stessa riga di comando funziona.
2. **Lo stadio 1 era un falso positivo.** Cercava "un qualsiasi service worker `chrome-extension://`" e trovava **Google Network Speech**, un component extension di Chrome. Per questo il gate diceva "extension service-worker alive — id=fignfifoniblkonapihmkfakmlgkbkcf" mentre di nostro non girava niente. L'id nella diagnostica del 2026-06-11 e' quello del componente Google, non il nostro (il nostro e' `nnlfbklnldpibconimdnmjfgmgejgkcg`).

Fix: il test risolve il browser in ordine `E2E_CHROME` → `./chrome` (Chrome for Testing, installato con `npx @puppeteer/browsers install chrome@stable`, cartella gitignorata) → Chrome di sistema, e lo stadio 1 verifica l'identita' leggendo `chrome.runtime.getManifest().name`. Se l'estensione non c'e', il messaggio dice come installare il browser giusto.

**Esito della verifica live (2026-08-26, headless, Chrome for Testing 152):** spine passiva tutta verde. Estensione caricata (v9.13.0), entrambi gli script MAIN installati, `gmp:state-map` con **16 business** catturati da una ricerca Maps reale, SW con `chrome.storage.local` popolata e IndexedDB creata. L'iniezione MAIN-world funziona: il sospetto del 2026-06-11 sull'harness era giusto, il prodotto non era rotto.

### Nuovo residuo aperto emerso dalla review

| ID | Severity | Status | Note |
|---|---|---|---|
| **RES-3** | P3 | ✅ RISOLTO 2026-06-11 | `_transaction` per mode `readwrite` ora risolve SOLO su `transaction.oncomplete` (commit confermato; `request.result` catturato a onsuccess e consegnato dopo); `readonly` mantiene l'early-resolve. Pre-fix `deleteBusiness`/`clear` riportavano successo anche se il commit poi abortiva. Tutti i caller verificati pronti alla nuova reject (delete_business/batch try/catch; clear_data → UI mostra errore; factoryReset #19 → `partial` onesto). L'onabort RES-1 è ora load-bearing per readwrite. Latenza marginale (transazioni già serializzate dal motore IDB). Test: sezione RES-3 in `tests/run-forensic-phase0-residuals-node.mjs` (9 check). Review avversariale: NON CONFUTATO. |

## Decisioni di prodotto ancora aperte (NON patchate — richiedono input utente)

| ID | Severity | Status | Note |
|---|---|---|---|
| **FORENSIC-12-UI** | P2 | ⏳ aperto | I 4 campi selettore del Settings UI (`title`/`phone`/`website`/`address`) puntano a chiavi che **nessun consumer legge**: `SelectorEngine` ha strategie hardcoded e ignora `CONFIG.selectors`; l'unico consumer reale (`observer.js:920`) legge solo `businessLink`. La metà tecnica (`loadConfig()` mai invocato) è chiusa; far funzionare i 4 input richiede O **rimuovere il tab finto** O **costruire la feature** (wire SelectorEngine + content script agli override). Decisione utente. |
| **FORENSIC-13-ROBOTS** | P1 | ⏳ aperto (utente: "ci penseremo in un secondo passaggio") | Bypass robots.txt via tab fallback: `scrapeWithTab` parte incondizionatamente quando 0 email e non ricontrolla robots; `getCrawlDelay` parsato e mai applicato. Enforcement pieno ridurrebbe la resa sui siti disallowed — l'utente vuole testare prima. |

# GhostMap Pro — Codebase Map (master index)

> **Generated:** 2026-05-26 (Wave 1 overview) → **Wave 2 completed:** 2026-05-26 (function-level)
> **Updated:** 2026-05-27 — post doc-driven bug-hunt sprint (10 PR merged: 5 BUG + 5 DEBT/NEW). Vedi `FINDINGS.md` **Appendix B** per outcome dettagliati.
> **Updated:** 2026-05-28 — CSV field-completeness audit (commit `53abf9a`): 4 campi watcher estratti-ma-droppati ora cablati (`city`→Comune, `addressFormatted`→Address (Formatted), + 2 colonne morte `websiteDomain`/`ownerPhotoUrl`). CSV portato dall'audit a 51 colonne, poi **53** (commit `b884155`: +2 colonne raggio area-search `Distance From Center (km)`/`Out Of Radius`). Vedi `FINDINGS.md` **Appendix D**.
> **Updated:** 2026-05-29 — P.IVA extraction SSOT: nuovo `lib/partitaIva.js` de-triplica il regex (era copiato in `offscreen/parser.js`, `background/index.js` `parseHTMLDirect`, `background/TabScraperFallback.js`) + aggiunge fallback **composite-label** (`P.IVA/C.F. NNN`, `Cod.Fisc./Part.IVA/… NNN`) checksum-validato (wira il validatore `validatePartitaIva` prima morto). Diagnosi empirica su 57 siti reali in `docs/runtime-verification/`. Vedi `layers/lib.md`.
> **Scope:** estensione Chrome MV3 completa + PoC TypeScript + fork PoC + test suite
> **Methodology:** mappatura modulo+API pubblica via agenti paralleli + hotspot git + manifest analysis + function-level granular pass

> **⚠️ Agent futuri**: prima di proporre fix per BUG-1/2/3/4/5 o per i finding §2.5/§6.1, consultare `FINDINGS.md` Appendix B — molti issue sono già chiusi (PR #69–#78, 2026-05-27).

---

## TL;DR

GhostMap Pro è un'**estensione Chrome MV3** matura (~56k LOC di codice sorgente, 138 file produzione) per estrazione lead da Google Maps (email, P.IVA, telefono) con:
- Service Worker dispatcher monolitico (thin orchestration shell) + content scripts ISOLATED+MAIN world
- Anti-detection (fingerprint rotation, session pool, circuit breakers adattivi)
- Persistenza SW-eviction-safe (IndexedDB + chrome.storage.session/local)
- Mutex-based concurrency control esplicito
- Telemetry-driven selector decay detection
- Pipeline JSPB capture (state polling + detail fetcher, v9.8+)

Componenti aggiuntivi nella repo:
- **Trend_ghost/** — PoC standalone non collegato, archive candidate
- **opportuni-poc/** — PoC TypeScript (Hono worker + Next.js dashboard) per correlazione business/prezzi immobiliari

**Documentazione prodotta:** 66 file MD, ~11.800 LOC (ratio ~21% docs/code).

---

## Documenti chiave

| Documento | Contenuto | Quando consultarlo |
|---|---|---|
| **[CODEBASE_MAP.md](CODEBASE_MAP.md)** (questo file) | Indice master, navigation | Punto d'ingresso |
| **[FINDINGS.md](FINDINGS.md)** | Smell concreti, race candidates, quick wins (~24 voci con file:line) | Per pianificare refactor/fix |
| **[layers/](layers/)** | Mappatura **livello overview** per layer (Wave 1) | Per capire un layer in 5 min |
| **[functions/](functions/)** | Mappatura **funzione-per-funzione** dei 58 file produzione (Wave 2) | Per capire un modulo in dettaglio |
| **[diagrams/](diagrams/)** | 5 diagrammi Mermaid C4 + sequence | Per visualizzare i flussi |

---

## Inventory globale

| Layer | File | LOC | Note |
|---|---|---|---|
| `background/` | 12 | 12.553 | Service Worker — dispatcher, queue, scraper |
| `lib/` | 31 | 15.841 | Utility, infrastructure, domain logic, anti-detection |
| `ui/` | 14 | 9.296 | Sidepanel + modal + welcome |
| `offscreen/` | 2 | 587 | Parser HTML in offscreen document |
| `content/gmb/` | 6 | ~3.300 | Content scripts ISOLATED + MAIN (loader, index, observer, maps-state-watcher, detail-fetcher, scroller) |
| `tests/` | 92 | 21.384 | Custom runner + Node smoke runners |
| `Trend_ghost/` | 16 | 4.398 | PoC standalone — ARCHIVE CANDIDATE |
| `opportuni-poc/` | 22 | 2.260 | TypeScript (worker + dashboard) |
| **TOTALE produzione** | **~70** | **~42k** | (escluso tests/Trend_ghost/opportuni-poc) |
| **TOTALE repo** | **~195** | **~70k** | |

---

## Mappa modulare (Wave 1 — overview per layer)

Documenti in `docs/codebase-map/layers/`:

| Layer | File MD | Cosa contiene |
|---|---|---|
| Background + content/gmb | [`layers/background.md`](layers/background.md) | Architecture overview, 5 cross-module flows, concurrency model |
| Lib (utility/infrastructure) | [`layers/lib.md`](layers/lib.md) | 31 moduli raggruppati per responsabilità, dep graph |
| UI + offscreen | [`layers/ui.md`](layers/ui.md), [`layers/ui.json`](layers/ui.json) | 23 UI→SW actions, modal architecture |
| Trend_ghost (PoC fork) | [`layers/trend_ghost.md`](layers/trend_ghost.md) | Confronto manifest, file drift, unique modules |
| Opportuni-poc (TS) | [`layers/opportuni_poc.md`](layers/opportuni_poc.md), [`layers/opportuni_poc.json`](layers/opportuni_poc.json) | Stack TS, endpoint, DB schema |
| Tests | [`layers/tests.md`](layers/tests.md) | Test types, coverage gap |

---

## Mappa granulare (Wave 2 — funzione-per-funzione)

Documenti in `docs/codebase-map/functions/`. **58 file documentati**, ~10.000 LOC di documentazione.

### `background/` — 11 file

| File | Documentazione | LOC src | Hotspot |
|---|---|---|---|
| index.js | [`functions/background/index.md`](functions/background/index.md) | 2.745 | 🔴 37 commit |
| area-search.js | [`functions/background/area-search.md`](functions/background/area-search.md) | 3.287 | 🔴 18 commit |
| email-scraper-v2.js | [`functions/background/email-scraper-v2.md`](functions/background/email-scraper-v2.md) | 2.034 | 🟠 11 commit |
| jobQueue.js | [`functions/background/jobQueue.md`](functions/background/jobQueue.md) | 1.632 | 🟠 12 commit |
| TabScraperFallback.js | [`functions/background/TabScraperFallback.md`](functions/background/TabScraperFallback.md) | 1.334 | 🟠 9 commit |
| website-extractor.js | [`functions/background/website-extractor.md`](functions/background/website-extractor.md) | 644 | 🟡 10 commit |
| offscreen-manager.js | [`functions/background/offscreen-manager.md`](functions/background/offscreen-manager.md) | ~400 | |
| data-exporter.js | [`functions/background/data-exporter.md`](functions/background/data-exporter.md) | ~400 | |
| message-validator.js | [`functions/background/message-validator.md`](functions/background/message-validator.md) | ~45 | |
| email-scraping-controller.js | [`functions/background/email-scraping-controller.md`](functions/background/email-scraping-controller.md) | ~35 | ⚠️ DEAD |
| PerformanceMonitor.js | [`functions/background/PerformanceMonitor.md`](functions/background/PerformanceMonitor.md) | ~80 | |

### `lib/` — 31 file

#### Storage & concurrency primitives
[`functions/lib/db.md`](functions/lib/db.md) · [`functions/lib/SessionPool.md`](functions/lib/SessionPool.md) · [`functions/lib/swState.md`](functions/lib/swState.md) · [`functions/lib/mutex.md`](functions/lib/mutex.md) · [`functions/lib/CircuitBreaker.md`](functions/lib/CircuitBreaker.md) · [`functions/lib/AutoScaler.md`](functions/lib/AutoScaler.md) · [`functions/lib/TimerRegistry.md`](functions/lib/TimerRegistry.md)

#### Domain extraction
[`functions/lib/SelectorEngine.md`](functions/lib/SelectorEngine.md) · [`functions/lib/EmailExtractor.md`](functions/lib/EmailExtractor.md) · [`functions/lib/EmailValidator.md`](functions/lib/EmailValidator.md) · [`functions/lib/urlNormalizer.md`](functions/lib/urlNormalizer.md) · [`functions/lib/phone-normalizer.md`](functions/lib/phone-normalizer.md) · [`functions/lib/sanitize.md`](functions/lib/sanitize.md)

#### Anti-detection / HTTP
[`functions/lib/FingerprintGenerator.md`](functions/lib/FingerprintGenerator.md) · [`functions/lib/RobotsCompliance.md`](functions/lib/RobotsCompliance.md) · [`functions/lib/SitemapDiscovery.md`](functions/lib/SitemapDiscovery.md) · [`functions/lib/NavigationHooks.md`](functions/lib/NavigationHooks.md) · [`functions/lib/data-browser-versions.md`](functions/lib/data-browser-versions.md)

#### Monitoring / observability
[`functions/lib/Statistics.md`](functions/lib/Statistics.md) · [`functions/lib/SystemMonitor.md`](functions/lib/SystemMonitor.md) · [`functions/lib/devLogger.md`](functions/lib/devLogger.md) · [`functions/lib/RequestContext.md`](functions/lib/RequestContext.md)
<!-- TurboStateMachine.md link removed 2026-06-11 (forensic sync): lib/TurboStateMachine.js was deleted as an orphan (MUTEX-01) and its doc with it; the dangling link is gone. -->

#### API / infrastructure
[`functions/lib/ExportAPI.md`](functions/lib/ExportAPI.md) · [`functions/lib/opportuni-auth.md`](functions/lib/opportuni-auth.md) · [`functions/lib/ServiceContainer.md`](functions/lib/ServiceContainer.md) · [`functions/lib/infrastructure.md`](functions/lib/infrastructure.md) · [`functions/lib/enrichmentRetryQueue.md`](functions/lib/enrichmentRetryQueue.md) · [`functions/lib/config.md`](functions/lib/config.md) · [`functions/lib/utils.md`](functions/lib/utils.md) · [`functions/lib/geo-grid.md`](functions/lib/geo-grid.md)

### `ui/` — 9 file

[`functions/ui/sidepanel.md`](functions/ui/sidepanel.md) (🔴 14 commit) · [`functions/ui/storage-modal.md`](functions/ui/storage-modal.md) · [`functions/ui/failed-modal.md`](functions/ui/failed-modal.md) · [`functions/ui/area-search-modal.md`](functions/ui/area-search-modal.md) · [`functions/ui/welcome.md`](functions/ui/welcome.md) · [`functions/ui/messaging.md`](functions/ui/messaging.md) · [`functions/ui/animations.md`](functions/ui/animations.md) · [`functions/ui/dev-bootstrap.md`](functions/ui/dev-bootstrap.md) · [`functions/ui/sidepanel-reset.md`](functions/ui/sidepanel-reset.md) (⚠️ DEAD)

### `content/gmb/` — 6 file

[`functions/content-gmb/index.md`](functions/content-gmb/index.md) (vero entry-point, durable queue) · [`functions/content-gmb/loader.md`](functions/content-gmb/loader.md) (27-LOC shim) · [`functions/content-gmb/observer.md`](functions/content-gmb/observer.md) (🟠 21 commit, ISOLATED) · [`functions/content-gmb/maps-state-watcher.md`](functions/content-gmb/maps-state-watcher.md) (🟠 15 commit, MAIN) · [`functions/content-gmb/detail-fetcher.md`](functions/content-gmb/detail-fetcher.md) (MAIN) · [`functions/content-gmb/scroller.md`](functions/content-gmb/scroller.md) (⚠️ DEAD)

### `offscreen/` — 1 file

[`functions/offscreen/parser.md`](functions/offscreen/parser.md) (⚠️ duplica EmailExtractor/Validator inline)

---

## Hotspot git (file più volatili)

| Commit | LOC | File | Doc |
|---|---|---|---|
| **37** | 2.745 | background/index.js | [📄](functions/background/index.md) |
| **21** | 1.293 | content/gmb/observer.js | [📄](functions/content-gmb/observer.md) |
| **18** | 3.287 | background/area-search.js | [📄](functions/background/area-search.md) |
| **15** | 860 | content/gmb/maps-state-watcher.js | [📄](functions/content-gmb/maps-state-watcher.md) |
| **14** | 2.220 | ui/sidepanel.js | [📄](functions/ui/sidepanel.md) |
| **12** | 1.632 | background/jobQueue.js | [📄](functions/background/jobQueue.md) |
| **11** | 529 | content/gmb/detail-fetcher.js | [📄](functions/content-gmb/detail-fetcher.md) |
| **11** | 2.034 | background/email-scraper-v2.js | [📄](functions/background/email-scraper-v2.md) |
| **10** | 644 | background/website-extractor.js | [📄](functions/background/website-extractor.md) |
| **9** | 1.334 | background/TabScraperFallback.js | [📄](functions/background/TabScraperFallback.md) |

---

## Cross-layer message contract

### UI → Service Worker (17 azioni outgoing + ~20 broadcast incoming)
Catalogo completo: vedi `functions/ui/sidepanel.md` (sezione "Outgoing messages to SW" + "Incoming broadcasts").

### Service Worker dispatcher (41 azioni totali)
Vedi `functions/background/index.md` — sezione "Message dispatcher action handlers".

### Content script → Service Worker
- `business_found` (one-per-message, da `content/gmb/index.js`) — **NOT** `business_batch`
- `business_enrichment` (R-DETAIL panel scrape OR R-DETAIL-FETCH network fetch)
- postMessage interno ISOLATED↔MAIN: `gmp:state-map`

### Service Worker → Offscreen
- `parse_html` — invocato per HTML parsing pesante

---

## Concurrency primitives

| Primitive | Location | Use sites |
|---|---|---|
| `Mutex` (basic) | `lib/mutex.js` | webhook register/unregister, half-open CB (BG-14), jobQueue resume (P0-001), offscreen setup (FIX-001) |
| `BatchSaveMutex` (with timeout) | inline in `lib/db.js` | db batch saves (M3-001, B8-5 60s default) |
| `chrome.storage.session` (via `lib/swState.js`) | persist SW-eviction-safe | email progress (BG-4), jobQueue CB (BG-7), email CB per-dominio (B4-2), tab-fallback ledger (B5-4) |
| Debounce | `lib/utils.js` | persistence (CircuitBreaker 100ms, SessionPool 30s interval), area-search turbo persist (BG-9 leading-edge) |
| `ServiceContainer` | `lib/ServiceContainer.js` | late-binding singleton; cycle detection via `loading` Map (**NON** single-flight su Promise async — vedi §6.2 FINDINGS) |

---

## Persistence layers

| Storage | Backed by | Contiene | Note |
|---|---|---|---|
| **IndexedDB** | `lib/db.js` (v3, index `hasWebsite`) | Business records (email, phone, P.IVA, enrichment fields) | Migration v1→v3 (B8-3) |
| **`chrome.storage.local`** | `lib/SessionPool.js`, `lib/ExportAPI.js` | SessionPool persisted, API keys, webhook registry | 30s periodic persist |
| **`chrome.storage.session`** | `lib/swState.js` | Stato volatile SW-eviction-safe | Pattern `createSessionState` |
| **`localStorage`** | `content/gmb/index.js` | `gmp:pending_businesses` durable queue (cap 100) | Content-script-local |
| **In-memory singletons** | `lib/ServiceContainer.js` | CircuitBreaker, AutoScaler, Statistics, NavigationHooks (ricostruiti al boot) | Re-factory on SW wake |

---

## Diagrammi

Vedi [`diagrams/`](diagrams/):
- [`c4-context.mmd`](diagrams/c4-context.mmd) — System Context
- [`c4-container.mmd`](diagrams/c4-container.mmd) — Container diagram
- [`c4-component-scraping.mmd`](diagrams/c4-component-scraping.mmd) — Component: scraping pipeline
- [`flow-area-search.mmd`](diagrams/flow-area-search.mmd) — Sequence: area search turbo
- [`flow-email-scrape.mmd`](diagrams/flow-email-scrape.mmd) — Sequence: email scraping lifecycle

Visualizzazione in IDE: aprire `.mmd` con un Mermaid preview extension (VS Code: "Mermaid Preview").

---

## Findings summary

[`FINDINGS.md`](FINDINGS.md) — **24 voci** organizzate in:
- 3 hotspot P0
- 10 smell concreti rilevati Wave 2 (con citazione file:line)
- 8 dead-code candidate
- 6 duplicazioni cross-modulo
- 5 compute waste (ipotesi da profilare)
- 3 race conditions residue
- 5 coverage gap critici
- 19 quick wins (totale ~12h effort)

**Vai a [FINDINGS.md](FINDINGS.md)** per le raccomandazioni azionabili.

---

## Metodologia & limiti

- Wave 1 (overview) condotto con agenti `Explore` read-only — alcuni summary erano alto-livello.
- Wave 2 (function-level) condotto con agenti `general-purpose` scrivibili — risultati molto più dettagliati e accurati.
- Wave 2 ha **smentito 2 ipotesi Wave 1** e **scoperto file non noti** (`content/gmb/loader.js`, `content/gmb/index.js`, `content/gmb/scroller.js`).
- I file `.json` machine-readable esistono solo per `ui/` e `opportuni-poc/` (gli unici prodotti dagli agenti Wave 1 che potevano scrivere).
- Documentazione granulare in `functions/` è esaustiva su 58 file produzione; **non copre** test files, Trend_ghost, opportuni-poc (overview-level in `layers/` è sufficiente per quelli).
- **`background/sw.js`** (intenzionalmente non documentato): wrapper di 2 righe — `import './index.js'` + console.log. Non ha logica auditable; il contenuto reale è in `background/index.js` (documentato). Coverage gap audit 2026-05-27 conferma: zero file produzione con logica reale fuori dalla mappa.

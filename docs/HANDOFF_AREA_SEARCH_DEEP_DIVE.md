# Handoff — Area Search **atomic deep-dive**

> **Documento di passaggio di contesto.** Il prossimo agent deve leggere QUESTO file PRIMA di toccare il codice, poi caricare il superprompt in [SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md](SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md) come istruzioni iniziali.
> Branch: `main` · Data: 2026-05-08 · Autore handoff: Claude Opus 4.7
> Stato: **investigazione non iniziata** — solo scoping e materiali pronti.

---

## 1. Stato del repo — commit di riferimento

```
3b6ab5e chore(audit): annotate dead-config + deprecation candidates from architecture audit
2c06c04 docs(architecture): single-file architecture.html + regen-inventory.sh
3ad152a feat(area-search): mirror v9.10 detail-fetch into popup tabs → v9.11.0
596de7d refactor(enrich): single canonical URL key + retry queue → v9.10.0
5e98ace docs: handoff v9.9.0 detail-fetch for next agent
c00b6fe feat(detail): enable detail-fetch by default in v9.9.0
```

Versione corrente in `manifest.json`: **v9.11.0**.

### Cosa è cambiato negli ultimi 2 commit (rilevante per questa indagine)

- **`3ad152a` (v9.11.0)**: Area Search ora *specchia* la pipeline detail-fetch della modalità manuale dentro i popup tab. Aggiunti tre helper:
  - `_wakeObserversInTabs` — manda `start_scraping` ai tab (3× retry / 200ms)
  - `_collectDetailFetcherStats` — legge `window.__ghostMapDetailFetcherStats` da MAIN-world
  - `_waitForDetailFetcherIdle` — polling 500ms, cap 15s
  Nuovo flag: `CONFIG.areaSearch.useDetailFetch=true`, `drainTimeoutMs=15_000`. Target dichiarato: ≥99 % phone-coverage cumulativo (manuale: già a target; Area Search: era ~22 %).
- **`2c06c04`**: creato `docs/architecture.html` (1393 righe, vista *componente*).
- **`3b6ab5e`**: 12 handler marcati `@deprecated 2026-05-07 (audit)` per nessun caller UI grep-trovato.

### Aspettativa dichiarata (non verificata in produzione)

Il commit `3ad152a` afferma “≥99 % phone coverage on pizzerie/Modena 8 popup-tab”. **NON c'è ancora QA reale-Chrome confermata.** Vedi `docs/HANDOFF_v9.11.0_AREA_SEARCH_MIRROR.md` (untracked) per il piano di smoke-test.

---

## 2. Cosa esiste già — NON duplicare

[`docs/architecture.html`](architecture.html) è la mappa di **alto livello** del sistema (componente / file / canale messaggi). Sezioni rilevanti:

| Sez. | Contenuto | Cosa NON c'è |
|---|---|---|
| §2 | Tabella 57 file · area-search.js riassunto in 1 riga | nessuna call-graph interna |
| §4 | Matrice messaggi (~50 azioni `chrome.runtime.sendMessage`) | sequenza temporale di un singolo `startTurboV3` non tracciata |
| §5 | State machine (3 nodi: idle → running → paused) | transizioni intermedie batch-by-batch e atomicità non descritte |
| §6 | Sequence diagram “Area Search Turbo” *high-level* | diagramma per **una singola iterazione di batch** mancante |
| §9 | Race conditions catalogate dall'audit | tre race “sospette” elencate ma non riprodotte |

**Vincolo**: non riscrivere architecture.html. Il nuovo deliverable è un *companion zoom-in* che cross-linka verso le ancore `#s2`, `#s4`, `#s6`, `#s9`.

---

## 3. Obiettivo (verbatim dall'utente)

> *Voglio procedere ad indagare in maniera atomica il funzionamento di area search.*
> *Comprendere il funzionamento atomico di come gestisce la mappa, di come gestisce le aree, di come gestisce i batch, di come gestisce lo spostamento nell'area.*
> *Come gestisce l'immagazzinamento dei dati dopo lo scrolling.*
> *Voglio avere un file html visivo di questa panoramica di dettaglio in modo da individuare bug, individuare inefficienze, individuare race conditions ed individuare correttamente gli elementi su cui lavorare.*

### Cinque assi di indagine (deliverable section headings obbligatori)

1. **Mappa** — viewport, zoom, costruzione URL `https://www.google.com/maps/search/...@LAT,LON,Zz`
2. **Aree** — generazione griglia (hex vs square), euristica spacing-vs-radius, decisione zoom-da-spacing
3. **Batch** — apertura `N` tab paralleli, splitting/backpressure, gestione errori parziali
4. **Spostamento nell'area** — orchestrazione SW → tab: load wait → wake observer → human-scroll → extractEnhanced → drain → cleanup
5. **Storage post-scroll** — pipeline atomica DOM → SW → IndexedDB; canonical key, deduplicazione, race fra `extractEnhanced.save_business_batch` e `observer.business_found`

---

## 4. Deliverable

### File da creare

```
docs/area-search-deep-dive.html
```

Single-file, stesso DNA di `architecture.html`: dark-mode default, sticky TOC, search box, Mermaid via CDN, theme toggle. Header fisso che cita commit di riferimento (allow easy re-validation).

### Sezioni richieste (ordine)

| § | Titolo | Contenuto minimo |
|---|---|---|
| §A | **Entry points & call-graph** | Sequence diagram da `ui/area-search-modal.js:494` (`start_area_search`) attraverso `background/index.js:754` (post-`3b6ab5e`) fino a `runTurboV3` loop body. Ogni nodo cita `file:line`. |
| §B | **Generazione griglia** | Pseudocode di `generateGrid` ([`background/area-search.js:2417`](../background/area-search.js#L2417)) + heuristic table (radius-km → spacing-km → zoom). Confronto con `lib/geo-grid.js` (modulo *non* importato — vedi §10 audit di architecture.html). |
| §C | **Lifecycle batch** | Diagram step-by-step di una iterazione di `runTurboV3` ([`background/area-search.js:1087`](../background/area-search.js#L1087)): `createTabsWithRecovery` → `_wakeObserversInTabs` → `injectHumanScroll` → `extractEnhanced` → `_waitForDetailFetcherIdle` → `cleanupTabs`. Inclusione esplicita dei punti `await`. |
| §D | **Concorrenza & resilienza** | Matrice: mutex (`lib/mutex.js`), timer registry (`lib/TimerRegistry.js`, owner=`'area-search'`), circuit breaker (`lib/CircuitBreaker.js`, domain `_global_captcha_`), `MESSAGE_LIMITS`/`SECURITY_LIMITS`. Cosa proteggono e cosa NON. |
| §E | **Pipeline di salvataggio** | Tracciato dato → DB partendo da DOM card. Due percorsi paralleli che convergono: (a) `extractEnhanced` regex DOM → `save_business_batch` → `handleBusinessFound`; (b) observer `business_found` per card → stesso handler. Canonical key da `getCanonicalDbKey` ([`lib/urlNormalizer.js:185`](../lib/urlNormalizer.js#L185), trick `URL.toString()` di re-serializzazione a [:225](../lib/urlNormalizer.js#L225)). Dedup point in `handleBusinessFound` ([`background/index.js:1055`](../background/index.js#L1055)). |
| §F | **Race conditions identificate** | Per ogni race: pseudocode di repro, file:line dei due rami in conflitto, mitigazione presente (se c'è) e suo gap. **Falsifiability**: se non sai costruire il repro, segnala come *ipotetica* e spiega perché. |
| §G | **Inefficienze identificate** | Per ogni claim: baseline misurabile (tempi, allocazioni, message volume), origine del costo (`file:line`), proposta. Niente “sembra lento”. |
| §H | **Bug candidati** | Lista accionable. Per ogni bug: comando `grep`/test per provarne l'esistenza, gravità (P0/P1/P2), area impattata, fix proposto in ≤3 bullet. |

---

## 5. Entry points pre-mappati — NON doverli ri-cercare

### `background/area-search.js` (2569 righe)

| Riga | Simbolo | Cosa fa |
|---:|---|---|
| 65 | `HumanBehavior` const | sleep jittered, scroll patterns |
| 111 | `CaptchaDetector` const | detection logic + circuit-breaker tap |
| 201 | `SECURITY_LIMITS` | `BATCH_CLEANUP_TIMEOUT_MS`, max retry |
| 220 | `GRID_OPTIMIZER` | `LOW_YIELD_THRESHOLD`, early-termination |
| 250 | `TURBO_CONFIG` | defaults: `parallelTabs`, `pageLoadWait`, `scrollDuration`, `extractionWait`, `batchDelay` |
| 262 | `TURBO_STATE` | **mutable runtime singleton** — letto/scritto da N siti |
| 290 | `resetTurboState()` | reset completo |
| 329 | `CITIES` | lookup hard-coded città italiane (60) |
| 356 | `validateAreaSearchConfig` | input validation lato SW |
| **473** | **`startTurboV3(config)`** | **entry point del SW**, chiamato da `background/index.js:738` |
| 563 | `createTabsWithRecovery(batch)` | apre N tab + retry/CAPTCHA gate |
| 721 | `cleanupTabs(tabs, timeoutMs)` | mutex-protected close |
| 785 | `setSaveHandler(handler)` | injection point per testabilità |
| 796 | `saveBatch(businesses)` | path principale (handler iniettato) |
| 825 | `saveBatchViaMessages(businesses)` | fallback via `chrome.runtime.sendMessage` |
| 888 | `splitIntoSafeBatches(businesses)` | message-size guard |
| 994 | `_wakeObserversInTabs(tabs)` | **v9.11**: 3× retry × 200 ms |
| 1029 | `_collectDetailFetcherStats(tabs)` | legge `window.__ghostMapDetailFetcherStats` |
| 1073 | `_waitForDetailFetcherIdle(tabs, timeoutMs, pollMs=500)` | **v9.11**: drain pre-cleanup |
| **1087** | **`runTurboV3()`** | **main loop** — cuore dell'orchestrazione |
| 1372 | `extractEnhanced(tabId)` | DOM regex extraction in tab |
| 1664 | `injectHumanScroll(tabId)` | scroll script injection |
| 2301 | `broadcastProgress()` | rate-limited UI broadcast |
| 2328 | `finishTurbo()` | finalizzazione |
| 2351 | `getCoords(city)` | hard-coded lookup → Nominatim fallback |
| 2417 | `generateGrid(lat, lon, radiusKm, spacingKm)` | hex-pack |
| 2483 | `stopTurbo()` | cleanup + `clearByOwner('area-search')` |

### Content scripts (girano dentro i popup tab di Maps)

| File | LOC | Ruolo |
|---|---:|---|
| [`content/gmb/index.js`](../content/gmb/index.js) | 215 | router messaggi (`start_scraping`, `force_collect_all`, `stop_scraping`, …) |
| [`content/gmb/observer.js`](../content/gmb/observer.js) | 1212 | DOMObserver → emette `business_found` per card |
| [`content/gmb/maps-state-watcher.js`](../content/gmb/maps-state-watcher.js) | 698 | MAIN-world: state-polling + XHR/fetch interception (vedi memory `project_maps_jspb_capture.md`) |
| [`content/gmb/detail-fetcher.js`](../content/gmb/detail-fetcher.js) | 395 | MAIN-world: `/maps/preview/place` fetcher; espone `window.__ghostMapDetailFetcherStats` |
| [`content/gmb/scroller.js`](../content/gmb/scroller.js) | 109 | scroll mechanics |
| [`content/gmb/loader.js`](../content/gmb/loader.js) | 27 | world bridge |

### UI

- [`ui/area-search-modal.js`](../ui/area-search-modal.js) — invia `start_area_search` (`:494`), pause (`:533`), stop (`:541`); ascolta `area_search_progress` (`:369`)
- [`ui/sidepanel.js`](../ui/sidepanel.js) — namespace `GhostMapUI`

### SW router (linee aggiornate post-`3b6ab5e`; architecture.html§4 cita le pre-audit)

- [`background/index.js:754`](../background/index.js#L754) `case 'start_area_search'` → `AreaSearch.start(config)` (= `startTurboV3`)
- [`background/index.js:759`](../background/index.js#L759) `pause_area_search`
- [`background/index.js:765`](../background/index.js#L765) `stop_area_search`
- [`background/index.js:770`](../background/index.js#L770) `get_area_search_status`

---

## 6. Domande aperte note (target del deep-dive)

> Ognuna deve essere risolta nel deliverable, oppure marcata come `OPEN` con il motivo.

1. **Atomicità di `_waitForDetailFetcherIdle`**: cosa succede se il tab muore (CAPTCHA → close) durante il polling? Il drain torna `idle:true` per *tab assente* ma le fetch in volo erano vere. **Sospetto data loss silenzioso.**
2. **Ordering `_wakeObserversInTabs` vs `injectHumanScroll`**: il commit dichiara “wake before scroll” come fix. Verificare che entrambi siano `await`-eati nella sequenza giusta in `runTurboV3` ([`:1087`](../background/area-search.js#L1087)). Se `_wakeObserversInTabs` è fire-and-forget (lo è), un retry tardivo arriva *dopo* lo scroll → MutationObserver perde le mutazioni iniziali.
3. **Doppio salvataggio**: `extractEnhanced.save_business_batch` *e* `observer.business_found` puntano allo stesso handler. La dedup avviene per *canonical key* in `handleBusinessFound`. **Domanda**: la canonical key è disponibile in entrambi i payload o uno dei due percorsi salva senza? Vedi commit `eb60ab4` + `247278a` — la normalizzazione era già stata bug-driven.
4. **`TURBO_STATE` singleton**: chi può scrivere su quale campo, quando? `lib/TurboStateMachine.js` esiste ma non è importato (vedi §10 audit di architecture.html). Tutto inline, senza mutex su `TURBO_STATE.stats.*`.
5. **`broadcastProgress` rate-limit**: rate-limited come? Se la rate-limit dropa l'ultimo messaggio del run, la UI resta a `99 %` per sempre.
6. **Anti-detection blast radius**: `8 popup × 3 fetch = 24 req/sec`. Esiste un *backpressure* esplicito o è solo `useDetailFetch=false` come kill-switch manuale?

---

## 7. Vincoli operativi

- **NON modificare** [`docs/architecture.html`](architecture.html) (SSOT high-level). Cross-link verso `#s2`, `#s4`, `#s5`, `#s6`, `#s9` invece.
- **NON refactorare codice in questa fase.** Solo investigazione + deliverable HTML. Eventuali fix vengono dopo, su issue separati.
- **Falsifiability**: ogni claim del deliverable deve avere `file:line` O un comando di repro `grep`/test.
- **Lingua**: narrativa in italiano (commenti, intestazioni). Identificatori e diagrammi: English.
- **Action review loop** (per [memory utente](../../.claude/projects/-Users-vladvrinceanu-Desktop-ARKE-SITO-Scraper-funzionanti-NUOVA-UI-ghost-map-pro-Final-7dic-JS-PIVA/memory/feedback_action_review_loop.md)): per ogni claim non banale → propose → first-principles critique → senior-dev voice → execute.

---

## 8. Definizione di “done”

- [ ] `docs/area-search-deep-dive.html` esiste, single-file, apre in Chrome senza errori console.
- [ ] Le 8 sezioni §A..§H sono tutte presenti e popolate.
- [ ] Ogni race in §F ha O un repro pseudocode O marker `OPEN` con motivo.
- [ ] Ogni bug in §H ha un comando `grep`/test che lo *proverebbe*.
- [ ] Self-validation finale: tutti i `file:line` del deliverable risolvono via `grep -n` su HEAD.
- [ ] Le 6 domande aperte di §6 di questo handoff sono *tutte* indirizzate (risolte o `OPEN+motivo`).
- [ ] Cross-link verso `architecture.html#s2|#s4|#s6|#s9` presenti dove pertinente.

---

## 9. Cosa NON è target di questa fase

- Implementazione di fix.
- Modifiche al codice di runtime.
- Aggiornamento di `architecture.html`.
- QA real-Chrome di v9.11.0 (è altro lavoro, vedi `HANDOFF_v9.11.0_AREA_SEARCH_MIRROR.md`).
- Performance benchmarking quantitativo (può venire in una fase successiva, qui solo identificazione qualitativa con baseline plausibili).

---

## 10. Carica il superprompt

Le istruzioni operative dettagliate (voce L7 Google red-team) sono in:

→ [SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md](SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md)

Il superprompt è la PRIMA cosa che il prossimo agent deve incollare nella propria session. Questo handoff serve da contesto di riferimento; il superprompt impone il *metodo*.

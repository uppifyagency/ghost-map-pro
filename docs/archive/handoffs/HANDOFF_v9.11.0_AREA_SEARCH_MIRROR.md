# Handoff — v9.11.0 Area Search detail-fetch mirror (+ v9.10.0 URL refactor)

> **Documento di passaggio di contesto.** Il prossimo agent deve leggere QUESTO file PRIMA di toccare il codice.
> Branch: `main` · Ultimi commit: `3ad152a`, `596de7d` · Data: 2026-05-07
> Stato: **SHIPPED to origin/main, default ON, manual real-Chrome QA pending user**

---

## TL;DR — due release in una sessione

**v9.10.0** (`596de7d`) — refactoring + retry queue, no behavior change atteso, cleanup tech-debt v9.9.0:
- Single canonical URL→DB key (`getCanonicalDbKey`) — chiude la classe di bug v9.8.1 (Bug #4 dell'handoff precedente)
- Retry queue per la race `business_enrichment` arriva prima di `business_found` save
- **Bug latente correlato fixato** in `handleBusinessFound`: duplicate detection era rotta (lookup raw `:` vs DB store `%3A`); pre-v9.10 `result.duplicates` era sempre 0 silenziosamente

**v9.11.0** (`3ad152a`) — feature additiva, target `Area Search phone coverage 22% → ≥99%`:
- Wake observer manual-mode in ogni popup tab di Area Search (era inattivo)
- Drain detail-fetcher prima di chiudere tab (era abortito mid-flight)
- Stats per anti-detection observability (`TURBO_STATE.stats.detailFetch`)

**Real-Chrome smoke test target**: pizzerie/Modena, 8 parallel tabs, ≥99% phone coverage cumulativa. **NOT YET RUN** — è la prossima cosa che deve fare l'utente, non un agent.

---

## Sommario commits

```
3ad152a feat(area-search): mirror v9.10 detail-fetch → v9.11.0
596de7d refactor(enrich): single canonical URL key + retry queue → v9.10.0
   ↑ predecessore: handoff v9.9.0 (5e98ace, c00b6fe — già archiviati)
```

---

## v9.10.0 — refactor URL + retry queue

### Cosa è stato fatto

#### 1. Single canonical URL→DB key

**Problema**: 3 funzioni con nome simile e intent diverso. La pipeline DB-key era 2-step distribuita (urlNormalizer + db.normalize), con `handleBusinessEnrichment` che replicava manualmente lo step 2 (commit `eb60ab4` v9.9.0). Bomba a orologeria.

**Soluzione**: aggiunto `getCanonicalDbKey(url)` in [lib/urlNormalizer.js](../lib/urlNormalizer.js#L185) come single source of truth. Pipeline:
1. `normalizeGoogleMapsUrl(url)` — extract place identifier, build `?cid=0xHEX:0xHEX` (raw `:`)
2. Force https + strip trailing slash
3. URL parse + `searchParams.delete(hl|authuser|biw|bih|dpr)` — la delete forza re-serialization che encoda `:` → `%3A` (anche se nessun param presente)

**Mai null**: input invalid → degraded fallback string (preserva contract di `_normalizeGoogleMapsUrl` legacy).

**Idempotente**: chiamarlo 2× produce stessa stringa.

**`import://` synthetic**: passthrough preservato per IO7 bulk import.

#### 2. Call site updates

| File | Cambio |
|---|---|
| [lib/db.js:366](../lib/db.js#L366) | `_normalizeGoogleMapsUrl` → 1-line delegate a `getCanonicalDbKey`. Mantenuto come metodo per non toccare `saveBusiness`/`batchSave`. |
| [background/index.js:1013](../background/index.js#L1013) | `handleBusinessEnrichment` → 14 righe di replica manuale rimosse, single helper call. |
| [background/index.js:946](../background/index.js#L946) | **`handleBusinessFound` — bug latente fixato**: duplicate-detection lookup usava `normalizeGoogleMapsUrl` raw, mentre `saveBusiness` salvava con canonical encoded. `getBusiness` sempre miss → store.put upsert (no DB corruption) → `result.duplicates` sempre 0. Stesso pattern del Bug #4 v9.8.1, in un altro path. Trovato durante l'audit del refactor. |
| [content/gmb/observer.js:681](../content/gmb/observer.js#L681) | `_normalizeMapsUrl` rinominato `_sessionEnrichmentKey`. **Intent diverso**: dropping query string è intenzionale (session dedup, NON DB key — coalesce SPA-nav variations dello stesso `/maps/place/X`). Vecchio nome implicava "canonical normalize", confusione storica. |

#### 3. Retry queue per race window

**Problema**: 2-3% degli enrichment fallisce perché `business_enrichment` arriva al SW PRIMA che `business_found` abbia committato `saveBusiness` (race tra DOM observer + MAIN-world fetch).

**Soluzione**: nuovo modulo [lib/enrichmentRetryQueue.js](../lib/enrichmentRetryQueue.js).
- Su lookup miss in `handleBusinessEnrichment`, enqueue (dbKey, payload)
- 3 retry timer-based: 500ms / 1000ms / 2000ms
- Hard expiry 30s (caps memory + handles SW dormancy edge)
- **Post-save hook in `handleBusinessFound`**: chiama `takeIfReady(dbKey)` synchronously dopo save → drena IMMEDIATAMENTE qualsiasi payload accodato per quella key, più veloce di aspettare il timer
- Same-key re-enqueue: merge fields non-distruttivo (additivo)
- FIFO eviction a 200 entries (capacity hit logged come canary)

**Refactor correlato**: estratto `_doEnrichmentMerge(existing, fields, dbKey)` da `handleBusinessEnrichment`. La queue's onRetry callback chiama questo helper direttamente — niente ricorsione attraverso `handleBusinessEnrichment`.

#### 4. Test

[tests/url_canonical.test.js](../tests/url_canonical.test.js) — 22 test snapshot:
- 11 byte-equivalence (legacy 2-step pipeline ≡ canonical helper) — proven via Node REPL prima del refactor
- 11 edge cases (raw `:`, encoded `%3A`, http→https, trailing slash, idempotence, `import://`, null/undefined, non-Maps URL, garbage)

[tests/enrichment_retry_queue.test.js](../tests/enrichment_retry_queue.test.js) — 8 test:
- post-save drain (takeIfReady)
- timer drain (3 attempts)
- never-idle expiry
- same-key field merge
- FIFO eviction at 200
- timer cancellation on take
- invalid input ignored

Verificato 14/14 pass via Node smoke test (test runner è browser-based via `tests/index.html`).

---

## v9.11.0 — Area Search detail-fetch mirror

### Cosa era il gap (3 punti precisi)

L'infra v9.10 (observer + state-watcher + detail-fetcher) era GIÀ iniettata in ogni popup tab di Area Search via manifest content_scripts (matches `https://www.google.com/maps/*`). Mancavano:

| # | Gap | Conseguenza |
|---|---|---|
| 1 | observer mai started in popup tab (no `start_scraping` message) | DOMObserver dormiente → no `business_found` → no `_maybeFireDetailFetch` |
| 2 | tab chiusa subito dopo `extractEnhanced` nel `finally` | Fetch in volo verso `/maps/preview/place` (concurrency 3, ~500ms ciascuna) abortite alla close → `business_enrichment` lost |
| 3 | nessuna metrica visibile | Anti-detection (kill-switch del detail-fetcher) trippa silenziosamente |

### Cosa è stato fatto

#### 1. Config flag

[lib/config.js](../lib/config.js):

```js
areaSearch: {
    useDetailFetch: true,    // master flag — set false per rollback
    drainTimeoutMs: 15_000   // hard cap sul drain wait
}
```

Indipendente da `CONFIG.detailFetch.enabled` perché Area Search ha blast-radius anti-detection diverso (8 tab × 3 fetch concurrent = 24 req/s vs ~3 manual mode). Permette rollback senza disabilitare manual mode.

#### 2. Three helpers (aggiunti in [background/area-search.js](../background/area-search.js))

| Helper | Cosa fa |
|---|---|
| `_wakeObserversInTabs(tabs)` | Manda `start_scraping` a ogni popup tab. 3× retry / 200ms backoff (copre la window dove content_scripts a `document_idle` non hanno ancora finito di caricare). Fire-and-forget per tab — fail su singola tab → quella tab usa solo extractEnhanced legacy. |
| `_collectDetailFetcherStats(tabs)` | Per ogni tab, `chrome.scripting.executeScript({ world: 'MAIN' })` → legge `window.__ghostMapDetailFetcherStats()` (hook esistente in detail-fetcher.js). Missing fetcher / closed tab → ritorna `idle:true graceful` (no hang). |
| `_waitForDetailFetcherIdle(tabs, timeoutMs, pollMs=500)` | Polla finché ogni tab riporta `inflight=0 && queued=0`, o fino a timeout. Restituisce `{ drainedFully, elapsedMs, stats }`. |

Tutti esportati via `export { _wakeObserversInTabs, _waitForDetailFetcherIdle, _collectDetailFetcherStats }` per i test.

#### 3. Wire-up in `runTurboV3`

```
batch loop:
  ├─ chrome.windows.create(popup, /maps/search/...) × N
  ├─ await sleep(pageLoadWait)
  ├─ ★ NEW: _wakeObserversInTabs(tabs)  ──→ start_scraping
  ├─ injectHumanScroll(tab.id) × N      ──→ DOM mutations
  │      observer reacts → business_found → _maybeFireDetailFetch → /maps/preview/place
  ├─ poll __GHOST_SCROLL_COMPLETE__
  ├─ extractEnhanced(tab.id) × N        ──→ DOM regex (legacy, unchanged)
  ├─ saveBatch                          ──→ save_business_batch → handleBusinessBatch
  ├─ finally:
  │  ├─ ★ NEW: _waitForDetailFetcherIdle(tabs, 15s)
  │  │     poll ogni 500ms; logga stats ricevuti
  │  │     update TURBO_STATE.stats.detailFetch (cumulativo)
  │  └─ cleanupTabs (chiude window — ora safe perché drained)
```

**Punto critico — ordine wake/scroll**: wake DEVE essere prima di scroll. MutationObserver deve essere già listening quando le DOM mutations partono; observer attaccato dopo perderebbe le card che il virtual-list flash mounta+unmounta durante fast scroll.

**Punto critico — drain in `finally`**: anche su extraction error, drainiamo prima di chiudere. Salva enrichment di card già fetchata anche se l'extraction main-loop ha thrown.

#### 4. Telemetry

`TURBO_STATE.stats.detailFetch` accumula su tutti i batch:
```js
{
    requested:        // total /maps/preview/place fetches issued
    succeeded:        // responses with valid fields
    killSwitchTrips:  // # tabs where rate-limit tripped detail-fetcher
    drainTimeouts:    // # batches where drain non si è completato in 15s
}
```

Console log per batch:
```
🔔 Observer wake: N ack / 0 fail (Tms)
✓ detail-fetcher drained: X/Y succeeded across N tabs in Tms (kill-switch: 0)
```
oppure
```
⚠️ detail-fetcher drain TIMEOUT after 15000ms: X/Y succeeded, A inflight + B queued aborted by tab close
```

#### 5. Test

[tests/area_search_detail_drain.test.js](../tests/area_search_detail_drain.test.js) — 14 test:
- wake: all-ack, retry-on-not-ready, all-fail-no-throw, partial, already_running ack
- collect: missing fetcher, busy, killSwitch reported, tab-closed graceful, multi-tab alignment
- drain: immediate idle, busy-then-idle, never-idle timeout, mixed-tabs

Smoke test 8/8 pass via Node REPL.

#### 6. QA documentation

[docs/AREA_SEARCH_v9.11_DETAIL_FETCH.md](AREA_SEARCH_v9.11_DETAIL_FETCH.md) — manual real-Chrome QA:
- Procedura passo-passo (reload extension, query pizzerie/Modena, monitor SW console)
- 3 GOLD signals da osservare
- Failure-mode triage (8 sintomi → diagnosi → action)
- Anti-detection observability via TURBO_STATE.stats

---

## Files cheat-sheet (post-v9.11)

| File | Ruolo | Cambio v9.10/v9.11 |
|---|---|---|
| [lib/urlNormalizer.js](../lib/urlNormalizer.js) | URL helpers, **single source of truth** per DB key | +69 righe `getCanonicalDbKey` |
| [lib/enrichmentRetryQueue.js](../lib/enrichmentRetryQueue.js) | Race-window retry queue | NUOVO v9.10 |
| [lib/config.js](../lib/config.js) | Global config | +`areaSearch.useDetailFetch` block |
| [lib/db.js:366](../lib/db.js#L366) | IndexedDB layer | `_normalizeGoogleMapsUrl` → delegate |
| [background/index.js](../background/index.js) | SW message router + handlers | `handleBusinessFound` (canonical key fix), `handleBusinessEnrichment` (helper + retry queue), `_doEnrichmentMerge` (extracted) |
| [background/area-search.js](../background/area-search.js) | Area Search orchestrator | +3 helpers, +wake call, +drain call, +stats |
| [content/gmb/observer.js:681](../content/gmb/observer.js#L681) | DOM observer (ISOLATED) | rename `_normalizeMapsUrl` → `_sessionEnrichmentKey` |
| [content/gmb/detail-fetcher.js](../content/gmb/detail-fetcher.js) | `/maps/preview/place` fetcher (MAIN) | NESSUN CAMBIO — già esponeva `__ghostMapDetailFetcherStats` |
| [manifest.json](../manifest.json) | Extension manifest | 9.10.0 → 9.11.0 |
| [docs/HANDOFF_v9.9.0_DETAIL_FETCH.md](HANDOFF_v9.9.0_DETAIL_FETCH.md) | Predecessore (canonical entry per v9.9.0) | ARCHEOLOGIA — leggi solo per contesto storico |
| [docs/AREA_SEARCH_v9.11_DETAIL_FETCH.md](AREA_SEARCH_v9.11_DETAIL_FETCH.md) | v9.11 manual QA | NUOVO |

---

## Convenzioni emerse in questa sessione

L'utente ha richiesto un **3-pass review loop** prima di ogni azione non-banale (salvato in `memory/feedback_action_review_loop.md`):

1. **Propose** — descrivere operativamente il piano (file toccati, ordine, test)
2. **First-principles self-review** — cosa è ambiguo, cosa può fallire, cosa è sotto-specificato, steelman contro ogni fix proposto
3. **Senior dev voice** — cosa direbbe un Red Hat / Google senior developer (focus pragmatico, edge case, blast radius, reversibilità, KISS)

Solo dopo i 3 step → execute. Vale per refactor, retry queue, ogni edit non-banale (NOT per typo o lookup read-only).

**Pattern verificato in 2 commit consecutivi**: ha catturato il bug latente in `handleBusinessFound` (durante self-review del refactor URL) prima che andasse in produzione. Senza il pass-2 (audit dei call site) sarebbe rimasto.

---

## Tech debt + cose da fare

### Cose ancora aperte

| # | Cosa | Quando |
|---|---|---|
| 1 | **Real-Chrome smoke test v9.11** su pizzerie/Modena (≥99% phone coverage atteso) | DA FARE — l'utente. Non automatizzabile. |
| 2 | Rimuovere defensive fallback `legacy-shape match` in `handleBusinessEnrichment` (background/index.js:1019-1027) | Dopo 2026-05-21 SE log SW non mostra mai `[ENRICH] legacy-shape match` |
| 3 | Test runner browser-based (`tests/index.html`) non gira automaticamente in CI. Tests sono inclusi ma non eseguiti. | Prossimo sprint |
| 4 | `TURBO_STATE.stats.detailFetch` non è esposto al sidepanel UI — solo log SW console | Aggiungere card stats v9.11 in sidepanel |
| 5 | Se l'utente usa parallel tabs > 8 e Maps inizia a 429-are, kill-switch trippa SOLO per-tab. Meglio aggiungere un kill-switch globale che pause-a `useDetailFetch` per la sessione corrente se 3+ tab trippano. | Se kill-switch trips osservati nel real-Chrome QA |
| 6 | `extractEnhanced` ha logica hotel/website-embedded che observer non replica. Doppio path mantenuto. **Tech debt**: convergere su single path quando observer copre 100% di extractEnhanced. | Lungo termine |

### Test coverage gaps

- Non test integration-level: `runTurboV3` end-to-end con mock di `chrome.windows.create` + observer simulato. Helpers individuali coperti, orchestrazione no.
- Non test per il caso "chrome.tabs.sendMessage success ma observer.start() throw internally" — al momento il wake conta come success ma observer non parte.

### Failure modes da osservare

| Sintomo | Causa probabile | Fix |
|---|---|---|
| `Observer wake: 0 ack / N fail` su tutto un batch | Content script non ready dopo pageLoadWait. | Aumenta pageLoadWait in TURBO_CONFIG (default ~3000ms) |
| `detail-fetcher drain TIMEOUT` ricorrente | drainTimeoutMs troppo basso per la dimensione tipica del batch. | Aumenta `CONFIG.areaSearch.drainTimeoutMs` da 15s a 25s |
| `kill-switch: N (N>0)` ricorrente | Maps rate-limit. Meno aggressivo: parallelTabs 8→4. | O `CONFIG.areaSearch.useDetailFetch=false` per rollback completo |
| Phone coverage Area Search resta ~22% | Observer non parte: vedi tab DevTools → cerca `[Ghost Map]` log. | Verificare `CONFIG.areaSearch.useDetailFetch===true` + `start_scraping` ack |

---

## Linee guida per il prossimo agent

### NON fare
- ❌ NON aggiungere una 4ª funzione URL-normalize. C'è UNA canonical (`getCanonicalDbKey`); tutto il resto delega.
- ❌ NON rimuovere il fallback `legacy-shape match` in `handleBusinessEnrichment` prima della scadenza TODO (2026-05-21) e senza verificare 2 settimane di log puliti.
- ❌ NON push a main senza autorizzazione esplicita anche se l'autorizzazione fu data per release precedente. L'utente l'ha autorizzata per v9.10/v9.11; per future modifiche, chiedi.
- ❌ NON rimuovere `extractEnhanced` da Area Search "perché c'è observer ora". Doppio path è intenzionale: observer non copre tutto (hotel embedded website).
- ❌ NON cambiare l'ordine wake→scroll. MutationObserver deve essere listening PRIMA delle mutations.

### DA fare
- ✅ Leggi questo handoff E `docs/HANDOFF_v9.9.0_DETAIL_FETCH.md` (predecessore) prima di toccare codice
- ✅ Usa il **3-pass review loop** (propose → first-principles → senior-dev) per ogni edit non-banale (vedi `memory/feedback_action_review_loop.md`)
- ✅ Mantieni kill-switch + concurrency hard-cap=3 nel detail-fetcher
- ✅ Per ogni edit di URL normalize: snapshot test prima/dopo che dimostri byte-equivalence sui 4 casi del bug doc
- ✅ Italiano nelle risposte all'utente, code/identifier in inglese

---

## Commit timeline (questa sessione, 2026-05-07)

```
3ad152a feat(area-search): mirror v9.10 detail-fetch into popup tabs → v9.11.0
596de7d refactor(enrich): single canonical URL key + retry queue → v9.10.0
   ↑ inizio sessione
5e98ace docs: handoff v9.9.0 detail-fetch for next agent
c00b6fe feat(detail): enable detail-fetch by default in v9.9.0
```

---

## Riferimenti rapidi

- **Predecessore handoff**: [docs/HANDOFF_v9.9.0_DETAIL_FETCH.md](HANDOFF_v9.9.0_DETAIL_FETCH.md)
- **Reverse-engineering doc**: [docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md](MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md)
- **v9.11 manual QA**: [docs/AREA_SEARCH_v9.11_DETAIL_FETCH.md](AREA_SEARCH_v9.11_DETAIL_FETCH.md)
- **GitHub repo**: https://github.com/uppifyagency/ghost-map-pro
- **Branch**: `main` · **HEAD**: `3ad152a`

---

## Stato aggiornato — single line

> 2026-05-07 v9.11.0 SHIPPED. URL canonical single-source-of-truth + retry queue (v9.10) + Area Search wake/drain bridge (v9.11) merged. Phone coverage: manual mode 97.6% (v9.9.0 measured) → ≥99% target post-v9.10/v9.11. Real-Chrome smoke test su pizzerie/Modena è la prossima validazione, **TODO utente**.

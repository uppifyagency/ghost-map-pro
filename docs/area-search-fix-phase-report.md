# Area Search — fix-phase pass 1 report

> **Cosa è**: report post-implementazione dei 4 fix IN-SCOPE definiti in
> [`HANDOFF_AREA_SEARCH_FIX_PHASE.md`](HANDOFF_AREA_SEARCH_FIX_PHASE.md) §4.
> Compagno del PR description quando l'utente aprirà la PR verso `main` (dopo
> real-Chrome QA per §6.5 dell'handoff).
> Branch: `fix/area-search-deep-dive-pass1` · Fork point: `main@7946506` · Data: 2026-05-08

---

## TL;DR

| | |
|---|---|
| Fix landed | 4 / 4 IN-SCOPE (H-02, F-02, F-01b, F-03) |
| Atomic commits | 4 (uno per finding) |
| File runtime modificati | 1 (`background/area-search.js`) |
| File test creati | 4 (`tests/run-{h02,f02,f01b,f03}-*-node.mjs`) |
| File test aggiornati | 1 (`tests/area_search_detail_drain.test.js` per F-02) |
| Test assertions verdi | **64** (7 + 15 + 24 + 18) |
| Manifest bump | **NO** (riservato post-QA real-Chrome) |
| PR | **NON aperta** (smoke real-Chrome è human-in-loop) |

---

## Cronologia commit

```
471d669  fix(area-search): protect cleanupTabs + stats writes from stopTurbo race (F-03)
e46d007  fix(area-search): surface tabs that failed to wake observer; threshold warning (F-01b)
47a70c7  fix(area-search): drain reports dead tabs honestly, no longer pretends idle (F-02)
7932952  fix(area-search): stats.businessesFound counts unique-saved (H-02)
7946506  ← fork point (main)
```

Ordine prescritto da handoff §5: H-02 → F-02 → F-01b → F-03. Rispettato.

---

## Cosa è cambiato per finding

### H-02 — `businessesFound` non gonfia con i duplicati

**Prima**: `runTurboV3` faceva `TURBO_STATE.stats.businessesFound += batchStats.found`
— il toast "Area Search Complete" mostrava il count DOM-extracted, gonfiato
del 10–30% rispetto a quanto effettivamente persistito a IndexedDB
(saveBatch dedup).

**Dopo**: helper estratto `_applyBatchStatsToTurbo` somma
`batch.saved` (la verità). Nuovo counter sibling
`stats.duplicatesFound` per visibilità separata.

**Test**: 7 asserzioni in `tests/run-h02-stats-apply-node.mjs`
(LAST-SYNCED 2026-05-08).

**Behaviour change visibile**: toast mostrerà numero più piccolo. È onestà,
non regressione — l'utente PM va informato pre-deploy.

### F-02 — drain riporta tab morti onestamente

**Prima**: `_collectDetailFetcherStats` catch branch tornava
`{ idle: true }` su `chrome.scripting` failure (tab chiuso, page error).
`_waitForDetailFetcherIdle` usciva con `drainedFully: true` anche con
metà tab morti — il caller stampava "drained: 0/0 succeeded" allegramente.

**Dopo**:
- catch branch ora `{ idle: false, dead: true, error }`.
- `_waitForDetailFetcherIdle` esce su `s.idle || s.dead` ma flippa
  `drainedFully` solo se zero morti.
- Return shape additivo: `{ ..., deadTabs, lostInflight }`.
- `lastKnown` Map cattura inflight pre-morte per postmortem.
- Caller distingue messaggio `DEGRADED` (deadTabs > 0) da `TIMEOUT`.
- Nuovo counter `stats.detailFetch.tabsDiedDuringDrain`.
- `drainTimeouts` non si incrementa più quando la causa è dead-tab
  (separazione dei modi di fallimento).

**Test**: 15 asserzioni in `tests/run-f02-drain-deadtab-node.mjs` +
update di `tests/area_search_detail_drain.test.js:190-197` (lo spec
preesistente asseriva il vecchio comportamento bacato come verità).

**Behaviour change visibile in metric dashboard**: counter `drainTimeouts`
si normalizzerà più basso (vero); counter nuovo `tabsDiedDuringDrain`
inizia a > 0 (vero).

### F-01b — wake fail rate sopra soglia genera warning

**Prima**: log informativo `"Observer wake: X ack / Y fail"`. Niente counter,
niente threshold, niente broadcast. Tab che fallivano la wake silenziosamente
fallback a estrazione DOM-only senza enrichment (1–5% records degradati).

**Parte (1) del piano già implementata pre-fix**: il discriminator
`{ missing: true }` esisteva già in `area-search.js:1037-1038` (verificato
nella fase orient — l'handoff è stato calibrato senza notare l'implementazione
parziale precedente).

**Dopo (parti 2 e 3)**:
- Nuovo helper `_recordWakeOutcome(stats, woken, failed, total)`.
- Nuovo counter `stats.detailFetch.tabsFailedWake` accumula per batch.
- Soglia: `failed/total > 0.30` → `console.warn` + broadcast su
  `chrome.runtime.sendMessage({action:'area_search_warning', payload:{type:'high_wake_fail_rate', rate, failed, total}})`.
  Stesso pattern fire-and-forget (`.catch(()=>{})`) della broadcast CAPTCHA
  esistente a `area-search.js:589-599`.
- ⚠️ Listener UI per `area_search_warning` NON ancora wired (audit comment
  a :589). Il broadcast è hook forward-compatible.

**Test**: 24 asserzioni in `tests/run-f01b-wake-outcome-node.mjs`. Coperti:
boundary 30% (strettamente >), accumulo cross-batch, defensive zero-tabs,
chrome undefined, sendMessage rejected.

### F-03 — race Stop button vs run-loop finally

**Prima**: `stopTurbo` e `runTurboV3`'s batch finally interleaved. Sintomi:
- "Failed to close tab N: No tab with id" warnings.
- Stats finali corrotti (resetTurboState racing finally writes).
- Brief UI inconsistency (counters tickanti dopo "Stopped").

**Dopo (3 pezzi del piano)**:
- (1) `tabCleanupMutex.runExclusive` ora wrappa anche `cleanupTabs(createdTabs)`
  nel batch finally — defense-in-depth.
- (2) Lifecycle sentinel `_runLoopSentinel` (Promise<void>):
  `runTurboV3` lo installa all'entry (prima di qualsiasi await), lo segnala
  nel suo outermost finally. `stopTurbo` lo `await`-ta BEFORE qualsiasi
  state teardown. **Sentinel, non sleep(100)** — il senior-voice review ha
  preferito sentinel perché sleep avrebbe spedito una latency tax permanente.
- (3) `isRunning` snapshot a batch-finally entry. Stats counter writes
  gated. Drain stesso resta unguarded (data preservation: vogliamo
  comunque landare i messaggi enrichment in volo anche su Stop).

**Test**: 18 asserzioni in `tests/run-f03-stop-race-node.mjs`. Coperti:
sentinel primitive, sentinel-driven serialization, null-sentinel non-hang,
guard logic, mutex defense-in-depth, integrazione full-flow.

**Real validation**: il test simula la race in-process. La race vera (SW
event-loop reali) emerge solo in real-Chrome smoke — è il test §6.5 che
l'utente eseguirà.

---

## Decisioni di processo che hanno divergato dall'handoff

### 1. No scaffolding di Vitest+jsdom (handoff §6.1)

Test infra **esisteva già**: `tests/test-utils.js` (mini framework custom),
`tests/area_search_detail_drain.test.js` referenced da `tests/index.html:186`.
Pattern del repo: 1 file `run-*-node.mjs` per finding, helper duplicato
con `LAST-SYNCED` marker (motivato dai side effects MV3 di `area-search.js`).
Adottato lo stesso pattern.

### 2. Estrazione di helper come "fix" (sfuma §7 "no refactor opportunistico")

Per H-02, F-01b, e F-03, il fix è IL nome dell'operazione estratta:

| Helper estratto | Per | Linee aggiunte |
|---|---|---|
| `_applyBatchStatsToTurbo` | H-02 | ~10 |
| `_recordWakeOutcome` | F-01b | ~25 |
| `_makeRunLoopSentinel` | F-03 | ~5 |

Ciascuna estrazione è minimale e tied to the fix — nominare l'operazione
rende lo spec testabile e il bug impossibile per costruzione. Dichiarato
esplicitamente in commit message di ognuno.

### 3. TDD-LIMITED dichiarato apertamente

Il TDD vero (test runtime → fail → implement → pass) **non è applicabile**
al pattern del repo: gli helper sono duplicati nel test file (lib/area-search.js
ha SW side effects che crashano un node import). I test sono **spec lock-in**,
non runtime validation. Real validation = real-Chrome QA. Dichiarato in ogni
commit message.

### 4. F-01b parte (1) era già implementata

L'handoff §5 step 3 prescriveva 3 pezzi. Parte (1) — `{ missing: true }`
discriminator — era già a `area-search.js:1037-1038`. Verificato nella
fase orient. Solo parti (2) e (3) shipped in questo commit. Documentato.

### 5. F-03 — sentinel scelto su sleep(100)

L'handoff §5 step 4 (2) offriva due alternative: `await sleep(100)` o
`Promise<void> sentinel`. Il senior-voice review (action review loop §7)
ha picked sentinel perché sleep maschera la race con timing magico e
ships una latency tax permanente. Sentinel = completion-driven, zero
extra latency.

---

## Cosa NON è in questo branch (per design)

- ❌ I 15 finding DEFER (vanno in `HANDOFF_AREA_SEARCH_FIX_PHASE_2.md`
  dopo QA conferma queste 4 fix non hanno regredito).
- ❌ Bump `manifest.json` (riservato post-smoke real-Chrome).
- ❌ Refactor di `lib/urlNormalizer.js` (DEFER H-01: regression risk).
- ❌ Listener UI per `area_search_warning` (audit comment a `:589`,
  PO decision).
- ❌ Checkpoint MAIN→SW del design F-02 (out-of-scope dichiarato).
- ❌ PR aperta (vincolo utente: branch pushato, niente PR).

---

## Smoke test che l'utente deve eseguire (§6.5)

```
1. Load extension da branch fix/area-search-deep-dive-pass1
2. Open Area Search modal
3. Cerca "Pizzerie Modena 3km radius, 8 popup tabs"
4. Verifica:
   a. Toast finale "Area Search Complete":
      - businessesFound = COUNT esatto unique-saved (NON gonfiato)
      - Eventuale duplicatesFound visibile (sidepanel se exposed)
   b. Console:
      - 0 warning di "No tab with id" (era F-03 + cleanup race)
      - 0 warning di "Receiving end does not exist" salvo tab realmente morti
      - Eventuali "drain DEGRADED" sono ATTESI se Maps tira giù tab
        per CAPTCHA — quello è ora visibile, era nascosto pre-fix
      - Eventuali "HIGH WAKE FAIL RATE" sono ATTESI se >30% tab non
        rispondono a start_scraping
   c. Stop button mid-search:
      - 0 warning di "Failed to close tab N" (era F-03)
      - UI mostra "Stopped" coerente con state finale
      - Stats finali stabili (no tickanti post-stop)
5. Misura cumulative phone coverage:
   - Pre-fix claim 99% (3ad152a, non verificato)
   - Post-fix: NUMBER ONESTO. Se cala è perché era inflate;
     se sale (improbabile) bonus
```

Se smoke OK → bump `manifest.json` 9.11.0 → 9.11.1 come **ULTIMO**
commit del branch, poi `gh pr create`.

---

## Reference

- Deep-dive findings: [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) §F-02 / §F-01b / §F-03 / §H-02
- Handoff investigation → fix: [`docs/HANDOFF_AREA_SEARCH_FIX_PHASE.md`](HANDOFF_AREA_SEARCH_FIX_PHASE.md)
- Architecture SSOT: [`docs/architecture.html`](architecture.html)
- Pre-fix branch: `docs/handoff-fix-phase` (commit `3031148`)
- Fix branch: `fix/area-search-deep-dive-pass1`

---

## Next phase (handoff successivo)

Quando QA + bump shipped, scrivere `HANDOFF_AREA_SEARCH_FIX_PHASE_2.md`
con i 15 DEFER da `HANDOFF_AREA_SEARCH_FIX_PHASE.md` §4, triage rinnovato
basato sui numeri post-fase-1, decisione su H-01 (urlNormalizer ha "vissuto"
abbastanza), decisione su checkpoint MAIN→SW.

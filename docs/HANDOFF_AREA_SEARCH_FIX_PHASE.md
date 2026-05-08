# Handoff — Area Search **fix-phase** (P0+P1 confirmed)

> **Documento di passaggio di contesto.** Il prossimo agent deve leggere QUESTO file PRIMA di toccare il codice. La fonte primaria di verità per ogni finding è [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) — apri sempre quello in parallelo.
> Branch: `main` · Data: 2026-05-08 · Autore handoff: Claude Opus 4.7
> Stato: **fase fix non iniziata** — solo scoping completato; design F-02 pronto.

---

## 1. Stato del repo — commit di riferimento

```
7946506 docs(area-search): atomic deep-dive HTML — 18 findings (6 race + 6 ineff + 6 bug)
7b9b72e docs(area-search): fix line drift in deep-dive handoff (post-3b6ab5e shift)
5db0d06 docs(area-search): handoff + superprompt for atomic deep-dive investigation
3b6ab5e chore(audit): annotate dead-config + deprecation candidates from architecture audit
2c06c04 docs(architecture): single-file architecture.html + regen-inventory.sh
3ad152a feat(area-search): mirror v9.10 detail-fetch into popup tabs → v9.11.0
596de7d refactor(enrich): single canonical URL key + retry queue → v9.10.0
```

Versione corrente in `manifest.json`: **v9.11.0** (non bumpare in questa fase; il bump arriva dopo la QA real-Chrome).

### Cosa è cambiato negli ultimi 3 commit (rilevante per questa indagine)

- **`7946506`**: deliverable [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) (1582 righe). Companion zoom-in di `architecture.html`. Sezioni §A..§E (analisi statica) + §F (race) + §G (inefficienze) + §H (bug). 19 findings totali (7 §F + 6 §G + 6 §H), tutti con `file:line` o `grep` repro validati sotto HEAD.
- **`5db0d06` + `7b9b72e`**: handoff + superprompt della fase investigation appena conclusa.

### Cosa NON è cambiato (e non va cambiato in questa fase)

- `architecture.html` (SSOT high-level)
- runtime code di `lib/urlNormalizer.js` (shipped 2 settimane fa in `596de7d` — codice "stabilizzando", regression risk elevato)

---

## 2. Cosa esiste già — NON duplicare

| Risorsa | Cosa contiene | Cosa NON contiene |
|---|---|---|
| [`docs/area-search-deep-dive.html`](area-search-deep-dive.html) | 19 findings, ognuno con mechanism + repro grep + blast radius + proposed fix | Patch concrete; test code; commit hashes dei fix |
| [`docs/architecture.html`](architecture.html) | Vista alto-livello (componente / messaggi / state machine) | Dettaglio per-fix |
| [`docs/HANDOFF_AREA_SEARCH_DEEP_DIVE.md`](HANDOFF_AREA_SEARCH_DEEP_DIVE.md) | Handoff fase precedente (investigation) | Niente sui fix |
| [`docs/SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md`](SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md) | Superprompt L7+ red-team voice — può essere riusato come baseline ma il METODO della fase fix è diverso (TDD, atomic commits) | Specifiche fix-phase |

**Vincolo**: **NON modificare** i tre file della tabella sopra. Sono i documenti di riferimento. L'unico nuovo deliverable di questa fase è una serie di commit + (opzionale) `docs/area-search-fix-phase-report.md` come summary post-merge.

---

## 3. Obiettivo (verbatim dall'utente)

> *"Sul prossimo agente andrò a lavorare su bug, inefficienze, tutte le problematiche evidenziate nel file html specifico dell'area search in ordine."*

### Interpretazione operativa

- **"Tutte le problematiche"** → 19 findings totali, ma con **scoping triage** (vedi §4 e §5 sotto): solo P0+P1 confermati nella fase corrente.
- **"In ordine"** → ordine prescritto dalla matrice di triage di §5: severity × pollutes-QA-signal × fix-surface.
- **Vincolo implicito**: ogni fix deve sopravvivere QA real-Chrome di v9.11.0 (smoke-test pizzerie/Modena con 8 popup tab) senza rompere il claim "≥99% phone coverage" del commit `3ad152a`.

---

## 4. Scope — IN questa fase vs OUT

### IN-SCOPE (4 fix, tutti P0+P1 confermati)

| # | Finding | Sev | Why now | Fix surface |
|---:|---|---|---|---:|
| 1 | **F-02** | P0 | Data-loss accountability; design già pronto | ~30 LOC, 1 file |
| 2 | **H-02** | P1 | Inflates `businessesFound` 10-30%: il numero che la QA misurerà | 1 LOC + 1 LOC visibility |
| 3 | **F-01b** | P1 | Tab senza observer va su path legacy silenzioso → 1-5% record senza enrichment | ~15 LOC, 1 file |
| 4 | **F-03** | P1 | Doppio-close warning + stats race su Stop button | ~20 LOC, 1 file |

**Total IN-SCOPE diff stimato**: ~70 LOC netti, 1 file (`background/area-search.js`), zero refactor.

### DEFER (15 findings) — **non toccare in questa fase**

| ID | Sev | Status | Motivo defer |
|---|---|---|---|
| F-01 | P1 | confirmed | **Auto-invalidato** dall'adversarial reading dell'agent (3-pass review l'ha disprovato — vedi nota in HTML) — no fix needed |
| F-04 | P1 | hypothetical | Richiede deep-read di `lib/enrichmentRetryQueue.js` non ancora fatto |
| F-05 | P2 | confirmed | Anti-detection blast — ortogonale al bug-fix loop |
| F-06 | P1 | hypothetical | Richiede SW termination trace runtime |
| G-01..G-06 | P2 | confirmed (5/6) | Inefficienze, non blocking; ottimizzazione = fase successiva |
| H-01 | P1 | confirmed | Tocca `lib/urlNormalizer.js` (`596de7d`, 2 settimane fa) — regression risk elevato; aspettare che la QA stabilizzi v9.11.0 |
| H-03 | P2 | confirmed | Cosmetic (commento divergente) |
| H-04 | P2 | confirmed | UX cosmetic (barra al 99%) |
| H-05 | P2 | confirmed | Rare (Nominatim malformato) |
| H-06 | P2 | hypothetical | Doc drift |

I 15 DEFER andranno in un **handoff successivo** (`HANDOFF_AREA_SEARCH_FIX_PHASE_2.md`) **dopo** che la QA real-Chrome conferma che i 4 fix di questa fase non hanno regredito.

---

## 5. Ordine prescritto dei 4 fix

L'ordine è scelto per **massimizzare segnale al primo errore**: prima i fix con superficie minima e indipendenti (H-02), poi F-02 (data-loss reporting, già designed), poi F-01b (cugino di F-02 sulla stessa pipeline drain), infine F-03 (concorrenza Stop, tocca lifecycle).

### Step 1 — H-02 — `1 LOC + 1 LOC visibility`

| | |
|---|---|
| File | [`background/area-search.js:1253`](../background/area-search.js#L1253) |
| Commit msg | `fix(area-search): stats.businessesFound counts unique-saved, not DOM-extracted (H-02)` |
| Test che DEVE FALLIRE prima | Mock `extractEnhanced` returns 10 biz, mock `handleBusinessFound` returns 7 saved + 3 dup → assert `TURBO_STATE.stats.businessesFound === 7` |
| Test PASSA dopo | Same assert |
| Diff |  |

```diff
-            TURBO_STATE.stats.businessesFound += batchStats.found;
+            TURBO_STATE.stats.businessesFound += batchStats.saved;
+            TURBO_STATE.stats.duplicatesFound = (TURBO_STATE.stats.duplicatesFound || 0) + batchStats.duplicates;
```

| | |
|---|---|
| Risk | Toast UI mostrerà numero più basso. **Comunicare** al PM/utente che il calo è onestà, non regressione. |
| Rollback | revert single commit |
| Cross-check | [`ui/area-search-modal.js:595`](../ui/area-search-modal.js#L595) — verifica che il toast legge `result.stats.businessesFound` (lo fa). Niente da modificare lato UI. |

### Step 2 — F-02 — `~30 LOC`

| | |
|---|---|
| File | [`background/area-search.js:1029-1085`](../background/area-search.js#L1029) (`_collectDetailFetcherStats` + `_waitForDetailFetcherIdle`) + caller a [`:1311`](../background/area-search.js#L1311) |
| Commit msg | `fix(area-search): drain reports dead tabs honestly, no longer pretends idle (F-02)` |
| Test che DEVE FALLIRE prima | Mock `chrome.scripting.executeScript` to throw `Error('No tab with id 2')` for tabId 2 mid-drain → assert `result.drainedFully === false` (oggi torna `true`) |
| Test PASSA dopo | Same assert + assert `result.deadTabs === 1` + `TURBO_STATE.stats.detailFetch.tabsDiedDuringDrain === 1` |
| Design completo | Vedi sezione "Design doc — Fix surgical F-02" che il prossimo agent troverà nella conversation history del turn precedente, *o* riproduci il diff dal §H del deep-dive HTML |
| Diff principle | Catch branch ritorna `{idle:false, dead:true}` invece di `{idle:true}`; aggiungere `lastKnown` map per visibility postmortem; aggregare `deadTabs` + `lostInflight` nel return shape (additive); caller logga warning + incrementa counter |
| Risk | Return shape additive → backwards-compatible. Rischio: la ridefinizione di `drainedFully` (true SOLO se zero dead) può incrementare il counter `drainTimeouts` apparente. Verificare metric dashboard prima/dopo. |
| Rollback | revert single commit |

### Step 3 — F-01b — `~15 LOC`

| | |
|---|---|
| File | [`background/area-search.js`](../background/area-search.js) — `_collectDetailFetcherStats` (`:1037-1038`) + `runTurboV3` post-wake block (`:1133-1142`) |
| Commit msg | `fix(area-search): surface tabs that failed to wake observer; threshold warning (F-01b)` |
| Test che DEVE FALLIRE prima | Mock `chrome.tabs.sendMessage` to reject `"Receiving end does not exist"` per 2/6 tabs → assert log warning emitted con `wakeFailRate > 30%` (oggi solo log informativo) |
| Test PASSA dopo | Same assert + verifica che `_collectDetailFetcherStats` ritorni `{missing:true}` distinto da `{idle:true}` per tab senza observer |
| Diff principle (3 cambiamenti) | (1) In `_collectDetailFetcherStats` MAIN-world stub: ritorna `{missing:true}` quando `__ghostMapDetailFetcherStats` è undefined (oggi ritorna `idle:true`). (2) Aggiungere `TURBO_STATE.stats.detailFetch.tabsFailedWake += failedCount` nel post-wake block. (3) Se `failedCount/createdTabs.length > 0.30`, `console.warn` + `chrome.runtime.sendMessage({action:'area_search_warning', payload:{type:'high_wake_fail_rate', rate}})`. |
| Risk | Aggiungere `missing:true` nel set di stati richiede aggiornare il check `s.idle` in `_waitForDetailFetcherIdle` per includere `s.missing` come terminal-but-degraded. Coordinare con F-02 fix (stesso file, stessa funzione) — applicare F-02 PRIMA poi F-01b. |
| Rollback | revert single commit |

### Step 4 — F-03 — `~20 LOC`

| | |
|---|---|
| File | [`background/area-search.js`](../background/area-search.js) — `runTurboV3` finally block (`:1253-1340` zona) + `stopTurbo` (`:2483-2540`) |
| Commit msg | `fix(area-search): protect cleanupTabs + stats writes from stopTurbo race (F-03)` |
| Test che DEVE FALLIRE prima | Mock concurrent `stopTurbo()` durante `runTurboV3` finally → assert NESSUN warning `Failed to close tab N: No tab with id` + assert stats finali consistenti |
| Test PASSA dopo | Same assert |
| Diff principle | (1) Wrappare la chiamata a `cleanupTabs(createdTabs)` nel finally di `runTurboV3` dentro `tabCleanupMutex.runExclusive`. (2) In `stopTurbo`, spostare `resetTurboState()` *fuori* dal mutex e *dietro* un check `!TURBO_STATE.isRunning` con un `await sleep(100)` per dare al loop il tempo di sortire (alternative: usare un `Promise<void>` come "loop-exited" sentinel resolved nel finally). (3) Snapshot delle stats prima del finally; applicare gli incrementi solo se `TURBO_STATE.isRunning` è ancora true al momento dell'apply. |
| Risk | Modifiche al lifecycle del Stop button. Test manuale richiesto: apri area search, premi Stop a metà → verifica zero warning console + UI mostra "Stopped" coerente. |
| Rollback | revert single commit |

---

## 6. Domande aperte / decisioni pending

> Ogni domanda deve essere risolta nel deliverable, oppure marcata `OPEN` con motivo nel commit message del fix correlato.

1. **Test infrastructure**: il repo ha test unit setup per Chrome extension? Cerca `test/` o `vitest.config.*` o `jest.config.*`. Se NON esiste, **creare setup minimo Vitest + jsdom** prima del primo fix (lo step 0 implicito). Se esiste, riusarlo. Output: scrivere il path dei test in ogni commit message.

2. **Mock di `chrome.scripting.executeScript`**: i test di F-02/F-01b richiedono mocking di `chrome.scripting`. Decidere: jest-chrome library, sinon-chrome, o stub manuale? Raccomandazione: stub manuale in `test/__mocks__/chrome.js` per zero dipendenze.

3. **Ordine F-02 vs F-01b**: entrambi toccano `_collectDetailFetcherStats`. **Decisione fissata**: F-02 prima (modifica catch branch + return shape), F-01b dopo (aggiunge `missing:true` discriminator nel success branch). Inverting l'ordine merge-conflict.

4. **Cross-tab coordination per H-02**: `batchStats.saved` esiste già a [`area-search.js:1238`](../background/area-search.js#L1238)? Verificare con grep prima del fix. Se non esiste, aggiungere `saveResult.savedCount` in `saveBatch` return.

5. **Smoke test post-fix**: la QA real-Chrome richiesta dall'utente ("prima di altre QA real-Chrome") va eseguita DOPO i 4 fix, prima del merge in `main`. Procedure: open extension → Area Search "Pizzerie Modena radius 3km" → verifica toast finale + console (warnings expected: 0 di "No tab with id", 0 di "Receiving end does not exist" salvo tab realmente morti).

6. **Versioning**: bumpare `manifest.json` da `9.11.0` a `9.11.1` solo dopo che i 4 fix sono merged + smoke OK. Commit dedicato: `chore(release): v9.11.1 — fix-phase pass 1 (4 findings)`.

---

## 7. Vincoli operativi

- **TDD obbligatorio**: per ogni fix, **scrivere il test che fallisce sotto HEAD prima di toccare il codice di runtime**. Nessuna eccezione. Il test che già passa sotto HEAD non valida nulla.
- **Atomic commits**: 1 finding = 1 commit. Niente bundle. Niente "fix multiple race conditions" come messaggio.
- **No refactor opportunistico**: se durante un fix vedi codice "che potrebbe essere migliorato", crea un TODO comment + ticket separato. Non toccarlo nel commit del fix.
- **No file fuori scope**: tutti i 4 fix toccano SOLO `background/area-search.js` + i loro test. Se un fix richiede di toccare un altro file, fermarsi e tornare a §4 per re-validare lo scope.
- **Falsifiability per ogni claim** (per coerenza con la fase precedente): se il commit message dice "fixes race X", il test deve concretamente riprodurre quella race.
- **Lingua**: narrativa (commit msg, test description) in italiano OK, **codice / API names / log strings in inglese**.
- **Action review loop** (per [memory utente](../../.claude/projects/-Users-vladvrinceanu-Desktop-ARKE-SITO-Scraper-funzionanti-NUOVA-UI-ghost-map-pro-Final-7dic-JS-PIVA/memory/feedback_action_review_loop.md)): per ogni fix non banale → propose → first-principles critique → senior-dev voice → execute. **Specialmente per F-03** (lifecycle / mutex changes).
- **No bumpare `manifest.json`** finché tutti i 4 fix non sono passati QA real-Chrome.

---

## 8. Definizione di "done" (per la fase intera)

- [ ] Branch `fix/area-search-deep-dive-pass1` creato da `main` HEAD `7946506`
- [ ] 4 commit atomici sul branch (uno per finding), in ordine §5
- [ ] Ogni commit ha: messaggio convenzionale `fix(area-search): … (FINDING-ID)`, test che falliva su HEAD pre-commit, test che passa post-commit, diff ≤ stima §5
- [ ] Test suite (unit) totale: ≥ 4 nuovi test, tutti verdi, zero existing test rotti
- [ ] `git diff main..HEAD --stat` mostra 1 file di runtime modificato (`background/area-search.js`) + N file di test (preferibilmente 1: `test/unit/area-search.test.js`)
- [ ] **Smoke test real-Chrome** eseguito (vedi §6.5), risultati documentati nel PR description
- [ ] PR aperta verso `main` con: link a `area-search-deep-dive.html`, lista dei 4 finding indirizzati, screenshot del toast "Area Search Complete" pre/post H-02 (mostra il calo di `businessesFound` come segnale di onestà)
- [ ] Bump `manifest.json` → `9.11.1` solo come ULTIMO commit del branch
- [ ] (opzionale, raccomandato) `docs/area-search-fix-phase-report.md` con summary post-merge: numero finale di records salvati pre/post, dup rate misurato, dead-tab rate misurato

---

## 9. Cosa NON è target di questa fase

- ❌ I 15 finding marcati DEFER in §4
- ❌ Refactor di `lib/urlNormalizer.js` (regression risk su codice appena stabilizzato — vedi DEFER H-01)
- ❌ Architetturali: estrarre `TURBO_STATE` in classe, introdurre state machine library, ecc
- ❌ Update di `architecture.html` o `area-search-deep-dive.html` (sono fonti di verità, non documenti di lavoro)
- ❌ Performance benchmarking (è materiale per fase successiva)
- ❌ Implementazione del **checkpoint MAIN→SW** descritto come out-of-scope nel design F-02 (è un P1 dedicato di ~80 LOC, week-of-work, ticket separato)
- ❌ Toccare `content/gmb/*` o `lib/*` per i 4 fix di questa fase

---

## 10. Metodo operativo (compact)

> Il superprompt completo della fase investigation è in [`SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md`](SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md). La voce L7+ red-team rimane valida per il **mindset adversarial**, ma la fase fix ha 4 fasi diverse:

### Phase 0 — Orient (≤15 min)

Read this handoff end-to-end. Open `docs/area-search-deep-dive.html` in Chrome. Read the four target findings (F-02, H-02, F-01b, F-03) sections completely. Check git log: `git log --oneline -5` should show `7946506` at HEAD.

### Phase 1 — Test setup (≤30 min)

Investigate test infrastructure (§6.1). If absent, scaffold minimum (Vitest + chrome stub). Commit as `chore(test): scaffold unit-test infra for area-search`. **This commit comes BEFORE the 4 fix commits.**

### Phase 2 — Fix loop (4× iterations)

For each finding in §5 order:
1. **Propose**: write the test (≤30 LOC). Run it. Confirm it FAILS.
2. **Critique**: 3-pass review (propose → steelman → senior-voice rewrite). Specifically for F-03, identify lifecycle invariants that the fix could break.
3. **Implement**: write the diff. Run the test. Confirm it PASSES. Run the full suite. Zero red.
4. **Commit**: atomic, conventional message, includes finding ID.

### Phase 3 — Smoke + PR (≤45 min)

Real-Chrome QA per §6.5. Document outcome. Bump version. Open PR.

### Phase 4 — Report (≤30 min)

Write `docs/area-search-fix-phase-report.md` with measurable outcomes. Hand back to user.

**Total wall-clock estimate**: 4-6 ore di agent time. Se più breve, sospettare superficialità (test mancanti, mock pigro). Se più lungo, fermarsi e segnalare blocker.

---

## 11. Anti-pattern — instant rejection

- "I fixed F-02 and F-01b together because they touch the same function" → reject. Two commits, two tests, two atomic units.
- Fix senza test → reject. Senza un test che falliva, il fix non ha proven its mechanism.
- Refactor fuori scope ("while I was there, I cleaned up X") → reject. Separate ticket.
- Touchare `lib/urlNormalizer.js` → reject. Out of scope (DEFER H-01).
- Bumpare `manifest.json` prima della QA → reject.
- Commit message generico ("fix area search bugs") → reject. Deve citare il finding ID.
- Modificare `area-search-deep-dive.html` o `architecture.html` → reject. Sono SSOT.

---

## 12. Quick-reference: file:line essenziali per i 4 fix

| Finding | File | Line(s) chiave | Funzione |
|---|---|---:|---|
| H-02 | `background/area-search.js` | 1253 | `runTurboV3` batch stats apply |
| F-02 | `background/area-search.js` | 1029-1085 | `_collectDetailFetcherStats` + `_waitForDetailFetcherIdle` |
| F-02 (caller) | `background/area-search.js` | 1311 | `runTurboV3` drain block |
| F-01b | `background/area-search.js` | 1037-1038, 1133-1142 | MAIN-world stub + post-wake handler |
| F-03 | `background/area-search.js` | 1253-1340, 2483-2540 | `runTurboV3` finally + `stopTurbo` |

Tutti i 4 fix toccano UN solo file di runtime: `background/area-search.js`. Più i test in `test/unit/area-search.test.js` (da creare).

---

## 13. Esiti attesi della fase (success criteria misurabili)

Post-merge, eseguendo Area Search "Pizzerie Modena 3km radius, 8 popup tabs":

| Metric | Pre-fix | Post-fix | Note |
|---|---|---|---|
| `console.warn` count totale | varia | **≤ tabs realmente morti per CAPTCHA** | F-03 elimina warning spurious |
| Toast `businessesFound` | gonfiato 10-30% | unique-saved exact | H-02 |
| `TURBO_STATE.stats.detailFetch.tabsDiedDuringDrain` | sempre 0 (occulto) | numero reale ≥ 0 | F-02 visibility |
| `TURBO_STATE.stats.detailFetch.tabsFailedWake` | non esiste | numero reale ≥ 0 | F-01b visibility |
| Phone coverage % | claim 99% (non verificato) | **misurato esatto, non più gonfiato dal counter inflation** | H-02 + F-02 in combinazione |

L'utente NON dovrebbe aspettarsi che il **valore** di phone coverage cambi drammaticamente — il claim 99% di `3ad152a` resta da verificare con QA. Quello che cambia è che ora il numero è **onesto**.

---

## 14. Quando handoff next-phase

Quando i 4 fix sono merged e la QA real-Chrome conferma le metriche di §13, scrivere `HANDOFF_AREA_SEARCH_FIX_PHASE_2.md` con:
- I 15 finding DEFER (esclusa F-01 auto-invalidata)
- Triage rinnovato (priorità potrebbe cambiare in base ai numeri post-fase-1)
- Decisione su H-01 (dopo che `urlNormalizer.js` è "vissuto" 1 mese in produzione, regression risk scende)
- Decisione su checkpoint MAIN→SW (out-of-scope F-02): aprire ticket dedicato vs incorporare in fase 2

Tutto chiaro? In caso di dubbi: rileggi questo file. Se ancora dubbi: leggi le sezioni §F/§G/§H di [`docs/area-search-deep-dive.html`](area-search-deep-dive.html). Se ancora dubbi: ferma e chiedi.

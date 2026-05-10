# Handoff — Merge Train v9.12 (Ghost Map Pro)

**Data**: 2026-05-10
**Sessione precedente**: docs-sync + /loop deep-debug (15 iter, 12 PR nuovi)
**Repository**: `https://github.com/uppifyagency/ghost-map-pro`
**Total PR aperti**: **33** (PR #16-#48)
**Findings totali ultrareview**: ~50 (24 risolti dal wave agent originale + 21 risolti/re-classificati in questa sessione)
**Tu sei**: il prossimo agent. Il tuo unico job è **eseguire il merge train in totale sicurezza**, NON scrivere nuovo codice.

---

## 0. Executive summary

Il repository ha **33 PR aperti** che chiudono ~46 finding ultrareview (P0/P1/P2). I PR sono organizzati in **8 wave** con dipendenze esplicite. La wave 1 (PR #16 swState foundation) è il prerequisito obbligatorio per ~15 altri PR.

**Il tuo lavoro**: applicare la metodologia 3-pass review (descritta in §3) per ogni decisione di merge, eseguire ogni PR in ordine secondo il merge train (§5), e dopo ogni wave eseguire lo smoke test live con MCP chrome-devtools (§7).

**Vincoli non-negoziabili**:
- Zero regressions (verificate via test suite + live smoke)
- Ogni passo segue il rituale 3-pass (propose → steelman → senior voice → execute)
- Ogni decisione documentata nel commit/PR/comment per audit trail
- NON aggiungere fix nuovi senza esplicita richiesta utente — chiudi il merge train, poi fermati

---

## 1. Quick orientation

```bash
# Setup ambiente
export PATH="$HOME/.local/bin:$PATH"          # gh CLI
gh auth status                                 # verifica login (uppifyagency)
git fetch --all --prune                        # sync con origin

# Verifica PR aperti
gh pr list --state open --limit 50 --json number,title,headRefName

# Verifica branch corrente (probabilmente sei su docs/ultrareview-v9.12-sync)
git branch --show-current
```

**File chiave da leggere prima di iniziare**:
1. `docs/HANDOFF_ULTRAREVIEW_BLOCKS.md` (4150L) — fonte di verità ultrareview originale
2. `docs/architecture.html` §11.1-§11.5 — merge train + status corrente di ogni finding
3. `docs/HANDOFF_MV3_SW_STATE_AUDIT.md` (494L) — pattern createSessionState + caveat
4. **Questo file** — istruzioni operative

---

## 2. Stato corrente del repository (2026-05-10)

### 2.1 PR aperti per wave (verificato via `gh pr list`)

| Wave | PR | Branch | Severity | Scope | Dependencies |
|------|----|----|----|-------|--------------|
| **1** | #16 | `audit/wave1-swstate-foundation` | foundation | `lib/swState.js` + `createSessionState` helper + 38 test | NONE (parent) |
| **2 P0** | #17 | `audit/B3-1-turbo-state-persistence` | **P0★** | TURBO_STATE persist + run-loop re-attach | #16 |
| 2 P0 | #18 | `audit/B6-1-jobqueue-active-job-persistence` | P0 | active jobs persist | #16 |
| 2 P0 | #19 | `audit/B3-3-stopturbo-tab-marker` | P0 | marker-based tab cleanup | #16, **#17** |
| 2 P0 | #20 | `audit/B4-1-sessionpool-lazy-init` | P0 | lazy SessionPool DI | #16 |
| 2 P0 | #21 | `audit/B4-2-circuitbreaker-storage` | P0 | email-scraper circuit breaker persist | #16 |
| 2 P0 | #22 | `audit/B5-4-tab-fallback-active-tabs-storage` | P0 | active-tabs ledger persist | #16 |
| 2 P0 | #23 | `audit/B10-1-storage-modal-truthful-labels` | P0 | truthful UI labels (no swState semantic dep) | NONE |
| 2 P0 | #24 | `audit/B1-1-keepalive-alarm-fix` | P0 | MV3 keepalive alarm config | #16 |
| 2 P0 | #25 | `audit/B1-2-init-await-toplevel` | P0 | top-level await + init-gate | #16 |
| 2 P0 | #26 | `audit/B5-3-popup-window-pattern` | P0 | popup window for tab scraping | #16 |
| **3 P1** | #27 | `audit/B12-1-2-orphan-warning-handlers` | P1×2 | wire orphan warning + captcha UI | NONE |
| 3 P1 | #28 | `audit/B2-1-watcher-poll-rearm` | P1 | MAIN-world state watcher re-arm | NONE |
| 3 P1 | #29 | `audit/B2-4-detail-fetcher-killswitch-signal` | P1 | kill-switch UI signal | NONE |
| 3 P1 | #30 | `audit/B2-7-content-script-pending-queue` | P1 | localStorage queue per failed sends | NONE |
| 3 P1 | #31 | `audit/B5-2-website-extractor-timeout` | P1 | extractionTimeout via Promise.race | #16 |
| 3 P1 | #32 | `audit/B8-1-batchsave-prevent-default` | P1 | batchSave preventDefault | NONE |
| 3 P1 | #33 | `audit/B9-2-sidepanel-message-timeout` | P1 | sidepanel sendMessage timeout wrapper | NONE |
| 3 P1 | #34 | `audit/B10-2-clear-data-await` | P1 | await + surface clear_data failure | NONE |
| 3 P1 | #35 | `audit/B10-3-server-side-filter-clear-modal` | P1 | server-side filter cleanup | NONE |
| **4 P2/P3** | #36 | `audit/wave4-p2-p3-cleanup` | P2/P3×4 | B11-3 + B11-5 + B12-5 + B9-1 cleanup | NONE |
| **5 (sessione 2026-05-10) P0** | #38 | `audit/B5-1-website-extraction-state-eviction-safe` | P0 | website-extractor state eviction-safe + respawn | #16 |
| 5 P1+P2 | #39 | `audit/wave5-p1-p2-one-liners-batch` | P1+P2×2 | B5-6 + B8-5 + B6-3 (B8-6 verified-fixed) | NONE |
| **6 (cluster B11-6)** | #40 | `audit/B11-6-CircuitBreaker-eviction-safe` | P0 | lib/CircuitBreaker mirror+write-back | #16 |
| 6 markers | #43 | `audit/B11-6-SessionPool-eviction-safe` | re-class | SessionPool + Statistics HOT → SAFE-BY-SEMANTICS | NONE |
| **7 P1** | #41 | `audit/B2-2-watcher-anemic-reload-threshold` | P1 | threshold 5→20 (single-line) | NONE |
| **8 (cluster B11-6 markers)** | #47 | `audit/B11-6-cluster-markers-chore` | marker×6 | 6 lib/* SAFE/SAFE-BY-SEMANTICS markers | NONE |
| **8 P1** | #42 | `audit/B5-5-extract-website-circuit-breaker` | P1 | worker-pool circuit breaker | #16, #38 |
| 8 P1 | #44 | `audit/B6-2-jobqueue-add-closure-fix` | **P1** | retry_failed_businesses NO-OP fix (audit + critical silent bug) | NONE |
| 8 P1 | #45 | `audit/B8-2-migration-failure-surface` | P1 | DB migration UI surfacing | NONE |
| 8 P1 | #46 | `audit/B8-3-haswebsite-index-migration` | P1 | hasWebsite index + migration v3 + backfill | NONE |
| 8 P2 | #48 | `audit/wave8-p2-cleanup-batch` | P1+P2×5 | B1-3 + B1-4 + B4-5 + B7-4 + B10-6 + B12-3 | NONE |
| **doc** | #37 | `docs/ultrareview-v9.12-sync` | doc | architecture.html §11 + area-search-deep-dive.html §K | NONE |

★ B3-1 graded "P0 CATASTROFICO" dall'auditor (full TURBO_STATE loss).

### 2.2 Fix wave 1 contiene:
- `lib/swState.js` (190L): `createSessionState(key, defaultValue)` con `.get()`/`.set()`/`.patch()`/`.clear()`
- `installMockChromeStorage()` per Node test harness
- 38 test in `tests/run-sw-state-helper-node.mjs` + 196 test in `tests/run-no-toplevel-state-lint-node.mjs`

### 2.3 Quali finding restano OPEN dopo merge dei 33 PR

Vedi `docs/architecture.html` §11.4 "Truly OPEN — deferred for size":
- B1-5 (BROADCAST_LIMITER persist) — significant refactor
- B2-3 (JSON.stringify perf), B2-5 (anti-detection hardening) — 15-20 min ognuno
- B4-3, B4-4 — coupled to B4-2 merge
- B6-2 follow-up — addTyped migration (~2-3h)
- B7-1, B7-3 — offscreen architectural
- B9-3, B9-5, B9-6 — sidepanel UX (~1h ognuno)
- B11-4 — handoff explicitly says "do not fix"

**NON toccare questi**. Il tuo job è chiudere i 33 PR, non aprirne altri.

---

## 3. Methodology — Rituale 3-pass review (NON-NEGOZIABILE)

Per **ogni decisione di merge**, applichi questo rituale **per intero, esplicitamente, in user-facing text**. Non interno, non parafrasato, non skippato.

### 3.1 Step 1 — PROPOSE (operativa)

Descrivi cosa stai per fare in 3-5 righe, citando:
- Il PR target (numero + branch + commit hash)
- Il base branch del merge (di solito `main`, o un altro PR se dipendenze)
- Il merge mode (`--squash` di default per audit branches; `--merge` se più commit raccontano una storia)
- I check pre-merge che hai eseguito (CI status, conflict check, test re-run)

### 3.2 Step 2 — FIRST-PRINCIPLES STEELMAN (auto-eseguito esplicitamente)

Stampa **letteralmente** questo prompt e rispondici subito:

> *"Perform an unbiased, first-principles review of these instructions: what's ambiguous, what could fail, what's underspecified, steelman against every one of your suggested fixes."*

E poi rispondi su 3 dimensioni:
- **Ambiguità del piano**: cosa nelle mie istruzioni è interpretabile in più modi?
- **Cosa potrebbe fallire**: failure mode esplicito (CI red, conflict, test broken on rebase, hidden dependency)
- **Steelman contro la mia stessa scelta**: se fossi un reviewer ostile, quale obiezione muoverei al mio piano?

### 3.3 Step 3 — SENIOR RED HAT / GOOGLE L7 / NSA VOICE

Stampa la frase "Senior Red Hat / Google L7 / NSA bug-bounty voice would say:" e poi simula 2-4 punti di feedback severi, come se un senior reviewer stesse facendo merge gate review. Esempi di voci che funzionano:

> *"Don't merge until CI is green for at least 5 minutes (flake protection). The pre-merge check on PR creation is not the same as the actual merge-time CI run."*

> *"For PRs that depend on a sibling PR (#17 → #19, i.e. B3-3 depends on B3-1's TURBO_STATE shape), you MUST rebase after the parent merges, NOT just `Update branch`. The Update-branch button creates a merge commit; rebase keeps history linear."*

> *"NSA threat-model: a marker-only PR (#47) looks safe, but it touches 6 files. If a typo in a SW-EVICTION-SAFE comment somehow gets into the lint regex, you'll silence real bugs. Re-run the lint locally before merging."*

### 3.4 Step 4 — EXECUTE

Solo DOPO i tre step precedenti, esegui i comandi `gh pr merge` / `git rebase` / `git push`. Cita i comandi esatti che lanci, riporta gli outputs, e conferma il merge è atterrato (`gh pr view <N> --json state` → `MERGED`).

### 3.5 Cosa NON è il rituale

- Non è un checkbox tick — devi **scriverlo esplicitamente nel canale text** ad ogni iter
- Non è un nice-to-have — è il prompt custom dell'utente, **NON-NEGOZIABILE**
- Non si applica solo "ai fix grossi" — si applica **a ogni singolo merge**, anche al doc PR #37
- Non si parafrasa — il prompt steelman va citato letteralmente come è scritto sopra

### 3.6 Riferimento canonico

L'utente ha questo rituale come memoria persistente:
- `~/.claude/projects/.../memory/feedback_action_review_loop.md`

Cita la memoria nel commit message ("Methodology: 3-pass review per project memory feedback_action_review_loop") per audit trail.

---

## 4. Methodology — SOTA 2026 merge train

I principi qui sotto sono lo **state-of-the-art consolidato 2026** per gestire merge train in extension MV3 con dipendenze esplicite tra PR. Applicarli **in ordine**.

### 4.1 Order: parent-first, dependency-aware

I PR di wave 2/5/6 hanno dipendenza esplicita su `#16 wave1-swstate-foundation` (importano `lib/swState.js`). **#16 deve atterrare per primo** — qualsiasi altro ordine causa import errors fino al rebase.

```
DEPS GRAPH (semantic — chi importa lib/swState.js o dipende da TURBO_STATE shape):
  #16 (parent — lib/swState.js + createSessionState)
   ├── #17 ──→ #19 (B3-3 stopturbo depends on B3-1's TURBO_STATE shape)
   ├── #18 (B6-1 jobQueue active-job persist)
   ├── #20 (B4-1 sessionpool lazy DI)
   ├── #21 (B4-2 email circuit-breaker persist)
   ├── #22 (B5-4 tab-fallback active-tabs ledger)
   ├── #24 (B1-1 keepalive)
   ├── #25 (B1-2 init-await)
   ├── #26 (B5-3 popup-window pattern)
   ├── #31 (wave 3 P1 — B5-2 extractionTimeout uses storage helper)
   ├── #38 ──→ #42 (B5-5 worker-pool CB depends on B5-1's storage API)
   ├── #40 (wave 6 — B11-6 CircuitBreaker uses createSessionState)

  Semanticamente standalone (base = wave1 in git, ma NO swState import):
   #23 (B10-1 storage-modal labels)
   #27 (B12-1+B12-2 orphan warning)
   #28 (B2-1 watcher poll re-arm)
   #29 (B2-4 kill-switch UI)
   #30 (B2-7 content pending queue)
   #32 (B8-1 batchSave preventDefault)
   #33 (B9-2 sidepanel timeout)
   #34 (B10-2 clear_data await)
   #35 (B10-3 server-side filter)

  Indipendenti totali (base = main):
   #36 (wave4 cleanup), #37 (doc), #39, #41, #43,
   #44, #45, #46, #47, #48

NOTA git-base: TUTTI i PR #17-#36 hanno `baseRefName = audit/wave1-swstate-foundation`
(non `main`). Vedi §4.2.1 per la gestione di `--delete-branch` su #16.
```

### 4.2 Rebase, not merge-commit

Tutti i sub-PR (wave 2-8) sono branched da `audit/wave1-swstate-foundation`, NON da `main`. Quando #16 atterra in main, gli altri 20 PR mostrano "X commits behind". GitHub offre 2 opzioni:

- **`Update branch (merge)`** ❌ NON USARE — crea un merge commit nel PR, sporca history
- **`Update branch (rebase)`** ✅ **DEFAULT** — riapplica i commit del PR sopra il nuovo main

Per CLI:
```bash
gh pr checkout <N>
git fetch origin
git rebase origin/main
# Risolvi conflict se ci sono
git push --force-with-lease
gh pr view <N>  # verifica "Up to date"
```

`--force-with-lease` (non `--force`) protegge da overwrite di push concorrenti dell'altro agent.

### 4.2.1 Edge case — `--delete-branch` su #16 con 20 PR figli

I PR **#17-#36** hanno `baseRefName = audit/wave1-swstate-foundation` (verificato 2026-05-10 via `gh pr list`). Quando esegui `gh pr merge 16 --squash --delete-branch`:

1. GitHub esegue lo squash merge di #16 in `main`
2. Cancella il branch remoto `audit/wave1-swstate-foundation`
3. **Auto-cambia la base dei 20 figli da `wave1` → `main`** (comportamento documentato GitHub)
4. I 20 figli mostreranno temporaneamente "X commits ahead of main" (NON "behind wave1")

Per ognuno dei 20 figli (#17-#36) devi poi:
```bash
gh pr checkout <N>
git fetch origin --prune
git rebase origin/main
# Risolvi conflict (probabili in path che #16 ha toccato: lib/, background/index.js)
git push --force-with-lease
```

Verifica post-rebase che il diff sia minimal (solo i commit del fix specifico, NON il diff cumulato di #16).

**Alternativa più safe** (consigliata se non sei sicuro del rebase chain): NON passare `--delete-branch` finché tutti i 20 figli sono mergiati:
```bash
gh pr merge 16 --squash    # NO --delete-branch
# … esegui merge train per #17-#36 …
git push origin --delete audit/wave1-swstate-foundation  # cleanup finale
```

### 4.3 CI gate: green for 5 minutes minimum

I CI checks possono essere flake. Pattern industry-standard:
1. PR mostra ✅ green
2. Aspetta 5 minuti (in caso di delayed status report)
3. Se ancora green → merge
4. Se red dopo 5min → diagnose, NON re-trigger blindly

Per PR senza CI (questo repo non ha workflow GitHub Actions visibili), esegui manualmente:
```bash
node tests/run-sw-state-helper-node.mjs
node tests/run-no-toplevel-state-lint-node.mjs
node tests/run-website-extractor-state-eviction-safe-node.mjs  # for #38
node tests/run-circuit-breaker-eviction-safe-node.mjs           # for #40
node tests/run-website-extractor-circuit-breaker-node.mjs       # for #42
node tests/run-looks-like-domain-tld-bound-node.mjs              # for #39
# ecc — vedi §6 PR matrix per il test specifico per ogni PR
```

### 4.4 Squash-merge default

Tutti i PR di questa sessione sono atomici (1-3 commit ciascuno). Squash-merge di default mantiene `main` history pulita:

```bash
gh pr merge <N> --squash --delete-branch
```

**Eccezioni**:
- `#16 wave1-swstate-foundation` — è il commit foundation; squash è OK
- `#36 wave4-p2-p3-cleanup` — già un batch; squash mantiene il bundling
- `#37 docs/ultrareview-v9.12-sync` — 5 commit raccontano l'evoluzione iterativa della doc; merge regolare (`--merge`) preserva il narrato

### 4.5 Smoke test live tra le wave

Dopo ogni wave (2, 3, 4, 5, 6, 7, 8) **esegui smoke test live con MCP chrome-devtools** — vedi §7. Non aspettare la fine del merge train.

### 4.6 Rollback policy

Se uno smoke test post-wave fallisce:
1. **NON revert all'indietro tutta la wave** — identifica il PR colpevole
2. Per identificarlo: `git bisect` tra `main~N` (pre-wave) e `main` (post-wave)
3. Una volta identificato, `gh pr revert <N>` o `git revert <merge-commit-sha>` + push
4. Documenta il rollback nel commit message del revert + apri issue

### 4.7 Versioning

Ogni wave merge → bump patch in `manifest.json`:
- Wave 2 (10 PR P0) → bump `9.12.X` → `9.13.0`
- Wave 3 (9 PR P1) → bump → `9.13.1`
- Wave 4 (1 PR cleanup) → bump → `9.13.2`
- Wave 5-8 (12 PR sessione 2026-05-10) → bump → `9.14.0` (perché contiene B5-1 P0 + B11-6 CircuitBreaker P0)

**NON bumppare manifest.json prima del merge** — il bump è un commit a parte sul branch `chore/release-9.X.Y` dopo che la wave è in main.

---

## 5. Merge train — ORDINE OPERATIVO (SEGUI ESATTAMENTE)

### Phase A — Foundation (1 PR)

| Step | PR | Action |
|------|----|----|
| A.1 | #16 | Apply rituale 3-pass. Run tests/run-sw-state-helper-node.mjs locally (38 pass). `gh pr merge 16 --squash --delete-branch`. Verify `gh pr view 16 --json state` = `MERGED`. |

**STOP after Phase A. Smoke test §7.A. Bump manifest.json → 9.13.0-rc.1 in chore branch (optional)**.

### Phase B — Wave 2 P0 (10 PR, dependency-aware)

I 10 PR di wave 2 sono parallelizzabili in 2 sub-batches:

**B.1 — Independent of B3-1** (qualsiasi ordine):
- #24, #25 (B1-1 keepalive, B1-2 init-await — SW lifecycle)
- #20, #21 (B4-1 sessionpool lazy DI, B4-2 email circuit-breaker persist)
- #26, #22 (B5-3 popup-window, B5-4 tab-fallback active-tabs ledger)
- #18 (B6-1 jobQueue active-job persist)
- #23 (B10-1 modal labels — no swState dep semantically, can merge anywhere)

Per ognuno:
1. `gh pr checkout <N> && git rebase origin/main && git push --force-with-lease`
2. Apply rituale 3-pass
3. Re-run pertinent test (vedi §6)
4. `gh pr merge <N> --squash --delete-branch`

**B.2 — B3-1 then B3-3 (sequential)**:
- **#17 first** (B3-1 TURBO_STATE — P0★ CATASTROFICO)
- **Then #19** (B3-3 stopturbo — depends on B3-1's TURBO_STATE shape)

**STOP after Phase B. Smoke test §7.B. Bump → 9.13.0**.

### Phase C — Wave 3 P1 (9 PR, mostly independent)

Ordine consigliato per importanza (PR# verificati 2026-05-10):
1. #30 (B2-7 content-script pending queue) — silent data loss path
2. #29 (B2-4 detail-fetcher kill-switch UI) — UI feedback gap
3. #28 (B2-1 watcher poll re-arm) — long-batch correctness
4. #27 (B12-1+B12-2 orphan warning handlers) — UX feedback
5. #35 (B10-3 server-side filter) — IPC overflow protection
6. #34 (B10-2 await clear_data) — silent destructive-op failure
7. #32 (B8-1 batchSave preventDefault) — partial save broken
8. #33 (B9-2 sidepanel sendMessage timeout) — UI freeze
9. #31 (B5-2 website-extractor timeout) — **depends on #16**

Per ciascuno: rebase + 3-pass + test + merge come Phase B.

**STOP after Phase C. Smoke test §7.C. Bump → 9.13.1**.

### Phase D — Wave 4 cleanup (1 PR)

- #36 (wave4 P2/P3 batch — B11-3, B11-5, B12-5, B9-1)

Apply 3-pass. Merge.

**STOP. Smoke test §7.D. Bump → 9.13.2**.

### Phase E — Wave 5 sessione 2026-05-10 (2 PR)

- #38 (B5-1 P0 website-extractor state eviction-safe + respawn)
- #39 (wave5 P1/P2 one-liners batch)

#38 depends on #16 (rebased post-Phase A). #39 is independent.

Apply 3-pass per ciascuno. Merge.

**STOP. Smoke test §7.E.**

### Phase F — Wave 6 cluster B11-6 (2 PR)

- #40 (B11-6 #1 CircuitBreaker — P0 anti-detection cliff)
- #43 (B11-6 #3+#4 SessionPool + Statistics re-class)

Apply 3-pass. Merge.

**STOP. Smoke test §7.F. Bump → 9.14.0-rc.1**.

### Phase G — Wave 7 (1 PR)

- #41 (B2-2 anemic-reload threshold)

Apply 3-pass. Merge.

### Phase H — Wave 8 (5 PR)

- #47 (cluster markers chore — 6 files SAFE)
- #42 (B5-5 worker-pool circuit breaker — depends on #16, #38)
- #44 (B6-2 critical silent bug fix)
- #45 (B8-2 migration surfacing)
- #46 (B8-3 hasWebsite index migration)
- #48 (wave8 P2 cleanup batch)

Ordine: #47 → #44 → #46 → #45 → #42 → #48. Apply 3-pass per ciascuno. Merge.

**STOP. Smoke test §7.H (full E2E). Bump → 9.14.0**.

### Phase I — Documentation (1 PR)

- #37 (docs/ultrareview-v9.12-sync)

Apply 3-pass. **Merge mode `--merge` (preserve narrative commits)**:
```bash
gh pr merge 37 --merge --delete-branch
```

### Phase J — Final hygiene

```bash
git fetch --all --prune
git checkout main
git pull
git log --oneline -50  # verifica history
gh release create v9.14.0 --generate-notes  # tag + release notes
```

---

## 6. PR matrix completa — pre-merge checklist

Per ogni PR: checklist da spuntare PRIMA del merge.

### Test runners disponibili (sessione 2026-05-10)

| File | PR target | Pass count |
|------|----|----|
| `tests/run-sw-state-helper-node.mjs` | #16 | 38 |
| `tests/run-no-toplevel-state-lint-node.mjs` | tutti (informational) | — |
| `tests/run-popup-window-pattern-node.mjs` | #23 | varia |
| `tests/run-tab-fallback-active-tabs-storage-node.mjs` | #24 | varia |
| `tests/run-email-circuit-breaker-persistence-node.mjs` | #22 | varia |
| `tests/run-website-extractor-timeout-node.mjs` | #30 | varia |
| `tests/run-website-extractor-state-eviction-safe-node.mjs` | #38 | 21 |
| `tests/run-website-extractor-circuit-breaker-node.mjs` | #42 | 16 |
| `tests/run-looks-like-domain-tld-bound-node.mjs` | #39 | 25 |
| `tests/run-circuit-breaker-eviction-safe-node.mjs` | #40 | 21 |

Per ciascun PR, **pre-merge minimum**:

```bash
# 1. Sync con remote
git fetch origin

# 2. Verifica conflitti
gh pr view <N> --json mergeable,mergeStateStatus

# 3. Re-run test pertinenti (cita il test specifico per il PR)
node tests/run-<test>-node.mjs

# 4. Verifica branch up-to-date con base
gh pr checkout <N>
git rebase origin/main
git push --force-with-lease

# 5. (opzionale) Verifica diff post-rebase
git diff origin/main...HEAD --stat

# 6. APPLY 3-pass review (vedi §3) — questo è OBBLIGATORIO

# 7. Merge
gh pr merge <N> --squash --delete-branch

# 8. Verifica
gh pr view <N> --json state  # → MERGED
```

### PR-specifici checks aggiuntivi

| PR | Check aggiuntivo |
|----|----|
| #16 | Verifica `lib/swState.js` exists post-merge: `git show origin/main:lib/swState.js | head -50` |
| #17 | (B3-1 TURBO_STATE) Diff verifica: cerca `_runLoopActive` + `queueMicrotask` nel diff (re-attach pattern) |
| #19 | (B3-3 stopturbo) Verifica marker pattern in `area-search.js` (`session_marker` field) |
| #38 | Verifica `_restoreAndMaybeRespawn` esiste in `background/website-extractor.js` |
| #40 | Verifica `_persistDebounceTimer` + `_restoreFromStorage` in `lib/CircuitBreaker.js` |
| #42 | Run `tests/run-website-extractor-circuit-breaker-node.mjs` (16/16). Verifica `MAX_CONSECUTIVE_FAILURES` in worker scope |
| #44 | **CRITICAL**: il fix è in `background/index.js:580-595`. Verifica che il pattern `jobQueue.add(async () => {...}, {...})` sia presente, NON `jobQueue.add({type, business, ...})` |
| #46 | **DB MIGRATION**: pre-merge, fai backup DB locale dei test users via `chrome.storage.local export` (low risk ma migration v3 backfill è O(N)) |
| #47 | Run lint: `node tests/run-no-toplevel-state-lint-node.mjs` — verifica "Marked SW-EVICTION-SAFE" count cresce di ≥6 |
| #48 | 6 fix bundled — verifica diff stat: ~72 insertions/15 deletions across 4 file |

---

## 7. Smoke test live — MCP chrome-devtools

Dopo ogni Phase, esegui smoke test con MCP chrome-devtools. Setup:

```
1. Carica l'estensione unpacked da `/Users/.../ghost_map_pro Final 7dic JS_PIVA`
   in chrome://extensions/
2. Apri Maps in una tab + sidepanel
3. Apri DevTools sulla SW (chrome://extensions → Service Worker)
```

### 7.A — Post-Phase A (foundation)

**Verifica**: `lib/swState.js` carica senza errori. Apri SW console:
```
> import('./lib/swState.js').then(m => console.log('OK', m))
```

### 7.B — Post-Phase B (wave 2 P0)

**Test path 1**: keepalive alarm (B1-1)
- Lascia idle 1 min
- Verifica SW console: `[GMP] keepalive ping every 0.33min` log presente

**Test path 2**: TURBO_STATE eviction recovery (B3-1)
- Avvia area search 10 minuti
- Force eviction: `chrome.runtime.reload()` da DevTools
- Verifica: scrape resume automatico (currentBatch preservato)

**Test path 3**: stopTurbo non chiude tab utente (B3-3)
- Apri 3 Maps tab user-driven
- Avvia area search
- Click stop
- Verifica: 3 tab utente NON chiuse

### 7.C — Post-Phase C (wave 3 P1)

**Test path 4**: orphan warning UI (B12-1)
- Avvia area search
- Force CAPTCHA (5 fail consecutivi su `/maps/preview/place`)
- Verifica: banner UI mostrato in sidepanel area-search-modal

**Test path 5**: detail-fetcher kill-switch UI (B2-4)
- Stesso scenario CAPTCHA
- Verifica: toast UI in sidepanel mostra "Maps rate-limited"

**Test path 6**: business_found pending queue (B2-7)
- Force SW eviction durante scrape
- Verifica: localStorage `gmp:pending_businesses` populated → flushato al wake

### 7.D — Post-Phase D (wave 4)

**Test path 7**: dead code rimosso (B11-3, B11-5, B12-5, B9-1)
- No regression in normal scrape flow

### 7.E — Post-Phase E (wave 5)

**Test path 8**: B5-1 website-extractor respawn
- Avvia "Extract websites" su 50 businesses
- Force eviction al business 30
- Verifica: respawn automatico, completa fino a 50

**Test path 9**: B5-6 .museum domain
- Aggiungi business con website `museodelcinema.museum`
- Verifica: extraction NON skippa

### 7.F — Post-Phase F (cluster B11-6)

**Test path 10**: CircuitBreaker eviction (B11-6 #1)
- Provoca 5 failures su `pizzeria-roma.it`
- Force eviction
- Verifica al wake: `await chrome.storage.session.get('circuit_breaker.state')` ha l'entry preservato
- Verifica isCircuitOpen('pizzeria-roma.it') === true

### 7.G — Post-Phase G (wave 7)

**Test path 11**: low-yield query no-reload (B2-2)
- Cerca "ferramenta in via Roma 1 milano" (3-4 risultati)
- Verifica: NO `location.reload()` — cards estratti correttamente

### 7.H — Post-Phase H (wave 8) — FULL E2E

**Critical regression suite**:
1. **B6-2 retry_failed_businesses NON è più NO-OP**:
   - Crea 5 businesses con email_scrape failure
   - Click "Retry failed" in failed-modal
   - Verifica: tutti 5 re-scrape effettivi (era silent skip prima del fix)
2. **B5-5 worker-pool circuit breaker**:
   - Avvia extract websites su 50 businesses
   - Mock 5 consecutive failures (es. blocca Maps temporaneamente)
   - Verifica: UI mostra "⚠️ Aborted: 5 consecutive failures"
3. **B8-3 hasWebsite query speed**:
   - DB con 10K businesses
   - Click "Extract missing websites"
   - Misura latency click → first progress broadcast: deve essere < 100ms (era 0.5-2s)
4. **B8-2 migration failure surfacing**:
   - Inietta migration broken in dev branch
   - Reload extension
   - Verifica: sidepanel mostra alert "DB migration failed"
5. **B1-3 alarm-driven init retry**:
   - Force `initialize()` failure (e.g., mock DB lock)
   - Verifica: `chrome.alarms` shows `gmp-init-retry`
6. **Full area search 60-min batch + email scraping 100-business**:
   - End-to-end no errors, no silent stops, no regressions vs baseline pre-merge

---

## 8. Failure modes & rollback

### 8.1 Possibili failure modes

| Failure | Cause | Mitigation |
|---------|-------|----|
| Conflict on rebase | Sibling PR già mergiato | Resolve manually, push --force-with-lease |
| CI red post-merge | Hidden integration bug | Bisect + revert specifico PR |
| Smoke test #7.B path 2 fail | TURBO_STATE schema mismatch | Verifica `_TURBO_SCHEMA_VERSION` in #19 diff |
| Smoke test #7.F path 10 fail | Persist debounce window perdita | Atteso (100ms), non blocking |
| `chrome.storage.session` undefined errors | Browser <Chrome 102 | Mock fallback già in `_installStateMirror` (defensive `if (typeof chrome === 'undefined')`) |
| #46 migration v3 hangs su DB grande | O(N) backfill cursor walk | Atteso (one-shot, 1-5s on 10K records). NON kill |

### 8.2 Rollback procedure

```bash
# 1. Identifica il commit SHA del merge da revertire
git log --oneline main | grep "PR #<N>"

# 2. Revert
gh pr revert <N> --merge  # crea revert PR
# OR git revert --no-edit <merge-sha> + push diretto se urgente

# 3. Documenta in issue
gh issue create --title "Revert PR #<N> — <reason>" --body "Smoke test §7.<phase> path <#> failed: <error>"

# 4. Notify other agent
# Aggiungi commento al PR originale: "Reverted in PR #<M>; root cause investigation in #<issue>"
```

### 8.3 Quando NON revertire

- **Solo flake**: re-run il test 2x. Se pass, il fail era flake.
- **Pre-existing failure**: 3 test (`run-r-detail-csv-node`, `run-r-detail-e2e-node`, `run-r-detail-extraction-node`) failano ANCHE su origin/main pre-merge. NON revert per questi.
- **Smoke test "warning" non "failure"**: log warn senza errore funzionale → non revertire, apri issue.

---

## 9. Tooling reference

### 9.1 gh CLI essentials

```bash
# Lista PR aperti
gh pr list --state open --limit 50 \
  --json number,title,headRefName,mergeable,mergeStateStatus

# View PR con CI status
gh pr view <N> --json state,statusCheckRollup,mergeable

# Merge with squash
gh pr merge <N> --squash --delete-branch

# Merge con commit message custom
gh pr merge <N> --squash --delete-branch \
  --subject "fix(...): summary" \
  --body "$(cat <<'EOF'
Body here.
EOF
)"

# Update branch (rebase)
gh pr checkout <N>
git fetch origin
git rebase origin/main
git push --force-with-lease

# Re-run failed checks (se applicabile)
gh pr checks <N> --required

# Comment + label
gh pr comment <N> --body "Smoke test §7.B path 2 PASSED"
gh pr edit <N> --add-label "smoke-test-passed"
```

### 9.2 Test runners

```bash
# Tutti i Node test, identifica fail
for t in tests/run-*-node.mjs; do
  node "$t" 2>&1 > /tmp/test.out
  if [ $? -ne 0 ]; then
    echo "FAIL: $(basename $t .mjs)"
  fi
done

# Single test verbose
node tests/run-circuit-breaker-eviction-safe-node.mjs
```

### 9.3 git utilities

```bash
# Bisect tra pre-wave e post-wave
git bisect start
git bisect bad HEAD
git bisect good <pre-wave-sha>
git bisect run node tests/run-website-extractor-state-eviction-safe-node.mjs

# Merge train log (track manually)
echo "$(date '+%Y-%m-%d %H:%M') PR #<N> merged ($(git rev-parse --short HEAD))" >> .merge-train-log

# Verify history clean
git log --oneline --graph -30
```

---

## 10. Memory & ground truth

### 10.1 Memorie utente persistenti rilevanti

```
/Users/vladvrinceanu/.claude/projects/-Users-vladvrinceanu-Desktop-ARKE-SITO-Scraper-funzionanti-NUOVA-UI-ghost-map-pro-Final-7dic-JS-PIVA/memory/
├── MEMORY.md                              # index
├── feedback_action_review_loop.md         # IL rituale 3-pass — IL TUO OBBLIGO
├── feedback_language_italian.md           # rispondi in italiano per default
├── feedback_poc_location.md               # PoC in GMP project subfolder
└── project_maps_jspb_capture.md           # Maps capture pipeline reference
```

### 10.2 Source of truth per le decisioni

In ordine di priorità:
1. **`docs/HANDOFF_ULTRAREVIEW_BLOCKS.md`** — è la fonte di verità ultrareview originale (4150L, 13 blocks)
2. **Questo file** — handoff merge train
3. **`docs/architecture.html` §11.1-§11.5** — status corrente
4. Commit message dei PR — ogni PR ha self-contained context con methodology applicata
5. PR description su GitHub — duplicato del commit message + test plan

### 10.3 Quale doc aggiornare durante il merge train

- **`.merge-train-log`** — append una riga per ogni merge (data + PR# + sha)
- **`docs/architecture.html` §11.1** — flip status di ogni PR mergato da "FIXED-PENDING-MERGE" a "MERGED-IN-MAIN: <main-sha>"
- **`docs/architecture.html` §11.4** — cancella la voce dalla "TRULY OPEN" lista quando il finding è effettivamente in main
- **CHANGELOG.md** (se esiste) — aggiungi entry per ogni wave bump version

---

## 11. Final checklist pre-handoff completion

Quando hai mergato tutti i 33 PR, completa questo:

```markdown
- [ ] Tutti i 33 PR sono in stato MERGED (gh pr list --state merged --limit 50 | wc -l ≥ 33)
- [ ] `manifest.json` versione bumped a 9.14.0
- [ ] `lib/swState.js` esiste su origin/main
- [ ] `lib/CircuitBreaker.js` ha persist+restore + top-level await
- [ ] `background/website-extractor.js` ha _restoreAndMaybeRespawn
- [ ] `lib/db.js` ha CONFIG.db.version = 3 + MIGRATIONS[3] + _deriveHasWebsite
- [ ] `background/index.js:580-600` ha la closure-pattern jobQueue.add (NOT object)
- [ ] `chrome.alarms` listener per gmp-init-retry registrato
- [ ] `chrome.runtime.onStartup` listener registrato
- [ ] Smoke test §7.A through §7.H ALL PASS (documenta nel .merge-train-log)
- [ ] Tag git release v9.14.0 created (gh release create v9.14.0 --generate-notes)
- [ ] `architecture.html` §11.1 status flips: 33 entries = MERGED-IN-MAIN
- [ ] No untracked files lasciati indietro (git status clean)
- [ ] Comment finale di chiusura sull'ultrareview tracking issue (se esiste)
```

---

## 12. Cosa NON fare (anti-patterns rejected)

- ❌ **NON fare merge bulk via API senza rituale 3-pass** — è il prompt obbligatorio dell'utente
- ❌ **NON usare `git push --force` senza `--force-with-lease`** — può overwrite push concorrenti
- ❌ **NON revertire una wave intera** se solo 1 PR è colpevole — bisect + revert specifico
- ❌ **NON skippare smoke test live** — i Node test non coprono MV3 lifecycle reale
- ❌ **NON aprire nuovi fix PR** durante il merge train — chiudi quello che c'è prima
- ❌ **NON modificare CHANGELOG.md prima del merge** — fai il bump in chore branch DOPO la wave
- ❌ **NON marcare un PR come "smoke-tested" senza eseguire effettivamente lo smoke** — è frode di audit trail
- ❌ **NON parafrasare il prompt steelman** — citalo letteralmente come scritto in §3.2
- ❌ **NON committare `.env`, `chrome.storage` exports, o file di test users** — controlla git status prima di ogni commit
- ❌ **NON installare nuove dipendenze npm** — questo repo usa solo native Chrome APIs + Node test runners
- ❌ **NON merge il PR #37 (doc) prima dell'ultimo wave** — il doc descrive lo stato post-merge

---

## 13. Comandi rapidi (cheat sheet)

```bash
# Setup all'avvio sessione
export PATH="$HOME/.local/bin:$PATH"
gh auth status
git fetch --all --prune

# Per ogni PR:
gh pr checkout <N>
git rebase origin/main && git push --force-with-lease
node tests/run-<pertinent>-node.mjs
# [APPLICA RITUALE 3-pass §3 ESPLICITAMENTE]
gh pr merge <N> --squash --delete-branch
echo "$(date '+%Y-%m-%d %H:%M') PR #<N> merged $(git rev-parse --short origin/main)" >> .merge-train-log

# Tra le wave:
git checkout main && git pull
# [APPLICA SMOKE TEST §7]
git tag -a "wave-<N>-complete" -m "Wave <N> merged + smoke tested"
git push origin "wave-<N>-complete"

# Final
gh release create v9.14.0 --generate-notes
```

---

## 14. Quanto durerà

Stima realistica per agent attento e metodico:
- Phase A (1 PR): 30 min
- Phase B (10 PR): 3-4h
- Phase C (9 PR): 2-3h
- Phase D (1 PR): 20 min
- Phase E (2 PR): 1h
- Phase F (2 PR): 1h
- Phase G (1 PR): 20 min
- Phase H (5-6 PR): 2-3h
- Phase I (doc): 20 min
- Phase J (release): 30 min
- Smoke tests (×8): ~1h totale
- 3-pass review per ogni PR (×33): ~5h cumulati

**Totale**: 16-20 ore di lavoro distribuite su 2-3 sessioni. NON tentare in 1 sessione — il rischio di errore cumulativo è troppo alto.

**Suggerimento**: split su 3 sessioni:
- Sessione 1: Phase A + B (foundation + P0)
- Sessione 2: Phase C + D + E (P1 + cleanup + sessione-2026)
- Sessione 3: Phase F + G + H + I + J (cluster + final)

Tra una sessione e l'altra, monitora produzione 24h per regression delayed (es. SW eviction edge cases che non emergono in smoke test).

---

## 15. Apertura

Quando inizi:

1. Leggi tutto questo file end-to-end (15-20 min)
2. Leggi `docs/architecture.html` §11.1-§11.5 (10 min)
3. Verifica con `gh pr list --state open` che il count = 33
4. Inizia da Phase A.1 (PR #16) APPLICANDO ESPLICITAMENTE IL RITUALE 3-PASS
5. NON skippare nemmeno il primo rituale "perché è solo il foundation" — l'utente ha questo come regola HARD

**L'utente è italiano**. Default delle risposte: italiano. Codice e identifier in inglese.

**L'utente ha bypass-permission attivo**. Significa che puoi auto-eseguire i comandi senza chiedere conferma per ogni step. Ma NON significa "skippare il rituale" — il rituale è un OBBLIGO esplicitamente richiesto dall'utente.

Buon merge train.

— Sessione precedente, 2026-05-10

---

## Appendice A — Prompt custom verbatim per ogni iter

Copia-incolla questo blocco per ogni PR merge come template di output:

```
## Iter <N> — PR #<N>: <title>

### RITUALE 1 — PROPOSE (operativa)
[Descrivi cosa stai per fare in 3-5 righe]
- Target: PR #<N> (`audit/<branch>` @ `<commit-sha>`)
- Base: main (or PR #<M> if dependency)
- Mode: --squash --delete-branch
- Pre-merge checks: <CI status>, <test results>, <conflict status>

### RITUALE 2 — FIRST-PRINCIPLES STEELMAN

> *"Perform an unbiased, first-principles review of these instructions: what's ambiguous, what could fail, what's underspecified, steelman against every one of your suggested fixes."*

**Ambiguità del piano**:
- ...

**Cosa potrebbe fallire**:
- ...

**Steelman contro questa scelta**:
- ...

### RITUALE 3 — SENIOR RED HAT / GOOGLE L7 / NSA VOICE

> *"Senior reviewer voice would say:"*

1. ...
2. ...
3. ...

### RITUALE 4 — EXECUTE

```bash
gh pr checkout <N>
git rebase origin/main
git push --force-with-lease
node tests/run-<test>-node.mjs  # X/X pass
gh pr merge <N> --squash --delete-branch
gh pr view <N> --json state  # MERGED ✓
```

[Echo command outputs]

**Verdict**: ✅ MERGED into main as `<merge-sha>`. Smoke test §7.<phase> path <#> queued.
```

— end of handoff —

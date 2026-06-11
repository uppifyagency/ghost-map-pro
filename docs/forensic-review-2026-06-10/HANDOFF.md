# HANDOFF — Forensic review 2026-06-10

> **Aggiornato:** 2026-06-11 (sessione 2) · **HEAD a fine sessione:** `0097f17` · **Suite:** 105/105 · **Probe:** 28/28
> Questo file dice: (1) dove trovare la documentazione, (2) cosa è stato risolto, (3) cosa resta del report, (4) come continuare + il prompt di riferimento.
>
> **SESSIONE 2 (2026-06-11):** chiusi i residui Fase 0 §3.B (RES-1 `transaction.onabort`, RES-2 `scrapeError` — commit `a011fd8`) e **DEBT-CSV-1** (wire dei 3 campi detail-fetcher — commit `0097f17`). Nuovo residuo P3 emerso dalla review: **RES-3** (vedi §3.B sotto). Restano aperte SOLO le 2 decisioni di prodotto (§3.A) + le fasi di refactoring §3.C-F.

---

## 1. Dove trovare la documentazione

Tutto vive in `docs/forensic-review-2026-06-10/`:

| File | Contenuto |
|---|---|
| `raw/FORENSIC_REPORT_2026-06-10.md` | **Mega-report**: sintesi, tabella dei 19 finding numerati (§2), MICRO per sottosistema (§3), NANO 15 funzioni rischiose (§4), ATOMICO dead-code/cloni (§5), **piano refactoring 4 fasi (§6)**, "cosa NON toccare" (§7). |
| `raw/01-background-core.md` | SW core: dispatcher, jobQueue, lifecycle, dead imports |
| `raw/02-area-search.md` | Macchina a stati TURBO, integrità risultati, piano split 9 moduli |
| `raw/03-scraping-pipeline.md` | Email/P.IVA/anti-detection, misure ReDoS, FetchStrategy |
| `raw/04-content-scripts.md` | Dual-world, JSPB, trust boundary, trigger morto |
| `raw/05-lib-infrastructure.md` | db/export/config/monitoring, dead modules, onabort |
| `raw/06-ui-layer.md` | Sidepanel/modali, taint analysis XSS, 29 azioni |
| `raw/07-cross-cutting.md` | Dead weight, cloni, dependency graph, manifest, tooling |
| `raw/08-adversarial-verification.md` | I 19 verdetti completi con evidenze |

**Tracking della risoluzione** (tabella 16 fix con file:linea, corruzioni riparate, decisioni aperte): `docs/codebase-map/FINDINGS.md` → sezione *"Forensic review 2026-06-10 — risoluzione"*.

---

## 2. Cosa è stato risolto (questa sessione)

3 ondate, ognuna con suite Node + 28 probe + **review avversariale indipendente**. Commit:

- **`bcc7e40`** — P0 #1-#8
- **`ffe684a`** — config-fantasma #9-#12
- **`9d69af1`** — resa/compliance #14-#19
- **`1c4e43a`** — sync codebase-map + archivio report

### Stato per finding (§2 del report)

| # | Bug | Stato |
|---|---|---|
| 1 | ReDoS regex P.IVA quadratica | ✅ risolto |
| 2 | Trigger R-DETAIL morto per SPA | ✅ risolto |
| 3 | `saveBusiness` wrapper droppa options | ✅ risolto |
| 4 | Export API troncati a 1000 | ✅ risolto |
| 5 | Keepalive leak post-area-search | ✅ risolto (+ refcount per holder, BLOCKER review) |
| 6 | Harness browser test morto | ✅ risolto |
| 7 | `finishTurbo` disonesto | ✅ risolto |
| 8 | HTML malformato + `refreshStats()` fantasma | ✅ risolto |
| 9 | AutoScaler coi default (max 10) | ✅ risolto (autoritativo max 5) |
| 10 | `maxConcurrent` write-only | ✅ risolto |
| 11 | SessionPool config-swallow | ✅ risolto |
| 12 | `loadConfig()` mai invocato | ⚠️ **metà**: tecnica risolta (loadConfig wirato); UI = **decisione aperta** (vedi §3) |
| 13 | Bypass robots via tab fallback | ⏳ **rimandato** dall'utente (vedi §3) |
| 14 | Half-open sotto-soglia (2 circuit breaker) | ✅ risolto |
| 15 | Double-accounting Cloudflare + EMPTY_HTML | ✅ risolto |
| 16 | Mismatch timeout 12s/36s detail-fetch | ✅ risolto |
| 17 | Fallback R-STATE non inietta detail-fetcher | ✅ risolto |
| 18 | Celle griglia perse in silenzio | ✅ risolto |
| 19 | `factoryReset` parzialmente disonesto | ✅ risolto |
| — | `onQueueEmpty` double-fire | ❌ REFUTED dalla review (guard H-3 corretto) — **non riproporre** |

**17 pienamente risolti** (#1-#11, #14-#19), #12 metà tecnica, #13 rimandato.

**Bonus:** riparate 2 **corruzioni da edit interrotto** scoperte durante il lavoro (`lib/SessionPool.js` `initialize()` troncata; `lib/AutoScaler.js` costruttore con `maxConcurrency`/`desiredConcurrency` droppati) — colte da `node --check` su ogni file + dal probe-gate che importa i moduli reali.

---

## 3. Cosa RIMANE del report da sistemare

### 3.A — Decisioni di prodotto aperte (richiedono input utente PRIMA di toccare codice)

| ID | Sev | Cosa |
|---|---|---|
| **FORENSIC-12-UI** | P2 | I 4 campi selettore del Settings (`title`/`phone`/`website`/`address`) puntano a chiavi che **nessun consumer legge** (`SelectorEngine` ha strategie hardcoded e ignora `CONFIG.selectors`; l'unico consumer vivo `observer.js:920` legge solo `businessLink`). Decisione: **(a) rimuovere il tab finto** O **(b) costruire la feature** (wire `SelectorEngine` + content script agli override `userConfig.selectors`). NON è un bug-fix meccanico. |
| **FORENSIC-13-ROBOTS** | P1 | Bypass robots.txt: `scrapeWithTab` parte incondizionatamente a 0 email e non ricontrolla robots; `getCrawlDelay` parsato e mai applicato. **L'utente ha detto:** *"ci penseremo in un secondo passaggio a riguardo, devo testare io alcune cose prima"*. NON applicare enforcement senza ok. |

### 3.B — Residui Fase 0 — ✅ CHIUSI 2026-06-11 (commit `a011fd8`)

| Item | Esito |
|---|---|
| `transaction.onabort` mancante (**RES-1**) | ✅ Risolto: handler `onabort` in `_saveBusinessOnce` (l'hang reale — resolve solo su `oncomplete`) + difensivo in `_transaction`; nome errore preservato (quota → dead-letter, AbortError → retry); flag anti log-triplo. Test: `tests/run-forensic-phase0-residuals-node.mjs`. |
| Clear `scrapeError` al successo (**RES-2**) | ✅ Risolto: `buildBusinessUpdates` emette `scrapeError: null` quando trova email; percorsi di fallimento e invariante PIVA-01 intatti; assert PIVA-01 aggiornato. |
| **RES-3** (NUOVO, P3, ⏳ aperto — emerso dalla review avversariale) | `_transaction` risolve su `request.onsuccess` PRIMA del commit: per i caller readwrite (`deleteBusiness`, `clear`) un abort a commit-time dopo l'onsuccess è riportato come **successo** (falsa durabilità, nessun hang). Tracciato in `FINDINGS.md`. |

### 3.C — Fase 1: purge peso morto (~3.7 kLOC, rischio ~zero) 🧹

**Verificato esistente a HEAD `1c4e43a`** (ma rifare il grep "zero importer di produzione" PRIMA di cancellare):

| Modulo | LOC | Nota |
|---|---|---|
| `lib/RequestContext.js` | 574 | zero riferimenti |
| `lib/EmailExtractor.js` | 977 | "SSOT morto" — l'audit hardenò il file morto mentre 4 copie vive divergono |
| `lib/TimerRegistry.js` | 398 | teatro (consumer svuota un bucket sempre vuoto) |
| `lib/EmailValidator.js` | 277 | quality-scoring irraggiungibile |
| `background/email-scraping-controller.js` | 34 | solo test |
| `content/gmb/scroller.js` | 109 | da verificare importer |
| `ExportAPI.triggerWebhooks` + delivery | ~600 | webhook registrabili ma mai fired (QW-15) — **decisione: cablare o archiviare** |
| `db.batchSave` + `BatchSaveMutex` | ~150 | production-dead |

⚠️ **ATTENZIONE — NON cancellare `ui/sidepanel-reset.js`**: il report lo elencava come morto, ma `tests/sidepanel.test.js` ne importa `resetWebsiteExtractionState` (l'ho ri-puntato io nel fix #6). È vivo nei test.

Altri item Fase 1:
- Archiviare `Trend_ghost/` (4.4 kLOC), `scrapling-poc/` (6.7 MB), `proposta/` (vuota?) — **esistono ancora**.
- `git rm --cached` dei 7 `.DS_Store` tracciati + `.agent/` (esiste). **`package-lock.json` è già NON tracciato** (Fase 1 parziale già fatta).

### 3.D — Fase 2: consolidamenti SSOT (3-4 gg, rischio basso-medio) 🔗
1. **DEBT-1**: pipeline email ×4 vive + 1 morta → rendere `lib/EmailExtractor` context-portable, importarlo da offscreen + parseHTMLDirect; portare il decoder Cloudflare-email su tutti i path.
2. Unificare i **2 circuit breaker** su `lib/CircuitBreaker.js` (l'half-open #14 è fixato in entrambi, ma restano DUE copie con semantiche divergenti + tabelle cooldown duplicate).
3. Spezzare il ciclo import `email-scraper-v2 ⇄ TabScraperFallback`.
4. `classifyError()` tipizzato unico al posto dei 4 dialetti string-sniffing.

### 3.E — Fase 3: decomposizioni strutturali (in ordine ROI) 🏗️
`handleMessage` → action table · `observer.js` → 4 moduli · `area-search.js` → 9 moduli (preservare eviction-safety B3-1!) · `sidepanel.js` → MessageBus/StatsStore (flip a `type="module"`) · `ExportAPI.js` → 4 moduli · `jobQueue.js` → 3 moduli · **`FetchStrategy` + `EscalationPolicy`** (chiude #13 robots strutturalmente).

### 3.F — Fase 4: strategici 🎯
1. **ESLint flat config** (devDep pinnata, project-local) — il singolo miglior investimento prevenzione: `no-unused-vars` + `import/no-cycle` + regola custom anti-singleton-eager.
2. Telemetria drift JSPB (35+ index hardcoded senza rete di sicurezza).
3. Reality-check anti-detection: wire capture per F6 (UA Firefox + Sec-CH-UA Chromium veri = bot-tell).
4. Re-enrichment queue per i business 0-email.
5. Performance: `getStats` O(N) ogni 3s, stringificazione watcher multi-MB ogni 4s, drain/scroll-poll paralleli, failed-modal con fetch filtrata.

### 3.G — Superfici trust-boundary a costo zero (raw 04 §A.3) + DEBT-CSV
- Sentinelle d'installazione page-settable; `localStorage['gmp:pending_businesses']` forgiabile; schema-validation assente sui 30+ campi di `gmp:state-map` (solo il telefono ri-validato — e, da 2026-06-11, anche `reviewCount`/`hoursDaysFound` type-validati nel merge).
- **DEBT-CSV-1** — ✅ CHIUSO 2026-06-11 (commit `0097f17`, decisione WIRE): observer inoltra `reviewCount`/`hoursRaw`/`hoursDaysFound`, merge + telemetria vivi, numerici type-validati (standard EXP-01), CSV via fallback nelle colonne esistenti `Reviews`/`Opening Hours` (53 colonne invariate). Test: `tests/run-debt-csv1-detail-fields-node.mjs`.
- **DEBT-CSV-2** — resta ⏳ per scelta documentata ("lasciati intenzionalmente", valore basso): campi watcher minori non mergiati (`addressFull`, `addressLine1/2`, `street`, `languageCode`, `reviewsText`, `reviewsUrl`). NON è un bug.

---

## 4. Come continuare (metodo usato, da replicare)

1. **Una decisione di prodotto per volta**: per #12/#13 chiedere all'utente prima di toccare UI/compliance.
2. **Ondate piccole** (per famiglia di bug), un commit per ondata.
3. **A ogni fix**: test di regressione dedicato (Node `run-*.mjs` per moduli importabili; static-source assertion per file MV3-bound non importabili — vedi idioma in `tests/run-state-watcher-rearm-node.mjs`).
4. **Gate prima del commit**: `npm test` (deve restare 103/103+) + `node tests/probe_audit.mjs` (28/28) + `node --check` su **OGNI** file toccato (becca le corruzioni da edit interrotto).
5. **Review avversariale indipendente** (subagent con mandato di CONFUTARE) prima di ogni commit — nell'ondata P0 ha trovato 2 BLOCKER reali.
6. **Regola codebase-map**: ogni PR che tocca file di produzione aggiorna `docs/codebase-map/` (FINDINGS + function/layer doc dei file toccati).
7. **NON toccare** (§7 report): `urlNormalizer.getCanonicalDbKey`, eviction-safety area-search (Proxy+respawn), `SelectorEngine`, `parseIPv6ToGroups`/SSRF, guard `onQueueEmpty`, migrazioni db.js.

### Decisioni già prese in questa sessione (contesto per il prossimo)
- **Scope:** solo i 18 bug numerati di §2 (NON Fase 1/2/3/4).
- **AutoScaler:** config autoritativa = **min:1 / max:5** (index.js, non jobQueue min2/max8); default costruttore abbassato 10→5.
- **Robots (#13):** rimandato esplicitamente dall'utente.

---

## 5. Prompt di riferimento per continuare

> Prompt originale dato in questa sessione (verbatim):

```
@docs/forensic-review-2026-06-10/  @docs/forensic-review-2026-06-10/raw/FORENSIC_REPORT_2026-06-10.md procedi step by step andando a
- patchare ogni singolo bug
- effettuare le azioni necessarie per risolvere i problemi rilevati rimanendo allineato allo scopo dell'estensione.
- sempre double check, probetesting, unitest e adversarial review

oltre al mega report finale hai nella stessa cartella dal 01 al 08 ogni singolo report individuale

hai domande?
```

> Per la **prossima sessione** (residui), adattamento suggerito:

```
@docs/forensic-review-2026-06-10/HANDOFF.md  Continua il lavoro sul forensic
2026-06-10. I 18 bug numerati + i residui §3.B + DEBT-CSV-1 sono chiusi (vedi
§2 e §3.B/§3.G). Procedi su
[SCEGLI: §3.C purge dead-code Fase 1 | §3.D-F refactoring | RES-3 (P3)].
Metodo invariato: ondate piccole, un test di regressione per fix, gate
npm test + probe_audit + node --check su ogni file, review avversariale prima
di ogni commit, sync docs/codebase-map. Prima di toccare UI (#12) o robots
(#13) chiedimi — sono decisioni di prodotto.
```

---

## 6. Comandi gate

```bash
npm test                          # suite Node completa (atteso 105/105+)
node tests/probe_audit.mjs        # regression-gate 28 probe (atteso 28/28)
node --check <file>               # su OGNI file toccato (corruzioni edit interrotto)
git log --oneline -8              # forensic: 0097f17 a011fd8 (sess.2) · 1c4e43a 9d69af1 ffe684a bcc7e40 (sess.1)
```

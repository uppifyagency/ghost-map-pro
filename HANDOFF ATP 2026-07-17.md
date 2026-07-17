# HANDOFF — Review ATP 2026-07-17 → lotto MEDIUM/LOW

**Per il prossimo agent.** Il lotto HIGH è chiuso (vedi §Stato). Incolla il prompt qui sotto in una nuova sessione per proseguire coi MEDIUM col loop v2.

---

## Prompt da incollare (con `/loop` davanti)

```text
Agisci come Orchestrator con il loop v2 "contract-driven + escalation ladder" per fixare
i bug MEDIUM della review ATP. Documentazione: `Review ATP 2026-07-17.md` (root repo) +
`HANDOFF ATP 2026-07-17.md` (leggi PRIMA la sezione "Lezioni operative" — evitano 3
incidenti già vissuti). Cluster di questo lotto:
①X1+X2 (dati estrazione: breaker R16 svuota rating/reviews di card che li hanno;
  fallback non-corroborato porta il rating di un vicino nel CSV),
②LC-2+LC-3 (infrastruttura: breaker email senza backoff esponenziale; shutdown chiama
  autoScaler.stop() inesistente → telemetria mis-wire avvelenata),
③AS-1+AS-2+BR-2+BR-3 (lifecycle/bridge: keepalive alarm leak su start fallito; popup
  orfana su race timeout; drift parziale indici JSPB muto; clamp mancanti bridge state-map).
Baseline già chiusa: HIGH (F1,F2,F3,F5,BR-1,E1,E3,E5,LC-1,LC-4 — commit 241e89c..c585325)
+ `Review bug.md` + `rimanenze.md` — non riaprire nulla.

Loop v2:
1. FASE 0 — un subagent ARCHITECT (Opus, effort high) per cluster carica
   /agile-technical-practices e produce un CONTRATTO ESEGUIBILE: test RED già scritti in
   codice, diff atteso a file:linea, criteri di accettazione machine-checkable. Tu
   steelmani il contratto col mio 3-pass loop (proposta → steelman first-principles →
   voce senior bug-bounty) prima di procedere.
2. FASE 1 — GATE RED deterministico (esegui tu i test: devono fallire per la ragione
   giusta) → committa i test RED → IMPLEMENTER (Haiku, effort low) fa passare i test
   seguendo il contratto → GATE GREEN deterministico (suite completa + probe 28/28);
   se rosso, a Haiku torna l'output grezzo del runner, non un giudizio.
3. FASE 2 — review: 2× Haiku in parallelo con lenti diverse (correttezza vs regressione)
   che provano a REFUTARE il diff vs contratto; solo sui contesi un JUDGE Sonnet 5
   (effort medium) che legge solo diff+contratto+obiezioni.
4. ESCALATION LADDER — Haiku fallisce GREEN 2 volte → cluster a Sonnet; Sonnet fallisce
   2 volte → contratto difettoso → torna a Opus. Mai loop aperti.
5. FASE 3 — tu solo: applica i diff in sequenza, suite finale sul merge cumulativo,
   spunta ☑ nel tracker ATP, aggiorna docs/codebase-map/ per i file toccati,
   `graphify update .`, commit per cluster (niente push).

Regole: i test-gate li scrive solo Opus, mai Haiku; i gate RED/GREEN li esegui tu
deterministicamente, non fidarti dei report dei subagent; l'intelligenza si paga solo nei
punti di decisione. Al termine dei 3 cluster fermati e mostrami il report prima dei LOW.
```

---

## Stato al handoff (2026-07-17)

- **Branch:** `fix/rimanenze-residuals-2026-07-07` — HEAD `c585325`, **niente push**.
- **Gate verdi:** suite `npm test` → **129/129** · probe `node tests/probe_audit.mjs` → **28/28**.
- **Chiusi in questo lotto (loop v2):**
  - `241e89c` — 7 test RED dei contratti (autore: architect Opus)
  - `6c66446` — C1: F1 (`_stoppedByCircuit`), F2 (`_activeJobsMutex` dedicato), F3 (swState serializzato), F5
  - `ffb4ab5` — C3: LC-1 + LC-4 (lazy consumer + `configureSystemMonitor`/`configureStatistics`)
  - `7d3b4ae` — C2: BR-1 (SSOT `formatExcelTextCsv` + guard `isValidPhone`), E1, E3, E5
  - `c585325` — tracker ATP aggiornato (☑ + nota chiusure)
- **Aperti:** 9 MEDIUM (X1, X2, LC-2, LC-3, BR-2, BR-3, AS-1, AS-2 — dettagli azionabili in `Review ATP 2026-07-17.md` §Dettaglio MEDIUM) · 12 LOW · riconciliazione **E2** (body `rimanenze.md` §5.1 stale rispetto alla sua tabella — solo doc).
- Working tree: restano untracked/modificati non correlati (`.gitignore`, `.nwave/`, `CLAUDE.md`, `Review bug.md`) — non toccarli senza motivo.

## Lezioni operative (incidenti reali di questo lotto — leggere prima di FASE 1)

1. **Worktree Workflow su base stale.** I worktree creati da `isolation: 'worktree'` sono partiti da `f07d397`, 13 commit dietro HEAD: il primo C2 ricreava `lib/enrichmentMerge.js`/`lib/exportSanitize.js` sopra i fix F8. **Prima di fidarti di un diff da worktree: `git worktree list` e verifica il commit base.** Se stale: ri-dispatcha l'implementer direttamente sul tree principale (un agent alla volta) — così è stato chiuso C2.
2. **Refuter "solo-diff" → falsi positivi.** I test RED committati PRIMA dei worktree non appaiono nel diff: il panel ha refutato C1 per "test mancanti". L'orchestrator deve poter overrulare le obiezioni con evidenza propria (i gate deterministici valgono più del verdetto del judge).
3. **Runner col vero JobQueue → `process.exit` esplicito.** L'istanza reale lascia handle vivi (AutoScaler): a esito verde il process si appende. Convenzione per i nuovi test dei contratti: chiudere con `process.exit(failed > 0 ? 1 : 0);`. Attento anche a `| tail` che bufferizza: un test appeso sembra "muto".
4. **`timeout` non esiste su macOS** — watchdog con `(cmd & P=$!; (sleep N; kill $P) & …)`.
5. **graphify non è nel PATH delle shell non-interattive:** usare `~/.local/bin/graphify update .`.
6. **Criteri grep dei contratti:** possono colpire i commenti (es. commento che documenta la rimozione dell'eager match del grep "assenza eager") — verificare la sostanza sul codice prima di bocciare.
7. **I contratti FASE 0 di questo lotto** erano in scratchpad di sessione (perso): la nuova sessione rigenera i propri contratti in FASE 0 — è il design, non un problema.

## Riferimenti

- Tracker autoritativo: `Review ATP 2026-07-17.md` (master table con ☑/☐, dettagli MEDIUM/LOW azionabili, sezione "Refutato/solido" da NON riaprire).
- Regole di progetto: ogni fix aggiorna `docs/codebase-map/` per i file produzione toccati; graphify update a fine lavoro; risposte in italiano, identificatori in inglese.
- Memoria persistente aggiornata: `project_atp_review_2026-07-17` (stato + lezioni).

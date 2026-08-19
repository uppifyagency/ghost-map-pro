# Piano di risoluzione — 12 finding SERI (ATOMIC_DATAFLOW_MAP §3)

Metodo: classic TDD sul difetto — RED test che dimostra il bug → fix minimo → suite verde → commit.
Un finding alla volta, subagent indipendente per step, ordine minimize-entropy (§6 della mappa).
Baseline: 138/138 (2026-08-18).

| Step | Finding | Descrizione breve | Stato |
|---|---|---|---|
| 1 | S3 | Bridge: risposte errore SW (`init_pending`, `rejected`) trattate come consegna → business perso dalla coda durevole | ✅ fd44375 |
| 2 | S4 | Bridge: race cross-tab sulla coda localStorage (riscrittura tab A cancella append tab B) | ✅ 3d263fb |
| 3 | S7 | JobQueue: job in retry-backoff vive solo in closure `setTimeout` → eviction SW = job perso | ✅ 4e95049 |
| 4 | S8 | Skip `circuit_open` contato come successo → business mai arricchito nella run | ✅ 74f3b42 |
| 5 | S5 | `_openDatabase` senza `onblocked`/`onversionchange` → init appesa per sempre | ✅ ccc539c |
| 6 | S6 | TOCTOU su `startEmailScraping` → doppio start = job duplicati | ✅ b90c4bf |
| 7 | S2 | `gmp:detail:request` non ricontrolla il feature-flag → pagina può pilotare fetch autenticate | ✅ e5da52b |
| 8 | S1 | Change-detection `JSON.stringify` dell'intero accumulatore ogni 4s sul main thread | ✅ d689040 |
| 9 | S9 | SessionPool teatro: sessione creata mai consumata/marcata | ✅ 666fc34 (rimosso l'uso teatrale; wiring reale esv2 intatto) |
| 10 | S10 | `CaptchaDetector.checkForCaptcha` mai invocato → "unusual traffic" = 0 risultati senza segnale | ✅ f00d3d8 (cablato su celle 0-risultati) |
| 11 | S11 | failed-modal carica l'intero DB due volte, sendMessage raw senza timeout | ✅ 5639ec4 |
| 12 | S12 | Export API divergente da export UI (13 vs 57 colonne, no filtro raggio, no BOM) | ✅ aab00de |

Legenda: ⬜ da fare · 🔴 RED scritto · ✅ fixato+verde+commit

## Esito fase 1 (2026-08-18)
Tutti i 12 SERI risolti in 12 commit (fd44375..aab00de), un subagent indipendente per step,
RED→GREEN a ogni passo. Suite: 150/150. Pushati su private main (3eebff5) e sync mirror
pubblica (ghostmap 8961ad5, PII gate 0 hit).
Residui noti: smoke live manuale consigliato (S2, S5-onblocked, S10 marker, S11 render, S1 jank);
grafo graphify non aggiornato (CLI assente su questa macchina).

# Fase 2 — Findings MEDI (17), raggruppati per file/tema

| Step | Finding | Descrizione breve | Stato |
|---|---|---|---|
| 13 | M1 | Reset kill-switch detail-fetcher inesistente dal lato ISOLATED (wifi flap = enrichment morto fino a reload) | ✅ a716518 (half-open 120s) |
| 14 | M2+M3+M4+M5 | maps-state-watcher: `fallbackRecoveries` mai spedito; 2 commenti bugiardi (interceptor, reviewSnippet path); poll morto dopo 5 min | ✅ 0662cdc |
| 15 | M6+M7+M8 | observer: R-DETAIL-FETCH senza retry + marker permanente; filtro `gmp:detail:response` incoerente; telemetria selettori doppio conteggio | ✅ c94f91b |
| 16 | M9+M10 | SW: `update_settings` si auto-annulla (clamp riapplicato dai raw); `update_config` risponde undefined | ✅ 774e281 |
| 17 | M11 | Refcount keepalive in-memory: post-eviction il primo stop cancella l'alarm del flusso concorrente | ✅ fed8051 |
| 18 | M12+M13 | JobQueue: nessuna dedup canonicalUrl; recovery ri-esegue job già completati | ✅ 1bd714f |
| 19a | R1 | Remediation review avversariale: M1 probe leak (HIGH) + commento bugiardo df:474-477 | ✅ 72125de |
| 19b | R2 | Remediation: M11-F1 backoff invisibile al keepalive (HIGH) + M11-F2 resume non ri-arma keepalive + update_config clamp | ✅ ce175dd |
| 19c | R3 | Remediation: M2 drift senza consumer + contatori gonfiati; M5 residui (dead re-arm, parse gate); M6 retry irraggiungibile + 5xx permanenti; commenti stale | ✅ 10d8982 |
| 19 | M14-bis | RISCOPATO (M14 refutato): job ROBOTS_TXT_DISALLOWED contati come SUCCESSI (throw prima del try → mai nel catch recordResult) | ✅ a87a041 (marker robots_disallowed, breaker neutro, draft map cancellato) |
| 20 | M15 | Cella crashata = completata con 0 risultati, non entra in `cellsNotSearched` | ✅ b5dd67c |
| 21 | M16 | Run-state UI non ripristinato alla riapertura sidepanel durante run attivo | ✅ cb5e9b0 |
| 22 | M17 | Troncamento silenzioso broadcast >64KB; spacing utente in [5, 6.9) alzato in silenzio a 6.9 (wording corretto post-review); `currentBatch` salta indietro; refresh fantasma post-area-search | ✅ ef7e9d2 |
| 23 | Census | Codice morto §5 (sidepanel-reset.js, parseXssiJson, case orfani…) + 2 commenti bugiardi residui | ✅ a8bebfd (-387 righe; 13 handler API tenuti+annotati) |
| 24 | NEW-1 | Settings orfani: `loadSettings` legge `userSettings` ma la UI persiste `ghostMapSettings` → settaggi persi a ogni riavvio SW (scoperto in M9) | ✅ deee93c |
| 25 | R5 | Residui peer-review 2026-08-19: cooldown starvation flag-off (observer); partial-disallow mislabel (esv2); respawn TURBO/auto-resume/race startup keepalive (F5/F6/F8); doc-debt header watcher + anchor df; NIT AutoScaler-robots/RetryFailed-robots/final-flush telemetria | ✅ 7052fec |

| 26 | R6 | Regressione introdotta dal fix S4: `_appendPendingBusiness` scriveva solo DOPO il grant del lock e tutti i chiamanti sono fire-and-forget → tab ucciso mentre un altro tab tiene il lock perdeva il business (pre-S4 era già su disco) | ✅ scrittura sincrona + reconcile sotto lock; `run-r6-append-sync-durability-node.mjs` (12 check) |

| 27 | S10-bis | Breaker CAPTCHA inarrivabile: `reportSuccess()` (creazione finestre riuscita) azzerava lo stesso contatore su cui S10 accumulava gli hit CAPTCHA → con `parallelTabs ≤ 2` la soglia 3 non era raggiungibile nemmeno al 100% di celle bloccate | ✅ contatore `consecutiveCaptchaHits` separato + reset solo su celle con risultati; `run-s10bis-captcha-evidence-sticky-node.mjs` (11 check) |

## Esito fase 2 (2026-08-19)
Tutti i 17 MEDI chiusi (M14 refutato → riscopato come M14-bis), più: remediation review
avversariale R1-R5 (2 HIGH su M1/M11 chiusi con RED-on-revert verificato dai revisori
originali), NEW-1, census codice morto (-387 righe). Suite finale: 166/166, probe 28/28.
Commit fase 2: a716518..a8bebfd. Decisione prodotto aperta: 13 handler API/console
(elenco nel report census, annotati @deprecated/@api-surface) — tenere o rimuovere.
Restano dalle review precedenti: forensic #12 (UI selettori finti) e #13 (robots bypass
tab-fallback), decisioni prodotto dell'utente. Smoke live manuale consigliato sull'intera wave.

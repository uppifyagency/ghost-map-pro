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

## Esito (2026-08-18)
Tutti i 12 SERI risolti in 12 commit (fd44375..aab00de), un subagent indipendente per step,
RED→GREEN a ogni passo. Suite finale: 150/150 (138 baseline + 12 nuovi runner). Non pushati.
Residui noti: smoke live manuale consigliato (S2, S5-onblocked, S10 marker, S11 render, S1 jank);
grafo graphify non aggiornato (CLI assente su questa macchina); MEDI M1-M17 aperti.

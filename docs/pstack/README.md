# Ghost Map Pro · pstack

Estensione MV3 9.13.0 · main `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5` · 12 dicembre 2026

[24 percorsi utente](../../.cursor/skills/verify-ghost-map/features/README.md) · [Inventario](INVENTORY.md) · [Percorsi → sorgenti → modelli](TRACE.md) · [Statechart con diagrammi e tracce numerate](STATECHART.md) · [Esplora i sei controesempi](percorsi.html)

**Sei anomalie riprodotte**. Prima di fidarsi di una campagna conclusa, controllare che l’area sia stata coperta e che non rimangano lavori in attesa. Se due contesti lanciano la ricerca contemporaneamente, entrambi possono iniziare. Dopo una sospensione, la ricerca dei siti può ripartire da sola. Altri due casi riguardano il comando Reset in scheda e la sincronizzazione Opportuni.

## Come leggere la mappa

Pstack Codex 0.15.51, schema create-verification-skill e riferimenti Benny per la vista operatore, statechart per i diagrammi. L’inventario associa 56 controlli con ID letterale, 60 rami dello switch principale e 11 CLI ICP alle schede. Le schede includono anche ingressi senza ID e interazioni dinamiche. La mappa descrive percorsi da provare. Non tutti i percorsi sono stati eseguiti. La revisione indipendente con lo stesso modello ha verificato la mappa e i primi cinque modelli, segnalando tra l’altro i due casi poi approfonditi in Reset e Outcome.

## Come comunicano i modelli

```mermaid
flowchart TD
  UI[Discover · Extract · Export] -->|Monitor| D[Discovery]
  UI -->|Ricerca geografica| A[Area]
  A -->|Lotti| O[Outcome]
  O -->|Motivo finale| UI
  A -->|Scrittura batch| S[(Store)]
  D -->|Scheda e dettagli| S
  UI -->|Import URL| S
  S -->|Siti mancanti| E[Extraction]
  S -->|Candidati email| Q[Queue]
  E -->|Sito e dati estratti| S
  Q -->|Tentativo| E
  E -->|Esito o retry| Q
  S -->|Snapshot| Y[Sync]
  S -->|Query| API[Api]
  S -->|CSV e Markdown| UI
  C[Campaign] -->|Unità territoriali| A
  C -->|Passaggio finale| Q
  UI -->|CSV| C
  R[Reset] --> S
  R --> Q
  L[Lifecycle] -.-> A
  L -.-> Q
```

La figura di insieme descrive le dipendenze. I dodici modelli sono verificati separatamente. I numeri si sommano a **1.302 stati e 2.893 passi**, con **42 invarianti** e 12 controlli di deadlock. Sei invarianti risultano violati. Nessun deadlock strutturale nelle configurazioni analizzate. I terminali validi possono restare nello stesso stato. Questa analisi non garantisce terminazione, correttezza dell’intero prodotto o assenza di altri difetti. Le viste aggregano i passaggi interni indicati nei rapporti. Le specifiche, i limiti e i percorsi minimi sono accessibili per modello.

| Modello e limiti | Stati | Passi | Verdetto | Dettagli |
|---|---:|---:|---|---|
| [Percorso utente](formal/Pipeline/README.md) | 118 | 391 | Nessuna violazione | [TLA+](formal/Pipeline/Pipeline.tla) · [TLC](formal/Pipeline/report.md) · [Mermaid](formal/Pipeline/chart.mmd) |
| [Ciclo del worker](formal/Lifecycle/README.md) | 34 | 124 | Nessuna violazione | [TLA+](formal/Lifecycle/Lifecycle.tla) · [TLC](formal/Lifecycle/report.md) · [Mermaid](formal/Lifecycle/chart.mmd) |
| [Schede e dettagli](formal/Discovery/README.md) | 289 | 906 | Nessuna violazione | [TLA+](formal/Discovery/Discovery.tla) · [TLC](formal/Discovery/report.md) · [Mermaid](formal/Discovery/chart.mmd) |
| [Avvio e griglia](formal/Area/README.md) | 268 | 465 | [SingleLoop](formal/Area/replay.txt) | [TLA+](formal/Area/Area.tla) · [TLC](formal/Area/report.md) · [Mermaid](formal/Area/chart.mmd) |
| [Esito della ricerca](formal/Outcome/README.md) | 176 | 296 | [HonestOutcome](formal/Outcome/replay.txt) | [TLA+](formal/Outcome/Outcome.tla) · [TLC](formal/Outcome/report.md) · [Mermaid](formal/Outcome/chart.mmd) |
| [Persistenza](formal/Store/README.md) | 28 | 53 | Nessuna violazione | [TLA+](formal/Store/Store.tla) · [TLC](formal/Store/report.md) · [Mermaid](formal/Store/chart.mmd) |
| [Recupero siti](formal/Extraction/README.md) | 41 | 73 | [PauseSurvivesWake](formal/Extraction/replay.txt) | [TLA+](formal/Extraction/Extraction.tla) · [TLC](formal/Extraction/report.md) · [Mermaid](formal/Extraction/chart.mmd) |
| [Coda email](formal/Queue/README.md) | 86 | 211 | [NoPrematureFinish](formal/Queue/replay.txt) | [TLA+](formal/Queue/Queue.tla) · [TLC](formal/Queue/report.md) · [Mermaid](formal/Queue/chart.mmd) |
| [Reset](formal/Reset/README.md) | 28 | 39 | [TruthfulToast](formal/Reset/replay.txt) | [TLA+](formal/Reset/Reset.tla) · [TLC](formal/Reset/report.md) · [Mermaid](formal/Reset/chart.mmd) |
| [Opportuni](formal/Sync/README.md) | 16 | 20 | [EnabledHonored](formal/Sync/replay.txt) | [TLA+](formal/Sync/Sync.tla) · [TLC](formal/Sync/report.md) · [Mermaid](formal/Sync/chart.mmd) |
| [API ed export](formal/Api/README.md) | 141 | 192 | Nessuna violazione | [TLA+](formal/Api/Api.tla) · [TLC](formal/Api/report.md) · [Mermaid](formal/Api/chart.mmd) |
| [Campagne](formal/Campaign/README.md) | 77 | 123 | Nessuna violazione | [TLA+](formal/Campaign/Campaign.tla) · [TLC](formal/Campaign/report.md) · [Mermaid](formal/Campaign/chart.mmd) |

## Difetti e riproduzione

| Regola | Trigger e conseguenza | Prova |
|---|---|---|
| SingleLoop | Due avvii attraversano il controllo prima della geocodifica. Entrambi rispondono started e partono due cicli. | [4 passi](formal/Area/report.md) · [Node](formal/Area/replay.mjs), geocoder e DB simulati. Nessuna prova del doppio clic nello stesso pannello. |
| HonestOutcome | Otto lotti senza schede causano uno stop no_results. La finestra annuncia comunque il completamento. | [9 passi](formal/Outcome/report.md) · [Node](formal/Outcome/replay.mjs), funzioni reali e DOM simulato. |
| PauseSurvivesWake | La pausa è persistita. Al risveglio il modulo azzera il flag e apre una scheda. | [4 passi](formal/Extraction/report.md) · [Node](formal/Extraction/replay.mjs), worker ricreato e dipendenze simulate. |
| NoPrematureFinish | Stop durante il salvataggio del retry. Il pannello annuncia successo con backoff a 1. Dopo il timer torna un job pendente. | [5 passi](formal/Queue/report.md) · [Node](formal/Queue/replay.mjs), coda reale e trasporto simulato. |
| TruthfulToast | Con il pannello aperto in una scheda il comando è respinto ma la UI annuncia il reset. Due record sopravvivono al reload. | [3 passi](formal/Reset/report.md) · [Chrome](evidence/reset.json), profilo temporaneo. Il pannello nativo resta da verificare. |
| EnabledHonored | Il pannello salva abilitazione e token, ma la configurazione letta dal servizio rimane disabilitata. | [5 passi](formal/Sync/report.md) · [Chrome](evidence/sync.json), token fittizio, nessuna consegna esterna. |

## Ripetizione dalla radice

Con Node 22.23.0, Python 3, patch, mise e la skill pstack installata. Se la skill è altrove impostare PSTACK_STATECHART al suo eseguibile. Ogni esecuzione scrive in una nuova directory temporanea e non sostituisce le prove registrate. Il comando esegue statechart con la specifica, la configurazione e la vista di ogni cartella. Versione TLC registrata 2.19, jar 1.7.4.

```sh
python3 docs/pstack/inventory.py | diff -u docs/pstack/INVENTORY.md -
python3 docs/pstack/check.py
python3 docs/pstack/check.py --negative
node docs/pstack/formal/Area/replay.mjs
node docs/pstack/formal/Outcome/replay.mjs
node docs/pstack/formal/Queue/replay.mjs
node docs/pstack/formal/Extraction/replay.mjs
```

[Verifica ordinaria](evidence/check.txt) con exit 1 per violazioni. [Controlli negativi](evidence/negative.txt) con exit 0 perché tutti i dodici modelli alterati hanno rilevato la violazione aggiuntiva prevista. Per leggere la variante aprire mutation.json (testo originale, sostituzione, regola), negative.patch o la seconda configurazione della cartella. Sono perturbazioni sintetiche, una per modello. Nessuna modifica al prodotto. Area e Outcome usano asserzioni di regressione e restituiscono 1 in presenza del difetto. Queue ed Extraction verificano di averlo riprodotto e restituiscono 0.

Seguire la [skill locale](../../.cursor/skills/verify-ghost-map/SKILL.md) per impostare E2E_CHROME e lanciare tre processi distinti.

```sh
node .cursor/skills/verify-ghost-map/smoke.mjs
node .cursor/skills/verify-ghost-map/smoke.mjs --sync-replay
node .cursor/skills/verify-ghost-map/smoke.mjs --reset-replay
```

[Smoke](evidence/smoke.json) positivo in Chrome for Testing 131.0.6778.204. Pannello come scheda, stima area, import di tre URL per due siti, due record riletti da IndexedDB dopo reload, qualità al 30%, CSV di due righe, assenza di email Markdown e apertura dei modali. I due comandi aggiuntivi escono con 1 sui difetti sopra. [Piano ICP](evidence/campaign.txt) limitato a Rimini T1, nove unità previste senza esecuzione. Nessuna sessione Maps live, invio di dati o interrogazione VIES.

[Suite Node](evidence/node.txt) con 170 runner superati su 174. I quattro errori ENOENT si spiegano con due fixture escluse dal repository per dati personali. Ricevute [W2](evidence/run-w2-order-online-creditcards-node.mjs.txt), [fallback](evidence/run-watcher-index-fallback-node.mjs.txt), [watcher](evidence/run-watcher-replay-node.mjs.txt) e [dettaglio](evidence/run-detail-fetcher-replay-node.mjs.txt). Restano prove non eseguite su quei dati. Il [rapporto della ricerca indipendente](../bug-hunt/README.md) evolve separatamente.

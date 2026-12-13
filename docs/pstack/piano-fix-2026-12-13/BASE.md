# Ripristino e verifica pstack del 13 dicembre 2026

Obiettivo raggiunto per il ripristino. Il codice tracciato coincide con `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Tutti i 46 file del diff corrispondevano alla patch esaminata. Ho messo da parte la patch e i sei file creati dal tentativo precedente. Nessun reset globale del repository, cambio di ramo o intervento sui database. Il piano, le prove precedenti e la configurazione locale restano fuori dall'indice Git.

[Apri il piano](PIANO.md) · [Registro delle decisioni](decisions.tsv) · [Checklist](TODO.md)

## Esiti della base

Una sessione locale con Node 22.22.1, Chrome for Testing 131 e pstack 0.15.51. Sono conteggi di esiti. Non sono misure di velocità.

| Prova | Risultato osservato |
|---|---|
| [TLC ordinario](evidenze/tlc.txt) | 12 modelli eseguiti. Sei hanno una violazione ciascuno. Uscita complessiva 1. |
| [Mutazioni](evidenze/negative.txt) | 12 su 12 rilevate con la regola attesa. Uscita del verificatore 0. |
| [Confronto con i report precedenti](evidenze/modelli.sha256) | Inventario, 12 report e 12 diagrammi rigenerati identici byte per byte. |
| [Smoke Chrome](evidenze/smoke.txt) | Due siti riletti ed esportati. Markdown senza email. Nessun servizio esterno. |
| [Primo giro](evidenze/round1.txt) e [secondo giro](evidenze/round2.txt) | 9 e 6 gruppi diagnostici completati. Le asserzioni storiche confermano i difetti della base. |
| [Node](evidenze/node.txt) | 170 su 174. I quattro errori ENOENT fanno riferimento alle [due fixture private mancanti](evidenze/fixture.txt). |
| [Lint](evidenze/lint.txt) | Nessun errore. Restano 42 avvisi. |
| [Campagna in anteprima](evidenze/campagna.txt) | Nove unità T1 per Rimini. Nessuna ricerca live. |

### Controesempi verificati

| Modello e percorso minimo | Osservazione sul codice |
|---|---|
| [Area, SingleLoop, 4 passi](../formal/Area/report.md) | [Due ingressi](evidenze/Area.txt) prima che termini la geocodifica concorrente. |
| [Outcome, HonestOutcome, 9 passi](../formal/Outcome/report.md) | [Titolo di successo](evidenze/Outcome.txt) dopo otto lotti vuoti. |
| [Queue, NoPrematureFinish, 5 passi](../formal/Queue/report.md) | [Successo durante il retry](evidenze/Queue.txt). Il lavoro torna pendente. |
| [Extraction, PauseSurvivesWake, 4 passi](../formal/Extraction/report.md) | [Una finestra richiesta](evidenze/Extraction.txt) senza Resume. |
| [Reset, TruthfulToast, 3 passi](../formal/Reset/report.md) | [Reset annunciato](evidenze/Reset.txt) con due righe superstiti. È anche BH01. |
| [Sync, EnabledHonored, 5 passi](../formal/Sync/report.md) | [Comando ignorato](evidenze/Sync.txt) con opzione attiva e token sintetico. |

I [diagrammi Mermaid e i passi numerati](../STATECHART.md) restano quelli verificati. Le viste aggregano i passi interni indicati nei singoli report. Non ho aggiunto filtri. I modelli Store e Campaign passano senza rappresentare la collisione fra due chiavi storiche o una cella persa. La coda assume che non arrivino altri candidati. Il piano estende queste ipotesi prima di attribuire valore alla prova dopo i fix.

Il pannello è stato caricato in una scheda dell'estensione. Rimangono da provare il pannello nativo e i servizi reali. Lo smoke Sync prova il controllo dell'opzione. Non dimostra alcuna consegna.

## Scelta del disegno

Ho confrontato [A](evidenze/A.md) e [B](evidenze/B.md). Entrambe separano il CID dalla chiave di scrittura, il lotto dal dispatcher e l'esito del lavoro dalla presenza di un file. Ho scelto B perché protegge prima le scritture tardive e separa persistenza e pannello. Da A ho ripreso la riga JSONL valida senza newline, il recupero del circuito al secondo 62, la ripresa selettiva e la rilettura delle lettere. Ho aggiunto la prova con commit dello scarto ancora pendente.

Il giudice indipendente dello stesso modello ha valutato entrambe le proposte su identità, coda, campagne, dati CLI e isolamento. A ha ottenuto 2, 1, 2, 2, 1. B ha ottenuto 2, 2, 1, 1, 2. A parità di punteggio ha raccomandato B per la sequenza. Nessun confronto con modelli di altri fornitori.

[Esperimento VIES](evidenze/prototipo-vies.txt) su copie esterne e risposte simulate. Con limite uno la base esegue A, B e poi nessuna richiesta. Il retry in ordine di input esegue A tre volte e lascia B nelle lettere. Con precedenza alle nuove identità le chiamate sono A, B, A. La risposta INVALID esclude B. Con due errori persistenti una seconda prova mostra che la sola precedenza ai nuovi produce A, B, A, A. La rotazione per ordine dell'ultimo tentativo registrato produce A, B, A, B. È una prova su un elenco fisso di due identità. Il prototipo non modifica lo scoring.

[Prova mailto](evidenze/mailto.txt) sul modulo originale caricato in un documento dell'estensione. Il link per box.com.example viene abbreviato anche con uno spazio dopo il link. Per alpha-studio.example il testo successivo genera un secondo indirizzo solo senza spazio. Il trasporto è simulato.

## Revisione finale

Il revisore indipendente dello stesso modello ha verificato il rollback e le ricevute. Ha chiesto di controllare nello stesso evento il falso successo, la pausa e il retry, tutti i codici di uscita e la presenza di P23. Il verificatore ora esegue questi controlli. P10 distingue il dry-run dalla ripresa effettiva. Ho confrontato il registro con le azioni della sessione e le prove locali. Non era disponibile un file agent-transcripts separato.

## Ripetizione

Dalla radice con E2E_CHROME impostata. [Istruzioni della suite](../README.md#ripetizione-dalla-radice) per rigenerare anche i modelli, gli smoke e i replay singoli. I due comandi diagnostici seguenti sono specifici per la base ripristinata.

```sh
sh docs/bug-hunt/replay.sh
sh docs/bug-hunt/round2/replay.sh
python3 docs/pstack/piano-fix-2026-12-13/prototipo-vies.py
node docs/pstack/piano-fix-2026-12-13/mailto.mjs
python3 docs/pstack/piano-fix-2026-12-13/verifica.py
```

[verifica.py](verifica.py) controlla le ricevute già raccolte, la base Git e l'assegnazione dei casi nel piano. Non riesegue le suite. [status.txt](evidenze/status.txt) registra i codici di uscita. Per Queue ed Extraction lo zero riproduce il problema. Per Area, Outcome, Sync e Reset lo segnala l'asserzione fallita.

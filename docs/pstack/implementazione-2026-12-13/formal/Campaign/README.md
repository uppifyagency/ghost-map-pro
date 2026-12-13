# P10 e P16. Distinguere il CSV dalla copertura

Il modello obiettivo conserva due insiemi distinti. `covered` rappresenta le unità coperte secondo la prova ricevuta. `done` contiene le unità accettate dal checkpoint. Una cella persa prevale sulla fine della griglia. Un esito nuovo e valido senza celle mancate ammette completamento e saturazione. Il rilancio effettivo riprende solo le unità assenti da `done`.

Per la fase siti, la perdita del canale porta a una nuova lettura. Il rifiuto e le conferme obsolete o assenti lasciano la fase incompleta. Nella fase email la pausa automatica permette il recupero entro il budget. La pausa manuale o la scadenza lasciano un CSV parziale. Un export riuscito vale zero solo con tutte le unità coperte e le fasi confermate. Un CSV parziale vale 3. Un errore di scrittura vale 1. Il valore interno `NoExit` indica che il processo non si è ancora concluso.

[Specifica](Campaign.tla) · [Esito TLC](report.md) · [Diagramma Mermaid](chart.mmd) · [Percorsi dei mutanti](controprove.md)

## Legame con il prodotto

- [R6](../../../../bug-hunt/review-2026-12-13/phase.mjs). Simulare la richiusura del circuito dopo 62 secondi entro cinque minuti. L'export deve attendere la ripresa. Ripetere con Stop manuale e verificare esito parziale.
- [R7](../../../../bug-hunt/review-2026-12-13/coverage.mjs). Fallire l'unica apertura. Attendere codice 3 e unità assente da `done`. Dopo il dry-run eseguire un secondo lancio effettivo. Solo l'unità incompleta deve ripartire.
- [R10](../../../../bug-hunt/review-2026-12-13/phase.mjs). Rifiutare l'avvio siti e restituire inattività. Confermare che il CSV resti parziale. Ripetere con ricevuta di un'altra richiesta e con zero candidati confermato per quella corrente.

Questi replay storici dipendono dalle firme della versione esaminata. Le [ricevute precedenti](../../../../bug-hunt/review-2026-12-13/dopo.txt) motivano le controprove. Un esito del modello da solo non certifica il comportamento del driver aggiornato.

## Limiti

Due unità in ordine fisso, checkpoint atomico, esiti già classificati come correnti o obsoleti. Sono astratti timer, identificativi concreti, accuratezza del ranking, crash a metà scrittura e validità delle risposte di rete. Il modello tratta il cooldown come una fase, senza garantire il tempo di ripresa. La vista aggrega i codici di errore e gli aggiornamenti con la stessa etichetta. Nessuna transizione è filtrata manualmente. Il mutante principale supera il limite grafico di 500 stati. TLC verifica le regole e rappresenta solo i percorsi di violazione.

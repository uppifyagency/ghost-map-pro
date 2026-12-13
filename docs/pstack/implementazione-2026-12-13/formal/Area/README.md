# P09 e P10. Prenotare e chiudere una ricerca

Il modello obiettivo ammette una sola geocodifica prima del primo lotto. Un secondo avvio riceve un rifiuto. Stop invalida la richiesta, protegge la pulizia e libera la prenotazione. Il vecchio centro può arrivare prima o dopo quello nuovo. In entrambi i casi il ciclo resta unico. Un avvio fallito consente un nuovo tentativo.

La griglia ha otto lotti. Dopo il quinto lotto il cursore locale torna a zero e il progresso include i lotti rimossi. Una cella saltata impedisce la conferma della copertura anche quando il cursore arriva alla fine o l'area risulta satura. La chiusura mantiene un proprietario fino al rilascio.

[Specifica](Area.tla) · [Esito TLC](report.md) · [Diagramma Mermaid](chart.mmd) · [Percorsi dei mutanti](controprove.md)

## Legame con il prodotto

La [prova originale](../../../formal/Area/replay.mjs) assume due geocodifiche in attesa. È una prova della base. Dopo P09 il secondo chiamante deve ricevere già il rifiuto. I test nel ramo P09 sono `tests/run-area-search-single-loop-node.mjs` e `tests/e2e/area-search-single-loop-e2e.mjs`. [R7](../../../../bug-hunt/review-2026-12-13/README.md#L63) richiede anche il controllo del checkpoint nel [modello della campagna](../Campaign/README.md).

## Limiti

Una variabile booleana rappresenta una o più celle mancate. Il modello non conta le schede, non misura il tempo e presuppone che il ripristino legga una fotografia coerente. Non prova la disponibilità del geocoder o la terminazione. La vista aggrega lotti, celle e rifiuti a stato invariato. Nessuna transizione è filtrata manualmente.

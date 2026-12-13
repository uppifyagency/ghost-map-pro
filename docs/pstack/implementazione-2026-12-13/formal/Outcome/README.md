# P10. Conservare il motivo della fine

Il modello obiettivo distingue otto lotti vuoti dalla saturazione dopo tre lotti di resa bassa. Un lotto produttivo azzera entrambe le sequenze. Il riepilogo deve mantenere il motivo effettivo, anche quando il ciclo si arresta per assenza di risultati. La ricevuta resta leggibile dopo il reset con il motivo e la presenza di celle mancate.

[Specifica](Outcome.tla) · [Esito TLC](report.md) · [Diagramma Mermaid](chart.mmd) · [Percorsi dei mutanti](controprove.md)

## Legame con il prodotto

La [prova storica](../../../formal/Outcome/replay.mjs) osserva la decisione e il titolo per otto lotti vuoti. Per [R7](../../../../bug-hunt/review-2026-12-13/coverage.mjs) confrontare anche il messaggio finale con lo stato letto dopo la chiusura. Una cella mancata deve impedire il completamento nel [checkpoint](../Campaign/README.md).

## Limiti

I contatori del modello conservano il testimone della soglia raggiunta per controllare le regole originali anche dopo il reset. La ricevuta è astratta. Il modello non esegue il codice del pannello, non simula guasti del supporto persistente e non distingue le cause degli errori. La vista aggrega incrementi e tentativi con la stessa etichetta. Nessuna transizione è filtrata manualmente.

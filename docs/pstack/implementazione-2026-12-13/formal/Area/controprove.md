# Controprove sintetiche

Base delle specifiche `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Una modifica per esecuzione in cartella temporanea. Ogni mutante deve violare almeno la regola indicata nel terzo elemento del file JSON. Gli altri esiti restano visibili nel rapporto.

Dalla radice, eseguire la [suite pstack](../../check-models.py) con `python3 docs/pstack/implementazione-2026-12-13/check-models.py`. Il controllo principale usa `mutation.json`. Le altre prove sostituiscono quel file in una copia isolata.

## [mutation.json](mutation.json)

TLC reached 477 states and 1217 steps. The chart draws 19 states and 34 arrows.
The chart does not draw 428 steps that stay in one chart state.

### SingleLoop breaks
The shortest path has 4 steps:
0. Disponibile
1. avvia: Centro richiesto
2. avvia da un altro contesto: Due richieste ammesse
3. centro trovato: Seconda risposta in arrivo
4. parte il secondo ciclo: Due cicli attivi

### Rules that hold
DisplayedProgress, FullGrid, StopAcknowledged, NoEarlyEmpty, ClosingOwned, StopPreserved, Released, ConfirmedCoverage, NoDeadlock

## [mutation-missed.json](mutation-missed.json)

TLC reached 475 states and 1216 steps. The chart draws 17 states and 35 arrows.
The chart does not draw 420 steps that stay in one chart state.

### ConfirmedCoverage breaks
The shortest path has 11 steps:
0. Disponibile
1. avvia: Centro richiesto
2. centro trovato: Ricerca attiva
3. una cella manca: Ricerca attiva
4. chiudi il lotto: Ricerca attiva
5. conta il lotto: Ricerca attiva
6. apri le schede: Ricerca attiva
7. chiudi il lotto: Ricerca attiva
8. conta il lotto: Ricerca attiva
9. apri le schede: Ricerca attiva
10. soglia raggiunta: Chiusura in corso
11. pubblica e rilascia: Copertura confermata

### Rules that hold
SingleLoop, DisplayedProgress, FullGrid, StopAcknowledged, NoEarlyEmpty, ClosingOwned, StopPreserved, Released, NoDeadlock

## [mutation-offset.json](mutation-offset.json)

TLC reached 475 states and 1216 steps. The chart draws 17 states and 35 arrows.
The chart does not draw 413 steps that stay in one chart state.

### DisplayedProgress breaks
The shortest path has 16 steps:
0. Disponibile
1. avvia: Centro richiesto
2. centro trovato: Ricerca attiva
3. chiudi il lotto: Ricerca attiva
4. conta il lotto: Ricerca attiva
5. apri le schede: Ricerca attiva
6. chiudi il lotto: Ricerca attiva
7. conta il lotto: Ricerca attiva
8. apri le schede: Ricerca attiva
9. chiudi il lotto: Ricerca attiva
10. conta il lotto: Ricerca attiva
11. apri le schede: Ricerca attiva
12. chiudi il lotto: Ricerca attiva
13. conta il lotto: Ricerca attiva
14. apri le schede: Ricerca attiva
15. chiudi il lotto: Ricerca attiva
16. conta il lotto: Ricerca attiva

### Rules that hold
SingleLoop, FullGrid, StopAcknowledged, NoEarlyEmpty, ClosingOwned, StopPreserved, Released, ConfirmedCoverage, NoDeadlock

## [mutation-stale.json](mutation-stale.json)

TLC reached 476 states and 1217 steps. The chart draws 18 states and 34 arrows.
The chart does not draw 428 steps that stay in one chart state.

### SingleLoop breaks
The shortest path has 6 steps:
0. Disponibile
1. avvia: Centro richiesto
2. stop: Pulizia dopo Stop
3. libera la ricerca: Stop confermato
4. avvia una nuova ricerca: Nuovo centro richiesto
5. centro trovato: Nuovo ciclo attivo
6. parte il secondo ciclo: Due cicli attivi

### Rules that hold
DisplayedProgress, FullGrid, StopAcknowledged, NoEarlyEmpty, ClosingOwned, StopPreserved, Released, ConfirmedCoverage, NoDeadlock

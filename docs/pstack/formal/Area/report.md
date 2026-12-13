# Area

TLC reached 268 states and 465 steps. The chart draws 13 states and 25 arrows.
The chart does not draw 122 steps that stay in one chart state.

## SingleLoop breaks
The shortest path has 4 steps:
0. Configurazione
1. avvia: Ricerca del centro
2. avvia da un altro contesto: Due richieste in attesa
3. centro trovato: Primo ciclo partito, seconda richiesta pendente
4. arriva anche il secondo centro: Due cicli sulla stessa griglia

## Rules that hold
DisplayedProgress, FullGrid, StopAcknowledged, NoEarlyEmpty, NoDeadlock

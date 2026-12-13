# Queue

TLC reached 123 states and 282 steps. The chart draws 9 states and 18 arrows.
The chart does not draw 150 steps that stay in one chart state.

## SingleAccounting breaks
The shortest path has 3 steps:
0. Da avviare
1. avvio del lavoro: In corso
2. tempo esaurito: Salvataggio del tentativo
3. risposta tardiva ignorata: Salvataggio del tentativo

## NoPrematureFinish breaks
The shortest path has 5 steps:
0. Da avviare
1. avvio del lavoro: In corso
2. errore: Salvataggio del tentativo
3. premi Stop: Salvataggio del tentativo
4. il ciclo si arresta: Salvataggio del tentativo
5. ultimo lavoro rilasciato con un tentativo in attesa: Completamento prematuro

## Valid breaks
The shortest path has 7 steps:
0. Da avviare
1. avvio del lavoro: In corso
2. tempo esaurito: Salvataggio del tentativo
3. il timer è pronto: Attesa del nuovo tentativo
4. risposta tardiva ignorata: Attesa del nuovo tentativo
5. scade il timer: Da avviare
6. avvio del lavoro: In corso
7. errore: Tentativi esauriti

## Rules that hold
NoDeadlock

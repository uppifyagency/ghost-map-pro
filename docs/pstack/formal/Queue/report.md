# Queue

TLC reached 86 states and 211 steps. The chart draws 9 states and 17 arrows.
The chart does not draw 115 steps that stay in one chart state.

## NoPrematureFinish breaks
The shortest path has 5 steps:
0. Da avviare
1. avvio del lavoro: In corso
2. errore: Salvataggio del tentativo
3. premi Stop: Salvataggio del tentativo
4. il ciclo si arresta: Salvataggio del tentativo
5. ultimo lavoro rilasciato con un tentativo in attesa: Completamento prematuro

## Rules that hold
SingleAccounting, Valid, NoDeadlock

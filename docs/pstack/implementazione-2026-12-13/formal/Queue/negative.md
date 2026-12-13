# Queue

TLC reached 372 states and 1142 steps. The chart draws 21 states and 27 arrows.
The chart does not draw 807 steps that stay in one chart state.

## NoPrematureFinish breaks
The shortest path has 3 steps:
0. Lavori in corso
1. avvio: Lavori in corso
2. risposta valida: Ultima riga da registrare
3. pubblica: Fine con lavoro residuo

## Rules that hold
SingleAccounting, Valid, OneFinish, IdleAfterFinish, ClearWins, RestoreTotal, PartialRetry, NoTargets, NoDeadlock

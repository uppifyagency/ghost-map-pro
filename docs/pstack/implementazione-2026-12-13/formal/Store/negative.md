# Store

TLC reached 61 states and 98 steps. The chart draws 19 states and 20 arrows.
The chart does not draw 47 steps that stay in one chart state.

## SurvivorSafe breaks
The shortest path has 3 steps:
0. Due chiavi storiche
1. inizi il lavoro: Risposta per A in attesa
2. elimini A: Rimane B
3. arriva la risposta: Scrittura sulla superstite

## ValidResult breaks
The shortest path has 3 steps:
0. Due chiavi storiche
1. inizi il lavoro: Risposta per A in attesa
2. elimini A: Rimane B
3. arriva la risposta: Scrittura sulla superstite

## Rules that hold
NoOrphan, QuotaSeparate, NoFalseSave, SameCid, SeparateCid, BothFields, Ambiguity, OnlyMatch, ChangedSite, NoStaleWrite, NoLostResult, NoDeadlock

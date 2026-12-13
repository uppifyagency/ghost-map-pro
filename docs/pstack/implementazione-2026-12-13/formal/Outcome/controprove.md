# Controprove sintetiche

Base delle specifiche `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Una modifica per esecuzione in cartella temporanea. Ogni mutante deve violare almeno la regola indicata nel terzo elemento del file JSON. Gli altri esiti restano visibili nel rapporto.

Dalla radice, eseguire la [suite pstack](../../check-models.py) con `python3 docs/pstack/implementazione-2026-12-13/check-models.py`. Il controllo principale usa `mutation.json`. Le altre prove sostituiscono quel file in una copia isolata.

## [mutation.json](mutation.json)

TLC reached 362 states and 626 steps. The chart draws 12 states and 26 arrows.
The chart does not draw 74 steps that stay in one chart state.

### HonestOutcome breaks
The shortest path has 9 steps:
0. Ricerca attiva
1. lotto vuoto: Lotti vuoti
2. lotto vuoto: Lotti vuoti
3. lotto vuoto: Lotti vuoti
4. lotto vuoto: Lotti vuoti
5. lotto vuoto: Lotti vuoti
6. lotto vuoto: Lotti vuoti
7. lotto vuoto: Lotti vuoti
8. lotto vuoto: Otto lotti vuoti
9. mostra il motivo: Titolo errato

### Rules that hold
WaitForEight, NoEmptySaturation, Retained, NoDeadlock

## [mutation-reset.json](mutation-reset.json)

TLC reached 362 states and 626 steps. The chart draws 10 states and 24 arrows.
The chart does not draw 74 steps that stay in one chart state.

### Retained breaks
The shortest path has 3 steps:
0. Ricerca attiva
1. fine ciclo: Griglia terminata
2. mostra il motivo: Riepilogo corretto
3. azzera i dati di lavoro: Esito perso

### Rules that hold
HonestOutcome, WaitForEight, NoEmptySaturation, NoDeadlock

## [mutation-threshold.json](mutation-threshold.json)

TLC reached 320 states and 551 steps. The chart draws 11 states and 26 arrows.
The chart does not draw 60 steps that stay in one chart state.

### WaitForEight breaks
The shortest path has 7 steps:
0. Ricerca attiva
1. lotto vuoto: Lotti vuoti
2. lotto vuoto: Lotti vuoti
3. lotto vuoto: Lotti vuoti
4. lotto vuoto: Lotti vuoti
5. lotto vuoto: Lotti vuoti
6. lotto vuoto: Lotti vuoti
7. lotto vuoto: Otto lotti vuoti

### Rules that hold
HonestOutcome, NoEmptySaturation, Retained, NoDeadlock

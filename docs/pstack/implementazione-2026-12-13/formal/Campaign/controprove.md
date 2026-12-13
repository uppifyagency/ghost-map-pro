# Controprove sintetiche

Base delle specifiche `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Una modifica per esecuzione in cartella temporanea. Ogni mutante deve violare almeno la regola indicata nel terzo elemento del file JSON. Gli altri esiti restano visibili nel rapporto.

Dalla radice, eseguire la [suite pstack](../../check-models.py) con `python3 docs/pstack/implementazione-2026-12-13/check-models.py`. Il controllo principale usa `mutation.json`. Le altre prove sostituiscono quel file in una copia isolata.

## [mutation.json](mutation.json)

TLC reached 581 states, more than the chart budget of 500, so the chart draws only the bug paths: 6 states and 7 arrows.

### OnlyCovered breaks
The shortest path has 3 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Cella mancante
3. aggiorna il checkpoint: Unità saltata senza copertura

### KeepConfirmed breaks
The shortest path has 3 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Cella mancante
3. aggiorna il checkpoint: Unità saltata senza copertura

### HonestCSV breaks
The shortest path has 9 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Cella mancante
5. aggiorna il checkpoint: Unità saltata senza copertura
6. richiedi i siti: Unità saltata senza copertura
7. siti confermati: Unità saltata senza copertura
8. nessun residuo: Unità saltata senza copertura
9. scrivi CSV: CSV completo con lacune

### Rules that hold
Disjoint, Accounted, DefaultTier, DryIsReadOnly, ResumeWork, ExportError, WaitCooldown, NoDeadlock

## [mutation-cooldown.json](mutation-cooldown.json)

TLC reached 500 states and 1395 steps. The chart draws 21 states and 40 arrows.
The chart does not draw 736 steps that stay in one chart state.

### WaitCooldown breaks
The shortest path has 9 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Esito ricevuto
5. aggiorna il checkpoint: Raccolta
6. richiedi i siti: Recupero siti
7. siti confermati: Estrazione email
8. pausa automatica: Ripresa automatica in attesa
9. stop manuale: Ripresa automatica interrotta

### Rules that hold
Disjoint, Accounted, DefaultTier, DryIsReadOnly, OnlyCovered, KeepConfirmed, ResumeWork, HonestCSV, ExportError, NoDeadlock

## [mutation-refusal.json](mutation-refusal.json)

TLC reached 274 states and 751 steps. The chart draws 21 states and 40 arrows.
The chart does not draw 113 steps that stay in one chart state.

### HonestCSV breaks
The shortest path has 8 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Esito ricevuto
5. aggiorna il checkpoint: Raccolta
6. richiedi i siti: Recupero siti
7. avvio respinto: Fase incompleta
8. scrivi CSV: CSV completo senza conferma

### Rules that hold
Disjoint, Accounted, DefaultTier, DryIsReadOnly, OnlyCovered, KeepConfirmed, ResumeWork, ExportError, WaitCooldown, NoDeadlock

## [mutation-relaunch.json](mutation-relaunch.json)

TLC reached 314 states and 824 steps. The chart draws 20 states and 37 arrows.
The chart does not draw 113 steps that stay in one chart state.

### Disjoint breaks
The shortest path has 9 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Esito ricevuto
5. aggiorna il checkpoint: Raccolta
6. richiedi i siti: Recupero siti
7. conferma assente o non valida: Fase incompleta
8. scrivi CSV: CSV parziale
9. riprova solo il lavoro incompleto: Ricalcolo delle unità mancanti

### ResumeWork breaks
The shortest path has 9 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Esito ricevuto
5. aggiorna il checkpoint: Raccolta
6. richiedi i siti: Recupero siti
7. conferma assente o non valida: Fase incompleta
8. scrivi CSV: CSV parziale
9. riprova solo il lavoro incompleto: Ricalcolo delle unità mancanti

### Rules that hold
Accounted, DefaultTier, DryIsReadOnly, OnlyCovered, KeepConfirmed, HonestCSV, ExportError, WaitCooldown, NoDeadlock

## [mutation-stale.json](mutation-stale.json)

TLC reached 274 states and 751 steps. The chart draws 21 states and 40 arrows.
The chart does not draw 113 steps that stay in one chart state.

### HonestCSV breaks
The shortest path has 8 steps:
0. Piano
1. inizia: Raccolta
2. leggi copertura: Esito ricevuto
3. aggiorna il checkpoint: Raccolta
4. leggi copertura: Esito ricevuto
5. aggiorna il checkpoint: Raccolta
6. richiedi i siti: Recupero siti
7. conferma assente o non valida: Fase incompleta
8. scrivi CSV: CSV completo senza conferma

### Rules that hold
Disjoint, Accounted, DefaultTier, DryIsReadOnly, OnlyCovered, KeepConfirmed, ResumeWork, ExportError, WaitCooldown, NoDeadlock

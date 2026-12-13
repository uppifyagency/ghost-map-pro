# Extraction

TLC reached 41 states and 73 steps. The chart draws 19 states and 34 arrows.
The chart does not draw 11 steps that stay in one chart state.

## PauseSurvivesWake breaks
The shortest path has 4 steps:
0. Sito mancante
1. pausa: In pausa
2. worker scaricato: Worker sospeso
3. riavvio del worker: Pausa persa
4. inizia la ricerca: Scheda aperta senza ripresa

## Rules that hold
StopSurvivesWake, NoTabAfterMail, AccuratePatch, NoDeadlock

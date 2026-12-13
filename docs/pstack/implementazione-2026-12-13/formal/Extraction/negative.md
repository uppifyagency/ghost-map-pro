# Extraction

TLC reached 119 states and 241 steps. The chart draws 24 states and 37 arrows.
The chart does not draw 102 steps that stay in one chart state.

## PauseSurvivesWake breaks
The shortest path has 6 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura riuscita: In attesa
3. pausa: In pausa
4. worker scaricato: Worker sospeso
5. riavvio del worker: Pausa persa
6. inizia la ricerca: Scheda aperta senza ripresa

## Rules that hold
StopSurvivesWake, NoTabAfterMail, AccuratePatch, ReleaseOwner, HonestProgress, ExplicitRefusal, OneSummary, HonestSummary, NoDeadlock

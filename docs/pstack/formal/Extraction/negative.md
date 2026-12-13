# Extraction

TLC reached 41 states and 73 steps. The chart draws 18 states and 33 arrows.
The chart does not draw 11 steps that stay in one chart state.

## PauseSurvivesWake breaks
The shortest path has 4 steps:
0. Sito mancante
1. pausa: In pausa
2. worker scaricato: Worker sospeso
3. riavvio del worker: Pausa persa
4. inizia la ricerca: Scheda aperta senza ripresa

## AccuratePatch breaks
The shortest path has 7 steps:
0. Sito mancante
1. inizia la ricerca: Scheda attività
2. salva il sito: Sito disponibile
3. avvia ricerca email: Verifica dominio
4. dominio disponibile: Pagine del sito
5. parser indisponibile o risposta non valida: Analisi diretta
6. email nel testo: Aggiornamento dati
7. salva ricerca vuota: Nessuna email

## Rules that hold
StopSurvivesWake, NoTabAfterMail, NoDeadlock

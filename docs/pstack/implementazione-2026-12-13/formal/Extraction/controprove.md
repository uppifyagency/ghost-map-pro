# Controprove aggiuntive per Extraction

Un guasto per esecuzione. La numerazione segue [le sostituzioni](extra-mutations.json). Ogni variante deve violare la regola indicata. I percorsi sotto provengono dai report TLC dei mutanti e descrivono errori simulati.

## 1. ReleaseOwner

Il mutante viola ReleaseOwner, NoDeadlock.

The shortest path has 2 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura rifiutata: Avvio ancora bloccato

## 2. ExplicitRefusal

Il mutante viola ExplicitRefusal.

The shortest path has 2 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura rifiutata: Rifiuto scambiato per lista vuota

## 3. HonestProgress

Il mutante viola HonestProgress.

The shortest path has 3 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura riuscita: In attesa
3. inizia la ricerca: Progresso anticipato

## 4. AccuratePatch

Il mutante viola AccuratePatch.

The shortest path has 10 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura riuscita: In attesa
3. inizia la ricerca: Scheda attività
4. sito disponibile: Salvataggio sito
5. commit riuscito: Sito salvato
6. avvia ricerca email: Verifica dominio
7. dominio disponibile: Analisi
8. parser indisponibile: Analisi
9. email nel testo: Aggiornamento dati
10. salva ricerca vuota: Email persa

## 5. OneSummary

Il mutante viola OneSummary.

The shortest path has 4 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura rifiutata: Avvio fallito
3. arriva il riepilogo: Avvio fallito
4. arriva il riepilogo: Riepilogo duplicato

## 6. HonestSummary

Il mutante viola HonestSummary.

The shortest path has 5 steps:
0. Disponibile
1. avvia: Avvio
2. scrittura riuscita: In attesa
3. ferma: Arresto richiesto
4. arresto rispettato: Arresto rispettato
5. arriva il riepilogo: Successo dopo Stop

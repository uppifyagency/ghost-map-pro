# Reset

TLC reached 46 states and 62 steps. The chart draws 21 states and 23 arrows.
The chart does not draw 14 steps that stay in one chart state.

## TruthfulToast breaks
The shortest path has 8 steps:
0. Dati presenti
1. confermi il reset: Richiesta inviata
2. il servizio esamina la richiesta: Arresto dei job
3. si ferma la coda: Pulizia archivio
4. si tenta lo svuotamento: Rimozione database
5. si tenta la rimozione: Pulizia preferenze
6. si cancellano le preferenze: Riapertura tentata
7. si valuta il risultato: Pulizia incompleta da comunicare
8. il secondo pannello riceve la notifica: Falso successo nel secondo pannello

## Observer breaks
The shortest path has 8 steps:
0. Dati presenti
1. confermi il reset: Richiesta inviata
2. il servizio esamina la richiesta: Arresto dei job
3. si ferma la coda: Pulizia archivio
4. si tenta lo svuotamento: Rimozione database
5. si tenta la rimozione: Pulizia preferenze
6. si cancellano le preferenze: Riapertura tentata
7. si valuta il risultato: Pulizia incompleta da comunicare
8. il secondo pannello riceve la notifica: Falso successo nel secondo pannello

## Rules that hold
Honest, Partial, Preferences, RejectedIntact, ConfirmedOnly, Direct, NoDeadlock

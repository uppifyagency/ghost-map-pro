# Ripartire da 1d362ad senza ripetere le regressioni

Prima di ogni unità, trasformare il sintomo in un test che fallisce sulla base. Aggiungere la controprova della review, che deve continuare a passare. I replay storici attestano il difetto. Conservare le loro attese originali fuori dai nuovi test.

Avviare in parallelo i percorsi A, B, C e D. Integrare in sequenza le modifiche a `background/index.js`. A2 segue A1. B2 segue B1. E dipende da A2, B2 e C.

## A1. Identità e scritture

IndexedDB mantiene la chiave URL. Solo la scoperta risolve il CID valido in una transazione di lettura e scrittura con indice non univoco. Preferire la chiave esatta. Se più alias storici rendono ambigua la scelta, segnalare conflitto. Restituire la chiave effettiva. Scartare il fallback CID globale che ha prodotto R1.

In Chrome, salvare simultaneamente due slug equivalenti. Attendere una riga con entrambi i campi e due righe con CID distinti. Migrare duplicati v5 senza fonderli. Eliminare A durante un recupero e verificare che B rimanga identica.

## A2. Recupero siti

Aggiornare solo la chiave originale ancora presente, se il sito è vuoto. Le email tardive devono corrispondere anche al sito ancora registrato. Il worker conserva pausa ed esito per richiesta. Verificare che un riavvio in pausa non apra finestre e che Resume riparta. Contare solo tentativi terminati. Dopo errore iniziale, riprovare. Rifiuto e abort devono restare distinguibili da zero candidati.

## B1. Lotto email

Il worker possiede `runId`, candidati residui, contatori e chiusura del produttore. JobQueue espone pendenti, attivi e retry. Salvare lotto e lavori insieme. Emettere fine una volta dopo commit degli scarti, produttore chiuso e coda esaurita.

Fermare al decimo di undici inserimenti. Resume deve completare undici oppure indicare il residuo. Provare backoff, soli esclusi, clear e riavvio senza sessione. Vietare 1/0. Nel retry conservare gli errori delle righe non accodate.

## B2. Pannello

Registrare prima gli eventi. Riconciliare per lotto e revisione col polling. Ritardare lo stato siti durante la riapertura. La fine email deve lasciare Start attivo. Distinguere pausa utente e raffreddamento automatico.

## C. Area

Riservare l'avvio prima della geocodifica. Conservare in sessione motivo e celle mancate dopo reset. Due avvii generano un ciclo. Una finestra fallita lascia una cella mancante.

## D. CLI indipendenti

Separare cache JSONL, VIES e split. Provare append dopo troncamento e ultima riga valida senza newline. Dare precedenza ai mai verificati, poi agli errori meno recenti. Con limite uno, A indisponibile non blocca B invalida. Al secondo giro B deve uscire dalla lista lettere. Segnalare split obsoleti senza svuotarli. Verificare hard link e CSV estranei prima delle scritture.

## E. Campagna

Il driver richiede conferma per fase e attende il raffreddamento entro scadenza. Simulare una ripresa dopo 62 secondi entro cinque minuti. Rispettare Stop manuale. La campagna salva atomicamente il checkpoint. Timeout, rifiuto o celle mancate producono CSV parziale, codice 3 e ripresa selettiva. Controllare anche successo completo con dry-run vuoto.

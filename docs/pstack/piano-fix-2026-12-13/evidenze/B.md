# Ripristinare la fiducia nei dati e negli esiti

Base `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Prima di ogni modifica, trasformare il difetto in un test sul comportamento atteso. Eseguire anche la controprova della review, che può già passare sulla base. Procedere in parallelo su archivio, CLI e area. Coordinare le modifiche a `background/index.js` in ordine A1, A2, Q1, Q2, Q3.

1. **A1. Aggiornamenti tardivi.** IndexedDB decide nella transazione se la chiave fisica esiste ancora, se il sito è ancora vuoto o se corrisponde alla fonte dell’email. Eliminare il fallback dello snapshot dai lavori. BH20 deve lasciare la riga cancellata assente. R1 deve preservare il contatto della superstite con stesso CID. Per BH21 proporre precedenza al sito già salvato.

2. **A2. Identità.** Merge e geografia rifiutano il prefisso di un CID malformato. BH35 deve isolare email e comune. Solo la scoperta risolve un CID valido tramite indice non univoco nella transazione di inserimento. Restituisce la chiave effettiva. Se esistono più candidati senza corrispondenza esatta, segnalare conflitto. BH32 deve unire due inserimenti simultanei conservando i campi complementari. Preservare doppioni storici e sedi distinte. Scartare la ricerca globale per alias.

3. **Q1. Esecuzione email.** Il worker conserva identificativo, totale e candidati residui del lotto. JobQueue governa dispatch, tentativi e limiti. Una sola fine dopo produttore chiuso, scarti registrati, nessun attivo, pendente o retry. BH08/09/17 e R8 richiedono zero lavori esplicito, ripresa di 11 su 11 e nessun successo durante backoff. BH18/19 vincolano picco e intervalli.

4. **Q2. Ripristino.** Salvare insieme contatori e lavori. Dopo clear o riavvio verificare zero recuperi indebiti e 1 su 1. Retry Failed prepara ogni riga separatamente. Se fallisce la seconda, la prima parte e la seconda resta riprovabile. BH07, R5, R9.

5. **Q3. Pannello.** Ascoltare prima della lettura. Applicare solo lo stato più recente del lotto. R4 deve tornare Idle con risposta siti tardiva, senza riattivare una pausa utente.

6. **S1. Siti, dopo A1.** Il modulo conserva la pausa in sessione, libera il blocco se fallisce l’avvio e pubblica l’esito dopo il commit. BH22/23/24 richiedono zero avanzamento con tre risposte sospese, avviso con dieci residui e riavvio possibile.

7. **C1. Area.** Riservare l’avvio prima della geocodifica. Conservare motivo e celle mancate dopo reset. **C2. Campagna, dopo C1, Q3 e S1.** Il driver associa ogni fase alla richiesta e attende il recupero automatico entro scadenza. Timeout, cella persa o avvio rifiutato producono CSV parziale, codice 3 e checkpoint riprovabile. BH11/12, R6/7/10. Scartare l’equivalenza tra inattivo e riuscito.

8. **D1. Cache.** Ogni produttore JSONL separa l’ultima riga prima dell’append. BH13 deve preservare INVALID. VIES privilegia le identità mai interrogate, poi ruota gli errori. R2 con limite uno deve controllare B al secondo lancio.

9. **D2. Split.** La CLI verifica percorsi e identità fisiche prima delle scritture. Segnalare file obsoleti senza svuotarli. BH36 e R3 richiedono avviso e input invariato anche con hard link.

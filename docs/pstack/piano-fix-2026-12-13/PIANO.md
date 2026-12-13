# Ripartire da 1d362ad e correggere i difetti senza ripetere le regressioni

Il primo obiettivo è preservare i contatti e i file esistenti. Il secondo è impedire che il pannello o una campagna dichiarino finito un lavoro incompleto. La base ripristinata ha ancora i difetti originali. Questo documento pianifica gli interventi. Nessuna PR è aperta.

## Ordine e dipendenze

Gli identificativi P01 fino a P23 sono locali. Integrare in ordine numerico. Dopo il via, usare il thread corrente per il coordinamento, riusare o creare un thread T3 dedicato per ciascuna PR e collegarla appena disponibile. Le PR indicate con main possono partire dal ramo principale. Le altre partono dopo le basi elencate. Rileggere la base prima di ogni avvio.

| Percorso | Indipendenti da main | Dipendenze per il lavoro successivo |
|---|---|---|
| Archivio | P01 | P02 dopo P01 |
| CLI dati | P03, P07, P08, P20 | P04 dopo P03. P05 e P06 dopo P04. |
| Ricerca | P09 | P10 dopo P09 |
| Estrazione | | P11 dopo P02. P12 dopo P11. P13 dopo P12. P14 dopo P13. P15 dopo P14 |
| Campagne | | P16 dopo P10, P12 e P15 |
| Pannello e Sync | | P17 dopo P15. P18 dopo P17. P19 dopo P18. P21 dopo P19. P22 dopo P21. P23 dopo P22 |

Il grafo include anche l'ordine dei file condivisi. In `background/index.js` integrare P02, P11, P12, P13, P14, P15, P17, P18, P23 in quest'ordine. In `ui/sidepanel.js` seguire P12, P13, P15, P17, P18, P19, P21, P22. P05 e P06 lavorano su file separati. Eseguire i test di ciascuna unità nella sua base, poi di nuovo sulla versione integrata. I percorsi senza file in comune possono procedere in parallelo.

**Prima del merge** richiedere la revisione dell'operatore per le interazioni modificate in P05, P08, P10, P12, P13, P15, P16, P17, P18, P19, P20, P21 e P22. In P02 la migrazione richiede una prova su copia prima di interessare un archivio esistente. P20 resta opzionale fino alla scelta sul contratto API. P05 e P08 richiedono la conferma della politica di retry e di segnalazione dei file obsoleti.

## Regola per ogni PR

- [ ] Riprodurre il difetto sulla base della PR. Aggiungere in `tests/` un test che fallisce per il motivo atteso. Tenere separata la controprova della review che passa già sulla base. Per una regressione del tentativo ritirato non introdurre il difetto apposta.
- [ ] Limitare il prodotto ai file indicati. Gli altri file ammessi sono i test pertinenti e, quando cambia una transizione, il modello in `docs/pstack/formal/` con la sua vista e il controllo negativo. Aggiornare le assunzioni esplicitamente. Non togliere invarianti per far passare il modello.
- [ ] Eseguire unità, prova sul percorso reale e controllo di costo. Misurare prima sulla base lo stesso input e annotare quantità, errori e lavoro effettivo. Ogni riga Costo indica la sonda e la soglia da rispettare. Per tempi e picchi ripetere almeno cinque volte per versione, alternando le versioni. Conservare mediana e intervallo. Se manca la misura o il rumore impedisce il confronto, lasciare aperto il controllo.
- [ ] Usare profili Chrome temporanei e trasporto simulato per gli errori. Per modifiche al pannello ripetere nel side panel nativo prima di dichiarare verificato il flusso. Per le CLI usare il processo reale, la stessa cartella di ripresa e la rilettura dei file. Nessuna prova invia lettere o contatti.
- [ ] Rilanciare Node, lint, i modelli interessati e le loro mutazioni. Il difetto assegnato deve sparire dal prodotto e dal modello pertinente. Non accettare nuovi errori. Registrare a parte le fixture mancanti e le violazioni non ancora trattate. Richiedere revisione indipendente del diff e delle prove.

Le sezioni indicano i casi dei [due giri](../../bug-hunt/README.md), della [review](../../bug-hunt/review-2026-12-13/README.md) e della [suite pstack](../README.md). Ogni caso ha un responsabile primario. Ripetere le controprove anche nelle unità dipendenti.

## Unità da eseguire

### P01 Scritture tardive · BH20 BH21 R1

- [ ] Base main. Prima della deduplica.
- [ ] File `background/website-extractor.js`, `background/email-scraper-v2.js`, `lib/db.js` solo se necessario.
- [ ] Cambio Aggiornare per chiave fisica esatta nella transazione corrente. Nessun reinserimento da snapshot. Per i siti proporre di riempire solo il vuoto. Per le email scartare risultati di un sito cambiato. Conservare l'inserimento legittimo in scoperta.
- [ ] Unità Trattenere la risposta, eliminare la riga o cambiare il sito. Verificare assenza di scrittura e di annuncio email. Sulla riga intatta salvare il risultato.
- [ ] Prova Chrome con tre aziende. Dopo pulizia e reload restano due. La riga aggiornata conserva sito e telefono. La terza acquisisce il sito. Ripetere con due chiavi dello stesso CID.
- [ ] Costo Contare put IndexedDB. Zero sui due risultati obsoleti, uno sul controllo valido.

### P02 Deduplica all'inserimento · BH32

- [ ] Base P01.
- [ ] File `lib/db.js`, `lib/config.js`, `lib/urlNormalizer.js`, `background/index.js`.
- [ ] Cambio Solo la scoperta risolve un CID valido con indice non univoco nella transazione di inserimento. Preferire la chiave esatta. Con più alias storici ambigui segnalare conflitto. Restituire la chiave effettiva anche all'arricchimento. Vietare lookup globale per CID nei lavori tardivi e nei put completi.
- [ ] Unità Provare CID distinti, URL sintetici, CID assente, slug con spazio o più, inserimenti simultanei, arricchimento anticipato e recupero dalla coda degli errori.
- [ ] Prova Chrome su copia v5 con duplicati e su archivio vuoto. Preservare ogni chiave storica. Due salvataggi simultanei devono produrre una riga completa e una sola conferma di inserimento. Ripetere P01. Se esiste già un profilo v6 di prova, isolarlo e verificare la versione prima dell'apertura.
- [ ] Costo Contare scansioni e put. Al massimo una scansione di migrazione, nessuna scansione completa per salvataggio, nessun put su duplicato senza campi nuovi.

### P03 CID validi nei file · BH35

- [ ] Base main.
- [ ] File `scripts/icp-geo-enrich.mjs`, `scripts/icp-merge-exports.mjs`.
- [ ] Cambio Un solo parser nelle due CLI. Rifiutare i prefissi esadecimali seguiti da suffissi non validi.
- [ ] Unità Provare forme corte, lunghe, separatore codificato, terminatori ammessi e suffisso xyz.
- [ ] Prova Eseguire merge e geografia con cache locale. Alpha e Beta restano distinte. Nessun trasferimento di email o comune. Le due grafie valide si uniscono.
- [ ] Costo Contare le richieste della CLI. Zero per chiave malformata o già risolta.

### P04 Ripresa delle cache · BH13

- [ ] Base P03.
- [ ] File `scripts/icp-site-signals.mjs`, `scripts/icp-geo-enrich.mjs`, `scripts/icp-vies-identity.mjs` e un helper locale di append se condiviso.
- [ ] Cambio Isolare la nuova scrittura da una coda JSONL senza newline. Conservare l'ultima riga valida e ignorare il frammento illeggibile. Una lettura non deve modificare il file.
- [ ] Unità Provare file vuoto, ultima riga integra senza newline, frammento troncato e risposte concorrenti dello stesso produttore.
- [ ] Prova Avviare le tre CLI due volte. Rileggere con il funnel una risposta INVALID subito dopo il frammento. Attesi D e zero lettere.
- [ ] Costo Contare append e richieste. Una risposta nuova per chiave assente. Zero richieste per la stessa risposta conclusiva al rilancio. Nessuna riscrittura integrale per append.

### P05 Turnazione VIES e forma legale · BH37 BH38 R2

- [ ] Base P04. Tenere le due prove separate.
- [ ] File `scripts/icp-vies-identity.mjs`.
- [ ] Cambio Proposta per BH37. Con budget limitato servire le partite mai verificate, poi gli errori dal meno recente, anche a parità di data. Mantenere i verdetti conclusivi. Riconoscere le sigle legali come parole. Lasciare invariata la politica commerciale sugli inconcludenti.
- [ ] Unità Verificare VESPA e VENTO come ASSOC e S.p.A. come SPA. Con due errori persistenti e limite uno controllare che entrambi ottengano nuovi turni.
- [ ] Prova Ripetere VIES, funnel e lettere. A indisponibile, B invalida. Con limite uno attendere A, B, A su tre lanci. B esce dalle lettere al secondo. Se A riceve INVALID al retry, escluderla subito.
- [ ] Costo Misurare le identità distinte richieste per processo. Non superare il limite. Nessuna nuova richiesta per VALID o INVALID già acquisiti.

### P06 Ranking e HTTP · BH14

- [ ] Base P04.
- [ ] File `scripts/icp-site-signals.mjs`, `scripts/icp-cert-funnel.mjs`.
- [ ] Cambio Distinguere risposta negata o temporanea da dominio irraggiungibile anche per cache storiche con stato HTTP. Non cambiare i verdetti VIES negativi.
- [ ] Unità Coprire 403, 429, 503, blocco con 200 e sito misurabile. Esplicitare la politica dei 404 prima di estendere la regola a tutti i 4xx.
- [ ] Prova Eseguire produttore e funnel con risposte simulate e cache storica. I tre temporanei o negati risultano inconcludenti. Un sito valido conserva il punteggio.
- [ ] Costo Contare fetch. Zero chiamate su cache al secondo lancio senza richiesta di retry.

### P07 Indirizzi postali · BH15

- [ ] Base main.
- [ ] File `scripts/icp-mail-list.mjs`.
- [ ] Cambio Mantenere nella chiave tipo di strada, indirizzo, CAP e comune. Normalizzare spazi e punteggiatura.
- [ ] Unità Via e Piazza restano distinte. Due comuni con lo stesso CAP restano distinti.
- [ ] Prova CLI con le quattro righe storiche. Attese tre buste uniche e quattro con deduplica disattivata.
- [ ] Costo Contare chiavi prodotte e righe lette. Al massimo una chiave per riga ammessa, nessuna ricerca su file esterni.

### P08 Province e proprietà dei CSV · BH16 BH36 R3

- [ ] Base main. Ripetere il test del parser condiviso dopo P03.
- [ ] File `scripts/icp-region-filter.mjs`.
- [ ] Cambio Usare il criterio di cella vuota già disponibile. Prima di scrivere verificare identità fisica e conflitti tra input, output e split. Segnalare i file obsoleti con esito distinguibile. Evitare di svuotare un vecchio file basandosi sul nome o sull'intestazione.
- [ ] Unità Confrontare provincia vuota e `=""`. Provare hard link, link simbolico, file estraneo con intestazione identica e conflitto sull'ultimo output.
- [ ] Prova Due esecuzioni nella stessa directory. BO e RN, poi BO e MI. Il nuovo elenco di file utilizzabili comprende solo BO. Avviso esplicito su RN. Confrontare gli hash degli originali prima e dopo ogni conflitto.
- [ ] Costo Contare scritture sulle destinazioni. Zero scritture prima di aver escluso tutti i conflitti. Zero su file estranei o obsoleti.

### P09 Proprietà del ciclo area · SingleLoop

- [ ] Base main.
- [ ] File `background/area-search.js`.
- [ ] Cambio Riservare l'avvio prima di attendere le coordinate. Stop invalida solo la richiesta corrente. Conservare la proprietà durante la chiusura del ciclo.
- [ ] Unità Ritardare il geocoder. Due richieste sovrapposte producono started e already_running. Dopo errore o Stop un nuovo avvio è possibile.
- [ ] Prova Eseguire due messaggi da contesti distinti con geocoder simulato. Rilasciare la prima risposta dopo Stop. Nessun popup tardivo. Adattare la precondizione del vecchio replay che attende due geocodifiche.
- [ ] Costo Contare geocodifiche e ingressi nel primo lotto. Al massimo uno di ciascuno per due richieste concorrenti.

### P10 Esito persistente e checkpoint · HonestOutcome BH11 R7

- [ ] Base P09.
- [ ] File `background/area-search.js`, `ui/area-search-modal.js`, `scripts/icp-area-run.mjs`, `scripts/icp-campaign-run.mjs`.
- [ ] Cambio Associare a ogni avvio ID, motivo terminale e celle mancate. Conservarli dopo il reset dei contatori. Solo un esito confermato con copertura valida può entrare in done. Distinguere saturazione da otto lotti vuoti. Salvare atomicamente il checkpoint. Conservare il CSV parziale con codice 3.
- [ ] Unità Verificare stop, scadenza, abort, no_results e cella persa anche con cursore esaurito. Un esito precedente o mancante non conferma il nuovo lavoro.
- [ ] Prova CLI reale con trasporto simulato. Su una cella fallita, dry-run successivo con una unità da ripetere. Su completamento valido, zero da ripetere. Il pannello segnala otto lotti vuoti senza annunciare successo.
- [ ] Costo Dopo il dry-run eseguire un secondo lancio effettivo su fixture e contare gli avvii. Zero per le unità coperte, uno per ciascuna incompleta. Nessuna scansione DB aggiuntiva per poll.

### P11 Limiti effettivi della coda · BH18 BH19

- [ ] Base P02.
- [ ] File `background/index.js`, `background/jobQueue.js`, `lib/AutoScaler.js` se la configurazione esistente è insufficiente.
- [ ] Cambio Applicare il massimo allo scaler all'avvio e al salvataggio. Rispettare l'intervallo configurato tra partenze senza ritardare la notifica di fine. Conservare la possibilità di interrompere l'attesa.
- [ ] Unità Trattenere il sesto lavoro dopo cinque successi. Il settimo attende con limite uno. Cambiare il massimo e provarlo dopo riavvio.
- [ ] Prova Impostare due richieste al minuto nel pannello. Usare tre siti simulati indipendenti. Verificare anche la risposta a Stop e un lavoro singolo senza attesa finale.
- [ ] Costo Misurare i lavori simultanei e gli istanti di dispatch con orologio controllato e jitter spento. Picco massimo uno, intervalli di 30 secondi. Su orologio reale separare jitter e ritardi del sistema.

### P12 Ricerca siti · BH22 BH23 BH24 PauseSurvivesWake

- [ ] Base P11 e garanzie di P01.
- [ ] File `background/website-extractor.js`, `background/index.js`, `ui/sidepanel.js`.
- [ ] Cambio Il modulo siti conserva identificativo ed esito del lotto. Proteggere la prima scrittura col rilascio del blocco. Una pausa sopravvive al risveglio. Avanzare dopo l'esito di ogni tentativo. Un unico riepilogo anche dopo il timeout del canale.
- [ ] Unità Simulare rifiuto della prima scrittura, nuovo avvio, zero candidati, arresto per errori e recupero dopo eviction. Verificare pausa e Resume distinti.
- [ ] Prova Trattenere tre risposte con progressione iniziale zero su tre. Con 25 candidati e 15 fallimenti segnalare dieci residui. Alla riapertura mostrare Resume e non aprire finestre fino al clic.
- [ ] Costo Contare finestre e notifiche. Zero aperture in pausa, un solo riepilogo visibile per lotto, nessun secondo pool sul doppio avvio.

### P13 Fine del lotto email · BH08 BH09 BH17 R8 NoPrematureFinish

- [ ] Base P12.
- [ ] File `background/index.js`, `background/jobQueue.js`, `background/emailStartDecision.js`, `background/email-scraper-v2.js`, `ui/sidepanel.js`.
- [ ] Cambio Il worker possiede identificativo, totale, esiti, residui e chiusura del produttore. La coda espone pendenti, attivi e retry. Una fine richiede produttore chiuso, scarti registrati, nessun lavoro residuo e nessuna pausa. Un avvio senza obiettivi termina esplicitamente. Filtrare host esatti e sottodomini.
- [ ] Unità Fermare l'ammissione al decimo lavoro su undici. Resume deve riprendere l'undicesimo o dichiararlo residuo. Con un sito valido e uno escluso trattenere il commit dello scarto. Vietare fine prima del rilascio. Ripetere durante backoff.
- [ ] Prova Chrome con x.com escluso, box.com.example ammesso e risposte simulate. Verificare uno su uno, email effettivamente persistita, ritorno a Idle e un solo evento. Ripetere in presenza di fallimenti permanenti. Usare qui un indirizzo semplice e separato dal testo. Il caso mailto con dominio intermedio è assegnato a P23.
- [ ] Costo Contare eventi terminali e battiti dopo la fine. Un evento, zero battiti successivi e zero chiamate su esclusi. Evitare di aggiungere richieste di polling.

### P14 Persistenza e cancellazione · BH07 R9

- [ ] Base P13.
- [ ] File `background/index.js`, `background/jobQueue.js`.
- [ ] Cambio Salvare insieme contesto del lotto e lavori persistibili. Separare le sessioni con un identificativo. Ricostruire il totale dei soli residui se manca la sessione. Confermare clear dopo avere invalidato copie locali e registro attivi. Non cambiare la politica email di riavvio senza decisione esplicita.
- [ ] Unità Simulare salvataggio pendente durante clear, sessione persa, ripristino di un vecchio snapshot, reset e reimport della stessa chiave.
- [ ] Prova Ripartire da un profilo temporaneo con un job salvato. Attesi uno su uno e un solo risultato. Dopo clear riaprire lo stesso profilo e reimportare la chiave. Nessun vecchio lavoro.
- [ ] Costo Contare job ripristinati e chiamate. Una per lavoro residuo valido, zero dopo clear. Misurare i byte dello snapshot allo stesso numero di lavori. Vietare duplicazione integrale dell'elenco.

### P15 Ripresa e riallineamento del pannello · R4 R5

- [ ] Base P14.
- [ ] File `background/index.js`, `background/jobQueue.js`, `ui/sidepanel.js`, `ui/failed-modal.js`.
- [ ] Cambio Ascoltare prima delle letture. Ignorare le risposte più vecchie dell'ultimo evento rilevante. Riconciliare la coda con il polling esistente. Solo Resume libera la pausa. Per Retry Failed gestire l'esito per riga ed evitare flag azzerati senza lavoro.
- [ ] Unità Ritardare lo stato siti oltre la fine email. Provare anche il contrario. Fallire la seconda preparazione di Retry e controllare che le righe già preparate partano, le altre restino riprovabili e il riepilogo sia parziale.
- [ ] Prova Due pannelli in Chrome. Riaprire in corsa, rilasciare la risposta email e poi quella siti. Start disponibile e stato Idle. Riaprire durante Stop senza riattivare il lavoro. Retry su due schede con errore sulla seconda.
- [ ] Costo Contare avvii e messaggi. Zero avvii alla riapertura, nessun secondo timer di polling e al massimo un job per riga riprovata.

### P16 Conferma delle fasi ICP · BH12 R6 R10

- [ ] Base P10, P12, P15.
- [ ] File `scripts/icp-area-run.mjs`, `scripts/icp-campaign-run.mjs`.
- [ ] Cambio Usare l'esito della richiesta corrente. Separare rifiuto, timeout del canale, stato sconosciuto, zero candidati, Stop utente e raffreddamento automatico. Attendere il recupero entro il budget. Verificare pendenti e retry prima di dichiarare completo il CSV.
- [ ] Unità Simulare circuit_open iniziale, pausa utente, risposta error seguita da inattività senza esito, e una vecchia conferma. Una fase non provata resta parziale.
- [ ] Prova CLI con orologio simulato. Il circuito si richiude dopo 62 secondi entro cinque minuti. L'export deve attendere e completare. Sul rifiuto immediato conservare CSV, codice 3 e checkpoint parziale. Un successivo dry-run non ripete le aree già riuscite.
- [ ] Costo Contare partenze e poll. Nessun secondo avvio durante il raffreddamento. Nessuna attesa oltre il budget più un intervallo di polling e il tempo di risposta del canale.

### P17 Reset e pulizia · BH01 BH02 BH06 BH10 TruthfulToast

- [ ] Base P15.
- [ ] File `background/index.js`, `ui/sidepanel.js`, `ui/storage-modal.js`.
- [ ] Cambio Azzerare il pannello dopo conferma esplicita. Mostrare il parziale anche agli altri pannelli. Ripristinare la lista vuota. Rendere visibili gli errori di cancellazione selettiva. Mantenere i controlli sul mittente.
- [ ] Unità Provare successo, rifiuto, risposta assente e parziale. Su due cancellazioni fallirne una sia a sette sia a trenta giorni.
- [ ] Prova Reset in scheda rifiutato con due righe intatte al reload. In pannello nativo provare il successo su un profilo sintetico. Aprire See All dopo il reset e verificare che la vecchia email sia assente.
- [ ] Costo Contare richieste distruttive e mutazioni. Una richiesta per conferma, zero eliminazioni al rifiuto, un solo riepilogo per pannello.

### P18 Import e attività · BH03 BH04 BH05

- [ ] Base P17.
- [ ] File `background/index.js`, `ui/sidepanel.js`.
- [ ] Cambio Separare salvate, duplicate e fallite. Mantenere l'anteprima riprovabile dopo errore. Verificare l'host e le intestazioni intere. Leggere il payload effettivo della scoperta.
- [ ] Unità Provare salvataggi zero e parziali, quota, duplicati e payload con sito. Conservare il filtro sui sottodomini reali delle piattaforme.
- [ ] Prova Importare website-lab.example, curl.example, plain.example e google.com.example. Ripetere dopo rimozione della quota. Verificare attività Signal con sito, righe uniche al reload e nel CSV.
- [ ] Costo Contare scritture confermate per URL. Nessun secondo inserimento al retry e nessuna scrittura su annullamento.

### P19 Esportazioni coerenti · BH27 BH28 BH29 BH30 BH31 BH33

- [ ] Base P18.
- [ ] File `ui/sidepanel.js`, `ui/failed-modal.js`, `background/data-exporter.js`.
- [ ] Cambio Aggiornare qualità e anteprima insieme. Distinguere nessun errore registrato da errore di lettura. Usare il motivo di scarto reale. Omettere il link Maps sintetico. Preservare lo zero numerico delle recensioni.
- [ ] Unità Verificare valori assenti, zero e 17, escaping CSV, URL importato, CID valido e skipped_invalid_url.
- [ ] Prova Export aperto durante il secondo inserimento. Attesi 65% e due righe. Simulare errore durante Export Failed. Nessun CSV vuoto presentato come successo. Confrontare le 57 colonne UI e API.
- [ ] Costo Contare letture e file. Nessuna lettura aggiuntiva per il calcolo qualità. Zero download su errore e un file su richiesta riuscita.

### P20 Contratto hasEmail · BH34

- [ ] Base main. Verifica finale insieme a P19. Applicare solo dopo la scelta del contratto.
- [ ] File `lib/ExportAPI.js`, `docs/EXPORT_API.md`.
- [ ] Cambio Proposta per gli export. Filtrare sulla presenza di almeno un indirizzo esportabile prima della paginazione. Verificare gli utilizzatori della query grezza prima di variare la semantica pubblica.
- [ ] Unità Indirizzo valido, scartato e assente. I due filtri devono creare insiemi complementari e riempire la prima pagina.
- [ ] Prova Usare API interna in Chrome. Sulla fixture del secondo giro aspettarsi una riga positiva e due negative. Verificare JSON, CSV e Markdown.
- [ ] Costo Contare letture DB rispetto alla stessa query sulla base. Nessuna scansione aggiuntiva per filtro e nessuna richiesta per riga.

### P21 Preferenze generali · BH25 BH26

- [ ] Base P19 e P11.
- [ ] File `ui/sidepanel.html`, `ui/sidepanel.js`.
- [ ] Cambio Ricaricare le preferenze salvate alla riapertura. Validare prima della persistenza e verificare la risposta del worker. Allineare i limiti senza modificare silenziosamente la frequenza effettiva dei profili.
- [ ] Unità Annullare la modifica da uno a quattro. Salvare solo il timeout. Verificare che il massimo resti uno. Rifiutare otto come massimo e testare preferenze legacy.
- [ ] Prova Chrome dopo reload. Confrontare valore a schermo, storage e massimo effettivo. Sul profilo nuovo esplicitare la differenza tra 12 mostrati e 50 teorici derivati da 1200 ms prima di decidere il default.
- [ ] Costo Contare scritture. Zero per Cancel e input non valido. Una scrittura delle preferenze generali per salvataggio valido.

### P22 Sincronizzazione manuale · EnabledHonored

- [ ] Base P21.
- [ ] File `lib/opportuni-auth.js`, `ui/sidepanel.js`.
- [ ] Cambio Leggere insieme consenso locale, destinazione e token correnti al clic. Evitare che una finestra obsoleta ripristini un consenso revocato. Nessun invio automatico. Confermare esplicitamente la destinazione autorizzata.
- [ ] Unità Verificare spento, token mancante, revoca in altra finestra, errore di rete e payload senza contatti. Distinguere richiesta tentata da consegna riuscita.
- [ ] Prova Chrome con risposta intercettata e credenziali sintetiche. Osservare una richiesta solo dopo consenso, nessuna dopo revoca. Un fallimento di rete non equivale a Sync OK.
- [ ] Costo Contare chiamate alla destinazione simulata. Zero senza consenso o token, una al clic valido. Nessun tentativo in background.

### P23 Controllo aggiuntivo degli indirizzi mailto

- [ ] Base P22. Difetto [riprodotto sul parser originale](evidenze/mailto.txt).
- [ ] File `offscreen/parser.js`, `background/index.js`. Nessun cambiamento grafico previsto.
- [ ] Cambio Proteggere i confini dell'indirizzo esplicito rispetto al testo adiacente, mantenendo i filtri di validità e i due parser coerenti.
- [ ] Unità Verificare il dominio completo con com intermedio e il paragrafo successivo senza spazio. Ripetere con indirizzo bloccato.
- [ ] Prova Eseguire il flusso di due siti sintetici con Stop e Resume e il fallback diretto. Attesi due indirizzi esatti in DB, esportazione e un solo riepilogo. La prova iniziale isola il parser offscreen. Il flusso completo resta da verificare dopo P13.
- [ ] Costo Contare richieste e letture del documento. Nessun fetch aggiuntivo e nessun secondo parsing integrale.

## Adeguamenti ai modelli

- [ ] P01 e P02. In Store modellare due chiavi storiche, una cancellazione tra lettura e risposta e una scoperta concorrente. Una patch sulla chiave eliminata lascia invariato il contatto superstite.
- [ ] P09 e P10. In Area e Outcome distinguere prenotazione, rilascio, celle fallite e stato terminale leggibile dopo reset. In Campaign una cella persa vieta done.
- [ ] P12. In Extraction distinguere pausa e ripresa esplicita, rifiuto iniziale e fallimento della prima scrittura.
- [ ] P13, P14 e P15. In Queue includere ammissione ancora aperta, commit degli scarti, contatori dopo ripristino e pannello riaperto. La fine richiede tutti gli esiti e avviene una sola volta.
- [ ] P16. In Campaign distinguere pausa manuale, ripresa automatica, CSV scritto ed esito parziale. Provare una conferma riferita al lotto sbagliato.
- [ ] P17 e P22. In Reset e Sync confrontare il messaggio visibile con l'esito reale e il consenso attuale. I controlli negativi devono ancora scoprire ogni violazione mirata.

## Prima della consegna di ciascun gruppo

- [ ] Rileggere i risultati dei processi e gli artefatti. Confrontarli con [la fotografia iniziale](BASE.md). I replay diagnostici originali fissano il difetto, quindi non impiegarli senza adattare le attese nei nuovi test.
- [ ] Verificare le controprove dei [dieci rilievi](../../bug-hunt/review-2026-12-13/README.md). Non applicare in blocco la patch ritirata. Non riscrivere archivi o checkpoint degli utenti.
- [ ] Registrare stato reale, limiti e controlli aperti. Collegare ogni PR al suo thread. Nessuna pubblicazione o fusione è implicita nel piano.

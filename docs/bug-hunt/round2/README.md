# Secondo giro · Ghost Map Pro 9.13.0

Base main `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. Estensione e script originali. Dati sintetici, rete esterna bloccata. Numerazione da BH17, esclusi i sei casi pstack e i quindici scenari aggiuntivi del [primo giro](../README.md).

**19 difetti riprodotti** su questo checkout. Quattro ad alta gravità, dieci medi e cinque bassi. Altri tre comportamenti sono riproducibili ma il contratto è ambiguo. BH21 riguarda la precedenza fra fonti, BH34 la definizione di presenza email e BH37 la validità delle verifiche inconcludenti. Sono fuori dal totale. Le gravità stimano l'effetto possibile, senza misure della frequenza nel prodotto in uso.

## Handoff e priorità

| Priorità | Evidenza | Controllo da mantenere |
|---|---|---|
| BH20 · cancellazione | Dopo la pulizia si passa da 3 righe a 2 e di nuovo a 3 al rilascio del recupero | Rilettura IDB dopo il completamento e dopo reload |
| BH32 · duplicazione | Due rappresentazioni del nome per lo stesso CID si separano in DB | Confrontare chiavi DB, CSV e merge con il controllo di una sede distinta |
| BH35 · associazione errata | Il CID malformato fa ereditare ad Alpha l'email di Beta | Confrontare anche il comune ricavato da cache senza richieste |
| BH18 · parallelismo | Il massimo scelto a 1 sale a 2 dopo cinque successi | Misurare i lavori realmente simultanei dopo la fase iniziale |

Prima di usare una lista per lettere controllare anche BH36–BH38. Le prove hanno scritto esclusivamente liste sintetiche. Nessuna spedizione.

## Riproduzione

Dalla radice del checkout con Node 22.22.1, puppeteer-core già presente e Chrome for Testing 131.0.6778.204. Il [runner](replay.sh) usa il [supporto Chrome](chrome.mjs) con profilo temporaneo, proxy locale chiuso e risoluzione esterna disabilitata. Pannello aperto come documento dell'estensione, azioni DOM. Le prove non certificano la superficie laterale nativa. Nessuna visita a siti, né interrogazioni reali di Maps o VIES. Le risposte costruite e i guasti indotti sono indicati per caso. I runner stampano le osservazioni e verificano il comportamento attuale, quindi exit 0 indica la riproduzione del caso.

```sh
export E2E_CHROME="$HOME/.cache/puppeteer/chrome/mac_arm-131.0.6778.204/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
sh docs/bug-hunt/round2/replay.sh
sh docs/bug-hunt/round2/targeted.sh
```

[Seconda esecuzione integrale](receipts/recheck.log) con 6 replay terminati a zero. [Controlli del progetto](targeted.sh) con [20 esiti positivi](receipts/targeted.txt), comprese le 11 suite ICP aggregate. Per un singolo gruppo usare `node docs/bug-hunt/round2/websites.mjs` sostituendo il nome con quello collegato nella sezione. Le ricevute non contengono credenziali o dati di persone. Non è stata rieseguita l'intera baseline con le fixture private mancanti.

## Coda email e preferenze · F09, F15, F19

[Replay Node](queue.mjs) · [Ricevuta](receipts/queue.jsonl). JobQueue e AutoScaler reali, timer ordinari, funzioni del background estratte dal checkout. Storage Chrome, telemetria, trasporto e lavori simulati. Il test non misura traffico HTTP.

### BH17 · Media · Il completamento ordinario non invia la fine
**Trigger** — Un solo job tipizzato riesce mentre il ciclo attende il prossimo turno. **Atteso** — Un evento di fine e arresto del battito. **Osservato** — Un successo, avanzamento 1, zero job attivi, pendenti o in attesa, ciclo terminato, zero eventi di fine, nessun rilascio dal callback e un nuovo battito dopo l'inattività. [jobQueue.js](../../../background/jobQueue.js#L708) 708, 792–814, 865–873, 1121–1135. Al rilascio isProcessing è ancora vero. Al risveglio il ciclo salta il ramo di fine perché la coda è già vuota. [index.js](../../../background/index.js#L741) 741–748 e 3062–3073. Il consumatore perde il segnale e resta un timer inutile. La UI può compensare a 100% ([sidepanel.js](../../../ui/sidepanel.js#L864) 864–878). Nessuna prova che l'allarme resti attivo indefinitamente. Caso natural, distinto da Stop durante retry e da BH09 che riguarda il contenuto del messaggio quando arriva.

### BH18 · Alta · Il massimo di un lavoro parallelo sale a due
**Trigger** — Impostare Max Concurrent Requests a 1 e lasciare riuscire cinque lavori, poi trattenere i due successivi. **Atteso** — Il settimo aspetta la conclusione del sesto. **Osservato** — Partono entrambi, con maxConcurrent=1 e desiredConcurrency=2. L'operatore perde il controllo del parallelismo. [sidepanel.html](../../../ui/sidepanel.html#L629) 629–634, [index.js](../../../background/index.js#L1217) 435–446 e 1217–1235, [AutoScaler.js](../../../lib/AutoScaler.js#L198) 198–204, 237–249, 327–337, [jobQueue.js](../../../background/jobQueue.js#L764) 764–769, 957 e 1121–1125. Il valore iniziale cambia, il tetto rimane 5. Caso maxConcurrent, cinque esiti positivi senza sovraccarico. Verificato sui lavori contemporanei, nessuna misura dei singoli fetch interni.

### BH19 · Media · Il ritardo non rispetta le frequenze basse
**Trigger** — Due richieste al minuto, un lavoro alla volta, tre lavori brevi indipendenti. **Atteso** — Intervalli distribuiti intorno ai 30 s configurati. **Osservato** — Il valore applicato è 30000 ms, ma le partenze sono a circa 0, 5 e 10 s. [index.js](../../../background/index.js#L1239) 1239–1250, [jobQueue.js](../../../background/jobQueue.js#L644) 644–656 e 865–868. Il limite fisso di 5000 ms taglia anche le attese richieste dalla configurazione. Il carico può superare quello scelto. Caso rate, senza attese per dominio o altri colli di bottiglia. Non è una stima del throughput totale. A profilo vuoto il modulo parte inoltre da 1200 ms ([config.js](../../../lib/config.js#L72) 72–76), mentre il modulo grafico propone 12/min ([sidepanel.js](../../../ui/sidepanel.js#L1544) 1544–1548).

## Recupero dei siti · F08, F17

[Replay Chrome](websites.mjs) · [Ricevuta](receipts/websites.jsonl). Modulo originale caricato in una seconda pagina dell'estensione, con risposte sintetiche trattenute. Nel primo test ricerca dei candidati, transazioni IDB, comando di pulizia dal pannello e reload sono reali. Nel secondo sono simulati anche i 25 candidati. Gli avvisi Unknown action derivano dal contesto aggiuntivo della prova e sono esclusi dal conteggio.

### BH20 · Alta · La riga cancellata ricompare dopo il recupero del sito
**Trigger** — Iniziare il recupero di una riga di 35 giorni senza sito, eliminarla con la pulizia oltre 30 giorni e poi rilasciare la risposta positiva. **Atteso** — Resta eliminata. **Osservato** — Dialogo “Deleted 1 old businesses”, due superstiti verificati, poi tre righe al reload con Delete ripristinata e sito valorizzato. [website-extractor.js](../../../background/website-extractor.js#L292) 210 e 292–298 passa lo snapshot come fallback. [db.js](../../../lib/db.js#L1282) 1282–1286 e 1307–1315 lo reinserisce quando manca la riga. Dati rimossi tornano disponibili. Il caso richiede un completamento tardivo positivo, senza coda email, DLQ o riavvio.

### BH21 · Media · Contratto da chiarire · Un sito presente viene sovrascritto dal recupero avviato prima
**Trigger** — Durante la stessa attesa arriva una scheda duplicata che riempie il sito mancante e aggiunge il telefono. **Atteso** — Conservare il sito già acquisito o segnalare conflitto. **Osservato** — new.example è verificato prima del rilascio, old.example dopo il reload. Il telefono resta. [index.js](../../../background/index.js#L1721) 1721–1728 riempie i vuoti. [website-extractor.js](../../../background/website-extractor.js#L297) 295–298 invia invece una patch fissa e [db.js](../../../lib/db.js#L1299) 1299–1307 la applica anche a un sito ormai presente. Concorrenza riprodotta, ordine di accuratezza dei due siti sconosciuto. Il problema è la sostituzione senza riconciliazione in una funzione destinata ai soli siti mancanti.

### BH22 · Bassa · Progresso al 100% prima dei risultati
**Trigger** — Tre ricerche simultanee mantenute in attesa. **Atteso** — Distinguere le schede avviate da quelle completate. **Osservato** — Evento 3/3, percentuale DOM 100%, tre risposte ancora sospese, servizio attivo e zero siti scritti. [website-extractor.js](../../../background/website-extractor.js#L277) 277–292 incrementa al prelievo, [sidepanel.js](../../../ui/sidepanel.js#L1830) 1830–1840 lo trasforma in percentuale. Può indurre a interrompere prima della scrittura. Misurato il contenuto del DOM, senza asserire la visibilità della barra nel pannello nativo o un falso evento di fine.

### BH23 · Media · Interruzione per errori seguita da messaggio di successo
**Trigger** — 25 candidati, ogni ricerca solleva un errore simulato. **Atteso** — Avviso finale di interruzione con falliti e rimanenti. **Osservato** — 15 tentativi, 15 errori, 10 mai iniziati. Arriva il segnale Aborted ma poi il toast verde “Website extraction complete: 0 found” e Activity +0. [website-extractor.js](../../../background/website-extractor.js#L328) 328–342 e 357–366, [sidepanel.js](../../../ui/sidepanel.js#L1843) 1843–1864 e 617–632. Il riepilogo nasconde l'incompletezza. Simulato il fallimento, nessuna misura della sua frequenza reale.

### BH24 · Media · Dopo un errore iniziale l'estrazione risulta occupata a vuoto
[Replay Chrome](startup.mjs) · [Ricevuta](receipts/startup.jsonl). Con zero candidati, il controllo iniziale termina bene. Rifiutare una sola volta la prima scrittura dello stato in storage.session, poi riprovare con storage funzionante. Atteso un avvio come quello iniziale. Il primo tentativo torna error, il secondo already_running benché get_website_extraction_status riporti isRunning=false. Il pulsante rimane disabilitato su Extracting. [website-extractor.js](../../../background/website-extractor.js#L176) 176–180 blocca gli altri avvii. La scrittura a 201–206 precede il try a 208, quindi in caso di rigetto non si arriva al finally 371–377. [sidepanel.js](../../../ui/sidepanel.js#L610) 610–613 aspetta una fine che non arriverà. Guasto iniettato nel worker del profilo temporaneo, effetto limitato alla vita del modulo.

## Pannello e file degli insuccessi · F02, F11, F12, F15

[Replay Chrome](panel.mjs) · [Ricevuta](receipts/panel.jsonl). Ogni modalità apre un profilo distinto. Gli argomenti singoli sono settings, quality e failed.

### BH25 · Media · Cancel conserva modifiche che un salvataggio successivo applica
**settings.** Salvare parallelismo 1. Modificarlo a 4, annullare, riaprire, cambiare solo il timeout da 30 a 45 e salvare. Atteso parallelismo 1. Alla riapertura il campo mostra 4 e lo storage ha ancora 1. Dopo il solo cambio di timeout sia il valore persistito sia quello effettivo diventano 4. [sidepanel.js](../../../ui/sidepanel.js#L409) 409–411, 1529–1535 e 1566–1577. Cancel nasconde il modulo e il salvataggio successivo riscrive tutti i campi. La persistenza involontaria richiede il secondo salvataggio prima del reload.

### BH26 · Bassa · Preferenza non valida confermata e riproposta
**settings.** Digitare 8 in Max Concurrent Requests e salvare. Atteso blocco o visualizzazione del massimo effettivo 5. Dopo reload il controllo è invalido, mostra 8, lo storage vale 8, il servizio applica 5. [sidepanel.html](../../../ui/sidepanel.html#L633) 633 e [sidepanel.js](../../../ui/sidepanel.js#L1551) 1551–1554 e 1569–1580 non verificano la validità. [index.js](../../../background/index.js#L1217) 1217–1235 applica il limite. Il servizio non esegue otto lavori, il problema è il valore mostrato e confermato.

### BH27 · Media · Qualità ferma al 30% con anteprima già al 65%
**quality.** Aprire Export con una riga dotata solo di sito, aggiungerne una con sito, telefono ed email senza uscire. Atteso 40×½ + 30×1 + 30×½ = 65%. Dopo l'aggiornamento dell'anteprima e un altro intervallo di polling, 2 righe, 2 siti, 1 telefono e 1 email ma indicatore 30%, Needs Improvement. Uscendo e rientrando torna 65%, Good Quality. [sidepanel.js](../../../ui/sidepanel.js#L452) 452–455 aggiorna entrambe le viste, 1053–1056 solo l'anteprima, 1133–1165 calcola l'indice. Dato visualizzato obsoleto, nessuna perdita nei file.

### BH28 · Bassa · Stato di successo prima di qualsiasi tentativo
**quality.** Aprire Failed su una sola scheda con sito ancora da elaborare. Atteso elenco vuoto con indicazione neutra. get_stats conferma pending=1 e scraped=0, mentre il pannello dichiara “all scraping successful!”. [failed-modal.js](../../../ui/failed-modal.js#L175) 175–182 e 319–325 confonde zero fallimenti e lavoro concluso. Il numero di fallimenti è corretto. Rischio di interpretare una coda ancora da avviare come conclusa.

### BH29 · Bassa · Collegamento Maps non valido nelle righe importate
**failed.** Importare un URL e simulare in DB un tentativo senza indirizzi. Atteso solo il collegamento al sito, in assenza di una scheda Maps. Il pulsante Open in Google Maps punta a `https://import://one.example/…` con hostname import. Il sito ha href corretto e la riga di controllo con CID punta a Maps. [index.js](../../../background/index.js#L1649) 1649 genera una chiave sintetica, [failed-modal.js](../../../ui/failed-modal.js#L350) 350–352 e 562–576 la tratta come URL web. Ispezionati solo gli attributi nel DOM, nessuna navigazione.

### BH30 · Media · Il CSV Failed dichiara un tentativo mai effettuato
**failed.** Usare il marcatore prodotto da [businessUpdates.js](../../../lib/businessUpdates.js#L245) 245–250 su una riga esclusa e scaricare il file degli insuccessi. Atteso un motivo di esclusione. Export principale skipped_invalid_url, CSV Failed “Scraped but no email found”. [failed-modal.js](../../../ui/failed-modal.js#L472) 472–493 si basa su emailScraped e sull'email vuota. La lista diagnostica comprende intenzionalmente anche le righe non riprovabili. La causa inesatta nel file può falsare l'analisi dei tentativi. Nessuna richiesta al sito.

### BH31 · Media · Errore di lettura scambiato per elenco vuoto
**failed.** Visualizzare due insuccessi e simulare un errore delle transazioni in lettura durante il nuovo recupero per Export Failed. Atteso avviso di errore o riprova. Servizio status=error, l'elenco resta a 2 ma compare “No failed businesses to export”. [index.js](../../../background/index.js#L1438) 1438–1446 include un array vuoto nella risposta di errore. [failed-modal.js](../../../ui/failed-modal.js#L456) 456–466 ignora error, a differenza di 164–172. Nessun file emesso da quel tentativo. Riprodotto con un errore indotto nel worker.

## Identità, DB e API · F04, F13, F20, F21

[Replay Chrome](data.mjs) · [Ricevuta](receipts/data.jsonl). Messaggi interni dell'estensione con chiave del solo profilo temporaneo, mai stampata o conservata. Nessun endpoint esterno.

### BH32 · Alta · Lo stesso CID produce due aziende cambiando la grafia del nome nell'URL
**same-place.** Salvare Studio+Alpha e Studio%20Alpha con lo stesso CID. Attesa una sola azienda coerente con il merge ICP. Entrambe risultano saved. La variante lunga !1s con lo stesso slug è invece duplicate. Aggiungendo una sede di controllo con altro CID si ottengono tre record in DB e CSV, ma due nel merge ICP. [urlNormalizer.js](../../../lib/urlNormalizer.js#L81) 81–87 mantiene il nome originale anche quando trova il CID, [index.js](../../../background/index.js#L1697) 1697–1705 cerca l'intera chiave. [icp-merge-exports.mjs](../../../scripts/icp-merge-exports.mjs#L29) 29–33 assume che il CID basti già in DB e a 77–83, 135–139 usa solo quello. Possibili conteggi gonfiati e dati divisi fra due chiavi. Provato con URL sintetici e messaggi business_found, nessuna stima della frequenza su Maps.

### BH33 · Bassa · Zero recensioni diventa una cella vuota
**zero.** Salvare reviews numerico pari a zero. Atteso 0 distinguibile da “dato assente”. Confermato 0 in IndexedDB e JSON, cella vuota sia nel CSV del servizio sia in quello API. Il controllo con 17 resta 17. [observer.js](../../../content/gmb/observer.js#L1513) 1513–1525 ammette il conteggio da stato, [rangeGuards.js](../../../lib/rangeGuards.js#L15) 15 accetta 0. [data-exporter.js](../../../background/data-exporter.js#L415) 415 usa un fallback che elimina zero. Effetto limitato alla serializzazione, distinto da reviewCount escluso per progetto.

### BH34 · Media · Contratto da chiarire · hasEmail seleziona righe senza email esportabile
**email-filter.** Tre record con email conservata, email scartata dal pulitore e campo assente. Se hasEmail descrive il file in uscita, il filtro positivo dovrebbe produrre una sola riga. Osservati due record in JSON e CSV con hasEmail=true, uno dei quali ha campo vuoto e stato no_email. Con false esce solo il record privo del valore grezzo. Markdown restituisce un solo indirizzo distinto. [ExportAPI.js](../../../lib/ExportAPI.js#L294) 294–299 applica la presenza grezza prima di 606, 681 e 785–790. [exportSanitize.js](../../../lib/exportSanitize.js#L62) 62 rimuove il valore sintetico a@two.example. Riprodotta la divergenza su una riga già presente in DB, senza affermare che il parser corrente la produca. [Il contratto](../../../docs/EXPORT_API.md#L92) dice “email presence” senza precisare lo stadio. Escluso dai difetti certi.

## ICP e qualità dei dati · F23, F24

[Replay delle CLI](icp.mjs) · [Ricevuta](receipts/icp.jsonl). Ogni comando è eseguito sui file in una directory temporanea, con fetch sostituito prima dell'avvio e conteggio delle chiamate. Il test di geografia usa solo la cache. I nomi e gli identificativi sono fittizi.

### BH35 · Alta · Un CID malformato si fonde con quello di un'altra azienda
**broken-cid.** Due file con CID `0x1:0x2` e `0x1:0x2xyz`. Atteso che il secondo non sia utilizzato come chiave, come previsto per una riga senza CID valido. Il merge produce una sola riga con nome Alpha ed email di Beta. La CLI geografica assegna a Beta anche il comune presente in cache per Alpha. [icp-merge-exports.mjs](../../../scripts/icp-merge-exports.mjs#L77) 77–83 e 135–141, [icp-geo-enrich.mjs](../../../scripts/icp-geo-enrich.mjs#L168) 168–174 e 411–419 accettano il prefisso esadecimale. [urlNormalizer.js](../../../lib/urlNormalizer.js#L78) 78–80 richiede invece un delimitatore. Il log segnala un conflitto di titolo, ma il file unisce comunque i contatti. Riguarda file esterni o danneggiati, senza prova che il pannello produca quel suffisso.

### BH36 · Media · Il file di una provincia svuotata resta nella cartella
**old-province.** Eseguire due volte il filtro con la stessa --split-dir. Prima BO e RN, poi BO e MI. Atteso che la cartella rappresenti le province presenti nell'ultimo risultato o segnali esplicitamente i file obsoleti. Il CSV regionale ha solo A, B è negli esclusi e resta anche nel vecchio RN-Rimini.csv. [icp-region-filter.mjs](../../../scripts/icp-region-filter.mjs#L210) 210–211 e 233–239 riscrive solo le province con righe. Chi ricompone l'export dai file separati può reintrodurre una riga esclusa. Serve riutilizzare la directory, il CSV aggregato è corretto.

### BH37 · Alta · Contratto da chiarire · Un errore VIES resta in cache anche al rilancio
**cached-outage.** Simulare MS_UNAVAILABLE per tutti e tre i tentativi e rilanciare con risposta INVALID disponibile. Se il rilancio deve completare le verifiche inconcludenti, ci si aspetta una nuova richiesta. Con la stessa cache ne partono zero. Il verdetto rimane inconclusive, ma due segnali positivi portano comunque a 20 punti, B e una lettera. Con cache nuova si osservano una richiesta, reject_identity, D e zero lettere. [icp-vies-identity.mjs](../../../scripts/icp-vies-identity.mjs#L249) 249–259 e 274–287 esclude ogni chiave già presente, anche in errore. [icp-cert-funnel.mjs](../../../scripts/icp-cert-funnel.mjs#L153) 153–174, 204–211 non sospende lo scoring su inconclusive. La cache è integra, diversamente da BH13. L'effetto è verificato. Il requisito di riconferma fra esecuzioni e la possibilità di includere identità inconcludenti non sono espliciti. Escluso dai difetti certi.

### BH38 · Media · Il suffisso di una parola genera cinque punti e una lettera
**form-suffix.** Due record sintetici identici salvo il nome legale, ASSOCIAZIONE PROVA VESPA o ASSOCIAZIONE PROVA VENTO. Atteso ASSOC in entrambi. Nel primo caso le ultime tre lettere di VESPA bastano per SPA, 20 punti, fascia B e una lettera. Nel controllo ASSOC, 15 punti, C e zero lettere. [icp-vies-identity.mjs](../../../scripts/icp-vies-identity.mjs#L81) 78–89 e 115–120 confronta SPA senza confine iniziale prima di ASSOC. [icp-cert-funnel.mjs](../../../scripts/icp-cert-funnel.mjs#L188) 188–192 e 204–211 attribuisce il bonus e il livello. [icp-mail-list.mjs](../../../scripts/icp-mail-list.mjs#L184) 184–192 seleziona A e B. Provata la classificazione della stringa, nessuna valutazione di aziende reali.

## Incrocio con le review e controlli negativi

- [Review ATP, W2](../../../Review%20ATP%202026-07-17.md#L123). Il merge di dettaglio usa oggi il fallback nullo a [index.js](../../../background/index.js#L1889) 1889–1896. BH20 riguarda un chiamante diverso, il recupero siti. Non dipende dalla DLQ. La riga Control riceve il sito e il telefono della riga Update sopravvive. Per BH21 [enrichmentMerge.js](../../../lib/enrichmentMerge.js#L77) 77 suggerisce di riempire solo i vuoti, ma non stabilisce quale fonte debba prevalere nel recupero concorrente.
- [Forensic, BG-4](../../../docs/forensic-review-2026-06-10/raw/08-adversarial-verification.md#L12). La vecchia ipotesi di una doppia notifica era stata confutata. BH17 misura zero notifiche in un caso distinto. [Forensic #10](../../../docs/forensic-review-2026-06-10/raw/FORENSIC_REPORT_2026-06-10.md#L99) sul parallelismo mai applicato rimane superato. BH18 misura il superamento successivo del massimo.
- [Audit IDX-01](../../../AUDIT_REPORT_2026-06-09.md#L131). Il rifiuto di un avvio realmente concorrente resta coperto dal test di progetto. BH24 parte da un errore prima dell'ingresso nel blocco protetto.
- [Review ATP, E4–E6](../../../Review%20ATP%202026-07-17.md#L130). Lo stato JSON è coerente con la mail ripulita. La differenza fra insieme diagnostico e riprovabile è documentata in [failedCategories.js](../../../lib/failedCategories.js#L15). BH30 è un problema del motivo esportato. Il caso controls ha dato due pagine da una riga e poi zero, stesso contenuto sulle 57 colonne CSV UI e API a parità di dati, senza imporre un ordine comune. La variante lunga e corta del CID a parità di slug è stata deduplicata.
- [Playbook ICP](../../campaigns/ICP_CERTIFICATION_PLAYBOOK.md#L355). La risposta MS_UNAVAILABLE rimane correttamente inconcludente. BH37 misura la persistenza al rilancio. Il test BH38 verifica un falso positivo per SPA, distinto dalle vecchie classificazioni come ditta individuale.

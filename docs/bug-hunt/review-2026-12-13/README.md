# Ghost Map Pro · Review delle correzioni del 13 dicembre 2026

**Raccomandazione — sospendere il rilascio.** Sei regressioni hanno un confronto diretto con `1d362ad`. Altri quattro rilievi descrivono limiti delle correzioni o percorsi rimasti scoperti. Le priorità tengono conto dell’impatto e delle condizioni necessarie. Le prove sintetiche non misurano la frequenza su dati reali.

**Prima del rilascio** risolvere la scrittura su record diversi da quello di partenza, il rischio di svuotare CSV, la copertura VIES e i falsi completamenti. Il riepilogo precedente resta valido per gli scenari che aveva esercitato. La conclusione generale che tutti i casi fossero chiusi va rivista.

[Confronto con la base](prima.txt) · [Esiti del codice attuale](dopo.txt) · [Suite e controlli incrociati](verifiche.txt)

## Regressioni dimostrate con lo stesso input

### R1 · Alta · BH20/32 · Una risposta tardiva può cambiare la riga superstite

[Lookup per CID](../../../lib/db.js#L291) · [Merge](../../../lib/db.js#L1324) · [Salvataggio email](../../../background/email-scraper-v2.js#L2086) · [Prova Chrome](archive.mjs)

Con due vecchie righe dello stesso CID, URL, siti ed email diversi, elimino la prima e applico una patch usando la sua chiave e fallback nullo. In v5 la patch restituisce null. In v6 la ricerca sull’indice trova la seconda, sovrascrive la sua email con quella del sito precedente e la marca elaborata. Provato con IndexedDB reale e patch simulata. È lo stesso CID, senza evidenza che siano aziende diverse. Il rischio dimostrato è la sostituzione di un contatto esistente.

Anche [saveBusiness](../../../lib/db.js#L768) con uno slug nuovo esegue un put completo sulla riga esistente e può perderne telefono, sito ed email. È una prova diretta dell’API interna. Il percorso ordinario di scoperta usa il merge sparso.

**Correzione minima proposta** — risolvere gli alias in fase di scoperta. Passare ai lavori successivi la chiave effettiva e richiedere che esista ancora nella transazione di aggiornamento. Per i risultati del sito verificare anche la provenienza. Il test deve mantenere invariata la riga superstite e conservare la deduplica degli inserimenti simultanei.

### R2 · Alta · BH37 · Un errore VIES ripetuto monopolizza il limite

[Selezione dei candidati](../../../scripts/icp-vies-identity.mjs#L262) · [Prova CLI](cli.mjs)

Due partite IVA sintetiche, `--limit 1 --retries 0`, tre esecuzioni. A riceve sempre MS_UNAVAILABLE. B riceverebbe INVALID. La base chiede A e poi B e produce zero lettere. La patch chiede A tre volte. B rimane unchecked e, con i due segnali positivi del test, ottiene 20 punti, fascia B e una lettera. Nessuna spedizione. Il problema richiede un limite e un errore persistente davanti ai record mai verificati.

**Correzione minima proposta** — garantire avanzamento ai mai interrogati prima di consumare il budget con i retry. Se anche i retry sono limitati, ordinarli per ultimo tentativo. Conservare il riuso dei verdetti conclusivi. La regola commerciale sulle identità inconcludenti resta una decisione distinta.

### R3 · Alta · BH36 · Il filtro può svuotare un CSV che non gli appartiene

[Scrittura dei file provinciali](../../../scripts/icp-region-filter.mjs#L235) · [Prova CLI](cli.mjs)

Un export contenente solo BO incontra un file RN-Rimini.csv indipendente, con intestazione identica. La base lo lascia intatto. La patch lo riduce alla sola intestazione. In una seconda prova un hard link con nome provinciale punta all’input stesso. Il confronto dei percorsi non lo riconosce e l’input perde tutte le righe. Le prove usano solo file temporanei. In una cartella dedicata la pulizia del vecchio split è invece l’esito previsto.

**Correzione minima proposta** — per i file senza righe in questa esecuzione, segnalare quelli obsoleti senza sovrascriverli se la provenienza è incerta. In alternativa registrare i file generati. Controllare identità dei file e conflitti prima delle scritture, compresi input e aggregati.

### R4 · Alta · BH08/17 · Riaprendo il pannello si può perdere la fine

[Inizializzazione](../../../ui/sidepanel.js#L272) · [Polling](../../../ui/sidepanel.js#L880) · [Prova Chrome](reopen.mjs)

Avvio una vera estrazione su una risposta HTML sintetica. Apro un secondo pannello mentre l’email è in lavorazione. Trattengo solo la risposta sullo stato della ricerca siti e lascio finire l’email. La base torna Idle. Sulla patch un osservatore indipendente conta un evento di fine prima della registrazione del gestore del pannello. Dopo un ulteriore polling il conteggio email è 1, la coda è vuota, il pannello è su Extracting e Start rimane disabilitato. Il ritardo è indotto e inferiore al timeout. Documento dell’estensione aperto in scheda.

**Correzione minima proposta** — registrare prima il destinatario degli eventi e ignorare snapshot meno recenti di un evento già applicato. Prevedere un riallineamento se il polling conferma che il lavoro è terminato. Verificare anche la pausa e i retry in attesa.

### R5 · Media · BH09/30 · Retry Failed può far sparire un lavoro senza eseguirlo

[Azzeramento e accodamento](../../../background/index.js#L1126) · [Prova Chrome](retry.mjs)

Due righe fallite. Simulo un errore IndexedDB sulla seconda. La base aveva già avviato la prima e ne salva il contatto. La patch azzera i flag della prima e rinvia l’accodamento alla fine del ciclo. L’eccezione salta l’intero accodamento. Zero lavori eseguiti, la prima sparisce da Failed e resta pendente. È recuperabile con Start. Entrambe le versioni segnalano l’errore del comando.

**Correzione minima proposta** — gestire il fallimento per singola riga e accodare comunque quelle preparate con successo, dichiarando i due conteggi. Evitare che la modifica dei flag rimanga priva del lavoro corrispondente.

### R6 · Media · BH12 · La campagna interrompe anche la pausa automatica

[Attesa ICP](../../../scripts/icp-area-run.mjs#L429) · [Ripartenza della coda](../../../background/jobQueue.js#L739) · [Prova con orologio simulato](phase.mjs)

Due lavori pendenti e circuito aperto. Il worker imposta isPaused anche durante il recupero automatico. Simulo il ritorno operativo a 62 secondi entro un budget di cinque minuti. La base esegue 14 controlli e vede la coda svuotata a 65 secondi. La patch termina al primo controllo, esporta parziale con codice 3 e chiude Chrome nel finally. Il codice 3 segnala correttamente l’incompletezza. La regressione è l’interruzione prima della ripresa prevista.

**Correzione minima proposta** — distinguere la pausa utente dal raffreddamento automatico e attendere quest’ultimo entro il limite della fase. La prova copre il polling, non la durata di un vero disservizio.

## Percorsi rimasti scoperti

### R7 · Alta · BH11 · Una campagna può ancora saltare ricerche mai eseguite

[Conteggio celle](../../../background/area-search.js#L2023) · [Avanzamento nel finally](../../../background/area-search.js#L2436) · [Esito letto dal driver](../../../scripts/icp-area-run.mjs#L658) · [Checkpoint](../../../scripts/icp-campaign-run.mjs#L214) · [Prova integrata](coverage.mjs)

Il test esegue il runner di campagna, il modulo Area e il codice reale delle fasi. Riduce la ricerca a una cella, simula il fallimento di apertura della finestra, storage, CDP ed export. Una cella su una resta inesplorata. Il broadcast contiene cellsNotSearched=1 e reason=completed. Dopo il reset il polling non vede più la cella mancante. Il driver esce 0, l’unità entra in done, partial=false. Il dry-run successivo riporta zero unità su una da eseguire. Il timeout del report originario è corretto. Questo percorso di errore è distinto.

**Correzione minima proposta** — conservare nella sessione l’esito terminale con il numero delle celle non visitate fino al prossimo avvio. In presenza di celle mancate restituire parziale ed escludere l’unità da done anche se la griglia ha esaurito il cursore.

### R8 · Alta · BH09/17 · Fine prematura quando il produttore è ancora separato dalla coda

[Accodamento](../../../background/index.js#L2123) · [Fine della coda](../../../background/jobQueue.js#L867) · [Riepilogo](../../../ui/sidepanel.js#L1762) · [Prova Node](queue.mjs)

Con 11 candidati valido il primo blocco di 10, fermo l’aggiunta allo yield e riprendo la coda. La base lasciava fuori l’undicesimo senza evento finale. La patch invia fine con processed=10, total=11 e failed=0. Il pannello imposta comunque 100% e successo. In un secondo scenario con un URL ammesso e uno escluso, la fine arriva prima del commit dello scarto. Coda reale, timer di dispatch in modalità test, persistenza e trasporto simulati.

**Correzione minima proposta** — attendere sia la fine del produttore sia lo svuotamento della coda. Alla ripresa ricostruire i candidati non ancora accodati oppure segnalare esplicitamente l’interruzione e il residuo.

### R9 · Media · BH09 · La ripresa da storage locale può produrre 1 / 0

[Contatori di sessione](../../../background/index.js#L294) · [Avvio dopo restore](../../../background/index.js#L456) · [Snapshot](../../../background/jobQueue.js#L1834) · [Prova Node](queue.mjs)

Salvo un lavoro tipizzato, mantengo lo storage locale e azzero quello di sessione come in un nuovo avvio del browser. Un lavoro viene ripristinato ed eseguito. Il callback reale invia processed=1, total=0, found=1. La prova isola contatori e coda. Non è stato riavviato il browser dell’utente.

**Correzione minima proposta** — ricostruire un totale coerente per il lavoro ripristinato se manca il contesto della sessione, senza attribuire risultati non disponibili al lotto precedente.

### R10 · Media · BH12/24 · Avvio siti rifiutato scambiato per fase riuscita

[Avvio e polling](../../../scripts/icp-area-run.mjs#L371) · [Prova simulata](phase.mjs)

Con extractWebsites attivo il driver ignora la risposta diretta. Simulo un rifiuto immediato prima che venga scritto uno stato di esecuzione. Il successivo stato inattivo senza outcome viene letto come fine, CSV complete e uscita 0. Un errore che il modulo riesce a registrare in outcome è invece gestito. Il caso è dimostrato a livello di contratto CDP, senza prova della frequenza nel browser.

**Correzione minima proposta** — distinguere un rifiuto esplicito dall’assenza di risposta per timeout del canale. Legare la conferma di fine alla richiesta corrente, includendo il caso valido con zero candidati.

## Controlli superati e limiti

- Suite originaria su archivio Git pulito 170/174. Suite corrente 172/176. Gli stessi quattro runner richiedono due fixture private assenti. ESLint passa da 42 a 41 avvisi, zero errori in entrambi i casi. Nessun errore di spaziatura nel diff.
- Vecchi test sul nuovo prodotto 162/174. Ho riesaminato gli otto scostamenti ulteriori. Tre test estraggono funzioni senza iniettare le nuove dipendenze, tre vincolano dettagli di implementazione, uno si aspettava la cella vuota per zero recensioni e uno usava un’azienda mai inserita nel DB. Gli otto fallimenti da soli non dimostrano otto regressioni.
- Superati i 12 scenari Chrome con attese aggiornate e il test offline di migrazione, scrittura simultanea, Stop/Resume, mailto e conteggi. Confermati i casi ordinari di import e reset, pulizia, qualità, preferenze, export, Failed, recupero siti e deduplica. Le 12 suite ICP hanno superato 186 controlli. Opportuni ha superato 9 test con trasporto simulato.
- I confronti sono offline con Node 22.22.1 e Chrome for Testing 131. Nessun dato di produzione, invio di lettere o chiamata reale a Maps, VIES e Opportuni. Nessuna verifica del pannello laterale nativo. Il diff del prodotto e dei test è rimasto invariato durante la review.

## Riproduzione

Dalla radice del progetto con E2E_CHROME impostata sul binario Chrome for Testing. [compare.sh](compare.sh) estrae il commit in una directory temporanea. [replay.sh](replay.sh) usa il checkout corrente. La prova integrata della copertura richiede runPhases, presente solo nella patch.

```sh
sh docs/bug-hunt/review-2026-12-13/compare.sh
sh docs/bug-hunt/review-2026-12-13/replay.sh
```

I replay stampano le osservazioni. L’uscita 0 attesta la conclusione della diagnosi. Per verificare una futura correzione confrontare i valori riportati in ogni rilievo. Le ricevute salvate omettono il log verboso della coda e sostituiscono i percorsi temporanei.

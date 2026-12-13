# Ghost Map Pro · mappa funzionale

Versione 9.13.0 · 1d362ad · [Skill di verifica](../SKILL.md) · [Tracciabilità](../../../../docs/pstack/TRACE.md)

Ogni scheda è una procedura da provare. Per sapere quali passaggi sono stati realmente eseguiti consulta le [evidenze](../../../../docs/pstack/README.md). F01–F19 coprono il pannello e il ciclo dell’estensione, F20–F21 le integrazioni, F22–F24 il lavoro da terminale.

| Percorso | Funzioni |
|---|---|
| [F01 · Primo accesso](F01.md) | Welcome, Get Started, apertura su Maps, aggiornamento e riapertura del pannello. |
| [F02 · Navigazione e contatori](F02.md) | Discover, Extract, Export, avanzamento rapido, indicatori per aziende, siti, email e telefoni. |
| [F03 · Monitoraggio manuale](F03.md) | Avvio, scorrimento, risultati nuovi e ripetuti, stop, scheda non valida o chiusa. |
| [F04 · Schede e dettagli](F04.md) | Campi base da elenco, arricchimento da dettaglio, coordinate, orari, categorie, recensioni, dettagli mancanti e duplicati. |
| [F05 · Area e stima](F05.md) | Città, parole su righe separate, raggio, spaziatura, Turbo, numero di schede e stima del lavoro. |
| [F06 · Esecuzione per area](F06.md) | Avvio, geocodifica, batch, avvisi, pausa, ripresa, annullamento e fine con risultati parziali. |
| [F07 · Importazione URL](F07.md) | TXT, CSV, Markdown, anteprima, esclusioni, deduplicazione, annullamento e conferma. |
| [F08 · Recupero siti](F08.md) | Recupero per aziende prive di sito, avanzamento, pausa e ripresa, errori, riapertura dopo sospensione. |
| [F09 · Estrazione email](F09.md) | Avvio, coda già attiva, assenza di siti, parser e fallback, progresso, stop, ripresa, esiti senza email. |
| [F10 · Attività e telemetria](F10.md) | Cronologia recente, espansione, richieste, retry, velocità, memoria, errori, sessioni e concorrenza. |
| [F11 · Esiti falliti e retry](F11.md) | Conteggi, motivi, elenco vuoto, riprova lettura, nuova estrazione e CSV degli insuccessi. |
| [F12 · Qualità e anteprima](F12.md) | Totali, indice pesato e fascia qualitativa. |
| [F13 · CSV aziende](F13.md) | Download, colonne arricchite, filtro geografico, righe escluse e messaggio finale. |
| [F14 · Markdown email](F14.md) | Scaricamento degli indirizzi ripuliti e ordinati, deduplicazione e assenza di email. |
| [F15 · Preferenze generali](F15.md) | Frequenza, parallelismo, timeout, persistenza e annullamento. |
| [F16 · Sincronizzazione Opportuni](F16.md) | Abilitazione, endpoint, token locale e invio manuale dello snapshot. |
| [F17 · Archivio e pulizia selettiva](F17.md) | Spazio, quota, aggiornamento, rimozione per età con e senza email. |
| [F18 · Svuotamento e ripristino](F18.md) | Cancella aziende e coda, oppure ripristina anche opzioni, sessioni e contatori. |
| [F19 · Ripresa e dati in attesa](F19.md) | Ripristino a riapertura, richieste temporaneamente respinte, scritture fallite e recupero. |
| [F20 · API dati](F20.md) | Versione, salute, chiavi, filtri, ordinamento, paginazione, record singolo e statistiche. |
| [F21 · API esportazioni ed eventi](F21.md) | JSON, CSV, Markdown, URL e gestione delle iscrizioni webhook. |
| [F22 · Campagna e ripartenza](F22.md) | Pianificazione di province e parole, esecuzione singola o regionale, checkpoint e passaggio finale. |
| [F23 · Copertura geografica ICP](F23.md) | Unione delle estrazioni, arricchimento geografico per CID, filtro regionale e audit della copertura. |
| [F24 · Valutazione ICP e posta](F24.md) | Segnali web, identità VIES, motivazione dello stadio, ranking e indirizzi postali. |

## Protocollo comune

Profilo Chrome for Testing nuovo, estensione locale e nessun login richiesto dal pannello. Per Maps servono una pagina compatibile e accesso al servizio, per la sincronizzazione un ambiente di test approvato. Usare dati sintetici e rete isolata salvo prove esplicitamente autorizzate. Nessuna scorciatoia dedicata dichiarata dal manifest. Provare focus e tastiera sui controlli interattivi, stato iniziale e disabilitato, caricamento, assenza di risultati, errore e riapertura dove applicabili. Per i comandi conservare parametri, exit e totali. Per le interazioni conservare azione, schermata e un riscontro indipendente su file, storage o risposta, senza token o dati personali. Ripartire da un nuovo profilo dopo ogni scenario distruttivo.

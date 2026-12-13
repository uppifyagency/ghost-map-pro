# Ghost Map Pro · studio per semplificare, ottimizzare e consolidare

13 dicembre 2026 · main `a34caca` · v9.13.0 · nessuna modifica al prodotto

**Da dove partire:** le tre decisioni di piano sono prese (sezione 5). Il primo lavoro eseguibile è la fase 0.

Rapporti d'area con citazioni verificate: [intento](aree/intento.md) · [scoperta](aree/scoperta.md) · [area](aree/area.md) · [estrazione](aree/estrazione.md) · [worker](aree/worker.md) · [dati](aree/dati.md) · [interfaccia](aree/ui.md) · [campagne](aree/campagne.md) · [fondamenta](aree/fondamenta.md) · [benchmark esterno](aree/benchmark.md). In tutto 119 proposte, ciascuna con `file:riga` e frammento testuale ritrovato nel sorgente da [verifica-citazioni.py](verifica-citazioni.py).

## 1. Cosa volevamo ottenere, e cosa è diventato

- **All'origine (dicembre 2025):** uno scraper di schede Google per quattro utenti generici, con cinque funzioni: monitoraggio, ricerca per area, recupero siti, email, export. Fonte: `docs/requirements.md:17-22`.
- **Oggi, nei fatti:** il motore delle tue campagne ICP per regione. L'output che conta è una lista di aziende B2B verificate con indirizzo postale e identità legale, per telefonate e lettere. Fonte: `docs/campaigns/ICP_CERTIFICATION_PLAYBOOK.md:225-235`.
- **Il vantaggio strutturale da preservare:** gira nel Chrome vero dell'utente, senza headless, proxy o costo per record, e legge lo stato strutturato di Maps senza aprire le schede di dettaglio.

Stato dei cinque requisiti secondo i documenti del progetto (tutti **documentati**, non rimisurati in questo studio):

| Requisito | Stato | Evidenza |
|---|---|---|
| F1 Monitoraggio | Soddisfatto | `README.md:28` |
| F2 Ricerca per area | Parziale | corsa "completata" con meno del 2% della griglia, `docs/campaigns/RETRO_2026-08-27.md:20` |
| F3 Recupero siti | Funziona, resa 0,5-0,9% | `docs/HANDOFF_BUGS_2026-08-28.md:111` |
| F4 Email | Parziale, copertura 59% | `docs/campaigns/RETRO_2026-08-27.md:52` |
| F5 Export | Soddisfatto, 57 colonne | `background/data-exporter.js:280` |

La distanza principale fra intento e prodotto: **le campagne vivono in `scripts/` e nella tua testa, non nell'estensione**. Il pannello non conosce campagne, copertura della griglia, verifica VIES o lista lettere.

## 2. Le sette cause strutturali

I 40 difetti censiti nei due giri e nei sei casi pstack, in gran parte corretti oggi con le 23 PR, non sono indipendenti. Nascono quasi tutti da sette cause. Correggere le cause elimina le classi intere.

### C1. Lo stesso stato vive in più copie
- Un lavoro email è salvato in `storage.local` (24 h) e in `storage.session` (1 h), con lotto e circuito su altre due chiavi. All'avvio il worker riconcilia quattro sorgenti. `background/jobQueue.js:1708`, [worker R1](aree/worker.md).
- Il pannello apprende lo stato da tre canali che scrivono il DOM ognuno per conto suo: polling, broadcast, risposta al click. `ui/sidepanel.js:1487`, [ui S1](aree/ui.md).
- La fase di una ricerca per area si deduce da sei variabili. `background/area-search.js:4029`, [area S3](aree/area.md).
- **Rimedio:** un registro persistito per corsa (email, area) con un solo scrittore, e uno snapshot numerato che il pannello disegna con una sola funzione. I messaggi di esito nascono dal confronto fra due snapshot, mai dalla risposta al click.

### C2. La stessa regola è scritta più volte
| Regola | Copie | Dove |
|---|---:|---|
| Estrazione email | 4 più un filtro in export | [estrazione S1](aree/estrazione.md) |
| Definizione di "fallito" | 5 | [dati S2](aree/dati.md) |
| Forma del record azienda | 6 | [dati S1](aree/dati.md) |
| Estrattore delle schede Maps | 2 nell'area search, 3 fonti nella scoperta | [scoperta M1, S2](aree/scoperta.md) |
| Interruttore di circuito | 2 | [estrazione S4](aree/estrazione.md) |
| Rilevatore del blocco Google | 3, solo in inglese | [area R1](aree/area.md) |
| Controlli di ritmo per un lavoro email | 9 in serie | [worker S4](aree/worker.md) |

**Rimedio:** una tabella `FIELDS` da cui derivano CSV, JSON, Markdown e sync; un modulo `emailRules`; uno stato `scrapeStatus` calcolato in scrittura; un parser unico per stato e dettaglio Maps.

### C3. Codice che nessuno chiama
Verificato da me con grep sui chiamanti nel prodotto:
- `lib/EmailExtractor.js`, 977 righe, nessun importatore a runtime. Lo importano però 10 file di test, e `tests/run-census-dead-code-node.mjs:188` lo dichiara tenuto apposta come riferimento di parità (DEBT-1). Si può togliere solo insieme all'unificazione degli estrattori, non prima.
- `ui/design-system.css`, 647 righe, non collegato da nessuna pagina.
- `triggerWebhooks` in `lib/ExportAPI.js:1473` non ha chiamanti: i webhook si registrano e non partono mai. Il manifest non ha `externally_connectable`, quindi le 11 azioni `API_*` non sono raggiungibili da fuori.

Misurato dai lettori, non ricontrollato riga per riga:
- 24 azioni del router su 60 senza mittente. [worker S2](aree/worker.md)
- Circa 830 righe di webhook, 518 righe di CSS con classi mai usate, 11 funzioni di animazione su 14 senza chiamanti. [dati S3](aree/dati.md), [ui S3](aree/ui.md)
- 8.921 righe di test per browser che la suite non esegue. [fondamenta S3](aree/fondamenta.md)
- `SessionPool` e `FingerprintGenerator` (1.961 righe): parte degli header che impostano viene scartata dal browser. Da togliere solo dopo una prova A/B sulla resa. [estrazione S3](aree/estrazione.md)

### C4. Lavoro ripetuto a vuoto
- A pannello aperto `get_stats` scorre tutto l'archivio ogni 3 secondi. `ui/sidepanel.js:242`, `lib/db.js:1517`. Con 50.000 righe sintetiche una lettura completa costa circa 2 s in Node (**misurato** dal lettore dati, tetto superiore) e 2-5 s in Chrome (**stima**).
- `SystemMonitor` chiama `chrome.tabs.query` ogni 5 secondi per sempre. `lib/SystemMonitor.js:111`. **Ipotesi da verificare:** tiene sveglio il service worker, quindi il codice di ripresa dopo lo stop di Chrome non viene mai esercitato nell'uso normale.
- L'area search riscrive tutto il suo stato a ogni modifica: 692 KB con 4.716 ricerche (**misurato** su piano sintetico, [state.mjs](misure/state.mjs)).
- Un lotto dell'area search dura circa 200 s (**documentato**, `docs/campaigns/RETRO_2026-08-27.md:329`). Che la causa sia l'attesa della scheda più lenta è un'**ipotesi** del lettore: lo stesso documento parla di un costo fisso per ricerca e di un degrado di 7 volte nelle corse lunghe, che questo piano non spiega. Va misurato prima di costruire il pool di schede.

### C5. Il prodotto non sa dire quanto ha coperto
- La griglia tiene solo le celle interamente dentro il raggio e lascia buchi con passi oltre 6,9 km. Copertura del disco secondo il modello geometrico, con i valori predefiniti del modale (raggio 100, passo 8): 84,8%. Scende al 37,9% con passo 12 e al 32,5% con il raggio minimo di 10 km, dove pesa l'esclusione del bordo. **Misurato** con [grid.mjs](misure/grid.mjs), che riproduce la regola di `background/area-search.js:3848`. Il risultato dipende dal raggio utile di 4 km per cella, una costante del codice mai misurata su Maps: con 3,4 km il valore predefinito scende a circa 60%, con 5 km sale a circa 95% (prove del revisore). Area coperta non significa aziende coperte. I buchi certi sono i passi 12 e 15 e i raggi piccoli.
- Il progresso è un contatore, non uno stato per cella: non si sa quali celle mancano. [area M1](aree/area.md)
- Una cella CSV vuota non distingue "non cercato" da "assente". [intento M2](aree/intento.md)
- Il modale stima 12 s per lotto contro circa 200 s reali. `ui/area-search-modal.js:575`

### C6. I test non proteggono i cambi
- Su Node 26 (quello nel tuo PATH) `npm test` è rosso senza difetti di prodotto: il wrapper ICP conta 0 suite passate su 12. **Verificato da me** eseguendo `node tests/run-icp-campaign-node.mjs`.
- 55 runner provano copie del codice invece del modulo vero, 27 controllano il testo del sorgente con regex, 34 ritagliano funzioni da `background/index.js`. [fondamenta S1, S2](aree/fondamenta.md), [worker S3](aree/worker.md). Conseguenza: spostare codice rompe i test, cambiare comportamento no.
- Nessuna CI, nessun lockfile, nessun controllo di tipo, 41 avvisi lint.

### C7. Documenti e pacchetto non descrivono il prodotto
- La privacy policy dice che nessun dato esce dal dispositivo. Escono: città a Nominatim, font a Google, sync Opportuni. `docs/PRIVACY_POLICY.md:26`
- Il comando di pacchetto in `docs/DEVELOPMENT.md:523` zippa tutta la cartella: 1.243 file e 12,4 MB contro 72 file e 1,9 MB di runtime (**misurato** dal lettore fondamenta). Finirebbero nello ZIP anche CSV di campagna locali.
- README con 24, 49 e 57 colonne a seconda della riga; welcome ferma a "Version 9.6".

## 3. Piano in sei fasi

**Decisione 1 presa il 14 dicembre 2026: prodotto e motore insieme.** La fase 5 si divide in due, il motore prima perché il pannello userà lo stesso contratto.

Ordine scelto: prima la rete di sicurezza, poi togliere, poi unificare, poi aggiungere. Ogni fase lascia il prodotto funzionante. Gli sforzi sono **stime** mie in giorni di lavoro di un agente con revisione tua, non misure.

| Fase | Cosa cambia per te | Contenuto | Sforzo |
|---|---|---|---|
| 0. Rete di sicurezza | `npm test` in 12 s senza falsi rossi, ogni PR controllata, archivio salvabile | Wrapper ICP su exit code, Node fissato, suite parallela, fixture sintetiche al posto delle 4 private, CI minima, lint a zero, **backup e ripristino dell'archivio**, versionare `docs/pstack`, `docs/bug-hunt` e `.cursor` | 3-4 giorni |
| 1. Sottrarre | Circa 3.000 righe di prodotto e 9.000 di test in meno, stesso comportamento | Codice senza chiamanti di C3, documenti storici in archivio, permessi e risorse web ristretti | 2-3 giorni |
| 2. Una fonte per regola | Numeri coerenti fra badge, modale ed export; nessun campo dimenticato | Tabella `FIELDS`, `scrapeStatus` unico, `emailRules` unico, circuito unico, test migrati sui moduli veri | 5-8 giorni |
| 3. Stato e ripresa | Il pannello non può più annunciare un esito non vero; una corsa riprende dopo lo stop di Chrome | Registro `email_run`, snapshot del pannello con `render(state)`, router tipizzato, stato per cella dell'area | 8-12 giorni |
| 4. Resa e copertura | Più schede per ora, più email giuste, indirizzo e identità legale completi, copertura dichiarata | **Area:** griglia che copre il disco, pool di schede, parser unico Maps. **Email:** link reali della home, scheda di riserva solo con indizi, classifica email e PEC. **Indirizzo e identità:** comune, CAP e provincia dal CID dentro l'estensione, indirizzo normalizzato per la busta, verifica VIES su richiesta per le righe scelte, stato "controllato, assente, non controllato" per gruppo di campi | 12-17 giorni |
| 5a. Motore | I tuoi script pilotano l'estensione con un contratto stabile, e gli eventi escono davvero | Contratto di comando con versione (azioni, esiti, errori) al posto del router non documentato, manifesto di campagna, test che confronta il contratto con le azioni reali, webhook collegati agli eventi reali (oggi non partono mai) | 6-9 giorni |
| 5b. Pannello | Campagne, liste e lettere dentro il pannello, per l'uso manuale | Liste per corsa, tabella risultati con scelta colonne, preset "Lettere", copertura e stalli visibili nel pannello, una lingua, accessibilità di base | 9-13 giorni |

### Le prime dieci mosse per rapporto fra valore e sforzo
Di sforzo S e senza decisioni di prodotto, tranne la 10 che è M.

1. Wrapper ICP che decide con l'exit code. [fondamenta R1](aree/fondamenta.md)
2. Fixture sintetiche al posto delle 4 private, così la suite è verde su un clone pulito. [fondamenta M1](aree/fondamenta.md)
3. Suite in parallelo, da 51,6 a 12 s (**misurato** dal lettore con 8 processi). [fondamenta O1](aree/fondamenta.md)
4. Città con accenti e apostrofi: oggi Forlì e L'Aquila sono rifiutate. `background/area-search.js:937`, [area M4](aree/area.md)
5. Seguire i link di contatto trovati nella home, oggi scartati. `background/email-scraper-v2.js:1841`, [estrazione M1](aree/estrazione.md)
6. CID e coordinate dal link di ogni scheda. [scoperta M2](aree/scoperta.md)
7. Blocco Google riconosciuto dall'URL `/sorry`, in ogni lingua. [area R1](aree/area.md)
8. Invito a "Extract" letto da `stats.pending`. `ui/sidepanel.js:810`, [ui M1](aree/ui.md)
9. Modale area che legge lo stato prima di mostrarsi, per evitare il doppio avvio. [ui R2](aree/ui.md)
10. Cancellare `ui/design-system.css` subito. `lib/EmailExtractor.js` esce solo con l'unificazione degli estrattori (sforzo M): 10 file di test lo importano e vanno migrati sul modulo unico. [estrazione S1, M3](aree/estrazione.md)

### Dipendenze che bloccano
- **Il backup viene prima di ogni migrazione.** Le fasi 2 e 3 cambiano lo schema di IndexedDB, che è l'unica copia dei dati di campagna. Per questo backup e ripristino stanno in fase 0.
- Oggi 4 runner falliscono per fixture private non versionate: senza fixture sintetiche la CI nasce rossa. E `docs/pstack`, `docs/bug-hunt` e `.cursor` (modelli formali, replay, smoke su Chrome) hanno 0 file tracciati da git (**misurato**, `git ls-files`), mentre le proposte li usano come verifica.
- Restringere le risorse web richiede una prova in Chrome reale (nota WAR-01 nel manifest). Il permesso host opzionale esce dal piano: serviva solo alla revisione dello Store e avrebbe potuto bloccare i driver delle campagne.
- **Conseguenze della scelta "prodotto e motore, senza Store"** (precisata il 14 dicembre 2026). Escono dal piano: informativa e consenso al primo avvio, permesso host opzionale, scheda per lo Store, versione minima di Chrome. Scendono a manutenzione facoltativa: privacy policy corretta e `scripts/pack.mjs`, utile solo se passi la cartella a qualcun altro. La rotazione di User-Agent e fingerprint si giudica solo sulla resa, con la prova A/B, senza urgenza. Resta valido: ogni funzione nuova nasce una volta sola nel service worker ed è raggiunta sia dal pannello sia dal contratto di comando.
- La fase 3 riscrive codice appena corretto e modellato in TLA+. Prima di impegnarsi serve un prototipo e la misura della frequenza reale dei difetti che vuole eliminare.
- La fase 3 richiede prima la migrazione dei 34 test che ritagliano `background/index.js`. [worker S3](aree/worker.md)
- Il pool di schede (area O1) aumenta le richieste al minuto: va dopo il rilevatore `/sorry` e lo stato per cella.
- La griglia completa (area M2) aumenta le celle: va insieme al pool.
- Togliere `SystemMonitor` può far emergere difetti di ripresa oggi nascosti: va dopo il registro `email_run`.

## 4. Cosa non toccare
Funziona ed è il risultato di correzioni costose.
- Merge atomico in transazione e discovery con alias CID. `lib/db.js:1307`, `lib/db.js:1376`
- Coda durevole di consegna del content script. `content/gmb/index.js:226`
- `finishTurbo` come unico punto di uscita e `_yieldVerdict` puro. `background/area-search.js:3681`, `background/area-search.js:1863`
- Token di tentativo che ignora i risultati tardivi. `background/jobQueue.js:884`
- P.IVA con checksum e VIES conclusivo solo su VALID o INVALID. `lib/partitaIva.js:92`, `scripts/icp-vies-identity.mjs:244`

## 5. Decisioni che servono da te
I lettori hanno posto 30 domande. Si riducono a tre che cambiano il piano e quattro che cambiano singole proposte.

**Cambiano il piano**
1. **Prodotto o motore?** **Deciso: entrambi, uso privato.** Estensione che usi a mano dal pannello e motore delle tue campagne pilotato da riga di comando. Non va sul Chrome Web Store. Vedi fasi 5a e 5b.
2. **Qual è l'output principale?** **Deciso: entrambi.** Email e indirizzo postale più identità legale sono di primo livello. La fase 4 porta avanti le tre tracce (area, email, indirizzo e identità). La verifica VIES resta su richiesta per le righe scelte, non in blocco, per il limite d'uso scritto in `docs/research/ENRICHMENT_CANDIDATES.md:82`.
3. **API esterna e webhook.** **Letta come: si tiene tutto** (mia interpretazione del tuo "tutto, non l'una o l'altra"). Il contratto di comando della fase 5a e i webhook convivono, e i webhook vengono collegati agli eventi. Nota: oggi non hanno alcun consumatore, quindi restano circa 830 righe da mantenere finché non ne nomini uno.

**Cambiano singole proposte**
4. Concorrenza: decide il cursore 1-5 o l'AutoScaler? Oggi convivono.
5. Controllo MX via DNS pubblico: accetti che il dominio (non l'indirizzo) esca verso un resolver?
6. Lingua dell'interfaccia: italiano, inglese o entrambe.
7. Raggio dell'area: limite rigido sui risultati o zona da coprire anche oltre il bordo.

## 6. Cosa è verificato e cosa no
- **Verificato:** 119 citazioni su 119 ritrovate nel sorgente dei rapporti d'area. Il verificatore prova solo che il testo citato esiste vicino alla riga indicata, non che la conclusione sia giusta, e non copre questo documento; baseline in [metriche.txt](metriche.txt) rigenerabile con [metriche.py](metriche.py); ricontrollati a mano da me dieci fatti portanti (assenza di importatori di EmailExtractor e design-system, webhook senza chiamanti, polling a 3 s con cursore completo, intervallo di SystemMonitor, home esclusa dalle pagine, scheda di riserva su ogni sito senza email, wrapper ICP rosso su Node 26, misura della griglia rieseguita). La revisione indipendente ha poi corretto due miei errori: il raggio predefinito del modale è 100 e non 10, e `lib/EmailExtractor.js` ha importatori nei test.
- **Non verificato in Chrome:** nessun lettore ha eseguito l'estensione. Restano ipotesi il keepalive involontario di SystemMonitor, la radice `json[6]` della risposta di dettaglio, il fatto che Chrome ignori `User-Agent` nei fetch, e il comportamento di `onSuspend`.
- **Misura debole:** i 2 s per 50.000 righe sono una copia in memoria di record sintetici in Node, non una scansione di IndexedDB in Chrome. La dimensione reale del tuo archivio non è stata letta.
- **Non mappato:** i 40 difetti non sono stati assegnati uno per uno alle sette cause. C3 e C7 sono costo di manutenzione, non cause di difetti.
- **Non studiato:** il rischio verso i termini di Google quando aumentano le richieste al minuto, e il contratto fra gli script di campagna e l'estensione.
- **Non misurato:** frequenza reale dei problemi, resa attesa delle proposte di fase 4, tempi in Chrome con archivi grandi. Ogni beneficio dichiarato come stima va misurato prima e dopo, sulla stessa corsa.
- **Limite del metodo:** un solo giro di lettura per area, stesso modello per tutti i lettori. La revisione finale doveva girare su Codex ed è girata su Sonnet 5.5: stesso fornitore, quindi non è una seconda opinione indipendente. Le proposte L (registro lavori, snapshot del pannello, chiave d'identità, pool di schede) meritano un progetto dedicato con prototipo prima di impegnarsi.
- **Benchmark esterno:** circa 20 fonti lette il 13 dicembre 2026; le schede concorrenti del Chrome Web Store non si sono aperte e non sono state ricostruite.

Registro delle decisioni: [decisions.tsv](decisions.tsv).

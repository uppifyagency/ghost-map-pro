# Playbook di certificazione ICP — 2498 aziende Emilia-Romagna

Progettato il 2026-08-28 sopra `icp-emilia-romagna-FINALE.csv`. Trail decisionale riga per riga in
`ICP_CERTIFICATION_TRAIL.tsv`. Tutti i numeri di questo documento sono misurati sul file reale, e
ogni misura è ri-eseguibile con uno degli script citati.

## Predicato di done

Il run è fatto quando esiste una coda ordinata in cui:

1. ogni riga porta un `company_id` canonico (il CID, già chiave di dedup di tutto il progetto);
2. ogni riga porta un verdetto di identità con la sua fonte, o dice esplicitamente `unchecked`;
3. ogni punto assegnato nomina il segnale che lo ha prodotto e il documento in cui è stato visto;
4. nessuna riga porta un punteggio e una reiezione insieme;
5. "non l'abbiamo guardato" e "non c'era niente" sono verdetti distinti e distinguibili;
6. il numero di aziende in Tier A è quello che risulta dai gate, non quello che serviva.

Il punto 5 è il predicato che conta. È il modo esatto in cui questa campagna ha già sbagliato due
volte (`RETRO_2026-08-27.md`, C-7 e C-8).

## Tre obiezioni strutturali al disegno proposto, con i numeri

### 1. `strict_b2b` scarterebbe circa il 95% del file

Il disegno proposto lavora su consulenza B2B, HR e formazione a Milano, Bergamo e Brescia. Il file
è stato sorgentato su un altro ICP, quello che sta in `scripts/icp-province-matrix.mjs:50-76`.
Censimento delle categorie:

| categoria | righe |
|---|---|
| elettricista | 321 |
| fornitore di finestre | 252 |
| idraulico | 139 |
| dentista | 94 |
| negozio di mobili | 94 |
| impianto solare fotovoltaico | 82 |
| centro di formazione | 59 |
| palestra / piscine | 114 |
| agenzia immobiliare | 56 |
| agenzia per il lavoro | 49 |
| **consulenza aziendale** | **23** |

Sono servizi locali high-ticket, in prevalenza B2C. La modalità che descrive questo file è
`hybrid_high_ticket`, non `strict_b2b`. Con `strict_b2b` il `LOOP_SUPERVISOR` girerebbe undici agent
su 2498 aziende per restituirne una ventina, e la causa non sarebbe la qualità delle aziende: sarebbe
un parametro di policy incompatibile con la fase di discovery già pagata.

### 2. `CERTIFIED_GOLDEN` da sole fonti pubbliche è strutturalmente zero, non raro

I dieci gate finali si dividono in due gruppi, e la divisione non è un'opinione:

| gate | osservabile pubblicamente | peso nella formula |
|---|---|---|
| identità aziendale | sì, VIES sulla P.IVA | — |
| fit B2B esplicito | in parte, dal sito | — |
| nessun Anti-ICP | in parte | — |
| acquisizione attiva | sì, pixel sul sito | 10 |
| processo preventivo | sì, form e CTA | 10 |
| WhatsApp commerciale | sì, link `wa.me` | 8 |
| stack frammentato | sì, tag marketing | 7 |
| trigger di espansione | sì, pagina carriere | 5 |
| **50+ lead al mese** | **no** | **15** |
| **ticket oltre €1k** | **no** | **15** |
| **2+ commerciali** | **no** | **10** |
| **follow-up necessario** | **no** | **10** |

Il tetto osservabile è **50 punti su 100**. La soglia di certificazione è 80. Nessuna quantità di
crawling la raggiunge, e il disegno stesso vieta alle inferenze di portare punti — correttamente.

Quindi la pipeline non produce aziende certificate. Produce **la coda di chiamata**, ordinata perché
le sei domande dell'operatore vengano spese sulle aziende con la maggiore probabilità di convertire.
La certificazione nasce nella telefonata, non nel crawler. Questa non è una limitazione da aggirare:
è la ragione per cui il Loop 7 esiste nel disegno proposto.

### 3. La regione era sorgentata a metà, e metà del resto era su disco non unita

**Correzione, 2026-08-28.** La prima stesura di questa sezione diceva Forlì-Cesena e Rimini a zero.
Era vero del file `icp-emilia-romagna-FINALE.csv` e falso della campagna: `icp-rimini-geo.csv`
stava sul disco con 432 righe sorgentate il 27 agosto, di cui **62 nel file regionale, 1 negli
esclusi e 369 in nessuno dei due**. Nessuno le aveva unite, e due nomi di file non sono un merge.

Unite e rifiltrate sulla regione (`icp-merge-exports.mjs` poi `icp-region-filter.mjs`), le nove
province stanno così:

| provincia | righe |
|---|---|
| Bologna | 822 |
| Piacenza | 744 |
| Parma | 395 |
| Modena | 256 |
| Reggio Emilia | 255 |
| **Rimini** | **155** |
| **Forlì-Cesena** | **95** |
| Ferrara | 52 |
| Ravenna | 17 |

Totale in regione **2791** su 2868 uniti. Esclusi 77: 35 San Marino, 38 fuori regione (in gran
parte Pesaro e Urbino, pescate dal raggio di Rimini), 4 non risolvibili.

Restano sotto-sorgentate Ravenna (17) e Ferrara (52). Con il costo reale ricalcolato
(`SECONDS_PER_BATCH_6_TABS = 205`, C-10 della retro), completarle è la voce di spesa più grossa che
resta. Bologna e Piacenza fanno ancora il 56% del file.

**La lezione, che vale oltre questo caso.** Il numero "Rimini a zero" era prodotto da un file, non
dalla campagna, e nessuno dei miei gate poteva accorgersene: leggevano tutti lo stesso file. È
esattamente la forma di C-7 della retro, dove due run interi hanno misurato codice che non era
quello su disco. Il rimedio è strutturale e adesso è uno script: `icp-merge-exports.mjs` stampa
quante aziende **ogni** file ha aggiunto, quindi una provincia non può più sparire in silenzio.

## L'aritmetica del funnel, misurata

Non un campione: il run completo. 842 P.IVA su 842 controllate, 1565 domini su 1565 interrogati.
Le due misure stanno in `evidence/`, e rilanciando gli script con quei file come `--cache` i report
si ricalcolano **senza rete**.

**Gate 1, identità (VIES, gratis, censimento, 954 P.IVA distinte dopo il merge):**

| verdetto | P.IVA | quota |
|---|---|---|
| identità confermata | 643 | 67,4% |
| P.IVA non registrata | 144 | 15,1% |
| ditta individuale | 92 | 9,6% |
| sede legale fuori regione | 75 | 7,9% |

Fra le sedi fuori regione c'è `THE ADECCO GROUP ITALY`, che nel file sembrava un'agenzia locale ed
è un Anti-ICP da manuale.

**Gate 2, sito (una richiesta HTTP per dominio, 1762 domini dopo il merge):**

| classe di pagina | domini | quota |
|---|---|---|
| misurata | 1521 | 86,3% |
| non risponde | 160 | 9,1% |
| troppo magra per misurare | 36 | 2,0% |
| muro anti-bot | 24 | 1,4% |
| in costruzione | 18 | 1,0% |
| parcheggiata | 2 | 0,1% |

**Gate 3, la catena AND che la formula chiede davvero**, calcolata da `OBSERVED_WEIGHTS`, cioè dalla
stessa tabella che assegna i punti:

| condizione | righe | quota delle 1310 misurate |
|---|---|---|
| processo di preventivo | 754 | 57,6% |
| + acquisizione paid | 134 | 10,2% |
| + maturità analytics | 93 | 7,1% |
| + pagina team | 41 | 3,1% |

Il 3,1% è il numero che decide il progetto: 41 aziende. Ogni gate preso da solo sembra abbordabile;
è il prodotto che collassa. Chi progetta la pipeline sul singolo gate scopre il 3% dopo aver speso
il budget. Il campione da 250 domini aveva predetto la catena entro 0,6 punti su ogni anello, quindi
la stima iniziale era buona — ma la coda che l'operatore chiama va misurata intera, non stimata.

## Il risultato del run completo

Tre comandi, in quest'ordine, e ognuno stampa cosa ha fatto:

```
node scripts/icp-merge-exports.mjs --out icp-er-unito.csv \
    icp-emilia-romagna-FINALE.csv icp-rimini-geo.csv icp-rimini-full.csv
node scripts/icp-region-filter.mjs --in icp-er-unito.csv --out icp-er-unito-regione.csv
node scripts/icp-cert-funnel.mjs --in icp-er-unito-regione.csv \
    --sites docs/campaigns/evidence/site-signals-2026-08-28.jsonl \
    --vies  docs/campaigns/evidence/vies-census-2026-08-28.jsonl \
    --out   icp-er-coda-chiamata.csv
```

Su 2791 righe in regione, 1762 domini interrogati e 954 P.IVA censite:

| stage | righe | significato |
|---|---|---|
| SCORED | 2145 | punteggiata sull'evidenza osservata |
| REJECTED | 330 | fatto binario verificabile: dominio morto, P.IVA inesistente, dominio parcheggiato |
| ANTI_ICP_LIKELY | 157 | giudizio sul modello di business: ditta individuale, carrello |
| HUMAN_REVIEW | 100 | conflitto o buco: sede fuori regione, sito in costruzione |
| INCONCLUSIVE | 59 | non l'abbiamo visto: pagina magra, muro anti-bot |

| tier | righe | cosa farne |
|---|---|---|
| **A** (≥30/50) | **79** | chiamare per prime |
| **B** (18-29) | **311** | chiamare dopo |
| C (1-17) | 718 | riserva |
| R | 159 | decidere prima di chiamare |
| E | 157 | riaprire se A e B si esauriscono |
| D | 1367 | fuori |

**La coda operativa è A+B, 390 aziende**: 383 con telefono, 334 con email, 269 con P.IVA
confermata. A 20 chiamate al giorno sono circa quattro settimane di lavoro commerciale, e sono le
390 in cui le sei domande hanno la maggiore probabilità di produrre un CERTIFIED_GOLDEN.

Rimini e Forlì-Cesena, che la prima stesura dava per inesistenti, portano **45 aziende in A+B, 13
delle quali in A**, e una di loro è a 50 su 50 in testa a tutta la coda (`Gruppo Aura`, Rimini).

### Perché quattro stage e non due

La prima versione ne aveva due, REJECTED e HUMAN_REVIEW, e continuava a mettere lead veri nel primo.
Tre cose diverse stavano nello stesso secchio, e il terzo falso reject sulla stessa regola ha detto
che la regola era all'altezza sbagliata, non da tarare:

- **REJECTED** è solo un fatto binario e riverificabile in un passo. La P.IVA non è registrata. Il
  dominio non risponde. Nessun lettore può discuterlo.
- **ANTI_ICP_LIKELY** è un giudizio sul modello di business, che nessuna regex chiude. Il reject
  e-commerce colpiva 51 domini e la lista era piena dei verticali ICP stessi: `1000piscine.it`,
  `biesseinfissi.it`, `dcrserramenti.it`, `demetraformazione.it`. Un serramentista che vende
  maniglie online non è un "e-commerce transazionale puro con ticket sotto €200": è il bersaglio,
  con un negozio attaccato. Stessa cosa per la ditta individuale, che è una forma giuridica e non un
  numero di dipendenti — `PMP Serramenti` veniva scartata con 31 punti su 50.
- **HUMAN_REVIEW** è un conflitto vero o un buco nell'evidenza.
- **INCONCLUSIVE** è "non l'abbiamo guardato", che è il predicato numero 5.

## Quale file usare, e perché gli altri sono rumore

Sul disco ci sono dodici `icp-*.csv` e la domanda giusta non è quale sia il più recente, è quale sia
l'unico costruito su tutto quello che la campagna ha raccolto. Sono tre, e ognuno ha un solo uso:

| file | righe | a cosa serve |
|---|---|---|
| `icp-er-coda-chiamata.csv` | 2791 | **la coda**: tier, punteggio, stage, motivo, più le 57 colonne originali |
| `icp-er-lettere.csv` | 363 | **le lettere**: 13 colonne, una per campo che finisce sulla busta |
| `icp-er-finale-9prov.csv` | 2791 | l'input della coda, senza tier: si usa solo per rigenerarla |

Gli altri sono passaggi intermedi già confluiti nel merge, e `.excluded.csv` è il fuori regione più
le 94 righe senza provincia attribuibile. Vanno letti come storia della campagna, non come sorgente.

### Per una lettera scritta a mano, `icp-er-lettere.csv`

```
node scripts/icp-mail-list.mjs --in icp-er-coda-chiamata.csv --out icp-er-lettere.csv
```

Una lettera ha bisogno di via, CAP e comune, non di email, quindi la copertura email della coda non
dice niente sulla postabilità. Misurata: su 390 aziende in A+B, **363 sono spedibili**. Le 27 che
restano fuori hanno un campo mancante, nominato riga per riga: 11 senza via, 10 senza CAP, 1 senza
entrambi, 5 collassate perché condividono la cassetta con una già in lista.

| provincia | lettere | | provincia | lettere |
|---|---|---|---|---|
| BO | 124 | | RN | 27 |
| PC | 78 | | PR | 22 |
| RE | 41 | | FC | 17 |
| MO | 41 | | FE | 14 |
| | | | RA | 1 |

**L'intestatario è la ragione sociale VIES** su 250 buste su 363, l'insegna sulle altre 113, e la
colonna `Intestatario Da` dice quale delle due, perché sono due registri di cortesia diversi.

### Tre trappole trovate guardando le buste, non il CSV

Le prime cinque righe stampate come si scriverebbero a mano hanno mostrato tre difetti che nel foglio
non si vedevano. È il motivo per cui il file va guardato nel formato in cui verrà usato:

1. **`Owner Name` non è una persona.** Sembra il nome del titolare ed è il nome dell'azienda con
   `(Proprietario)` incollato dietro da Google, su 209 righe A+B su 209: `Morini Legno srl
   (Proprietario)`, `Gruppo Aura (Proprietario)`. Intestare le buste da quella colonna avrebbe
   prodotto «Gentile Morini Legno srl (Proprietario)» trecento volte. In questo dataset **non c'è il
   nome di nessuna persona fisica**, e inventarlo non è recuperabile dopo che le buste sono scritte.
2. **Il comune porta la sigla saldata**, su 365 righe su 365: `Osteria Grande BO`. Stampato sopra una
   riga che finisce già con la provincia, l'indirizzo diceva `40024 Osteria Grande BO (BO)`.
3. **In 17 righe il campo via è l'indirizzo intero**: `Str. Val Nure, 16, 29122 Piacenza PC`. Su una
   busta stampa il comune due volte. Una di quelle 17 non aveva nemmeno la via — solo `43024 Neviano
   degli Arduini PR` — e quel controllo funziona solo se gira **dopo** il taglio, non prima.

Il dedup è per indirizzo normalizzato più CAP, non per CID. Il CID è la chiave giusta per un database
e sbagliata per la posta: due filiali allo stesso civico sono due CID e una cassetta, e due lettere
scritte a mano che arrivano insieme si leggono come un mailmerge, che è l'opposto del punto.

## Il playbook, in unità verificabili

Sequenziato rischio-primo, non fase-primo: ogni unità finisce in un controllo, e le unità che
possono invalidare le successive vengono per prime.

| # | unità | leva | gate di uscita | stato |
|---|---|---|---|---|
| 0 | congelare la policy nella modalità giusta | decisione umana | `hybrid_high_ticket` scritto e versionato | **aperta, serve l'utente** |
| 1 | identità legale dalla P.IVA | `icp-vies-identity.mjs` | 842/842 controllate, 12 test | **fatta** |
| 2 | segnali di funnel dal sito | `icp-site-signals.mjs` | 17 test, classe di pagina prima dei segnali | **fatta** |
| 3 | funnel e coda ordinata | `icp-cert-funnel.mjs` | punteggio solo da segnali osservati, tetto 50 | **fatta** |
| 3b | unione degli export parziali | `icp-merge-exports.mjs` | dedup per CID, merge cella per cella, resa per file | **fatta** |
| 4 | recupero email sui 477 recuperabili | driver fase 2 esistente | copertura email da 53% verso ~66% (stima, vedi nota) | da fare |
| 5 | risoluzione entità su 258 righe duplicate | da scrivere | franchising separati, filiali fuse | da fare |
| 6 | conteggio persone sulle pagine team di Tier A | una seconda fetch, ~150 pagine | "2+ commerciali" passa da ignoto a contato | da fare |
| 7 | red team sui soli Tier A | agent, ~150 chiamate | può solo bocciare o rimandare, mai promuovere | da fare |
| 8 | dossier di chiamata per Tier A | generatore | 6 domande precompilate con quello che già sappiamo | da fare |
| 9 | validazione umana | operatore | i 50 punti mancanti si assegnano qui | da fare |
| 10 | Ravenna e Ferrara | `icp-campaign-run.mjs` | 17 e 52 righe sono sotto-sorgentate, le altre sette province stanno fra 95 e 822 | da fare |

Nota sull'unità 4. Il ~66% è una **stima, non una misura**, e va letta al ribasso: il 71% di
successo da cui deriva è il tasso di prima passata su tutta la popolazione, mentre le 477 righe da
riprovare sono selezionate proprio perché una passata l'hanno già fallita. Quel tasso su quella
popolazione è quasi certamente più basso. Non c'è modo di saperlo senza lanciarla.

### Cosa fa fan-out e cosa no

Il disegno proposto mette 3-5 agent per azienda su 2498 aziende, cioè circa diecimila chiamate a
modello. Le unità 1, 2 e 3 fanno lo stesso lavoro con **zero** chiamate a modello, perché estrarre un
pixel da un HTML non è un compito di giudizio: è una regex, e una regex dà la stessa risposta ogni
volta, che è precisamente ciò che la trasforma in evidenza invece che in opinione.

Il fan-out serve dove serve giudizio, e lì il numero di unità è già scremato dai gate deterministici:

- **unità 6 e 7**: circa 150 aziende, non 2498. Un agent per azienda, in parallelo, con il red team
  su un modello diverso da quello che ha prodotto il punteggio.
- **unità 5**: 258 righe, un solo passaggio.

Il red team riceve dati, fonti e punteggio, mai il ragionamento del punteggiatore. E non può
promuovere: `PASS`, `FAIL`, `HUMAN_REVIEW`, come chiesto.

### La forma dei dati, decisa prima della logica

Tre scelte, e sono quelle che rendono il resto ovvio.

**L'evidenza è una lista append-only di fatti atomici, il punteggio è una funzione pura di quella
lista.** Nessun punteggio si salva. Ricalcolare dopo un cambio di policy è un ricomputo, non un
ri-crawl, e due run sugli stessi dati non possono divergere.

**Lo stage non è un campo, è derivato.** `stageFor()` lo ricava dai gate ad ogni run. Lo stato
illegale "status dice CERTIFIED ma un gate ora fallisce" non è rappresentabile.

**Ogni produttore scrive il suo file, il merge avviene in lettura.** `sitecache.jsonl` è chiavato
per dominio, `viescache.jsonl` per P.IVA, la coda si compone leggendo entrambi. Nessun worker
scrive nel dossier di un altro, quindi non serve nessun lock e due filiali che condividono un sito
non possono dissentire su quel sito.

## Livello di rigore, e perché questo

Alto, con due gate strutturali e un censimento invece di un campione dove il censimento costava poco.

La motivazione non è prudenza generica. È che questa campagna ha già prodotto due volte conclusioni
plausibili su codice mai eseguito (C-7) e su una fase che non aveva raschiato niente (C-8), e in
entrambi i casi il costo era zero segnali: il run finisce, i numeri sembrano ragionevoli, la
conclusione è falsa. Da qui i due gate:

- **la classe di pagina viene prima dei segnali.** Un muro anti-bot che risponde 200 azzererebbe
  ogni segnale e sarebbe indistinguibile da un'azienda senza funnel. Trovato mentre scrivevo lo
  script: `btimpiantisrl.it` serve 134 KB a questo script e 403 a un curl.
- **il verdetto di ditta individuale richiede un indizio positivo.** La prima versione del
  classificatore leggeva `RUBINO COSTRUZIONI SOCIETA' A RESPONSABILITA' LIMITATA` come ditta
  individuale, cioè come reiezione Anti-ICP. Quattro nomi su trenta. Un classificatore che
  trasforma una S.R.L. in un freelance è peggio di nessun classificatore.

Nessuna soglia di questo documento si autocertifica "misurata". Ognuna nomina lo script che la
riproduce, che è la lezione di C-10.

## Cosa ha cambiato la review incrociata

Il trail e i due script sono passati sotto un reviewer su una famiglia di modelli diversa, che ha
rieseguito il gate per conto suo e ha replicato le misure sulle cache reali. Tre difetti alti, tutti
nella direzione costosa, cioè cancellare lead veri:

1. **La congiunzione anti-e-commerce viveva in due posti e i due non erano d'accordo.** Il funnel
   chiedeva piattaforma **e** carrello, `criteriaFromSignals` scattava sul solo carrello. Riprodotto
   sulla cache: quella metà OR colpiva 26 siti su 200, 17 dei quali senza nessuna piattaforma. Ora
   la congiunzione sta in una sola tabella, `COMPOUND_CRITERIA`, e un test vieta che un criterio
   abbia due proprietari.
2. **Un outage di VIES diventava "P.IVA non registrata", scritto in cache e mai più ricontrollato.**
   `MS_UNAVAILABLE` e `TIMEOUT` non erano nella lista dei retry e cadevano nel percorso di successo
   con `isValid: false`. Cinque minuti di servizio giù avrebbero prodotto reject definitivi senza
   lasciare traccia. Ora solo `VALID` e `INVALID` sono conclusivi; tutto il resto è inconclusivo.
3. **Il classificatore metteva università e cooperative fra le ditte individuali.** Rieseguito sulle
   708 risposte valide: `UNIVERSITA' DI BOLOGNA`, `EN.A.I.P DELLA PROVINCIA DI PIACENZA`,
   `FORMA FUTURO`, `ISCOM ACADEMY`, `L'ARIOSTO S.C.R.L.`, `ATTALFERR B.V.`. Le ultime due mancavano
   dalla tabella, le altre passavano dal test di forma perché `DI` matchava un luogo. Corretto: i
   verdetti ditta individuale sono scesi da 103 a 85, cioè **18 aziende reali sono tornate fuori dal
   percorso di reject**.

Più tre difetti medi chiusi: la catena AND era calcolata da una sonda con definizioni proprie
diverse da quelle spedite (la forma di C-7), i marker di pagina matchavano "coming soon" in
qualunque punto di 400 KB declassando siti vivi, e un dominio andato in timeout una volta restava un
verdetto permanente. Ora la catena la stampa il funnel dalla tabella dei pesi, i marker guardano i
primi 12 KB, e `--retry-failed 1` riaccoda quello che non ha risposto.

## Decisioni che restano all'utente

1. **La modalità di policy.** `hybrid_high_ticket` è l'unica compatibile con il file sorgentato. Con
   `strict_b2b` la lista utile scende a circa venti righe su 2498, e sono i 23 record di consulenza
   aziendale più qualche agenzia per il lavoro.
2. **Ravenna e Ferrara.** 17 e 52 righe contro 95-822 delle altre sette. Sorgentarle ora oppure
   accettare che la resa non è uniforme sulla regione. Rimini e Forlì-Cesena non sono più un
   problema di sourcing: erano già sul disco, ora sono nel file.
3. **La soglia di Tier A.** Oggi 30 su 50 osservabili. Alzarla riduce le chiamate e alza la
   probabilità per chiamata; abbassarla fa il contrario. È una scelta di capacità dell'operatore, non
   un fatto misurabile.
4. **Ad Ads Library non si può chiedere il segnale paid su scala.** Il connector Meta lo vieta
   esplicitamente per l'estrazione bulk. Il pixel sul sito è il sostituto lecito e osservabile, ma
   prova che un tag è installato, non che una campagna è viva oggi. La verifica "campagna attiva
   adesso" resta un controllo manuale sui pochi Tier A.

# Handoff — bug dell'estensione trovati sotto carico reale (2026-08-27/28)

**Contesto.** Ghost Map Pro v9.13.0, pilotata da Claude Code via CDP su un profilo
Chrome persistente, per una campagna di sourcing B2B sull'Emilia-Romagna. Il carico
è quello che ha fatto emergere questi difetti: **6.149 aziende in IndexedDB, 4.192
siti raschiati, ~14 ore di run continui**. Nessuno di questi bug si vede in una
sessione manuale di dieci minuti.

**Chi legge questo documento deve leggere prima §0.** Non è cerimonia: senza quel
passo, ogni verifica che farai può parlare di codice che non è mai stato eseguito.

---

## §0 — PRIMA DI TUTTO: stai eseguendo il codice che credi?

Su un **profilo Chrome persistente**, MV3 conserva il corpo dello script del service
worker (e dei suoi import statici) in `<profilo>/Default/Service Worker/ScriptCache`.
`Extensions.loadUnpacked` **non lo invalida**. Un Chrome lanciato ex novo esegue la
compilazione di quando la cache è stata scritta, non i file su disco.

Misurato con `Debugger.getScriptSource` su tre cloni APFS dello stesso profilo:

| braccio | rimosso dal profilo | sorgente parsato |
|---|---|---|
| A | niente | 192.739 char — fix **assente** |
| B | `Code Cache` + `Extension Scripts` | 192.739 char — fix **assente** |
| C | **solo `Default/Service Worker`** | 193.992 char = disco — fix **presente** |

Due trappole che rendono il problema invisibile:

1. **`fetch(chrome.runtime.getURL(...))` non lo rileva.** Legge il FILE e concorda
   col disco anche quando il modulo in esecuzione no. È stato il mio primo test ed
   era vuoto. L'unica fonte che risponde è `Debugger.getScriptSource`.
2. **`import()` è vietato in un service worker** dalla spec, quindi non puoi
   interrogare il modulo per esporto. Serve il dominio `Debugger`.

**Costo pagato:** due run interi interpretati come evidenza su un fix (YIELD-01b)
che non era nel binario, più una riga di trail marcata REFUTATA sulla base di quei
run. Vedi `docs/campaigns/RETRO_2026-08-27.md` §C-7.

**Come stare al sicuro.** `scripts/icp-area-run.mjs` lo chiude da sé:
`purgeServiceWorkerScriptCache()` (`:210`) cancella `Default/Service Worker` prima
del lancio — l'IndexedDB sta in `Default/IndexedDB`, cartella sorella, quindi non
si perde niente — e `verifyLoadedBuild()` (`:232`) confronta il sorgente parsato di
ogni script col disco e **aborta il run** se differisce.

> **Regola operativa:** non credere a nessun run che non abbia
> `build verified — N extension scripts match disk` nel log.

---

## BUG-1 — `hasWebsite` indicizzato come booleano: "Extract Websites" non poteva funzionare · **RISOLTO**

**Severità:** alta. Una funzionalità intera inerte, con la UI che ne pubblicizzava
il lavoro.

### Sintomo
`extract_missing_websites` risponde `found: 0` in pochi secondi, mentre il badge del
sidepanel indica **1.635** aziende da lavorare.

### Evidenza
Interrogando l'estensione dal vivo:

```
get_businesses_without_website => {"error":"Failed to execute 'only' on 'IDBKeyRange':
                                   The parameter is not a valid key",
                                   "status":"error"}
```

### Causa
`MIGRATIONS[3]` (`lib/db.js:170`) stampava `hasWebsite` come **booleano** e creava un
indice su quel campo; `getBusinessesWithoutWebsite()` (`lib/db.js:964`) chiedeva
`IDBKeyRange.only(false)`. La spec IndexedDB ammette come chiavi solo **number,
string, Date, ArrayBuffer, Array**. Un booleano non è tra questi, e il danno è doppio:

1. `IDBKeyRange.only(false)` **solleva un'eccezione** — la query non torna mai nulla;
2. un record il cui valore di key path non è una chiave valida **non viene indicizzato
   affatto**. La metà "senza sito" dell'indice **non è mai esistita**: anche riparando
   solo la query, il risultato sarebbe rimasto vuoto finché ogni record non fosse
   stato riscritto.

**Perché è passato inosservato per mesi.** Il badge della UI calcola
`totale − withWebsite` senza mai toccare l'indice. Il numero mostrato all'utente e il
numero che il backend riesce a enumerare venivano da due strade diverse, e solo una
delle due era rotta.

### Fix
- `_deriveHasWebsite()` (`lib/db.js:273`) ritorna `1`/`0`, non `true`/`false`.
- La query cerca `IDBKeyRange.only(0)` (`lib/db.js:986`).
- `MIGRATIONS[3]` deriva ora attraverso lo stesso helper invece di calcolarsi il
  booleano per conto suo — una sola fonte di verità.
- **`MIGRATIONS[5]`** (`lib/db.js:219`) riscrive i record già marcati.
- `lib/config.js:58` — versione DB **4 → 5**, altrimenti la migrazione non parte.

### Verifica eseguita
Migrazione su database reale, con backup dell'IndexedDB fatto prima:

```
Running migration v5: Re-stamp hasWebsite as a numeric key (booleans cannot be indexed)
✅ Re-stamped hasWebsite as numeric on 6149 records
[WEBSITE EXTRACTOR] Worker 2 processing: ... (215/1635)
```

`tests/run-website-index-key-node.mjs` — 21 assertion, verificate RED-on-revert (4
falliscono rimettendo il booleano). Il test asserisce sulla **proprietà** (`la chiave
derivata deve essere di un tipo indicizzabile`), non sul letterale `1`, quindi
intercetta anche un futuro refactor che rimetta un booleano, un symbol o `null`.

### Resa reale della funzionalità, una volta riparata — leggila prima di pianificarci sopra
La funzione ora **funziona**, ma su un corpus proveniente da Maps rende pochissimo:
**4 siti trovati su 424 aziende lavorate, lo 0,9%**. Proiettato sulle 1.635, sono ~15
URL nuovi, cioè ~9 email in più al tasso misurato del 63%.

Questo **non toglie valore al fix** — una funzionalità che risponde `0` per un difetto
di indicizzazione va riparata comunque, e finché era rotta nessuno poteva sapere se la
resa fosse 1% o 50%. Ma serve a dimensionare le aspettative: **io stesso avevo stimato
"se ne recupera anche solo metà, ~500 email in più", ed era sbagliato di due ordini di
grandezza.** Quelle 1.635 aziende, in larghissima parte, un sito non ce l'hanno
davvero. Se cerchi copertura email, la leva è il sourcing di più aziende, non il
recupero di URL mancanti.

### Cosa NON ri-derivare
- Che il badge `1635` sia affidabile come indicatore dello stato dell'indice: non lo
  consulta, lo calcola come `totale − withWebsite`.
- Che valga la pena rilanciare "Extract Websites" sperando in una resa migliore: è
  misurata, vedi sopra.

---

## BUG-2 — Un job dello scraping può appendersi e bloccare la coda per sempre · **APERTO — rete di sicurezza applicata, causa radice non identificata**

**Severità:** alta sotto carico. Il mio driver lo aggira; l'estensione no.

### Sintomo
La coda si ferma con `1 active + 298 pending` persistito **identico per due ore**,
service worker vivo (keepalive attivo, auto-save regolare), nessuna tab di scraping
aperta, zero avanzamento.

### Evidenza
Analisi del log del service worker di quel run: su **202 job avviati, 201 conclusi e
uno no** — `job_1787855884856_7vx6w8n9y` ("Piscina Comunale" → `gsverolese.it`),
avviato alla riga 58 del log e mai più menzionato. Un riavvio del browser sblocca
(pending 296 → 289 in venti secondi), quindi lo stallo è nel job, non nei dati.
**Si è ripetuto almeno tre volte** nella stessa sessione.

### Causa
`JobQueue._executeJob()` (`background/jobQueue.js:793`) fa:

```js
const result = await job.fn();   // :819 — nessun timeout
```

`Promise.race` compare **zero volte** in tutto `background/jobQueue.js`. Lo slot
viene occupato sincronicamente prima dell'esecuzione (`:749`) e liberato solo nel
`finally`, che non gira mai se `job.fn()` non si risolve. **Non esiste nessun reaper**
dei job attivi rimasti indietro.

I timeout esistono alle foglie — la fetch HTTP aborta a 8s con `AbortController`
(`background/email-scraper-v2.js:1144`), il parsing offscreen ha il suo — ma **non al
livello del job**. Basta un solo await interno che non si risolve e quello slot è
perso per sempre.

### Cosa NON ri-derivare
- **Non è la creazione del documento offscreen.** Verificato: `createDocument()` è
  tornata con successo e l'offscreen ha risposto al ping al primo tentativo.
- **Non è `SitemapDiscovery.fetchAndParse()`.** L'ultima riga scritta dal job appeso
  è lo scarto di una sotto-sitemap cross-origin (`www.gsverolese.it` contro
  `gsverolese.it`), ma ho letto quella funzione: **ogni ramo ritorna**, incluso
  quello. Quella riga è dove finisce il *logging*, non dove si è fermata
  l'esecuzione.

**Quale await si appenda resta non identificato.** Serve strumentare il percorso di
`scrapeEmailForBusiness` con un log per step, o mettere il timeout e leggere lo stack
al momento dell'abort.

### Fix applicato (rete di sicurezza; causa radice ancora aperta)
1. `background/jobExecutionSafety.js:16-82` applica un timeout per-job di cinque minuti, con errore `JOB_TIMEOUT`, callback `onTimeout`, pulizia del timer e guardia contro completamenti tardivi.
2. `background/jobQueue.js:529-583` aggiunge il reaper periodico; `:850-863` registra `startedAt`; `:900-1137` protegge contabilità, slot, ledger e indice dagli esiti tardivi o dalle sostituzioni dello stesso job.
3. `background/jobQueue.js:1601-1632` conserva il timestamp nel ledger e `:2039-2042` arresta il reaper durante lo shutdown.
4. `background/index.js:219-244` e `:2226-2250` propagano il contesto di esecuzione; `background/email-scraper-v2.js:1418-1423` e i marker `SCRAPE STEP` alle tappe del percorso rendono visibile l'ultimo await raggiunto.

Il timeout è volutamente generoso: è l'ultima difesa sopra ai timeout delle foglie e lascia il lavoro sottostante libero di terminare. Il reaper recupera anche gli active entry vecchi non più agganciati a un'operazione viva.

### Verifica eseguita
`tests/run-jobqueue-timeout-reaper-node.mjs`: GREEN **11/11**. RED-on-revert del solo seam: **3 passati, 8 falliti, 11 totali**, exit 1. `npm test` con il runner incluso: **173/173 runner, 0 falliti** (baseline con runner parcheggiato: **172/172**).

**Causa radice:** **no, non identificata**. L'evidenza disponibile dimostra uno slot perso quando `job.fn()` non si risolve, ma non quale await interno di `scrapeEmailForBusiness` abbia causato il caso reale; la nuova traccia per step serve al prossimo run.

### Mitigazione attiva lato tooling
`scripts/icp-area-run.mjs`, `DRAIN_STALL_POLLS = 60` (`:350`): cinque minuti di stato
identico e il driver lo dichiara, manda `stop_email_scraping` e riaccoda. Verificato
in produzione — `queue wedged at pending=141 active=1 ... for 5 min` seguito dalla
ripresa. **Questo non è un fix del bug**, è un cerotto esterno: chiunque usi
l'estensione dalla UI subisce lo stallo senza accorgersene.

---

## BUG-3 — Coda in stallo con zero worker, e il guard impedisce di ripartire · **RISOLTO**

**Severità:** media-alta. Deadlock che richiedeva il riavvio del browser.

### Sintomo
`pending=142, active=0` — job in attesa e nessun worker che li prendeva. La coda
non ripartiva da sola e `start_email_scraping` rispondeva `already_running` perché
il guard contava anche i soli job pendenti.

### Causa
Il vecchio guard in `background/index.js` rifiutava ogni coda non vuota. Inoltre,
quando il loop era uscito lasciando `isProcessing=true`, `JobQueue.start()` faceva
un early return. `isPaused=true` è invece una pausa esplicita dell'utente;
`circuitOpen=true` e `_stoppedByCircuit=true` sono una sospensione del circuit
breaker; `_cancellationRequested=true` è il token di stop della fase di accodamento.
Nessuno di questi stati intenzionali va forzato.

### Impatto misurato
La fase 2 si era chiusa con **452 aziende non raschiate** per questo motivo, non per
il cap di tempo.

### Fix
- `background/emailStartDecision.js:3-18` separa `active` reale, coda vuota,
  pausa esplicita, circuit hold e coda incastrata.
- `background/index.js:1969-2003` usa la decisione: `active > 0` resta
  `already_running`; `pending > 0, active === 0` riparte con `resumed` senza
  chiamare `getBusinessesForEmailScraping()` e senza riaccodare job.
- `background/jobQueue.js:292-308` aggiunge `forceRestartWorkers()`: rifiuta
  pausa, circuit breaker, job attivi, coda vuota e mutex occupato; resetta i flag
  stale (`isProcessing`, `_cancellationRequested`, `_jobsAddedDuringProcessing`)
  e rientra nel loop esistente.
- `ui/sidepanel.js:734-759` e `scripts/icp-area-run.mjs:461-466` trattano
  `resumed` come continuazione riuscita e gli stati held come non avviati.

### Verifica eseguita
- RED prima della fix: `node tests/run-email-queue-restart-node.mjs`, exit 1,
  **3 passed / 7 failed** contro il vecchio guard.
- GREEN finale: stesso runner **30 passed / 0 failed**; regressioni S6
  **22 / 0** e R2 **37 / 0**.
- RED-on-revert: decisione originale ripristinata in modo temporaneo, exit 1,
  **3 passed / 9 failed**; il file corretto è stato ripristinato.
- `npm test` prima: **170/170 runner, 0 failed**. Dopo: **171/171 runner,
  0 failed**.
- Nessun commit o push eseguito. BUG-2, BUG-4 e BUG-5 non sono stati toccati.

---

## BUG-4 — Backlog del service worker su `business_found`: i run lunghi degradano 7× · **APERTO**

**Severità:** media. Il ginocchio temporale/backlog degradation non è risolto né
dimostrato: serve ancora un run reale e lungo su Google Maps. La mitigazione attiva
resta `scripts/icp-campaign-run.mjs`, con work unit provincia × keyword.

### Evidenza
Sourcing di Piacenza, 12 tab, 15 keyword. Durata dei batch nel tempo:

```
~200s ×11 batch  →  837s  →  1234s  →  905s  →  979s  →  1446s
```

Non è throttling e non è il numero di card per batch (il batch con 1199 card girava a
197s, quello con 1087 a 1446s). Il ginocchio è **temporale**: intorno alle 132
ricerche / 37 minuti.

| segnale | valore |
|---|---|
| messaggi `business_found` | 32.886 |
| aziende distinte | 3.941 → **ogni card rilavorata 8,3×** |
| passaggi in `Already exists, nothing to merge` | 24.836 (**76%**) |
| `Message channel timeout ... business_found` | 8.400 |
| timeout nel primo quinto del run | **0**, poi ~1.400 per decimo, costanti |

Un browser fresco è veloce **ogni volta**.

### Riduzione del lavoro ridondante
La deduplica lato mittente in `content/gmb/index.js:14`, `content/gmb/index.js:22`,
`content/gmb/index.js:308` usa identità e contenuto già inviato. Le ripetizioni identiche
non attraversano il confine; un'osservazione con un campo nuovo parte ancora, quindi
restano coperte sia la semantica fill-holes sia l'arricchimento progressivo. La riduzione
del traffico ridondante è quella osservata dal runner offline, circa **76% di messaggi
saltati**. La compatibilità con `enrichmentRetryQueue` resta coperta: il percorso
`business_found`/`business_enrichment` conserva la sua finestra di retry e il merge
dei campi.
Il runner offline misura in modo riproducibile 25 osservazioni, 6 invii e 19 ripetizioni soppresse: 19/25 = **76%**. È una misura del traffico ridondante, non una prova della risoluzione del ginocchio temporale.

### Strumentazione
Il service worker registra ora, per finestra temporale, messaggi ricevuti, scritture
e timeout (`background/index.js:849`, `background/index.js:857`,
`background/index.js:962`; log della finestra a `background/index.js:205`).
Questo permette di vedere dal log se il backlog rientra o resta attivo.

### Stato e lavoro ancora richiesto
La firma osservata nei run brevi (timeout che rientrano a zero) e quella dei run lunghi
(timeout persistenti) restano ipotesi diagnostiche, non una chiusura del bug. Il
ginocchio temporale/backlog degradation è **NON RISOLTO E NON PROVATO**. Serve un run
reale e lungo su Google Maps, con il log per finestra, prima di cambiare il verdetto
**APERTO**. La mitigazione a work unit provincia × keyword resta attiva.

### Attenzione a un falso positivo che ho prodotto io
Ho contato `429` nel log del SW e ne ho trovati 1.319, concludendo "rate limiting".
**Era sbagliato**: il grep matchava `5429px` nelle righe di altezza tab e i place ID.
Non c'è evidenza di rate limiting HTTP. Se conti codici di stato in questi log, ancora
i pattern.

## BUG-5 — L'interstiziale `/sorry` di Google si conta come "nessun sito" · **RISOLTO**

**Sintomo che l'ha fatto emergere.** L'utente vede in Chrome il flag "non sono un robot".
Nel log del service worker questo non compare quasi: 12 righe `🤖 CAPTCHA detected` su
1232 aziende processate, cioè l'1%. Il log dice che va tutto bene. Non è vero.

**Misura diretta, non dedotta dal log.** Campionando `/json/list` ogni 1,5 s per 90 s e
contando le schede *distinte*:

```
schede place distinte viste : 87
  caricate normalmente      : 73
  redirette su /sorry       : 14   → 16%
```

Trenta minuti dopo, allo stop, 3 schede su 6 erano `/sorry`: **50%**. Le URL `/sorry`
cambiano a ogni campione, quindi non sono schede piantate — sono redirect freschi, uno
per azienda.

**Perché il log non lo vede.** `captchaDetectionHook` ([lib/NavigationHooks.js:342](../lib/NavigationHooks.js#L342))
cerca marcatori nell'HTML: `g-recaptcha`, `unusual traffic`, `verify you are human`.
Ma la pagina `/sorry` servita a un browser in italiano dice *"Le nostre norme rilevano
traffico insolito"*: **nessuno di quei marcatori è in italiano**. E soprattutto quel hook
non sta nemmeno nel percorso: `extractWebsiteFromGMB`
([background/website-extractor.js:450](../background/website-extractor.js#L450)) apre un
popup, aspetta il load e inietta `extractWebsiteFromPage` nel DOM. **Non guarda mai
`tab.url`.** Su `/sorry` l'elemento del sito non c'è, la funzione iniettata torna `null`,
e il worker esegue il ramo *lieto*:

```js
} else {
    logger.info(`[WEBSITE EXTRACTOR] ✗ No website found`);
}
workerFailures.set(workerId, 0);   // ← lo streak si azzera: il guard non scatterà mai
stats.processed++;
```

Un blocco è **indistinguibile** da "questa azienda non ha davvero un sito", e per giunta
azzera il contatore di fallimenti consecutivi che dovrebbe abortire il batch.

**Il tell che avrei dovuto leggere prima: il throughput accelera.** Da ~15 aziende/min a
~70/min in pochi minuti. Una pagina Maps vera è pesante, `/sorry` risponde all'istante.
*Se un raschiatore va improvvisamente più veloce, sta fallendo più in fretta.*

**Cosa NON è successo, e conta.** Il ramo "no website" non scrive nulla nel DB: niente
flag "già controllato", `hasWebsite` resta 0. Quindi **nessun record è corrotto** e le
aziende restano tutte eleggibili per un passaggio futuro. Il danno è tempo sprecato e
credito bruciato con Google, non dati falsi in mano al commerciale.

**Fix applicato.** In `extractWebsiteFromGMB`, dopo `waitForTabLoad`, il codice legge
`(await chrome.tabs.get(tabId)).url` e classifica l'URL finale. `/sorry` e `/recaptcha`
su un host Google generano un errore dedicato invece di tornare `null`, quindi il
worker entra nel ramo `catch`, incrementa `stats.blocked` e alimenta lo streak del
worker. L'URL è un segnale indipendente dalla lingua della pagina.

**Resa reale, misurata alla fine.** 6 siti trovati su 1232 processati = **0,5%**. Anche
senza blocco questo passaggio non ripaga: sui 1635 totali sono ~8 URL, forse 5 email.
Chi pianifica su questa funzionalità lo faccia con questo numero, non con l'intuizione.

### Fix

La decisione pura in `background/websiteExtractionDecision.js:22` usa `URL` e riconosce
solo i segmenti di percorso Google `/sorry` e `/recaptcha` (`:34`); evita sia il falso
`no_website` sia i falsi positivi `/sorry-not-a-block`, `/recaptchav3` e
`/recaptcha-docs`. URL assenti, malformati e redirect `consent.google.com` seguono il
fallback basato su `websiteFound`.

`background/website-extractor.js:490` legge l'URL della scheda dopo il load e
`background/website-extractor.js:492` applica la classificazione. Un blocco solleva
`GOOGLE_BLOCKED` (`:495`), salta l'iniezione DOM, chiude il popup nel catch e viene
contato separatamente in `stats.blocked` (`:315`); lo stesso contatore per-worker che
gestisce gli altri errori alimenta `MAX_CONSECUTIVE_FAILURES` (`:326`). Il completamento
logga tutti e quattro i contatori (`:365`).

Il `captchaDetectionHook` mantiene i marcatori inglesi e aggiunge quelli italiani,
compreso `traffico insolito`, in `lib/NavigationHooks.js:342` e `:357`. Questo hook è
secondario: il percorso BUG-5 usa l'URL finale.

### Verifica eseguita

- RED prima della fix: `tests/run-website-extractor-sorry-node.mjs` — **14 passati,
  6 falliti, 20 totali, exit 1**.
- Baseline con il runner RED parcheggiato: `npm test` — **171/171 runner passati,
  0 falliti**.
- GREEN focalizzato dopo la fix: `tests/run-website-extractor-sorry-node.mjs` —
  **39/39**; `tests/run-website-extractor-circuit-breaker-node.mjs` — **25/25**;
  `tests/run-website-extractor-timeout-node.mjs` — **23/23**.
- RED-on-revert finale: il classifier pre-fix ha prodotto **32 passati, 7 falliti,
  39 totali, exit 1**; il modulo corretto è stato ripristinato e verificato con lo
  stesso hash.
- Suite completa dopo la fix: `npm test` — **172/172 runner passati, 0 falliti**.
- Il nuovo runner importa la decisione pura (`tests/run-website-extractor-sorry-node.mjs:8`),
  verifica il percorso reale del popup (`:196`) e il worker reale con `stats.blocked`
  (`:225`). Il test del breaker copre l'errore dedicato e lo streak per-worker
  (`tests/run-website-extractor-circuit-breaker-node.mjs:71`).

---

## Difetti del tooling, non dell'estensione (chiusi, per completezza)

| id | difetto | fix |
|---|---|---|
| C-8 | `start_email_scraping` chiamato una volta sola: con job residui rispondeva `already_running` e il driver lo leggeva come successo — **756 aziende non raschiate, zero segnali** | `runEmailScraping` riscritta a drain-then-start a round |
| C-9 | `--scrapeSites 0` non impediva al SW di riprendere la coda persistita al boot | il driver manda `stop_email_scraping` se trova job accodati |
| C-10 | la stima della campagna era `batches × 32 s`, dichiarata "measured on a real Rimini run, not a guess" — **sbagliata di 6,4×** (21,8 h contro 139,5 reali) | `SECONDS_PER_BATCH_6_TABS = 205`, cronometrata, con la provenienza accanto |
| C-12 | il drain loop aspettava `pending===0 && active===0` senza timeout: un hang, aggravato da un log che stampa solo sui cambiamenti | `DRAIN_STALL_POLLS = 60` |
| C-13 | `chrome.runtime.sendMessage` invocato **dal service worker** non arriva mai al listener dello stesso service worker: `stop_website_extraction` rispondeva `"The message port closed before a response was received."` e l'estrazione continuava. Il driver interpretava il port chiuso come fire-and-forget riuscito | mandare i messaggi di controllo da un contesto *pagina* (il sidepanel), dove `sendMessage` raggiunge davvero il SW e ritorna `{"status":"stopped"}` |

---

## Stato di verifica

- Suite: **170/170**.
- Ogni fix di questa sessione è stato verificato **RED-on-revert**: rimettendo il
  difetto, il test fallisce. Un test che passa sia col bug sia senza non è un test —
  è successo davvero in questa stessa sessione (le otto assertion pure su
  `_batchYield` passavano mentre YIELD-01b era rotto).
- File toccati in produzione: `lib/db.js`, `lib/config.js`, `background/area-search.js`.
- **Non committato, non pushato.**

## Tre regole che questa sessione ha pagato per imparare

1. **Il fix è su disco ≠ il fix è in esecuzione.** Prima di interpretare un run,
   leggi il sorgente *parsato*, non il file.
2. **Un'attesa senza timeout non è un'attesa, è un hang che non hai ancora
   incontrato.** E un log che scrive solo sui cambiamenti va progettato sapendo che
   il caso interessante è proprio quello in cui non cambia niente.
3. **Un conteggio che conferma la tua prima ipotesi va guardato due volte.** Il grep
   dei `429` mi ha dato la risposta che volevo, e ho scritto una diagnosi sbagliata
   prima di leggere le righe.

## Riferimenti

- `docs/campaigns/RETRO_2026-08-27.md` — 12 correzioni con evidenza per ciascuna
- `docs/campaigns/ICP_DELERA_EMILIA_ROMAGNA_TRAIL.tsv` — 94 righe, ogni decisione con
  la sua evidenza e un verdetto (VERIFIED / DECISO / REFUTATA)

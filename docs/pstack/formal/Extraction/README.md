# Estrazione · la pausa dei siti si perde al risveglio

Su `1d362ad` l'operatore può mettere in pausa la ricerca dei siti, poi il service worker riparte e apre una nuova scheda senza il comando Resume. Il caso riguarda le attività che attendono ancora un sito. La ricerca email è una seconda azione esplicita sul sito disponibile.

[Modello](Extraction.tla) · [Configurazione](Extraction.cfg) · [Diagramma Mermaid](chart.mmd) · [Rapporto pstack](report.md) · [Traccia TLC originale](tlc.out)

## Riproduzione

Dalla radice con Node 22.23.0, l'uscita 0 indica che il difetto è stato **riprodotto**.

```sh
node docs/pstack/formal/Extraction/replay.mjs
```

1. Con un batch attivo, mettere in pausa la ricerca siti. La sessione conserva `isRunning=true`, `isPaused=true`, `shouldStop=false`.
2. Scaricare il worker lasciando intatta la sessione.
3. Al risveglio il modulo legge la pausa e programma un nuovo batch. La routine di avvio scrive `isPaused=false`.
4. Il primo worker richiede una nuova finestra per l'attività di prova, senza che nessuno abbia premuto Resume.

Il [replay](replay.mjs) importa due volte il modulo di produzione con URL diversi, congela la lettura del vecchio worker e mantiene il medesimo storage simulato. Il DB della seconda istanza restituisce un'attività sintetica. La [ricevuta](replay.txt) mostra il cambio di stato e una chiamata intercettata a `chrome.windows.create`. Nessun popup reale, nessuna richiesta di rete, nessuna misura della frequenza di eviction in Chrome.

## Passaggi nel codice

| Passaggio | Decisione nel prodotto |
|---|---|
| Controlli | [Il pannello](../../../../ui/sidepanel.js#L668) alterna Pause e Resume. [Il dispatcher](../../../../background/index.js#L1377) espone anche Stop come messaggio senza pulsante dedicato. [Le tre operazioni](../../../../background/website-extractor.js#L98) aggiornano la sessione e la copia locale. |
| Riavvio | [Il ripristino](../../../../background/website-extractor.js#L394) rispetta `shouldStop`. [L'avvio](../../../../background/website-extractor.js#L171) impedisce due loop nella stessa istanza ma inizializza sempre la pausa a falso prima di consultare il DB. |
| Sito | [Il pool](../../../../background/website-extractor.js#L260) controlla la pausa prima del prelievo. [Il popup](../../../../background/website-extractor.js#L474) apre la scheda Maps. [La classificazione](../../../../background/websiteExtractionDecision.js#L22) distingue un blocco da un sito assente. Solo il sito trovato viene unito al record. Cinque errori consecutivi dello stesso worker fermano il batch. |
| Email | [Il controllo di dominio](../../../../background/email-scraper-v2.js#L1472) restituisce un errore riprovabile alla [coda](../Queue/README.md). [Home e sitemap](../../../../background/email-scraper-v2.js#L1530) procedono insieme. Un contatto affidabile può [chiudere la ricerca prima](../../../../background/email-scraper-v2.js#L1611). |
| Parser | [Il background](../../../../background/index.js#L2301) invia HTML al [parser fuori schermo](../../../../offscreen/parser.js#L90). Setup fallito, 15 secondi trascorsi, errore, mittente di risposta errato o ID fornito ma diverso portano al parser diretto. L'assenza di ID è accettata. |
| Ultimo tentativo | [La scheda di fallback](../../../../background/email-scraper-v2.js#L1984) viene tentata in assenza di email statiche anche senza errore di rete. Una risposta utile cancella l'ultimo errore. [L'unione](../../../../background/email-scraper-v2.js#L2082) usa [la patch dei risultati](../../../../lib/businessUpdates.js#L53) e distingue contatto, ricerca vuota e ricerca con errore. |

## Cosa ha verificato TLC

41 stati e 73 passi. `PauseSurvivesWake` rileva l'apertura dopo una pausa mai revocata. Tengono `StopSurvivesWake` per l'arresto esplicito, `NoTabAfterMail` per la scelta della scheda di fallback e `AccuratePatch` per l'esito scritto dalla singola patch. TLC non rileva blocchi. Il [controllo negativo](negative.patch) tratta un contatto trovato come ricerca vuota e [viola la proprietà](negative.md) dopo sette passi.

Il modello segue una sola attività ancora da prelevare, poi un sito e un tentativo email. L'intenzione dell'operatore resta distinta dalla pausa letta dal worker. Le azioni della prima fase vengono valutate ai confini tra le chiamate, assumendo sessione funzionante, dati disponibili e nessun altro comando durante il ripristino. Si aggregano errori, pagine e parser senza modellare contenuto, captcha, soglia per worker, arresto durante una scheda già aperta, errori IDB, ramo speciale di errore Cloudflare, social e dati fiscali. `empty` significa che la patch non aggiunge una nuova causa di errore. Un errore già memorizzato può restare nel record. Nessuna prova sulla correttezza degli indirizzi estratti. La [vista](view.mjs) conserva tutti i rami tra le fasi. Gli 11 passi interni comprendono la permanenza negli stati finali. Le frecce che partono dal worker sospeso dipendono dai flag persistiti.

Eseguiti con esito positivo i test Node [stato](../../../../tests/run-website-extractor-state-eviction-safe-node.mjs), [blocco Maps](../../../../tests/run-website-extractor-sorry-node.mjs), [soglia per worker](../../../../tests/run-website-extractor-circuit-breaker-node.mjs), [offscreen](../../../../tests/run-offscreen-manager-lock-pattern-node.mjs) e [dati fiscali](../../../../tests/run-business-updates-piva01-node.mjs). Il primo usa un simulatore e verifica il riavvio attivo con pausa falsa. Nel replay la pausa è vera e si esegue il modulo reale.

## Rigenerazione

Dalla radice, con la versione Codex 0.15.51 di pstack, eseguire il controllo in una nuova cartella temporanea. Leggere il rapporto anche quando il generatore termina correttamente.

```sh
dir="$(mktemp -d)"
cp docs/pstack/formal/Extraction/{Extraction.tla,Extraction.cfg,view.mjs,negative.patch} "$dir/"
(
  cd "$dir" || exit 1
  sc="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
  "$sc" Extraction.tla --config Extraction.cfg --view view.mjs --out baseline
  patch Extraction.tla < negative.patch && "$sc" Extraction.tla --config Extraction.cfg --view view.mjs --out negative
)
echo "$dir"
```

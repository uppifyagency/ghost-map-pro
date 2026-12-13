# Ricerca per area

**Due chiamate ad avvio sovrapposte possono ottenere entrambe `started`.** Sul commit `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5` il [replay Node](replay.mjs) entra due volte nel primo lotto. Il pannello [disabilita il pulsante](../../../../ui/area-search-modal.js#L622) al primo clic. Il caso richiede due richieste distinte, per esempio da due contesti. Il test copre l'API del modulo, senza verificare la raggiungibilità da due finestre Chrome.

## Controesempio SingleLoop

La ricerca dovrebbe avere al massimo un ciclo attivo. Percorso minimo del [rapporto pstack](report.md) e [traccia TLC](tlc.out) con la configurazione reale del modello.

1. A supera il controllo iniziale e attende la geocodifica.
2. B supera lo stesso controllo mentre A attende.
3. Il centro di A arriva. A imposta lo stato condiviso e il ciclo entra nel primo lotto.
4. Anche il centro di B arriva. B sovrascrive lo stato e avvia un altro ciclo senza ricontrollare il proprietario.

Il [router](../../../../background/index.js#L1351) inoltra l'avvio. Il [controllo](../../../../background/area-search.js#L1066) precede [l'attesa](../../../../background/area-search.js#L1095). La [scrittura](../../../../background/area-search.js#L1145) precede [il lancio](../../../../background/area-search.js#L1162), che installa una [sentinella condivisa](../../../../background/area-search.js#L1956). Il rischio è che due cicli aggiornino la stessa griglia. Non si deducono perdite di dati dal test.

Dalla radice eseguire `node docs/pstack/formal/Area/replay.mjs`. [Esito osservato](replay.txt) con Node 22.23.0, exit 1, `{"first":"started","second":"started","loops":2}`. Si usano due città sintetiche, risposte HTTP controllate, storage vuoto e il primo conteggio DB sospeso per trattenere entrambi i cicli prima dei popup. Una correzione che blocca B prima della geocodifica richiederà di adattare la precondizione del replay.

## Cosa calcola il modello

| Passi | Collegamento all'implementazione e ipotesi |
|---|---|
| Start, Invalid, NoCity, FirstReady | [Validazione](../../../../background/area-search.js#L948), [centro e prodotto punti × parole](../../../../background/area-search.js#L1108), [griglia](../../../../background/area-search.js#L3823). Si fissa una coda di otto lotti nel ramo ordinario per attraversare il taglio al quinto e raggiungere la soglia degli otto vuoti. Il ramo concorrente termina appena compare la collisione e vale anche con un solo lotto. |
| Pause, Begin | [Pausa e ripresa](../../../../background/area-search.js#L3901) cambiano un flag. Il [ciclo](../../../../background/area-search.js#L1969) lo consulta tra lotti. Una richiesta durante il lavoro non interrompe le schede già aperte. |
| Stop, Snapshot, Clean | [Stop](../../../../background/area-search.js#L3982) abbassa il flag e aspetta la sentinella. Se arriva dopo la [lettura del flag](../../../../background/area-search.js#L2346), il lotto conta ancora dopo l'attesa del dettaglio e la [chiusura](../../../../background/area-search.js#L2414). Il [taglio](../../../../background/area-search.js#L2428) sposta cinque lotti nell'offset usato dal [pannello](../../../../background/area-search.js#L3522). |
| Cut, End, Finalize | La [decisione](../../../../background/area-search.js#L1870) e gli [errori](../../../../background/area-search.js#L2309) sono ingressi aggregati. Si ammette saturazione o aborto dal terzo lotto e assenza di risultati dall'ottavo. Le sequenze di resa ed errori sono astratte. Anche dopo Stop la decisione può aggiornare il motivo prima del [riepilogo](../../../../background/area-search.js#L3559). La pubblicazione e il rilascio sono accorpati. |
| Evict, Recover | Si assume un [salvataggio](../../../../background/area-search.js#L427) già riuscito e coerente della sessione attiva. Il [ripristino](../../../../background/area-search.js#L509) e la [chiusura delle finestre orfane](../../../../background/area-search.js#L582) precedono il riaggancio. Un lotto incompleto può ricominciare. |

**268 stati, 465 passi.** Oltre al vincolo violato, TLC verifica progresso mostrato uguale ai lotti contati (`DisplayedProgress`), completamento naturale solo a griglia finita (`FullGrid`), rilascio a fine Stop (`StopAcknowledged`), soglia minima per `no_results` (`NoEarlyEmpty`) e assenza di blocchi strutturali. Il primo giro si ferma sul rosso. Pstack riesegue gli altri controlli e ricostruisce il grafo. [Controllo negativo](TrimFault.cfg) separato con offset disattivato e senza il controllo concorrente per isolare [il salto all'indietro al quinto lotto](trim-fault.md). [Sei runner Node mirati](tests.txt) terminano con codice zero.

Nessuna garanzia di terminazione, fedeltà della geocodifica, riuscita delle API, ripristino da snapshot obsoleti o durabilità delle scritture. La vista aggrega lotti, campionamento del flag, passaggi intermedi di Stop e stati terminali. Sono 122 passi interni, nessun arco nascosto manualmente.

## Riproduzione

Dalla cartella del modello con pstack Codex 0.15.51. Per il controllo sintetico sostituire `Area.cfg` con `TrimFault.cfg` e usare una destinazione nuova.

```sh
out=$(mktemp -d)
"$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart" Area.tla --config Area.cfg --view view.mjs --out "$out"
cat "$out/report.md"
```

[Diagramma Mermaid](chart.mmd)

```mermaid
---
title: "Ricerca per area - avvio, lotti e recupero"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks SingleLoop
    lg1: Path to the SingleLoop bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Configurazione
  s1: Ricerca del centro
  s2: Avvio respinto
  s3: Ricerca attiva
  s4: Due richieste in attesa
  s5: Arresto richiesto
  s6: Pausa richiesta durante il lotto
  s7: Primo ciclo partito, seconda richiesta pendente
  s8: Ripristino della sessione
  s9: Chiusura e riepilogo
  s10: Due cicli sulla stessa griglia
  s11: Ricerca terminata
  s12: Pausa tra lotti
  [*] --> s0
  s0 --> s1: avvia
  s0 --> s2: parametri non validi
  s1 --> s2: centro assente
  s1 --> s3: centro trovato
  s1 --> s4: avvia da un altro contesto
  s3 --> s5: stop
  s3 --> s6: pausa
  s3 --> s8: riavvio del worker
  s4 --> s7: centro trovato
  s5 --> s9: chiudi il lotto or soglia di arresto raggiunta
  s6 --> s3: riprendi
  s6 --> s5: stop
  s6 --> s8: riavvio del worker
  s7 --> s10: arriva anche il secondo centro
  s8 --> s3: ripristina il cursore
  s9 --> s11: pubblica esito e termina
  s6 --> s12: chiudi le schede e conta il lotto
  s3 --> s12: pausa
  s8 --> s12: ripristina il cursore
  s12 --> s3: riprendi
  s12 --> s8: riavvio del worker
  s12 --> s5: stop
  s3 --> s9: soglia di arresto raggiunta or fine griglia
  s6 --> s9: soglia di arresto raggiunta
  s12 --> s9: fine griglia
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s4 bugPath
  class s7 bugPath
  class s10 breaks
  class s10 bugPath
```

# Dalla scheda Maps al servizio in background

Una scheda genera due attività indipendenti. La base viaggia come `business_found`. Il messaggio `business_enrichment` può partire mentre la base è ancora in attesa, oppure dopo la risposta del servizio. **Una conferma definitiva non equivale sempre a un salvataggio.** Anche `rejected` termina la consegna.

## Dove si separano i percorsi

| Transizioni | Codice e significato |
|---|---|
| Observe | [Avvio osservatore](../../../../content/gmb/index.js#L27), [mappa di stato](../../../../content/gmb/observer.js#L185), [estrazione DOM e dati Maps](../../../../content/gmb/observer.js#L1507). Una scheda valida attraversa [processQueue](../../../../content/gmb/observer.js#L1408). La prima osservazione invoca il callback, poi valuta il dettaglio senza attendere la risposta della base. |
| Transient, Queue, Ack | [Deduplica](../../../../lib/businessFoundGuards.js#L82) per identità e contenuto stabile. [Trasporto](../../../../content/gmb/index.js#L307) fino a tre invii immediati contando il primo. Un errore transitorio rimanda di 200 o 400 ms. Una risposta fuori dai [tre stati definitivi](../../../../content/gmb/index.js#L226), un errore definitivo di trasporto o tentativi esauriti portano alla [coda](../../../../content/gmb/index.js#L166). |
| Flush, Defer | [Svuotamento](../../../../content/gmb/index.js#L231) a caricamento, ritorno in primo piano, timer da 60 secondi, uscita o consegna riuscita. Una risposta `init_pending` conserva la voce corrente e sospende le successive. La coda reale conserva al massimo 100 voci. |
| Skip, Fire | [Verifica opzione, telefono e identificativi](../../../../content/gmb/observer.js#L612), [marcatore per URL](../../../../content/gmb/observer.js#L682), [lettura del dettaglio](../../../../content/gmb/detail-fetcher.js#L438) e [validazione della risposta](../../../../content/gmb/observer.js#L918). Una richiesta aperta impedisce un altro invio per la stessa scheda. |
| GateRefusal, Miss, Definitive | [Classificazione](../../../../content/gmb/observer.js#L699). Un rifiuto prima della rete restituisce il tentativo. Dopo un errore temporaneo serve una nuova osservazione. L'esito definitivo può chiudere il marcatore anche senza campi da inviare. |
| Rediscover | [Verifica attesa e tentativi residui](../../../../content/gmb/observer.js#L840). Al nuovo passaggio [il callback della base viene saltato](../../../../content/gmb/observer.js#L1439). Se la scheda contiene ora un [telefono](../../../../content/gmb/observer.js#L645), parte l'integrazione. Altrimenti si ripete la richiesta. |

## Risultato e confini

Commit `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5`. [Rapporto pstack](report.md) e [log TLC](tlc.out) con **289 stati, 906 passi**. Una sola emissione logica della base per scheda (`OneObservation`), al massimo tre tentativi iniziali di consegna (`DeliveryBudget`), tre tentativi addebitati di dettaglio (`DetailBudget`), nessun dettaglio prima dell'osservazione (`NoPrematureDetail`), nessun blocco strutturale. I cicli di riconsegna e rifiuto prima della rete possono proseguire indefinitamente. Nessuna garanzia di ricezione o fusione in IndexedDB.

Una singola identità con URL stabile, un solo osservatore, nessuna espulsione dalla cache o dalla coda, storage funzionante. Il tempo è astratto all'evento di nuova osservazione idonea. Restano fuori il parser, la navigazione SPA con scheda aperta, variazioni del contenuto, collisioni fra schede Chrome, chiusura del popup e ritardi del servizio. La vista fonde 113 passi interni, compresi i tentativi iniziali e la permanenza negli stati finali. Nessun arco escluso a mano.

[Controllo negativo](RetryFault.cfg) con riemissione artificiale della base alla riscoperta. [La regola OneObservation cade dopo quattro passi](retry-fault.md). Questo difetto è stato introdotto nel solo modello di controllo. [Quattro runner Node](tests.txt) verificano separatamente osservatore, arricchimento e coda sul checkout.

## Riproduzione

Dalla cartella del modello con pstack Codex 0.15.51. Per la variante sintetica usare `RetryFault.cfg` e una cartella nuova.

```sh
out=$(mktemp -d)
"$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart" Discovery.tla --config Discovery.cfg --view view.mjs --out "$out"
cat "$out/report.md"
```

[Diagramma Mermaid](chart.mmd)

```mermaid
---
title: "Scheda Maps - consegna e dettaglio in parallelo"
---
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Scheda" as r0 {
      s0: In ascolto
      s1: Invio
      s2: Gia presente
      s3: In coda
      s4: Respinta
      s5: Salvata
      s6: Riconsegna
      [*] --> s0
      s0 --> s1: scheda valida
      s1 --> s2: duplicato
      s1 --> s3: consegna non confermata
      s1 --> s4: rifiuto definitivo
      s1 --> s5: salvataggio confermato
      s3 --> s6: svuota la coda
      s6 --> s2: duplicato
      s6 --> s3: riprova piu tardi
      s6 --> s4: rifiuto definitivo
      s6 --> s5: salvataggio confermato
    }
    --
    state "Dettaglio" as r1 {
      s7: In attesa
      s8: Controllo scheda
      s9: Richiesta aperta
      s10: Non richiesto
      s11: Nessun campo
      s12: Integrazione inviata
      s13: Nuova osservazione necessaria
      s14: Tentativi esauriti
      [*] --> s7
      s7 --> s8: scheda valida
      s8 --> s9: richiedi i campi
      s8 --> s10: telefono presente, ID assente o opzione spenta
      s9 --> s11: esito definitivo senza campi
      s9 --> s12: campi disponibili
      s9 --> s13: richiesta rifiutata prima della rete or errore temporaneo
      s13 --> s9: riprova dopo attesa
      s13 --> s12: telefono trovato nella scheda
      s9 --> s14: terzo errore
    }
  }
```

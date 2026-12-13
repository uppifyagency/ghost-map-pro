# Implementare i fix di Ghost Map Pro e aprirli per revisione

Le 23 PR sono confluite in main. Il [registro dei merge e delle prove finali](MERGE.md) riporta i commit e le verifiche dopo l’integrazione. Qui sotto è conservato il resoconto precedente al merge.

[Stato GitHub e collegamenti T3](evidence/github/pr.json) · [Rami remoti](evidence/github/remote.txt) · [Commit esatti delle prove](evidence/github/heads.txt) · [Registro pstack](decisions.tsv) · [Pacchetto e hash](evidence/consegna.txt)

## Cosa controllare prima del merge

- La PR #98 ha come base #90. La CLI richiede anche il worker delle PR #94 e #97. Usare l'ordine in [THREAD.md](THREAD.md) e ripetere l'integrazione se cambia un ramo.
- La PR #82 porta IndexedDB a v6. Ho provato la migrazione su copie sintetiche v5 con chiavi duplicate. Nessun database personale è stato migrato. Le righe storiche ambigue rimangono separate.
- La PR #88 preserva i file provinciali obsoleti, li segnala e termina con codice 3. Per una destinazione preesistente priva del registro di provenienza può essere necessaria una nuova directory.
- La PR #91 applica la scelta di Vlad. Il filtro considera gli indirizzi esportabili anche nelle query, prima di paginare. I valori grezzi della query restano disponibili. [Prova di sei righe](evidence/github/filter-api.txt).
- Le richieste di import e scoperta durante una cancellazione ancora attiva sono respinte. Il canale può scadere prima che finisca la pulizia. Riprovare dopo la conclusione. [Prova con 25 secondi di attesa](evidence/github/long-clear.txt).
- Nel profilo riaperto con 501 candidati, Chrome mostra 500 in coda e uno attivo. Il lotto riparte con un nuovo identificativo secondo la politica email esistente. Il test di completamento a 501 su 501 usa Node con tempo controllato. In Chrome ho verificato il ripristino del totale e il completamento del caso da un lavoro.
- Le identità VIES ancora inconcludenti mantengono lo scoring precedente. Le CLI non riparano retroattivamente vecchie campagne già segnalate come concluse o record persi.

## Prove sulla composizione pubblicata

| Verifica | Esito |
|---|---|
| [Suite Node](evidence/github/node.txt) | 180 runner superati su 184. I quattro errori sono gli stessi della [base](evidence/base/node.log). Le due fixture private mancano. |
| [Test ICP](evidence/github/icp.txt) | 227 test senza errori o salti. Questi test sono in parte compresi nella suite Node. |
| [ESLint](evidence/github/lint.txt) | Zero errori, 41 avvisi. Sulla base erano 42. |
| [Chrome e comandi di verifica](evidence/github/status.txt) | Dieci eseguibili end-to-end del progetto, sei prove aggiuntive e il driver Chrome sono usciti con codice zero. |
| [TLC](evidence/formal-final.txt) | 12 modelli senza violazioni, 12 mutazioni principali e 30 aggiuntive rilevate. I modelli verificano le ipotesi rappresentate. |
| [Pacchetto estratto](evidence/package-smoke.txt) | Chrome 131 ha riconosciuto il pannello nativo. Import, Cancel, reset, Stop e Resume e filtro API ripetuti sul pacchetto. |

Il processo Node generale esce 1. Il verificatore accetta soltanto errori già censiti che riesce a ricondurre ai file mancanti. Ricevute [carte](evidence/github/missing-run-w2-order-online-creditcards-node.txt), [fallback](evidence/github/missing-run-watcher-index-fallback-node.txt), [dettaglio](evidence/github/missing-run-detail-fetcher-replay-node.txt) e [watcher](evidence/github/missing-run-watcher-replay-node.txt). GitHub non riportava check CI al momento della lettura. Le verifiche qui descritte sono locali.

## Controprove di integrazione

| Percorso | Evidenza e risultato |
|---|---|
| P01 e P02 | [Scritture tardive](evidence/github/late-writes.txt), [CID](evidence/github/discovery-cid.txt) e [dettagli](evidence/github/discovery-detail.txt). Dopo 31 secondi il dettaglio resta associato alla riga scelta. Una riga eliminata non reindirizza l'aggiornamento alla superstite. |
| P03 fino a P08 | [CLI](evidence/data-review.txt), [ripresa CSV](evidence/split-retry.txt) e [concorrenza](evidence/split-concurrency.txt). Verificati CID troncati, cache e assegnazione delle lettere. Con limite uno la sequenza è A, B, A. La risposta INVALID esclude B. |
| P09, P10 e P16 | [Stop tardivo](evidence/github/area-search-single-loop.txt), [esiti CLI](evidence/test-timers.txt) e [driver con worker reale](evidence/github/campaign-chrome.txt). Una cella saltata o una perdita per quota lascia l'unità da ripetere. La fase in pausa restituisce 3 e conserva il CSV. |
| P11, P13, P14 e P15 | [Pausa nativa](evidence/github/email-native.txt), [riavvio](evidence/github/email-recovery.txt), [retry](evidence/github/email-panel.txt) e [501 candidati](evidence/github/overflow.txt). Un solo riepilogo per due email. Dopo clear, reimport e riavvio nessun vecchio lavoro. |
| P12 e P17 | [Recupero siti](evidence/github/website-batch.txt) e [reset](evidence/github/reset-cleanup.txt). La pausa sopravvive al riavvio. Resume rifiutato non apre finestre. Una conferma tardiva non produce un secondo riepilogo. |
| P18, P19 e P20 | [Import](evidence/github/url-import.txt), [pannello](evidence/github/native.txt), [controlli di esportazione](evidence/layers/P19.txt) e [query](evidence/github/filter-api.txt). I tre siti della prova entrano nel DB. Zero recensioni resta distinguibile da un dato assente. |
| P21 e P22 | [Preferenze concorrenti](evidence/github/settings-native.txt), [revoca](evidence/github/sync-native.txt), [rotazione token](evidence/github/sync-rotation.txt). Zero invii dopo revoca o cambio non confermato. Trasporto intercettato. |
| P23 | [Parser](evidence/github/mailto.txt) e [risultato in Chrome](evidence/github/email-native.txt). Entrambi gli indirizzi espliciti restano integri. |

Gli errori delle prime copie di sviluppo sono conservati per diagnosi. Per il verdetto usare la cartella [evidence/github](evidence/github), che identifica gli stessi SHA delle PR. I test su Chrome usano profili temporanei, dati sintetici e rete esterna bloccata. Nessun invio reale di contatti o lettere. Nessuna prova sulla frequenza dei difetti su Maps o sui servizi esterni.

## Ripetere le verifiche

Dalla radice del progetto, usare Node 22.22.1, le dipendenze di sviluppo e Chrome for Testing 131. Impostare E2E_CHROME sul binario. Per TLC serve pstack 0.15.51. I comandi leggono i rami locali elencati in [threads.json](threads.json). Usare una nuova etichetta per conservare le prove precedenti.

```sh
d=docs/pstack/implementazione-2026-12-13
python3 "$d/check-models.py"
python3 "$d/verifica-stack.py" --label nuova-prova
python3 "$d/consegna.py" nuova-prova
```

[Il compositore](snapshot.py) usa un indice Git isolato. [La consegna](consegna.py) confronta il contenuto ricostruito dalla patch e i file estratti dallo ZIP con l'albero Git. La documentazione di coordinamento e i modelli sono locali. I fix e i test di regressione sono nelle rispettive PR. Il versionamento del manifest resta 9.13.0.

## Metodo pstack

**Fix Root Causes** ha spostato la scelta del CID nella scoperta e la chiusura del lotto nel worker. **Sequence Work into Verifiable Units** ha separato le modifiche in 23 PR con prove prima e dopo. **Test Behavior, Not Implementation** ha imposto la rilettura di IndexedDB e dei CSV. **Prove It Works** ha richiesto il pannello nativo, le prove di ripresa e la verifica degli SHA. Le revisioni indipendenti hanno usato lo stesso modello. Il plugin separato deslop non era installato. Sono stati eseguiti i controlli manuali del diff, delle soppressioni e del lint.

# Coda email · Stop può mostrare un completamento prematuro

Su `1d362ad` la coda può inviare il messaggio di fine lavoro con un nuovo tentativo ancora in attesa. Il pannello annuncia il successo. Scaduto il timer, resta un lavoro in pausa. Nessuna prova di perdita permanente dei dati.

[Modello](Queue.tla) · [Configurazione](Queue.cfg) · [Diagramma Mermaid](chart.mmd) · [Rapporto pstack](report.md) · [Traccia TLC originale](tlc.out)

## Riproduzione

Eseguire dalla radice con Node 22.23.0. Il codice di uscita 0 indica che le asserzioni hanno **riprodotto il difetto**. Dopo una correzione rivedere le asserzioni e aggiornare il modello.

```sh
node docs/pstack/formal/Queue/replay.mjs
node docs/pstack/formal/Queue/replay.mjs --stop-first
```

1. Parte l'ultimo lavoro tipizzato.
2. Un errore transitorio richiede un nuovo tentativo. La scrittura in memoria di sessione è ancora in corso.
3. L'operatore preme Stop. La coda sospende nuove partenze.
4. Il ciclo esce e porta `isProcessing` a falso.
5. Conclusa la scrittura, il lavoro arma il timer ed esce dagli attivi. Il controllo finale trova zero attivi e zero in coda, ignora `backoff=1` e segnala il completamento.

Il [replay](replay.mjs) usa la classe effettiva, estrae integralmente le funzioni del background e del pannello e simula il trasporto, le chiamate Chrome, lo storage e la visualizzazione. La prima [ricevuta](replay.txt) segue il cammino minimo scelto da pstack. La [seconda](stop-first.txt) verifica il cammino minimo a pari lunghezza di TLC, con Stop e uscita del ciclo prima dell'errore. Entrambi registrano il messaggio di successo e poi `pending=1`. Il timer di test dura 500 ms. Nessun browser o sito reale è coinvolto.

## Passaggi nel codice

| Passaggio | Decisione nel prodotto |
|---|---|
| Ammissione e avvio | [addTypedJob](../../../../background/jobQueue.js#L1506) deduplica per URL canonico. [Il dispatcher](../../../../background/jobQueue.js#L690) serializza i prelievi, verifica circuito, capacità e limiti di dominio. [Prima della chiamata](../../../../background/jobQueue.js#L850) registra il token del tentativo. |
| Pausa e ripresa | [Stop nel pannello](../../../../ui/sidepanel.js#L778) usa [richiesta di cancellazione e pausa](../../../../background/index.js#L2210). [La ripresa](../../../../background/jobQueue.js#L348) usa il mutex. [L'uscita dal ciclo](../../../../background/jobQueue.js#L872) libera lo stato di elaborazione. Il metodo interno [stop](../../../../background/jobQueue.js#L372) spegne i timer e segue un percorso diverso. |
| Scadenza | [Il timer](../../../../background/jobExecutionSafety.js#L16) e [il recupero di lavori scaduti](../../../../background/jobQueue.js#L544) possono far fallire l'operazione una volta sola. La durata predefinita è 300 s. Il risultato tardivo viene ignorato dal wrapper. Il lavoro sottostante può ancora avere effetti. |
| Nuovo tentativo | [Errore e limite](../../../../background/jobQueue.js#L974), [persistenza e timer](../../../../background/jobQueue.js#L1008), [rientro in testa](../../../../background/jobQueue.js#L1020). Il timer sopravvive alla pausa. Il circuito di dominio può indicare il tempo residuo. |
| Segnalazione | [Rilascio e callback](../../../../background/jobQueue.js#L1104), [messaggio del background](../../../../background/index.js#L740), [toast e fine polling](../../../../ui/sidepanel.js#L1804). La [logica di keepalive](../../../../background/index.js#L3217) conosce il backoff, il callback di fine omette questo controllo. |

## Cosa ha verificato TLC

86 stati e 211 passi. `NoPrematureFinish` fallisce. `SingleAccounting` richiede un solo conteggio terminale del lavoro A, anche se arriva una risposta dopo la scadenza. `Valid` controlla i domini. Queste due proprietà tengono e TLC non rileva blocchi. Il [controllo negativo](negative.patch) accredita anche la risposta tardiva. [Il modello mutato](negative.md) viola il conteggio dopo tre passi. La dicitura della vista “risposta tardiva ignorata” nel controllo negativo resta quella del modello di partenza.

Un ultimo lavoro A ha un solo retry. Un secondo lavoro B può essere già attivo e completarsi in qualunque momento. Il modello distingue la pausa richiesta dal ciclo ormai uscito, la scrittura dal timer, la scadenza del primo tentativo dal risultato tardivo. Si assumono ammissione riuscita, spazio per A, persistenza riuscita e nessun nuovo batch. Mancano eviction, reset, soglie del circuito globale e scritture DB tardive. Nessuna garanzia di progresso sotto pausa indefinita. La [vista](view.mjs) aggrega i due tentativi, le variazioni di B e l'arrivo tardivo senza effetto visibile. Non filtra azioni. Il rapporto conta 115 passi interni.

Eseguiti con esito positivo i test Node [timeout](../../../../tests/run-jobqueue-timeout-reaper-node.mjs), [recupero](../../../../tests/run-s7-retry-backoff-eviction-node.mjs), [deduplica](../../../../tests/run-m12-m13-canonical-dedup-recovery-skip-node.mjs) e [keepalive](../../../../tests/run-r2-keepalive-backoff-resume-node.mjs). I replay verificano in più il messaggio ricevuto dall'interfaccia.

## Rigenerazione

Dalla radice, con la versione Codex 0.15.51 di pstack, eseguire il controllo in una nuova cartella temporanea. Leggere il rapporto anche quando il generatore termina correttamente.

```sh
dir="$(mktemp -d)"
cp docs/pstack/formal/Queue/{Queue.tla,Queue.cfg,view.mjs,negative.patch} "$dir/"
(
  cd "$dir" || exit 1
  sc="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
  "$sc" Queue.tla --config Queue.cfg --view view.mjs --out baseline
  patch Queue.tla < negative.patch && "$sc" Queue.tla --config Queue.cfg --view view.mjs --out negative
)
echo "$dir"
```

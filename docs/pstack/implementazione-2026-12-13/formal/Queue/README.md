# Coda email e completamento del lotto

Obiettivo di P13, P14 e P15. Pubblicare la fine una sola volta, dopo l'ultimo esito del lotto. Conservare il lavoro ancora da fare quando l'operatore ferma la coda.

[Specifica](Queue.tla) · [Regole](Queue.cfg) · [Rapporto TLC](report.md) · [Diagramma](chart.mmd) · [Controesempio](negative.md) · [Mutazioni aggiuntive](controprove.md)

## Cosa dimostra la prova

La [verifica sul codice originale](../../../piano-fix-2026-12-13/evidenze/Queue.txt) vede un successo con un retry pendente dopo Stop. Il timer riporta il lavoro in coda. Ho ripetuto il replay su `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5` con lo stesso esito. Il modello qui descrive il comportamento richiesto. Per accettare i fix servono anche le prove sul codice dei rami interessati.

TLC esplora 360 stati e 1106 passi della configurazione indicata. Tutte le regole tengono, compresa l'assenza di deadlock. Il [mutante principale](mutation.json) ignora la chiusura del produttore. Dopo l'avvio e la risposta valida dell'ultimo lavoro noto, il terzo passo pubblica la fine con una riga residua e viola `NoPrematureFinish`. Un altro mutante ripropone il successo durante il backoff in pausa.

| Prova da ripetere sul prodotto | Cosa osservare |
|---|---|
| [R8 con Stop e scarto in scrittura](../../../../bug-hunt/review-2026-12-13/queue.mjs) | Trattenere il candidato 11 dopo il primo blocco di 10. Dopo Resume nessun successo a 10 su 11. Trattenere poi il commit di uno scarto. Attendere il commit prima di pubblicare. |
| [Pausa durante la persistenza del retry](../../../formal/Queue/replay.mjs) | Ripetere anche con `--stop-first`. La prova storica asserisce il difetto. Nel test della correzione esigere zero eventi terminali prima della ripresa e un solo evento dopo l'esito finale. |
| [R9 e ripristino](../../../../bug-hunt/review-2026-12-13/README.md#r9--media--bh09--la-ripresa-da-storage-locale-può-produrre-1--0) | Una sessione persa con un residuo locale deve dare 1 su 1. Dopo clear, una vecchia scrittura non deve ricreare il lavoro. |
| [R4 e riapertura](../../../../bug-hunt/review-2026-12-13/reopen.mjs) | Tenere aperta la lettura dei siti. Far terminare la coda email, poi rilasciare la lettura. Il pannello resta libero. |
| [R5 e Retry Failed](../../../../bug-hunt/review-2026-12-13/retry.mjs) | Fallire la preparazione della seconda scheda. La prima deve partire e la seconda deve restare riprovabile. |
| [BH08 e BH17](../../../piano-fix-2026-12-13/PIANO.md#p13-fine-del-lotto-email--bh08-bh09-bh17-r8-noprematurefinish) | Con soli scarti, esito esplicito dopo il salvataggio. Con un lavoro valido, un solo riepilogo anche dopo il ritorno a coda vuota. |

## Assunzioni e limiti

Il caso principale mantiene un lavoro con un retry, un altro lavoro già in corso opzionale e una riga residua. Il produttore può aver finito, attendere l'ammissione o salvare uno scarto. La riga in coda conclude la propria elaborazione in un passo. La regola di conteggio singolo riguarda il lavoro con retry, compresa una risposta tardiva dopo la scadenza. La scelta di ripresa modellata completa la riga residua. Un esito parziale esplicito richiede una variante separata.

Le quattro prove su pannello, storage, retry manuale e soli scarti sono scenari iniziali distinti. Non esplorano il loro prodotto cartesiano. L'evento di fine precede la risposta tardiva nel caso del pannello. Lo storage usa un solo job, una sola cancellazione e una scrittura precedente alla cancellazione. Il modello prescrive l'invalidazione della scrittura obsoleta. Non verifica la durabilità fisica, timer reali, consegna garantita, ulteriori generazioni di lotto o terminazione se l'operatore non riprende. La vista aggrega 792 passi interni senza eliminare frecce tra stati distinti.

## Ripetizione

Dalla radice del progetto, eseguire `python3 docs/pstack/implementazione-2026-12-13/check-models.py` per tutti i modelli e le mutazioni. Per il solo modello corrente usare un output temporaneo.

```sh
src="$PWD/docs/pstack/implementazione-2026-12-13/formal/Queue"
tool="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
tmp=$(mktemp -d)
(cd "$tmp" && "$tool" "$src/Queue.tla" --config "$src/Queue.cfg" --view "$src/view.mjs" --out result)
```

## Diagramma di stato

```mermaid
---
title: "Coda email e ripresa"
---
stateDiagram-v2
  s0: Lavori in corso
  s1: Solo scarti
  s2: Riapri il pannello
  s3: Ripeti due schede
  s4: Lotto da salvare
  s5: In pausa
  s6: Salvataggio in corso
  s7: Pannello occupato
  s8: Cancellazione
  s9: Nessun sito idoneo
  s10: Pannello libero
  s11: Sessione persa
  s12: Lotto concluso
  s13: Ultima riga da registrare
  s14: Lavoro recuperato
  s15: Seconda fallita
  s16: Entrambe accodate
  s17: Riepilogo
  s18: Riprova in attesa
  s19: Coda vuota
  [*] --> s0
  [*] --> s1
  [*] --> s2
  [*] --> s3
  [*] --> s4
  s0 --> s5: Stop
  s2 --> s7: leggi lo stato
  s4 --> s6: salva
  s0 --> s12: risposta valida or termina un altro lavoro or errore
  s0 --> s13: risposta valida or termina un altro lavoro or errore
  s6 --> s8: cancella
  s6 --> s11: riavvia
  s7 --> s10: arriva la fine
  s1 --> s9: registra lo scarto
  s5 --> s0: Resume
  s3 --> s16: accoda le schede pronte
  s11 --> s14: ricostruisci il totale
  s3 --> s15: accoda le schede pronte
  s0 --> s18: arma il timer
  s12 --> s5: Stop
  s12 --> s17: pubblica
  s13 --> s12: conferma scrittura
  s13 --> s5: Stop
  s8 --> s19: ricostruisci il totale
  s18 --> s5: Stop
  s18 --> s0: scade il timer
  s5 --> s12: Resume
  s5 --> s13: Resume
  s5 --> s18: Resume
```

# Recupero siti e pausa persistente

Obiettivo di P12. La ricerca siti rimane in pausa dopo il risveglio del worker. Un avvio fallito libera il blocco e produce un errore riconoscibile. Il pannello aspetta la conclusione del tentativo per aggiornare il progresso.

[Specifica](Extraction.tla) · [Regole](Extraction.cfg) · [Rapporto TLC](report.md) · [Diagramma](chart.mmd) · [Controesempio](negative.md) · [Mutazioni aggiuntive](controprove.md)

## Cosa dimostra la prova

Su `1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5` ho ripetuto il [replay originale](../../../formal/Extraction/replay.mjs). La [pausa scompare](../../../piano-fix-2026-12-13/evidenze/Extraction.txt) e il worker tenta di aprire una scheda. Il modello rappresenta il contratto richiesto. La verifica del prodotto sui rami di implementazione resta separata.

TLC esplora 67 stati e 131 passi. Tutte le regole tengono, compresa l'assenza di deadlock. Il [mutante principale](mutation.json) cancella la pausa al risveglio. Dopo l'avvio, la prima scrittura, la pausa, lo scaricamento e il risveglio del worker, il sesto passo apre una scheda senza Resume e viola `PauseSurvivesWake`.

| Prova da ripetere sul prodotto | Cosa osservare |
|---|---|
| [Pausa e riavvio](../../../formal/Extraction/replay.mjs) | Il replay storico asserisce il difetto. Nel test della correzione richiedere zero finestre dopo il risveglio e la ripresa solo dopo Resume. |
| [BH24 e primo avvio fallito](../../../../bug-hunt/round2/startup.mjs) | Rifiutare la prima scrittura. La richiesta successiva deve poter partire, anche senza candidati. |
| [BH22 e BH23](../../../../bug-hunt/round2/websites.mjs) | Tre risposte trattenute lasciano il progresso a zero. Quindici errori su venticinque devono produrre un avviso con dieci residui. La risposta diretta e l'evento di fine devono produrre un unico riepilogo. |
| [R10 e conferma della fase](../../../../bug-hunt/review-2026-12-13/phase.mjs) | Un rifiuto esplicito prima della scrittura è un errore. Un avvio accettato senza candidati può riuscire. Per il codice di uscita e il confronto tra richieste diverse serve il test del driver ICP di P16. |

## Assunzioni e limiti

La richiesta rappresenta un singolo lotto. La variabile `locked` descrive la proprietà logica della ricerca, conservata anche nel sonno del worker. La prova considera pausa, Stop e scaricamento tra tentativi. Il commit riuscito, l'assenza del sito o l'errore fanno avanzare il contatore. La soglia di interruzione è un ingresso astratto. Il numero di lavoratori, il conteggio dei residui e le transazioni concorrenti richiedono le prove Chrome.

Il pannello riceve due consegne dello stesso esito e ne mostra una. Il modello non tratta lo smarrimento di entrambe le consegne, gli ID di lotti diversi, gli aggiornamenti di righe eliminate o la terminazione con un servizio bloccato. La seconda fase mantiene le regole precedenti sul contatto trovato, il fallback nella scheda e la registrazione degli errori. La vista aggrega 55 passi interni senza eliminare frecce tra stati distinti.

## Ripetizione

Dalla radice del progetto, eseguire `python3 docs/pstack/implementazione-2026-12-13/check-models.py` per tutti i modelli e le mutazioni. Per il solo modello corrente usare un output temporaneo.

```sh
src="$PWD/docs/pstack/implementazione-2026-12-13/formal/Extraction"
tool="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
tmp=$(mktemp -d)
(cd "$tmp" && "$tool" "$src/Extraction.tla" --config "$src/Extraction.cfg" --view "$src/view.mjs" --out result)
```

## Diagramma di stato

```mermaid
---
title: "Recupero siti e ricerca email"
---
stateDiagram-v2
  s0: Disponibile
  s1: Avvio
  s2: Nessun candidato
  s3: Avvio fallito
  s4: In attesa
  s5: Scheda attività
  s6: Arresto richiesto
  s7: In pausa
  s8: Worker sospeso
  s9: Arresto rispettato
  s10: Recupero interrotto
  s11: Sito assente
  s12: Salvataggio sito
  s13: Sito salvato
  s14: Verifica dominio
  s15: Analisi
  s16: Rinvio alla coda
  s17: Verifica nella scheda
  s18: Aggiornamento dati
  s19: Nessuna email
  s20: Errore registrato
  s21: Email trovata
  [*] --> s0
  s0 --> s1: avvia
  s1 --> s2: nessun candidato
  s1 --> s3: scrittura rifiutata
  s1 --> s4: scrittura riuscita
  s4 --> s5: inizia la ricerca
  s4 --> s6: ferma
  s4 --> s7: pausa
  s4 --> s8: worker scaricato
  s5 --> s10: interruzione
  s5 --> s11: nessun sito
  s5 --> s12: sito disponibile
  s6 --> s9: arresto rispettato
  s6 --> s8: worker scaricato
  s7 --> s4: riprendi
  s7 --> s6: ferma
  s7 --> s8: worker scaricato
  s8 --> s4: riavvio del worker
  s3 --> s0: riprova
  s8 --> s9: arresto rispettato
  s8 --> s7: riavvio del worker
  s12 --> s10: interruzione
  s12 --> s13: commit riuscito
  s13 --> s14: avvia ricerca email
  s14 --> s15: dominio disponibile
  s14 --> s16: dominio in pausa
  s15 --> s17: nessuna email statica
  s15 --> s18: email nel testo
  s17 --> s18: nessun risultato or email trovata
  s18 --> s19: salva ricerca vuota
  s18 --> s20: salva il motivo
  s18 --> s21: salva il contatto
```

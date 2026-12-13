# Statechart · Ghost Map Pro 9.13.0

[Indice, riproduzione e limiti](README.md) · [Percorsi funzionali](TRACE.md)

## Percorso utente

[Note e collegamenti al codice](formal/Pipeline/README.md) · [Specifica](formal/Pipeline/Pipeline.tla) · [Configurazione](formal/Pipeline/Pipeline.cfg) · [Vista](formal/Pipeline/view.mjs) · [Output TLC](formal/Pipeline/tlc.out)

TLC reached 118 states and 391 steps. The chart draws 13 states and 25 arrows.
The chart does not draw 24 steps that stay in one chart state.

### Rules that hold
OnlyAfterData, Radius, KeepUnknown, MailRequired, NoDeadlock


```mermaid
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Fase" as r0 {
      s0: Discover
      s1: Extract
      s2: Export
      [*] --> s0
      s0 --> s1: cambi fase [when Azienda is not Archivio vuoto]
      s0 --> s2: cambi fase [when Azienda is not Archivio vuoto]
      s1 --> s0: cambi fase
      s1 --> s2: cambi fase
      s2 --> s0: cambi fase
      s2 --> s1: cambi fase
    }
    --
    state "Azienda" as r1 {
      s3: Archivio vuoto
      s4: Solo scheda
      s5: Sito disponibile
      s6: Nessuna email trovata
      s7: Email trovata
      [*] --> s3
      s3 --> s4: arriva una scheda da Maps
      s3 --> s5: arriva una scheda da Maps or confermi il file di siti
      s4 --> s5: recuperi il sito mancante
      s5 --> s6: termina un tentativo [when Fase is Extract]
      s5 --> s7: termina un tentativo [when Fase is Extract]
      s6 --> s5: richiedi un altro tentativo
    }
    --
    state "Esito" as r2 {
      s8: Nessun file
      s9: Riga CSV
      s10: Nessuna email da esportare
      s11: Riga fuori raggio
      s12: Elenco email
      [*] --> s8
      s8 --> s9: esporti in CSV [when Fase is Export and Azienda is not Archivio vuoto]
      s8 --> s10: richiedi gli indirizzi [when Fase is Export and Azienda is none of Archivio vuoto, Email trovata]
      s8 --> s11: esporti in CSV [when Fase is Export and Azienda is not Archivio vuoto]
      s9 --> s10: richiedi gli indirizzi [when Fase is Export and Azienda is not Email trovata]
      s10 --> s9: esporti in CSV [when Fase is Export]
      s11 --> s10: richiedi gli indirizzi [when Fase is Export and Azienda is not Email trovata]
      s10 --> s11: esporti in CSV [when Fase is Export]
      s8 --> s12: richiedi gli indirizzi [when Fase is Export and Azienda is Email trovata]
      s9 --> s12: richiedi gli indirizzi [when Fase is Export and Azienda is Email trovata]
      s12 --> s9: esporti in CSV [when Fase is Export]
      s11 --> s12: richiedi gli indirizzi [when Fase is Export and Azienda is Email trovata]
      s12 --> s11: esporti in CSV [when Fase is Export]
      s10 --> s12: richiedi gli indirizzi [when Fase is Export and Azienda is Email trovata]
    }
  }
```

## Ciclo del worker

[Note e collegamenti al codice](formal/Lifecycle/README.md) · [Specifica](formal/Lifecycle/Lifecycle.tla) · [Configurazione](formal/Lifecycle/Lifecycle.cfg) · [Vista](formal/Lifecycle/view.mjs) · [Output TLC](formal/Lifecycle/tlc.out)

TLC reached 34 states and 124 steps. The chart draws 11 states and 19 arrows.
The step avvii la ricerca changes Area and Timer at the same time.
The step avvii o riprendi changes Email and Timer at the same time.
The step termina la ricerca changes Area and Timer at the same time.
The step fermi o completi la coda changes Email and Timer at the same time.

### Rules that hold
Protected, NoGhostHolder, Owners, NoDeadlock


```mermaid
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Servizio" as r0 {
      s0: Avvio o sospensione
      s1: Pronto
      [*] --> s0
      s0 --> s1: inizializzazione riuscita
      s1 --> s0: Chrome sospende il worker
    }
    --
    state "Area" as r1 {
      s2: Area ferma
      s3: Ricerca attiva
      [*] --> s2
      s2 --> s3: avvii la ricerca [when Servizio is Pronto]
      s3 --> s2: termina la ricerca [when Servizio is Pronto]
    }
    --
    state "Email" as r2 {
      s4: Coda vuota
      s5: In corso
      s6: Attesa retry
      s7: Circuito aperto
      s8: In pausa
      [*] --> s4
      s4 --> s5: avvii o riprendi [when Servizio is Pronto]
      s5 --> s4: fermi o completi la coda [when Servizio is Pronto]
      s5 --> s6: il servizio attende [when Servizio is Pronto]
      s5 --> s7: il servizio attende [when Servizio is Pronto]
      s5 --> s8: fermi o completi la coda [when Servizio is Pronto]
      s6 --> s4: fermi o completi la coda [when Servizio is Pronto]
      s6 --> s5: il servizio riprova [when Servizio is Pronto]
      s6 --> s8: fermi o completi la coda [when Servizio is Pronto]
      s7 --> s4: fermi o completi la coda [when Servizio is Pronto]
      s7 --> s5: il servizio riprova [when Servizio is Pronto]
      s7 --> s8: fermi o completi la coda [when Servizio is Pronto]
      s8 --> s5: avvii o riprendi [when Servizio is Pronto]
    }
    --
    state "Timer" as r3 {
      s9: Spento
      s10: Armato
      [*] --> s9
      s9 --> s10: avvii la ricerca or avvii o riprendi [when Servizio is Pronto]
      s10 --> s9: termina la ricerca [when Servizio is Pronto and Area is Ricerca attiva and Email is one of Coda vuota, In pausa]
      s10 --> s9: fermi o completi la coda [when Servizio is Pronto and Area is Area ferma and Email is none of Coda vuota, In pausa]
    }
  }
```

## Schede e dettagli

[Note e collegamenti al codice](formal/Discovery/README.md) · [Specifica](formal/Discovery/Discovery.tla) · [Configurazione](formal/Discovery/Discovery.cfg) · [Vista](formal/Discovery/view.mjs) · [Output TLC](formal/Discovery/tlc.out)

TLC reached 289 states and 906 steps. The chart draws 15 states and 19 arrows.
The chart does not draw 113 steps that stay in one chart state.
The step scheda valida changes Scheda and Dettaglio at the same time.

### Rules that hold
OneObservation, DeliveryBudget, DetailBudget, NoPrematureDetail, NoDeadlock


```mermaid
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

## Avvio e griglia

[Note e collegamenti al codice](formal/Area/README.md) · [Specifica](formal/Area/Area.tla) · [Configurazione](formal/Area/Area.cfg) · [Vista](formal/Area/view.mjs) · [Output TLC](formal/Area/tlc.out)

TLC reached 268 states and 465 steps. The chart draws 13 states and 25 arrows.
The chart does not draw 122 steps that stay in one chart state.

### SingleLoop breaks
The shortest path has 4 steps:
0. Configurazione
1. avvia: Ricerca del centro
2. avvia da un altro contesto: Due richieste in attesa
3. centro trovato: Primo ciclo partito, seconda richiesta pendente
4. arriva anche il secondo centro: Due cicli sulla stessa griglia

### Rules that hold
DisplayedProgress, FullGrid, StopAcknowledged, NoEarlyEmpty, NoDeadlock


```mermaid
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

## Esito della ricerca

[Note e collegamenti al codice](formal/Outcome/README.md) · [Specifica](formal/Outcome/Outcome.tla) · [Configurazione](formal/Outcome/Outcome.cfg) · [Vista](formal/Outcome/view.mjs) · [Output TLC](formal/Outcome/tlc.out)

TLC reached 176 states and 296 steps. The chart draws 9 states and 20 arrows.
The chart does not draw 163 steps that stay in one chart state.

### HonestOutcome breaks
The shortest path has 9 steps:
0. Ricerca in corso
1. lotto senza schede: Lotti vuoti consecutivi
2. lotto senza schede: Lotti vuoti consecutivi
3. lotto senza schede: Lotti vuoti consecutivi
4. lotto senza schede: Lotti vuoti consecutivi
5. lotto senza schede: Lotti vuoti consecutivi
6. lotto senza schede: Lotti vuoti consecutivi
7. lotto senza schede: Lotti vuoti consecutivi
8. lotto senza schede: Stop dopo otto lotti vuoti
9. leggi il riepilogo: Titolo di successo senza risultati

### Rules that hold
WaitForEight, NoEmptySaturation, NoDeadlock


```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks HonestOutcome
    lg1: Path to the HonestOutcome bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Ricerca in corso
  s1: Errore
  s2: Completata
  s3: Interrotta
  s4: Lotti vuoti consecutivi
  s5: Resa bassa
  s6: Saturata
  s7: Stop dopo otto lotti vuoti
  s8: Titolo di successo senza risultati
  [*] --> s0
  s0 --> s1: fine ciclo
  s0 --> s2: fine ciclo
  s0 --> s3: fine ciclo
  s0 --> s4: lotto senza schede
  s0 --> s5: poche aziende nuove
  s4 --> s0: sopra la soglia
  s4 --> s5: poche aziende nuove
  s4 --> s1: fine ciclo
  s4 --> s2: fine ciclo
  s4 --> s3: fine ciclo
  s4 --> s4: lotto senza schede
  s5 --> s0: sopra la soglia
  s5 --> s1: fine ciclo
  s5 --> s2: fine ciclo
  s5 --> s3: fine ciclo
  s5 --> s4: lotto senza schede
  s5 --> s6: poche aziende nuove
  s4 --> s6: poche aziende nuove
  s4 --> s7: lotto senza schede
  s7 --> s8: leggi il riepilogo
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s4 bugPath
  class s7 bugPath
  class s8 breaks
  class s8 bugPath
```

## Persistenza

[Note e collegamenti al codice](formal/Store/README.md) · [Specifica](formal/Store/Store.tla) · [Configurazione](formal/Store/Store.cfg) · [Vista](formal/Store/view.mjs) · [Output TLC](formal/Store/tlc.out)

TLC reached 28 states and 53 steps. The chart draws 13 states and 13 arrows.
The chart does not draw 10 steps that stay in one chart state.

### Rules that hold
NoOrphan, QuotaSeparate, NoFalseSave, NoDeadlock


```mermaid
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Base" as r0 {
      s0: Scheda in ingresso
      s1: Spazio esaurito
      s2: Scrittura fallita
      s3: Salvata
      s4: Accodamento fallito
      s5: Recuperabile
      s6: Scrittura scaduta
      s7: Recuperata
      [*] --> s0
      s0 --> s1: provi il salvataggio
      s0 --> s2: provi il salvataggio
      s0 --> s3: provi il salvataggio
      s2 --> s4: tenti di accodare
      s2 --> s5: tenti di accodare
      s5 --> s6: riesamini la scrittura
      s5 --> s7: riesamini la scrittura
    }
    --
    state "Dettaglio" as r1 {
      s8: In viaggio
      s9: In attesa
      s10: Dettaglio scaduto
      s11: Base presente
      s12: Arricchita
      [*] --> s8
      s8 --> s9: arriva il dettaglio [unless Recuperata or Salvata]
      s9 --> s10: scade il dettaglio
      s8 --> s11: arriva il dettaglio [when Recuperata or Salvata]
      s9 --> s11: ritrovi la scheda [when Recuperata or Salvata]
      s11 --> s9: tenti la fusione
      s11 --> s12: tenti la fusione
    }
  }
```

## Recupero siti

[Note e collegamenti al codice](formal/Extraction/README.md) · [Specifica](formal/Extraction/Extraction.tla) · [Configurazione](formal/Extraction/Extraction.cfg) · [Vista](formal/Extraction/view.mjs) · [Output TLC](formal/Extraction/tlc.out)

TLC reached 41 states and 73 steps. The chart draws 19 states and 34 arrows.
The chart does not draw 11 steps that stay in one chart state.

### PauseSurvivesWake breaks
The shortest path has 4 steps:
0. Sito mancante
1. pausa: In pausa
2. worker scaricato: Worker sospeso
3. riavvio del worker: Pausa persa
4. inizia la ricerca: Scheda aperta senza ripresa

### Rules that hold
StopSurvivesWake, NoTabAfterMail, AccuratePatch, NoDeadlock


```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks PauseSurvivesWake
    lg1: Path to the PauseSurvivesWake bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Sito mancante
  s1: Scheda attività
  s2: Arresto richiesto
  s3: In pausa
  s4: Worker sospeso
  s5: Nessun sito
  s6: Sito disponibile
  s7: Verifica dominio
  s8: Pausa persa
  s9: Pagine del sito
  s10: Scheda aperta senza ripresa
  s11: Rinvio alla coda
  s12: Analisi diretta
  s13: Analisi fuori schermo
  s14: Verifica nella scheda
  s15: Aggiornamento dati
  s16: Nessuna email
  s17: Errore registrato
  s18: Email trovata
  [*] --> s0
  s0 --> s1: inizia la ricerca
  s0 --> s2: ferma
  s0 --> s3: pausa
  s0 --> s4: worker scaricato
  s1 --> s5: nessun sito o blocco
  s1 --> s6: salva il sito
  s2 --> s5: arresto rispettato
  s2 --> s4: worker scaricato
  s3 --> s0: riprendi
  s3 --> s2: ferma
  s3 --> s4: worker scaricato
  s4 --> s0: riavvio del worker
  s6 --> s7: avvia ricerca email
  s4 --> s5: arresto rispettato
  s4 --> s8: riavvio del worker
  s7 --> s9: dominio disponibile
  s7 --> s11: dominio in pausa
  s8 --> s2: ferma
  s8 --> s10: inizia la ricerca
  s8 --> s4: worker scaricato
  s9 --> s12: parser indisponibile o risposta non valida
  s9 --> s13: invia HTML
  s9 --> s14: nessuna email statica
  s10 --> s5: nessun sito o blocco
  s10 --> s6: salva il sito
  s12 --> s14: nessuna email statica
  s12 --> s15: email nel testo
  s13 --> s12: parser indisponibile o risposta non valida
  s13 --> s14: nessuna email statica
  s13 --> s15: email nel testo
  s14 --> s15: nessun risultato or email trovata
  s15 --> s16: salva ricerca vuota
  s15 --> s17: salva il motivo
  s15 --> s18: salva il contatto
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s3 bugPath
  class s4 bugPath
  class s8 bugPath
  class s10 breaks
  class s10 bugPath
```

## Coda email

[Note e collegamenti al codice](formal/Queue/README.md) · [Specifica](formal/Queue/Queue.tla) · [Configurazione](formal/Queue/Queue.cfg) · [Vista](formal/Queue/view.mjs) · [Output TLC](formal/Queue/tlc.out)

TLC reached 86 states and 211 steps. The chart draws 9 states and 17 arrows.
The chart does not draw 115 steps that stay in one chart state.

### NoPrematureFinish breaks
The shortest path has 5 steps:
0. Da avviare
1. avvio del lavoro: In corso
2. errore: Salvataggio del tentativo
3. premi Stop: Salvataggio del tentativo
4. il ciclo si arresta: Salvataggio del tentativo
5. ultimo lavoro rilasciato con un tentativo in attesa: Completamento prematuro

### Rules that hold
SingleAccounting, Valid, NoDeadlock


```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks NoPrematureFinish
    lg1: Path to the NoPrematureFinish bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Da avviare
  s1: In pausa
  s2: In corso
  s3: In corso dopo Stop
  s4: Salvataggio del tentativo
  s5: Lavoro riuscito
  s6: Attesa del nuovo tentativo
  s7: Completamento prematuro
  s8: Tentativi esauriti
  [*] --> s0
  s0 --> s1: premi Stop
  s0 --> s2: avvio del lavoro
  s2 --> s3: premi Stop
  s2 --> s4: errore or tempo esaurito
  s2 --> s5: risposta valida
  s1 --> s0: riprendi
  s3 --> s4: errore or tempo esaurito
  s3 --> s5: risposta valida
  s4 --> s4: premi Stop or il ciclo si arresta
  s4 --> s6: il timer è pronto
  s6 --> s0: scade il timer
  s4 --> s7: ultimo lavoro rilasciato con un tentativo in attesa
  s6 --> s1: scade il timer
  s6 --> s7: ultimo lavoro rilasciato con un tentativo in attesa
  s2 --> s8: errore
  s7 --> s1: scade il timer
  s3 --> s8: errore
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s2 bugPath
  class s4 bugPath
  class s7 breaks
  class s7 bugPath
```

## Reset

[Note e collegamenti al codice](formal/Reset/README.md) · [Specifica](formal/Reset/Reset.tla) · [Configurazione](formal/Reset/Reset.cfg) · [Vista](formal/Reset/view.mjs) · [Output TLC](formal/Reset/tlc.out)

TLC reached 28 states and 39 steps. The chart draws 16 states and 15 arrows.
The chart does not draw 12 steps that stay in one chart state.

### TruthfulToast breaks
The shortest path has 3 steps:
0. Dati presenti
1. confermi il reset: Richiesta inviata
2. il servizio verifica il contesto: Richiesta respinta
3. il pannello mostra la conferma: Successo annunciato con dati presenti

### Rules that hold
Honest, Partial, Preferences, NoDeadlock


```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks TruthfulToast
    lg1: Path to the TruthfulToast bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Dati presenti
  s1: Annullato
  s2: Seconda conferma
  s3: Richiesta inviata
  s4: Aziende rimosse
  s5: Svuotamento fallito
  s6: Richiesta respinta
  s7: Arresto dei job
  s8: Pulizia archivio
  s9: Successo annunciato con dati presenti
  s10: Rimozione database
  s11: Pulizia preferenze
  s12: Errore locale
  s13: Riapertura tentata
  s14: Pulizia non confermata
  s15: Reset riuscito
  [*] --> s0
  s0 --> s1: annulli
  s0 --> s2: scegli di svuotare i dati
  s0 --> s3: confermi il reset
  s2 --> s4: confermi con DELETE ALL
  s2 --> s5: confermi con DELETE ALL
  s3 --> s6: il servizio verifica il contesto
  s3 --> s7: il servizio verifica il contesto
  s6 --> s9: il pannello mostra la conferma
  s7 --> s8: si ferma la coda
  s8 --> s10: si tenta lo svuotamento
  s10 --> s11: si tenta la rimozione
  s11 --> s12: si cancellano le preferenze
  s11 --> s13: si cancellano le preferenze
  s13 --> s14: si valuta il risultato
  s13 --> s15: si valuta il risultato
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s3 bugPath
  class s6 bugPath
  class s9 breaks
  class s9 bugPath
```

## Opportuni

[Note e collegamenti al codice](formal/Sync/README.md) · [Specifica](formal/Sync/Sync.tla) · [Configurazione](formal/Sync/Sync.cfg) · [Vista](formal/Sync/view.mjs) · [Output TLC](formal/Sync/tlc.out)

TLC reached 16 states and 20 steps. The chart draws 8 states and 11 arrows.
The chart does not draw 4 steps that stay in one chart state.

### EnabledHonored breaks
The shortest path has 5 steps:
0. Disattivata
1. abiliti la sincronizzazione: Abilitata senza token
2. salvi un token di prova: Abilitata con token
3. richiedi lo snapshot: Snapshot richiesto
4. il servizio recupera le righe: Righe disponibili
5. legge la configurazione effettiva: Ignorata anche se abilitata

### Rules that hold
NoPostWithoutConsent, NoDeadlock


```mermaid
stateDiagram-v2
  state "Legend" as legend {
    lg0: Breaks EnabledHonored
    lg1: Path to the EnabledHonored bug
  }
  class lg0 breaks
  class lg1 bugPath
  s0: Disattivata
  s1: Snapshot richiesto
  s2: Abilitata senza token
  s3: Disattivata con token
  s4: Righe disponibili
  s5: Abilitata con token
  s6: Sincronizzazione disattivata
  s7: Ignorata anche se abilitata
  [*] --> s0
  s0 --> s1: richiedi lo snapshot
  s0 --> s2: abiliti la sincronizzazione
  s0 --> s3: salvi un token di prova
  s1 --> s4: il servizio recupera le righe
  s2 --> s1: richiedi lo snapshot
  s2 --> s5: salvi un token di prova
  s3 --> s1: richiedi lo snapshot
  s3 --> s5: abiliti la sincronizzazione
  s4 --> s6: legge la configurazione effettiva
  s5 --> s1: richiedi lo snapshot
  s4 --> s7: legge la configurazione effettiva
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s4 bugPath
  class s5 bugPath
  class s7 breaks
  class s7 bugPath
```

## API ed export

[Note e collegamenti al codice](formal/Api/README.md) · [Specifica](formal/Api/Api.tla) · [Configurazione](formal/Api/Api.cfg) · [Vista](formal/Api/view.mjs) · [Output TLC](formal/Api/tlc.out)

TLC reached 141 states and 192 steps. The chart draws 14 states and 16 arrows.
The chart does not draw 56 steps that stay in one chart state.

### Rules that hold
PageBounds, CompletePage, EmptyOffset, NoDeadlock


```mermaid
stateDiagram-v2
  s0: Richiesta interna
  s1: Servizio pronto
  s2: Messaggio respinto
  s3: Avvio in corso
  s4: Consultazione negata
  s5: Consultazione ammessa
  s6: Operazione fallita
  s7: Iscrizioni lette
  s8: Iscrizione registrata
  s9: Iscrizione rimossa
  s10: Risposta dati
  s11: Record selezionati
  s12: Pagina pronta
  s13: Esportazione prodotta
  [*] --> s0
  s0 --> s1: verifichi disponibilità e origine
  s0 --> s2: verifichi disponibilità e origine
  s0 --> s3: verifichi disponibilità e origine
  s1 --> s4: il servizio instrada la richiesta
  s1 --> s5: il servizio instrada la richiesta
  s1 --> s6: il servizio instrada la richiesta
  s1 --> s7: il servizio instrada la richiesta
  s1 --> s8: il servizio instrada la richiesta
  s1 --> s9: il servizio instrada la richiesta
  s1 --> s10: il servizio instrada la richiesta
  s5 --> s11: filtri e ordini i record
  s5 --> s6: leggi il dato
  s5 --> s10: leggi il dato
  s11 --> s12: applichi offset e limite
  s12 --> s13: ricevi il risultato
  s12 --> s10: ricevi il risultato
```

## Campagne

[Note e collegamenti al codice](formal/Campaign/README.md) · [Specifica](formal/Campaign/Campaign.tla) · [Configurazione](formal/Campaign/Campaign.cfg) · [Vista](formal/Campaign/view.mjs) · [Output TLC](formal/Campaign/tlc.out)

TLC reached 77 states and 123 steps. The chart draws 11 states and 15 arrows.
The chart does not draw 41 steps that stay in one chart state.

### Rules that hold
Disjoint, Accounted, DefaultTier, DryIsReadOnly, NoDeadlock


```mermaid
stateDiagram-v2
  s0: Piano
  s1: Sola anteprima
  s2: Raccolta
  s3: Passaggio finale
  s4: CSV completo per le unità
  s5: Export fallito
  s6: CSV con lacune
  s7: Fascia A o B
  s8: Altra fascia
  s9: In lista
  s10: Esclusa
  [*] --> s0
  s0 --> s1: chiedi solo il piano
  s0 --> s2: avvii la campagna
  s2 --> s3: registri l#8217;esito di una unità
  s3 --> s4: termina il passaggio finale
  s3 --> s5: termina il passaggio finale
  s3 --> s6: termina il passaggio finale
  s4 --> s7: valuti una riga
  s4 --> s8: valuti una riga
  s6 --> s2: rilanci con il profilo salvato
  s6 --> s7: valuti una riga
  s6 --> s8: valuti una riga
  s5 --> s2: rilanci con il profilo salvato
  s7 --> s9: applichi i criteri postali
  s7 --> s10: applichi i criteri postali
  s8 --> s10: applichi i criteri postali
```


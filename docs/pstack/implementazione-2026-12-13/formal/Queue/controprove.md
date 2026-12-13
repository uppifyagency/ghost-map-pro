# Controprove aggiuntive per Queue

Un guasto per esecuzione. La numerazione segue [le sostituzioni](extra-mutations.json). Ogni variante deve violare la regola indicata. I percorsi sotto provengono dai report TLC dei mutanti e descrivono errori simulati.

## 1. SingleAccounting

Il mutante viola SingleAccounting, Valid, NoPrematureFinish.

The shortest path has 3 steps:
0. Lavori in corso
1. avvio: Lavori in corso
2. tempo scaduto: Lavori in corso
3. risposta tardiva: Risposta tardiva conteggiata

## 2. IdleAfterFinish

Il mutante viola IdleAfterFinish.

The shortest path has 3 steps:
0. Riapri il pannello
1. leggi lo stato: Pannello occupato
2. arriva la fine: Pannello occupato
3. arriva la lettura tardiva: Pannello bloccato

## 3. ClearWins

Il mutante viola ClearWins.

The shortest path has 4 steps:
0. Lotto da salvare
1. salva: Salvataggio in corso
2. cancella: Cancellazione
3. scrittura tardiva: Cancellazione
4. ricostruisci il totale: Lavoro eliminato ricomparso

## 4. RestoreTotal

Il mutante viola RestoreTotal.

The shortest path has 3 steps:
0. Lotto da salvare
1. salva: Salvataggio in corso
2. riavvia: Sessione persa
3. ricostruisci il totale: Totale mancante

## 5. PartialRetry

Il mutante viola PartialRetry.

The shortest path has 3 steps:
0. Ripeti due schede
1. prepara la prima: Ripeti due schede
2. errore sulla seconda: Ripeti due schede
3. accoda le schede pronte: Scheda pronta persa

## 6. NoTargets

Il mutante viola NoTargets.

The shortest path has 2 steps:
0. Solo scarti
1. escludi il sito: Solo scarti
2. registra lo scarto: Nessun esito

## 7. OneFinish

Il mutante viola OneFinish, NoDeadlock.

The shortest path has 4 steps:
0. Lavori in corso
1. avvio: Lavori in corso
2. risposta valida: Lotto concluso
3. pubblica: Riepilogo
4. pubblica: Riepilogo duplicato

## 8. NoPrematureFinish

Il mutante viola NoPrematureFinish.

The shortest path has 6 steps:
0. Lavori in corso
1. avvio: Lavori in corso
2. errore: Lavori in corso
3. arma il timer: Riprova in attesa
4. Stop: In pausa
5. uscita: In pausa
6. pubblica: Fine durante la pausa

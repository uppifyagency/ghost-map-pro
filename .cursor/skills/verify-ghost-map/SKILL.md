---
name: verify-ghost-map
description: Verifica il pannello MV3 di Ghost Map Pro, la persistenza e gli export con Chrome for Testing e dati sintetici.
---

# Ghost Map Pro

## Launch

Dalla radice con Node 22.23, installa le dipendenze locali con `npm install --ignore-scripts --no-package-lock --no-audit --no-fund` se manca puppeteer-core. Imposta E2E_CHROME al binario di Chrome for Testing. Un esempio sulla macchina di verifica è

```sh
export E2E_CHROME="$HOME/.cache/puppeteer/chrome/mac_arm-131.0.6778.204/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
node .cursor/skills/verify-ghost-map/smoke.mjs
```

## Doctor

Lo smoke cerca il worker background/sw.js, verifica il manifest del pannello e aspetta il comando Start. Senza worker verifica il binario e il supporto alle estensioni unpacked. Un processo Chrome attivo da solo non basta.

## Drive

Segui la [mappa](features/README.md). Lo smoke apre il documento reale del pannello in scheda dedicata con proxy locale chiuso, isola il profilo e non apre Maps. Esercita configurazione area, import da selettore file, reload, statistiche, anteprima, CSV, MD vuoto e finestre Failed e Storage. Con `--sync-replay` aggiunge il caso F16 e deve uscire con errore se il servizio ignora l’abilitazione. Usa soltanto il token fittizio interno.

## Evidence

La prima riga indica una cartella temporanea distinta dal profilo con screenshot, file sintetici, CSV e checks.json. Conserva anche l’exit. Un risultato positivo dello smoke base non annulla un fallimento della prova aggiuntiva. Per il riepilogo verificato vedi [pstack](../../../docs/pstack/README.md).

## Cleanup

Il finally chiude solo il browser creato e cancella solo il suo profilo. Le evidenze restano fuori dal repository. Nessuna porta di debug condivisa. Per mantenere i percorsi usa /maintain-verification-skill.

Il flag --reset-replay, da eseguire separatamente, esercita la conferma di ripristino sul solo profilo sintetico in scheda. Esce con errore quando il pannello dichiara successo ma le due aziende restano. Per un replay positivo di sincronizzazione servirebbe un endpoint di test. Lo smoke isola la rete e considera inconcludente un errore diverso dal flag ignorato.

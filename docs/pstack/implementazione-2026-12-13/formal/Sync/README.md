# Verificare il consenso all'invio manuale

Contratto obiettivo di P22 nel [piano](../../../piano-fix-2026-12-13/PIANO.md). La [specifica](Sync.tla) conserva `EnabledHonored` e `NoPostWithoutConsent` del [modello iniziale](../../../formal/Sync/Sync.tla).

La variabile `ui` rappresenta il consenso salvato. `panel` rappresenta la preferenza che il pannello ricorda. Possono divergere se un'altra finestra revoca il consenso. Il clic richiede una sincronizzazione manuale verso A. Durante la lettura del lotto possono cambiare consenso, token o destinazione. Il worker verifica i valori correnti nel passo di invio. Se la destinazione è diventata B occorre una nuova conferma. Con consenso, token e destinazione invariata, il worker invia una sola richiesta. Un errore di rete e un esito positivo sono due stati distinti.

## Controprove

La [mutazione principale](mutation.json) legge la preferenza obsoleta. Viola `NoPostWithoutConsent` e `NoStaleSend` in sei passi, descritti nel [rapporto negativo](negative.md). Le [mutazioni supplementari](extra-mutations.json) simulano il worker che resta sempre spento e quello che non verifica il consenso.

Confrontare [lo smoke originale](../../../../../.cursor/skills/verify-ghost-map/smoke.mjs) e [l'esito sulla base](../../../piano-fix-2026-12-13/evidenze/Sync.txt). Per la prova positiva intercettare il trasporto con un token sintetico. Contare una richiesta dopo consenso e zero dopo revoca in un secondo pannello. Ripetere con token rimosso e destinazione cambiata. Verificare separatamente il payload e la risposta visualizzata anche su errore.

## Limiti

La prova assume una lettura coerente immediatamente prima del dispatch. Non modella una revoca fra tale lettura e l'avvio materiale del fetch. Considera un clic, un lotto disponibile e due destinazioni. Formato e validità del token, deidentificazione, protocollo, redirect e consegna reale richiedono prove sul prodotto. La vista aggrega le due fasi prima dell'invio. Nessuna transizione è esclusa manualmente.

[Rapporto TLC](report.md) · [Mermaid](chart.mmd)

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Sync
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/Sync.tla" --config "$model/Sync.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Sync
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/.tla" --config "$model/.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

# Mostrare l'esito reale del reset

Contratto obiettivo di P17 nel [piano](../../../piano-fix-2026-12-13/PIANO.md). La [specifica](Reset.tla) conserva le regole del [modello iniziale](../../../formal/Reset/Reset.tla) sullo svuotamento, l'annullamento, le preferenze e il reset completo.

Il worker conferma la pulizia se lo svuotamento o la rimozione del database riescono. Se falliscono entrambi restituisce un esito parziale. TLC considera i due ordini di arrivo tra la risposta al richiedente e il broadcast al secondo pannello. Il richiedente deve mostrare un solo riepilogo. Il suo conteggio passa da due a zero soltanto in caso di successo confermato. Un rifiuto, una risposta assente e un errore devono produrre un avviso. Il secondo pannello deve distinguere successo e pulizia parziale.

## Controprove

La [mutazione principale](mutation.json) trasforma il broadcast parziale in una conferma. Viola `TruthfulToast` e `Observer` in otto passi, descritti nel [rapporto negativo](negative.md). Le [mutazioni supplementari](extra-mutations.json) dichiarano successo dopo un rifiuto e ignorano il doppio fallimento nel servizio.

Confrontare [BH01 e BH02](../../../../bug-hunt/README.md) con le [osservazioni storiche](../../../piano-fix-2026-12-13/evidenze/round1.txt). In scheda il comando rifiutato deve lasciare intatti gli indicatori e i dati. Un altro pannello deve visualizzare l'avviso se riceve un reset parziale. Verificare anche la conferma positiva nel pannello nativo su un profilo temporaneo.

## Limiti

La risposta assente modella una richiesta senza effetto osservabile. Il caso con cancellazione realmente avvenuta e risposta persa richiede una rilettura sul prodotto. Il modello aggrega il recapito dei messaggi e assume un singolo reset alla volta. Non verifica la fine dei job attivi, l'elenco attività, le pulizie selettive o la riapertura di IndexedDB. La vista riunisce i casi in cui uno solo dei due pannelli ha ricevuto l'esito. Nessuna transizione è esclusa manualmente.

[Rapporto TLC](report.md) · [Mermaid](chart.mmd)

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Reset
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/Reset.tla" --config "$model/Reset.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Reset
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/.tla" --config "$model/.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

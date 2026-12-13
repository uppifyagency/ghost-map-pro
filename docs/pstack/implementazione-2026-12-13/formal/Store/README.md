# Conservare la riga corretta durante le scritture

Contratto obiettivo di [P01 e P02](../../../piano-fix-2026-12-13/PIANO.md#p01-scritture-tardive--bh20-bh21-r1). La [specifica](Store.tla) conserva i tre invarianti del modello [Store originale](../../../formal/Store/Store.tla). I casi iniziali separano la consegna dei dettagli, due inserimenti concorrenti e gli aggiornamenti tardivi.

- In `delivery` la quota resta distinta dagli errori recuperabili. I dettagli possono arrivare prima della scheda e scadere.
- In `same` e `different` due scoperte A e B sono già in attesa. Ogni transazione legge l'archivio al proprio turno. TLC esplora entrambi gli ordini. Ogni scoperta porta un campo diverso. Lo stesso CID richiede una sola chiave, un solo inserimento dichiarato ed entrambi i campi sulla riga. Due CID distinti richiedono due chiavi e campi separati.
- In `email` e `website` A e B esistono già con lo stesso CID. Un lavoro per A resta in attesa. Si può cancellare A, aggiornare il sito o scoprire un altro nome. Se rimane solo B, la scoperta per C può arricchire B. Se ci sono due chiavi possibili, la scoperta segnala conflitto. La risposta del lavoro per A deve rispettare la chiave e il sito di partenza. Il controllo positivo richiede il salvataggio se nulla è cambiato.

## Controprove

La [mutazione principale](mutation.json) sceglie B quando manca A. Viola `SurvivorSafe` in tre passi, descritti nel [rapporto negativo](negative.md). Le [mutazioni supplementari](extra-mutations.json) anticipano erroneamente un dettaglio, disabilitano la deduplica e ignorano il cambio di sito.

Ripetere [R1](../../../../bug-hunt/review-2026-12-13/archive.mjs) su una copia v5. La patch tardiva deve restituire null e conservare l'email della superstite. Ripetere [BH20 e BH21](../../../../bug-hunt/round2/websites.mjs) con le attese corrette. La riga eliminata resta assente e il sito più recente resta invariato. Usare [BH32](../../../../bug-hunt/round2/data.mjs) per gli slug equivalenti e aggiungere i due invii simultanei. I replay storici registrano gli esiti precedenti.

## Limiti

La prova assume una transazione indivisibile, due chiavi e CID già interpretati. Esclude riuso della stessa chiave dopo cancellazione, migrazione fisica, put completi, verifica URL e correttezza degli indici. La vista aggrega il dettaglio in attesa e gli stati di recupero. Nessuna transizione è esclusa manualmente.

[Rapporto TLC](report.md) · [Mermaid](chart.mmd)

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Store
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/Store.tla" --config "$model/Store.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

Per rigenerare il diagramma dalla radice con Node 22.22.1 e pstack 0.15.51, usare una directory temporanea vuota.

```sh
model=docs/pstack/implementazione-2026-12-13/formal/Store
statechart="$HOME/.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart"
"$statechart" "$model/.tla" --config "$model/.cfg" --view "$model/view.mjs" --out "$(mktemp -d)"
```

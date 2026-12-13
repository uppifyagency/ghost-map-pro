# Brief comune dei lettori · studio Ghost Map Pro 2026-12-13

## Obiettivo
Vlad vuole consolidare Ghost Map Pro (estensione Chrome MV3, v9.13.0, main `a34caca`) come estensione top tier per funzionamento, funzionalità, capacità e solidità. Questo giro è solo studio: capire cosa l'area doveva ottenere, come funziona oggi, e proporre come semplificarla, ottimizzarla e migliorarla. Nessuna modifica al prodotto.

## Regole
- Sola lettura su tutto il repository. L'unico file che scrivi è il tuo rapporto in `docs/pstack/studio-2026-12-13/aree/<slug>.md`. Niente commit, niente git, niente rete (salvo il lettore `benchmark`).
- Non avviare altri agenti. Non fare domande alla persona.
- Non ripetere i difetti già censiti e in gran parte già corretti oggi: BH01–BH38 (`docs/bug-hunt/README.md`, `docs/bug-hunt/round2/README.md`), i sei casi pstack (`docs/pstack/README.md`) e i fix P01–P23 (`docs/pstack/piano-fix-2026-12-13/PIANO.md`, `docs/pstack/implementazione-2026-12-13/README.md`). Citali solo se una proposta strutturale ne elimina la classe intera.
- Cerca cause strutturali, non altri bug puntuali: stato duplicato, due fonti di verità, funzioni giganti, strati con un solo chiamante, codice morto, configurazione che il runtime ignora, protezioni aggiunte sopra protezioni, lavoro ripetuto, colli di bottiglia, capacità mancanti rispetto all'intento.
- La baseline misurata è in `docs/pstack/studio-2026-12-13/metriche.txt` (generata da `metriche.py`). La lunghezza delle funzioni lì è un'euristica: verifica prima di citarla.
- Ogni numero che riporti porta un'etichetta: **misurato** (con il comando), **documentato** (con il file) o **stima**.
- Leggi il codice vero prima di affermare. Un'affermazione senza riga letta va marcata `ipotesi`.
- Se esiste `graphify-out/graph.json` usalo, altrimenti ignora la regola graphify (oggi la cartella non esiste).

## Formato del rapporto (italiano, massimo 1.600 parole, mai il carattere lineetta lunga)
```
# <Area>
## Intento
3-6 righe: cosa doveva ottenere l'area per l'utente, con il documento o il codice da cui lo deduci.
## Come funziona oggi
Massimo 10 punti, ciascuno con un path:riga.
## Proposte
Da 6 a 12 righe, ordinate per valore decrescente, in questo formato esatto su UNA riga ciascuna:
- [S1] | titolo breve | path/del/file.js:123 | `frammento testuale copiato da quella riga` | problema | proposta concreta | beneficio atteso | sforzo S/M/L | rischio | come verificarlo
## Cosa non toccare
Fino a 5 punti: parti che funzionano bene e vanno preservate, con path:riga.
## Domande aperte per Vlad
Fino a 3, solo decisioni di prodotto che il codice non può risolvere.
```
Prefissi: `S` semplificare (togliere o unificare), `O` ottimizzare (tempo, memoria, richieste, quota), `M` migliorare capacità o esperienza, `R` robustezza. Numera per prefisso.

Il frammento fra apici inversi deve essere copiato alla lettera da una singola riga del file citato (basta una parte della riga, almeno 12 caratteri, senza il carattere `|`). Uno script (`verifica-citazioni.py`) lo cerca entro 5 righe dal numero indicato: una citazione che non si trova invalida la proposta. Prima di finire esegui `python3 docs/pstack/studio-2026-12-13/verifica-citazioni.py docs/pstack/studio-2026-12-13/aree/<slug>.md` e correggi finché esce 0.

## Risposta finale
Tre righe: `PASS` o `ISSUES` o `BLOCKED`, il percorso del rapporto, l'esito del verificatore, e le 3 proposte di maggior valore in una riga ciascuna.

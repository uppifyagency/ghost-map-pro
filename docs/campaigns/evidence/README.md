# Evidenza della campagna di certificazione ICP — 2026-08-28

Queste due misure sono la base di ogni numero in `../ICP_CERTIFICATION_PLAYBOOK.md` e di ogni
riga di `../ICP_CERTIFICATION_TRAIL.tsv`. Stanno qui perché il trail puntava a file in una
directory temporanea di sessione: verificabili quel giorno, spariti al primo riavvio.

| file | contenuto | come si rigenera |
|---|---|---|
| `vies-census-2026-08-28.jsonl` | censimento completo, 842 P.IVA distinte su VIES | `node scripts/icp-vies-identity.mjs --in <export>.csv --cache <questo file>` |
| `site-signals-2026-08-28.jsonl` | 1565 domini propri, una richiesta HTTP ciascuno | `node scripts/icp-site-signals.mjs --in <export>.csv --cache <questo file>` |

Entrambi gli script leggono la cache prima di fare qualsiasi richiesta, quindi rilanciarli con
questi file come `--cache` ricalcola i report **senza toccare la rete**. È il modo per rivedere
una conclusione senza rifare la misura.

Per rimisurare da zero, cancella il file e rilancia. Per riprovare solo i domini che non hanno
risposto, `--retry-failed 1`: la cache è append-only e l'ultima riga per host vince.

## Non pubblicare `vies-census`

`vies-census-2026-08-28.jsonl` contiene ragione sociale e sede legale come le restituisce il
registro europeo. Per le 86 ditte individuali la ragione sociale **è il nome di una persona** e
la sede legale può essere la sua abitazione. Sono dati di un registro pubblico, ma restano dati
personali di persone fisiche.

Questo file non va nel mirror pubblico `uppifyagency/ghostmap`, che ospita il solo sottoinsieme
runtime scrubbato. `site-signals` non ha lo stesso problema: contiene host e booleani.

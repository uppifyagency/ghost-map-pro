# Corsa notturna 14 dicembre 2026 · regole comuni dei thread

## Obiettivo
Vlad vuole consolidare Ghost Map Pro (estensione Chrome MV3 a uso privato, mai sul Chrome Web Store; strumento manuale e motore delle sue campagne ICP) come estensione top tier per funzionamento, capacità e solidità. Lo studio è in `/Users/vladvrinceanu/Desktop/ghost-map-pro/docs/pstack/studio-2026-12-13/STUDIO.md`, con i rapporti d'area in `aree/`. Questi file non sono in git: leggili dal percorso assoluto, non dal tuo worktree. Stanotte si esegue la fase 0 e le mosse piccole indipendenti. Vlad dorme e rilegge domattina.

## Regole
1. Un thread, una PR. Lavori nel tuo worktree, sul ramo che ti è stato dato, partito da `origin/main` (`a34caca`). Non toccare il checkout principale `/Users/vladvrinceanu/Desktop/ghost-map-pro` se non in lettura.
2. Tocca solo i file elencati nella tua unità più i test pertinenti. Se serve un altro file di prodotto, fermati su quello e scrivilo nel rapporto: altri thread lavorano in parallelo su file diversi.
3. Nessuna domanda alla persona. Scegli ciò che si può annullare e dichiaralo. Non fare merge, force-push, deploy o cancellazioni di dati. Mai `rm` su file dell'utente fuori dal worktree.
4. Budget: resta sotto 230.000 token di contesto. Non avviare subagenti. Leggi i file per intervalli di righe, non interi quando superano 500 righe. Se a circa 180.000 token non hai finito, pubblica ciò che è verificato e scrivi nel corpo della PR cosa manca. Non restare in attesa: se un comando dura più di 10 minuti, interrompilo e riportalo.
5. Metodo pstack: leggi `/Users/vladvrinceanu/.claude/plugins/pstack-upstream-marketplace/pstack/skills/poteto-mode/SKILL.md` e segui il playbook indicato nella tua unità (`playbooks/<nome>.md` nella stessa cartella). Prima riproduci o misura lo stato di partenza, poi cambia, poi misura di nuovo.
6. Prova: test che fallisce prima e passa dopo, importando il modulo vero (non copie del codice, non regex sul testo del sorgente). Poi `node tests/run-all-node.mjs` e `npx eslint .` nel worktree. Base nota su `a34caca` con Node 26: 179 runner verdi su 184. I 5 rossi di base sono `tests/run-icp-campaign-node.mjs` (wrapper che non legge l'output di Node 26) e 4 runner con fixture private assenti (`run-w2-order-online-creditcards`, `run-watcher-index-fallback`, `run-watcher-replay`, `run-detail-fetcher-replay`). Nessun rosso nuovo. Lint di base: 0 errori, 41 avvisi; non aumentarli.
7. `node` nel PATH è v26.13.0. Le dipendenze di sviluppo non sono nel worktree: esegui `npm install` lì (non esiste lockfile).
8. Prova in Chrome solo se la tua unità lo chiede. Cerca Chrome for Testing con `find ~/.cache/puppeteer -name "Google Chrome for Testing" -maxdepth 8`; se manca puoi installarlo con `npx @puppeteer/browsers install chrome@131 --path ~/.cache/puppeteer`. Profilo temporaneo, dati sintetici, nessuna richiesta a Google Maps, a siti di aziende o a VIES. Se non riesci a provare in Chrome, scrivi "non verificato in Chrome", non dedurlo.
9. Ogni numero porta l'etichetta misurato (con il comando), documentato (con il file) o stima.
10. Testi in italiano nei documenti e nel corpo della PR, mai il carattere lineetta lunga. Codice, commenti e messaggi di commit in inglese come nel resto del repository.
11. PR: aperta pronta per la revisione (non bozza) con lo strumento `pull_request_create`, base `main`, titolo `type(scope): subject`, corpo di 40 righe al massimo con le sezioni `## Why`, `## What changed`, `## Scope`, `## Tradeoffs`, `## Blast Radius`, `## Verification`. Chiudi i messaggi di commit con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` e il corpo della PR con `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
12. Ultima riga della tua risposta finale: `PR <URL completo>, head <SHA>, test <verdi>/<totali>, lint <errori>/<avvisi>, Chrome <verificato|non verificato|non richiesto>`. Prima di quella riga: cosa hai cambiato, cosa hai scelto da solo, cosa resta aperto, in 15 righe al massimo.

## Unità e thread
| Unità | Ramo | Thread | Stato |
|---|---|---|---|
| N01 Suite di test affidabile e CI | `notte/n01-test-ci` | `mcp:launch:3ae836a5297fa04afeb61fbb8915f596d09c62f2194df199ee1a4df9fcf00471` | ondata 1, in corso |
| N04 Backup e ripristino dell'archivio | `notte/n04-backup-ripristino` | `mcp:launch:27e5aaf24e1530e6b09b17f6bdc46bfd8b75b4796fcf96fdc5e44004a64cd399` | ondata 1, in corso |
| N05 Area: città accentate e blocco Google | `notte/n05-area-citta-blocco` | `mcp:launch:a577c47474f15fcb8ad7318dd334fab24f63746b528558535fa1fc08a29f4196` | ondata 1, in corso |
| N06 Email: link di contatto della home | `notte/n06-email-link-home` | `mcp:launch:e00c38121853fad61b2e1c78ad5ab39d319a8ce98aeb713e9f630f23858e28a5` | PR #104, secondo giro dopo revisione |
| N02 Lint a zero | da creare | | ondata 2, dopo N01 |
| N03 Versionare docs/pstack, docs/bug-hunt, .cursor | `notte/n03-versionare-prove` | `mcp:launch:5715cf4e1d6063d64bb2ea1a28f6374319dd4843a48314928708ee2a365ab40f` | in corso |
| N07 Scoperta: CID e coordinate dal link della scheda | `notte/n07-scoperta-id-da-link` | `mcp:launch:0af460243c5311cf23bbce8e242bcbb8ddcb69d7924081bd07156e99824e4d98` | in corso |
| N08 Pannello: invito a Extract, modale area, CSS morto | `notte/n08-pannello-piccoli` | `mcp:launch:7abd118b1bcf970d7724dfd13c7ff5625b8cde19aacaffd6eabd7bb5c5add39a` | in corso |

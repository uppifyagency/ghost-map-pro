# Fondamenta

## Intento
Le fondamenta devono dare a Vlad un verde affidabile a ogni cambio e un pacchetto per il Chrome Web Store che contenga solo il prodotto e dichiari quello che fa. `tests/run-all-node.mjs:7-12` chiede un unico ingresso con exit code onesto. `eslint.config.mjs:8-14` blocca le classi di bug già uscite. `package.json:5` limita npm agli strumenti di sviluppo. `docs/DEVELOPMENT.md:521` descrive lo ZIP.

## Come funziona oggi
- `npm test` esegue solo `run-*.mjs` (`tests/run-all-node.mjs:41`), uno alla volta (`:58`). Su main `a34caca` con Node v26.13.0: **179/184 in 51,6 s** (**misurato**, `time npm test`).
- I 5 rossi non dipendono dal prodotto. Quattro cercano fixture PII ignorate da git (`.gitignore:52`). Il quinto è il wrapper ICP, che cerca `# fail` nell'output del reporter (`tests/run-icp-campaign-node.mjs:52`). Node 26 non stampa quel testo, eppure le 12 suite passano tutte con `node --test` (**misurato**).
- Tre runner occupano 24,4 s su 53. 160 durano meno di 0,3 s, mediana 0,07 s. Con 8 processi in parallelo: **12 s**, stessi 5 fallimenti (**misurato**, cronometro per file e `xargs -P 8`).
- Classificazione dei 184 runner (36.729 righe) con lo script `/tmp/fond-tech.py` (**misurato**, euristica):

| Tecnica | File | Righe |
|---|---|---|
| importano il modulo vero | 68 | 12.273 |
| importano il modulo e controllano il testo | 30 | 6.352 |
| rigenerano il codice con `vm` o `new Function` | 30 | 7.525 |
| solo regex sul sorgente | 27 | 5.436 |
| copie a mano, senza legame col prodotto | 25 | 4.572 |
| leggono il sorgente senza eseguirlo | 4 | 571 |

  In tutto: 494 asserzioni regex o `includes` sul testo; 83 runner con il marcatore `LAST-SYNCED` delle copie; 171 con un contatore `let passed = 0` fatto a mano; solo 13 su `node:test` (**misurato**, grep).
- 8.921 righe di test non le esegue nessuno script: 31 `*.test.js` per browser, 4 HTML, 2 sonde. `tests/README.md:1` parla ancora della v8.6.0 (**misurato**).
- ESLint: 41 avvisi, 0 errori. 36 sono `no-unused-vars`, di cui circa 17 import morti (7 in `background/index.js:56-111`). 5 sono `eslint-disable no-console` inutili, perché la regola è spenta (**misurato**, `npx eslint . -f json`). `scripts/` e `tests/` restano fuori dal lint (`eslint.config.mjs:41`).
- Mancano CI (`.github` assente), una versione di Node fissata e il lockfile (`.gitignore:27`). Tipi: 0 file `@ts-check`, ma già 472 `@param` e 316 `@returns` (**misurato**).
- Il manifest chiede `https://*/*` in modo permanente (`manifest.json:22`), più `tabs` e `scripting`. Nessuna CSP dichiarata, quindi vale la predefinita MV3, e non c'è script inline (**misurato**). Il logger di sviluppo (`ui/sidepanel.html:694`) si spegne solo se c'è `update_url` (`lib/config.js:33`), e `ui/dev-bootstrap.js:5` duplica `lib/devLogger.js`.
- Lo ZIP della guida (`docs/DEVELOPMENT.md:523`) impacchetta **1.243 file, 12,4 MB**. Il runtime è **72 file, 1,9 MB** (**misurato**, `find` e `wc -c`).
- Docs: 227 file versionati, 99 storici (archive, forensic, improvements, ui-redesign). Le 81 mappe `docs/codebase-map` hanno il **32%** di ancore valide (529 OK, 1.068 spostate, 63 mancanti), ma il controllo esce 0 senza `--strict` (**misurato**, `node scripts/check-doc-anchors.mjs`). In radice 10 file di sessione; i 5 script di `memlog/` hanno lo stesso md5.

## Proposte
- [R1] | Suite rossa per lo strumento | tests/run-icp-campaign-node.mjs:52 | `const fail = Number((out.match(/^# fail (\d+)$/m)` | l'esito dipende dal testo del reporter e Node non è fissato: su Node 26 dodici suite verdi risultano FAIL | usare `res.status` o `--test-reporter=tap`; aggiungere `.nvmrc` ed `engines` (lo skill verify indica Node 22.23) | verde uguale su ogni macchina | S | basso | il wrapper esce 0 su Node 22 e 26
- [R2] | ZIP da allowlist | docs/DEVELOPMENT.md:523 | `zip -r ghost-map-pro-vX.Y.Z.zip . \` | impacchetta 1.243 file al posto di 72, inclusi i non versionati: fixture PII o CSV di campagna presenti in locale finirebbero sullo Store | `scripts/pack.mjs` che copia manifest, background, content, lib, ui, offscreen e icons, esclude il codice di sviluppo e controlla che ogni file citato dal manifest esista | pacchetto di 1,9 MB senza dati personali | S | basso | `unzip -l` elenca circa 70 file e la cartella si carica unpacked
- [M1] | CI minima | tests/run-watcher-index-fallback-node.mjs:41 | `const FIXTURE = join(__dirname, 'runtime', 'fixtures'` | niente CI, niente lockfile, e 4 runner falliscono su ogni clone pulito perché la fixture è privata | GitHub Actions su Node fissato: `npm ci`, `npm test`, `lint:strict`, `check-doc-anchors --strict`; versionare il lockfile; senza fixture SKIP esplicito o fixture sintetica | ogni PR verificata in circa un minuto (stima) | M | basso | una PR con un `no-undef` voluto diventa rossa
- [O1] | Suite parallela su node:test | tests/run-all-node.mjs:58 | `const res = spawnSync(process.execPath, [file], {` | sequenziale per paura di fixture condivise, ma solo 3 runner scrivono: due in cartelle temporanee, uno dietro `GMP_UPDATE_BASELINE` | pool di processi subito, poi `node --test --test-concurrency` con `node:assert` al posto dei 171 contatori | da 51,6 a 12 s **misurato**, filtro per nome, TAP per la CI | S | basso | `time npm test` sotto 15 s con gli stessi esiti
- [S1] | Test su copie del codice | tests/run-autoscaler-pure-logic-node.mjs:27 | `LAST-SYNCED: 2026-05-09 with lib/AutoScaler.js:29-228.` | 25 runner provano copie a mano e 30 rigenerano il codice: passano anche quando il prodotto diverge | importare il modulo vero; se il top-level usa `chrome.*`, estrarre la funzione pura; togliere le repliche PRE_FIX | circa 4.500 righe in meno (stima) e test che falliscono quando il prodotto cambia | M | medio | mutare una riga di `lib/AutoScaler.js` fa fallire il test
- [S2] | Test sul testo del sorgente | tests/run-area-search-finish-honesty-node.mjs:44 | `const asSrc = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');` | 494 asserzioni regex: una rinomina le rompe, un bug di comportamento le supera | i controlli strutturali (no-toplevel-state, bulk-falsy-defaults, census-dead-code) diventano `no-restricted-syntax`; il resto si riscrive sul comportamento o si cancella se la prova esiste già | meno fragilità su circa 12.000 righe (stima) | L | medio | una rinomina non rompe nessun test
- [R3] | Permesso host opzionale | manifest.json:22 | `"https://*/*"` | serve solo all'arricchimento email ma si concede all'installazione, e `tests/run-manifest-permissions-node.mjs:39` lo rende obbligatorio | `optional_host_permissions` più `chrome.permissions.request` al primo avvio email; verificare se `tabs` serve ancora (ipotesi) | revisione Store più leggera e avviso di installazione più breve (documentato da Chrome, non riletto) | M | medio | senza grant Maps funziona e l'email chiede il permesso
- [M2] | Privacy e conformità vere | docs/PRIVACY_POLICY.md:7 | `does not transmit any data to external servers` | falso: la città va a Nominatim (background/area-search.js:3777), i font a Google, i dati ai webhook (lib/ExportAPI.js:1567); i due report del 2025-12-16 hanno autori inventati e citano ancora `http://*/*` | riscrivere la policy dal codice e sostituire i report con `docs/store/` (scheda, permessi giustificati, uso dei dati) controllata dal test del manifest | meno rischio di rifiuto e di contestazioni GDPR (rischio dichiarato, non valutato da un legale) | S | basso | ogni dominio contattato compare nella policy
- [S3] | Test per browser orfani | tests/run-all-node.mjs:41 | `if (/^run-.*\.mjs$/.test(entry)) out.push(full);` | 8.921 righe mai eseguite e un README della v8.6.0 | cancellarle (git le conserva); README di 20 righe su lancio, tecniche ammesse e fixture | niente finta copertura | S | basso | `npm test` dà gli stessi esiti
- [S4] | Lint a zero e più ampio | eslint.config.mjs:30 | `'tests/**',` | 41 avvisi ignorati; CLI ICP e test senza nemmeno `no-undef` | togliere i 17 import morti e i 5 disable; estendere `files` a `scripts/` e `tests/` con i globali node; `lint:strict` in CI | `no-undef` ovunque | S | basso | `npm run lint:strict` esce 0
- [M3] | Tipi senza build | package.json:5 | `This package.json exists only for local dev tooling` | nessun controllo di tipo pur con 472 `@param`; TypeScript richiederebbe un bundler che oggi non c'è | `jsconfig.json` con `checkJs` per cartella, da `lib/`, e `tsc --noEmit` in CI (`typescript` come devDependency) | errori di forma tra moduli prima dei test, senza migrare | M | basso | `tsc` su `lib/` senza errori nuovi
- [S5] | Docs vive separate dalla storia | scripts/check-doc-anchors.mjs:235 | `if (STRICT && broken > 0) {` | 99 documenti storici, mappe al 32% che passano comunque, 10 file di sessione in radice, 5 script identici in memlog | radice con README, CHANGELOG, LICENSE e CLAUDE.md; cancellare `.resolved`, Review, HANDOFF, memlog e `docs/archive` (git li conserva); tenere ARCHITECTURE, DEVELOPMENT, EXPORT_API, store e campaigns, e codebase-map solo se `--strict` passa in CI | da 227 a circa 40 documenti (stima) | S | basso | `check-doc-anchors --strict` esce 0

## Cosa non toccare
- `tests/run-all-node.mjs:61-75`: timeout per runner e motivo del fallimento in una riga.
- `manifest.json:61-79`: `web_accessible_resources` ristretti ai domini Google, protetti da `tests/run-manifest-permissions-node.mjs:41-48`.
- `eslint.config.mjs:54-79`: `no-undef` e `import/no-cycle` come errori, legati a bug reali.
- `.gitignore:46-75`: esclusione dei dati PII. Manca solo la stessa regola nello ZIP.
- `tests/icp-*.test.mjs`: usano già `node:test` e importano i moduli veri, sono il modello.

## Domande aperte per Vlad
1. Lo scraping di Maps contrasta con i termini di Google, e la rotazione di User-Agent e fingerprint (`background/email-scraper-v2.js:1012`, `lib/FingerprintGenerator.js`) può portare al rifiuto dello Store (ipotesi). Store pubblico, non in elenco o distribuzione privata?
2. Per il GDPR l'utente è titolare dei dati raccolti (nomi dei titolari, email di ditte individuali). Vuoi base giuridica e conservazione dichiarate nel prodotto, per esempio una scadenza dei record?
3. Gli strumenti ICP in `scripts/` sono prodotto o strumento personale? Da questo dipende se lint, CI e docs li trattano come codice di prima classe.

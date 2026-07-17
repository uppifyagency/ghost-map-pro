# Rimanenze — review avversariale fix BUG-1 → BUG-8 + F8

**Ultimo aggiornamento:** 2026-07-07 (SESSIONE DI CHIUSURA — tutti i residui aperti risolti in TDD con adversarial review Opus 4.8 per ogni tic).
**Ambito:** revisione first-principles di TUTTI i fix committati del report forense. BUG-1..6 + BUG-4 revisionati direttamente; BUG-5, BUG-7, BUG-8, F8 revisionati da sub-agent avversariali indipendenti (mandato: refutare, verificare fedeltà test, trovare residui). Finding ad alta gravità ri-verificati a mano.
**Metodo:** lettura codice reale, diff pre/post, esecuzione suite + test singoli, tracciamento manuale dato→CSV. Ogni tic: RED→GREEN (TDD) + review avversariale con 2–3 sub-agent Opus 4.8 indipendenti (mandato di refutazione), re-iterazione sui finding confermati.
**Commit revisionati (baseline):** `b2d0e18` (1), `201841b` (2), `280e6ef` (3), `773349b` (4), `6bef865` (5), `4730c02` (6), `f06c0bc` (7), `dad00fe` (8), `74dd076` (F8), `75660bc` (hardening: chiude 5 residui).

**Legenda:** ✅ CHIUSO · 🟡 APERTO · ℹ️ informativo/by-design · 🔴 gravità ALTA

---

## ✅ SESSIONE DI CHIUSURA 2026-07-07 — TUTTI i residui aperti risolti

Ogni voce sotto è stata implementata in TDD (test RED→GREEN sul codice reale) e superata da adversarial review Opus 4.8. **Suite: 122/122** (era 117; +5 nuovi runner). Nessuna modifica committata a fine sessione (a discrezione utente).

| Residuo | Gravità | Stato | Fix |
|---|---|---|---|
| **BUG-8 #8.1** raw P.IVA colonna inerte | 🔴 ALTO | ✅ CHIUSO | `extractPartitaIvaWithRaw()` (SSOT `lib/partitaIva.js`) preserva il candidato rifiutato; propagato via `italianTaxCodes` → `buildBusinessUpdates` → merge → col 54. Wrapper `extractPartitaIva` byte-identico. |
| **BUG-8 A1** (nuovo) tab-path estrazione morta in page-realm | 🔴 (scoperto in review) | ✅ CHIUSO | estrazione tax-code spostata al SW (`extractTaxCodesFromText`); la funzione iniettata ritorna solo `pageText`. Risana anche il valid-P.IVA/C.F. morto dal refactor SSOT. |
| **BUG-8 P3** (nuovo) early-exit `stopOnFirstSuccess` senza save | 🟡 (dormiente) | ✅ CHIUSO | aggiunto `updateBusinessMerge` prima del return (perdeva email + raw). |
| **BUG-8 P2 / #8.3** pollution + test path reale | 🟡 media | ✅ CHIUSO | guard `existingPartitaIva` (no raw se valido già in DB); test reale estrazione→ingest→col 54. |
| **BUG-5 #5.1** status che mente + filtro debole in ExportAPI | 🟡 media | ✅ CHIUSO | estratto SSOT `lib/exportSanitize.js` (`cleanEmailsForCsv`+`deriveScrapeStatus`); ExportAPI CSV/MD/JSON lo riusa; `cleanEmails` locale rimosso. |
| **BUG-3 #3.1 / BUG-4 #4.3** seam social snapshot stale | 🟡 bassa | ✅ CHIUSO | i 3 save email-scraper ora forma-funzione `updateBusinessMerge(key, current => buildBusinessUpdates({… existingSocial: current?.social …}))`. |
| **BUG-2 #2.3** anchor detail-fetcher price-range | 🟡 | ✅ CHIUSO | anchor allargato `(?:null|"[^"]*"),null,null,<r>,<n>`; replay asserito (rating/reviewCount==oracle), baseline rigenerata, mirror sincronizzato. |
| **BUG-7 #7.1** retry ri-scrapa gli skip | 🟡 bassa | ✅ CHIUSO | `db.getFailedBusinesses` esclude `scrapedFrom===SKIPPED_INVALID_URL` (allineato al count path). |
| **BUG-7 #7.2** test non gate il producer | 🟡 bassa | ✅ CHIUSO | source-pin: il producer usa `buildInvalidUrlSkipUpdate()`, no literal inline. |
| **BUG-4 #4.2** TOCTOU ramo new-record | 🟡 bassa | ✅ CHIUSO | ramo new di `handleBusinessFound` ora atomico via `updateBusinessMerge(dbKey, current => fillHolesPatch(current, business,…), {})`. |
| **BUG-6 #6.3** toast sidepanel non gated | 🟡 bassa | ✅ CHIUSO | estratto `buildExportToastMessage` puro + test (extract-eval) + source-pin `?? state.stats.total`. |
| **BUG-6 #6.4** nessun log scarti | 🟡 bassa | ✅ CHIUSO | `logger.info` emitted/discarded in `exportData`. |
| **BUG-5 #5.4** failed-modal CSV formula-injection | ℹ️→🟡 (reale) | ✅ CHIUSO | `escapeCsvField` ora guard anti-formula (apostrofo su `=+-@\t\r`). |
| **F8.2** commento cross-ref escape | ℹ️ | ✅ CHIUSO | commento a `data-exporter.js` (l'escape è la difesa portante; gate `run-rating-reviews-escape-f8b`). |
| **BUG-8 #8.4** escaping codiceFiscale | ℹ️ | ✅ RISOLTO (nil-risk) | CF è validato a 16 alfanumerici (regex struttura) → non può contenere `"`/`,`; il wrapper `="…"` è sicuro per invariante di validazione. Nessun fix necessario. |

**Nuovi test (auto-discovered):** `run-piva-raw-realpath-bug8`, `run-tab-fallback-piva-extraction-bug8`, `run-export-api-status-filter-bug5`, `run-export-toast-message-bug6`, `run-failed-modal-csv-injection-bug5`; estesi `run-skipped-invalid-url-bug7`, `run-business-updates-social-bug3`, `run-detail-fields-parser`, `run-detail-fetcher-replay`.

### Follow-up dal review finale (chiusi nella stessa sessione)
- **BUG-4 #4.2 stats honesty:** il ramo new-record ora ritorna `status: wroteKey != null ? 'saved' : 'duplicate'` — se una insert concorrente vince la corsa (patch fill-holes vuoto, nessun write), il counter non gonfia più `saved`. Chiuso.
- **BUG-4 #4.2 test-gap:** aggiunto Case 17 in `run-fullput-race-bug4-node.mjs` (fn+`{}`-fallback su riga assente → insert; race → no-clobber + ritorno null). Chiuso (46/46).

### Residui RESIDUI (LOW, accettati / pre-esistenti — non bloccanti)
- **Retry count↔action predicate divergence (oltre lo skip):** `db.getFailedBusinesses` include su `hasScrapeError` da solo; `getFailedBusinessesFromDB` richiede `emailScraped && !email`. Finestra stretta (`buildBusinessUpdates` pulisce `scrapeError` su successo). Pre-esistente, fuori scope BUG-7.
- **BUG-2 fallback multi-place non corroborato:** se nessun tuple è corroborato da un conteggio visualizzato, `|| ratingTuples[0]` può favorire un vicino con price-range. Mitigato dalla corroborazione nel caso comune; tracciato come TODO Wave 2 (subject-sub-tree) in `detail-fetcher.js`.
- **BUG-5 #5.4 categorizzazione modale su email raw:** `categorizeFailure`/label del modal falliti usano `b.email` raw, non il post-filtro. Il modal è diagnostico; lo stato autoritativo è l'export (ora onesto). `failed-modal.js` è script classico (no import della SSOT) → non risolvibile senza convertirlo a modulo. Basso impatto.
- **BUG-8 P2 raw-drop senza log:** quando `existingPartitaIva` è valido, il candidato raw di questo run è scartato senza `logger.debug`. By-design (evita rumore in col 54); `lib/businessUpdates.js` è puro *by design* (zero import) → non vi si aggiunge un logger. Osservabilità minore.
- **codebase-map:** aggiornati i cambi strutturali (`functions/lib/exportSanitize.md` NEW, `partitaIva.md` NEW, firma in `businessUpdates.md`). Le mappe dei file con sole modifiche comportamentali (data-exporter, email-scraper-v2, TabScraperFallback, index, ExportAPI, db, detail-fetcher, sidepanel, failed-modal, parser) vanno rinfrescate al momento del commit/PR (regola di sync).

## Riepilogo

| Bug | Fix corretto? | Residui aperti | Nota |
|---|---|---|---|
| BUG-1 rating troncato | ✅ solido | — | pulito |
| BUG-2 reviews sbagliati | ⚠️ parziale | 🟡 1 (+1 ℹ️) | card-path chiuso; detail-fetcher anchor gap |
| BUG-3 social azzerati | ✅ solido | 🟡 1 (seam, = BUG-4 #4.3) | — |
| BUG-4 race full-put | ✅ solido | 🟡 2 (+1 ℹ️) | 2 residui chiusi da `75660bc` |
| BUG-5 status che mente | ✅ solido (path UI) | 🟡 1 (+3 ℹ️) | **classe bug viva in ExportAPI.js** |
| BUG-6 count out-of-radius | ✅ solido | 🟡 2 (+note) | 1 residuo chiuso da `75660bc` |
| BUG-7 skipped_invalid_url | ✅ solido | 🟡 2 | entrambi bassi/pre-esistenti |
| BUG-8 P.IVA persa | 🔴 **parziale (di fatto NO)** | 🔴 1 ALTO + 🟡 1 | **il fix colpisce un campo mai popolato** |
| F8 rating type-guard | ✅ solido (guard + escape cella) | — (2 ℹ️) | chiuso da `74dd076` + `75660bc` F8-b |

**Il residuo più importante è BUG-8 R1 (🔴 ALTO): il fix è cosmetico — la vera perdita silenziosa di P.IVA sopravvive.**

---

## ✅ Residui GIÀ CHIUSI (per tracciabilità)

Chiusi da `74dd076` e `75660bc` — NON riaprire, ma tenerne memoria:

| ID orig. | Descrizione | Chiuso da | Come |
|---|---|---|---|
| #3.2 / F8 | type-guard asimmetrico su `rating` in `computeEnrichmentPatch` | `74dd076` + `75660bc` (F8-b) | guard `typeof number && 0..5` (`lib/enrichmentMerge.js:87-88`) + `escapeCsv` sulle celle Rating/Reviews (`background/data-exporter.js:469-470`) |
| #2.2 | test BUG-2 (c) su mirror copiato, non sul codice reale | `75660bc` | test ora carica il vero `content/gmb/detail-fetcher.js` in VM (`tests/run-reviews-count-bug2-node.mjs`) |
| #4.1 | primitivo racy legacy (metodo `updateBusiness(url,updates)` + `resetFailedForRetry`) | `75660bc` | metodo read→full-put a 2 tx e `resetFailedForRetry` RIMOSSI. *Nota:* l'export standalone `updateBusiness(business)` (`lib/db.js:1495`) resta ma è un put a oggetto-pieno (NON read-modify-write), documentato, senza chiamanti vivi |
| #4.4 | patch-function che lancia → mascherata come AbortError + retry a vuoto | `75660bc` | try/catch attorno al calcolo del patch in `updateBusinessMerge` (`lib/db.js:1135`), rigetta l'errore reale, niente retry |
| #6.2 | contratto di `exportData()` non regression-gated | `75660bc` | `tests/run-exportdata-count-bug6-node.mjs` semina `db.js` reale, asserisce count == righe post-filtro == righe CSV |

---

## BUG-1 — rating troncato → PULITO
Nessun residuo materiale. (Nota storica: il test usa un mirror dell'espressione observer:1144, oggi in sync.)

## BUG-2 — reviews sbagliati → 1 residuo aperto

### 2.3 🟡 anchor del detail-fetcher MANCA i posti con price-range (KNOWN GAP) — media
- **Dove:** `content/gmb/detail-fetcher.js:229` → `/null,null,null,([1-5]\.\d),(\d{1,7})\b/g` (pretende 3 `null`). Gap congelato in `tests/runtime/detail-fetcher-baseline.json` (`rating: false, reviewCount: false`) e documentato in `tests/runtime/run-detail-fetcher-replay-node.mjs:165-176`.
- **Contesto:** il body reale `/preview/place` di "San Giorgio" serializza il rating come `"€€€",null,null,4.8,3910` (price + 2 null) → l'anchor a 3 null NON scatta → `rating`/`reviewCount` non estratti per i posti con fascia di prezzo. L'euristica di corroborazione è vana se l'anchor non scatta. Fallisce anche coi conteggi abbreviati ("2,4 mila"/"2.4K").
- **Impatto reale:** basso — `reviewCount` è comunque fuori dal CSV (rollback DEBT-CSV-1). Colpisce solo DB/JSON.
- **Fix:** allargare l'anchor (`(?:null|"[^"]*"),null,null,<r>,<n>`) o estrazione per sotto-albero del soggetto. Tracciato come TODO Wave 2 (`detail-fetcher.js:243-246`).

### 2.1 ℹ️ mechanism (c) non arriva al CSV (rollback DEBT-CSV-1)
- `background/data-exporter.js:359-367` — la colonna Reviews usa `b.reviews` (card), non `b.reviewCount` (detail-fetcher). Il fix (c) migliora solo DB/JSON. Solo chiarezza; nessuna azione.

## BUG-3 — social azzerati → 1 residuo aperto (seam)

### 3.1 🟡 seam social sotto `updateBusinessMerge` (= BUG-4 #4.3) — bassa
- **Dove:** merge per-chiave a `lib/businessUpdates.js:65` con `existingSocial: business.social` (snapshot STALE) da `background/email-scraper-v2.js:1582` / `:2020`; save forma-oggetto a `:1586` / `:2026`.
- **Contesto:** `updateBusinessMerge` fa `{...current, ...patch}` (`lib/db.js:1160`) → `patch.social` rimpiazza l'intero campo. Ma `updates.social` è costruito dallo snapshot stale, non da `current`. Perciò la ri-lettura atomica NON protegge `social`: una piattaforma scritta concorrentemente sullo stesso URL dopo lo snapshot viene persa.
- **Ambito:** stretto — solo l'email-scraper scrive social; serve un secondo worker email concorrente sullo stesso URL (raro col dedup di coda).
- **Fix:** instradare il save email-scraper sulla forma-funzione `updateBusinessMerge(key, current => …)` rileggendo `current.social` dentro la tx, come fa l'enrichment.

## BUG-4 — race full-put → 2 residui aperti (+1 ℹ️)
(#4.1 e #4.4 CHIUSI — vedi tabella sopra.)

### 4.2 🟡 TOCTOU sul ramo new-record di `handleBusinessFound` — bassa
- **Dove:** `background/index.js:1467` `getBusiness(dbKey)` (fuori tx) → ramo "non esiste" `saveBusiness(business)` a `:1497` (full put).
- **Contesto:** tra get e save un writer concorrente potrebbe inserire la riga; il put la sovrascriverebbe. Il ramo duplicato è atomico, il ramo nuovo no. Danno basso (stessa card; l'`enrichmentRetryQueue` copre l'ordinamento).

### 4.3 🟡 object-form `updates` porta valori da snapshot stale (social/P.IVA)
- Stesso seam di 3.1 — vedi sopra. `updateBusinessMerge` protegge i campi assenti dal patch, ma per `social`/`partitaIva` presenti il valore deriva dallo snapshot stale.

### 4.5 ℹ️ resurrezione DLQ di righe cancellate — by-design
- `lib/db.js` `saveBusinessFillHoles` inserisce fresh se `current` assente → può resuscitare una riga cancellata da uno snapshot ≤14 giorni. Coerente con lo scopo DLQ, nessuna regressione.

## BUG-5 — Scrape Status che mente + blacklist → 1 residuo aperto (+3 ℹ️)
Il path UI (`background/data-exporter.js`) è chiuso correttamente e testato end-to-end su codice reale (`tests/run-scrape-status-bug5-node.mjs`, 18/18): `deriveScrapeStatus` (`data-exporter.js:147-158`) usa la stessa email post-filtro della cella → biconditional cella-vuota ⇔ status≠success garantito.

### 5.1 ✅ CHIUSO — classe "status che mente" in `lib/ExportAPI.js` (path API-gated, non UI)
**Riconciliazione E2 (ATP 2026-07-17):** questo body era stale rispetto alla tabella riga 22 (già ✅ CHIUSO) e al sommario §"prossimi" — riallineato dopo verifica sul codice reale. Il bug è morto in tutti e tre i formati export: `lib/ExportAPI.js` importa la SSOT `cleanEmailsForCsv` + `deriveScrapeStatus` da `lib/exportSanitize.js` (`:23`); `exportAsCSV` ora emette `escapeCsvValue(cleanEmailsForCsv(b.email))` + `deriveScrapeStatus(b, cleanedEmail)` (`:609-610`), `exportAsMarkdown` usa `cleanEmailsForCsv` (`:730`), `exportAsJSON` usa `cleanEmailsForCsv` + `deriveScrapeStatus` (`:803-807`, aggiunto scrapeStatus in ATP LOW E4). Il `cleanEmails` locale divergente è stato RIMOSSO (nessuna definizione residua nel file). Lo status non deriva più dall'email RAW ma dalla cella post-filtro → non può più mentire ('success' con Email vuota è impossibile). Commit di chiusura: `bd1b2a1` (SSOT) + `7d3b4ae`/`d0c20fe` (E1/E3/E5/E4).
- **Storico (com'era):** `exportAsCSV` faceva `escapeCsvValue(cleanEmails(b.email))` (Email post-filtro) + status su email RAW → `{emailScraped:true, email:'office@example.com'}` con `office@` in blacklist dava cella Email `""` ma Status `"success"`; e il `cleanEmails` locale era un filtro divergente (lista hardcoded senza la blacklist CONFIG, match a substring). Entrambi risolti dalla SSOT condivisa col path UI.

### 5.2 ℹ️ claim "scraping pipeline untouched" inaccurato — informativo
- La blacklist CONFIG è letta anche a scrape-time (`background/index.js:2196`, `offscreen/parser.js:427`), quindi i 5 domini aggiunti filtrano anche in ingest. Consistente (suffix) e benigno, ma il claim del commit è falso.

### 5.3 ℹ️ `lib/EmailExtractor.js:663` substring over-block — dormiente
- Match substring sulla stessa lista; con le nuove entry over-bloccherebbe i look-alike a scrape-time. Ma `EmailExtractor` NON è cablato nel pipeline vivo (solo test lo importano) → dormiente.

### 5.4 ✅ CHIUSO — `ui/failed-modal.js` label/conteggio su `b.email` raw (ATP E6, 2026-07-17)
- Era il cugino della classe (email raw non post-filtro) nel modal falliti. Chiuso convertendo `failed-modal.js` a modulo ES che importa la SSOT `cleanEmailsForCsv`: `categorizeFailure` (`:144`) e il label `errorReason` (`:500`) ora derivano da `cleanEmailsForCsv(b.email)`, non dalla truthiness raw → niente più sotto-conta dei falliti né label errata per attività con sole email in blacklist. Commit `d0c20fe`. Nota: il rendering DOM del modal non è stato esercitato headless (raccomandato uno smoke-test manuale nell'estensione).

## BUG-6 — count out-of-radius → 2 residui aperti (+note)
(#6.2 CHIUSO — vedi tabella.)

### 6.3 🟡 logica del toast sidepanel non testata — bassa
- `ui/sidepanel.js:1118-1123` (`count ?? state.stats.total`, `discarded || 0`, stringa messaggio) — codice UI non regression-gated.

### 6.4 🟡 nessuna riga di log per gli scarti — bassa (osservabilità)
- `background/data-exporter.js` `exportData` — solo toast, nessun `logger.info` su emitted/discarded. Un export "corto" non è diagnosticabile a posteriori.

### 6.1 ℹ️ messaggio di commit `4730c02` errato — nota storica
- Dice "count: emitted.length + discarded"; il codice ritorna correttamente `count: emitted.length`. Solo per chi legge la history.

## BUG-7 — skipped_invalid_url → 2 residui aperti
Fix solido: `buildInvalidUrlSkipUpdate` (`lib/businessUpdates.js:166-172`) stampa `scrapedAt` + status distinto `skipped_invalid_url` (`data-exporter.js:147-158`), attraverso il merge atomico BUG-4. Test reale (`tests/run-skipped-invalid-url-bug7-node.mjs`, 17/17).

### 7.1 🟡 "Retry Failed" ri-scrapa gli URL non-scrapabili e DISTRUGGE il label onesto — bassa (pre-esistente)
- **Dove:** il conteggio falliti esclude gli skip (`background/index.js:2328`), ma l'AZIONE no: `getFailedBusinesses` (`lib/db.js:895`, filtro a `:916` `hasWebsite && (hasScrapeError || scrapedButNoEmail)`) restituisce le righe skip (soddisfano `scrapedButNoEmail`).
- **Catena:** `retry_failed_businesses` resetta `{emailScraped:false, scrapeError:null}` SENZA pulire `scrapedFrom`, ri-accoda un job; `scrapeEmailForBusiness` non ha guard `isValidScrapableUrl` all'ingresso → fetch sprecato su host non-scrapabile; il save finale riscrive `scrapedFrom`, cancellando `skipped_invalid_url`.
- **Finestra:** dopo il reset e prima del job (o se il job si perde), la riga è `{emailScraped:false, scrapedFrom:'skipped_invalid_url'}` → status `pending` → rientra in `getBusinessesForEmailScraping`.
- **Perché non riapre BUG-7:** la riga viene ri-scrapata (non congelata) → nessun vuoto-permanente-mascherato. Impatto: label non durevole + fetch sprecato.
- **Fix:** aggiungere `&& business.scrapedFrom !== SKIPPED_INVALID_URL` a `getFailedBusinesses` (`db.js:916`), o guard `isValidScrapableUrl` nel retry-requeue.

### 7.2 🟡 il test non gate la riga esatta del bug (producer wiring) — bassa
- **Dove:** `tests/run-skipped-invalid-url-bug7-node.mjs:630` semina le righe via `buildInvalidUrlSkipUpdate()` direttamente; non invoca `addJobsInBatches` né asserisce che il producer chiami il builder.
- **Scenario:** riportare `background/index.js:1852` all'inline pre-fix (senza `scrapedAt`) → tutti i 17 check restano VERDI. La riga che ERA il bug non è protetta (la produzione oggi è corretta).
- **Fix:** source-pin che l'invalid-target loop chiami `buildInvalidUrlSkipUpdate()` (stile source-pin di BUG-3).

## BUG-8 — P.IVA non validata persa → 🔴 1 residuo ALTO + 1 medio
**VERDETTO: parziale, di fatto NO per lo scopo reale.** La colonna 54 è appesa correttamente e ben escapata, ma il campo che espone non è mai popolato in produzione. Fix cosmetico.

### 8.1 🔴 `partitaIvaRaw` NON è MAI popolato in produzione → colonna inerte, la perdita reale sopravvive — ALTA
- **Verificato a mano** (non solo dal sub-agent).
- **Dove avviene la perdita reale:** `lib/partitaIva.js:87` — `if (validatePartitaIva(candidate)) return candidate;` … `:93 return null;`. Un candidato che fallisce il checksum viene **scartato dentro la funzione e mai restituito/salvato**.
- **Unico writer di `partitaIvaRaw`:** `lib/sanitize.js:283`, gated a `:280` (`typeof sanitized.partitaIva === 'string' && length > 0` e validazione fallita). Richiede che una **stringa P.IVA invalida** arrivi a `sanitizeBusinessData`.
- **Ma nessun path di produzione la consegna** (verificato):
  - `sanitizeBusinessData` ha come unici chiamanti di produzione `content/gmb/observer.js:772` e `:1267`; **observer.js NON estrae P.IVA** (`grep partitaIva|italianTaxCodes` su observer.js → 0 risultati). Quindi il ramo raw non scatta da lì.
  - Ogni P.IVA reale è prodotta da `extractPartitaIva` (`offscreen/parser.js`, `background/index.js:2218`, `background/TabScraperFallback.js`) → ritorna valida-o-null, MAI stringa invalida; persistita via `buildBusinessUpdates` (`lib/businessUpdates.js:54`) / `updateBusinessMerge`, **bypassando** `sanitizeBusinessData`.
- **Scenario reale:** una P.IVA vera con un typo/OCR viene scrapata → `extractPartitaIva` fallisce il checksum, scarta il candidato a `partitaIva.js:87`, salva `partitaIva=null`, `partitaIvaRaw` mai impostato. Export: colonna 7 vuota, colonna 54 (`Partita IVA (Raw/Unvalidated)`) **pure vuota**. L'utente continua a non vedere il candidato rifiutato — esattamente il danno che BUG-8 doveva chiudere.
- **Fix corretto:** preservare il candidato rifiutato nel punto dello scarto — far restituire a `extractPartitaIva` l'ultimo candidato invalido (o scriverlo come `partitaIvaRaw` sul risultato) e propagarlo via `businessUpdates.js`/merge fino al DB e alla nuova colonna. Solo allora la colonna 54 porta dati.

### 8.3 🟡 il test non gate la regressione reale — media
- **Dove:** `tests/run-piva-raw-export-bug8-node.mjs:99,151` — fabbrica `{partitaIva:null, partitaIvaRaw:'…'}` a mano; non guida mai `extractPartitaIva` + `sanitizeBusinessData` a PRODURRE quello stato da un input invalido reale.
- **Conseguenza:** valida solo "dato un `partitaIvaRaw` popolato, l'exporter lo mostra" — stato che la produzione non raggiunge mai. Non può catturare 8.1; resterebbe verde anche con colonna 54 sempre vuota (falsa fiducia). Test reale su `generateCSV` sì (23/23), ma sul dato sbagliato.
- **Fix:** aggiungere un caso che alimenta una P.IVA con checksum invalido attraverso il path reale di estrazione/ingest e asserisce che il raw compaia in col 54 (fallirebbe oggi, esponendo 8.1).

### 8.2 ℹ️ `lib/ExportAPI.js:640` — la perdita è a monte per tutti i path (non un difetto exporter distinto).
### 8.4 ℹ️ `codiceFiscale`: nessun silent-drop (non validato con checksum), ma esce via wrapper `="…"` (`data-exporter.js:449`) che non raddoppia le quote interne — inconsistenza di escaping pre-esistente, fuori scope BUG-8.

## F8 — rating type-guard → CHIUSO (2 note ℹ️)
Guard simmetrico + `escapeCsv` sulle celle Rating/Reviews (F8-b). Testato end-to-end: `run-enrichment-rating-guard-f8` (14/14) + `run-rating-reviews-escape-f8b` (11/11, include column-shift e formula-injection bloccati). Column-shift (`"4,4"`) e injection (`=HYPERLINK(...)`) verificati BLOCCATI dalla cella escapata.

### F8.1 ℹ️ divergenza nome-campo reviews vs reviewCount
- La colonna Reviews esce da `b.reviews` (card, `observer.js:1145`); il guard su `reviewCount` (`enrichmentMerge.js:93`) protegge `b.reviewCount`, che NON è nella riga CSV. Nessun impatto (entrambi numerici e ora escapati), ma l'argomento di simmetria del commit è più lasco di come suona.
### F8.2 ℹ️ il guard è write-path-only; la difesa portante per record legacy/forged è l'escape cella (F8-b)
- `computeEnrichmentPatch` non è sul path dei record legacy/forged; ciò che li blocca è `escapeCsv` a `data-exporter.js:469-470`. Se quell'escape venisse mai rimosso ("tanto sono numeri"), il vettore F8 riaprirebbe per i record non migrati mentre il test F8 unit resterebbe verde. Tenere `run-rating-reviews-escape-f8b` come gate; commento cross-reference consigliato a `data-exporter.js:469`.

---

## Priorità di intervento — ✅ TUTTE COMPLETATE (2026-07-07)
1. ~~**BUG-8 #8.1 (🔴 ALTO)** + #8.3~~ → ✅ CHIUSO (+ scoperti e chiusi A1 tab-path e P3 early-exit in review).
2. ~~**BUG-5 #5.1 (media)**~~ → ✅ CHIUSO (SSOT `lib/exportSanitize.js`).
3. ~~**BUG-3 #3.1 / BUG-4 #4.3 (bassa ma dati)**~~ → ✅ CHIUSO (seam forma-funzione + BUG-8 P2 pollution).
4. ~~**BUG-2 #2.3**~~ → ✅ CHIUSO (anchor allargato + mirror sync).
5. ~~**BUG-7 #7.1 / #7.2**~~ → ✅ CHIUSO.
6. ~~**Minori:** BUG-4 #4.2, BUG-6 #6.3/#6.4, F8.2~~ → ✅ CHIUSI (+ BUG-5 #5.4 formula-injection failed-modal, #8.4 nil-risk documentato).

## Tracciabilità (sessione di chiusura 2026-07-07)
- Suite completa: **122/122** (era 117; +5 nuovi runner isolati). Test bug isolati verdi: BUG-8 realpath 18/18 + raw-export 23/23, tab-fallback A1 10/10, BUG-5 ExportAPI 13/13 + scrape-status 18/18 + exp02 7/7, BUG-7 22/22, BUG-2 replay 16/16 + parser-mirror 83/83, BUG-3/4 seam 32/32, BUG-6 toast 7/7, failed-modal injection 16/16, ReDoS 18/18.
- Round avversariale (questa sessione): sub-agent Opus 4.8 indipendenti per ogni batch (BUG-8 completeness + false-positive; A1/P3 re-review; BUG-5/7/2 batch; seam+#4.2+#5.4 finale), mandato di refutazione. Finding ALTO (A1 tab-path) ri-verificato a mano ed è risultato **pre-esistente** (il vecchio `extractPartitaIva` aveva lo stesso bug di scope): non regressione di BUG-8, ma chiuso comunque per completezza end-to-end.
- 5 residui del rimanenze precedente chiusi da `75660bc` + 1 da `74dd076` (vedi tabella "Residui già chiusi").

# Layer: tests/

> **Status:** Overview-level mapping.
> **Generated:** 2026-05-26 (Wave 1) — **Refreshed:** 2026-05-27 (post bug-hunt sprint)
> **Note:** Conteggi file dell'agente differiscono dal mio iniziale (92 vs 38) perché include `.mjs` smoke runners + sottocartelle non viste nel mio inventario iniziale. Dopo il bug-hunt sprint 2026-05-27 il totale è ulteriormente cresciuto (vedi sezione "Aggiornamenti post bug-hunt sprint" sotto).

## Overview

- **Framework:** test runner custom leggero (`test-utils.js`) + smoke runner Node.js (audit di logica pura).
- **Total files:** ~124 (post-sprint) | **Node `.mjs` runners:** 67 (+8 dalla baseline Wave 1) | **Total LOC:** ~24k
- **Nessuno script `test` in package.json** — i test sono invocati direttamente (browser via HTML harness, Node via CLI).

## Categorizzazione

| Type | Files | LOC | Note |
|---|---|---|---|
| Unit/Integration (browser) | 23 | 4.257 | ES6 modules, `expect()` custom, mock Chrome API |
| Node smoke runners (`.mjs`) | 67 | ~16k | Logica pura, audit falsy-defaults, pattern pre/post-fix, regression nets bug-hunt 2026-05 |
| Bugfix/repro (`.js`) | 8 | 1.873 | Fixture per singolo incidente (es. CSP blocking, priority logic) |
| Test infrastructure | 3 | 1.742 | `test-utils.js` (~351 LOC), fixtures, helpers |

## Copertura per modulo

### Ben testati
- **JobQueue** — 9 test (mutation guards, token bucket, exponential backoff)
- **SelectorEngine** — 9 test (circuit breaker, telemetry aggregation)
- **Statistics** — 7 test (percentile calc, falsy-zero → `??` migration)
- **EmailExtractor** — 6 test (Cloudflare decoder, tier-1 validation) + parità 4-way con runtime extractor (NEW-5)
- **FingerprintGenerator** — 5 test (logica pura)
- **area-search** — 16 test (state persistence, tiling bounds, warning handlers)
- **db** — 9 test (race conditions, batch save transaction completion)
- **ExportAPI** — **4 test (post bug-hunt)**: `data-exporter.test.js` + `run-export-api-ssrf-ipv6-node.mjs` (43 SSRF cases) + `run-export-api-webhook-revalidation-node.mjs` (19 NEW-2 cases) + `run-export-api-webhook-host-structured-log-node.mjs` (23 DEBT-5 cases)
- **CircuitBreaker** — **6 test**: `circuit-breaker.test.js` + `run-email-circuit-breaker-persistence-node.mjs` (18 cases) + `run-circuit-breaker-eviction-safe-node.mjs` (21 cases) + `run-circuitbreaker-namespace-rename-node.mjs` (20 DEBT-3 cases) + `run-cb-cooldown-errortype-propagation-node.mjs` (15 BUG-5 cases) + `_circuitBreakerStateMap` direct fixture
- **infrastructure** — **2 test (post bug-hunt)**: `run-infrastructure-mis-wiring-defensive-warn-node.mjs` (11 BUG-3 cases) + `run-infrastructure-miswire-telemetry-node.mjs` (40 NEW-4 cases)
- **urlNormalizer** — **2 test**: `url_canonical.test.js` (15 cases) + `run-url-normalizer-bug2-node.mjs` (20 BUG-2 cases incl. 1 pre-existing E4)
- **strip-identifier (cross-cutting)** — **2 test**: `run-obs3-strip-identifier-prefix-node.mjs` (28 BUG-4 + NEW-3 4-way cases) + `run-strip-identifier-parity-ci.mjs` (100 NEW-5 parity checks via regex-extract+eval)

### Sotto-testati (gap, post-sprint)
- **email-scraper-v2** (2.034 LOC) — 3 test storici + 1 BUG-5 source-presence; copertura comportamentale ancora minima vs dimensione modulo
- **TabScraperFallback** (1.334 LOC) — **ancora 0 test dedicati** al modulo. Coperto solo indirettamente via NEW-3 (4-way parity sul nested `_stripIdentifierPrefix`) — `extractEmailsFromTab`, `cleanupTab`, popup-window orchestration restano untested.
- **SessionPool** (1.029 LOC) — 3 test
- **sidepanel.js** (2.220 LOC) — 5 test

## Aggiornamenti post bug-hunt sprint (2026-05-27)

Otto nuovi test runner aggiunti durante lo sprint (10 PR merged: 5 BUG + 5 DEBT/NEW):

| File | Coverage | PR |
|---|---|---|
| `run-export-api-ssrf-ipv6-node.mjs` | BUG-1 + NEW-1 IPv6 SSRF (43 cases — 28 attack + 4 happy + 8 LIB-2 regression + 3 fail-closed) | #73 + #74 |
| `run-export-api-webhook-revalidation-node.mjs` | BUG-1 NEW-2 two-layer webhook re-validation (19 cases) | #73 |
| `run-export-api-webhook-host-structured-log-node.mjs` | DEBT-5 structured per-delivery logging (23 cases) | #75 |
| `run-url-normalizer-bug2-node.mjs` | BUG-2 CID regex strictness (20 cases — 4 BUG-2 + 16 regression) | #69 |
| `run-infrastructure-mis-wiring-defensive-warn-node.mjs` | BUG-3 + DEBT-3 import-shape (11 cases) | #72 + #74 |
| `run-infrastructure-miswire-telemetry-node.mjs` | NEW-4 telemetry counters + globalThis (40 cases) | #78 |
| `run-circuitbreaker-namespace-rename-node.mjs` | DEBT-3 Map/namespace separation (20 cases) | #74 |
| `run-cb-cooldown-errortype-propagation-node.mjs` | BUG-5 CB errorType propagation (15 cases) | #71 |
| `run-strip-identifier-parity-ci.mjs` | NEW-5 4-way `_stripIdentifierPrefix` parity gate (100 checks = 25 fixture × 4 impl) | #76 |
| `run-obs3-strip-identifier-prefix-node.mjs` (esteso) | BUG-4 backport → NEW-3 4-way (28 cases, era 16) | #70 + #76 |

**Sweep totale post-sprint:** 357/358 GREEN (1 E4 pre-existing in BUG-2 runner, ortogonale ai fix dello sprint). Tutti i 5 BUG originali + 5 DEBT/NEW post-audit verificati via regression net.

## Aggiornamento CSV field-completeness (2026-05-28, commit `53abf9a`)

- `tests/run-r-detail-csv-node.mjs`: count-guard `headers.length` corretto `24` → `51` → `53` (commit `b884155`, colonne raggio area-search) → **`54`** (BUG-8 2026-07-07, colonna `Partita IVA (Raw/Unvalidated)` appesa in fondo). **Era rosso silenzioso** (39/1, exit 0) da quando R-STATE-FULL portò il CSV a 49 colonne ma il guard non fu mai aggiornato. Ora 41/0 (aggiunto anche `last column = Partita IVA (Raw/Unvalidated)`).
- `tests/test_csv_export_full_state.js`: aggiunte copertura header+valore per le colonne `Comune` e `Address (Formatted)`; fixture estesa con `city`/`addressFormatted`. 64 → **68/0** (poi 70/0 con gli header `Distance From Center (km)`/`Out Of Radius`).
- Confine osservato in `data-exporter.test.js` (browser, contains-based): non si rompe con colonne aggiunte. Dettaglio audit in `FINDINGS.md` **Appendix D**.

### Colonne raggio area-search (2026-05-28, commit `b884155`)
- `tests/run-csv-radius-columns-node.mjs` (**nuovo**, 10/0): valida `Distance From Center (km)` + `Out Of Radius`. Casi: dentro-raggio→`No`, fuori-raggio (Sala Consilina ~77.6 km)→`Yes`, riga senza centro→vuoto, riga senza coordinate→vuoto. Conferma che le 2 colonne raggio restano ai loro indici noti — **BUG-8 (2026-07-07): non sono più le ultime due** (l'assertion "last two" è stata rilassata a "adiacenti, penultima+terzultima" perché la colonna `Partita IVA (Raw/Unvalidated)` è appesa dopo di esse; append-only → indici raggio invariati, raw è l'ultima).

### Colonna raw P.IVA — BUG-8 (2026-07-07)
- `tests/run-piva-raw-export-bug8-node.mjs` (**nuovo**, 23/0): valida che il grezzo P.IVA non-validato (checksum fallito → `partitaIva=null`, `partitaIvaRaw` valorizzato in `lib/sanitize.js:280-289`) NON si perda in export. (a) `partitaIva=null` + `partitaIvaRaw` presente → grezzo appare nella colonna dedicata (col 54), NON vuoto; (b) P.IVA valida → mostrata (col 7, wrapper `="…"`) e NON duplicata nella colonna raw (validata vs non-validata distinguibili); (c) grezzo con prefisso-formula + `"` + `,` → escapato via `escapeCsv` (no column-shift, no formula-injection — guard F8); (d) conteggio colonne coerente (54) e stabile su più righe, record legacy senza `partitaIvaRaw` → cella vuota (non "undefined"). Splitter CSV quote-aware interno per verificare le celle.
- Count-guard bumpati 53 → 54: `run-r-detail-e2e-node.mjs` (header column count), `run-debt-csv1-detail-fields-node.mjs` (column count — invariante DEBT-CSV-1 "no near-dupes" preservata, la +1 è solo l'append BUG-8).

## Runtime-verification kit (2026-05-29) — `tests/runtime/`

Famiglia che attacca la **cecità #1** (test su *copia* `LAST-SYNCED`, non sul codice reale), la
**cecità #2** (fixture congelate) e la **cecità #3** (nessun test attraversa il seam runtime). Ogni leg
esegue il **sorgente di produzione reale** via `node:vm` — mai una copia. Doc completa: `docs/runtime-verification/README.md`.

**Seam #1 — watcher JSPB** (`content/gmb/maps-state-watcher.js`):
- `tests/runtime/run-watcher-replay-node.mjs` (**63/0**): vm-carica il sorgente reale, lo esegue contro
  fixture JSPB live-catturata, asserisce invarianti strutturali + **golden anchors** (San Giorgio `+39 02 9194 7840`
  ⭐4.8, Nàpiz', Mani in Pasta, valori esatti) + drift coverage per-campo vs baseline. `GMP_UPDATE_BASELINE=1` rigenera.
- `tests/runtime/build-live-probe.mjs` → `.generated/watcher-live-probe.js`: probe live (Chrome MCP) che
  incorpora il sorgente reale; cattura schema-drift di Google su dato fresco (`hardDrift`).
- `tests/runtime/fixtures/maps-jspb-pizzerie-milano-2026-05-29.json` (snapshot, PII-scrubbed) ·
  `tests/runtime/watcher-fieldmap-baseline.json` (baseline + anchors).

**Seam #2 — detail-fetcher `/preview/place`** (`content/gmb/detail-fetcher.js`):
- `tests/runtime/run-detail-fetcher-replay-node.mjs` (**nuovo**): vm-carica il sorgente reale, **mocka `fetch`**
  con un body `/preview/place` live-catturato (la rete è l'unico mock; parser+dispatch+contratto messaggi sono reali),
  guida `gmp:detail:request` → cattura `gmp:detail:response`, asserisce i campi del regex-parser
  (`extractFieldsFromBody`: phone/address/website/rating/hours) vs **ground-truth dal JSPB** (oracolo indipendente)
  + coverage vs baseline. **Mutation-verified**.
- `tests/runtime/fixtures/preview-place-<biz>-<date>.json` (body intero, PII-scrubbed) · `detail-fetcher-baseline.json`.

**Suite:** `tests/run-all-node.mjs` (discovery ricorsiva di `run-*-node.mjs`, include `tests/runtime/`),
`npm test` (full, onesto sui rossi pre-esistenti) e `npm run test:runtime` (solo runtime, gate pulito).
Distinzione: replay su fixture congelata = regressioni del **nostro** codice; live-probe + canary = drift di **Google**.

## Infrastruttura

- **`test-utils.js`** (~351 LOC): libreria `expect()` minimale (~20 matcher), mock Chrome API (`storage.local`, `runtime`, `offscreen`, `tabs`).
- **Pattern smoke runner Node:** descrive bug class → mostra codice pre/post-fix → assertion → report pass/fail.
- **Fixtures:** corpus JSON per Maps URL, training EmailValidator, restaurant list card.

## Stato eseguibile

| Tipo | Status |
|---|---|
| Browser `.test.js` | Richiedono HTML test runner (non visibile a root) |
| Node `.mjs` | Eseguibili via `node tests/run-*.mjs` |
| Bugfix `.js` | Ad-hoc, alcuni richiedono setup mock (es. `repro_priority.js` richiede `CONFIG` globale) |

## Gap critici per priorità

1. **TabScraperFallback** (1.334 LOC, 0 test) — codice critico (fallback JS-rendering, tab management) senza copertura.
2. **email-scraper-v2** (2.034 LOC, 3 test) — circuit breaker per-domain, mutex, JSPB escape — copertura insufficiente per la criticità.
3. **ExportAPI** (1.482 LOC, 1 test) — superficie API esterna, dovrebbe avere test contract più ampi.

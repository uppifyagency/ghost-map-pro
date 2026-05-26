# Layer: tests/

> **Status:** Overview-level mapping.
> **Generated:** 2026-05-26
> **Note:** Conteggi file dell'agente differiscono dal mio (92 vs 38) perché include `.mjs` smoke runners + sottocartelle non viste nel mio inventario iniziale.

## Overview

- **Framework:** test runner custom leggero (`test-utils.js`) + smoke runner Node.js (audit di logica pura).
- **Total files:** 92 (per agente) | **Total LOC:** ~21.4k
- **Nessuno script `test` in package.json** — i test sono invocati direttamente (browser via HTML harness, Node via CLI).

## Categorizzazione

| Type | Files | LOC | Note |
|---|---|---|---|
| Unit/Integration (browser) | 23 | 4.257 | ES6 modules, `expect()` custom, mock Chrome API |
| Node smoke runners (`.mjs`) | 58 | 13.512 | Logica pura, audit falsy-defaults, pattern pre/post-fix |
| Bugfix/repro (`.js`) | 8 | 1.873 | Fixture per singolo incidente (es. CSP blocking, priority logic) |
| Test infrastructure | 3 | 1.742 | `test-utils.js` (~351 LOC), fixtures, helpers |

## Copertura per modulo

### Ben testati
- **JobQueue** — 9 test (mutation guards, token bucket, exponential backoff)
- **SelectorEngine** — 9 test (circuit breaker, telemetry aggregation)
- **Statistics** — 7 test (percentile calc, falsy-zero → `??` migration)
- **EmailExtractor** — 6 test (Cloudflare decoder, tier-1 validation)
- **FingerprintGenerator** — 5 test (logica pura)
- **area-search** — 16 test (state persistence, tiling bounds, warning handlers)
- **db** — 9 test (race conditions, batch save transaction completion)

### Sotto-testati (gap)
- **ExportAPI** (1.482 LOC) — 1 test (`data-exporter.test.js`)
- **email-scraper-v2** (2.034 LOC) — 3 test (copertura minima vs dimensione)
- **TabScraperFallback** (1.334 LOC) — **0 test dedicati**
- **SessionPool** (1.029 LOC) — 3 test
- **sidepanel.js** (2.220 LOC) — 5 test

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

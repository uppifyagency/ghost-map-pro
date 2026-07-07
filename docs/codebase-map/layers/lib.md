# Layer: lib/

> **Status:** Overview-level mapping.
> **Generated:** 2026-05-26
> **Scope:** 31 file, ~16k LOC. Infrastruttura, utility, anti-detection, monitoring.

## Storage & Persistence

### `lib/db.js` (1.479 LOC)
**Purpose:** IndexedDB layer con migrations v1→v3, index `hasWebsite` computato, mutex su batch saves.
**Key features:**
- Mutex-protected batch saves (fix M3-001: 60s timeout, fairness queue)
- Cursor-based pagination
- Eviction-safe restore on SW wake
- Race condition tests presenti (9 test in `tests/`)

### `lib/SessionPool.js` (1.029 LOC)
**Purpose:** Pool sessioni HTTP con rotazione fingerprint + cookie jar.
**Persistence:** `chrome.storage.local` ogni 30s (fix LIB-8: concurrent-init serialization; LIB-7/LIB-19: eviction tracking + restore robustness).
**Atomicità:** FIX-002 — `markGood`/`markBad`/`retire` con `retiredSessionIds Set` per prevenire double-retirement durante cleanup concorrente.
**Bug fix recente:** `9bdc78c fix(SessionPool): rehydrate Map fields on JSON restore — fixes scrape 10×–30× slowdown`.

### `lib/swState.js` (191 LOC)
**Purpose:** wrapper `chrome.storage.session` (createSessionState get/set/patch/clear) + mock per test Node.

### `lib/saveDeadLetter.js` (NEW, SAVE-DLQ 2026-05-28)
**Purpose:** dead-letter queue su `chrome.storage.local` per i salvataggi business falliti dopo il retry di `db.saveBusiness`. Recuperabile al run successivo (sopravvive a eviction SW + restart browser).
**Key features:**
- `enqueueDeadLetter` (bounded `DLQ_CAP=1000`, FIFO drop), `getDeadLetterCount`, `drainDeadLetter` (single-pass, budget `maxRecords=100`/`maxMs=3000`, age-out 14gg), `isStorageActuallyFull` (re-verifica quota reale, niente alert stantio).
- `QuotaExceededError` MAI in coda (fast-fail separato lato chiamante). `chrome`/`navigator` risolti a call-time → testabile in Node.
- Test: `tests/run-save-dead-letter-node.mjs` (43 assert). Vedi `functions/lib/saveDeadLetter.md`.

---

## HTTP / Concurrency

### `lib/CircuitBreaker.js` (556 LOC)
**Purpose:** Circuit breaker con cooldown adattivi per tipo di errore (CAPTCHA/CF=5min, 429=1min, default=3min).
**Persistence:** debounced (100ms) su storage (fix B11-6).
**Note:** Coerce difensiva `errorType → string` (fix LIB-11).

### `lib/AutoScaler.js` (445 LOC)
**Purpose:** Scaling concurrency 1–10 basato su success rate rolling (ispirato Crawlee).
**Fix:** BUG-AS — `??` per gestire default falsy zero.

### `lib/Mutex.js` (~85 LOC)
**Purpose:** Mutex per accesso esclusivo (webhook register, TurboStateMachine, half-open transitions BG-14).

### ~~`lib/TimerRegistry.js`~~ — RIMOSSO (FASE-1 PURGE 2026-06-11)
Unico consumer era il drain-teatro in `area-search.stopTurbo` (bucket sempre vuoto, nessun registrante).

### `lib/RobotsCompliance.js` (~385 LOC)
**Purpose:** Validazione URL contro robots.txt; R12 user-agent alignment; BUG-RC: regex '?' escaping.

### `lib/SitemapDiscovery.js` (~275 LOC)
**Purpose:** Sitemap parse + sub-sitemap recursion. **SSRF defense:** rootHost pinning (fix LIB-16) — restringe recursion all'origin root.

---

## Domain Logic — Email / Phone / URL / Geo

### `lib/SelectorEngine.js` (1.035 LOC)
**Purpose:** Estrazione business data dal DOM Maps.
**Patterns:** R10 telemetry-driven decay detection; R16/R17 circuit-breaker auto-disable selettori brittle; plausibility validation (rating 0-5, category filter, detail-panel claimStatus/reviewThemes/reviewDistribution).

### `lib/EmailExtractor.js` (950 LOC)
**Purpose:** Email extraction multi-tier.
**Features:** R7 Cloudflare hex decoding; OBS-3 Italian identifier stripping (CF/P.IVA prefix; commit `3ce8b1d`); deobfuscation multi-tier; TLD-cleaning left-to-right-first.
**Recent fix:** LIB-9 explicit operator precedence in prefix cleanup.

### ~~`lib/EmailValidator.js`~~ — RIMOSSO (FASE-1 PURGE 2026-06-11)
Quality-scoring irraggiungibile, zero importer.

### `lib/geo-grid.js` (~468 LOC)
**Purpose:** Generazione griglia esagonale/quadrata; 65+ città italiane preconfigurate.

### `lib/urlNormalizer.js` (~261 LOC)
**Purpose:** SINGLE SOURCE OF TRUTH per chiavi IndexedDB.
**Algoritmo:** `getCanonicalDbKey()` — 3-step normalization con URLSearchParams re-serialization per encoding `%3A`.
**Fix:** BUG-URL-Idempotency-Cid — CID estratto da `!1s/`query.

### `lib/phone-normalizer.js` (~136 LOC)
**Purpose:** E.164 format.
**Fix M6-FLAW2:** disambiguation context-aware 06/07 (IT landline vs FR mobile).

### `lib/sanitize.js` (~220 LOC)
**Purpose:** P.IVA italiano Luhn checksum (R15) + prototype pollution defense.
**Algoritmo:** DM 23/12/1976; rifiuta sentinel all-zeros/all-same-digit.

### `lib/enrichmentMerge.js` (NEW, 2026-07-07, BUG-4 inverse) (~100 LOC)
**Purpose:** `computeEnrichmentPatch(current, fields)` — pure per-field merge policy for detail-fetch enrichment, extracted from `background/index.js` `_doEnrichmentMerge` so it can run INSIDE `db.updateBusinessMerge`'s readwrite tx (function form). Returns a SPARSE patch; hole-fill scalars, richer-wins `reviewThemes`/`reviewDistribution`, and EXP-01 coord / BUG-2 reviewCount type-guards preserved. Closes the inverse full-put race (enrichment read-outside → full-put regressing concurrent email-scraper writes). Test: `tests/run-fullput-race-bug4-node.mjs`, `tests/run-enrichment-coords-exp01-node.mjs`, `tests/run-debt-csv1-detail-fields-node.mjs`.

### `lib/partitaIva.js` (NEW, 2026-05-29) (~75 LOC)
**Purpose:** SSOT estrazione P.IVA da testo pagina — `extractPartitaIva(text)`. De-triplica il regex prima copiato in `offscreen/parser.js`, `background/index.js` (`parseHTMLDirect`), `background/TabScraperFallback.js`.
**Fix (regex gap):** pattern strict label-anchored + fallback **composite-label** `(?:P.IVA|Part.IVA|Cod.Fisc|C.F.)[^\d\r\n]{0,30}?(\d{11})` per i formati `P.IVA/C.F. NNN` / `Cod.Fisc./Part.IVA/R.I. di Modena NNN` (prima persi). Ogni candidata è **checksum-validata** via `validatePartitaIva` (wira il validatore prima morto → no P.IVA garbage in DB/CSV). ReDoS-safe (classe negata, no nesting). Test: `tests/run-piva-composite-label-node.mjs` (17). Diagnosi: `docs/runtime-verification/diagnose-piva-misses.mjs`.

---

## Anti-Detection

### `lib/FingerprintGenerator.js` (894 LOC)
**Purpose:** Generazione fingerprint browser.
**Espansione:** R1 — 10 profili hand-curated × `BROWSER_VERSIONS` × OS × locale → 50+ profili.
**Fix:** LIB-18 (Firefox Accept-Language monotonic q-values), SEC-12 (finite-number guard downgrade check), Sec-CH-UA header consistency validation.

### `lib/data/browser-versions.js`
**Purpose:** Dataset versioni Chrome/Firefox/Edge per FingerprintGenerator.

---

## Monitoring / Observability

### `lib/Statistics.js` (1.118 LOC)
**Purpose:** Aggregazione telemetry.
**Features:** R10 selector telemetry (brittle class-selector detection); CRAWLEE 1.1 retry histogram (buckets 0-5); CRAWLEE 1.4 percentili p50/p75/p90/p95/p99 (fix BUG-Stats-Percentile-Falsy-Zero: `??` non `||`); CRAWLEE 2.4 domain health (3 fail consecutivi → auto-retire); LIB-17 explicit network error keywords; P2-010 eviction (500 domini, 30min age).

### `lib/SystemMonitor.js` (521 LOC)
**Purpose:** Rolling history 60 snapshot; state machine normal→warning→critical; memory/tabs/storage quotas.

### `lib/devLogger.js` (~170 LOC)
**Purpose:** Fire-and-forget logger a `localhost:9876/log` con batching 100ms; auto-backoff dopo 5 fail; tag source (SW/UI/CS/MW).

### ~~`lib/RequestContext.js`~~ — RIMOSSO (FASE-1 PURGE 2026-06-11)
Zero importer (solo nella lista-scan del lint test, aggiornata).

<!-- lib/TurboStateMachine.js — DELETED (orphan, zero importers; MUTEX-01 2026-06-10).
     Phantom section removed 2026-06-11 (forensic codebase-map sync). The TURBO
     state machine that actually runs lives inline in background/area-search.js
     (TURBO_STATE + runTurboV3), not in this deleted module. -->

### `lib/PerformanceMonitor.js` (~80 LOC, in background/)
**Purpose:** Metriche passive (job duration, error histogram).

---

## Webhooks / API esterne

### `lib/ExportAPI.js` (1.483 LOC)
**Purpose:** Framework IO6 export + webhook.
**Features:**
- Export JSON/CSV/Markdown (cleanEmails strip tracking)
- `queryBusinesses` con filtri/pagination (limit=100, max=1000)
- `getStatistics`
- Webhook: `registerWebhook` mutex (LIB-4), `triggerWebhooks` con HMAC-SHA256, 10s timeout, max 10 webhook/user, **constant-time API key compare** (LIB-3)
- **SSRF defense** (LIB-2): `isPrivateOrSpecialAddr()` rifiuta IPv4 private, IPv6 link-local/ULA, literal `localhost`, punycode IDN
- CSV: formula injection guard (`escapeCsv` con `=/@/+/-/DDE`, null byte strip — fix M6-SEC1)

### `lib/opportuni-auth.js` (~172 LOC)
**Purpose:** Deidentifica business (strip email/phone/social); estrae placeId (fix LIB-10: stray 'x' in second hex group); `buildSyncPayload` per cloud sync verso opportuni-poc.

### `lib/enrichmentRetryQueue.js` (~201 LOC)
**Purpose:** Retry sub-second per enrichment (fix B11-6: acceptable race-loss).
**Config:** 3 retry timer 500/1000/2000ms, 30s expiry, max 200 entry, additive field merge.

---

## Infrastructure

### `lib/infrastructure.js` (101 LOC)
**Purpose:** Coordinated shutdown order: jobQueue→systemMonitor→autoScaler→circuitBreaker→sessionPool.

### `lib/ServiceContainer.js` (~100 LOC)
**Purpose:** DI registry con circular-dep detection; SW-eviction-safe (re-instantiate da factory on wake).

### `lib/NavigationHooks.js` (621 LOC)
**Purpose:** Pre/post/error hook modulari (priority, enable/disable). Detector built-in: Cloudflare, CAPTCHA, rate-limit, soft-block, redirect, cookies (CRAWLEE 2.1).

### `lib/config.js` (~477 LOC)
**Purpose:** Environment detection; DB v3 + hasWebsite index; rate limits (mean=1200ms, jitter=400, concurrent=5); selector fallback array; email validTLDs sorted length DESC; feature flag DetailFetch/AreaSearch/Opportuni.

### `lib/utils.js` (771 LOC)
**Purpose:** Logger con throttled broadcast (per-level `THROTTLE_MS` map); `randomGaussian`; retry exponential backoff; debounce/throttle; CSV escape; E.164 phone (IT/UK/DE/US).

---

## Library dependency graph (alto livello)

```
config.js ← (importato da quasi tutti)
swState.js ← CircuitBreaker, SessionPool, SystemMonitor
mutex.js ← db, ExportAPI, TurboStateMachine, CircuitBreaker (BG-14), SessionPool
db.js ← ExportAPI, opportuni-auth
SessionPool ← CircuitBreaker, FingerprintGenerator, NavigationHooks
FingerprintGenerator ← data/browser-versions
SelectorEngine ← Statistics (telemetry), EmailExtractor (selectors)
EmailExtractor ← EmailValidator, sanitize
ServiceContainer ← (usato dal SW per late-binding di SessionPool, CircuitBreaker, ecc.)
NavigationHooks ← SessionPool, CircuitBreaker
Statistics ← config (eviction thresholds)
RequestContext ← devLogger
infrastructure ← jobQueue, systemMonitor, autoScaler, circuitBreaker, sessionPool (shutdown order)
TurboStateMachine ← mutex, Statistics (LIB-15 withEmail)
enrichmentRetryQueue ← (standalone, usato da background/index dispatcher)
```

---

## Architectural patterns ricorrenti

- **MV3 eviction-safe:** singleton effimeri (CircuitBreaker, SessionPool, AutoScaler, Statistics, NavigationHooks) ricostruiti da factory al boot; `chrome.storage.local` per stato persistente.
- **Singleton lazy-init con conflict detection** (M8-CONFLICT — distingue conflitto reale da chiamate ripetute idempotenti).
- **Mutex per atomic ops** (DB batch, webhook register/unregister, TurboStateMachine, half-open circuit BG-14).
- **Debounced persistence** (CircuitBreaker 100ms, SessionPool 30s).
- **Per-item try/catch in bulk** (LIB-19: SessionPool restore skippa entry corrotte).
- **Nullish-coalesce** (`??`) per falsy-zero default (AutoScaler, SessionPool, Statistics, TurboStateMachine).
- **Fire-and-forget strategico** (devLogger, enrichmentRetryQueue).
- **Constant-time compare** per API key (LIB-3).
- **SSRF allowlist + IP-block centralizzato** (LIB-2 webhook, LIB-16 sitemap).

---

## Fix documentati incorporati (20+)

BUG-URL-Idempotency-Cid, M3-001, B8-1, B8-3, B10-3, B11-6, LIB-2..19, M8-CONFLICT, P2-010, BUG-Stats-Percentile-Falsy-Zero, OBS-1 timeout reason, OBS-3 identifier stripping, SEC-10 timer auto-clear, SEC-12 fingerprint finite-number, FIX-002 atomic session ops.

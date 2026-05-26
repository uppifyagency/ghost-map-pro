# Layer: background/ + content/gmb/

> **Status:** Overview-level mapping (file-level granularity pending second pass).
> **Generated:** 2026-05-26
> **Scope:** 12 files in `background/` (~12.5k LOC) + 3 files in `content/gmb/` (~2.7k LOC)

## Architecture overview

**Service Worker (`background/`)** — monolithic dispatcher pattern.

| File | LOC (approx) | Role |
|---|---|---|
| `index.js` | ~2,745 | Central message handler (30+ actions), persistence gates, initialization choreography. Defense-in-depth for race conditions (B1-2, BG-4, BG-5). |
| `area-search.js` | ~3,287 | Turbo-mode area scanning with humanization (Gaussian delays), session rotation anti-CAPTCHA, grid-based business aggregation, concurrent tab management. |
| `email-scraper-v2.js` | ~2,034 | Adaptive circuit breaker per-domain (Mutex-serialized half-open transitions BG-2), lazy SessionPool DI (B4-1), JSPB escape-handling for dynamic cooldowns. |
| `jobQueue.js` | ~1,632 | Advanced queue with AutoScaler integration, circuit-breaker (BG-7), Mutex-based domain token management, eviction-safe persistence. |
| `TabScraperFallback.js` | ~1,334 | JS-rendering fallback for fetch failures, eviction-safe tab-ID ledger (B5-4 — fix arrivato dopo refactor incompleto B5-4), page-priority routing. |
| `website-extractor.js` | ~644 | Eviction-safe state via `chrome.storage.session` (B5-1), GMB detail scraping for hotels. |
| `offscreen-manager.js` | ~? | Race-free offscreen document setup with dual-timeout guards (FIX-001), deadlock bound at 15s. |
| `data-exporter.js` | ~? | CSV/Markdown generation with formula-injection guards, phone/P.IVA normalization. |
| `PerformanceMonitor.js` | ~? | Passive metrics collection (job duration, error histograms). |
| `message-validator.js` | ~? | M2-SEC1 sender authentication, destructive action gating. |
| `email-scraping-controller.js` | ~? | Thin wrapper for keepalive alarm lifecycle. |
| `sw.js` | 3 | Module entry point (per fix `c2d44b0` — TLA rimosso). |

**Content scripts (`content/gmb/`)** — split between ISOLATED + MAIN world:

| File | LOC | World | Role |
|---|---|---|---|
| `observer.js` | ~1,293 | ISOLATED | MutationObserver business list detection, LRU dedup, R-STATE bridge to MAIN-world app-state decoder, R-DETAIL panel enrichment, kill-switch forwarding (B2-4). |
| `maps-state-watcher.js` | ~860 | MAIN | JSPB-to-structured-data decoder for `APP_INITIALIZATION_STATE` (32+ fields per business). NODE_BUDGET bound (CO-9). 200K state cap. |
| `detail-fetcher.js` | ~529 | MAIN | Reverse-engineered `/maps/preview/place` endpoint, concurrency cap=3, kill-switch on 3 consecutive failures (B2-4). |

## Cross-module runtime flows

### 1. Email scraping lifecycle
```
sidepanel
  → chrome.runtime.sendMessage({type:'start_email_scraping'})
  → background/index.js dispatcher
  → jobQueue.start()
  → jobQueue._processQueue (Mutex-acquired)
  → email-scraper-v2.scrapeEmailForBusiness(session=SessionPool.acquire())
  → offscreen-manager.parse_html  OR  TabScraperFallback.scrapeJSRendered
  → lib/db.js: update business email
  → onJobComplete → broadcast progress to sidepanel
```

### 2. Area search (turbo mode)
```
sidepanel
  → chrome.runtime.sendMessage({type:'start_area_search', bounds})
  → background/area-search.js: AreaSearch.start(gridBounds)
  → SessionPool rotation per cell
  → chrome.scripting.executeScript per grid-cell
  → CaptchaDetector + CircuitBreaker (C8 unified)
  → handleBusinessBatch → lib/db.js insert
  → finishTurbo → reconcile stats vs. DB-truth (fix a1c1fd3)
```

### 3. Detail enrichment
```
content/gmb/observer.js detects detail-panel URL change
  → extractDetailFields regex su [role="main"]
  → postMessage to ISOLATED bridge
  → chrome.runtime.sendMessage({type:'business_enrichment'})
  → background/index.js _doEnrichmentMerge
  → lib/db.js update 6 CSV fields (hoursRaw, reviewThemes, reviewDistribution, ...)
```

### 4. App-state JSPB extraction
```
content/gmb/maps-state-watcher.js (MAIN world)
  → polling APP_INITIALIZATION_STATE ogni 4s
  → JSPB decode (find-search bounded by NODE_BUDGET)
  → accumulate businesses
  → window.postMessage({type:'gmp:state-map'})
  → observer.js (ISOLATED) → _stateBusinessMap LRU cache
  → cached lookup before detail-fetcher fallback
```

### 5. Circuit breaker / rate-limit recovery
```
email-scraper-v2.isCircuitOpen
  → check persisted state (chrome.storage.session via lib/swState.js)
  → adaptive cooldown map keyed by domain+errorType
  → failure → increment, success → reset
  → half-open allows 2 test attempts (Mutex BG-14)
  → 1-hour max age evicts stale entries on write
```

## Concurrency model

- **Service Worker**: single-threaded event loop. Mutex (`lib/mutex.js`) on:
  - circuit-breaker mutations (BG-2)
  - jobQueue resume (P0-001)
  - offscreen setup (FIX-001)
  - half-open circuit transitions (BG-14)
- **Content scripts**: no explicit sync; postMessage bridges ISOLATED↔MAIN with origin check; observer debounces mutations 500ms.
- **AutoScaler**: dynamic concurrency 1–5, scales on success-rate thresholds 85%/60% ogni 15s/5s.
- **SessionPool**: rotation per domain, retire after 30 uses or 1 error, max 20 in pool, auto-persist 30s (M8-CONFLICT FIX centralized).

## Persistence across SW eviction

`chrome.storage.session` backed via `lib/swState.js`:
- Email progress counters (BG-4)
- JobQueue circuit-breaker state (BG-7)
- Email circuit-breaker per-domain (B4-2)
- Tab-fallback active-tab ledger (B5-4)
- Website-extraction run state (B5-1)
- Detail-fetcher kill-switch (B2-4 candidate)

## Note di mappatura

⚠️ Questo è un livello **overview**: lo schema "API pubblica · I/O · side-effects · invariants" file-per-file richiesto inizialmente NON è stato prodotto dall'agente Explore (read-only, output troncato a summary). Per ottenere la granularità completa serve un secondo passaggio con agente scrivibile (`general-purpose`).

# Handoff — v9.9.0 Detail-Fetch (auto-enrich phone/website)

> **Documento di passaggio di contesto.** Il prossimo agent deve leggere QUESTO file PRIMA di toccare il codice.
> Branch: `main` · Ultimo commit: `c00b6fe` · Data: 2026-05-06 · Stato: **SHIPPED to origin/main, default ON, 97.6% phone coverage validated in real Chrome**

---

## TL;DR

Ghost Map Pro v9.9.0 introduce **auto-enrichment di phone/website/address** per ogni card scoperta su Google Maps, sfruttando un endpoint reverse-engineered (`/maps/preview/place`) che Maps usa internamente quando l'utente clicca un pin.

**Numbers**:
- Pizzerie/Modena: 84 cards → 82 phones (97.6%) vs v9.7's 17-19 (22%) → **4.3× coverage**
- Latency: ~400-500ms per card via network vs 60-80s via DOM click → **150× faster**
- Concurrency 3, kill-switch dopo 3 fail consecutivi, 0 errors osservati su 100+ requests sequenziali

**Architecture in 1 frase**: `observer.js` (ISOLATED) scopre card → costruisce ids da href → postMessage a `detail-fetcher.js` (MAIN world) → fetch GET `/maps/preview/place?pb=...` → response JSPB con phone/website → estrazione regex → postMessage indietro → observer dispatch `business_enrichment` → SW `handleBusinessEnrichment` → `getBusiness(dbKey)` → merge fill-the-holes → `saveBusiness`.

**Default**: `CONFIG.detailFetch.enabled = true` da v9.9.0. Rollback: edit + reload extension.

---

## Repo state

### Commit timeline (questa sessione, 2026-05-06)

```
c00b6fe feat(detail): enable detail-fetch by default in v9.9.0     ← ROLLOUT
eb60ab4 fix(enrich): replicate db.js URL normalize EXACTLY (searchParams.delete)  ← BUG FATALE
247278a fix(enrich): apply both URL normalize steps to match DB key                ← FIX INCOMPLETO
6350973 fix(detail): visible INFO logs in _maybeFireDetailFetch flow
e7d6ed6 fix(detail): broader address/website regex
15f4aa1 fix(detail): localStorage-persisted flags survive page reload
905fd88 fix(detail): MAIN→ISOLATED bridge for feature flag toggle
25ff430 docs(detail): manual QA checklist for real-Chrome smoke test
d2afc6e feat(detail): auto-fire detail-fetch on phone-less card discovery
f3a70f1 docs(detail): /maps/preview/place reverse engineering writeup
9019d3f chore(state): v9.8 simplification — remove SCROLL-CAPTURE + DEBUG-gate logs
26f8f35 feat(detail): /maps/preview/place fetcher + observer hook + plumbing
```

### Predecessore (commit prima di questa sessione)

```
7ce9d98 docs: handoff doc for R-STATE-SCROLL investigation         ← contiene la premessa REFUTED
3c7d8bc fix(state): drop URL pre-filter + decode arraybuffer XHRs
b622fc2 fix(state): document_start + per-path sentinel + SPA-nav re-eval
```

L'handoff `7ce9d98` (`docs/HANDOFF_R-STATE-SCROLL.md`) è **archeologia** — descrive l'ipotesi v9.7 (Maps stream-loada cards via XHR durante scroll) che è stata **REFUTATA empiricamente**. Mantenere come traccia storica, non leggerla per implementazione.

---

## Architettura end-to-end

### Flow di una card phone-less

```
[user scroll Maps list]
        ↓
[DOM mutation observer in content/gmb/observer.js]
        ↓
extractBusinessData(element, url)
   → business = { googleMapsUrl, title, phone: null, ... }
        ↓
this.onNewBusiness(business)         ← chrome.runtime.sendMessage('business_found')
        ↓
this._maybeFireDetailFetch(business) ← if phone null + flag on + ids parseable
        ↓
fetchDetailViaNetwork(href)
   → postMessage { type: 'gmp:detail:request', id, payload: {cid,fid,placeId,lat,lng} }
        ↓
[MAIN world: content/gmb/detail-fetcher.js listener]
        ↓
dispatch(() => fetchPlaceDetail(payload))   ← concurrency limiter 3, jitter 50-150ms
        ↓
fetch(buildDetailUrl(payload), { credentials: 'include' })
   → GET https://www.google.com/maps/preview/place?pb=!1m21!1s<CID>!...!15m6!1m5!1s<CID>!4s<FID>!5s<PID>!6s0!7s0!6sQUERY
        ↓
extractFieldsFromBody(text)
   → regex on body string: phone (E.164/national), address (3-layer), website (excl. google domains), rating
        ↓
postMessage { type: 'gmp:detail:response', id, ok: true, fields: {...}, latencyMs }
        ↓
[ISOLATED world: observer's listener]
        ↓
chrome.runtime.sendMessage({ action: 'business_enrichment', payload: {googleMapsUrl, fields} })
        ↓
[SW: background/index.js handleBusinessEnrichment]
        ↓
normalizedUrl = normalizeGoogleMapsUrl(googleMapsUrl)
dbKey = (replicate _normalizeGoogleMapsUrl)
existing = await getBusiness(dbKey)
        ↓
merged = { ...existing, phone: existing.phone || f.phone, address: ..., ... }   ← fill-the-holes
        ↓
await saveBusiness(merged)
        ↓
[IndexedDB updated, sidepanel will reflect on next refresh]
```

### Channels postMessage (MAIN ↔ ISOLATED)

| Channel | Direction | Payload |
|---|---|---|
| `gmp:state-map-request` | ISOLATED → MAIN | (kicks state-watcher tick) |
| `gmp:state-map` | MAIN → ISOLATED | `{ map, businesses, size, phoneSize }` |
| `gmp:detail:flag-request` | ISOLATED → MAIN | (asks fetcher to re-broadcast flag) |
| `gmp:detail:flag-state` | MAIN → ISOLATED | `{ enabled }` |
| `gmp:detail:request` | ISOLATED → MAIN | `{ id, payload: {cid,fid,placeId,lat,lng,query} }` |
| `gmp:detail:response` | MAIN → ISOLATED | `{ id, ok, status, fields, latencyMs, bodyKB, error }` |

---

## Files cheat-sheet

| File | World | Ruolo |
|---|---|---|
| [content/gmb/maps-state-watcher.js](../content/gmb/maps-state-watcher.js) | MAIN | Polls `APP_INITIALIZATION_STATE`, decodes JSPB, posts `gmp:state-map`. Auto-reload guard for SPA-nav anemic state. |
| [content/gmb/detail-fetcher.js](../content/gmb/detail-fetcher.js) | MAIN | NEW v9.8. `/maps/preview/place` fetcher with concurrency limiter + kill-switch. Bridges feature flag MAIN→ISOLATED. |
| [content/gmb/observer.js](../content/gmb/observer.js) | ISOLATED | DOM extraction, R-DETAIL flow, R-STATE consumer, R-DETAIL-FETCH wiring (`_maybeFireDetailFetch`). |
| [background/index.js](../background/index.js) | SW | `handleBusinessFound`, `handleBusinessEnrichment` (with the URL-normalize fix). |
| [lib/db.js](../lib/db.js) | SW | `saveBusiness` (upsert via `store.put`), `getBusiness` (raw key lookup), `_normalizeGoogleMapsUrl` (the function whose behavior must be replicated). |
| [lib/urlNormalizer.js](../lib/urlNormalizer.js) | SW | `normalizeGoogleMapsUrl` (urlNormalizer version, NOT the same as db.js's). |
| [lib/config.js](../lib/config.js) | shared | `CONFIG.detailFetch.enabled = true` (v9.9.0 default). |
| [manifest.json](../manifest.json) | — | content_scripts: state-watcher + detail-fetcher BOTH at MAIN, document_start. observer at ISOLATED via loader. |
| [docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md](MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md) | — | pb structure, headers, performance baseline, manual QA checklist, threat model. |
| [docs/HANDOFF_R-STATE-SCROLL.md](HANDOFF_R-STATE-SCROLL.md) | — | ARCHEOLOGIA. Premessa v9.7 REFUTED. Non implementare quello che dice. |

---

## Feature flag — enable/disable paths

3 enable paths, in priority order:

### 1. `CONFIG.detailFetch.enabled` (file-based, build-time)
- Default: `true` da v9.9.0
- Edit `lib/config.js` → reload extension via `chrome://extensions`
- Production rollout/rollback path

### 2. `localStorage.setItem('gmp.detailFetchEnabled', '1')` (per-origin, persistent)
- Pasta una volta in DevTools console di qualsiasi tab Maps
- Sopravvive page reload
- Per opt-in dev/test individuale
- Disable: `localStorage.removeItem('gmp.detailFetchEnabled')` + reload Maps page

### 3. `window.__gmpEnableDetailFetch = true` (volatile)
- Per-window only, perso al page reload
- Documentato per backward compat, non raccomandato

### Bridge MAIN→ISOLATED

`detail-fetcher.js` (MAIN world) legge il flag e broadcasta `gmp:detail:flag-state` a ISOLATED. `observer.js` ascolta e cacha in `_detailFetchFlagFromMain`. Senza questo bridge, il flag in MAIN world sarebbe invisibile a ISOLATED (mondi separati in MV3).

`observer.start()` chiede esplicitamente `gmp:detail:flag-request` per coprire la race "observer parte prima del broadcast iniziale".

---

## Manual QA — Real Chrome smoke test

Procedura completa: vedi [`MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md` → Manual QA section](MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md#manual-qa--real-chrome-smoke-test).

### Quick verify (5 min)

1. `chrome://extensions` → reload Ghost Map Pro
2. Apri tab Maps fresh, search `pizzeria`, area Modena
3. (Opzionale per debug) Console DevTools paste:
   ```js
   localStorage.setItem('gmp.stateWatcherDebug', '1');
   localStorage.setItem('gmp.detailFetcherDebug', '1');
   ```
   poi Cmd+R
4. Click "Start Monitoring" in sidepanel
5. Scroll list panel fino in fondo
6. Aspetta "Idle" status

### 3 GOLD signals

| Signal | Where | Pass condition |
|---|---|---|
| Network requests | DevTools Network panel filter `preview/place` | ~50 GET requests durante scroll |
| Phone counter | Sidepanel hero card "📞 N phones" | Crescita oltre 17-19 → ~70-82 |
| CSV export | Sidebar Export → CSV → conta non-empty phone column | ~80% di Total Records |

### Debug logs (visible quando DEBUG flag on)

- `[GhostMap state-watcher] installed (MAIN world)` — state-watcher up
- `[GhostMap detail-fetcher] installed (MAIN world, conc=3)` — fetcher up
- `[GhostMap detail-fetcher] flag broadcast: enabled=true` — bridge funziona
- `[Ghost Map] [R-STATE] map updated: N phones, M full businesses` — observer ha consumato state
- `[Ghost Map] [R-DETAIL-FETCH] FIRE for X (cid=...)` — observer fired detail-fetch
- `[Ghost Map] [R-DETAIL-FETCH] enriched X: phone=+39 ... website=yes (Nms)` — successful merge dispatched
- `[ENRICH] Merged deep-fields for X` (SW console) — handler merged into DB

---

## Bug history (i 4 fatali fixati questa sessione)

### Bug #1: Cross-world flag bridge gap
**Sintomo**: documented `window.__gmpEnableDetailFetch = true` console-toggle was silent no-op.
**Root cause**: detail-fetcher (MAIN) e observer (ISOLATED) hanno `window` separati in MV3. Setting in MAIN non visibile a ISOLATED.
**Fix**: `905fd88` aggiunto bridge postMessage `gmp:detail:flag-state` da MAIN al boot.
**Lezione**: in MV3, **mai** assumere shared globals tra MAIN e ISOLATED. Sempre postMessage.

### Bug #2: Page reload distrugge `window.__X` flags
**Sintomo**: anche dopo Bug #1 fix, il flag console-toggle si perdeva al Cmd+R.
**Root cause**: `window` è ricreato a ogni page-load. Le IIFE leggono il flag a `document_start`, troppo presto perché la console abbia tempo di settarlo. Catch-22.
**Fix**: `15f4aa1` aggiunto path localStorage (`gmp.detailFetchEnabled = '1'`) persistente per origin.
**Lezione**: per dev test iterativo, **sempre** offrire LS-based flag oltre window-based.

### Bug #3: Address regex troppo restrittivo (Italian abbreviations)
**Sintomo**: place "Sottoluce" in `Str. Cognento, 5` ritorna address=undefined.
**Root cause**: regex matchava solo prefissi full-word (`Strada`, `Viale`). Italian Maps abbrevia (`Str.`, `V.le`, `P.zza`).
**Fix**: `e7d6ed6` 3-layer regex (full prefixes → IT abbreviations → ZIP-anchored fallback).
**Lezione**: Italian addresses hanno N forme. Fallback ZIP-anchored è il safety net.

### Bug #4: URL-key mismatch SW (FATALE — bloccava merge per 80+ cards)
**Sintomo**: console mostrava `[R-DETAIL-FETCH] enriched ... phone=+39...` per ~50 cards, MA CSV mostrava solo 17 phones (= prefetch ceiling). SW console mostrava `[ENRICH] No existing business for ?cid=0x:0x — skip`.
**Root cause**: due funzioni di normalize URL producono key differenti:
- `urlNormalizer.normalizeGoogleMapsUrl` → string concat, mantiene `:` raw → `?cid=0x:0x`
- `db._normalizeGoogleMapsUrl` chiama `urlObj.searchParams.delete(...)` che forza re-serializzazione tramite URLSearchParams → encoding `:` → `%3A`
- DB key salvata = `?cid=0x%3A0x` (con `%3A`)
- `handleBusinessEnrichment` lookup con `?cid=0x:0x` (raw `:`) → MISS → no merge

**Fix tentativi**:
- `247278a` (sbagliato): solo `new URL(x).toString()`. Non encoda `:` perché `:` è valid sub-delim, Chrome URL parser lo lascia raw. Bug invariato.
- `eb60ab4` (corretto): replica ESATTAMENTE i 5 `searchParams.delete()` di `_normalizeGoogleMapsUrl`. Anche su key inesistenti, l'operazione forza re-serializzazione → `:` → `%3A`. Match.

**Verifica empirica MCP**:
```js
new URL('?cid=0x:0x').toString()              → '?cid=0x:0x'   // raw
u.searchParams.delete('hl'); u.toString()     → '?cid=0x%3A0x' // encoded!
```

**Lezione (CRITICA)**: due funzioni di normalize URL nel codebase = bomba a orologeria. **Tech debt #1**: refactor a single canonical normalize.

---

## Tech debt tracciato (next sprint)

### #1 — Refactor URL normalize a single source of truth (PRIORITY HIGH)
Currently 3 funzioni (`urlNormalizer.normalizeGoogleMapsUrl`, `db._normalizeGoogleMapsUrl`, `observer._normalizeMapsUrl`). Causa root del Bug #4. Esporre una `normalizeGoogleMapsUrlForDbKey(url)` da `lib/urlNormalizer.js` che applica TUTTI gli step. Tutti i call site di `getBusiness(key)` devono usarla.

### #2 — Retry queue lato SW per enrichment race
2-3% delle enrichment fallisce per race: `business_enrichment` arriva al SW PRIMA che `business_found` finisca il save (latency interceptor + IndexedDB). `getBusiness()` returns null → "not_found" → silent loss.
**Fix**: in `handleBusinessEnrichment`, se `not_found`, retry-queue con setTimeout 1000ms. Massimo 2 retry. Coverage 97.6% → 99%+.

### #3 — Sidepanel UI toggle
Il flag `CONFIG.detailFetch.enabled` richiede edit di `lib/config.js` per disable. Utenti non-tech non possono. Add toggle in sidepanel settings.

### #4 — Demote info → debug logs dopo settimana 1
`FIRE` e `enriched` log sono attualmente `info`. Utili per first-week telemetry, ma da v9.9.x → demote a `debug` per console clean.

### #5 — Locale extension address regex
Address regex è IT-centric. UK (`Street`, `Road`), US (`Avenue`, `Blvd`), DE (`Straße`) non matchano. Aggiungere set per locale rilevati.

### #6 — Metrics summary log
Invece di 50 `enriched` log per query, aggiungere 1 summary ogni N (`enriched 10/27, p50=420ms, kill-switch: false`). Riduce noise + aggrega data per support.

### #7 — Extract address/website per locale-aware
JSPB shape varies per place type/locale. Walker più robusto basato su path strutturali (`MAPS_STATE_FIELD_CATALOG.md`) invece di solo regex sul body string.

---

## Performance & limits

| Metric | Value |
|---|---|
| Latency per fetch | 250-700ms (cold cache) |
| Concurrency cap | 3 (in `detail-fetcher.js` CONFIG) |
| Jitter | 50-150ms before each call |
| Retry policy | max 2, backoff 2s/4s/8s |
| Kill switch | 3 consecutive failures |
| Stress-tested | 100 calls, 0 errors, p95=344ms (no rate-limit) |
| Real-Chrome test | 84 cards/pizzerie Modena, 82 phones (97.6%), 0 errors |

### Rate-limit detection (auto)

3 signals fanno tripper kill switch (in detail-fetcher.js):
1. HTTP 429 / 503
2. Body HTML invece di JSON `application/json` con XSSI prefix
3. Status non-200

Reset manuale via DevTools console (Maps tab):
```js
window.__ghostMapDetailFetcherReset();
```

Stats inspection:
```js
window.__ghostMapDetailFetcherStats();
// → { requested, succeeded, failed, retried, rateLimited, killSwitch, latencyP50, p95, p99 }
```

---

## Failure mode triage

| Symptom | Diagnosis | Fix |
|---|---|---|
| Phone counter stuck at 17-19 | Feature flag off | Verify `CONFIG.detailFetch.enabled === true` o LS set |
| Phone counter cresce console MA CSV no | URL-key mismatch (Bug #4) regression | Verify SW console per `[ENRICH] No existing business` — se sì, `eb60ab4` è stato revertato |
| Many `[detail-fetcher] kill switch tripped` | Real rate-limit (different IP/ASN) | Reduce `CONFIG.detailFetch.concurrency` to 2 in detail-fetcher.js |
| `[ENRICH] No existing business for X` (occasional) | Race condition | Implementare tech debt #2 (retry queue) |
| Address vuoto per place specifico | Address regex non matcha (esempi: `Loc.`, `Str. Vic.`, indirizzi non-IT) | Aggiungi prefix in regex layer 1/2 di `extractFieldsFromBody` |
| Website punta a `tpc.googlesyndication.com` | Sponsored place + dominio non excluso | Add domain to exclusion list in `extractFieldsFromBody` |
| Response 400 quando enabling auto-fire | pb structure pbroken (Maps changed format) | Compare pb in DevTools Network tab vs `MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md` pb decode |

---

## Riferimenti rapidi

- **Reverse engineering doc**: [docs/MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md](MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md)
- **Vecchio handoff (archeologia)**: [docs/HANDOFF_R-STATE-SCROLL.md](HANDOFF_R-STATE-SCROLL.md)
- **JSPB field catalog (state-watcher)**: [docs/MAPS_STATE_FIELD_CATALOG.md](MAPS_STATE_FIELD_CATALOG.md) — NB: shape diversa da place-detail-page
- **GitHub repo**: https://github.com/uppifyagency/ghost-map-pro

---

## Linee guida per il prossimo agent

### NON fare
- ❌ NON re-implementare l'XHR/fetch SCROLL-CAPTURE interceptor di v9.7. È REFUTATO empiricamente. Maps non stream-loada cards via network, prefetcha 17-19 in `APP_INITIALIZATION_STATE` e basta.
- ❌ NON aggiungere una 4° funzione di normalize URL. Refactor verso single canonical (tech debt #1) prima di ogni nuovo lookup.
- ❌ NON assumere che window flags MAIN siano visibili da ISOLATED. Always postMessage bridge.
- ❌ NON push a main senza autorizzazione esplicita anche se la rule permission è attiva. L'utente l'ha data una volta per il rollout v9.9.0; non significa per ogni futuro push.

### DA fare
- ✅ Leggi questo handoff E [MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md](MAPS_DETAIL_FETCH_REVERSE_ENGINEERING.md) PRIMA di toccare codice
- ✅ Mantieni concurrency hard-cap = 3 nel detail-fetcher
- ✅ Mantieni kill-switch + backoff
- ✅ Per ogni edit di `_normalizeGoogleMapsUrl` (db.js) o `normalizeGoogleMapsUrl` (urlNormalizer.js), TEST AUTOMATIZZATO che dimostri che `saveBusiness` e `handleBusinessEnrichment` producono la stessa key
- ✅ Per ogni nuova location/locale, prima fai un test MCP browser di field extraction su 5+ places diversi
- ✅ Italiano nelle risposte all'utente (vedi memory `feedback_language_italian.md`), code/identifier in inglese

---

## Test automatici raccomandati (out of scope sessione, urgent prossimo PR)

Mancano test per:

1. `_normalizeGoogleMapsUrl` (db.js) vs `normalizeGoogleMapsUrl` (urlNormalizer.js) → verificare che la pipeline `urlNormalizer + db.normalize` sia equivalente alla pipeline `urlNormalizer + new URL().searchParams.delete().toString()`. Snapshot test sui 4 edge case già verificati in MCP.
2. `handleBusinessEnrichment` con record esistente → merge fill-the-holes. Con record inesistente → return `not_found` senza throw.
3. `extractFieldsFromBody` su 10+ JSPB response salvati come fixture (real responses captured via MCP).
4. `_maybeFireDetailFetch` dedup: stessa URL chiamata 2× → 1 fetch sola.
5. Bridge flag broadcast: LS on/off, window flag on/off → 4 combinazioni.

Tutti questi test sono stati validati MANUALLY/MCP in questa sessione. Il prossimo agent dovrebbe codificarli come fixture-based unit tests.

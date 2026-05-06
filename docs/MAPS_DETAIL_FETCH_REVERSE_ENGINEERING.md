# Maps Detail Fetch — Reverse Engineering

> **Reverse engineering di `/maps/preview/place`** condotto via Chrome DevTools MCP il 2026-05-06.
> Esito: pb minimo identificato, fetch programmatica replicabile, latenza ~300ms/place a concurrency 5.
> Questo documento sostituisce parzialmente il finding "REFUTED" in `HANDOFF_R-STATE-SCROLL.md`.

---

## TL;DR

Maps espone un endpoint **GET** `/maps/preview/place` che ritorna full place detail (phone, address, website, hours, ...) in JSON con prefix XSSI. **Replicabile da MAIN-world JS** senza SAPISIDHASH, con i soli session cookies first-party. **pb minimo 254 char**, costruibile interamente dai dati che `observer.js` estrae già dal `href` della card list-view.

**Performance osservata** (cache calda, concurrency 5):
- Latency per call: 250-370ms
- Total wall-time per 5 places: ~366ms
- Throughput effettivo: ~73ms/place
- Bandwidth: 18-40KB per place (pb minimo) vs 130KB+ (pb completo Maps UI)

**Implicazione operativa**: 78 cards possono essere arricchite con phone/website/etc in **~5-8 secondi**, non 60-80s come col click DOM programmatico.

---

## L'endpoint

### URL pattern

```
GET https://www.google.com/maps/preview/place?authuser=0&hl=it&gl=it&pb=<PB_ENCODED>&q=<QUERY>
```

- `authuser=0` — funziona anche senza login utente
- `hl=<lang>` — locale risposta (it, en, ...)
- `gl=<country>` — country bias
- `pb=<base64-ish protobuf>` — payload strutturato (vedi sotto)
- `q=<text>` — query context (libera, può essere "test")

### Headers

**Mandatory** (settati automaticamente dal browser, non sovrascrivibili da JS):
- `cookie` — session cookies first-party (`NID`, `AEC`, `SOCS`, `__Secure-BUCKET`, `__Secure-STRP`)
- `referer: https://www.google.com/` (settato dal browser)
- `sec-fetch-site: same-origin`
- `accept-encoding: gzip, deflate, br, zstd`

**Critically NOT required**:
- ❌ `Authorization: SAPISIDHASH ...` — chiamata NON user-authenticated
- ❌ `X-Goog-AuthUser`, `X-Goog-Api-Key`
- ❌ Cookie SAPISID/HSID/SSID
- ❌ CSRF token

**Chrome-specific (non required ma inviati comunque)**:
- `x-client-data: CLHaygE=`
- `x-browser-channel: stable`
- `x-browser-validation: <hash>`
- `x-browser-year: 2026`

Verificato: la fetch funziona da MAIN-world `evaluate_script` senza setting custom header alcuno, solo `credentials: 'include'`.

### Response

- Status 200
- `Content-Type: application/json; charset=UTF-8`
- `Content-Encoding: br` (brotli, decompresso automaticamente)
- Body: `)]}'\n` + JSON array (XSSI prefix)
- Size: 18-40KB per place con pb minimo, 130KB+ con pb full Maps UI

---

## La struttura `pb`

Il `pb` è un'encoding compatto di un protobuf. Sintassi `!<index><type><value>`:
- `!1m21` = field 1, type message, 21 child elements
- `!1s<str>` = field 1, type string
- `!1d<float64>` = field 1, type double
- `!3d<float64>` = field 3, type double
- `!1i<int32>` = field 1, type int
- `!4f<float32>` = field 4, type float
- `!1e<enum>` = field 1, type enum
- `!1b<bool>` = field 1, type bool

I `m` sub-message contano i loro elementi nel numero che segue (`m21` = 21 elementi nested).

### pb minimo viable (254 char URL-encoded)

Verificato funzionante. Ritorna 18.8KB JSON con phone, address, rating, hours, ...

```
!1m21
  !1s<CID>                  # CID es: 0x477fe3c677068569%3A0xb8581f2aed4fc63
  !3m9                      # viewport context msg
    !1m3
      !1d11022              # distanza/zoom (può restare costante)
      !2d<lng>              # longitudine viewport
      !3d<lat>              # latitudine viewport
    !2m0
    !3m2
      !1i624                # viewport width px (può restare costante)
      !2i744                # viewport height px (può restare costante)
    !4f13.1                 # aspect/zoom (può restare costante)
  !4m2                      # place location msg
    !3d<lat>                # latitudine place
    !4d<lng>                # longitudine place
!15m6
  !1m5                      # place identifiers msg
    !1s<CID>                # CID di nuovo
    !4s<FID>                # FID es: %2Fg%2F1x5f9671 (URL-encoded /g/1x5f9671)
    !5s<placeId>            # ChIJ... format
    !6s0                    # numeric session token (0 funziona)
    !7s0                    # altro numeric token (0 funziona)
  !6s<query_context>        # categoria/query, "pizzeria" o "test"
```

### Dati richiesti dal pb minimo

Tutti già estratti da `observer.js` dal `href` della card:

| Field pb | Source nel href list-card |
|---|---|
| CID | `data=!4m7!3m6!1s<CID>` |
| FID | `data=...!16s<FID>` |
| placeId | `data=...!19s<placeId>` |
| lat | `data=...!8m2!3d<lat>` |
| lng | `data=...!8m2!3d!4d<lng>` |

Esempio href:
```
https://www.google.com/maps/place/Pizzeria+I+Pianeti/data=
  !4m7!3m6
    !1s0x477fe3c677068569:0xb8581f2aed4fc63   ← CID
    !8m2!3d44.5278599!4d10.8913315             ← lat, lng
    !16s%2Fg%2F1x5f9671                        ← FID (URL-encoded)
    !19sChIJaYUGd8bjf0cRY_zUrvKBhQs            ← placeId
```

### Costruttore URL (JavaScript)

```js
function buildPlaceDetailUrl({ cid, fid, placeId, lat, lng, locale = 'it', country = 'it', query = 'test' }) {
  const cidEnc = encodeURIComponent(cid);     // 0x...:0x... → 0x...%3A0x...
  const fidEnc = encodeURIComponent(fid);     // /g/X → %2Fg%2FX
  const pb =
    `!1m21` +
      `!1s${cidEnc}` +
      `!3m9!1m3!1d11022!2d${lng}!3d${lat}!2m0!3m2!1i624!2i744!4f13.1` +
      `!4m2!3d${lat}!4d${lng}` +
    `!15m6` +
      `!1m5!1s${cidEnc}!4s${fidEnc}!5s${placeId}!6s0!7s0` +
      `!6s${query}`;
  return `https://www.google.com/maps/preview/place?authuser=0&hl=${locale}&gl=${country}&pb=${pb}&q=${encodeURIComponent(query)}`;
}
```

---

## Response shape

### XSSI prefix

Sempre `)]}'\n` (4 chars + newline). Stripping:

```js
const text = await r.text();
const json = JSON.parse(text.replace(/^\)\]\}'\s*/, ''));
```

### Top-level structure

```js
[
  null,        // [0]
  [],          // [1]
  null, null,  // [2], [3]
  [            // [4] — viewport echo
    [<distance>, <lng>, <lat>],
    [0, 0, 0],
    [<width>, <height>],
    <zoom>
  ],
  null,
  [            // [6] — PLACE DATA (qui il phone, address, etc)
    "PYr7..."  // session id echo
    "0ahUKE...", // tracking
    [
      "<formatted_address>",
      ...
    ],
    ...
  ],
  ...
]
```

### Path empirici verificati per i campi chiave

⚠️ I path esatti vanno mappati con un walker, perché la struttura cambia in base al place type. **Approach raccomandato**:

1. **Stringify response** e cerca pattern noti via regex (più resiliente a shape changes):
   - Phone E.164: `/"\\+39 [0-9 ]+"/` (prefisso country)
   - Phone IT plain: `/"0[0-9]{1,4}[ \\-]?[0-9 ]{4,}"/`
   - Address: `/"(Via|Piazza|Viale|Corso|Largo|Strada) [^"]{5,80}"/`
   - Website: `/"https?:\\/\\/(?!search\\.google|google\\.com|maps\\.google)[^"]+"/`
   - Hours: cerca array di 7 elementi con `"Lunedì"`, `"Martedì"`, etc.

2. **Walker JSPB** (più robusto ma fragile a shape changes Google):
   - Path `[6][0][N][...]` per i nodi place
   - I path esatti vanno scoperti empiricamente perché Google li cambia (il file `MAPS_STATE_FIELD_CATALOG.md` ha i path della list-search, non i detail).
   - Pattern di walking: trova nodo dove `Array.isArray(node) && typeof node[0] === 'string' && /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i.test(node[0])`. Da lì naviga.

**Suggerimento pratico**: combinare i due approach. Regex per estrazione sicura su pattern stabili (phone, address), walker per fields strutturati (rating, review_count, hours).

---

## Performance & rate-limit

### Test eseguiti (2026-05-06)

| Test | Concurrency | Total wall-time | Per-call latency | Status |
|---|---|---|---|---|
| Single call (cold) | 1 | 603ms | 603ms | ✅ 200 |
| Single call (pb minimo, warm) | 1 | 248ms | 248ms | ✅ 200 |
| 5 fetch parallel | 5 | 366ms | 294-365ms | ✅ tutti 200 |

Effective throughput a concurrency 5: ~73ms/place wall-time.

### Stima per 78 cards

- **Concurrency 3** (conservativo): 78/3 × 350ms ≈ 9.1s
- **Concurrency 5**: 78/5 × 350ms ≈ 5.5s
- **Concurrency 10** (rischioso): 78/10 × 350ms ≈ 2.7s — sconsigliato senza monitoring rate-limit

### Rate-limit detection (placeholder)

Nessun 429 osservato a 5 concurrency su 5 calls. Ma:
- Test small (5 calls). Stress test 100+ calls non eseguito.
- Google può rate-limit lazy (dopo soglia / time-window).
- Anti-bot può triggerare CAPTCHA / shadow ban su pattern comportamentali (no scroll, fetch sequenziale veloce).

**Mitigazioni raccomandate**:
- Concurrency hard cap = 3
- Exponential backoff su status 429/503: 2s → 4s → 8s → 16s
- Kill switch: se 3 fetch falliscono consecutivamente, interrompi e logga
- Jitter random 50-150ms tra le call (riduce pattern detection)
- Detect CAPTCHA: se response HTML invece di JSON con XSSI, abort

---

## Failure modes osservati

| Errore | Causa | Fix |
|---|---|---|
| `400 Bad Request`, body HTML | pb troncato a metà di una sezione (es. `7m33` aperto, elementi insufficienti) | Usa pb minimo testato, non truncare |
| `400 Bad Request` con pb senza FID/placeId | CID solo non basta | Estrai sempre tutti i 5 campi (CID, FID, pid, lat, lng) |
| Response 1.5KB HTML invece di JSON 18KB | Probabile rate-limit / CAPTCHA / cookie session expired | Backoff + reload pagina origin |

---

## Confronto con strategia alternative

| Approach | Latenza per 78 places | Auth req | Replicabile JS | Anti-bot risk |
|---|---|---|---|---|
| **Programmatic detail-fetch** (questo doc) | **~5-8s** | ❌ none | ✅ MAIN world | Medio (fetch pattern) |
| Programmatic DOM click | 60-80s | ❌ none | ✅ ma DOM-coupled | Basso (look natural) |
| Apertura tab nascoste per CID | 100-200s | ❌ none | ⚠️ background tab API | Alto (rumoroso) |
| Google Places API ufficiale | 5-10s | ✅ API key | ✅ ma a pagamento | Basso (legit) |
| Scraping vector tile JSPB | N/A (no phone) | — | — | — |

**Raccomandazione**: detail-fetch + DOM-click come fallback se 3 fetch falliscono consecutivamente (suggerisce anti-bot block).

---

## Implementation checklist (per il prossimo agent)

### Step 1 — Nuovo file `content/gmb/detail-fetcher.js` (MAIN world)

- [ ] `buildPlaceDetailUrl({cid, fid, placeId, lat, lng})` con pb minimo
- [ ] `fetchPlaceDetail(args, opts = { timeout: 10000 })` con XSSI strip + JSON parse
- [ ] `extractFieldsFromDetail(json)` con regex + walker combinati
- [ ] Concurrency limiter (max 3) implementato come queue async
- [ ] Backoff exponential su errore 429/503/HTML-response
- [ ] Telemetry: count successes/failures/avg-latency

### Step 2 — Hook in `observer.js`

- [ ] Quando una card è scoperta E manca phone (post-DOM extraction), accodalo al detail-fetcher
- [ ] Salva i nuovi field in IndexedDB via existing `business_enrichment` flow
- [ ] UI: progress indicator "Enriching N/M places"

### Step 3 — Cleanup parallelo (vedi audit codice)

- [ ] Rimuovere interceptor XHR/fetch (700+ righe, dead code post-refutazione)
- [ ] Consolidare LRUCache duplicato
- [ ] Wrap 14 console.log in `if (CONFIG.isDevelopment)`
- [ ] Fix 33 try/catch silenziosi → log debug con context
- [ ] Manifest version bump a 9.8.0

### Step 4 — Feature flag + rollout

- [ ] `CONFIG.detailFetch.enabled = false` di default per sicurezza
- [ ] Toggle in sidepanel UI per attivarla manualmente
- [ ] Telemetry → review dopo 1 settimana di prod
- [ ] Se rate-limit pattern, abilitare DOM-click fallback

---

## Riferimenti rapidi

- File principali estensione: [content/gmb/observer.js](../content/gmb/observer.js), [content/gmb/maps-state-watcher.js](../content/gmb/maps-state-watcher.js)
- Audit codice: vedi messaggio del subagent del 2026-05-06 (3 Critical + 5 Major + 8 Minor)
- Handoff precedente: [docs/HANDOFF_R-STATE-SCROLL.md](HANDOFF_R-STATE-SCROLL.md)
- Catalogo JSPB list-search: [docs/MAPS_STATE_FIELD_CATALOG.md](MAPS_STATE_FIELD_CATALOG.md) (NB: shape diversa da place-detail)

---

## Manual QA — Real Chrome smoke test

This is the test session you run **before** flipping `CONFIG.detailFetch.enabled = true` in a production build. Takes ~10 minutes.

### Prereqs

- Build / source extension installed in Chrome via `chrome://extensions` → "Load unpacked"
- Hard reload the extension after pulling v9.8: `chrome://extensions` → click the reload arrow on the extension card
- Open a fresh Maps tab (`https://www.google.com/maps`) — close any pre-existing Maps tabs (their content scripts are stale)
- Open extension sidepanel
- Open DevTools (Cmd+Opt+J on Mac) — both **Console** tab AND **Network** tab visible (filter Network by `preview/place`)

### Enable verbose logs + feature flag

There are **two paths** to enable the feature flag — pick whichever fits your test loop:

**Path 1 — localStorage (RECOMMENDED for dev iteration)**

Paste once in DevTools console of any Maps tab:

```js
localStorage.setItem('gmp.stateWatcherDebug', '1');
localStorage.setItem('gmp.detailFetcherDebug', '1');
localStorage.setItem('gmp.detailFetchEnabled', '1');
```

These keys are **per-origin** (google.com) and **persist across page reloads, tab closes, browser restarts**. Reload the Maps page (Cmd+R) once and the new flag is picked up. To disable, replace `'1'` with `localStorage.removeItem(...)` and reload.

**Path 2 — File-based (for production rollout)**

Edit `lib/config.js`, set `detailFetch.enabled: true`. Then `chrome://extensions` → click the reload arrow on the Ghost Map Pro card. Best for releasing the feature to all users.

**Path 3 — Window-based (volatile, NOT recommended)**

```js
window.__gmpStateWatcherDebug = true;
window.__gmpDetailFetcherDebug = true;
window.__gmpEnableDetailFetch = true;
```

These are lost on every page reload (each Cmd+R creates a fresh `window`). Useful only for "I want to test this once without persisting state". For real iterative testing always use Path 1.

After enabling via any of the 3 paths, you should see in console:

```
[GhostMap state-watcher] installed (MAIN world)
[GhostMap detail-fetcher] installed (MAIN world, conc=3)
[GhostMap detail-fetcher] flag broadcast: enabled=true
```

If `[GhostMap detail-fetcher] flag broadcast: enabled=true` is missing → flag wasn't picked up. Re-check the paste. If `flag broadcast: enabled=false` appears → toggle didn't survive the reload (DevTools console state is per-tab; reopening the tab loses it). Re-paste and reload again.

**How the bridge works**: `detail-fetcher.js` runs in the page's MAIN world (where `window.__gmpEnableDetailFetch` lives). At install it broadcasts the flag value via `postMessage({type: 'gmp:detail:flag-state', enabled})`. `observer.js` runs in the extension's ISOLATED world (its `window` is separate from the page) and listens for that message, caching the value. Without this bridge the documented Path-2 toggle would be silently no-op because the two worlds cannot share `window` properties.

### Run the test

1. In Maps search bar type `pizzeria` and press Enter (or navigate directly to `https://www.google.com/maps/search/pizzeria/@44.527,10.873,15z`)
2. In the extension sidepanel click **Start Monitoring**
3. Scroll the list panel to the bottom (cards 1 → ~78). Take ~30 seconds.
4. Watch the sidepanel hero card counters.

### Three GOLD signals

Pass criteria — **all three must hold**:

| # | Signal | Where to check | Pass condition |
|---|---|---|---|
| 1 | Network requests | DevTools → Network → filter `preview/place` | One GET per card without state-map phone (~50-60 requests for pizzeria scenario) |
| 2 | Phone counter | Sidepanel hero card "📞 N phones" | Grows beyond 17-19 (the prefetch ceiling), should land ~70-78 for the pizzeria scenario |
| 3 | CSV export | Sidepanel "Export" → open CSV → count non-empty `phone` column | Same number as signal 2 (consistency check) |

### Failure mode triage

| Symptom | Likely cause | Fix |
|---|---|---|
| Signal 1 zero requests | Feature flag not picked up | Re-paste `__gmpEnableDetailFetch = true`, reload, re-run |
| Signal 1 OK, Signal 2 still 17-19 | postMessage `business_enrichment` not arriving at SW | Check sidepanel/SW console for `[ENRICH] Merged...` or `[ENRICH] No existing business...` |
| Signal 1 OK, Signal 2 grows, Signal 3 mismatch | CSV exporter projection misses new fields | Out-of-scope of this PR — file separate issue |
| Many `[detail-fetcher] kill switch tripped` warnings | Real rate-limit (different IP/ASN behavior) | Reduce `CONFIG.detailFetch.concurrency` to 2 in lib/config.js |
| `[ENRICH] No existing business for ...` repeatedly | observer fires before `onNewBusiness` save completes | Race; not catastrophic — next mutation refire merges. If persistent, debounce the fire by 500ms |

### Kill-switch test (optional)

To verify the kill-switch path:

1. With dev tools open, throttle network to "Offline" mid-scroll
2. Wait ~10s for 3 timeouts to accumulate
3. Console should show: `[GhostMap detail-fetcher] kill switch tripped after 3 consecutive failures`
4. Re-enable network. Run `window.__ghostMapDetailFetcherReset()` in console
5. Continue scroll → fetches resume

---

## Note etiche / ToS

- Le request usate sono le STESSE che Maps fa quando l'utente clicca un pin. Nessun bypass auth, nessun endpoint nascosto.
- Stiamo automatizzando un'azione che l'utente farebbe manualmente (vedere il dettaglio del business).
- Mantenere concurrency bassa (≤ 3) e backoff aggressivo riduce footprint e rispetta best-practice.
- Documentare nel ToS prodotto che lo scraper "consulta i dettagli pubblici dei business" — già implicito in "scraping Google Maps".

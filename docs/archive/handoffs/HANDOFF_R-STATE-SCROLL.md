# Handoff — R-STATE-SCROLL: copertura state parziale durante lo scroll

> **Documento di passaggio di contesto.** Il prossimo agent deve leggere QUESTO file PRIMA di toccare il codice.
> Branch: `main` · Ultimo commit: `3c7d8bc` · Data: 2026-05-06 · Stato: **diagnostica completata — ipotesi originale REFUTED (vedi sotto)**

---

## ⚡ FINDING CRITICO POST-DIAGNOSTICA (2026-05-06 sera tardi)

Il log diagnostico del commit `3c7d8bc` ha **refutato l'ipotesi alla base di tutto il lavoro v9.7 SCROLL-CAPTURE**.

### Log osservato durante scroll su /maps/search/pizzeria/

```
[GhostMap state-watcher] intercepted +19 from fetch /search          ← initial /search
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/_/MapsWizUi/data/batchexecute (201B)
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/_/MapsWizUi/data/batchexecute (205B)
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/_/MapsWizUi/data/batchexecute (366B)
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/preview/pegman (2543B)
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/preview/passiveassist (71411B)
[GhostMap state-watcher] JSPB xhr 0 businesses: /maps/preview/passiveassist (220956B)
intercept stats: fetch=3 (1 JSPB), xhr=33 (6 JSPB), accumulator=19
intercept stats: fetch=3 (1 JSPB), xhr=53 (6 JSPB), accumulator=19
intercept stats: fetch=3 (1 JSPB), xhr=91 (6 JSPB), accumulator=19
intercept stats: fetch=3 (1 JSPB), xhr=99 (8 JSPB), accumulator=19
```

### Interpretazione

1. ✅ **Interceptor funziona perfettamente**: 3 fetch + 99 XHR catturati durante scroll prolungato. Nessun race, nessun filter problem.
2. ✅ **Filtro XSSI prefix funziona**: 1 fetch JSPB + 8 XHR JSPB identificate.
3. ❌ **NESSUNA delle JSPB intercettate contiene business records nuovi**:
   - L'unica fetch JSPB con business è `/search` (19 → quelli iniziali, scritti in APP_INITIALIZATION_STATE)
   - Le XHR JSPB sono a `/maps/_/MapsWizUi/data/batchexecute` (201B-366B, troppo piccoli per essere business batch), `/maps/preview/pegman` (streetview UI), `/maps/preview/passiveassist` (71KB-220KB, "passive assist" è probabilmente data per autocomplete/predictions)
4. **`accumulator=19` stays constant** per tutta la sessione di scroll.

### Conclusione: Maps NON stream-loada nuovi business durante lo scroll.

I 78 business "Discovered" dalla DOM extraction sono cards che Maps mostra nella list-view CON SOLO i campi minimi (title, category, address) — il telefono/website/etc per quelli **non è MAI stato in nessun network response che la pagina riceve**. Vengono caricati solo on-demand quando l'utente apre il pannello dettaglio del singolo place.

**Implicazione**: l'intero approccio v9.7 SCROLL-CAPTURE è basato su una premessa sbagliata. La copertura state-only sarà sempre limitata al prefetch ahead-of-viewport (~17-19 cards), indipendentemente da quanto si scrolla.

### Possibili strade future (da valutare)

A. **Investigare `passiveassist`** (220KB). Magari contiene business records con shape diverso che il nostro walker non riconosce. Aggiungere un dump diagnostic del JSON parsed (top-level keys + sample inner shape) per response > 50KB con XSSI prefix.

B. **Triggerare detail-panel back-fill programmaticamente** per ogni card senza phone. Il flusso R-DETAIL esistente (observer.js `_tryEnrichDetail`) si attiva solo quando l'utente clicca. Per coverage automatica, simulare i click su tutte le cards visible (slow ma fattibile, ~1s/card).

C. **Aprire ogni place URL in un tab nascosto** e scrapare il JSPB della place page (~324KB con full data). Approccio aggressivo ma molto rumoroso (rate-limiting, 100 tabs aperte sequenzialmente sono lente).

D. **Maps Places API ufficiale** via key. Stabile e affidabile ma costosa (vedi pricing) e richiede setup utente.

E. **Acceptare il limit** e documentare che la coverage state-derived è ~17-19 cards per query, e raccomandare detail-panel manual click per il resto.

### Codice da NON rimuovere

I commit `cd1065c` (interceptor base), `b622fc2` (document_start + per-path sentinel), `3c7d8bc` (drop URL filter + diagnostica) **vanno comunque tenuti** anche se l'effetto positivo netto sui pizzerie è nullo:
- L'interceptor proteggerà casi futuri dove Maps cambia comportamento
- Il document_start fix evita race con script Maps
- Il sentinel per-path è un fix necessario all'auto-reload SPA-quirk che è ancora corretto
- La diagnostica `__gmpInterceptStats` è invaluable per future indagini

Quindi: il refactor è strutturalmente OK, l'errore era nell'ipotesi originale "Maps stream-loada business durante scroll". Non lo fa.

---

## TL;DR

Stiamo investigando perché Ghost Map Pro estrae solo **~17–19 telefoni** su **78–98 business** discoperti durante lo scroll su Google Maps. Tre commit di fix già pushati su `main`, problema persiste. Il commit `3c7d8bc` aggiunge **diagnostica** che il prossimo test deve rivelare. Aspetta il log console dell'utente prima di scrivere altro codice.

---

## Repo & paths

- **Working dir**: `/Users/vladvrinceanu/Desktop/ARKE SITO/Scraper funzionanti/NUOVA UI/ghost_map_pro Final 7dic JS_PIVA`
- **Remote**: `https://github.com/uppifyagency/ghost-map-pro.git`
- **Branch**: `main` (i push diretti a main sono autorizzati via `~/.claude/settings.json` → `Bash(git push:*)`)
- **Estensione Chrome MV3**, manifest.json al root

### Files chiave

| File | Ruolo |
|---|---|
| `content/gmb/maps-state-watcher.js` | **Cuore della feature.** MAIN world. Legge JSPB, intercetta network. |
| `content/gmb/observer.js` | ISOLATED world. Consuma `gmp:state-map` postMessage, fa lookup CID per business durante DOM extraction. |
| `manifest.json` | Content scripts declaration: `world: MAIN` + `run_at: document_start` per state-watcher |
| `lib/db.js` | IndexedDB layer. `getStats()` calcola `withPhone/withWebsite/...` |
| `ui/sidepanel.html/.js/.css` | UI hero card con i contatori phones/emails/websites |
| `docs/MAPS_STATE_FIELD_CATALOG.md` | Catalogo completo dei campi JSPB con i path strutturali (inner[N]) |

### Memoria di progetto (auto-memory)

In `~/.claude/projects/-Users-vladvrinceanu-Desktop-ARKE-SITO-Scraper-funzionanti-NUOVA-UI-ghost-map-pro-Final-7dic-JS-PIVA/memory/`:
- `project_maps_jspb_capture.md` — architettura dual-channel (initial state + network interception)
- `feedback_language_italian.md` — utente preferisce risposte in italiano (codice/identifier in english)

---

## Background tecnico (essenziale)

Google Maps embedda i dati strutturati dei business in due posti:

1. **`window.APP_INITIALIZATION_STATE`**: server-side state set ONCE al document load. Contiene un payload JSPB (JSON-serialized protobuf) con XSSI prefix `)]}'`. Tipicamente 18–20 cards (Maps prefetcha ~6 ahead-of-viewport oltre alle visibili).

2. **XHR/fetch incrementali durante lo scroll**: Maps stream-loada nuove cards via responses JSPB con stesso shape (XSSI prefix + array nested di business records). Questi NON aggiornano `APP_INITIALIZATION_STATE` — è un campo statico letto una volta dal server-render iniziale.

**Crucial**: La DOM list-card NON espone telefono/website/lat/lon/hours per la maggior parte delle categorie italiane (ristoranti, pizzerie, bar). Verificato empiricamente. Quei campi vivono SOLO nel JSPB.

### Path JSPB principali (da catalog)

Per ogni business in un payload JSPB, i campi sono in `node[1][N]` dove:
- `[10]` = CID `0xHEX:0xHEX` (chiave deterministica)
- `[11]` = title
- `[178][0][3]` = phone digits
- `[178][0][1][i].[0]` (where `[1]===2`) = phone E.164
- `[7][0]` = website
- `[9][2]`, `[9][3]` = lat, lon
- `[39]` = address formatted
- `[57][1]` = owner name
- `[203][0]` = hours weekly
- ... 30+ campi totali

Il walker in `maps-state-watcher.js` cerca nodi con `Array.isArray(node[1]) && node[1].length > 10` e valida via regex `/^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i` sul CID.

---

## Cosa abbiamo provato — git timeline

Ordine cronologico dei commit rilevanti (più recenti in alto):

### `3c7d8bc fix(state): drop URL pre-filter + decode arraybuffer XHRs + diag`
**Data**: 2026-05-06 sera
**Cosa**: Drop completo del filtro URL `/maps/|\/_\/Maps/` nell'interceptor. Adesso intercetta OGNI fetch/XHR e usa solo il prefisso XSSI `)]}'` come filtro. Aggiunge TextDecoder per response con `responseType: 'arraybuffer'`. Aggiunge counter `__gmpInterceptStats` loggato ogni 10s.
**Perché**: Test precedente aveva mostrato 78 cards DOM ma solo 19 state-enriched (== solo l'initial state). Zero `intercepted +N businesses` nel log. Quindi il filtro URL era troppo stretto.
**Stato**: Pushato, **non ancora testato dall'utente**.

### `b622fc2 fix(state): document_start + per-path sentinel + SPA-nav re-eval`
**Data**: 2026-05-06 sera
**Cosa**: Tre cambi coordinati:
1. `manifest.json`: `run_at: document_idle` → `document_start` per state-watcher
2. Auto-reload sentinel scoped per pathname: `gmpAutoReloaded:<pathname>` invece di flag globale
3. Monkey-patch di `history.pushState/replaceState` + listener `popstate` per re-eseguire `maybeAutoReloadForState()` su SPA-nav
**Perché**: Logs mostravano interceptor che si installava troppo tardi (post-document_idle); auto-reload non rivalutato dopo SPA-nav; sentinel bloccato cross-search.
**Stato**: Pushato, testato — il document_start install è confermato dal log; ma ZERO scroll-batch catturati.

### `6295f86 docs: README v9.7 — R-STATE-SCROLL + phone counter in hero card`
**Data**: 2026-05-06 pomeriggio
**Cosa**: README bumped a v9.7 con sezione R-STATE-SCROLL.

### `c7fe776 feat(ui): phone counter alongside emails + websites in hero card`
**Data**: 2026-05-06 pomeriggio
**Cosa**: Aggiunto contatore "📞 N phones" nella hero card UI accanto a emails + websites. Il dato `state.stats.withPhone` era già tracciato in `lib/db.js:965`, mancava solo il render.

### `cd1065c feat(state): scroll-capture via XHR/fetch network interceptor`
**Data**: 2026-05-06 pomeriggio (commit principale)
**Cosa**: Versione 1 dell'interceptor. Wrappa `window.fetch` + `XMLHttpRequest.prototype.open/send`. Filtro URL `/maps/|\/_\/Maps/`. Accumulator `accumulatedBusinesses` (cap 5000). `tick()` legge dall'accumulator invece che da state-only.
**Perché**: Audit Salerno bar/pub (47 business) aveva mostrato 31/47 senza telefono dopo ~80s di scroll. APP_INITIALIZATION_STATE non si aggiorna durante scroll → serviva network interception.
**Stato**: La logica funziona ma il filtro URL era troppo stretto (vedi `3c7d8bc`).

### `22519b1 docs: README + welcome page reflect v9.6 R-STATE-FULL + auto-reload`
v9.6 baseline.

### `c591f7a feat(state): auto-reload once when SPA-navigated state is anemic`
Aggiunto auto-reload guard quando state < 100KB su `/maps/search/`.

---

## Stato attuale (post commit `3c7d8bc`, NON ancora testato)

### Ultimo log console dell'utente (post `b622fc2`, pre `3c7d8bc`):

```
maps-state-watcher.js:560 [GhostMap state-watcher] installed (MAIN world)
maps-state-watcher.js:764 [GhostMap state-watcher] network interceptor installed (fetch + XHR)
maps-state-watcher.js:502 [GhostMap state-watcher] no APP_INITIALIZATION_STATE yet
[CONTENT SCRIPT LOADER] Executing on: /maps/search/pizzeria/@44.527638,10.8737124,15z/data=!4m2!2m1!6e5
maps-state-watcher.js:487 [GhostMap state-watcher] posted map: 19 businesses, 17 phones
```

### UI sidepanel ultimo screenshot:

- 78 Businesses Found
- 0 emails (email scrape non runnato)
- 13 websites
- 17 phones

### Conclusione empirica

L'interceptor è installato correttamente. La prima ondata via APP_INITIALIZATION_STATE = 19 cards. Da quel momento in poi, durante lo scroll, **ZERO** righe `intercepted +N businesses from fetch/xhr`. La DOM continua a popolare il counter "78 Businesses Found" (perché il SelectorEngine legge i title dalla list-card visibile), ma i campi state-only (phone/website/lat/owner/hours) plateau a ~17.

**Numerico riepilogativo dei test**:

| Test | Search | DOM caps | Phones | % copertura |
|---|---|---|---|---|
| Salerno audit (pre-fix) | bar/pub | 47 | 16 | 34% |
| Modena audit (pre-fix) | pizzeria | 98 | 17 | 17% |
| Modena post `cd1065c+b622fc2` | pizzeria | 78 | 17 | 22% |

Il pattern è chiaro: **Maps fa pre-fetch di ~17-19 cards nello state iniziale, poi tutti gli scroll-batch successivi escapano l'interceptor.**

---

## Ipotesi correnti su perché l'interceptor non cattura

**A. Maps usa EventSource o WebSocket per la paginazione (più probabile)**.
Non wrappiamo né `EventSource` né `WebSocket`. Se Maps stream-loada i risultati via SSE, sono completamente invisibili al nostro interceptor. Il commit `3c7d8bc` rimuove il filtro URL ma non aggiunge intercept di SSE/WS — se la stat dice `fetch=0, xhr=0` durante scroll, è questa la causa.

**B. Maps fa fetch in un Service Worker (own SW)**.
Maps ha un proprio service worker registrato. Se le fetch passano per il SW, dal punto di vista della pagina sembrano fetch normali (passerebbero dal nostro `window.fetch` wrapper). MA: se Maps fa `navigator.serviceWorker.controller.postMessage` per ottenere dati cached, salta del tutto fetch. **Verifica**: Network panel di DevTools — guardare la colonna "Initiator" delle XHR di scroll.

**C. Response JSPB usa un wrapping diverso (chunked streaming, or PROTOTYPE-style)**.
Se Maps usa HTTP/2 server push o streaming chunked dove il body completo non è disponibile via `clone().text()`, perderemmo dati. Il prefix check `text.startsWith(")]}'")` fallirebbe se il body inizia con preamble di chunked encoding.

**D. Maps protobuf binary (non JSPB)**.
Alcuni endpoint Maps usano protobuf binary (Content-Type `application/x-protobuf`). Quelli non hanno il prefix `)]}'`. Se Maps è migrato a binary protobuf per la paginazione, dobbiamo decodificare via `protobuf.js` o equivalente. Il commit `3c7d8bc` aggiunge TextDecoder per arraybuffer, MA il protobuf binary decodificato come UTF-8 sarebbe garbage e fallirebbe il prefix check.

**E. CSP / cross-origin block**.
Improbabile dato che siamo in MAIN world e wrappiamo prima di Maps. Ma teoricamente alcune fetches potrebbero finire in iframe sandboxati che non condividono il nostro wrapper.

---

## Cosa fare al PROSSIMO test (PRIMA di scrivere codice)

1. **Reload extension** in `chrome://extensions`
2. **Chiudi tutte le tab Maps** esistenti (i content script vecchi sono ancora attivi lì — è un trap comune, ce ne siamo accorti durante i test)
3. **Apri una nuova tab** → URL completo `https://www.google.com/maps/search/pizzeria/@44.527,10.873,15z` (NON via SPA-nav dalla homepage)
4. Cmd+Opt+J → DevTools console → filtro `GhostMap`
5. Avvia "Start Monitoring" + scrolla per 30–60 secondi
6. Aspetta almeno 3 cicli del log `intercept stats:` (uno ogni 10s)
7. **Cattura il log e analizzalo prima di scrivere fix**

### Diagnostica del log `intercept stats`

Il commit `3c7d8bc` logga ogni 10s:
```
[GhostMap state-watcher] intercept stats: fetch=N (M JSPB), xhr=N (M JSPB), accumulator=K
```

Casi:

| Pattern | Diagnosi | Azione |
|---|---|---|
| `fetch=0 xhr=0` durante scroll | Maps usa transport non-fetch/non-XHR | Aggiungere intercept di `EventSource` e `WebSocket` |
| `fetch>>0` ma `JSPB=0` | Response esistono ma niente prefix `)]}'` | Ispezionare body manualmente; possibile binary protobuf — serve decoder |
| `JSPB>0` ma `accumulator` non cresce | Walker non riconosce shape del payload | Update `mergeFromParsedJspb` con nuovi path |
| `accumulator` cresce regolarmente | TUTTO OK, fix riuscito | Niente da fare |

Il log mostra anche se vediamo JSPB con 0 business estratti:
```
[GhostMap state-watcher] JSPB fetch with 0 businesses: <url> (<size>B)
```
Quei URL vanno indagati — probabilmente endpoint con shape diverso dal classico walker.

---

## Linee guida per il prossimo agent

### NON fare

- ❌ NON scrivere altro codice di intercept prima del log diagnostico del prossimo test. Ogni fix random aggiunge complessità senza evidence.
- ❌ NON rimuovere/refattorizzare l'auto-reload o il sentinel per-path — è già giusto, ci abbiamo lavorato.
- ❌ NON cambiare il run_at via `document_idle` — stiamo a `document_start` di proposito (commit `b622fc2`).
- ❌ NON pushare a main senza chiedere all'utente, anche se la rule permission è attiva — ha esplicitamente confermato push diretti, ma per modifiche grosse meglio confermare.

### DA fare

- ✅ Leggi il log console dell'utente prima di toccare codice
- ✅ Se serve un nuovo intercept (SSE/WS), aggiungi diagnostica counter analoga a `__gmpInterceptStats`
- ✅ Mantieni il pattern try/catch ovunque nell'interceptor — non DOBBIAMO mai rompere Maps
- ✅ Mantieni il pattern `__gmp<X>Intercepted` per idempotenza
- ✅ Se trovi un endpoint Maps con shape JSPB diverso, aggiungi il path al `mergeFromParsedJspb` walker (ma documenta la struttura nel doc-comment del file)
- ✅ Italiano nelle risposte all'utente, code/identifier in inglese (vedi memoria)

### Se dopo il prossimo test si vede "fetch=0 xhr=0" in scroll

Aggiungere intercept di `EventSource`:

```js
// In installNetworkInterceptor, dopo il blocco XHR
try {
    const OrigEventSource = window.EventSource;
    if (typeof OrigEventSource === 'function') {
        window.EventSource = function gmpEventSource(url, opts) {
            const es = new OrigEventSource(url, opts);
            try {
                stats.sseSeen = (stats.sseSeen || 0) + 1;
                es.addEventListener('message', (event) => {
                    try {
                        if (typeof event.data === 'string' && event.data.startsWith(")]}'")) {
                            stats.sseJspb = (stats.sseJspb || 0) + 1;
                            mergeFromResponseText(event.data);
                        }
                    } catch { /* ignore */ }
                });
            } catch { /* ignore */ }
            return es;
        };
        // Preserve prototype + statics
        Object.setPrototypeOf(window.EventSource, OrigEventSource);
        window.EventSource.prototype = OrigEventSource.prototype;
    }
} catch { /* ignore */ }
```

### Se sembra protobuf binary (non JSPB)

Verifica con DevTools: Network panel → Response Headers `Content-Type`. Se è `application/x-protobuf` o `application/grpc-web`:
- Aggiungere parsing protobuf — complicato, richiede schema o approccio "best-effort" che cerca pattern tipici nei bytes
- Alternativa: trovare l'endpoint specifico e proporre un upgrade tramite Google Maps API (richiede API key — non ideale)

### Endpoint Maps noti (potenzialmente utili)

Da memoria di test precedenti:
- `https://www.google.com/maps/preview/place?...` → place detail
- `https://www.google.com/maps/preview/locallist?...` → list results
- `https://www.google.com/maps/rpc/listentitiesbyarea?...` → search via area
- `https://www.google.com/_/MapsLocationServiceLightUi/data/...` → light UI data
- `https://maps.googleapis.com/maps/api/place/...` → API endpoint (richiede key)

**NON confermati per scroll-pagination**. Verificare con Network panel.

---

## Numeri di riferimento utili

- `APP_INITIALIZATION_STATE` size:
  - Bare `/maps` homepage: ~32 KB (no JSPB)
  - `/maps/search/<q>`: ~890 KB (con JSPB)
  - `/maps/place/<x>`: ~324 KB (single-place JSPB)
- Auto-reload threshold: 100 KB (sotto = anemic, reload)
- ACCUMULATOR_CAP: 5000 business per sessione
- POLL_INTERVAL_MS: 4000 ms
- MAX_POLL_MS: 5 minuti (poll si auto-stop)

---

## Domande aperte (a rispondere durante prossimo test)

1. Quale URL/endpoint Maps usa per la paginazione scroll?
2. È fetch/XHR/EventSource/WebSocket?
3. Il body è text-XSSI-prefixed JSON o protobuf binary?
4. Le response sono complete in `clone().text()` o streaming chunked?
5. Maps Service Worker intermedia? Se sì, il wrapper a `window.fetch` lo cattura comunque?

---

## Riferimenti rapidi

- README sezione architettura: [README.md#r-state-full-zero-tab-field-extraction-2026-05-05](../README.md#r-state-full-zero-tab-field-extraction-2026-05-05)
- README sezione SCROLL: [README.md#r-state-scroll-network-interception-2026-05-06](../README.md#r-state-scroll-network-interception-2026-05-06)
- Catalogo campi JSPB: [docs/MAPS_STATE_FIELD_CATALOG.md](MAPS_STATE_FIELD_CATALOG.md)
- File principale: [content/gmb/maps-state-watcher.js](../content/gmb/maps-state-watcher.js)

---

## Ultimo stato repo

```
3c7d8bc fix(state): drop URL pre-filter + decode arraybuffer XHRs + diag    ← NON ancora testato
b622fc2 fix(state): document_start + per-path sentinel + SPA-nav re-eval    ← Testato, parziale
6295f86 docs: README v9.7 — R-STATE-SCROLL + phone counter in hero card
c7fe776 feat(ui): phone counter alongside emails + websites in hero card
cd1065c feat(state): scroll-capture via XHR/fetch network interceptor      ← Versione 1 interceptor
```

Tutti pushati su `origin/main`.

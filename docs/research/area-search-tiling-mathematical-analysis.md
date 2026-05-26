# Evidence Brief — Area Search Tiling: Analisi Matematica dello Sforamento

**Data**: 2026-05-26 · **Ricercatore**: nw-researcher (Nova) · **Working dir**: `ghost_map_pro Final 7dic JS_PIVA` · **HEAD**: `8bfef01` (`main`) · **Confidenza**: High

> **Domanda falsificabile**: Dato `radius_km = 10`, l'algoritmo di tiling `generateGrid` produce sub-aree i cui bordi rimangono entro 10 km dal centro originale, oppure le sub-aree sforano?

---

## Nota preliminare sul puntatore di linea

Il prompt cita `background/area-search.js:2417` come definizione di `generateGrid`. **Code is truth**: la riga 2417 contiene il commento di blocco `LAYER 4: MULTI-SIGNAL COMPLETION DETECTION` (parte di `CompletionDetector`, non grid). La funzione `generateGrid` reale è definita a **`background/area-search.js:3106`**, verificabile con:

```
grep -n "^function generateGrid" background/area-search.js
# 3106:function generateGrid(lat, lon, radiusKm, spacingKm) {
```

Il riferimento `:2417` nei superprompt e nell'handoff (`docs/HANDOFF_AREA_SEARCH_DEEP_DIVE.md:127`, `docs/SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md:52`) è **stale**: la funzione è stata spostata in un commit successivo all'origine di quei documenti. L'analisi che segue lavora sulla riga reale `:3106`.

---

## §1. Call-graph statica del tiling

### 1.1 Chi chiama `generateGrid`

Unica invocazione runtime:

| Sito | File:line | Chiamata |
|---|---|---|
| `startTurboV3` | `background/area-search.js:883` | `generateGrid(coords.lat, coords.lon, radiusKm, spacingKm)` |

Verifica:

```
grep -n "generateGrid(" background/area-search.js
# 883:    const points = generateGrid(coords.lat, coords.lon, radiusKm, spacingKm);
# 3106:function generateGrid(lat, lon, radiusKm, spacingKm) {
```

`tests/verify_grid_logic.js:34` ridichiara una versione **diversa** (ring-based con jitter), ma è isolata nel test file — non importa il codice runtime. Quel test **non valida l'algoritmo attivo** (vedi §2.3).

### 1.2 Come `spacingKm` è derivato

Catena di derivazione (`area-search.js`):

| Step | File:line | Codice |
|---|---|---|
| Default UI | `:777` | `const spacingKm = config.spacingKm || 10;` |
| Hard floor (security) | `:780-782` | `else if (spacingKm < SECURITY_LIMITS.MIN_SPACING_KM) { errors.push(...) }` |
| `MIN_SPACING_KM` | `:214` | `MIN_SPACING_KM: 5` |
| Estimator | `:797` | `const safeSpacing = Math.max(spacingKm, SECURITY_LIMITS.MIN_SPACING_KM);` |
| Returned spacing | `:835` | `spacingKm: Math.max(spacingKm, SECURITY_LIMITS.MIN_SPACING_KM)` |
| **Second floor (silent)** | `:3114` | `const optimalSpacing = Math.max(spacingKm, GRID_OPTIMIZER.MIN_OPTIMAL_SPACING);` |
| `MIN_OPTIMAL_SPACING` | `:233` | `MIN_OPTIMAL_SPACING: 6.9 // 4 * √3 ≈ 6.9km` |

**Off-by-spec confermato**: la validation accetta `spacingKm = 5` come legale, ma `generateGrid` lo solleva silenziosamente a `6.9` — divergenza già osservata in `docs/area-search-deep-dive.html:461`.

Per la domanda di ricerca (`radius_km = 10` UI), il caso operativo dominante è `spacingKm = 10` (default UI a `:777`), con scenario di confine `spacingKm = 5 → optimalSpacing = 6.9`.

### 1.3 Come il risultato viene consumato

Da `area-search.js:886-897`:

```js
points.forEach(point => {
    keywords.forEach(keyword => {
        searches.push({
            url: `https://www.google.com/maps/search/${encodeURIComponent(keyword)}/@${point.lat.toFixed(6)},${point.lon.toFixed(6)},14z`,
            ...
        });
    });
});
```

**Punti chiave**:

- Ogni `point` diventa un'URL Google Maps al **zoom level fisso `14z`** (`:891`).
- Il *sub-radius* di ogni tile **non è esplicito**: viene assunto pari a `GOOGLE_EFFECTIVE_RADIUS_KM = 4` km (`:231`), cioè il raggio in cui Maps restituisce risultati per una ricerca a quel zoom.
- `lib/geo-grid.js:22` (modulo non importato, *dead code*) dichiara `ZOOM_COVERAGE[14] = 3` km come *half-extent visibile*, valore coerente come ordine di grandezza con il `4` adottato in runtime.

---

## §2. Pseudocode estratto da codice reale (`:3106-3142`)

### 2.1 Trascrizione 1:1 con annotazioni *intent vs behavior*

```js
function generateGrid(lat, lon, radiusKm, spacingKm) {
    // INTENT: "OPTIMAL HEXAGONAL GRID - Reduces overlapping searches"
    // INTENT: "Uses hex packing for ~75% reduction"
    // BEHAVIOR: vedi §3 — è hex-pack su un piano tangente equirettangolare
    //           bound da un quadrato [-r, +r] × [-r, +r], con filtro circolare
    //           SUL SOLO CENTRO del tile (px² + y² ≤ r²).

    const optimalSpacing = Math.max(spacingKm, GRID_OPTIMIZER.MIN_OPTIMAL_SPACING);
    //   ^^ SILENT FLOOR a 6.9 km. (§1.2 — off-by-spec vs validation a 5.0)

    const rowHeight = optimalSpacing * Math.sqrt(3) / 2;
    //   ^^ Distanza verticale tra righe in pack esagonale. CORRETTO per hex-pack.
    const points = [];

    for (let y = -radiusKm; y <= radiusKm; y += rowHeight) {
        const rowIndex = Math.round(y / rowHeight);
        const xOffset = (rowIndex % 2) * (optimalSpacing / 2);
        //   ^^ ATTENZIONE: in JS, (-1 % 2) === -1, NON 1. Per righe a rowIndex
        //      negativo dispari, xOffset = -optimalSpacing/2, non +optimalSpacing/2.
        //      Effetto: la griglia non è perfettamente simmetrica rispetto a y=0,
        //      ma resta valida come hex-pack (lo shift A/B alterna comunque).

        for (let x = -radiusKm; x <= radiusKm; x += optimalSpacing) {
            const px = x + xOffset;

            // INTENT: "Only include points within circle"
            // BEHAVIOR: il check è SUL CENTRO del tile, NON sul bordo.
            //           Un tile col centro a 9.9 km dall'origine passa il filtro,
            //           anche se la sua copertura effettiva si estende a 9.9 + 4 km.
            if (px * px + y * y <= radiusKm * radiusKm) {
                const point = destPoint(lat, lon,
                    Math.atan2(px, y) * 180 / Math.PI,
                    //   ^^ atan2(px, y), NON atan2(y, x) standard. Convenzione:
                    //      bearing 0° = nord = +y. CORRETTO per convenzione geo.
                    Math.sqrt(px * px + y * y)
                );
                points.push(point);
            }
        }
    }

    // Logging line — la "formula vecchia" è π·(r/s)² (square-grid in cerchio),
    // citata a scopo informativo.
    const oldEstimate = Math.floor(Math.PI * Math.pow(radiusKm / spacingKm, 2));
    console.log(`[GRID_OPTIMIZER] Generated ${points.length} hex-packed points ...`);

    return HumanBehavior.shuffle(points);
    //   ^^ Lo shuffle è anti-detection (l.96-103), non altera la geometria.
}
```

### 2.2 Identificazione tipologia

**Hex pack** confermato — prova:

- `rowHeight = spacing · √3 / 2` (`:3115`) → spaziatura verticale canonica di un esagonale.
- `xOffset = (rowIndex % 2) · (spacing/2)` (`:3121`) → shift A/B alternato delle righe (B-row offset di mezzo spacing).
- Bound geometrico: quadrato in coordinate tangenti km × filtro disco (`:3119`, `:3123`, `:3127`).

### 2.3 Shadow module `lib/geo-grid.js` — divergenza dichiarato vs attivo

| Aspetto | Attivo (`area-search.js:3106`) | Dichiarato/legacy (`lib/geo-grid.js`) |
|---|---|---|
| Stato | importato e chiamato (`:883`) | nessun importer (vedi `docs/architecture.html:1272`, `ArchitetturaRecap/.../background_layer_analysis.md`) |
| Algoritmo | hex pack su quadrato, filtro disco | (separato — non rilevante per behavior runtime) |
| Distanza | `destPoint` con `R = 6371` (`:3145`) | `EARTH_RADIUS_KM = 6371` (`lib/geo-grid.js:11`) |
| Conseguenza | governa il comportamento di Area Search | folklore architettonico — NON validato |

**`tests/verify_grid_logic.js` è anch'esso shadow**: ridefinisce `generateGrid` come algoritmo a *ring concentrici con jitter* (`:38-55`), che è una versione *storica* completamente diversa. Il test passa, ma non sta testando il codice runtime. Questo è un *false-positive test* in stile classico.

---

## §3. Modello matematico

### 3.1 Sistema di coordinate

L'algoritmo opera in un **piano tangente locale equirettangolare** centrato su `(lat, lon)`, dove `(x, y)` sono già in km. Non c'è alcuna proiezione esplicita prima di `destPoint`: le coordinate `(px, y)` vengono passate a `destPoint` come `(bearing, distance)`, dove il bearing è `atan2(px, y) · 180/π` e la distanza è `√(px² + y²)`. La geometria è quindi *generata* in tangent-plane e *materializzata* in lat/lon via destination-point geodetico (`:3144-3155`, formula great-circle con `R = 6371` km).

A latitudine 44.65° (Modena), la distorsione cosθ è ~0.71 in longitudine, ma poiché `destPoint` parte da bearing+distance, **questa distorsione è gestita correttamente** nel mapping finale. L'errore sub-km è trascurabile per `r ≤ 10`.

### 3.2 Set dei centri generati

Sia `s = optimalSpacing`, `h = s·√3/2`, `r = radiusKm`.

```
Centers(r, s) = {
    (px, y) : y = k·h, k ∈ ℤ, |y| ≤ r,
              px = i·s + (k mod 2)·(s/2), i ∈ ℤ, |x = i·s| ≤ r,
              px² + y² ≤ r²
}
```

**Caveat JS** (`:3121`): `(k mod 2)` in JavaScript per k=-1 vale -1, non 1. Quindi per k dispari negativo, `xOffset = -s/2` (B-row con shift a sinistra), per k dispari positivo `xOffset = +s/2`. Rimane un valido hex-pack ma con asimmetria nord/sud nelle B-row.

### 3.3 Numero atteso di tile (limite per r grandi)

Per `r ≫ s`, densità hex = `1/(s·h) = 2/(s²·√3)`, quindi:

```
N(r, s) ≈ π · r² · 2 / (s² · √3) = (2π/√3) · (r/s)²  ≈ 3.628 · (r/s)²
```

Confronto con il log line `:3138`: `oldEstimate = π · (r/s)² ≈ 3.142 · (r/s)²`. La "vecchia formula" sottostima del ~13% rispetto al vero conteggio hex. Per `r/s = 1` (caso 10/10), entrambe danno O(1), quindi il "logging" `~3` è qualitativamente OK ma quantitativamente la vera conta dipende dai dettagli di parità della parità del bounding (vedi §4).

### 3.4 Raggio effettivo per tile

Nel codice **non c'è una variabile esplicita `tile_radius`**. La copertura di ciascun tile è implicitamente definita da:

1. **Lo zoom URL** `14z` (`:891`) → finestra di rendering Maps;
2. **L'assunzione GRID_OPTIMIZER** `GOOGLE_EFFECTIVE_RADIUS_KM = 4` km (`:231`) → raggio empirico in cui Maps emette risultati a quel zoom.

Per coerenza di hex-pack, il raggio inscritto in un esagono di spacing `s` è `s/√3 ≈ 0.577·s`, il raggio circoscritto è `s/√3 · 2/√3 = 2s/3` (no, è semplicemente `s/√3 · 2 ≈ 1.155·s/2 = s·0.577` per inscritto). La logica hardcoded MIN_OPTIMAL_SPACING=6.9 = 4·√3 (`:233`) rivela che gli autori hanno scelto `s = effective_radius · √3` come *invariante di copertura* (i cerchi di raggio 4 km centrati sui vertici hex-pack tiling con spacing 6.9 *appena* si toccano sui bordi).

**Conseguenza diretta**: per `s > 6.9`, l'invariante è **rotto** — esistono **buchi di copertura** interni alla griglia (gap interni). Per la domanda di sforamento, però, ciò che conta è il bordo *esterno* del tile più periferico.

### 3.5 Distanza max centro-bordo

```
d_max_center = max distanza dell'origine dai centri ammessi
            = max √(px² + y²) tale che px² + y² ≤ r²
            ≤ r (tautologia, per costruzione)
```

ma in pratica, per `r/s` piccolo, il **massimo effettivo** è strettamente minore di `r`: solo i centri della griglia tangente che cadono dentro il disco sono accettati, e generalmente cadono a distanze 0.85·r – 0.95·r. Vedi §4 per il numero esatto a r=10.

```
d_max_edge = d_max_center + tile_radius_effective
```

con `tile_radius_effective ≈ 4 km` (assunzione runtime, `:231`) oppure `tile_radius_effective ≈ s/√3 ≈ 5.77 km` (raggio inscritto hex a s=10, copertura geometrica completa per non lasciare buchi).

---

## §4. Simulazione numerica rigorosa — r = 10 km

### 4.1 Input fissati

- `lat = 44.6478, lon = 10.9254` (Modena, coerente con commit `3ad152a` "pizzerie/Modena")
- `radius_km = 10`
- Caso A (UI default, `config.spacingKm = 10`, `area-search.js:777`): `optimalSpacing = max(10, 6.9) = 10`
- Caso B (minimum legale UI, `config.spacingKm = 5`): `optimalSpacing = max(5, 6.9) = 6.9`

### 4.2 Caso A — `s = 10`, `h = 10·√3/2 = 8.6602540`

**Iterazione `y`** (loop `for y = -10; y <= 10; y += 8.6603`):

| y (km) | k = round(y/h) | k mod 2 (JS) | xOffset | x candidati | px candidati | filtro px²+y² ≤ 100 |
|---:|---:|---:|---:|---|---|---|
| -10.0000 | -1 | -1 | -5 | {-10, 0, 10} | {-15, -5, 5} | 325, 125, 125 → **0 IN** |
| -1.3397 | 0 | 0 | 0 | {-10, 0, 10} | {-10, 0, 10} | 101.79, 1.79, 101.79 → **1 IN: (0, -1.34)** |
| +7.3205 | 1 | 1 | +5 | {-10, 0, 10} | {-5, 5, 15} | 78.59, 78.59, 278.59 → **2 IN: (-5, 7.32) e (5, 7.32)** |

(y successivo = 15.9808 > 10 → loop terminates.)

**Totale grid centers ammessi: 3.**

Nota: l'origine `(0, 0)` **non viene emessa** — il loop `y` parte da -10 con step 8.66 e salta sopra 0. Quindi la ricerca per `radius=10, spacing=10` **non cerca al centro di Modena**.

### 4.3 Caso A — distanze e bearing dei centri ammessi (tangent-plane → geodetico)

| # | (px, y) km | dist = √(px²+y²) | bearing = atan2(px, y) | Haversine check |
|---:|---|---:|---:|---:|
| 1 | (0, -1.3397) | **1.3397 km** | 180.0° (S) | 1.340 (Haversine ≈ tangent per d≪R) |
| 2 | (-5, 7.3205) | **8.8654 km** | -34.34° (NNW = 325.66°) | 8.866 |
| 3 | (+5, 7.3205) | **8.8654 km** | +34.34° (NNE) | 8.866 |

**`d_max_center = 8.8654 km`** (per `r=10, s=10`).

### 4.4 Caso A — bordo esterno

Due metriche di `tile_radius_effective`:

| Assunzione | `tile_radius` | `d_max_edge = 8.8654 + tile_radius` | Sforamento vs r=10 |
|---|---:|---:|---:|
| **Declared runtime** (`GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM`, `:231`) | 4.000 km | 12.865 km | **+2.865 km** (+28.7%) |
| **Hex inscribed** (`s/√3`, copertura geometrica completa) | 5.774 km | 14.640 km | **+4.640 km** (+46.4%) |
| **Hex circumscribed** (`s/√3 · 1.155` ≈ 2s/(√3·√3), worst-case corner) | 6.667 km | 15.532 km | +5.532 km |
| Half-extent z14 visibile (`lib/geo-grid.js:22`) | 3.000 km | 11.865 km | **+1.865 km** (+18.7%) |

**Tutte e quattro le interpretazioni della "copertura effettiva del tile" producono sforamento.** Nessuna delle stime produce `d_max_edge ≤ 10`.

### 4.5 Caso B — `s = 6.9`, `h = 6.9·√3/2 = 5.97506`

**Iterazione `y`**:

y ∈ {-10.000, -4.025, +1.950, +7.925} (next 13.90 > 10, stop). 4 righe.

| y | k = round(y/h) | xOffset | x ∈ {-10, -3.1, 3.8, ..., 10} step 6.9 → {-10, -3.1, 3.8, 10}* | filtro |
|---:|---:|---:|---|---|
| -10.000 | -2 | 0 | px∈{-10,-3.1,3.8,10} | 200,109.6,114.4,200 → **0 IN** |
| -4.025 | -1 | -3.45 | px∈{-13.45,-6.55,0.35,6.45} | 197.2,59.1,16.3,57.8 → **3 IN** |
| +1.950 | 0 | 0 | px∈{-10,-3.1,3.8,10} | 103.8,13.4,18.2,103.8 → **2 IN** |
| +7.925 | 1 | +3.45 | px∈{-6.55,0.35,7.25,13.45} | 105.7,62.9,115.4,243 → **1 IN** |

(*) la lista `x ∈ {-10, -3.1, 3.8, 10}` viene da `for x=-10; x<=10; x+=6.9`: x = -10, -3.1, +3.8, +10.7. Il valore 10.7 > 10 quindi loop esce. Lista corretta: {-10, -3.1, 3.8}. Ho incluso 10 sopra per refuso — ricalcolo:

| y | k | xOffset | x candidati ({-10,-3.1,+3.8}) | px candidati | px²+y² | IN? |
|---:|---:|---:|---|---|---|---|
| -10.000 | -2 | 0 | {-10,-3.1,+3.8} | {-10,-3.1,+3.8} | 200, 109.6, 114.4 | 0 IN |
| -4.025 | -1 | -3.45 | {-10,-3.1,+3.8} | {-13.45,-6.55,+0.35} | 197.2, 59.1, 16.3 | **2 IN**: (-6.55,-4.025) d=7.69, (0.35,-4.025) d=4.04 |
| +1.950 | 0 | 0 | {-10,-3.1,+3.8} | {-10,-3.1,+3.8} | 103.8, 13.4, 18.2 | **2 IN**: (-3.1,1.95) d=3.66, (3.8,1.95) d=4.27 |
| +7.925 | 1 | +3.45 | {-10,-3.1,+3.8} | {-6.55,+0.35,+7.25} | 105.7, 62.9, 115.4 | **1 IN**: (0.35,7.925) d=7.93 |

**Totale: 5 centri.** `d_max_center = 7.93 km`.

Bordo esterno (declared runtime 4 km): `7.93 + 4 = 11.93 km` → sforamento **+1.93 km** (+19.3%).

### 4.6 Tabella riassuntiva sforamento per r = 10

| Scenario | `spacingKm` UI | `optimalSpacing` | # centri | `d_max_center` | `d_max_edge` (tile=4 km) | Sforamento |
|---|---:|---:|---:|---:|---:|---:|
| A (default UI) | 10 | 10.0 | 3 | 8.865 km | **12.865 km** | **+2.865 km** |
| B (UI minimo legale) | 5 | 6.9 (silently raised) | 5 | 7.930 km | **11.930 km** | **+1.930 km** |

In entrambi gli scenari operativi realmente raggiungibili da UI, il bordo esterno del tile più periferico supera la soglia di 10 km richiesta dall'utente.

### 4.7 Riproducibilità

Lo script verificatore non è stato eseguito (vincolo: solo lettura + creazione brief). I numeri sopra sono ottenuti dalla **trascrizione analitica** del codice a `:3106-3142`. Riproducibilità via:

```js
// Salva come /tmp/reproduce-grid.mjs e: node /tmp/reproduce-grid.mjs
const r = 10, s = 10;
const h = s * Math.sqrt(3) / 2;
const pts = [];
for (let y = -r; y <= r; y += h) {
    const k = Math.round(y/h);
    const xOff = (k % 2) * (s/2);
    for (let x = -r; x <= r; x += s) {
        const px = x + xOff;
        if (px*px + y*y <= r*r) pts.push({ px, y, dist: Math.sqrt(px*px+y*y) });
    }
}
console.log(pts, 'd_max =', Math.max(...pts.map(p=>p.dist)));
// expected: 3 points, d_max ≈ 8.8654
```

---

## §5. Confronto comportamento vs intento

| Aspetto | Intento dichiarato | Comportamento misurato |
|---|---|---|
| **Filtro del bordo** | "Only include points within circle" (`:3126` commento) | Filtra il **centro** del tile, non il **bordo**. Un tile col centro a `r - ε` ha copertura che si estende a `r - ε + tile_radius` ≫ r. |
| **`MIN_OPTIMAL_SPACING = 6.9`** | "4 · √3 ≈ 6.9 km" (`:233`) — invariante "no gap interno" per `tile_radius = 4` | Garantisce solo che i *cerchi di copertura interni* si tocchino. Non vincola il *cerchio esterno* della griglia. |
| **`MIN_SPACING_KM = 5`** in validation (`:214, :780, :835`) | Anti grid-explosion | Crea **silent override** con `MIN_OPTIMAL_SPACING = 6.9` in `generateGrid:3114`. L'utente riceve 6.9 km senza warning. Già notato in `docs/area-search-deep-dive.html:1116`. |
| **URL zoom `14z` fisso** (`:891`) | Coverage per-tile costante | Disaccoppia spacing da effective-radius del tile: l'utente può aumentare lo spacing senza che il tile-radius scali, aprendo buchi *interni* (per s>6.9) e amplificando overflow *esterno*. |
| **Commit history** | Nessun commit identificato che impone l'invariante "edge ≤ r" | `git log --oneline -- background/area-search.js` mostra commit recenti su email-extractor/obs/area-search reconcile, ma nessuno tocca il filtro `:3127` per usare `(d + tile_radius)² ≤ r²`. |

**Discrepanza confermata, magnitude misurata**: il commento `:3126` afferma "within circle" ma l'implementazione vincola solo il centro, lasciando lo sforamento del bordo libero a `d_max_center + tile_radius`. Per `r=10`, lo sforamento misurato è **+1.9…+2.9 km** secondo l'interpretazione di `tile_radius` e lo `spacingKm` UI.

---

## §6. Conclusione falsificabile

**CONFIRMED OVERFLOW.**

Per `radius_km = 10` con lo `spacingKm` di default UI (= 10, dopo silent floor a 6.9 → 10 perché 10 > 6.9), `generateGrid` (`background/area-search.js:3106`) emette **3 centri** a distanze {1.34, 8.87, 8.87} km dall'origine. Il centro più periferico è a **8.865 km**. Assunto un raggio effettivo per-tile di 4 km (valore dichiarato runtime, `GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM`, `area-search.js:231`), il bordo esterno della copertura raggiunge **12.865 km dal centro Modena**, **sforando di +2.865 km** (≈ +28.7%) rispetto al vincolo utente di 10 km (rif. §4.3-4.4).

Anche nel caso più conservativo (`tile_radius = 3 km`, half-extent visibile z14 da `lib/geo-grid.js:22`), lo sforamento resta **+1.865 km** (§4.4).

Per `spacingKm = 5` (minimo UI, silent-raised a 6.9 da `:3114`), lo sforamento è **+1.93 km** con `tile_radius = 4` (§4.5).

**Il filtro `:3127` (`px² + y² ≤ radiusKm²`) vincola il centro del tile, non il bordo. Questa è la causa diretta dello sforamento.**

---

## §7. Raccomandazioni (overflow confermato)

1. **Inner-bound del filtro**: sostituire il check `px² + y² ≤ r²` (`:3127`) con `√(px² + y²) + tile_radius_effective ≤ r`. Espone `tile_radius_effective` come parametro, derivato da `GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM` o calcolato da `optimalSpacing/√3`. Effetto collaterale: griglie più piccole — necessaria UI hint che dichiari "raggio effettivo ricerca = X km" così l'utente capisce il trade-off.

2. **Risolvere il silent floor**: spostare `MIN_OPTIMAL_SPACING` da `generateGrid:3114` a `validateAreaSearchConfig:780-782` (uniformare con `MIN_SPACING_KM`). Mostrare in UI il valore effettivo applicato. Già raccomandato in `docs/area-search-deep-dive.html:1134` — non implementato.

3. **Dead-code policy**: eliminare `lib/geo-grid.js` e correggere `tests/verify_grid_logic.js` perché testi la `generateGrid` *attiva* via import dinamico (oggi è un fork divergente che dà falsa fiducia).

---

---

## §8. Addendum di validazione (2026-05-26, post-peer-review)

**Validatore**: Claude Opus 4.7 (sessione utente). Tutti i `file:line` e i numeri di §4 sono stati ri-verificati indipendentemente. Riproduzione numerica eseguita via `node` (script §4.7). Risultati simulazione: match al millimetro con §4.2-4.5.

### 8.1 Correzione "default UI"

Il brief in §4.1 ha definito Caso A come `s = 10` citando `area-search.js:777` (`const spacingKm = config.spacingKm || 10`). Questo è il **fallback background** se il payload non include `spacingKm`. Il **default UI reale** è in [`ui/area-search-modal.js:85`](../../ui/area-search-modal.js#L85):

```html
<select id="areaSearchSpacing">
    <option value="5">5 km (Dense)</option>
    <option value="8" selected>8 km (Standard)</option>     <!-- ← default reale -->
    <option value="12">12 km (Fast)</option>
    <option value="15">15 km (Very Fast)</option>
</select>
```

Il valore `s = 10` **non è raggiungibile da UI**: lo scenario di §4.2 è teorico, non operativo. Lo scenario default reale è `s = 8`, mancante in §4.

### 8.2 Simulazione completa scenari UI realmente raggiungibili — r = 10 km

(tile_radius = 4 km, `GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM`, `:231`)

| UI option | `optimalSpacing` | #centri | `d_max_center` | `d_max_edge` | Δ vs r=10 | Verdetto |
|---|---:|---:|---:|---:|---:|---|
| **5 km (Dense)** | 6.9 | 5 | 7.934 | **11.934** | **+1.934 km (+19.3%)** | OVERFLOW |
| **8 km (Standard, DEFAULT)** | 8.0 | 4 | 7.132 | **11.132** | **+1.132 km (+11.3%)** | OVERFLOW |
| **12 km (Fast)** | 12.0 | **1** | 2.038 | 6.038 | **−3.962 km (−39.6%)** | UNDER-COVERAGE |
| **15 km (Very Fast)** | 15.0 | **1** | 5.826 | 9.826 | −0.174 km | UNDER-COVERAGE (marginale) |

Detail centri per Caso default (s=8):
```
[ { px: -2,  y: -3.072, dist: 3.666 },
  { px:  6,  y: -3.072, dist: 6.741 },
  { px: -6,  y:  3.856, dist: 7.132 },   ← worst
  { px:  2,  y:  3.856, dist: 4.344 } ]
```

### 8.3 Finding aggiuntivo — Bug speculare di under-coverage

Per `spacing ∈ {12, 15}`, `generateGrid` emette **un solo centro** in tutto il disco. Meccanismo:

- `rowHeight = spacing · √3/2`. Per `s = 12` → `h = 10.39 km > r = 10 km`. Il loop `y` ha solo 1-2 iterazioni utili.
- Combinato con `xOffset` e il filtro `px²+y² ≤ r²`, sopravvive un solo `(px, y)` ammesso.
- Per `s = 12`: l'unico centro è a `(2, +0.39)`, distanza 2.04 km dall'origine. Copertura effettiva: **~6 km di raggio** invece dei 10 km richiesti dall'utente.
- Per `s = 15`: unico centro a `(5, +2.99)`, distanza 5.83 km. Copertura effettiva: **~9.8 km**.

**Severità**: arguably **peggiore** dell'overflow. L'utente seleziona "12 km (Fast)" credendo di accelerare una ricerca su 10 km di raggio, ma il sistema cerca silenziosamente solo il ~36% dell'area attesa (s=12). Nessun warning UI.

**Verifica**: riproducibile via lo script §4.7 modificato con `s ∈ {12, 15}`. Verificato live in questa validazione, vedi report al chiamante.

### 8.4 Aggiornamento §6 — conclusione estesa

`CONFIRMED OVERFLOW` resta valido per `s ∈ {5, 8}` (le opzioni "Dense" e "Standard/default"). In aggiunta:

`CONFIRMED UNDER-COVERAGE` per `s ∈ {12, 15}` (le opzioni "Fast" e "Very Fast"): copertura effettiva ~6-9.8 km su radius richiesto di 10 km.

Per **tutti e quattro** gli scenari UI realmente selezionabili, il comportamento diverge dall'intento dichiarato ("Only include points within circle" + "radius_km come vincolo di ricerca"). La causa-radice è una: il filtro `:3127` non considera né il `tile_radius` (genera overflow) né la geometria minima del row spacing (genera under-coverage quando `h > r`).

### 8.5 Aggiornamento §7 — raccomandazioni estese

Aggiungere ai 3 punti di §7:

4. **Fail-fast su `rowHeight > radiusKm`**: in `generateGrid` o validation, se `optimalSpacing · √3/2 > radiusKm`, rifiutare o forzare `spacing` ad un valore che garantisca almeno una griglia 2x2. Bloccare a UI le opzioni s che producono <K centri per il `r` selezionato.

5. **Garanzia di copertura minima**: invariante `coverage_area / requested_area ≥ threshold` (es. 90%). Dove `coverage_area = unione dei dischi di raggio tile_radius centrati sui punti emessi ∩ disco r`. Misurabile via Monte Carlo.

6. **UI feedback in tempo reale**: il "Search Estimate" box ([`ui/area-search-modal.js:94`](../../ui/area-search-modal.js#L94)) deve mostrare *effective coverage radius* derivato dalla simulazione, non solo "Grid Points". L'utente deve vedere "stai cercando in ~6 km" se sceglie s=12 con r=10.

---

## Metadata

| | |
|---|---|
| **File primario analizzato** | `background/area-search.js` (HEAD: `8bfef01`) |
| **Linee chiave** | `:214`, `:230-239`, `:777-797`, `:835`, `:883-891`, `:3106-3142`, `:3144-3155` |
| **Materiali consultati (no-import)** | `lib/geo-grid.js:1-80`, `tests/verify_grid_logic.js`, `docs/HANDOFF_AREA_SEARCH_DEEP_DIVE.md`, `docs/SUPERPROMPT_AREA_SEARCH_DEEP_DIVE.md`, `docs/area-search-deep-dive.html` |
| **Verifiche grep eseguite** | `^function generateGrid`, `generateGrid(`, `MIN_OPTIMAL_SPACING`, `GRID_OPTIMIZER`, `MIN_SPACING_KM`, `spacingKm` |
| **Simulazione numerica** | analitica (trascrizione codice → aritmetica esatta). Script di riproduzione in §4.7. |
| **Codice modificato** | Nessuno (vincolo operativo). |
| **Output** | `docs/research/area-search-tiling-mathematical-analysis.md` |

# 06 · PoC Architecture — proof of concept dimostrabile in 2 settimane

PoC = "il sistema può davvero produrre uno snapshot strutturato + diff
periodico, con valore visibile?"

**Scope intenzionalmente ridotto**: una città (Milano), 5 categorie ATECO,
T₀ + T₁ a 7 giorni di distanza, dashboard dimostrativa.

**Goal**: convincere te (e potenziali partner/customer/investitori) che il
modello funziona, prima di spendere €25-50k in compliance + €5-8k in
bootstrap full-Italy.

---

## 1. Ambito del PoC (cosa SI fa, cosa NON)

### ✅ DENTRO il PoC

- **Snapshot T₀** di Milano (5 categorie: ristoranti, bar, palestre,
  parrucchieri, retail abbigliamento) ≈ 8.000-15.000 records stimati
- **Snapshot T₁** a 7 giorni di distanza
- **Diff engine** che produce eventi: `opened`, `closed`, `name_changed`,
  `category_changed`, `reappeared`
- **Storage Postgres + PostGIS** event-sourced
- **Dashboard Next.js + MapLibre** con choropleth densità per zona
- **Trend visualization** delta T₀ → T₁ (anche se 7gg sono pochi per trend
  significativi, il **mechanism** è dimostrato)

### ❌ FUORI dal PoC (rimandato a MVP)

- Full-Italy bootstrap
- OMI integration (richiede legal opinion)
- ATECO classifier ML (per ora mapping manuale 5 categorie)
- Authentication / billing / multi-tenant
- DPIA / privacy policy production-grade (per dev internal, basic ok)
- Zone OMI overlay
- Real estate price integration
- Long-tail comuni
- Refresh automation cloud
- Full-stack production deployment

### Assumption del PoC

- **Dati pubblici Maps**: scraping ricalibrato come "internal research, not
  redistributed publicly". GDPR + Maps ToS rischio basso a questa scala.
- **Single dev / solo te**: lavori 1 persona, 2 settimane focus.
- **Hardware**: Mac dev + 1 Hetzner VM (€5-10) per il Postgres se serve.

---

## 2. Stack tecnico minimal

```
┌──────────────────────┐
│ Ghost Map Pro        │  ← scraping (già esistente)
│ (browser extension)  │
└──────────┬───────────┘
           │ chrome.runtime.sendMessage
           │  action: 'sync_to_opportuni'
           ▼
┌──────────────────────┐
│ Cloudflare Worker    │  ← upload endpoint, batch ingest
│ (TypeScript)         │
└──────────┬───────────┘
           │ HTTPS POST
           ▼
┌──────────────────────┐
│ Postgres + PostGIS   │  ← event-sourced storage (Hetzner CX22 €4/mese
│ + TimescaleDB        │     o Supabase free tier)
└──────────┬───────────┘
           │ Hasura (auto GraphQL) or pg-rest
           ▼
┌──────────────────────┐
│ Next.js dashboard    │  ← MapLibre choropleth + tabelle delta
│ (Vercel free)        │
└──────────────────────┘
```

**Cost mensile PoC**:
- Hetzner CX22: €4 (oppure Supabase free tier: €0)
- Cloudflare Worker: €0 (free tier)
- Vercel: €0 (free tier)
- Domain: €1
- **Totale**: ~€5/mese durante PoC

---

## 3. Schema DB minimal

```sql
-- Geografia (caricata 1 volta da ISTAT)
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE comuni (
    istat_code    CHAR(6)  PRIMARY KEY,
    nome          TEXT,
    provincia     CHAR(3),
    regione       CHAR(2),
    geometry      GEOMETRY(MultiPolygon, 4326),
    popolazione   INT
);
CREATE INDEX comuni_geom_gix ON comuni USING GIST(geometry);

-- Stato corrente di ogni business (idempotente)
CREATE TABLE businesses_current (
    place_id      TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    google_url    TEXT,
    ateco_macro   TEXT,             -- nostra inferenza, 5 categorie nel PoC
    raw_category  TEXT,             -- categoria Maps come fornita
    address       TEXT,
    comune_istat  CHAR(6) REFERENCES comuni(istat_code),
    location      GEOMETRY(Point, 4326),
    rating        NUMERIC(2,1),
    reviews       INT,
    phone         TEXT,
    website       TEXT,
    first_seen_at TIMESTAMPTZ NOT NULL,
    last_seen_at  TIMESTAMPTZ NOT NULL,
    closed_at     TIMESTAMPTZ NULL  -- NULL = ancora attiva
);
CREATE INDEX bc_loc_gix ON businesses_current USING GIST(location);
CREATE INDEX bc_comune_macro ON businesses_current(comune_istat, ateco_macro);

-- Eventi (TimescaleDB hypertable)
CREATE TABLE business_events (
    event_at      TIMESTAMPTZ NOT NULL,
    place_id      TEXT NOT NULL,
    event_type    TEXT NOT NULL CHECK (event_type IN
        ('opened', 'closed', 'name_changed', 'category_changed', 'reappeared')),
    old_value     JSONB,
    new_value     JSONB,
    snapshot_id   TEXT NOT NULL,    -- es. "milano-2026-05-15"
    source        TEXT              -- es. "gmp_user_id_xyz"
);
SELECT create_hypertable('business_events', 'event_at');
CREATE INDEX be_place_evt ON business_events(place_id, event_at DESC);
CREATE INDEX be_snapshot ON business_events(snapshot_id);

-- Snapshot metadata
CREATE TABLE snapshots (
    id            TEXT PRIMARY KEY,            -- "milano-2026-05-15"
    started_at    TIMESTAMPTZ NOT NULL,
    completed_at  TIMESTAMPTZ NULL,
    region_query  TEXT NOT NULL,               -- "Milano"
    ateco_filter  TEXT[] NOT NULL,             -- es. ['56.10.11', ...]
    total_records INT,
    new_count     INT DEFAULT 0,
    closed_count  INT DEFAULT 0,
    changed_count INT DEFAULT 0
);
```

**Total schema**: 4 tabelle + 6 indici. ~50MB Postgres per 15k records
Milano + history.

---

## 4. Diff engine (TypeScript pseudocode)

```ts
// Eseguito al completamento di ogni snapshot run
async function processSnapshot(snapshotId: string, scraped: Business[]) {
    const seenPlaceIds = new Set<string>();
    const events: BusinessEvent[] = [];

    // ── Forward pass: nuovi + cambiati + riapparsi ──
    for (const biz of scraped) {
        seenPlaceIds.add(biz.placeId);
        const existing = await db.businesses_current.findByPlaceId(biz.placeId);

        if (!existing) {
            // NEW
            await db.businesses_current.insert({
                ...biz,
                first_seen_at: now,
                last_seen_at: now
            });
            events.push({
                event_at: now,
                place_id: biz.placeId,
                event_type: 'opened',
                new_value: biz.toJsonb(),
                snapshot_id: snapshotId
            });
        } else if (existing.closed_at) {
            // REAPPEARED
            await db.businesses_current.update(biz.placeId, {
                closed_at: null,
                last_seen_at: now,
                ...biz.diffs(existing)
            });
            events.push({ ..., event_type: 'reappeared',
                old_value: { closed_at: existing.closed_at },
                new_value: biz.toJsonb() });
        } else {
            // POTENTIAL CHANGES
            if (existing.name !== biz.name) {
                events.push({ ..., event_type: 'name_changed',
                    old_value: { name: existing.name },
                    new_value: { name: biz.name } });
            }
            if (existing.ateco_macro !== biz.ateco_macro) {
                events.push({ ..., event_type: 'category_changed', ... });
            }
            await db.businesses_current.update(biz.placeId, {
                last_seen_at: now,
                ...biz.diffs(existing)
            });
        }
    }

    // ── Closures: business attesi non visti più ──
    // CRITICAL: solo se la zona è stata "completamente coperta" dal
    // snapshot — altrimenti rischiamo falsi positivi.
    if (snapshot.coverage_complete) {
        const expected = await db.businesses_current.findInArea(
            snapshot.bbox,
            { last_seen_before: now - INTERVAL '14 days', closed: false }
        );
        for (const biz of expected) {
            if (!seenPlaceIds.has(biz.place_id)) {
                await db.businesses_current.update(biz.place_id, {
                    closed_at: now
                });
                events.push({ ..., event_type: 'closed',
                    old_value: biz.toJsonb(), new_value: null });
            }
        }
    }

    // Bulk insert events
    await db.business_events.insertMany(events);

    return {
        new: events.filter(e => e.event_type === 'opened').length,
        closed: events.filter(e => e.event_type === 'closed').length,
        changed: events.filter(e => e.event_type === 'name_changed'
                                  || e.event_type === 'category_changed').length
    };
}
```

**Failure mode handling**:
- **Hex Place ID instabile**: aggiungi secondary key fuzzy match `name +
  address + lat/lng tolerance 100m`. Se primary lookup fail, fallback a
  fuzzy lookup → se trova, treat come "ID changed", non come "new + closed".
- **Snapshot incompleto**: setta `coverage_complete=false` su snapshot, NON
  generare eventi `closed` per quel run.

---

## 5. Modifiche a Ghost Map Pro per il PoC

### 5.1 Nuovo handler `sync_to_opportuni`

In `background/index.js`, aggiungere case:

```js
case 'sync_to_opportuni': {
    const { businesses, snapshotId } = message.payload;
    if (!CONFIG.opportuni?.enabled) return { skipped: true };
    if (!await getUserConsent('opportuni-share')) return { skipped: true };

    // De-identify: drop email/phone/social, keep only place metadata
    const deidentified = businesses.map(b => ({
        place_id:     extractPlaceId(b.googleMapsUrl),
        name:         b.title,
        raw_category: b.category,
        address:      b.address,
        location:     b.location,
        rating:       b.rating,
        reviews:      b.reviews,
        google_url:   b.googleMapsUrl
    }));

    return await fetch(CONFIG.opportuni.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
                   'Authorization': `Bearer ${userToken}` },
        body: JSON.stringify({ snapshot_id: snapshotId, businesses: deidentified })
    }).then(r => r.json());
}
```

**Effort**: 1-2 giorni dev + UI consent banner.

### 5.2 UI sidepanel: snapshot scheduling

Aggiungi sezione nel sidepanel:
- Bottone "Crea snapshot per [città]"
- Selettore categorie (multi-select 5 macro)
- Status: "snapshot in progress... 234/15.000 places"
- Bottone "Sync to Opportuni" (opt-in)

**Effort**: 2-3 giorni dev.

### 5.3 Coverage tracker

GMP deve segnare quando un'area è stata "completamente coperta":
- Dopo aver completato tutti i grid points della query
- Dopo aver completato tutte le keywords ATECO
- Solo allora invia `coverage_complete: true` al backend

**Effort**: 1-2 giorni.

---

## 6. ATECO mapping minimal (5 categorie)

Nel PoC NON costruiamo classifier ML. Tabella di mapping manuale Maps
category → 5 macro ATECO:

```sql
CREATE TABLE ateco_mapping (
    raw_category  TEXT PRIMARY KEY,
    ateco_macro   TEXT NOT NULL,
    confidence    NUMERIC(3,2)  -- 0.00-1.00
);

INSERT INTO ateco_mapping VALUES
    ('Italian restaurant',     'ristorazione', 0.95),
    ('Pizza restaurant',       'ristorazione', 0.95),
    ('Restaurant',             'ristorazione', 0.85),
    ('Bar',                    'bar',          0.95),
    ('Cocktail bar',           'bar',          0.95),
    ('Cafe',                   'bar',          0.80),
    ('Gym',                    'palestra',     0.95),
    ('Fitness center',         'palestra',     0.95),
    ('Hair salon',             'parrucchiere', 0.95),
    ('Beauty salon',           'parrucchiere', 0.85),
    ('Clothing store',         'retail_abbigliamento', 0.90),
    ('Boutique',               'retail_abbigliamento', 0.85);
-- 50-100 entries totali per il PoC
```

Effort: 1 giorno per tabella iniziale + spot-check di records reali.

---

## 7. Dashboard PoC (Next.js)

### Pagine

1. **/** — Mappa Milano choropleth (densità ristoranti)
2. **/zone/[comune-id]** — Drill-down zona: lista business + delta
3. **/snapshot/[snapshot-id]** — Status + statistiche del run
4. **/diff/[old]/[new]** — Confronto T₀ vs T₁ con eventi

### Stack

```ts
// app/page.tsx
import Map from 'react-map-gl/maplibre';
import { Source, Layer } from 'react-map-gl/maplibre';

export default async function Home() {
    const tiles = await fetchTilesByCategory('ristorazione');
    return (
        <Map mapStyle="https://api.maptiler.com/maps/streets/style.json?key=FREE_KEY">
            <Source type="geojson" data={tiles}>
                <Layer
                    type="fill"
                    paint={{
                        'fill-color': ['interpolate', ['linear'], ['get', 'density'],
                            0, '#fff', 50, '#ff4444'],
                        'fill-opacity': 0.6
                    }}
                />
            </Source>
        </Map>
    );
}
```

**Effort**: 3-5 giorni dev + design.

---

## 8. Timeline PoC: 2 settimane

### Settimana 1: Data infrastructure

- **Giorno 1-2**: setup Postgres+PostGIS+TimescaleDB su Hetzner.
  Schema migrations. Cloudflare Worker upload endpoint.
- **Giorno 3-4**: ATECO mapping table + ETL ISTAT comuni boundaries.
- **Giorno 5**: GMP modifications: `sync_to_opportuni` action +
  consent UI.
- **Giorno 6-7**: GMP run snapshot Milano T₀ (5 categorie).
  Stimate 3-5 ore di scraping × 2 sessioni in parallelo (manuale).

### Settimana 2: Diff + dashboard

- **Giorno 8**: Diff engine implementation + unit tests.
- **Giorno 9-10**: Next.js dashboard skeleton + map view.
- **Giorno 11**: Re-run GMP snapshot Milano T₁ (a 7 giorni da T₀).
- **Giorno 12**: Run diff engine T₀ → T₁. Verify events generati.
- **Giorno 13**: Dashboard delta view + screenshots.
- **Giorno 14**: Demo video + writeup risultati.

---

## 9. Success criteria del PoC

Il PoC è SUCCESS se:

1. **T₀ snapshot completo**: 5.000-15.000 records Milano salvati con quality
   acceptable (>80% campi non-null per name, address, lat/lng, category).

2. **T₁ snapshot completo**: stessa scope, 7 giorni dopo.

3. **Diff produce eventi non triviali**: almeno 50-200 eventi totali
   detected. Anche se 7gg sono pochi, qualche apertura/chiusura/cambio
   è realistico in una città di 1.4M abitanti.

4. **Dashboard mostra**:
   - Mappa choropleth densità ristoranti
   - Tabella top zone con più aperture (anche se piccoli numeri)
   - Lista delta T₀ → T₁ ordinata per evento

5. **No crash**: pipeline robusta. Snapshot riproducibile.

6. **Time-to-data**: meno di 8 ore di setup post-codice scritto.

### Failure criteria (devo abbandonare il piano?)

- Throughput GMP <30% di quanto stimato → bootstrap Italia non fattibile
  con sole proxy residenziali, serve full Bright Data ($)
- Hex Place ID instabilità >10% in 7 giorni → schema diff non funziona,
  serve fuzzy matching molto più aggressivo
- Maps detection rate >80% nei primi 1000 places → Cloudflare Bot
  Management lock too tight, serve full residential proxy

---

## 10. Output del PoC = decision memo

Al termine del PoC, scrivi un memo di 2 pagine:

1. **Numbers**: T₀ count, T₁ count, eventi diff, throughput effettivo
2. **Quality**: % campi popolati, false positives "closed" detected
3. **Effort actual**: ore totali settimana 1 + 2
4. **Bottlenecks**: dove si è speso più tempo, dove ha rallentato GMP
5. **Decision**: 🟢 procedi MVP / 🟡 modifica scope / 🔴 abbandona
6. **Cost projection MVP** revised based on PoC learnings

Questo memo è IL deliverable: serve a TE per decidere se investire €25-50k
in compliance + €5-8k in bootstrap full-Italy.

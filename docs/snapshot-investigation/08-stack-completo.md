# 08 · Stack completo — sintesi tattica

Tutto quello che è emerso dai 7 documenti precedenti, organizzato per
**layer**, con cosa/perché/costo per componente e ruolo esatto di Ghost
Map Pro + codebase esistente.

---

## 0. Vista d'insieme (one-page)

```
                         ┌─────────────────────────┐
                         │   END USER (B2B)        │
                         │  consulenti / catene    │
                         │  retail / agenzie       │
                         └──────────┬──────────────┘
                                    │ HTTPS
                                    ▼
                  ┌────────────────────────────────────┐
                  │  FRONTEND  (Next.js + MapLibre)    │
                  │  Vercel hosted                     │ (€0)
                  └──────┬──────────────┬──────────────┘
                         │              │
                         │              │ Stripe
                         │              ▼
                         │   ┌──────────────────┐
                         │   │ AUTH+BILLING     │
                         │   │ Clerk + Stripe   │ (€0-25/mese)
                         │   └──────────────────┘
                         │
                         ▼ GraphQL
        ┌──────────────────────────────────────────────┐
        │  API LAYER (Hasura + Cloudflare Workers)     │
        │  - Queries: density, trends, business detail │
        │  - Mutations: erasure, custom scope          │ (€5-15/mese)
        │  - Webhooks: ingestion endpoint              │
        └─────┬────────────┬──────────────┬────────────┘
              │            │              │
              ▼            ▼              ▼
    ┌──────────────┐  ┌─────────┐  ┌──────────────────┐
    │  CORE DB     │  │ CACHE   │  │  AUDIT LOG       │
    │  Postgres 16 │  │ Upstash │  │  append-only     │
    │  + PostGIS   │  │ Redis   │  │  Postgres table  │
    │  + Timescale │  └─────────┘  └──────────────────┘
    │  Hetzner CX42│                      ▲
    └──────┬───────┘                      │
           │                              │ ogni write
           │ ◄────────── INGESTION ───────┘
           │
           ├────────► da GHOST MAP PRO (delta refresh continuo)
           │            via Cloudflare Worker /api/sync
           │
           ├────────► da gosom WORKER FARM (bootstrap o gap-fill)
           │            10 grid via Postgres queue
           │
           ├────────► da BRIGHT DATA MARKETPLACE (bootstrap T₀)
           │            CSV download + ETL pipeline
           │
           ├────────► da ISTAT SDMX (geo + demografia, annuale)
           │            cron weekly check
           │
           ├────────► da OMI Agenzia Entrate (€/m² zona, semestrale)
           │            manual download + ETL
           │
           └────────► da OSM Overpass (POI complement)
                        cron weekly sync (Italy.osm.pbf)
```

---

## 1. Data sources layer

### 1.1 Bright Data Marketplace — **Bootstrap T₀ (acquisto one-time)**

| Voce | Dettaglio |
|---|---|
| **Cosa** | Snapshot iniziale 1.5-3M business italiani con campi base (nome, address, lat/lng, category, rating, reviews, hours) |
| **Perché** | Self-scrape è 18-36 mesi single-user; €5-8k = 4 settimane sales + 1-2gg download |
| **Costo** | $5.000-8.000 una tantum + sample gratis 1k records pre-buy |
| **Ruolo GMP** | Nessuno — bypass completo |
| **Output** | CSV/JSON/Parquet con `place_id`, name, address, lat/lng, category, rating |
| **Integration** | ETL Python script → import in `businesses_current` con flag `lineage_source='bd_bootstrap'` |
| **Failure mode** | Coverage Italia <70% → fallback a gosom self-host per gap |
| **Fallback** | Outscraper API ($3/1k = $9k per 3M, more expensive) |

### 1.2 ISTAT SDMX — **Geografia + demografia (free)**

| Voce | Dettaglio |
|---|---|
| **Cosa** | Boundaries comuni (8.000 polygons), popolazione, demografia, ATECO statistics aggregati |
| **Perché** | Backbone della mappa (drill-down regione→provincia→comune); CC-BY 3.0 commercial OK |
| **Costo** | €0 |
| **Ruolo GMP** | Nessuno |
| **Endpoint** | `https://esploradati.istat.it/SDMXWS/rest/` |
| **Cadenza** | Annuale (popolazione), trimestrale (alcuni indicatori) |
| **Integration** | Python ETL: SHP boundaries → PostGIS via `ogr2ogr`; SDMX XML → tabella `comuni` |
| **Rate limit** | 5 query/min — caching aggressivo obbligatorio |

### 1.3 OMI quotazioni — **Prezzi €/m² (free, license ambigua)**

| Voce | Dettaglio |
|---|---|
| **Cosa** | Quotazioni semestrali €/m² per zona OMI sub-comune (residenziale, commerciale, uffici, box) |
| **Perché** | Cross-correlation business density × prezzo immobiliare = differenziatore vs Atoka |
| **Costo** | €0 + €4-8k legal opinion preventivo |
| **Ruolo GMP** | Nessuno |
| **Status legale** | 🔴 **Bandiera rossa**. Aspetta legal opinion prima di integrare |
| **Cadenza** | Semestrale (1° e 2° semestre) |
| **Format** | CSV (quotazioni) + KML (zone polygons) |
| **Integration** | Manual download Entratel + Python parser → `prezzi_omi` + `zone_omi` tabelle |
| **Fallback** | Idealista API (paid, slower) o partnership Tecnocasa/CRIF |

### 1.4 OpenStreetMap Overpass — **POI complement (free, ODbL)**

| Voce | Dettaglio |
|---|---|
| **Cosa** | POI mondo open-source, Italy coverage variable per regione |
| **Perché** | Complement a Maps; alcune categorie (parchi, ATM, farmacie) meglio in OSM |
| **Costo** | €0 |
| **Ruolo GMP** | Nessuno |
| **License** | ODbL share-alike — TENERE come **layer separato**, non contaminare schema |
| **Integration** | Italy.osm.pbf da Geofabrik + osm2pgsql in tabella `poi_osm` separata |
| **Cadenza** | Settimanale |

### 1.5 Ghost Map Pro user contributions — **Delta refresh continuo**

| Voce | Dettaglio |
|---|---|
| **Cosa** | Snapshot geografici contribuiti dagli utenti free GMP (opt-in) |
| **Perché** | Coverage organica + IP residenziali multipli + zero cost |
| **Costo** | €0 (utenti scrapano da loro browser, costi loro) |
| **Ruolo GMP** | 🟢 **CRITICO** — questa è la value prop unica vs concorrenti |
| **Schema** | Drop email/phone/social, keep place_id + name + category + lat/lng |
| **Integration** | Cloudflare Worker `/api/sync` endpoint |
| **Limit** | Bias geografico (concentration in città grandi) |

### 1.6 gosom self-hosted — **Gap-fill + V2 bootstrap (opzionale)**

| Voce | Dettaglio |
|---|---|
| **Cosa** | Distributed Maps scraper Go-based con Postgres queue + K8s |
| **Perché** | Gap-fill di zone non coperte da utenti GMP; V2 fallback se BD diventa caro |
| **Costo** | €40-65/mese 5-10 macchine Hetzner + €100-300/mese proxy residenziali |
| **Ruolo GMP** | Nessuno (parallelo) |
| **Effort iniziale** | 3-7 giorni setup + fork per patch immediati |
| **Integration** | Workers scrivono direttamente in `businesses_current` via stesso Postgres |

---

## 2. Ingestion layer

### 2.1 Cloudflare Worker `/api/sync` — **Endpoint principale GMP**

| Voce | Dettaglio |
|---|---|
| **File** | `workers/sync/index.ts` (NEW, da scrivere) |
| **Stack** | Hono framework + Cloudflare Workers + Cloudflare R2 (per logs) |
| **Costo** | €0 free tier 100k req/giorno → €5/mese paid se serve scaling |
| **Auth** | Bearer token per utente GMP (ottenuto via Clerk auth flow) |
| **Schema validation** | Zod runtime check sul payload |
| **Rate limit** | 100 req/min per utente (Cloudflare native) |
| **Output** | INSERT/UPSERT in `businesses_current` con conflict resolution + event in `business_events` |
| **Integration GMP** | Modifica `background/index.js` per add `case 'sync_to_opportuni'` |

**Codice high-level**:

```ts
import { Hono } from 'hono';
import { Pool } from 'postgres';
import { z } from 'zod';

const app = new Hono();
const PayloadSchema = z.object({
    snapshot_id: z.string(),
    coverage_complete: z.boolean(),
    businesses: z.array(z.object({
        place_id: z.string(),
        name: z.string(),
        raw_category: z.string(),
        address: z.string().nullable(),
        location: z.object({ lat: z.number(), lng: z.number() }),
        rating: z.number().nullable(),
        reviews: z.number().nullable()
    }))
});

app.post('/api/sync', async (c) => {
    const auth = c.req.header('Authorization');
    const userId = await verifyClerkToken(auth);
    if (!userId) return c.json({ error: 'unauthorized' }, 401);

    const payload = PayloadSchema.parse(await c.req.json());
    const result = await processBatch(payload, userId);
    return c.json(result);
});
```

### 2.2 ETL pipelines — **GitHub Actions cron**

| Pipeline | File path | Cadenza | Input | Output |
|---|---|---|---|---|
| ISTAT comuni boundaries | `etl/istat-comuni.py` | Annual | ISTAT SHP | `comuni` table |
| ISTAT popolazione | `etl/istat-pop.py` | Annual | ISTAT SDMX | `comuni.popolazione` |
| OMI quotazioni | `etl/omi-prices.py` | Semestrale (manual) | OMI CSV | `prezzi_omi` table |
| OSM POI Italy | `etl/osm-pbf.sh` | Weekly | Italy.osm.pbf | `poi_osm` table |
| Bright Data delta | `etl/bd-snapshot.py` | One-time + monthly opzionale | BD CSV | `businesses_current` updates |

**Stack ETL**: Python 3.12 + psycopg3 + GeoPandas + ogr2ogr CLI.

### 2.3 Bootstrap one-time pipeline

```
Bright Data CSV (3M rows)
    │
    ▼
ETL Python (etl/bd-bootstrap.py):
    1. Parse CSV → records
    2. Geocode validation (lat/lng inside Italy bbox)
    3. ATECO mapping (manual table for V0, ML for V1.5)
    4. is_individual_business heuristic (lessical + ATECO patterns)
    5. Confidence score per record
    │
    ▼
Postgres `businesses_current` INSERT ON CONFLICT DO UPDATE
Postgres `business_events` INSERT ('opened', source='bd_bootstrap')
```

**Tempo**: 1-3 ore per 3M records su Hetzner CX42.

---

## 3. Storage layer

### 3.1 Postgres 16 + PostGIS 3.4 + TimescaleDB

**Hosting decisione**:

| Provider | Prezzo PoC | Prezzo V1 GA | Verdetto |
|---|---|---|---|
| Supabase Pro | $25/mese | $99-299/mese | Easy ma vendor lock |
| Hetzner CX42 self-managed | €13/mese | €13-26/mese | Più cheap, più ops |
| Neon serverless | $0-19/mese | $50-150/mese | Bello scaling, no PostGIS native |
| **Hetzner CX42 + Coolify** | €13/mese | €26/mese | 🟢 **Scelto** |

**Coolify**: open-source self-host PaaS, Hetzner-compatible, ~5 min setup.

### 3.2 Schema canonical (riferimento `06-poc-architecture.md`)

```
comuni                  ← geo + popolazione (8k rows, ~50MB)
zone_omi                ← polygons sub-comune (10-50k rows, ~100MB)
prezzi_omi              ← quotazioni semestrali (TimescaleDB hypertable)
ateco_mapping           ← Maps category → ATECO (200-500 entries)
businesses_current      ← stato attuale 3M businesses (~3GB)
business_events         ← eventi diff (TimescaleDB, ~75MB/anno)
snapshots               ← metadata run (1k entries/anno)
poi_osm                 ← OSM layer separato (ODbL contamination)
audit_log               ← append-only per sui generis db (3-7GB/anno)
users + tenants         ← multi-tenant (Clerk synced)
```

**Total disk anno 1 stimato**: ~10-15 GB. CX42 (40GB SSD) sufficiente fino a anno 2.

### 3.3 Indici critici

```sql
CREATE INDEX bc_loc_gix ON businesses_current USING GIST(location);
CREATE INDEX bc_comune_macro ON businesses_current(comune_istat, ateco_macro);
CREATE INDEX bc_closed ON businesses_current(closed_at) WHERE closed_at IS NULL;
CREATE INDEX be_place_evt ON business_events(place_id, event_at DESC);
CREATE INDEX be_snapshot ON business_events(snapshot_id);
CREATE INDEX zo_geom_gix ON zone_omi USING GIST(geometry);
CREATE INDEX comuni_geom_gix ON comuni USING GIST(geometry);
```

### 3.4 Materialized views per dashboard

```sql
-- Refresh notturno
CREATE MATERIALIZED VIEW comune_density AS
SELECT
    c.istat_code, c.nome,
    bc.ateco_macro,
    COUNT(bc.place_id) AS biz_count,
    COUNT(bc.place_id) / NULLIF(c.popolazione, 0) * 1000 AS biz_per_1000_ab,
    AVG(po.eur_mq_max) AS avg_price_mq_commerciale
FROM comuni c
LEFT JOIN businesses_current bc ON bc.comune_istat = c.istat_code
    AND bc.closed_at IS NULL
LEFT JOIN zone_omi z ON z.comune_istat = c.istat_code
LEFT JOIN prezzi_omi po ON po.zona_id = z.id
    AND po.tipologia = 'commerciale'
    AND po.semestre = (SELECT MAX(semestre) FROM prezzi_omi)
GROUP BY c.istat_code, c.nome, bc.ateco_macro, c.popolazione;
```

---

## 4. API layer

### 4.1 Hasura GraphQL — **API auto-generata sul DB**

| Voce | Dettaglio |
|---|---|
| **Cosa** | GraphQL API auto-generata da Postgres schema con row-level security |
| **Perché** | -90% dev time per CRUD; Clerk JWT integration nativa |
| **Costo** | Free tier (1M reads/giorno) o $99/mese cloud o self-host €5/mese |
| **Hosting** | Self-host su Hetzner via Docker accanto a Postgres |
| **Auth** | JWT Clerk → role-based access (admin, pro, free, anonymous) |
| **Rate limit** | Configurato per role: free=10/min, pro=100/min, enterprise=1000/min |

**Esempio query frontend**:

```graphql
query DensityByComune($region: String!, $ateco: String!) {
    comune_density(
        where: {regione: {_eq: $region}, ateco_macro: {_eq: $ateco}}
        limit: 100
    ) {
        istat_code nome biz_count biz_per_1000_ab avg_price_mq_commerciale
    }
}
```

### 4.2 Custom Cloudflare Workers — **Logica analitica complessa**

Per query che NON sono CRUD diretti:
- `/api/trend/[ateco]/[comune]` — trend events ultimo 6/12/24 mesi
- `/api/forecast/[ateco]/[comune]` — forecasting V1.5
- `/api/sync` — ingestion da GMP (già descritto sopra)
- `/api/erasure` — GDPR right to erasure flow

**Stack**: Hono framework, ~5-10 endpoints custom totali V1.

---

## 5. Frontend layer

### 5.1 Next.js 15 + MapLibre GL JS

| Voce | Dettaglio |
|---|---|
| **Hosting** | Vercel free tier → Hobby $20/mese se traffico cresce |
| **Map library** | MapLibre GL JS (free, ODbL OK) — NO Mapbox (license restrittive) |
| **Map tiles** | Stadia Maps ($20-50/mese) o MapTiler ($25-100/mese) |
| **UI components** | shadcn/ui + Tailwind |
| **State** | TanStack Query per data fetching |
| **Forms** | react-hook-form + Zod |

### 5.2 Pagine V1

```
/                              ← landing pubblica (no login)
/login                         ← Clerk login
/dashboard                     ← post-login: mappa Italia
/dashboard/[regione]           ← drill-down regione
/dashboard/[regione]/[comune]  ← drill-down comune + zone OMI
/dashboard/business/[place_id] ← single business detail
/snapshots                     ← lista snapshot run
/snapshots/[id]                ← delta T₀→T₁
/account                       ← profile + billing + DPA
/settings/erasure              ← GDPR right to erasure
```

### 5.3 Vector tile pre-generation per performance

Per 3M POI Italia, MapLibre con GeoJSON dynamic = 💀.
Soluzione: **Tippecanoe** pre-generation:

```bash
# cron notturno
tippecanoe -o tiles/businesses.mbtiles \
    -z14 -Z3 \
    --drop-densest-as-needed \
    --layer=businesses \
    businesses_export.geojson
```

Servire da Cloudflare R2 o Stadia hosted.

---

## 6. Auth + Billing layer

### 6.1 Clerk — **Auth as a service**

| Voce | Dettaglio |
|---|---|
| **Free tier** | 10.000 MAU |
| **Costi** | $25/mese pro tier per features avanzate |
| **Integration** | JWT tokens passati a Hasura; webhooks per provisioning |
| **Multi-tenant** | Org-based isolation nativo |

### 6.2 Stripe — **Billing**

| Voce | Dettaglio |
|---|---|
| **Costi** | 2.9% + €0.30 per transaction |
| **Tier configurati** | Free / Starter €299 / Pro €699 / Enterprise €1.999 (Fase 3 GA) |
| **Integration** | Webhooks → Postgres `subscriptions` table → Hasura RLS |

---

## 7. Compliance layer

### 7.1 Componenti operativi

| Componente | Cost iniziale | Ongoing |
|---|---|---|
| Privacy policy + cookie banner | €700-2.000 (legale + iubenda) | €100/anno iubenda |
| Terms of Service | €2.000-3.000 | €0 |
| DPIA documento | €2.000-5.000 | review annuale €500 |
| OMI legal opinion | €4.000-8.000 | aggiornamento se ToS cambia |
| DPO outsourced | €0 (setup) | €5.000-15.000/anno |
| Audit log immutabile | €2.000-4.000 dev | €0 ongoing |
| Erasure endpoint | €3.000-6.000 dev | maintenance €500/anno |
| Sub-processor DPAs | €500-1.000 | review annuale €500 |
| Annual security audit | €2.000-4.000 | annuale |
| Penetration test pre-GA | €3.000-5.000 | biennale €3-5k |

**Total compliance**: €25.000-50.000 anno 1, €10.000-22.000/anno ongoing.

### 7.2 Audit log schema (sui generis db right defense)

```sql
CREATE TABLE audit_log (
    id            BIGSERIAL PRIMARY KEY,
    event_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actor_type    TEXT NOT NULL,        -- 'system', 'user', 'admin'
    actor_id      TEXT,
    operation     TEXT NOT NULL,        -- 'INSERT', 'UPDATE', 'DELETE', 'EXPORT', 'ERASE'
    table_name    TEXT NOT NULL,
    record_id     TEXT,
    old_value     JSONB,
    new_value     JSONB,
    source_ip     INET,
    user_agent    TEXT,
    notes         TEXT
);
-- Append-only enforcement via trigger
CREATE FUNCTION prevent_audit_modification()
RETURNS TRIGGER AS $$ BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification();
```

---

## 8. Observability layer

| Tool | Free tier | Use case |
|---|---|---|
| Sentry | 5k errors/mese | Backend + frontend errors |
| PostHog | 1M events/mese | Product analytics + feature flags |
| Better Stack | basic free | Uptime monitoring |
| Postgres logs | tail to Sentry | Slow queries detection |
| Custom metrics | Postgres views | Business KPIs (MRR, churn, snapshot freshness) |

---

## 9. Ghost Map Pro — il ruolo PRECISO

### 9.1 Cosa GMP CONTINUA a fare (invariato)

| Funzione | File | Mantenuto |
|---|---|---|
| Lead generation per utenti | `background/area-search.js` | ✅ |
| Email scraping da siti web | `background/email-scraper-v2.js` | ✅ |
| Robots.txt enforcement (R12+R3) | `lib/RobotsCompliance.js` | ✅ |
| Fingerprint pool 98 profili (R1) | `lib/FingerprintGenerator.js` | ✅ |
| Selector telemetry (R10) | `lib/SelectorEngine.js` | ✅ |
| PIVA validation Luhn (R15) | `lib/sanitize.js` | ✅ |
| CF email decode (R7) | `lib/EmailExtractor.js` | ✅ |
| IndexedDB locale per utente | `lib/db.js` | ✅ |
| Export CSV/JSON/Markdown | `lib/ExportAPI.js` | ✅ |

→ **Ghost Map Pro rimane prodotto autonomo** che funziona offline + locale.
Il SaaS Opportuni è **opzionale** sopra.

### 9.2 Cosa GMP AGGIUNGE per SaaS

#### A. Nuovo handler `sync_to_opportuni`

**File**: `background/index.js` (modifica del message dispatcher).

```js
// Nel switch (action) aggiungere:
case 'sync_to_opportuni': {
    return await syncToOpportuni(message.payload);
}

// Nuova funzione in stesso file (o file separato)
async function syncToOpportuni({ snapshotId, businesses, coverageComplete }) {
    if (!CONFIG.opportuni?.enabled) return { skipped: true };
    if (!CONFIG.opportuni?.userToken) return { error: 'not_authenticated' };

    // De-identification: drop email/phone/social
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
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${CONFIG.opportuni.userToken}`
        },
        body: JSON.stringify({
            snapshot_id: snapshotId,
            coverage_complete: coverageComplete,
            businesses: deidentified
        })
    }).then(r => r.json());
}
```

**Effort**: 1-2 giorni dev + test.

#### B. UI consent + sync button nel sidepanel

**File**: `ui/sidepanel.html` + `ui/sidepanel.js`.

Sezione nuova:
- Toggle "Condividi snapshot anonimi con Opportuni" (opt-in esplicito)
- Bottone "Sync ultima search" (chiama `sync_to_opportuni`)
- Status: "12.000 places shared this month"

**Effort**: 2-3 giorni dev + UX.

#### C. Snapshot scheduling + coverage tracker

**File**: `background/area-search.js` (modifiche).

- Setta `coverage_complete: true` solo dopo TUTTI grid points + keywords completed
- Genera `snapshot_id` univoco per ogni run (formato: `<comune>-<YYYY-MM-DD>`)
- Auto-trigger sync_to_opportuni al completamento (se opt-in)

**Effort**: 1-2 giorni dev.

#### D. Config aggiornato

**File**: `lib/config.js`.

```js
opportuni: {
    enabled: false,                            // default off, user opts in
    endpoint: 'https://api.opportuni.it/sync', // CF Worker
    userToken: null,                           // set after Clerk auth
    syncIntervalMs: 60000,                     // batch sync ogni 60s
    minBatchSize: 10,                          // attendi almeno 10 places
    maxBatchSize: 500                          // split batch grandi
}
```

#### E. Auth flow Clerk

**File**: `ui/sidepanel.js` + nuovo `lib/opportuni-auth.js`.

- Pulsante "Connect to Opportuni" apre OAuth flow Clerk
- Token salvato in `chrome.storage.local`
- Refresh automatico

**Effort**: 2-3 giorni dev.

### 9.3 Cosa GMP NON FA (per design)

| Funzione | Perché no |
|---|---|
| Bootstrap Italia 3M places | Single-user not feasible (steelman T2) |
| ATECO ML classifier | Server-side responsibility |
| OMI integration | Server-side responsibility |
| Diff engine | Server-side responsibility |
| Multi-tenant isolation | Cloud responsibility |
| Billing | Cloud responsibility |

**Total effort GMP modifications V0**: 6-10 giorni dev.

---

## 10. Codebase modules — riuso esistente

### 10.1 Riusati senza modifiche

| Module | Path | Used in |
|---|---|---|
| `SelectorEngine` | `lib/SelectorEngine.js` | Tutto lo scraping (Maps DOM) |
| `SessionPool` | `lib/SessionPool.js` | Anti-detection per scraping |
| `FingerprintGenerator` | `lib/FingerprintGenerator.js` | 98 profili rotation |
| `CircuitBreaker` | `lib/CircuitBreaker.js` | Per-domain protection |
| `RobotsCompliance` | `lib/RobotsCompliance.js` | UA-aligned robots check |
| `urlNormalizer` | `lib/urlNormalizer.js` | Hex Place ID extraction |
| `phone-normalizer` | `lib/phone-normalizer.js` | Phone format italiano |
| `geo-grid` | `lib/geo-grid.js` | Hexagonal area search |
| `mutex` | `lib/mutex.js` | Concurrent access protection |
| `sanitize` (R15) | `lib/sanitize.js` | PIVA validation, XSS strip |
| `EmailExtractor` (R7) | `lib/EmailExtractor.js` | CF + obfuscation decode |
| `Statistics` (R10) | `lib/Statistics.js` | Telemetry aggregation |

### 10.2 Estesi minimamente 
| `config.js` | `lib/config.js` | Block `opportuni: { enabled, endpoint, ... }` |

### 10.3 Niente da riscrivere

Il valore differenziante della codebase Ghost Map Pro **esiste già**.
Le modifiche per il SaaS sono **additive** (1-2 file nuovi + ~5 modifiche
chirurgiche), non rewrite.

---

## 11. Componenti da BUILD vs BUY vs INTEGRATE

### Da BUILDARE noi (custom code)

| Componente | Effort | Why |
|---|---|---|
| Cloudflare Worker `/api/sync` | 3-5 gg | Custom logic per de-identification + dedup |
| Diff engine | 5-7 gg | Logica eventi opened/closed/changed |
| ATECO mapping table | 1-2 gg V0 | Manual mapping iniziale |
| ATECO ML classifier | 4-6 sett (V1.5) | Differenziatore vs Atoka |
| Postgres schema + migrations | 2-3 gg | PostGIS + Timescale config |
| ETL pipelines | 5-7 gg | ISTAT + OMI + OSM + BD |
| GMP sync_to_opportuni | 6-10 gg | Modifiche estensione |
| Frontend dashboard | 10-15 gg | Next.js + MapLibre |
| Erasure endpoint | 3-5 gg | GDPR compliance |
| Audit log triggers | 2-3 gg | Sui generis db defense |
| Vector tile pipeline | 2-3 gg | Performance scale |

**Total custom code**: 50-75 giorni dev = **2.5-3.5 mesi** single-dev focus.

### Da COMPRARE (paid services)

| Servizio | Costo | When |
|---|---|---|
| Bright Data Marketplace bootstrap | $5-8k one-time | Fase 1-2 |
| OMI legal opinion | €4-8k one-time | Settimana 1 |
| Privacy + ToS legal drafting | €5-8k one-time | Fase 1 |
| DPIA consulenza | €2-5k one-time | Fase 1 |
| DPO outsourced | €5-15k/anno | Da Fase 1 |
| Stadia Maps tiles | €20-100/mese | Fase 1+ |
| Hetzner CX42 | €13-26/mese | Da PoC |
| Sentry + PostHog | €0 free tier | Da PoC |
| Clerk auth | €0-25/mese | Da Fase 1 |
| Stripe (transaction fees) | 2.9% | Fase 2+ |
| Iubenda subscription | €100/anno | Fase 1 |

### Da INTEGRARE (free, open-source)

| Componente | Source | License |
|---|---|---|
| ISTAT geographic + demographic | SDMX endpoint | CC-BY 3.0 |
| OMI quotazioni + zone | Agenzia Entrate portale | License-grey (legal opinion) |
| OpenStreetMap POI | Geofabrik PBF | ODbL share-alike |
| MapLibre GL JS | npm | BSD-3 |
| Hasura | Docker | Apache 2.0 |
| PostGIS + TimescaleDB | Docker | PostgreSQL + TSL |
| Next.js | npm | MIT |
| Tippecanoe | brew/binary | BSD-3 |

### Da TENERE D'OCCHIO (fallback)

| Tool | When to consider |
|---|---|
| gosom self-host | Se BD costa troppo o coverage insufficiente |
| Idealista API | Se OMI legal opinion 🔴 |
| Outscraper | Per piccoli volumi mese 1-3 (test) |
| Crawlee + Camoufox | Se gosom selectors regression frequente |

---

## 12. Cost summary unificato

### Setup one-time (mesi 0-2)
| Voce | Cost |
|---|---|
| OMI legal opinion | €4.000-8.000 |
| Privacy + ToS + DPIA | €7.000-13.000 |
| Bright Data bootstrap | $5.000-8.000 |
| Domain + branding | €500-2.000 |
| **Totale setup** | **€16.500-31.000** |

### Mensile fisso (V0/V1 PoC + closed beta)
| Voce | Cost mese |
|---|---|
| Hetzner CX42 | €13 |
| Cloudflare Workers | €5 |
| MapLibre tiles | €20-50 |
| Sentry/PostHog/Clerk | €0 |
| DPO outsourced | €500-1.000 |
| Iubenda | €10 |
| Postgres backup S3 | €5 |
| **Totale mese (V0/V1)** | **€553-1.103** |

### Mensile (V1 GA Fase 3)
| Voce | Cost mese |
|---|---|
| Hetzner scaling | €30-60 |
| Tiles scaling | €50-200 |
| Stripe fees | 2.9% MRR |
| Customer support tools | €100 |
| DPO + ongoing legal | €700-1.500 |
| **Totale mese GA** | **€880-1.860 + 2.9% MRR** |

### TCO anno 1 stimato
| Phase | Cost |
|---|---|
| Setup | €16.500-31.000 |
| Mesi 1-6 op | €553 × 6 = €3.300-6.600 |
| Mesi 7-12 op | €880 × 6 + variabili = €5.300-15.000 |
| Compliance ongoing | €5.000-10.000 |
| Dev cost (proprio o freelance) | €30.000-60.000 |
| **TCO anno 1** | **€60.000-120.000** |

---

## 13. La "ricetta" finale per partire

### Settimana 1 (this week)
1. Email a 3 legali per OMI opinion (engagement letter)
2. Setup repo `~/projects/opportuni/`
3. `git clone` GMP nel repo
4. Hetzner CX22 spawn + Coolify
5. Deploy Postgres+PostGIS+TimescaleDB containers
6. Test connection da local

### Settimana 2
1. Schema migrations (`comuni`, `businesses_current`, `business_events`, `snapshots`, `audit_log`)
2. ETL ISTAT comuni boundaries
3. Clerk account + first auth flow
4. Cloudflare Worker `/api/sync` skeleton
5. GMP modifications: `sync_to_opportuni` action

### Settimana 3
1. Test sync GMP → Worker → Postgres end-to-end
2. Diff engine implementation
3. Next.js dashboard skeleton
4. T₀ snapshot Milano via GMP (run continuo 18-36 ore)

### Settimana 4
1. T₁ snapshot Milano (a 7 giorni)
2. Diff engine run + verify events
3. Dashboard mappa + delta view
4. Demo video + decision memo

→ **Decision GO/NO-GO** per Fase 1 (mesi 1-2) basata su:
- PoC tecnico: funziona?
- Customer interviews paralleli: 5+ "yes I'd pay"?
- OMI legal opinion: in arrivo o ricevuta?

---

## 14. Single-page summary

```
                  GHOST MAP PRO (estensione, esistente)
                  - Lead gen offline (invariato)
                  - + sync_to_opportuni opt-in
                  - + Clerk auth
                              ↓
┌─────────────────────────────────────────────────────────┐
│            CLOUD STACK OPPORTUNI                         │
│                                                          │
│  INGEST: CF Worker /api/sync ←─── GMP user batches      │
│          ETL Python ←─── ISTAT, OMI, OSM, BD bootstrap  │
│          gosom workers ←─── (optional, V2)              │
│                                                          │
│  STORAGE: Postgres 16 + PostGIS + TimescaleDB           │
│           Hetzner CX42 (€13/mese)                       │
│                                                          │
│  API: Hasura GraphQL (auto-gen)                         │
│       + Cloudflare Workers (custom logic)               │
│                                                          │
│  AUTH: Clerk (€0-25/mese)                               │
│  BILLING: Stripe (Fase 2+)                              │
│                                                          │
│  FRONTEND: Next.js 15 + MapLibre + Tippecanoe tiles     │
│            Vercel hosted (€0)                           │
│                                                          │
│  COMPLIANCE: DPO outsourced + iubenda + manual T&S      │
│              + audit log + erasure endpoint             │
└─────────────────────────────────────────────────────────┘
```

**Total stack mensile (V1 GA)**: ~€880-1.860 + 2.9% MRR.
**Total setup one-time**: €16.500-31.000.
**Total dev time PoC → V1 GA**: 6-9 mesi.

---

Questo è lo stack completo, derivato dalle 7 indagini precedenti, con
ogni componente tracciato a costo + ruolo + alternative + fallback.

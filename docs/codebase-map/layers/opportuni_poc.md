# Opportuni PoC — Codebase Map

## Overview

**Purpose:** End-to-end proof-of-concept for "business snapshot + real estate price correlation" model targeting Milano pizzerie + palestre.

**Architecture:**
```
Ghost Map Pro extension → Cloudflare Worker (/api/sync) → Postgres 16 + PostGIS + TimescaleDB → Next.js 15 Dashboard
                                 ↑
              Milano GeoJSON (OMI zones, CC-BY) + Sagona OMI API (free tier)
```

**Status:** 100% complete — 59/59 tests passing (19 pytest + 31 worker vitest + 9 GMP node tests).
**Deployment:** NOT deployed. Local Docker + tsx dev server. PoC-only — production roadmap in DECISION_MEMO.md.
**Stack:**
- **Dashboard:** Next.js 15 (App Router, React 19-rc) + MapLibre GL + vanilla CSS
- **Worker:** Hono 4.6 + Node.js server (tsx) — Cloudflare Workers-portable but running locally
- **DB:** Postgres 16 + PostGIS 3.4 + TimescaleDB (Docker Compose)
- **Auth:** Bearer token (dev-only via env var `WORKER_BEARER_TOKEN_DEV`)
- **Data:** 41 Milano OMI zones + 1,660 regional prix + 3 comuni geometries (public datasets)

---

## Dashboard (`opportuni-poc/dashboard/`)

**Stack:** Next.js 15.0.3 (App Router), React 19.0.0-rc, TypeScript 5.6, MapLibre GL 4.7

**Entry point:** `app/layout.tsx` (root layout) → server-side nav → async page components

**Routes/Pages:**
- `/` (`app/page.tsx`) — choropleth map of Milano OMI zones by rental price density + KPI grid
- `/zone/[id]` (`app/zone/[id]/page.tsx`) — zone detail: OMI pricing table + synced business list
- `/diff` (`app/diff/page.tsx`) — event log table (T₀→T₁ changes: name, rating, openings)

**Components:**
- `MapView.tsx` — Client-side MapLibre map component (choropleth fill by `prezzo_negozi_affitto_medio`, hover popups, click drill-down)
- `layout.tsx` — Root layout with header nav
- `page.tsx` (home) — KPI grid display + zone list table

**API calls (all GET, from `lib/api.ts`):**
- `GET /api/stats` → dashboard KPIs (zone counts, business count, 90d events)
- `GET /api/zones?comune=F205` → GeoJSON FeatureCollection of zones with geometry + price properties
- `GET /api/zone/:zona?comune=F205` → zone detail (prezzi table + business list)
- `GET /api/events?limit=50&type=<type>` → business_events table rows

**Styling:** Global CSS only (`globals.css`) — no Tailwind, no styled-components. Simple class selectors for grid, table, legend.

---

## Worker (`opportuni-poc/worker/`)

**Stack:** Hono 4.6 web framework, Node.js 20+ via `@hono/node-server`, TypeScript 5.6, Postgres node-pg client, Zod validation

**Server entry:** `src/index.ts` — buildApp() → serve() on port 8787 (dev). Portable to Cloudflare Workers (swap @hono/node-server → hono/cloudflare-workers).

**Endpoints:**

| Method | Path | Purpose | Returns |
|--------|------|---------|---------|
| `GET` | `/` | Health/info | `{name, status}` |
| `GET` | `/healthz` | DB connectivity check | `{ok: boolean}` or 503 |
| `POST` | `/api/sync` | Ingestion from GMP extension | `{ok, received, inserted_new, updated_existing, events_emitted}` |
| `GET` | `/api/stats` | Dashboard KPIs | `{milano_zone_count, milano_business_count, milano_prezzi_count, recent_events}` |
| `GET` | `/api/zones` | Zone GeoJSON collection | GeoJSON FeatureCollection |
| `GET` | `/api/zone/:zona` | Zone detail + businesses | `{zone, prezzi[], businesses[]}` |
| `GET` | `/api/events` | Event log | `{events[]}` |

**Authentication:** Bearer token auth on `/api/sync` only (read-only dashboard API is unauthenticated). Token hashed + stored in audit_log.

**Core modules:**

### `src/schema.ts` (31 LOC)
**Purpose:** Zod schemas for request validation.
**Exports:** `LocationSchema`, `BusinessSchema`, `SyncPayloadSchema`
**Key fields:** `place_id`, `name`, `location:{lat,lng}`, `rating:[0,5]`, `snapshot_id`, `coverage_complete`, `ateco_filter[]`

### `src/db.ts` (26 LOC)
**Purpose:** Postgres connection pool singleton.
**Exports:** `getPool()`, `closePool()`
**Config:** Connection string from `DATABASE_URL` env or local Docker (postgresql://opportuni:opportuni_dev@localhost:5433/opportuni)

### `src/sync.ts` (254 LOC)
**Purpose:** Idempotent ingestion logic for business snapshots.
**Exports:** `processSyncPayload(pool, payload, actor)` → SyncResult
**Behavior:**
- UPSERT businesses by `place_id` (INSERT → `is_insert=true`, UPDATE → `is_insert=false`)
- Spatial join via PostGIS: find `zone_omi` polygon containing business location → populate `comune_catasto` + `zona_omi`
- Emit events: `opened` (new business), `rating_delta` (Δ≥0.1), `name_changed`, `reappeared` (closed→open), `category_changed`
- Increment snapshot stats table
- Append audit_log row (actor hash, IP, user agent)
- All within single DB transaction (ACID)

**Fixes applied:**
- **OP-1:** Spatial join business→zone via ST_Contains (pre-fix: businesses had NULL zone, invisible to dashboard)
- **OP-2:** Emit `reappeared` event when closed business synced again (pre-fix: UPSERT set closed_at=NULL without audit trail)

### `src/diff.ts` (238 LOC)
**Purpose:** Pure-functional diff engine for comparing snapshots (not used in sync path, but available for future T₀→T₁ comparison workflows).
**Exports:** `computeDiff(previous, current, options)` → DiffEvent[], `fuzzyMatch()`, `haversineMeters()`, `normalizeName()`
**Logic:**
- Fuzzy match by normalized name + haversine distance (100m default radius)
- Confidence scores: 1.0 (exact), 0.95 (rating delta), 0.85 (fuzzy), 0.75 (closed)
- `coverage_complete=false` → suppress `closed` events (no proof)
- Min rating delta: 0.1 (filter noise)

### `src/api.ts` (116 LOC)
**Purpose:** Read-only dashboard API router.
**Exports:** `buildApiRouter()` → Hono app
**CORS:** Enabled for localhost:3000
**Queries:** All parameterized SQL (SQL injection safe). Use subqueries for aggregation (biz_count, avg price per zone).

**Tests:**

### `test/sync.test.ts` (481 LOC)
**Coverage:** 12/12 HTTP tests + OP-1 spatial join (4 tests) + OP-2 reappeared (2 tests)
- Schema validation (rejects invalid payloads)
- Auth (401 on bad token)
- Idempotency (100 batch × 5 iterations = 1 insert pass + 500 no-op updates)
- Event emission (opened, rating_delta, name_changed, reappeared)
- Spatial join regression (biz_count now >0 after sync)

### `test/diff.test.ts` (180 LOC)
**Coverage:** 19 unit tests (no DB dependency)
- `normalizeName()`: case, accents, legal forms, punctuation
- `haversineMeters()`: distance calculation
- `fuzzyMatch()`: exact name + location, radius boundary, no overlap
- `computeDiff()`: opened, closed (coverage_complete only), name_changed, category_changed, rating_delta, reappeared

---

## Shared / Interface

### GMP Extension → Worker

**Trigger:** User clicks "Sync to Opportuni" button in GMP sidepanel (`ui/sidepanel.js`).

**GMP modifications (additive, 5 files, ≤5 per policy):**
- `lib/config.js` (+24L): `opportuni: {enabled, endpoint_url, auth_token}`
- `lib/opportuni-auth.js` (NEW, 159L): de-identification logic + token storage + sync orchestration
- `background/index.js` (+9L): `case 'sync_to_opportuni'` message handler
- `ui/sidepanel.html` (+38L): "Opportuni" tab in settings modal
- `ui/sidepanel.js` (+85L): tab handler + persist endpoint + sync button + status

**Auth:** Bearer token read from GMP config (dev: `dev-only-change-me-in-prod`).

**De-identification:** GMP strips PII (email, phone, social) before sending to `/api/sync`. Payload contains only: place_id, name, category, rating, location (lat/lng), reviews count.

**Payload format:** See SyncPayloadSchema — `{snapshot_id, coverage_complete, businesses[], region_query?, ateco_filter?}`

### Worker ← Dashboard

**Fetch layer:** `dashboard/lib/api.ts` — wraps `/api/<endpoint>` calls. All routes parameterized for URL injection safety (OP-12 fix).

---

## Database Schema

**9 tables** (Postgres 16 + PostGIS 3.4 + TimescaleDB):
1. `comuni` — Italian municipalities (3 rows: Milano F205, Torino L219, Bologna A944) — geom (MultiPolygon, 4326)
2. `zone_omi` — Milano OMI zones (41 rows, 2022/Q1) — hypertable on (zona_codice, anno_semestre) — geom (Polygon, 4326, GIST indexed)
3. `prezzi_omi` — Regional OMI quotazioni by zone (1,660 rows) — hypertable on (rilevazione_at)
4. `businesses_current` — Current business list (0 rows until sync runs) — location (Point, 4326, GiST indexed) — closed_at nullable
5. `snapshots` — One row per unique snapshot_id — tracks new_count, changed_count, completion status
6. `business_events` — T₀→T₁ diff events (6 types: opened, closed, name_changed, category_changed, rating_delta, reappeared)
7. `audit_log` — Append-only log (actor, operation, IP, user agent)
8. (2 unused seed tables from template)

**Indexes:**
- `zone_omi.geometry` — GIST (spatial joins on ST_Contains)
- `businesses_current.location` — GIST (spatial lookups)
- `businesses_current.place_id` — UNIQUE (UPSERT)
- `business_events.place_id, event_type` — for event table scans

---

## File-by-File Summary

### Dashboard

| File | LOC | Purpose | Public API |
|------|-----|---------|-----------|
| `app/page.tsx` | 56 | Home: choropleth map + KPI grid + zone list | async Home() |
| `app/layout.tsx` | 24 | Root layout with header nav | RootLayout() |
| `app/MapView.tsx` | 98 | Client map component (MapLibre) | MapView({zones}) |
| `app/zone/[id]/page.tsx` | 114 | Zone detail (prices + businesses) | async ZoneDetail({params}) |
| `app/diff/page.tsx` | 83 | Event log table | async DiffPage() |
| `lib/api.ts` | 92 | Fetch client (GET endpoints) | api.stats(), api.zones(), api.zone(), api.events() |
| `next-env.d.ts` | 5 | Type declarations | (none) |

### Worker

| File | LOC | Purpose | Public API |
|------|-----|---------|-----------|
| `src/index.ts` | 101 | Server entry, route setup, auth | buildApp() |
| `src/schema.ts` | 31 | Zod validation schemas | SyncPayloadSchema, BusinessSchema |
| `src/db.ts` | 26 | Postgres pool | getPool(), closePool() |
| `src/api.ts` | 116 | Dashboard read-only router | buildApiRouter() |
| `src/sync.ts` | 254 | Idempotent sync logic | processSyncPayload(pool, payload, actor) |
| `src/diff.ts` | 238 | Diff engine (pure functions) | computeDiff(), fuzzyMatch(), haversineMeters(), normalizeName() |
| `test/sync.test.ts` | 481 | HTTP + DB integration tests | (vitest suite) |
| `test/diff.test.ts` | 180 | Unit tests (no DB) | (vitest suite) |

---

## Non-code Artifacts

- **README.md** — Setup (Docker, migrations, ETL, make demo)
- **DECISION_MEMO.md** — Full post-loop analysis: test results, bottlenecks, cost, next steps
- **STATUS.md** — Iteration log (12 iterations, 75 min wall-clock)
- `docker-compose.yml` — Postgres 16 + PostGIS + TimescaleDB service
- `migrations/001_init.sql` — Schema (9 tables, idempotent)
- `etl/` — Python ETL (Milano zones, Sagona prices, ISTAT comuni) — NOT in git, generated from Makefile

---

## Testing Summary

| Suite | Tests | Pass | Coverage |
|-------|-------|------|----------|
| pytest (schema + ETL) | 19 | 19 ✅ | Live Postgres validation |
| worker vitest (sync) | 12 | 12 ✅ | HTTP auth, idempotency, events |
| worker vitest (diff) | 19 | 19 ✅ | Pure functions (no DB) |
| GMP node | 9 | 9 ✅ | De-identification, zero regressio |
| **Total** | **59** | **59 ✅** | 100% |

**Key achievements:**
- Idempotency proven: 100 businesses × 5 batches = 100 insert + 500 no-op updates
- Spatial join: all businesses assigned to zone_omi polygon via PostGIS
- Event emission: opened, rating_delta, name_changed, reappeared all tested
- GMP extension: 5 files modified, all R-tests still pass


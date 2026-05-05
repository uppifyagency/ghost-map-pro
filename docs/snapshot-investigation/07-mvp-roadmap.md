# 07 · MVP Roadmap — da PoC a prodotto vendibile

Post-PoC, se decisione = 🟢 procedi: la roadmap per arrivare a un V1
**vendibile** (B2B-only restricted, vedi scelta strategica in `05-steelman`).

**Decisione strategica adottata**: Opzione C (B2B-only, 10-20 enterprise
customers, no public consumer launch) per minimizzare compliance ramp.

---

## Timeline complessiva

```
Settimana 0    Decisione 1: budget + ruolo team
                Mesi 1-3:    Compliance setup parallelo + PoC sign-off
                ↓
Mese 1-2     PoC → V0 internal              [dimostra mechanism]
Mese 3-4     V1 closed beta (3-5 enterprise) [validate value]
Mese 5-6     V1 GA (B2B restricted)          [revenue start]
Mese 7-12    V1.5 expansion (ATECO ML, OMI)  [defensibility]
Mese 12+     V2 public consumer (se warranted)
```

---

## Fase 1 (Mesi 1-2): Da PoC a V0 Internal

### Goal
Estendere il PoC a coverage Milano + Roma, dataset stabile, dashboard
demo-ready per sales calls.

### Track 1: Data layer

- **Bootstrap Milano + Roma** (full categorie ATECO, ~50 macro):
  - Opzione A: GMP + multiple users contribuiscono (4-6 settimane organic)
  - Opzione B: Outscraper API per Milano + Roma (~$1.500-2.000)
  - **Raccomandato**: B per velocità, mantiene track A in parallelo
- **Schema upgrade**: aggiungi flag `is_individual_business` (heuristic),
  `confidence_score`, `lineage_source`
- **ETL pipeline robusta**: gestire deduplicazione cross-source, fuzzy
  matching production-quality

### Track 2: Backend services

- **Auth + multi-tenant**: Clerk o Supabase Auth + row-level security
- **API GraphQL** via Hasura (free tier or self-hosted)
- **Rate limiting** per tenant
- **Audit log** completo per data lineage (sui generis db right defense)

### Track 3: Frontend

- **Dashboard production-grade**: filtri ATECO, drill-down comune → quartiere,
  export CSV (limit 100/query)
- **Trend charts**: anche con 2 mesi di T₀+T₁+T₂ data, mostra direzione
- **Single business detail page**: con confidence + provenance

### Track 4: Compliance (CRITICAL parallel)

- **Privacy policy** drafted da legale (€3-5k)
- **Terms of Service** B2B (€2-3k)
- **DPIA** kickoff (€2-3k consulenza)
- **OMI legal opinion** delivered (potrà influenzare V1.5)
- **DPO outsourced** signed (€500/mese)

### Costi Fase 1

| Voce | Cost |
|---|---|
| Outscraper bootstrap Milano+Roma | $1.500-2.000 |
| Cloud infra (Hetzner CX42 + Supabase) | €40/mese |
| Map tiles (MapTiler/Stadia) | €20/mese |
| Auth (Clerk free tier) | €0 |
| Sentry/PostHog | €0 (free tier) |
| Legale GDPR + privacy + ToS | €5.000-8.000 |
| DPO 2 mesi | €1.000 |
| Dev cost (proprio o freelance) | €5.000-10.000 |
| **Totale Fase 1** | **€12.500-21.500** |

### Output Fase 1

- 200-500k records Milano+Roma in DB
- Dashboard usabile per demo a 3-5 prospect enterprise
- Compliance baseline OK per closed beta
- Decision next: V1 GA o iterate

---

## Fase 2 (Mesi 3-4): V1 Closed Beta

### Goal
3-5 enterprise customers paganti via DPA contracts (no public sign-up).

### Customer profile target

- **Catene retail** (palestre Virgin, gelaterie Grom, etc.) — interesse
  saturazione mercato per scelta location nuove
- **Consulenti franchising** (FranchisingItaly, Top Franchising) —
  benchmark categoria
- **Agenzie immobiliari B2B** — incrocio €/m² locale × business density
- **Camere di Commercio locali** — partnership (loro hanno data, voi
  visualization)
- **Geomarketing agencies** — già clienti di Atoka/Cerved, possono
  consolidare con noi

### Pricing closed beta

- **Custom pricing per contract**: €500-1.500/mese per access tier
- **Custom DPA per ogni customer** (necessario data scope)
- **Custom data scope**: alcuni vogliono solo nord, altri categoria specifica

### Track work

- **Sales** (TUO ruolo): outreach + demo + close. ~50% del tempo.
- **Customer success**: onboarding + DPA review + custom features
- **Dev**: bug fixes + custom features per ogni cliente
- **Bootstrap full-Italy**: parte qui se cash flow lo permette
  (Bright Data $5-8k)

### Costi Fase 2

| Voce | Cost (2 mesi) |
|---|---|
| Bootstrap full-Italy via BD | $5.000-8.000 (one-time) |
| Cloud infra scaling | €100-200/mese |
| Legale per custom DPA | €1.000-2.000 |
| Sales tooling (HubSpot free / Pipedrive) | €0-50/mese |
| Dev cost | €8.000-15.000 |
| **Totale Fase 2** | **€14.500-25.500** |

### Output Fase 2

- 3-5 paying contracts da €500-1.500/mese = €1.500-7.500/mese MRR
- Full-Italy dataset (~3M records) operational
- Customer learnings → feature priorities V1 GA
- Decision next: GA expansion o pivot

---

## Fase 3 (Mesi 5-6): V1 GA (B2B Restricted)

### Goal
Self-service B2B sign-up con tier definiti, da €499-999/mese, target 10-20
customers.

### Pricing GA (post-validation)

| Tier | Cost | Features |
|---|---|---|
| **Starter** | €299/mese | 1 città, 5 categorie, 1 utente |
| **Pro** | €699/mese | 5 città, tutte categorie, 3 utenti, API access |
| **Enterprise** | €1.999/mese | Italia full, custom integration, dedicated support |

### Track work

- **Self-service onboarding flow**: signup + payment + DPA digital signing
- **Stripe billing integration**: subscription + tier change + invoicing
- **Help docs + video tutorials**
- **Support tooling** (Plain or Intercom)
- **DPA template** legalmente solido per self-service (€2-3k legal)

### Compliance hardening

- **Audit di sicurezza** annuale (€2-3k)
- **Penetration test** (€3-5k)
- **DPIA aggiornata** con scale GA
- **Sub-processor list** pubblica e maintained

### Costi Fase 3

| Voce | Cost (2 mesi) |
|---|---|
| Cloud infra (10-20 customers) | €300-500/mese |
| Stripe fees | 2.9% + €0.30 per transaction |
| Help/support tooling | €100/mese |
| Legal review | €3.000-5.000 |
| Security audit + pentest | €5.000-8.000 |
| Dev + product cost | €15.000-20.000 |
| **Totale Fase 3** | **€23.500-34.000** |

### Output Fase 3

- 10-20 paying customers
- MRR €5.000-15.000
- Compliance posture solida
- Security audit clean
- Decision next: V1.5 features (ATECO ML, OMI overlay) o consumer launch

---

## Fase 4 (Mesi 7-12): V1.5 Expansion

### Goal
Defensibility + churn reduction via differentiating features.

### Features V1.5

1. **ATECO classifier ML**:
   - Train su dati Camera di Commercio + own labeled set
   - Auto-classify Maps category → ATECO 6-digit
   - Confidence > 80% per auto, manual review queue otherwise
   - **Effort**: 4-6 settimane ML engineer

2. **OMI overlay** (se legal opinion verde):
   - Quotazioni €/m² per zona OMI
   - Cross-correlation: business density × prezzo locale
   - Insight: "zone economiche dove ATECO X è sotto-saturato"
   - **Effort**: 2-3 settimane

3. **Trend forecasting**:
   - 6+ mesi di T₀→Tₙ data accumulata
   - Forecasting aperture/chiusure prossimi 3 mesi per zona × ATECO
   - **Effort**: 4-6 settimane data science

4. **Competitor benchmark**:
   - Per ATECO, mostra performance del business specifico vs zona
   - Rating, reviews, longevity comparison
   - **Effort**: 3-4 settimane

5. **API public**:
   - Per consulenti che vogliono integrarci nei loro tool
   - Pricing: pay-per-call (€0.10-0.50 per query)
   - **Effort**: 4-6 settimane

### Costi Fase 4

| Voce | Cost (6 mesi) |
|---|---|
| Cloud scaling | €600-1.200/mese |
| ML/data science contractor | €15.000-30.000 |
| Continued legal | €5.000 |
| Marketing (content, eventi B2B) | €3.000-5.000 |
| Dev cost | €30.000-50.000 |
| **Totale Fase 4** | **€55.000-100.000** |

### Output Fase 4

- 30-50 paying customers
- MRR €15.000-30.000
- Defensible product (ML + OMI + trend = hard to replicate)
- Sui generis db right ben documentato
- Decision next: consumer launch o stay B2B

---

## Fase 5 (Mese 12+): V2 Public Consumer (optional)

Se Fase 4 ha generato cash flow + compliance posture solida:

### Consumer-facing tier

- **Free tier**: 100 query/mese, single comune, no export
- **€29/mese**: 5 città, export CSV limit 100/query
- **€79/mese**: full Italia, API access basic, 1k query/mese

### Compliance ramp aggiuntivo

- **DPIA** estesa con consumer scenarios
- **Cookie consent** banner consumer-grade
- **Customer support** scalable (FAQ + chatbot + tier-1 support)
- **GDPR data subject requests**: aspettati 5-20/mese a scale consumer

### Risks

- Consumer churn alta (B2C SaaS difficult)
- Garante visibility crescente
- Maps/Google attention se grow public

### Skip se:
- Cash flow B2B sufficient (€30k MRR è già un business sostenibile)
- Compliance overhead consumer è troppo
- Garante action contra concorrente fa rumore

---

## Risk register MVP

| Rischio | Probabilità | Severity | Mitigation |
|---|---|---|---|
| Bright Data dataset coverage Italia insufficient | 25% | Alto | Sample test pre-purchase + GMP backfill |
| OMI legal opinion 🔴 | 30% | Medio | Switch a proxy listings (Idealista API) |
| Garante audit pre-revenue | 5% | Alto | Conservative compliance da inizio |
| Concorrente entry (Atoka pivot) | 15% | Medio | Move-fast, fokus B2B niche |
| Selector regression major | 90% (in 12 mesi) | Medio | Telemetry R10 + fork gosom |
| Customer concentration (top 3 = >50% MRR) | 70% | Medio | Diversifica acquisition |

---

## Total cost MVP path (12 mesi)

| Fase | Cost |
|---|---|
| Fase 1 (mesi 1-2) | €12.500-21.500 |
| Fase 2 (mesi 3-4) | €14.500-25.500 |
| Fase 3 (mesi 5-6) | €23.500-34.000 |
| Fase 4 (mesi 7-12) | €55.000-100.000 |
| **Totale anno 1** | **€105.500-181.000** |

**Revenue anno 1 stimato**:
- Fase 2: €1.500-7.500 × 2 mesi = €3.000-15.000
- Fase 3: €5.000-15.000 × 2 mesi = €10.000-30.000
- Fase 4: €15.000-30.000 × 6 mesi = €90.000-180.000
- **Totale anno 1**: **€103.000-225.000**

→ Break-even possibile entro fine anno 1 SE Fase 3 + 4 sono on-track.

**ROI anno 2**: net positive, scalable.

---

## KPI critici da tracciare

| KPI | Target Mese 6 | Target Mese 12 |
|---|---|---|
| Paying customers | 5-10 | 20-40 |
| MRR | €3.000-7.000 | €15.000-30.000 |
| Churn rate mensile | <10% | <5% |
| Records in DB | 500k-1M | 3M-5M |
| Snapshot frequency | Settimanale top 20 città | Settimanale top 50 città |
| Coverage Italia | 50% | 90%+ |
| Compliance incidents | 0 | 0 |
| Dev velocity (story points/sprint) | establishing | stable |

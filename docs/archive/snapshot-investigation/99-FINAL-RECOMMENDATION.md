# 99 · FINAL RECOMMENDATION — sintesi cross-document

Sintesi esecutiva delle 4 iterazioni del loop. Da leggere PRIMA degli altri
file. Contiene: la verità, le tre decisioni che bloccano tutto, e la
sequenza esatta delle prossime 4 settimane.

---

## La verità in 5 frasi

1. **Costruire uno snapshot Italia full-coverage da Ghost Map Pro single-user è**
   impractical**: 18-36 mesi sustained con 70%+ probabilità di Google
   account ban entro 6 mesi.

2. **La codebase Ghost Map Pro è eccellente per delta refresh** (top 50
   città settimanali) ma non per bootstrap iniziale.

3. **Il bootstrap T₀ va comprato** (Bright Data $5-8k per 3M records con
   2-4 settimane sales) o orchestrato distribuito (gosom + 5-10 macchine
   + proxy residenziali, €160-400 + 8-14 giorni).

4. **La compliance vera costa €25-50k anno 1** (3x il primo abbozzo) e
   include OMI legal opinion (€4-8k, 1-3 mesi), DPIA obbligatoria, DPO
   outsourced, erasure operativo.

5. **Il break-even realistico è anno 2**, non anno 1. Per arrivarci serve
   un Polizei C (B2B-only restricted, 10-25 enterprise customers entro
   Mese 12) — non public consumer launch.

---

## Le 3 decisioni umane che bloccano tutto

### 🚦 Decisione 1: Budget compliance reale

**Numero da committare**: €30.000-50.000 nei primi 12 mesi.

Se pre-revenue puoi mettere questo capitale (cash o investor):
- ✅ Procedi con piano compliance-first (Opzione A)
- ✅ DPIA, DPO, OMI legal opinion all'inizio
- ✅ Privacy policy production-grade
- ✅ Audit di sicurezza pre-launch

Se NON puoi:
- 🟡 Procedi con Opzione C ridotta: B2B-only, 5-10 customers, custom DPA
  per ognuno (skip public privacy policy elaborate)
- 🟡 €10-15k compliance baseline (ridotto ma non zero)
- ❌ NON procedere con consumer launch

### 🚦 Decisione 2: OMI legal opinion (timing)

OMI è il blocker normativo maggiore. Le opzioni:

**A: legal opinion subito (€4-8k, 1-3 mesi)**
- Se 🟢: OMI è asset principale del prodotto
- Se 🟡: usi OMI con caveat "indicative pricing"
- Se 🔴: drop OMI, switch a Idealista API o partner immobiliare

**B: skip OMI nel V1, integra in V1.5**
- Lanci più veloce
- Manca il "real estate cross-correlation" che è il differenziatore vs Atoka
- Decisione: OK se hai customer demand validated WITHOUT OMI

**C: parallel: legal opinion + V1 senza OMI**
- Se 🟢 → V1.5 ha il feature più potente
- Se 🔴 → mai integrato, no waste
- **Raccomandato**: questa opzione

### 🚦 Decisione 3: Modello di acquisizione customer

**Opzione X: Solo founder sells (TU)**
- Cost: €0 sales hire
- Output: 1-3 customers Mese 6, 5-10 Mese 12
- Trade-off: TU non puoi anche sviluppare full-time

**Opzione Y: Hire commercial sales person Fase 3**
- Cost: €15-21k/anno + commission
- Output: 5-10 customers Mese 6, 20-30 Mese 12
- Trade-off: management overhead + onboarding tempo

**Opzione Z: Co-founder commercial**
- Cost: equity (10-30%)
- Output: best alignment, longest commitment
- Trade-off: dilution, finding right person è hard

**Raccomandato**: parti X, hire Y in Fase 3 se cash flow lo permette.
Z è ideale ma rare.

---

## Il piano: 4 settimane prossime

### Settimana 1 — Decisioni e setup parallelo

**Tu (parallel work, 50/50 split tempo)**:

#### Track A: Decisioni
- Mandato a legale per OMI opinion (€4-8k, response 1-3 mesi). **Avvia subito.**
- Decisione budget compliance (Decisione 1)
- Decisione: parti subito su PoC, customer interviews paralleli

#### Track B: PoC setup
- Crea folder `~/projects/opportuni-poc/`
- Setup Postgres+PostGIS+TimescaleDB su Hetzner CX22 (€4)
- Setup Cloudflare Worker basic upload endpoint
- Setup Next.js boilerplate

**Output settimana 1**: legal opinion ordinato, infra ready.

### Settimana 2 — PoC core

**Tu (full-time PoC)**:
- Modifiche GMP: `sync_to_opportuni` action + UI consent
- Schema Postgres definitivo
- Diff engine implementation
- ATECO mapping basic table

**Parallel TU sales**:
- 10 customer interview emails sent (target: catene retail, consulenti
  franchising, geomarketing agencies)
- 3-5 calls scheduled

**Output settimana 2**: PoC infra completo, primi 3-5 calls done.

### Settimana 3 — Snapshot Milano

**Tu**:
- T₀ run Milano via GMP (5 categorie, 18-36 ore continue)
- Verifica data quality + iterate ATECO mapping
- Frontend dashboard skeleton + map view

**Output settimana 3**: T₀ Milano in DB, dashboard MVP.

### Settimana 4 — T₁ + Demo

**Tu**:
- T₁ run Milano (settimana dopo T₀)
- Diff engine run T₀→T₁
- Dashboard delta view
- Demo video + writeup risultati

**Customer interviews**:
- 5 calls completate
- Decision memo: customer feedback summary

**Output settimana 4**: PoC complete + customer validation.

### Decisione finale post-settimana 4

In base a:
1. PoC tecnico funziona (output del decision memo)
2. Customer interviews danno verde (5+ "yes I'd pay")
3. OMI legal opinion (in arrivo, può tardare)

→ Decision GO/NO-GO per Fase 1 MVP.

---

## Cosa NON fare nelle prossime 4 settimane

- ❌ NON spendere €5-8k Bright Data prima del PoC
- ❌ NON setup full-Italy bootstrap
- ❌ NON cercare di customer-launch consumer
- ❌ NON ignorare compliance "fixerò dopo"
- ❌ NON spendere su sales hire prima di validation
- ❌ NON skip customer interviews per fokus on dev
- ❌ NON spendere Atoka per benchmark (€10k+ overspend)
- ❌ NON build ATECO ML classifier (per ora mapping manuale)

---

## Stack tech canonical (decisione consolidata)

```
SCRAPING        Ghost Map Pro (delta) + gosom self-host (bootstrap eventuale)
                + Bright Data Marketplace (commercial bootstrap)

STORAGE         Postgres 16 + PostGIS 3.4 + TimescaleDB
                Hosted: Hetzner CX42 (€13/mese) o Supabase Pro ($25/mese)

API             Hasura GraphQL (auto-generated) o pg-rest
                Cloudflare Workers per ingestion endpoints

AUTH            Clerk (free <10k MAU) o Supabase Auth

FRONTEND        Next.js 15 + React + TypeScript
                MapLibre GL JS + deck.gl
                Tailwind + shadcn/ui
                Vercel deploy

BILLING         Stripe (subscription tier)

OBSERVABILITY   Sentry (free tier) + PostHog (free tier)

EMAIL           Resend (3k/mese free)

COMPLIANCE      iubenda (privacy/cookie) + manual T&S
                + DPO outsourced
```

**Cost stack production (V1 GA)**: ~€100-200/mese fixed.

---

## Documenti prodotti dal loop (riferimenti)

```
docs/snapshot-investigation/
├── 00-INDEX.md                            ← navigazione
├── 01-conversation-recap.md               ← storia precedente completa
├── 02-codebase-capabilities.md            ← cosa GMP fa per snapshot
├── 02-codebase-capabilities-steelman.md   ← 7 critiche brutali
├── 03-github-solutions.md                 ← gosom, Crawlee, omkarcloud
├── 03-github-solutions-steelman.md        ← 9 critiche, numeri rivisti
├── 04-paid-data-providers.md              ← BD, Outscraper, Apify
├── 04-paid-data-providers-steelman.md     ← 9 critiche, TCO realistico
├── 05-compliance-matrix.md                ← GDPR, ToS, sui generis, OMI
├── 05-compliance-matrix-steelman.md       ← 11 critiche, costi 2-3x
├── 06-poc-architecture.md                 ← PoC 2-3-4 settimane
├── 06-poc-architecture-steelman.md        ← 10 critiche
├── 07-mvp-roadmap.md                      ← Fase 1-5, timeline 12+ mesi
├── 07-mvp-roadmap-steelman.md             ← 10 critiche, break-even Y2
└── 99-FINAL-RECOMMENDATION.md             ← QUESTO DOCUMENTO
```

---

## Numeri finali sintetizzati

### Costo total path PoC → V1 GA
- PoC: €0-500 (free tier + GMP esistente)
- Fase 1 (V0 internal, 2 mesi): €12.500-21.500
- Fase 2 (V1 closed beta, 2 mesi): €14.500-25.500
- Fase 3 (V1 GA, 2 mesi): €30.000-40.000 (steelman-corrected)
- **Total mesi 0-6**: **€57.000-87.500**

### Revenue target
- Mese 6: €3-7k MRR (2-5 customers)
- Mese 12: €15-25k MRR (15-25 customers)
- Anno 2: €30-50k MRR (50-100 customers)

### Break-even
- **Realistic**: Mese 18-24
- Pessimistic: Mese 30+
- Optimistic: Mese 12-15

### Risk-adjusted decision
- **Probabilità SUCCESS** (sustainable B2B SaaS €30k+ MRR a 24 mesi): **40-55%**
- **Probabilità FAIL** (chiusura/pivot pre-break-even): **25-35%**
- **Probabilità EXTENSION** (più tempo serve): **20-25%**

→ Investmento di tempo (12-18 mesi full-time TUO) + capitale (€57-87k) per
una probabilità ~50% di B2B SaaS sostenibile. **È una scelta ragionevole**
se hai runway personale + tolleranza al rischio.

---

## La risposta alla domanda originale

> "creare un PoC ed MVP per ottenere uno snapshot strutturato di ogni
> business da Google Maps, in tempo utile"

**SI è possibile**, ma:

- **Snapshot Italia full**: SI, in 8-14 giorni con bootstrap distributed
  (gosom + cluster) o 1-2 giorni con Bright Data ($5-8k)
- **Snapshot single city**: SI, GMP da solo in 1-3 giorni di scraping
- **Snapshot a refresh continuo**: SI, GMP + utenti opt-in + cloud workers
  delta
- **PoC dimostrabile**: SI, in 3-4 settimane focus, €0-500
- **MVP vendibile B2B**: SI, in 6-9 mesi, €30-90k
- **MVP vendibile consumer**: NO senza prima validare B2B (compliance
  troppo costosa)

**La sequenza giusta è**:

1. PoC singola città (Milano) — 3-4 settimane
2. Customer validation 5-10 interviews — paralleli
3. Decisione GO/NO-GO basata su data + customer signal
4. Se GO: bootstrap commerciale dataset (Bright Data $5-8k) + V0 internal
5. Closed beta 3-5 customers — Fase 2 (mesi 3-4)
6. V1 GA B2B restricted — Fase 3 (mesi 5-6)
7. V1.5 expansion (ATECO ML, OMI overlay) — Fase 4 (mesi 7-12)
8. Eventuale V2 consumer dopo break-even — anno 2+

---

## Last word

Il loop ha prodotto **8 documenti** e **6 steelman**. Il messaggio
condensato è:

> Il prodotto è fattibile, ma non è "easy mode". Richiede capitale (€60-90k
> nei primi 6 mesi), tempo (12-18 mesi a break-even), compliance discipline
> (€25-50k/anno), e accettare che la maggior parte del valore differenziante
> verrà DOPO il primo anno (ATECO ML + OMI + trend + customer feedback loop).

Il PoC è il primo gate decisionale. Se TI convince a 4 settimane, gli altri
gate sono tutti raggiungibili. Se NON ti convince, hai speso €500 e 4
settimane per imparare un truth importante senza bruciare €50k.

**La prossima azione concreta**: lunedì mattina manda email a 1-3 legali
specializzati per OMI opinion. Tempo investito: 2 ore. Costo: €0 fino a
sign engagement letter.

E inizia il PoC.

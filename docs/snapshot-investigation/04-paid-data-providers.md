# 04 · Paid data providers per bootstrap legale

Acquistare lo snapshot iniziale (T₀ Italia 3M businesses) invece di
self-scraperlo. Confronto onesto con il piano gosom self-hosted di T2.

---

## Sommario verdetti

| Provider | $ / 1k places (basic) | $ / 1k enriched | 3M costo basic | License redistribuzione | Verdetto |
|---|---|---|---|---|---|
| **[Bright Data Marketplace](https://brightdata.com/products/datasets/google-maps)** | **$1.50** | n/a | **~$4.500** | ✅ commercial | 🟢 **Top pick** |
| **[Apify microworlds](https://apify.com/microworlds/crawler-google-places)** | $1.50 | with email ~$3 | $4.500 | ✅ commercial | 🟢 Solido |
| **[Apify compass](https://apify.com/compass/crawler-google-places)** | $4.00 | depends | $12.000 | ✅ commercial | 🟡 Costoso |
| [Outscraper](https://outscraper.com/google-maps-scraper/) | $3.00 | $14.00 (full) | $9.000 / $42.000 | ✅ commercial | 🟡 Doppio prezzo per enriched |
| [DataForSEO Google Maps SERP](https://dataforseo.com/pricing/serp/google-maps-serp-api) | ~$2.00 | varia | ~$6.000 | ✅ commercial | 🟡 Decente |
| [SerpAPI](https://serpapi.com/google-maps-api) | $50/1k searches | n/a | ~$150.000 | ✅ commercial | 🔴 Out of scope (per query, non per place) |

**Confronto self-hosted gosom (Turn 2 steelman)**: €160-400 + 8-14 giorni + 5-10 ore/mese maintenance.

---

## 1. 🟢 Bright Data Marketplace (top pick)

### Specs

- **URL**: <https://brightdata.com/products/datasets/google-maps>
- **Pricing**: a partire da **$1.50/1k records** (in alcune offerte $2.50 base con sconti volume)
- **Formati**: JSON, CSV, Parquet
- **Refresh**: dataset si possono scaricare aggiornati (variabile per dataset; alcuni mensili, altri settimanali)
- **Catalogue base**: "Over 191M records" worldwide
- **Coverage Italia**: confermata coverage Europa, Italy specifico verificabile via sample
- **Commercial license**: ✅ esplicitamente permessa per uso commerciale (incluso SaaS)

### Cosa contengono i record

Sample dataset disponibile su [github luminati-io](https://github.com/luminati-io/Google-Maps-dataset-samples) — campi tipici:
- `place_id`, `name`, `category` (Maps category, NON ATECO)
- `address`, `city`, `state`, `postal_code`, `country`
- `latitude`, `longitude`
- `phone`, `website`
- `rating`, `reviews_count`
- `hours` (opening hours)
- `photos`
- `permanently_closed` flag

NON contiene:
- ❌ Email (solo se enrichment paid extra)
- ❌ ATECO classification (mapping da Maps category a ATECO è lavoro nostro)
- ❌ P.IVA / Codice Fiscale
- ❌ Storia aperture/chiusure pre-snapshot

### Cost projection per Italia

```
Italia "active business POIs" via Maps    ≈ 3.000.000
× $1.50/1k                                = $4.500
+ enrichment opzionale (es. email)        ≈ $3.000-5.000
─────────────────────────────────────────────────
Bootstrap T₀ Italia: $4.500-9.500
```

### Vantaggi vs gosom self-host

| Voce | Gosom self-host | Bright Data Marketplace |
|---|---|---|
| Setup | 3-7 giorni dev | **1 giorno** (download + ETL) |
| Tempo bootstrap | 8-14 giorni run | **1-2 ore download** |
| Ban risk | Alto (Google detection) | Zero (loro hanno fatto il lavoro) |
| Fields completeness | 70-85% (selector regression) | **95%+ (curato)** |
| Maintenance | 5-10 ore/mese | Zero (ti mandano refresh) |
| Direct cost | €160-400 | $4.500-9.500 |
| Indirect cost (dev time) | ~40 ore × €/ora | ~5 ore × €/ora |

A €50/ora dev rate: gosom = €2.000+ in tempo, Bright Data = €250 in tempo + $4.500 = total **€2.400 vs €4.700**.

A €100/ora dev rate: gosom = €4.000+ vs Bright Data €5.000. **Costo simile**, ma BD ha zero rischio + zero ban + dataset "official".

---

## 2. 🟢 Apify microworlds — il backup low-cost

### Specs

- **URL**: <https://apify.com/microworlds/crawler-google-places>
- **Pricing**: $1.50 / 1k places (base)
- **Pay-per-event**: Apify SDK v3 charge at place scraped
- **License commerciale**: ✅ permitted

### Pro vs Bright Data
- Stessa fascia di prezzo
- Più granulare (puoi runnarlo su una città alla volta in dev mode prima di committarti al full Italia)
- Usa Apify cloud infra → no cloud setup tuo

### Contro
- Lock-in Apify ecosystem (paghi anche compute units)
- Refresh manuale (lo lanci tu)
- Quality control: meno ufficiale di Bright Data Marketplace

---

## 3. 🟡 Outscraper

### Specs

- **URL**: <https://outscraper.com/google-maps-api/>
- **Free tier**: 500 records/mese
- **Pricing**: $3/1k base, $14/1k full enriched
- **Pay-as-you-go**, no recurring

### Use case sweet spot
- Volumi piccoli (< 50k records)
- Test rapido senza commitment
- Subscription opzionale ($199/mese) per enriched tier

### Per Italia 3M
- Basic: $9.000 = **2x Bright Data**
- Enriched (email/photos): $42.000 = troppo

---

## 4. Strategia ibrida: bootstrap commercial + delta self-hosted

```
T₀ (mese 1):  Bright Data Marketplace → $4.500
              ↓
              dataset 3M places, 95% complete fields
              ↓
              import in Postgres + dedup + ATECO classification
              ↓
T₁+ (mensile): GMP + gosom workers per delta refresh
              ↓
              ~50-100k events/mese (aperture/chiusure detected)
```

**TCO anno 1**:
- Bootstrap one-time: $4.500
- Delta refresh self-hosted: €400/mese × 12 = €4.800
- Maintenance: 10h/mese × 12 = 120h × €/h
- **Totale**: ~$10.000 + tempo developer

**TCO anno 1 alternativo (full Bright Data)**:
- Bootstrap: $4.500
- 12 monthly refresh: $4.500 × 12 = $54.000
- **Totale**: $58.500

→ Hybrid è **5x meno costoso** di full-managed.

---

## 5. Quality dei dati commerciali vs self-scrape

### Forza Bright Data (dichiarata + verifiable)
- 95%+ field completeness (vs ~70% gosom post selector regression)
- `permanently_closed` flag affidabile (loro fanno multipass detection)
- Geocoding già pulito (lat/lng coerente con address)
- Timestamp dell'estrazione → puoi calibrare l'età del dato

### Limit reali
- Categoria Maps ≠ ATECO. Devi mantenere mapping tabella (es: "Italian Restaurant" → "56.10.11").
  - Effort: 2-3 giorni con LLM-assisted mapping + manual review
- Bright Data NON garantisce "tutti i POI Italia" — è un sample esteso. Coverage gap atteso 5-15%.
  - Mitigazione: usa GMP + gosom per coverage gap targeted post-bootstrap.

---

## 6. Decisione di acquisto: cosa chiedere a Bright Data sales

Prima di committarti, brief al sales:

1. **Sample Italia**: 1.000 records gratis per QA fields completeness sui tuoi target ATECO
2. **License redistribuzione**: "i dati possono essere ridistribuiti come parte di un SaaS commerciale italiano (mappa di densità + analitica) con attribuzione 'data partner'?"
3. **Refresh model**: "Italia complete dataset, monthly refresh, prezzo per 12 mesi committed?"
4. **Delete on request**: come gestire data subject erasure (per ditte individuali)?
5. **Dispositivo P.IVA**: separano persone giuridiche vs ditte individuali nel dataset?

Tempo expected: 1 settimana per sample + sales call + LOI.

---

## 7. Riassunto economico delle 3 strade

| Strategia | Bootstrap cost | Refresh annuale | Risk | Time-to-data | Verdetto |
|---|---|---|---|---|---|
| **A**: gosom self-host | €400 + 60h dev | €600/anno + 120h | Ban Google, selector regression | 8-14gg + setup | Cheap+slow+risky |
| **B**: Bright Data full | $4.500 | $54.000 | Vendor lock | 1-2gg | Easy+expensive |
| **C**: Hybrid (BD T₀ + GMP/gosom delta) | $4.500 + 60h dev | €5.000 + 120h | Vendor partial + selector | 1-2gg + setup | 🟢 **Best ROI** |

→ **Raccomandazione**: Strategia C.

Le decisioni di prodotto rimanenti sono trattate in `06-poc-architecture.md`.

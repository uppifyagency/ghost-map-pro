# 06 · STEELMAN — PoC architecture

Critica nuda della "PoC in 2 settimane".

---

## ⚔️ Steelman 1: "2 settimane sono sufficienti"

**Critica**:

Stima più realistica day-by-day:

- **Giorno 1-2 setup Postgres+PostGIS+TimescaleDB**: setup pulito = 1 giorno,
  ma debugging connection pooling + indici PostGIS + TimescaleDB hypertable
  config = +1 giorno. **Reale: 2-3 giorni**.

- **Giorno 3-4 ETL ISTAT**: il portale ISTAT espone shapefile ufficiali ma
  download richiede SDMX o portal manuale. SHP → PostGIS via `ogr2ogr` è
  standard ma se ci sono problemi di proiezione (EPSG 32632 vs 4326), perdi
  1 giorno. **Reale: 2 giorni**.

- **Giorno 5 GMP modifications**: aggiungere handler + consent UI è
  semplice MA testarlo end-to-end (popup, message routing, error handling)
  non è triviale. **Reale: 2 giorni**.

- **Giorno 6-7 snapshot Milano**: il primo run scoprirai bug. Re-run.
  Scoprirai altri bug. Re-run. **Reale: 3-4 giorni** wall-clock per
  snapshot di qualità decente.

**Total settimana 1 reale**: 9-11 giorni di lavoro = **~2 settimane piene**.

Settimana 2 con dashboard + diff + T₁ + memo = **~2 settimane**.

**Total realistico**: **3-4 settimane di full-time focus**. Se hai job
parallelo, **6-8 settimane**.

---

## ⚔️ Steelman 2: "Single-dev può fare tutto questo"

**Critica**:

Lo skillset richiesto include:
- **Postgres + PostGIS + TimescaleDB**: GIS, time-series, query optimization
- **Next.js + MapLibre + GeoJSON**: frontend GIS
- **TypeScript Cloudflare Worker**: edge runtime
- **GMP MV3 internals**: già conosci
- **ETL/scripting**: pulito da messy data sources (ISTAT)
- **DevOps**: deploy Hetzner, network, monitoring

Pochi single-dev sono full-stack su tutto questo. Più realistico:
- **Tu fai il backend + GMP integration** (forte qui)
- **Frontend dashboard**: o semplifichi (no MapLibre, solo tabelle), o
  esternalizzi (1 freelance €1-2k per 1 settimana)

**Implicazione**: budget per freelance frontend = €1-2k. O ridimensiona
dashboard (basic table + screenshot gen).

---

## ⚔️ Steelman 3: "GMP scrapa Milano 5 categorie in 3-5 ore"

**Critica**:

Numeri realistici per Milano:

```
Milano: 181 km², circa 250-300 grid points a 5km hex spacing
× 5 keyword categories × pagination 1.5 = ~1.500-2.250 query
÷ 14k req/giorno (ottimistico) = 6-12 ore continue
÷ 5k req/giorno (steady-state realistico) = 18-36 ore = 2-3 GIORNI continui
```

→ "3-5 ore" del documento principale è **3-7x ottimistico**.

**Implicazione**: la settimana 1 perde 2-3 giorni in più solo per il T₀.

---

## ⚔️ Steelman 4: "T₁ a 7 giorni produce eventi non triviali"

**Critica**:

In 7 giorni in una città come Milano:
- Aperture ATECO target: ~10-30 per categoria (turnover ~3-5%/anno → 1
  settimana = 0.06-0.1%/settimana)
- Chiusure: simile
- Name/category changes: rari, ~5-10 totali

**Total events realistici**: 50-150 eventi su 5.000-15.000 records.

Ma questi includeranno:
- **False positives "closed"**: businesses che esistono ma il T₁ snapshot
  non li ha visti per coverage incompleto. Aspettatevi 30-50% dei "closed"
  events siano false positives.
- **Hex Place ID changes**: 1-3% dei records cambieranno ID. Senza fuzzy
  matching, questi diventano "1 closed + 1 opened" = double false event.

**Eventi VERI net**: 30-80. Magari abbastanza per dimostrare il
mechanism, ma non abbastanza per "trend significative".

**Implicazione**: il PoC dimostra il **mechanism**, non il **valore di
business** (che richiede mesi di dati per emergere).

---

## ⚔️ Steelman 5: "ATECO mapping di 50-100 entries è sufficient per Milano"

**Critica**:

Maps ha **>4.000 categorie distinte** globalmente. Per Milano + 5 macro:
- Probabilmente 200-500 raw_category distinte
- Mapping 50-100 entry = coverage 30-50%
- 50-70% dei records resteranno "uncategorized" → drop dal display

**Implicazione**: dashboard mostra solo metà dei records.

**Mitigazione**: estendi mapping iterativamente durante PoC. Aggiungi 30-50
entries dopo aver visto i raw_category effettivi del primo snapshot.

**Effort aggiuntivo**: +1 giorno.

---

## ⚔️ Steelman 6: "Cloudflare Worker upload endpoint è sicuro"

**Critica**:

Senza authentication robusta:
- Chiunque può POST batch fake records al tuo endpoint
- Pollution del DB
- DoS amplification

**Mitigazioni richieste**:
- API key per ogni utente GMP che condivide
- Rate limiting per IP/user
- Schema validation server-side
- Anti-replay token

**Effort**: 1-2 giorni dev addizionali.

---

## ⚔️ Steelman 7: "Hetzner CX22 €4/mese basta"

**Critica**:

Postgres + PostGIS + TimescaleDB su CX22 (2 vCPU, 4 GB RAM) regge il PoC
ma:
- 15k records Milano con index PostGIS: ~50-200 MB. OK.
- Ma con history events + materialized view + dashboard query: ~500MB-1GB
- 2 vCPU sufficienti per single-user PoC, **non** per multi-user demo
- RAM 4GB è il minimo Postgres+ts decent. Su query complesse va in swap

**Per PoC singolo-utente**: OK. **Per PoC con 5-10 testimoni concurrent**:
serve CX42 (€13/mese).

**Mitigazione**: parti CX22, upgrade se serve.

---

## ⚔️ Steelman 8: "False positive 'closed' non rovinano la demo"

**Critica**:

Se il PoC mostra "30 chiusure di ristoranti in 7 giorni" ma 50% sono false
positive, il dato è inutile per la demo. Stakeholder/investitori vedranno
"30 closed", calcoleranno "1.5x annual rate", ma è artefatto.

**Mitigazione critica**:
- Marca eventi `closed` con `confidence` score (NON binary)
- Mostra solo eventi `confidence > 0.7` in dashboard demo
- Per il PoC, considera saltare il calcolo "closed" del tutto se coverage
  non è completo. Mostra solo `opened` + `name_changed` (eventi positivi
  con high confidence).

**Effort**: +1 giorno per confidence scoring.

---

## ⚔️ Steelman 9: "Hex Place ID secondary fuzzy matching = 1 giorno"

**Critica**:

Fuzzy matching robusto richiede:
1. Normalize nome (lowercase, strip "S.r.l.", "SAS" suffix)
2. Normalize indirizzo (typo tolerance, abbreviazioni "Via" vs "V.le")
3. Spatial match (lat/lng entro 100m)
4. Combinare i 3 criteri con threshold

Implementare 1) e 4) in PostgreSQL con `pg_trgm` extension è 1-2 giorni.
Tuning per ridurre false matches è 2-3 giorni in più.

**Realistic**: 3-5 giorni dev for production-quality fuzzy matching.

Per il PoC: **versione dumb** = `LOWER(name) + comune_istat` come hash key.
Funziona 60-70%. Acceptable per PoC, **non** per MVP.

---

## ⚔️ Steelman 10: "Decision memo a fine PoC è clear"

**Critica**:

Il decision memo proposto ha 6 punti, ma il vero criterio decisionale è
business, non tecnico:

- Tecnico: "il sistema funziona?" → probabilmente SI dopo 3-4 settimane
- Business: "il prodotto vale?" → richiede customer interviews, non solo dato

**Mancante nel PoC**: validazione customer.

Suggerimento: parallel track durante PoC = 5-10 customer interview con
target persona (consulenti franchising, agenzie immobiliari, retail
chain, geographer). Domanda chiave: "se avessi questo dato, quanto
pagheresti?"

**Effort aggiuntivo**: 1-2 settimane di interviews + dossier (fattibile in
parallelo se non sei full-time sul codice).

---

## Sintesi: il PoC realisticamente è...

| Voce | Pre-steelman | Post-steelman |
|---|---|---|
| Timeline | 2 settimane | **3-4 settimane** full-time, 6-8 part-time |
| Effort dev | 1 persona | **+ 1 freelance frontend €1-2k** |
| Cost cloud | €5/mese | **€10-20/mese durante PoC** |
| Snapshot Milano time | 3-5 ore | **18-36 ore continue, 2-3 giorni** |
| Eventi T₀→T₁ realistic | "non triviali" | **30-80 net (con confidence filter)** |
| ATECO mapping coverage | 50-100 entries | **+30-50 iterative** |
| Schema diff | "1 giorno" | **3-5 giorni** for production-quality |
| Cost addizionale auth/security | 0 | **1-2 giorni dev** |
| Customer validation | non incluso | **5-10 interviews paralleli** |

### Decisioni che lo steelman impone

1. **Estendi timeline a 4 settimane** o accetta che 2 settimane producano
   un PoC "fragile but demonstrable".
2. **Saltare il calcolo `closed` events** se coverage incompleto. Focus su
   `opened` + `name_changed` (high confidence).
3. **Customer interviews IN PARALLELO** alla parte tecnica (anche se non
   nel codice).
4. **Budget €1-2k per freelance frontend** se non sei strong su Next.js +
   MapLibre.
5. **Fallback plan**: se a metà settimana 2 il PoC è in ritardo, accetta
   "no T₁" e demo solo T₀ + diff sintetico mock-up. Demonstrate il
   mechanism, even if without real T₁ data.

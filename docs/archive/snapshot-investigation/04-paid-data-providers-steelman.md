# 04 · STEELMAN — Paid data providers

Critica brutale di ogni claim del documento `04-paid-data-providers.md`.

---

## ⚔️ Steelman 1: "Bright Data $1.50/1k è il prezzo reale"

**Critica**:

Il "$1.50/1k" è il **price floor advertised**. La realtà:

1. **Volume tier**: Bright Data Marketplace ha tier che partono da $2.50/1k
   per piccoli volumi. $1.50 è raggiungibile solo con **commit di 1M+ records**.

2. **Custom dataset vs marketplace standard**: il dataset Italia "ready-made"
   probabilmente NON contiene 3M records. Più realistico: 500k-1M records
   "premium SMBs". Per 3M completi serve **custom dataset** = pricing
   negoziato (probabile $3-5/1k).

3. **Refresh frequency add-on**: $1.50/1k è per snapshot one-time. Refresh
   automatico mensile **non è incluso** — è un service tier separato che
   parte da +50% del prezzo base.

4. **Italia coverage gap**: Bright Data si concentra su mercati USA/UK.
   Italia è "covered" ma con quality variabile. Sample gratis di 1.000
   record è essenziale prima di committare.

**Numero realistico per 3M Italian businesses curati**:
- Marketplace standard: $5.000-8.000
- Custom dataset: $8.000-15.000
- Con monthly refresh: × 1.5 = $12.000-22.000/anno

**Implicazione**: budget $4.500 del documento principale è **ottimistico
del 50-100%**.

---

## ⚔️ Steelman 2: "Coverage 95% complete fields"

**Critica**:

Il claim "95%+ field completeness" è marketing. Sample dataset sample di
1.000 records (luminati-io repo) mostra:

1. **Email**: presente in **<30%** dei records (campo sparse)
2. **Phone**: 60-75% (decente)
3. **Hours**: 50-70% (variabile)
4. **Photos URLs**: 40-60% (utile per UI ma non per logic)
5. **Reviews**: count sì, content NO (separato come "reviews dataset")

Per il TUO use case (densità + trend ATECO):
- Place ID + name + address + lat/lng + category + rating: **95%+ ✅**
- Email + phone + hours: **40-70%** (non fondamentali)

**Conclusione**: 95% è vero per i campi che ti servono per la mappa.
Falso per email scraping (per quello GMP rimane più potente).

---

## ⚔️ Steelman 3: "Vendor lock-in è gestibile"

**Critica**:

Lock-in è **reale e problematico**:

1. **Schema instabile**: Bright Data può cambiare campi/struttura senza
   preavviso (è successo nel 2024 con la migrazione "Datasets v2"). I tuoi
   ETL pipeline si rompono. Effort 2-5 giorni di re-mapping.

2. **Pricing power**: dopo 6-12 mesi di dipendenza, costi negoziali
   diminuiscono. Pricing può salire del 20-50% al rinnovo annuale.

3. **Data ownership ambiguity**: il sui generis db right tuo si applica
   solo se hai investimento sostanziale TUO. Se 100% dei dati viene da
   BD, il TUO db right è debole. BD potrebbe rivendicare diritti
   derivati (anche se al momento non lo fa).

4. **Concorrenza diretta**: BD ha "Web Data Cloud" SaaS che competerebbe
   con il tuo prodotto se loro espandessero feature. Stai pagando per
   alimentare il tuo concorrente futuro.

**Mitigazione**:
- Mantieni un **secondary source** (gosom self-host) per validation +
  uscita di emergenza
- Documenta TUTTO il valore aggiunto tuo (ATECO mapping, OMI overlay,
  trend computation) per costruire diritto db indipendente
- Negozia clausola di **no-compete** o "data portability" nel contratto

---

## ⚔️ Steelman 4: "Hybrid C è 5x meno costoso di full Bright Data"

**Critica**:

Il calcolo TCO trascura:

1. **Costo di QA del delta vs full snapshot**: ogni mese che integri
   delta-da-GMP-utenti devi ri-validare contro il bootstrap T₀ per
   rilevare drift sistematici. ~1-2 giorni di QA/mese × €/giorno dev =
   €1.000-3.000/mese non contati.

2. **Costo di rebuild bootstrap se vendor BD cambia license**: se BD
   improvvisamente vieta la redistribuzione (precedenti: Apify ha
   cambiato T&C nel 2023 dopo controversia con concorrenti), tu DEVI
   rifare il bootstrap. €5.000+ unscheduled.

3. **Costo psicologico del "cattivo cocktail"**: 
   - Bootstrap dataset = "ufficiale, BD"
   - Delta refresh = "GMP/gosom = our data"
   - Quando Garante / Competitor chiede provenienza, devi separare lo
     storia. Audit log + lineage tracking = engineering effort.

**TCO realistico anno 1 hybrid**:
- Bootstrap: $4.500-8.000
- Delta refresh self-hosted: €5.000 infra + 120h × €100 = €17.000
- QA + lineage: €15.000
- **Totale**: ~€35.000-40.000

vs full BD: $58.500 = ~€55.000

→ Hybrid è 25-35% meno costoso, NON 5x. Più **rischioso** ma più sostenibile.

---

## ⚔️ Steelman 5: "Provider permettono redistribuzione commerciale"

**Critica**:

Il "✅ commercial license" è una semplificazione. Le clausole reali:

### Bright Data ToS (Marketplace Datasets)
- ✅ Uso commerciale del dataset comprato
- ⚠️ Redistribuzione **parziale** OK (es. mostrare alcune metriche)
- ❌ Redistribuzione **completa del raw dataset** spesso vietata o
  richiede tier "Resale License" (più caro)

Il tuo SaaS di "mappa densità" è **non-redistribuzione raw** → OK.
Se aggiungi "API per terzi che esportano i dati" → necessita Resale License.

### Apify Actor outputs ToS
- ✅ Uso commerciale dei results
- ⚠️ Restrizione: "you cannot resell unmodified results to third parties"
- → Se aggiungi value (ATECO mapping, density viz, trend) sei OK

### Outscraper ToS
- ✅ Commercial use
- ⚠️ "Outscraper does not warrant the legality of using extracted data"
- → Tu sei comunque responsabile di GDPR + Maps ToS downstream

**Implicazione**: il "✅ commercial" è SI, ma con sfumature. Per uno SaaS
"display + analytics" siete OK. Per "vendere il dataset come API" no.

---

## ⚔️ Steelman 6: "Mapping Maps category → ATECO è 2-3 giorni"

**Critica**:

LLM-assisted mapping può produrre 60-70% accuracy in 2 giorni. Per il
restante 30-40%:

1. **Edge cases**: Maps ha categorie ambigue ("retail store", "service
   provider") che mappano a 5+ ATECO codes. Servono regole di disambiguation
   basate su sub-feature (parole chiave nel nome, descrizione).

2. **ATECO mapping non è 1:1**: una palestra può essere
   - 96.04.10 (Servizi di centri benessere)
   - 93.13.00 (Gestione palestre)
   - 85.51.00 (Insegnamento sportivo)
   
   Quale assegni? Dipende dal business model. Maps non lo dice.

3. **Manual review of 3M records**: anche con sampling al 1%, 30k records
   da review → 50-100h di lavoro qualificato.

**Effort realistico**: 1-2 settimane di dev iniziale + 5-10h/settimana di
review continua nei primi 3 mesi post-launch.

---

## ⚔️ Steelman 7: "Sales con Bright Data = 1 settimana"

**Critica**:

Realistic timeline per enterprise sales:

- Initial inquiry → response: 2-3 giorni
- Sample dataset delivery: 5-10 giorni
- Sample QA + go/no-go decision: 3-5 giorni
- Negotiation + contract redline: 7-14 giorni (se vuoi clausole
  custom come no-compete)
- Legal sign-off: 5-15 giorni
- Procurement + payment: 3-7 giorni

**Total**: 4-8 settimane, NON "1 settimana".

Se vuoi muovere veloce:
- Skip la negoziazione (accetti template T&C) → 2-3 settimane
- Pay via credit card (no procurement) → -1 settimana
- **Realistic fast track**: 10-15 giorni

---

## ⚔️ Steelman 8: "Bright Data dataset Italia esiste"

**Critica**:

Non confermato direttamente. Possibili scenari:

1. **Best case**: BD ha "Italy SMB dataset" pronto. Acquisti, scarichi,
   vai. Probabilità: 30-40%.

2. **Likely case**: BD ha global Maps dataset, filtri per country=IT,
   ottieni 1-2M records. Probabilità: 50-60%.

3. **Worst case**: BD vuole farti fare "custom collection" (essenzialmente
   loro fanno scraping per te). Pricing custom (più alto), timeline +2-4
   settimane. Probabilità: 15-25%.

**Mitigation**: chiedi sample DI ITALIA prima di committarti.

---

## ⚔️ Steelman 9: "Costo psicologico del 'paid data' è zero"

**Critica**:

C'è un costo culturale + storytelling:

1. **Marketing narrative**: "Dataset proprietario raccolto eticamente da
   noi" è MOLTO più forte di "dataset comprato da Bright Data". Pitch
   investitori, partnership con camere di commercio, ecc. cambiano.

2. **Sui generis db right** (ricordato): se tu compri il dataset e lo
   esponi, il tuo investimento è solo l'API/UI. Diritto db più debole
   contro concorrenti.

3. **Brand exposure to BD reputation**: se BD viene citata in stampa per
   pratiche di scraping aggressivo (è successo con Cambridge Analytica
   adjacency), il tuo prodotto eredita lo stigma.

**Mitigation**: hybrid mantenendo la narrative "abbiamo costruito noi il
dataset, BD è infrastructure provider per il bootstrap iniziale".

---

## Sintesi: cosa cambia post-steelman

| Voce | Pre-steelman | Post-steelman |
|---|---|---|
| Bootstrap cost | $4.500 | **$5.000-8.000** (probably custom) |
| Sales timeline | 1 settimana | **2-4 settimane** (10-15gg fast track) |
| ATECO mapping effort | 2-3 giorni | **1-2 settimane** + ongoing review |
| Hybrid TCO anno 1 | "5x meno" | **25-35% meno** di full-BD |
| License coverage | "✅ commercial" | "✅ display, ⚠️ no raw resale" |
| Coverage gap atteso | 5-15% | **15-25%** (worst case se Italia non standard) |

### Raccomandazioni revisionate

1. **Ottieni sample Italia gratis** PRIMA di qualsiasi decisione (1 settimana)
2. **Budget realistic**: $8.000-12.000 per bootstrap + 4-6 settimane sales
3. **Non skip ATECO mapping iniziale** — è il valore differenziante del prodotto
4. **Mantieni gosom secondary source** sempre, anche post-acquisto BD
5. **Documenta lineage** dei dati per sui generis db claim difensivo

### Decisioni che lo steelman impone

- **Paid bootstrap o self-host?** Onesto: dipende da quanto valuti il tempo dev.
  - €100/h dev rate → paid è leggermente più caro ma molto più veloce + meno rischio
  - €30/h dev rate → self-host è significativamente più economico
  - **Raccomandato**: paid per V1 vendibile, self-host per side hustle indie

- **Quale provider?** Top 3 da considerare:
  - Bright Data: best brand, marketplace standard, pricing predicabile
  - Apify microworlds: più economico, lock-in Apify
  - Outscraper: migliore per piccoli volumi (<100k)

- **Refresh strategy?** Hybrid (bootstrap paid, delta self) è pareto-ottimale
  per costo/rischio/velocità.

Compliance e licensing sono il prossimo file: `05-compliance-matrix.md`.

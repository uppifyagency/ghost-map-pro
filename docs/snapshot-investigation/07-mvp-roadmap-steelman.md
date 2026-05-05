# 07 · STEELMAN — MVP Roadmap

Critica brutale dell'MVP roadmap.

---

## ⚔️ Steelman 1: "Anno 1 break-even possibile"

**Critica**:

Il calcolo assume tutti gli stretch goal:
- 5-10 customers Mese 6: ottimistico per cold-outbound B2B SaaS
- 20-40 customers Mese 12: assume 2-4x crescita Q4 senza dati

**Cone di realtà B2B SaaS Italia**:
- Sales cycle B2B average: 3-6 mesi (per €500-2k/mese contracts)
- Cold outreach conversion: 1-2% lead → demo, 10-20% demo → close
- Per 5 paying contracts in Mese 6: serve **outreach a ~300-500 prospect**
  iniziati nel Mese 1-2

**Implicazione**: se non hai sales infrastructure (CRM, LinkedIn Premium,
outreach automation), Fase 2 si allunga a 4-6 mesi invece di 2.

**Realistic timeline**: break-even fine **anno 2**, non anno 1.

---

## ⚔️ Steelman 2: "Outscraper Milano+Roma $1.500-2.000 è sufficient per V0"

**Critica**:

Stima:
- Milano core: ~120k POI Maps
- Roma core: ~150k POI Maps
- Total: ~270k records

A $3/1k Outscraper = $810. OK economicamente.

MA quality:
- Outscraper coverage Italia non garantito 95%
- Field completeness simile a Bright Data (rating, hours sparse)
- Refresh costs: $810 ogni volta. Per refresh settimanale top 50 città
  = ~$3.000/mese.

**Implicazione**: Outscraper per **bootstrap V0** ok ($810). Per **refresh
ongoing** non scala economicamente. Devi switchare a self-host (gosom)
o BD subscription.

---

## ⚔️ Steelman 3: "3-5 enterprise customers Fase 2 = realistic"

**Critica**:

Il target è dichiarato senza:
1. **Validated demand signal**: nessun customer interview pre-PoC fatto.
2. **Network**: hai 3-5 contatti caldi nei segmenti target?
3. **Sales skillset**: B2B enterprise sales NON è product dev. Servono
   ore di rigorous outreach + qualification + negotiation.

**Realistic outcome senza network**:
- Mese 3: 10-30 prospect contattati
- Mese 4: 2-5 demo done
- Mese 5: 1-2 verbal commits
- Mese 6: 1-2 signed contracts

**Implicazione**: Fase 2 produce 1-2 contracts (€500-2.000 MRR), non 3-5
(€1.500-7.500 MRR). Break-even si sposta.

**Mitigation**: warm intros prima del PoC. Fai 10 customer interviews
durante settimana PoC (parallel). Build pipeline DURING dev.

---

## ⚔️ Steelman 4: "Pricing €299-1.999 è giusto"

**Critica**:

Reference points B2B Italia:
- **Atoka**: enterprise tier €5k-15k/anno (€420-1.250/mese)
- **Cerved Market Intelligence**: €5k-20k/anno (€420-1.667/mese)
- **REGISTROAZIENDE.it**: pricing opaco, contract custom
- **Tu**: €299-1.999 = competitivo MA il mercato target non vede subito
  la differenziazione

**Pricing trap**:
- Troppo basso: customer percepisce "tool cheap" e svalutano value
- Troppo alto: lungo sales cycle + reluctance
- **Sweet spot Italian B2B**: €500-1.500 con annual discount

**Mitigation**: testa 2-3 price points nei primi 3-5 contracts. Adjust
dopo signal.

---

## ⚔️ Steelman 5: "Compliance budget €23.500 incluso in Fase 3"

**Critica**:

I €23.500 di Fase 3 includono "legal review €3-5k, security audit €5-8k".

**Mancano costi in Fase 3**:
- DPO ongoing 6 mesi: €3.000
- Privacy policy update per scale GA: €1.000
- Sub-processor DPA con Stripe + altri: €500-1.000
- Annual training compliance team: €500

**Realistic Fase 3 compliance**: €30.000-40.000.

---

## ⚔️ Steelman 6: "ATECO classifier ML in 4-6 settimane"

**Critica**:

Realistic timeline ML feature production-grade:
- Data labeling (2-5k examples manually labeled): 1-2 settimane
- Model training + validation: 1-2 settimane
- Production inference pipeline: 1 settimana
- Monitoring + retraining cron: 1 settimana
- Edge cases handling: 1-2 settimane
- **Total**: 6-9 settimane senior ML engineer

**Senza ML engineer in-team**:
- Contractor ML: €60-100/ora × 60-80 ore = €3.600-8.000
- Plus: tu devi onboardarlo + review code + gestire IP

**Realistic budget**: €5.000-12.000 per ATECO classifier production. Non
sono nei €15k-30k Fase 4 stimati.

---

## ⚔️ Steelman 7: "OMI overlay = 2-3 settimane se legal verde"

**Critica**:

Anche se legal è verde:
1. **OMI data manual download** dal portale Entratel: serve account SPID +
   procedura semestrale. Non automatizzabile facilmente.
2. **KML → PostGIS conversion**: ogni semestre, refresh manuale.
3. **Zona OMI mapping a comune**: in Italia ci sono comuni con 1 zona
   OMI vs comuni con 20+ zone. UI per drill-down zona = 1 settimana.
4. **Cross-correlation density × price**: SQL query non triviali, +1
   settimana di tuning.

**Realistic**: 4-6 settimane + ongoing semestrale maintenance.

---

## ⚔️ Steelman 8: "30-50 customers entro Mese 12 è target"

**Critica**:

Conversion funnel realistic:
- Top of funnel needed (Mese 7-12): 1.500-3.000 prospect
- Outbound capacity 1 person: 30-50 prospects/giorno × 120 giorni = 3.600-6.000
- → fattibile MA richiede focus 100% sales 6 mesi

**Implicazione**: dopo Fase 2-3 devi avere o:
- TUO 100% sales mode (perdi product dev velocity)
- O hire sales person (€2.500-3.500/mese stipend) — Fase 4 cost +€15-21k

**Realistic 30-50 customers Mese 12**: serve hire sales o accept lower
target (15-25).

---

## ⚔️ Steelman 9: "Concorrente Atoka non risponde"

**Critica**:

Atoka ha:
- Cerved backing (gigante data Italia)
- 6M company records
- Existing customer base
- API + dashboard maturi

Se entri come threat real, Atoka può:
- **Lower pricing** del 30-50% per prevenire churn
- **Add density viz feature** (tecnicamente è 2-4 mesi per loro)
- **Acquire/partnership con OMI directly** (e tu rimani indietro)

**Mitigation**: differenzia su **dimensioni che Atoka non copre**:
- Real-time delta (loro sono enterprise, refresh slow)
- Public-facing UX (loro è enterprise UI ostico)
- ATECO predictability/trend forecasting (loro ricevono solo current state)

→ La tua wedge deve essere chiara nei primi mesi prima che Atoka ti veda.

---

## ⚔️ Steelman 10: "Risk register è esaustivo"

**Critica**:

Mancano risks in `07-mvp-roadmap.md`:

| Rischio mancante | Probabilità | Severity |
|---|---|---|
| Founder/dev burnout (1-person team 12 mesi) | 50% | Alto |
| Tech co-founder needed but no equity to give | 30% | Alto |
| Brand reputation hit (Garante action visible) | 5% | Critico |
| Customer concentration: top 1 = >40% MRR | 40% | Medio |
| Bright Data raises prices 50% al renewal | 25% | Medio |
| GMP user contributors stop contributing | 60% | Basso (mitigated) |
| Maps account ban su scrape continuo | 30% | Medio |
| Postgres scaling crisis at 10M+ records | 20% | Medio |
| GDPR data breach incident | 5% | Critico |
| Customer churn early (DPA conflict) | 30% | Medio |

**Mitigation aggiuntiva**:
- Health check trimestrale sui top risks
- Insurance: cyber liability €1k/anno per pre-revenue
- Reserves: 3 mesi runway dopo break-even

---

## Sintesi: cosa cambia post-steelman

| Voce | Pre | Post |
|---|---|---|
| Break-even | Anno 1 | **Anno 2** (probabile) |
| Customers Mese 6 | 5-10 | **2-5** |
| Customers Mese 12 | 20-40 | **15-25** |
| Compliance Fase 3 | €23.500-34.000 | **€30.000-40.000** |
| ATECO ML | €0 (counted in dev) | **+€5.000-12.000** |
| Hire sales person | non considerato | **€15.000-21.000 Fase 4** |
| Total anno 1 cost | €105.500-181.000 | **€140.000-220.000** |
| Total anno 1 revenue | €103.000-225.000 | **€60.000-150.000** |

### Decisioni che lo steelman impone

1. **Estendi runway expectation a 18-24 mesi** prima di break-even.
2. **Validate demand DURING PoC** con 10+ customer interviews.
3. **Negotiate annual discount** B2B per ridurre churn early.
4. **Hire sales person Fase 3-4** se vuoi >10 customers Mese 12.
5. **Insurance + reserves**: budget 3 mesi extra runway.

### Realistic anno 1 outcome

- **Pessimistic**: €60k revenue, €180k cost = -€120k. Need investor or extend bootstrap.
- **Median**: €100k revenue, €160k cost = -€60k. Bootstrap-able if founder takes salary 0.
- **Optimistic**: €150k revenue, €140k cost = +€10k. Sustainable.

→ Probability di scenario: pessimistic 35%, median 50%, optimistic 15%.

### Cosa sicuramente VIENE CONFERMATO

- B2B-only restricted launch (Opzione C) è la giusta scelta strategic
- PoC → V0 → V1 closed beta → V1 GA è la sequenza right
- Bright Data per bootstrap è economically rational
- GMP per delta refresh resta valid
- Compliance NON skip-able

### Cosa va modificato dal piano principale

- Aggiungi customer interviews PARALLEL a PoC
- Aggiungi sales hire considerazione Fase 3
- Estendi compliance budget +30%
- Estendi timeline break-even a 18-24 mesi
- Aggiungi insurance + reserve in budget

**Conclusione steelman**: il piano è **realistico nei concetti, ottimistico
nei tempi e numeri**. Adjustment del 30-40% sui timeline + 25-30% sui
costi rende il piano credibile.

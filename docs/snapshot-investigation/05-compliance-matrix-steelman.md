# 05 · STEELMAN — Compliance matrix

Critica nuda di ogni claim del documento `05-compliance-matrix.md`.

---

## ⚔️ Steelman 1: "Cassazione 11272/2021 ti protegge"

**Critica**:

La sentenza dice che lo scraping NON è penale, MA:

1. **È civilmente azionabile**: Maps può citare per breach of contract (i
   loro ToS) e chiedere damages. Cassazione 11272 non blocca questa via.

2. **La sentenza riguardava un caso specifico** (LinkedIn vs hiQ italian
   parallel). I giudici futuri possono distinguere il tuo caso (mass
   scraping commerciale) da quello (data analytics enterprise).

3. **Garante 2024 guidance** ha sollevato l'asticella: scraping massivo
   per scopi commerciali deve rispettare opt-out signals + transparency.
   Failure → provvedimento amministrativo.

4. **Il tuo prodotto SaaS è high-visibility per definizione**. Più cresci,
   più target sei. Cassazione 11272 ti dà la via penale, non immunità
   civile.

**Verdetto**: la sentenza è una **base** non uno **scudo**. Mitigazioni
operative del documento principale restano necessarie.

---

## ⚔️ Steelman 2: "Sui generis db right ti protegge"

**Critica**:

Il diritto db sui generis ha **3 problemi pratici** mai discussi:

1. **Onere di prova è tuo**: per beneficiare devi DIMOSTRARE in giudizio
   l'investimento sostanziale. Audit log + ore + costi → richiede
   discipline OPS che molti startup non mantengono. Se non riesci a
   produrre evidence in tempo, la difesa cade.

2. **Soglia "sostanziale" è giurisprudenziale**: non c'è un €X minimo.
   Investimento di €5.000 può essere considerato sufficiente da un
   giudice e insufficiente da un altro. Inceretzza.

3. **Tutela contro estrazione **massiva**, non parziale**: un concorrente
   che scrapa 1000 records al mese (singoli, manuali) non viola il diritto
   db. Solo bulk-extract è azionabile. Le forme moderne di estrazione
   (LLM-assisted, distributed) possono restare sotto soglia.

4. **NON ti tutela contro Google** (già detto). Né contro fonti upstream
   (BD, Outscraper). Né contro data subjects che fanno erasure.

**Verdetto**: utile difesa contro concorrenti italiani diretti, **non**
contro stakeholder superiori.

---

## ⚔️ Steelman 3: "OMI legal opinion = €1.500-3.000"

**Critica**:

Stima ottimistica:

1. **Legali specializzati in dati pubblici/PA** sono pochi. Quelli buoni
   (es. studi specializzati Roma) costano €300-500/ora.

2. **Lavoro reale del legale**:
   - Review del SaaS proposto: 2-4 ore
   - Research giurisprudenza + provvedimenti AdE: 4-8 ore
   - Consultazione informale AdE (se necessaria): 4-8 ore
   - Drafting opinion + revisioni: 4-6 ore
   - Total: 14-26 ore × €300 = **€4.000-8.000**

3. **Outcome ambiguo**: il legale può rispondere "dipende, prudenzialmente
   non commerciale". Allora hai speso €4.000+ per ottenere "no, evita".

4. **Richiesta scritta a AdE**: tempo di risposta 30-60 giorni. Se non
   risponde, hai sempre il dubbio.

**Stima realistica**: €4.000-8.000 + 1-3 mesi di tempo.

---

## ⚔️ Steelman 4: "Erasure endpoint è 3-5 giorni dev"

**Critica**:

Un erasure endpoint robusto richiede:

1. **Identity verification** del richiedente (per evitare frodi):
   - Email verification + secondary check (PEC?, telefono?)
   - Per ditte individuali, può servire verificare CF/PIVA

2. **Cancellazione cascading**:
   - `businesses_current`: soft delete o hard
   - `business_events`: rimozione history → ma rompe le statistiche
     aggregate
   - **Tradeoff**: anonymize (mantieni stats) vs hard delete (perdi stats)
   - GDPR ammette pseudonymization come alternativa, ma serve fix design DB

3. **Audit trail dell'erasure**: Garante può chiedere dimostrazione.
   Devi loggare: chi ha richiesto, quando, cosa è stato cancellato.

4. **Edge case: erasure parziale**: utente vuole cancellare solo email,
   non l'intero record. Più granulare, più complex UI.

5. **Cross-system propagation**: se hai backup, search index, cache, log
   files... devi cancellare ovunque o documentare retention.

**Stima realistic**: 2-3 settimane di dev + testing + legal review.

---

## ⚔️ Steelman 5: "Schema is_individual_business è inferribile"

**Critica**:

Il tuo dataset Maps NON ti dice se un POI è ditta individuale o SRL.

1. **ATECO code non discrimina**: la stessa ATECO (es. 56.10.11
   "Ristorazione con somministrazione") può essere SRL, SAS, ditta
   individuale.

2. **P.IVA pattern non è deterministico**: il primo digit della P.IVA NON
   indica la forma giuridica. Servono check incrociati InfoCamere
   (paid).

3. **Inferenza euristica fragile**:
   - "Mario Rossi Trattoria" → likely individual (60-70% accuracy)
   - "ABC SRL" → likely company (95%+)
   - "Da Luigi" → ambiguous (40% individual)
   
   60-70% accuracy → 30% di ditte individuali misclassified → 30% di
   GDPR violations potenziali.

4. **Cross-check con Camera di Commercio**: per accuracy >95% serve query
   InfoCamere/Openapi.com per ogni record. €0.10/query × 3M = €300.000.
   Out of scope budget.

**Mitigazione realistica**: use **conservative default** = treat ALL
records as individual businesses for GDPR purposes. Higher compliance
but higher operational cost (più erasure requests, più PII handling).

---

## ⚔️ Steelman 6: "Privacy policy iubenda + 4-8h review è sufficient"

**Critica**:

Iubenda è un servizio di **template generation**. Output:
- Privacy policy semi-customizzata (form-based)
- Cookie banner pre-built
- Multi-language

**Limit di iubenda**:
1. **Non specializzato per il tuo caso d'uso** (data scraping +
   redistribution + ditte individuali). Output sarà troppo generico.
2. **Non sostituisce un legale**: per il tuo scenario (sub-processor
   externi, multi-jurisdiction se vendi a clienti UE non IT, scraping
   logic), serve **review da legale specializzato** = €500-1.500
   addizionali.
3. **Cookie consent** è solo una parte. Banner + management + storage
   delle preferenze + revoking process = altro engineering.

**Stima realistica**: iubenda €30-100/anno + €500-1.500 legal review +
4-8 ore dev integration = **€700-2.000 + 1 settimana**.

---

## ⚔️ Steelman 7: "DPIA è opzionale"

**Critica**:

Per il tuo dataset (3M businesses incluso ditte individuali):

- **Art. 35 GDPR**: DPIA OBBLIGATORIA quando il processing è "likely to
  result in high risk to rights and freedoms"
- **Lista Garante 2018** indica: "trattamento di dati su larga scala"
  (TUO caso) e "incrocio di set di dati" (TUO caso) **richiedono DPIA**

→ **Non è opzionale**. È un legal requirement non-negotiabile.

**Costo DPIA**:
- DIY (template Garante + tu): 24-40 ore di lavoro qualificato
- Professional DPIA da legale: €2.000-5.000

**Senza DPIA**: rischio sanzione fino al 2% di turnover annuo (start, ma
escalating con grow).

---

## ⚔️ Steelman 8: "DPO designato solo se richiesto da volume"

**Critica**:

Art. 37 GDPR richiede DPO se:
- Pubblica autorità (NO, sei privato)
- "Core activities" comportano monitoring sistematico large-scale (TUO caso ✅)
- "Core activities" comportano special categories di dati (NO)

**Argomento**: il tuo "core" è precisely "monitoring large-scale" di
business landscape Italia. ARGUABILE che richieda DPO.

Decisione conservativa: **designa DPO outsourced**. Costo:
- Freelance DPO: €3.000-8.000/anno
- DPO firm subscription: €5.000-15.000/anno

Decisione rischiosa: aspettare che Garante intervenga (probabilità
bassa nei primi 12 mesi, alta a 24+ mesi se grow).

---

## ⚔️ Steelman 9: "Audit log immutabile è banale"

**Critica**:

Audit log "write-only" sembra semplice ma:

1. **Storage cost**: 3M records × N events/anno × 500 byte/event =
   ~3-7 GB/anno. Crescita lineare. Su Postgres standard, fine. Su
   Postgres con backup full × 7 giorni = 7x storage.

2. **Append-only enforcement**: in Postgres standard, qualsiasi superuser
   può modificare. Per "veramente immutable" serve:
   - Append-only table con trigger che blocca UPDATE/DELETE
   - Hash chain (block-style) per detect tampering
   - Backup off-site cifrato
   - **Effort**: 1-2 settimane dev + maintenance

3. **GDPR conflict**: erasure ban deve cancellare anche dall'audit log →
   ma allora non è immutable. Soluzione: pseudonymize l'audit log,
   non cancellarlo.

4. **Performance**: ogni write nel sistema produce un audit event.
   Throughput halved.

**Stima realistic**: audit log decente = 1 settimana dev + 30% storage
overhead + perf hit accettabile.

---

## ⚔️ Steelman 10: "Total compliance setup €10.500-23.000"

**Critica**:

Aggiornando i numeri post-steelman:

| Voce | Documento principale | Post-steelman |
|---|---|---|
| OMI legal opinion | €1.500-3.000 | **€4.000-8.000** |
| GDPR + T&S setup | €3.000-6.000 | **€5.000-10.000** |
| iubenda | €30-100 | **€700-2.000** (con legal review) |
| DPIA | €1.500-3.000 | **€2.000-5.000** |
| DPO outsourced | €3.000-8.000 | **€5.000-15.000** (se necessario) |
| Audit annuale | €1.500-3.000 | **€2.000-4.000** |
| Erasure dev (non contato) | n/a | **€3.000-6.000** dev cost |
| Audit log dev (non contato) | n/a | **€2.000-4.000** dev cost |
| **Totale anno 1 realistico** | **€10.500-23.000** | **€23.700-54.000** |

→ **Compliance vero costo** è **2-3x** il documento principale.

Implicazione: budget compliance dev'essere considerato fixed cost del
prodotto. Pre-revenue, è investimento. Post-revenue, è OPEX continuo.

---

## ⚔️ Steelman 11: "Trasformazione sostanziale ti tutela vs Maps ToS"

**Critica**:

L'argomento "il mio dataset è trasformato, non è Maps copia" è plausibile
**MA**:

1. **Definizione di "trasformazione sostanziale"**: giurisprudenza varia.
   Aggiungere ATECO mapping + density layer è arguably "sostanziale" ma
   un tribunale può vederlo diversamente.

2. **Reverse engineering**: se Google può dimostrare che 80%+ del tuo
   dataset deriva da Maps (è VERO nel tuo caso), il "trasformato" sembra
   pretesto.

3. **Precedenti negativi USA**: Compass v Realtor, hiQ v LinkedIn (2nd
   round 2022) — courts hanno bilanciato "fair use vs ToS breach" caso
   per caso. Outcomes mixed.

4. **EU non ha "fair use"**: la tradizione civil law è meno tollerante
   verso ToS workarounds. Cassazione 11272 è limited.

**Mitigazione più forte**: usa OSM/Overpass come **secondary source** per
massimizzare il "non-Maps content", non solo Maps + transform.

---

## Sintesi: cosa cambia post-steelman

### Numeri rivisti

| Voce | Pre | Post |
|---|---|---|
| Compliance setup anno 1 | €10.500-23.000 | **€23.700-54.000** |
| OMI legal opinion timeline | "subito" | **1-3 mesi** |
| Erasure dev | "3-5 gg" | **2-3 settimane** |
| DPIA | "opzionale" | **obbligatoria** |
| DPO | "se richiesto da volume" | **likely necessario** |
| is_individual_business inference accuracy | "schema flag" | **60-70% senza paid lookup** |

### Decisioni che lo steelman impone

1. **Compliance budget reale**: €25.000-50.000 anno 1, NON €10.000.
   Decisione: pre-budget questo PRIMA di iniziare dev.

2. **Decision tree OMI**:
   - Se €5.000-10.000 di legal upfront sono troppo → drop OMI dal MVP,
     usa proxy alternativi (Idealista listings, Immobiliare partner)
   - Se OK → committa al €5-8k, aspetta 1-3 mesi response, poi build

3. **Conservative GDPR posture**: trattare TUTTI i records come ditte
   individuali = compliance massima ma operational overhead. Oppure
   aspettare €€€ per InfoCamere lookup (€300k inaccettabile).

4. **DPO**: outsourced subito (€5-15k/anno), non aspettare crescita.

5. **DPIA**: do it day 1, non a posteriori.

### Ciò che il documento principale ha **detto bene**

- Distinzione persone giuridiche vs ditte individuali (concept right)
- Sui generis db right come asset difensivo
- Need OMI legal opinion
- Need OSM/MapLibre per display (non Google Maps embed)

### Ciò che il documento principale ha **sottostimato**

- Cost di compliance setup (2-3x)
- Difficulty di erasure operativo
- Mandatorietà DPIA
- Inferenza ditta individuale (sottovalutata)
- Timeline parere legale (sottostimata)

---

## Decisione strategica conseguente

Lo steelman compliance impone una scelta:

### Opzione A: Compliance-first launch (recommended)

- Budget €30-50k compliance anno 1
- Timeline launch: 4-6 mesi
- Risk-mitigated: launch when Garante-defensible
- Revenue: lower in primi mesi, sostenibile a medio termine

### Opzione B: Move-fast-and-fix-later

- Skip DPIA, DPO, semi-functional erasure
- Launch in 2-3 mesi
- Risk: provvedimento Garante in 6-12 mesi, sanzione €5-50k
- Revenue: faster ramp, higher risk profile

### Opzione C: B2B-only restricted launch

- Solo Enterprise customer (10-20), non public-facing
- Compliance via contratti DPA con ciascuno
- Skip public privacy policy elaborate
- Cost compliance: €10-15k anno 1
- Revenue: niche but focused

→ **Mio voto post-steelman**: Opzione C per V1, evolution verso A
quando 10-20 paying enterprise customers + cash flow per compliance ramp.

Tutto questo entra nell'architettura del PoC + MVP del prossimo file.

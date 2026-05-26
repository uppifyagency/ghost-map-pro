# 05 · Compliance matrix completa

Tutte le dimensioni legali per un SaaS che ingerisce dati Google Maps + dati
business italiani + dati real estate, e li redistribuisce come analytics +
mappa interattiva commerciale.

---

## Panoramica delle dimensioni di rischio

| Dimensione | Riferimento normativo IT/EU | Severity | Mitigation effort |
|---|---|---|---|
| **GDPR — dati ditte individuali** | Reg. UE 2016/679 | 🟠 Alto | Filter/aggregate-only display |
| **Sui generis db right** | D.lgs 169/1999 art. 102-bis | 🟢 Pro (a tuo favore) | Documenta investimento sostanziale |
| **Maps ToS** | Google Terms of Service | 🟡 Medio (civil only) | Trasforma data, no raw resale |
| **Cassazione 11272/2021** | Sent. Cass. Civ. 21.04.2021 | 🟢 Pro | Scraping pubblico = NON penale |
| **Garante Privacy guidance** | Provv. 2.05.2024 (web scraping AI) | 🟡 Medio | Rispetta opt-out signals |
| **D.lgs 70/2003 (e-commerce)** | Direttiva 2000/31/CE | 🟢 Basso | Standard policy |
| **OMI license** | Agenzia Entrate ToS uso dati | 🔴 **Bandiera rossa** | Parere legale necessario |
| **Camera di Commercio data** | L. 580/1993, contratto Telemaco | 🟠 Alto | No bulk redistribution |
| **Provider T&C downstream** | Bright Data / Outscraper / Apify ToS | 🟡 Medio | Read clauses, no raw resale |
| **Subito.it precedente** | Trib. Milano sez. impresa 2023-2024 | 🟡 Medio | Avoid pattern aggressivo |

---

## 1. GDPR — il punto centrale

### Distinzione critica per il tuo dataset

```
Persone giuridiche (SRL, SPA, SNC, SAS, cooperative)
    ↓
Dati commerciali NON sono "dati personali"
    ↓
GDPR NON si applica
    → display libero (con altri vincoli)

Ditte individuali / Liberi professionisti
    ↓
P.IVA = Codice Fiscale di persona fisica
    ↓
GDPR si applica PIENAMENTE
    → necessitano basi giuridiche (legitimate interest art. 6.1.f)
    → necessario right to erasure operativo
    → DPIA potenzialmente richiesta (alti volumi)
```

### Implicazioni operative

1. **Schema DB** deve avere flag `is_individual_business`:
   - Inferito da ATECO codes tipici di ditte individuali (ma NON sicuro al 100%)
   - O da match contro dataset Camera di Commercio (paid)
   - O da pattern lessicale del nome (es. "Mario Rossi" vs "ABC SRL") — fuzzy

2. **Display tier**:
   - **Aggregato pubblico** (densità per zona): no GDPR concern (anonimo per design)
   - **Single business detail**: per persone giuridiche OK; per ditte individuali serve banner trasparenza + opt-out + consent banner se via cookie

3. **Right to erasure**: l'utente "Mario Rossi gelateria" può richiedere cancellazione. Devi avere:
   - Endpoint `/gdpr/erasure` con identity verification
   - Cancellazione cascading (current state + historical events)
   - Audit log della richiesta (dimostra compliance verso Garante)
   - **Effort**: 3-5 giorni dev

4. **Privacy policy** deve elencare:
   - Categorie di dati
   - Fonti (Google Maps, OSM, contributi utente)
   - Basi giuridiche per ciascuna categoria
   - Periodi di conservazione
   - Diritti dell'interessato + come esercitarli
   - Eventuali sub-processor (Bright Data, Supabase, Cloudflare)

### Garante Privacy 2024 guidance (web scraping AI)

Provvedimento 2 maggio 2024 sul web scraping per training AI ha stabilito:
- I siti possono usare opt-out signals (`robots.txt`, Schema.org NOAI tag)
- Lo scraping deve rispettarli per essere "lecito"
- Pubblicazione di dati ≠ consenso al loro riuso massiccio

**Implicazione per noi**:
- Il nostro prodotto NON è AI training, ma **redistribution/aggregation**
- La logica del Garante si estende: rispetta robots.txt (✅ già fatto via R12+R3)
- Documenta nei tuoi T&S che NON usi i dati per AI training

---

## 2. Sui generis database right (D.lgs 169/1999)

### Cosa ti tutela

L'art. 102-bis L. 633/1941 (modificato da D.lgs 169/1999) tutela il
"costitutore di banca dati" che ha fatto **investimento sostanziale**
quanti-qualitativo per:
- Conseguimento del contenuto
- Verifica del contenuto
- Presentazione

Tutela: diritto esclusivo di vietare estrazione/reimpiego di parte
**sostanziale** del db.

### Cosa devi documentare per beneficiarne

1. **Audit log dettagliato del bootstrap**:
   - Ore di lavoro umano (sviluppo + QA + curatela)
   - Costi infra (Hetzner, Postgres, proxy)
   - Costi acquisto dati (Bright Data, Outscraper)
   - Costo ATECO mapping + verifica
   
2. **Investment log continuo**:
   - Refresh costs ogni mese
   - Engineering ore per maintenance
   
3. **Originality**: il TUO valore aggiunto (ATECO mapping, OMI overlay,
   density computation, trend analysis) è separabile dal raw data BD.

### Conseguenza pratica

- I concorrenti italiani che fanno scraping del TUO sito incorrono in
  responsabilità ex art. 102-bis
- Ti puoi difendere in giudizio
- **Il diritto db NON ti protegge contro Google** se Google ti cita per ToS violation

---

## 3. Maps ToS

Google Terms of Service (general) + Maps additional terms vietano:
- Automated access (lo scraping)
- Caching > 30 giorni
- Display dei dati Maps su mappe non-Google

### Realtà giurisprudenziale

- **Cassazione Civile 11272/2021**: lo scraping di dati pubblicamente
  accessibili NON costituisce reato di accesso abusivo (art. 615-ter c.p.)
  finché non si aggirano misure di sicurezza.
- **Tuttavia**: ToS è contratto. Google può citare per civil damages se
  prova danni economici (improbabile per scraper piccoli, possibile per
  competitor diretti tipo Yelp).

### Mitigazioni nel tuo SaaS

1. **Trasforma e arricchisci**: il tuo dataset non è "Maps copia". È
   "Maps + ATECO mapping + OMI overlay + density computation + temporal
   trend". Trasformazione sostanziale = argomento difensivo.

2. **Display layer**: usa OpenStreetMap/MapLibre per la mappa visualizzata
   all'utente. NON mostrare i dati su Google Maps embed → questo è dove
   ToS Google vieta esplicitamente.

3. **Attribuzione misurata**: NON dire "Powered by Google Maps". Dì
   "Sources: open data + own collection + community contributions".

4. **Cache > 30gg**: il TUO db (non cache Maps) sui generis-protetto è
   tuo. Non è "cache di Maps", è "estratto trasformato".

### Cassazione + Trib. Milano

- **Cass. 11272/2021**: scraping ≠ reato penale
- **Trib. Milano (case Subito.it 2023-2024)**: ammette azione civile per
  concorrenza sleale (art. 2598 c.c.) se scraping è sistematico e da
  competitor diretto. Tu non sei competitor diretto Google → rischio basso.

---

## 4. OMI (Agenzia delle Entrate)

🔴 **Bandiera rossa più importante del progetto.**

### Stato attuale (T₀ ricerca)

- OMI dataset = quotazioni semestrali per zona OMI (sub-comune)
- License: **NON esplicita**. Comunità (ondata, Forum Italia) interpreta
  come "tolerated for display with attribution, not for resale"
- Comune di Milano pubblica zone OMI come open data (CC-BY) → suggerisce
  che redistribuzione attribuita è permessa

### Azione critica

**PRIMA di scrivere codice di production**:
1. Mandato a legale specializzato in dati pubblici/PA (€1.500-3.000)
2. Quesito: "Posso visualizzare le quotazioni OMI in un SaaS commerciale
   con attribuzione 'Fonte: Agenzia delle Entrate – OMI'?"
3. Outcome: written legal opinion + (idealmente) written confirmation
   da Agenzia Entrate

### Decisioni che dipendono dall'esito

| Outcome legale | Impatto sul prodotto |
|---|---|
| 🟢 Verde: display commerciale con attribuzione OK | OMI è il backbone delle metriche €/m² |
| 🟡 Giallo: dipende dal contesto / citazione misurata | Mostri solo "fascia di prezzo" non valore esatto |
| 🔴 Rosso: solo uso research, no commerciale | Switch a Idealista API o BD listings, +€€€ |

---

## 5. Camera di Commercio (Telemaco / Openapi.com / Atoka)

### Display vs redistribuzione

- **Display**: visure pubbliche + dati base = OK per display individuale
- **Redistribuzione bulk**: contratti Telemaco vietano "rivendita o
  redistribuzione massiva". L'art. 24 L. 580/1993 + listino Telemaco
  art. 8 limitano resale.
- **Aggregati derivati** (densità, trend computed): generalmente OK,
  perché sono trasformazioni di dati pubblici, non raw resale.

### Mitigazioni

1. **Limit hard-coded** nel SaaS: max 100 records per query API. Niente
   bulk download del db.
2. **Aggregati pubblici** sempre OK: "ci sono 47 bar a Maranello" non è
   ridistribuzione.
3. **Single business detail** è OK perché replica una visura pubblica.
4. **Bulk export per Enterprise customer**: richiede contratto B2B con
   InfoCamere passthrough license (più caro ma legittimo).

---

## 6. Provider T&C downstream

### Bright Data Marketplace ToS

- ✅ Use commercial del dataset acquistato
- ⚠️ Restrizione "no raw resale to third parties"
- ⚠️ Devi provide attribution su request
- 📅 Deletion cooperation se data subject erasure

### Apify Actor outputs

- ✅ Commercial use OK
- ⚠️ "you cannot resell unmodified results"
- → Trasforma + arricchisci = OK

### Outscraper

- ✅ Commercial use OK
- ⚠️ "Outscraper does not warrant the legality of using extracted data"
- → Tu sei comunque responsabile downstream

---

## 7. Compliance "checklist" per il SaaS

### Dev pre-launch (non opzionali)

- [ ] Privacy policy + cookie banner conformi GDPR
- [ ] DPIA se processi > 5.000 ditte individuali
- [ ] DPO designato (legalmente richiesto se processi systematic dati personali)
- [ ] Endpoint `/gdpr/erasure` funzionale + tested
- [ ] Audit log immutabile (write-only) per provenance
- [ ] Schema separato `is_individual_business` flag
- [ ] T&S che vietano AI training sui dati esposti
- [ ] OMI legal opinion in mano (verde/giallo)

### Dev during operation

- [ ] Robots.txt enforcement (R12+R3 già fatto)
- [ ] Rate limiting per IP (no DoS verso fonti)
- [ ] No bulk export oltre 100 records/query
- [ ] Subprocessor list aggiornato in privacy policy
- [ ] Periodic legal review (annual)
- [ ] Data lineage per ogni record (source attribution)

### Compliance documenti da preparare (template + custom)

| Documento | Template starter | Custom effort |
|---|---|---|
| Privacy policy | iubenda / Cookiebot | 4-8 ore review |
| Cookie policy | iubenda | 2-4 ore |
| Termini di servizio | template + legale | 8-16 ore |
| DPA con sub-processor | provider templates | 2-4 ore |
| DPIA | template Garante | 16-24 ore |
| Internal data lineage SOP | from scratch | 8-12 ore |
| Erasure procedure | from scratch | 8-12 ore |

**Total compliance setup**: 50-100 ore di legale + dev = €5.000-15.000.

---

## 8. Scenari di azione legale realistici

### Scenario A: Garante Privacy

- **Probabilità**: 5-10% nei primi 12 mesi
- **Trigger**: complaint da ditta individuale che chiede erasure ricevuto
  e ignorato; pratica di sub-processor non disclosed
- **Outcome**: provvedimento di blocco + sanzione €5.000-50.000
- **Mitigazione**: erasure operativo, transparency totale, DPIA

### Scenario B: Cease & Desist da Google

- **Probabilità**: 1-3% nei primi 12 mesi (cresce con visibility)
- **Trigger**: prodotto cresce + raw data Maps display visibile
- **Outcome**: lettera prima di azione legale; opportunità di rimediare
- **Mitigazione**: trasformazione sostanziale, no Maps embed, display via OSM

### Scenario C: Concorrente italiano cita per concorrenza sleale

- **Probabilità**: 5-15% se diventi visible
- **Trigger**: Atoka, REGISTROAZIENDE, Cerved noti tuo prodotto
- **Outcome**: civil claim per €€€, ingiunzione possibile
- **Mitigazione**: dimostra investimento sostanziale tuo (sui generis db),
  trasformazione + valore aggiunto

### Scenario D: Subito.it style competitor case

- **Probabilità**: 2-5%
- **Trigger**: scrapi + redistribuisci dati di un sito specifico (es.
  Idealista) in modo aggressivo
- **Outcome**: precedente Trib. Milano ammette concorrenza sleale
- **Mitigazione**: solo dati pubblici Maps + own collection, NO scraping
  aggressivo di Idealista/Immobiliare

### Scenario E: Agenzia Entrate / OMI license challenge

- **Probabilità**: 2-5% (cresce se grow + visible)
- **Trigger**: OMI license non chiarita, pubblicazione di valori in modo
  non attribuito o con attribuzione errata
- **Outcome**: communicazione formale + richiesta di rimuovere
- **Mitigazione**: legal opinion preventivo + attribution corretto

---

## 9. Risk-mitigated launch checklist

### Pre-launch hard gates (TUTTI i seguenti devono essere ✅)

- [ ] Parere legale OMI verde o giallo
- [ ] Privacy policy + cookie banner pubblicati
- [ ] T&S pubblicati
- [ ] Endpoint erasure funzionale
- [ ] DPA template firmato con sub-processors (BD, Supabase, Cloudflare)
- [ ] DPIA fatto se applicabile
- [ ] Audit log + data lineage in DB
- [ ] Schema separato per is_individual_business
- [ ] No raw bulk download endpoints
- [ ] OSM/MapLibre per map display (NO Google Maps embed)

### Soft gates (nice to have)

- [ ] Legal review trimestrale schedulato
- [ ] DPO designato (se richiesto da volume)
- [ ] Bug bounty per disclosure responsabile
- [ ] Trust page con sub-processor list pubblica

---

## 10. Costi compliance anno 1

| Voce | Cost stimato |
|---|---|
| Legale specializzato OMI legal opinion | €1.500-3.000 |
| Legale GDPR + T&S setup | €3.000-6.000 |
| iubenda subscription | €30-100/anno |
| DPIA da legale | €1.500-3.000 |
| DPO outsourced (se necessario) | €3.000-8.000/anno |
| Audit annuale | €1.500-3.000 |
| **Totale anno 1** | **€10.500-23.000** |

Da budget realistico per il SaaS pre-revenue.

---

Tutto questo entra nel **PoC + MVP architecture** del prossimo file (`06`).

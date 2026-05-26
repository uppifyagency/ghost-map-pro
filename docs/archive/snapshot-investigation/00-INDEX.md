# Snapshot Investigation — Master Index

**Goal**: ottenere uno snapshot strutturato di ogni business italiano da Google Maps,
in tempo utile, per costruire un dataset di riferimento (T₀) con cui confrontare
snapshot futuri (T₁=settimana, T₂=mese, T₃=anno) → trend di apertura/chiusura
per ATECO × geografia.

**Output**: PoC dimostrabile in 2 settimane → MVP vendibile in 8-12 settimane.

---

## Workflow di indagine (questo loop)

Ogni "scoperta" è uno scenario tecnico/legale/economico documentato in un file.
Per ogni scenario c'è un file `*-steelman.md` che lo critica nudo, e una
revisione integrata nel piano finale.

```
00-INDEX.md                            ← navigazione + stato avanzamento
01-conversation-recap.md               ← storia completa della conversazione precedente
                                         (cosa è stato deciso, cosa è stato implementato,
                                          cosa è ancora aperto)

02-codebase-capabilities.md            ← cosa Ghost Map Pro PUÒ fare oggi
02-codebase-capabilities-steelman.md   ← cosa NON può + dove fallisce

03-github-solutions.md                 ← repo open-source per mass Maps scraping
03-github-solutions-steelman.md        ← perché ognuno fallisce o ha catch

04-paid-data-providers.md              ← Outscraper / BrightData / SerpAPI / DataForSEO
04-paid-data-providers-steelman.md     ← cost trap, ToS hidden, vendor lock-in

05-compliance-matrix.md                ← GDPR + ToS + sui generis db + GAFAM
05-compliance-matrix-steelman.md       ← scenari di azione legale realistici

06-poc-architecture.md                 ← design PoC validabile in 2 settimane
06-poc-architecture-steelman.md        ← failure modes + dipendenze

07-mvp-roadmap.md                      ← evoluzione PoC → MVP vendibile
07-mvp-roadmap-steelman.md             ← timeline rischi + assumptions

99-FINAL-RECOMMENDATION.md             ← sintesi: cosa fare lunedì mattina

08-stack-completo.md                   ← STACK TATTICO end-to-end
                                         (cosa/perché/costo/ruolo per ogni
                                          componente; ruolo preciso GMP +
                                          codebase esistente)
```

---

## Status tracker

| Turn | Documenti prodotti | Steelman applicato | Status |
|------|--------------------|--------------------|--------|
| 1    | 00, 01, 02         | 02-steelman        | ✅ done |
| 2    | 03                 | 03-steelman        | ✅ done |
| 3    | 04, 05             | 04-steelman, 05-steelman | ✅ done |
| 4    | 06, 07, 99         | 06-steelman, 07-steelman | ✅ done |

**Loop completato.** 15 documenti, 6 steelman cycles, ~50.000 parole.

---

## Convenzioni

- **🟢 verde**: opzione raccomandata, basso rischio
- **🟡 giallo**: opzione condizionale, dipende da vincoli esterni
- **🔴 rosso**: opzione sconsigliata o blocked
- **⚔️ steelman**: critica nuda della raccomandazione, NON ammorbidita

---

## TL;DR finale

**Bootstrap Italia full-coverage**: NON fattibile da GMP single-user. Costo
realistico = $5-8k Bright Data + 2-4 settimane sales OPPURE €160-400 + 8-14
giorni gosom distributed.

**PoC dimostrabile**: 3-4 settimane focus, €0-500. Scope = Milano, 5 categorie
ATECO, T₀ + T₁ a 7 giorni, dashboard delta.

**MVP vendibile B2B-only**: 6-9 mesi, €60-90k cost. Break-even Mese 18-24.
Probabilità SUCCESS 40-55%.

**Compliance reale**: €25-50k anno 1 (3x sottostima iniziale). DPIA obbligatoria,
DPO outsourced, OMI legal opinion €4-8k blocker.

**Decisione strategica adottata**: Opzione C (B2B-only restricted, 10-25 enterprise
customers) — public consumer launch rimandato a Anno 2+.

→ Vedi `99-FINAL-RECOMMENDATION.md` per la sequenza esatta delle prossime 4
settimane e le 3 decisioni umane bloccanti.

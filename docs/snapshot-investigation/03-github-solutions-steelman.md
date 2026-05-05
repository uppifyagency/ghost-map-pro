# 03 · STEELMAN — GitHub solutions

Critica nuda di ogni claim e raccomandazione del documento `03-github-solutions.md`.

---

## ⚔️ Steelman 1: "gosom 120 places/min single machine = production-ready"

**Critica**:

Il numero "120 places/min" viene dalla README del repo nel modo `-c 8 -depth 1`,
**senza specificare condizioni di test**. Non sappiamo:

1. **Con o senza proxy?** Se con proxy residenziali (€), il dato non è
   confrontabile con setup self-funded gratis.

2. **Con o senza email scraping?** Il flag `-email` aggiunge fetch a sito
   web → throughput crolla a 30-60 places/min.

3. **Burst test o sustained?** Il README dice "13 minuti per 1.600 results
   (100 keywords × 16 results)". 1.600 places è un burst test, non
   sustained. **Sustained 24/7 di un single machine** non è dimostrato in
   nessuna issue del tracker.

4. **Selector regression effect**: se review counts/hours falliscono, il
   "place" è incompleto. Devi rifare la query → effective throughput
   degrada del 10-20%.

**Numero realistico onesto**: 60-80 places/min sustained con proxy decente,
30-50 places/min senza proxy o con email scraping.

**Implicazione**: 10 workers × 60-80/min × 60 min × 24h = 864k-1.15M places/giorno
in burst. Ma il tasso di Google Maps' rate limiting per IP suggerisce
che dopo 8-12 ore continue di stesso IP, performance crolla ≥50%.

**Realistico per Italia 3M con 10 workers**: 6-12 giorni, non 4-6.

---

## ⚔️ Steelman 2: "Distributed con Postgres queue è banale"

**Critica**:

Tecnicamente la queue funziona out-of-the-box, MA:

1. **Race conditions on dedup**: con 10 workers che pescano dalla queue,
   il dedup deve avvenire al WRITE, non al READ. Postgres unique
   constraint funziona, ma:
   - Conflict rate ~5-15% in sustained run = workers buttano lavoro
   - Se la queue è popolata male (overlap di grid points), waste è 30-50%
   - Devi pre-pulire la seed list con dedup logic semantica (stesso
     business riproposto da grid points adiacenti)

2. **Postgres bottleneck**: 10 workers × 100 inserts/sec = 1000 inserts/sec
   sustained. Postgres standard regge, ma su Supabase Pro hai
   connection limit (60 simultaneous) — 10 workers × 4 conn/worker = 40,
   margine stretto. PgBouncer obbligatorio se scali a 20+ workers.

3. **Failure recovery**: se un worker crasha mid-job, la job table ha
   `claimed_at` ma nessun timeout automatico. Devi scrivere reaper script
   o accettare jobs "lost" requiring manual recovery.

**Effort aggiuntivo non documentato**: 2-3 giorni di tooling devops
(monitoring, reaper, queue health checks).

---

## ⚔️ Steelman 3: "10 workers × Hetzner = €40/mese"

**Critica**:

Calcolo CXX22 corretto MA:

1. **CX22 ha 2 vCPU, 4GB RAM**. Playwright + Chrome instance = 1 GB di
   RAM stabile, 2 GB con scrolling/extraction. Su CX22 puoi runnare
   **1-2 worker per macchina**, non 10. Quindi 10 workers = 5-10 macchine,
   non "10 worker su 1 macchina".

2. **Hetzner CX42 (4 vCPU, 8GB)** = €13/mese × 5 = €65/mese minimo.

3. **Network egress**: scraping intenso = molto traffico. Hetzner CX
   include 20TB egress, sufficiente per scraping ma non per re-download
   pre-load. Se serve di più, +€1/TB.

4. **Tempo di provisioning + tear-down**: provisionare 5-10 macchine,
   instalare Docker, deploy, monitor, tear-down dopo 6 giorni.
   Effort ~2 giorni di devops.

**Costo realistico bootstrap (10 giorni di run)**:
- Macchine: €30-65 prorata
- Proxy residenziali: €100-300
- Postgres + monitoring: €30
- DevOps tempo (€?? value): 2-3 giorni
- **Totale**: ~€160-400 + tempo developer

Non il "€100-150" del documento principale.

---

## ⚔️ Steelman 4: "Selector drift è gestito dal maintainer"

**Critica**:

Issue tracker su gosom mostra:
- 52 issues aperti
- Selector regressions sono **patched in 1-2 mesi**, non in giorni
- Durante quel gap, fields critici (reviews, hours) tornano vuoti

**Implicazione per il tuo prodotto**:
- Bootstrap a febbraio 2026 = catch del bug di marzo = 30-40% records con
  fields incompleti
- Devi RI-scrapare per recuperare dopo il fix → x2 cost
- O accetti dati parziali → degrada qualità del SaaS

**Mitigazione**:
- Mantieni il TUO codice di estrazione invece di affidarti al gosom built-in
- Forka gosom per applicare fix immediati al posto di aspettare upstream
- Effort: ~3-5 giorni iniziali, +1 giorno/mese maintenance

**Conseguenza**: il "gratis" di gosom ha un OPEX nascosto. Realistic ~5-10 ore/mese.

---

## ⚔️ Steelman 5: "Crawlee + Camoufox stealth supera Cloudflare"

**Critica**:

L'articolo Medium di marzo 2026 dice che funziona "for scraping Google Maps
**reviews** at scale". Reviews ≠ list-of-businesses-in-area.

1. **Reviews fanno query a un endpoint specifico** (`/maps/preview/review/listentitiesreviews`),
   che ha rate limit più permissivo perché è user-driven.

2. **Lista business per area** richiede `/search?tbm=map` o equivalente,
   che è **anti-bot più aggressivo** perché è il pattern di scraper massivo.

3. **Camoufox è stato testato contro Cloudflare**, non contro Google's own
   bot detection (BotGuard / reCAPTCHA invisible). Sono sistemi diversi.

**Verifica disponibile**: gli scraper Maps documentati 2026 (omkarcloud,
gosom) usano stealth library standard, non Camoufox. Se Camoufox fosse
*il* breakthrough, sarebbero passati. Non l'hanno fatto. Suggerisce che
non è clearly-superiore per questo caso d'uso.

**Implicazione**: investire 1-2 settimane in DIY Crawlee+Camoufox stack
non è giustificato dal lift atteso vs adopting gosom + custom forks.

---

## ⚔️ Steelman 6: "Bootstrap 4-6 giorni è realistico"

**Critica**:

Tre fattori la stima ignora:

1. **Tempo di seed job generation**: per coprire Italia con 50 keywords
   ATECO × 14k grid points = 700k jobs in queue. Generare queste seed
   jobs in modo intelligente (non tutto naive) è 1-2 giorni di lavoro.

2. **Tempo di QA post-scrape**: 3M records con 10-20% qualità issues
   richiedono spot check + cleanup script. 1-2 giorni.

3. **Tempo di re-scrape per gaps**: dopo l'analisi del primo pass, vedi
   coverage holes (zone con 0 risultati nonostante POI noti esistere).
   Re-scrape mirato = +1-2 giorni.

**Total wall-clock realistic**: 8-14 giorni, non 4-6.

---

## ⚔️ Steelman 7: "GMP distributed via utenti scala il delta refresh"

**Critica**:

Già coperto in `02-codebase-capabilities-steelman.md` (Steelman 5). Sintesi:

- Coverage geografico SKEWED a città grandi
- Game theory negativa Free vs Pro
- Quality control distribuito è hard
- Multi-controller GDPR significa DPA per OGNI utente contributore
- Operativo: serve content moderation pipeline

**Stima ottimistica vs realistica per "delta refresh post-bootstrap"**:
- Ottimistico: 100 utenti × 1k businesses/mese = 100k/mese aggiornamenti
- Realistico: 100 utenti × 200 businesses/mese di QUALITÀ = 20k/mese
- Coverage: forse 30% del territorio italiano post 6 mesi

→ GMP distribuiti **complement** ma non **replace** il bootstrap né il
periodic re-scrape via gosom.

---

## ⚔️ Steelman 8: "MIT license = no licensing trap"

**Critica**:

MIT su gosom/Crawlee è ok per IL CODICE. Ma:

1. **Botasaurus** (sotto omkarcloud) ha **dual license**: free per use
   personali, commercial license per use commerciale. Devi verificare i
   termini esatti se usi omkarcloud commercialmente.

2. **Camoufox** è Apache 2.0 ma usa patches di Firefox (Mozilla Public
   License). Le patches al binary potrebbero richiedere distribuzione
   sorgente in caso di redistribuzione (raro nel nostro caso, ma da
   verificare).

3. **Apify proxy** (se usato) = paid service, non open. ToS Apify per
   commercial use ok ma non gratis.

**Implicazione**: il SaaS "gratis" ha tier nascosti — proxy ($), worker
infra ($), tempo developer maintenance ($$$$).

---

## ⚔️ Steelman 9: "Sui generis db right ti protegge"

**Critica**:

Già discusso in fase G. Ma vale ricordare:

- Sui generis db richiede "investimento sostanziale" certificabile
- Tu DEVI documentare: ore lavoro + costi infra + costi dati per il
  database iniziale → questo richiede record-keeping
- Tutela contro estrazione **non autorizzata di parte sostanziale** del db
- Non tutela contro Google se Google decide di citarti per ToS violation

**Implicazione**: sui generis è asset DIFENSIVO contro concorrenti
italiani, non contro Google. Mantieni audit log dettagliato del bootstrap
e dei refresh per costruire il caso.

---

## Sintesi: cosa cambia nel piano dopo lo steelman

### Aggiornamento dei numeri

| Metrica | Pre-steelman | Post-steelman |
|---|---|---|
| Tempo bootstrap Italia | 4-6 giorni | **8-14 giorni** |
| Workers necessari | 10 | **5-10 macchine** (1-2 worker each) |
| Cost bootstrap (10 giorni) | €100-150 | **€160-400** |
| Throughput sustained | 600-800k/giorno | **400-700k/giorno** |
| Setup engineering | 1-3 giorni | **3-7 giorni** |
| Maintenance ongoing | "minimo" | **5-10 ore/mese** |

### Aggiornamento delle scelte

1. **Confermato**: gosom è la scelta giusta per bootstrap, NON Crawlee DIY.
2. **Modifica**: forka gosom dal day 1 per applicare patch ai selector
   regression senza aspettare upstream.
3. **Conferma**: GMP per delta refresh, ma aspettatevi coverage skewed.
4. **Aggiunto**: budget di 5-10 ore/mese per maintenance (selector fixes,
   proxy rotation tuning, queue health monitoring).
5. **Aggiunto**: pre-launch QA pass + re-scrape gap pass.

### Decisioni che lo steelman impone

- **Compri proxy o no?** Senza proxy, throughput 50-70% inferiore + ban
  rischio alto. Con proxy €100-300/mese durante bootstrap. **Raccomandato**: sì.
- **Forki gosom o no?** Forking = ownership bug fixes + full control.
  Non forking = aspetti upstream + accetti gap. **Raccomandato**: fork
  privato già al day 1.
- **Single bootstrap o iterativo?** Iterativo (5 città/settimana × 8
  settimane) può ridurre rischio detection ma allunga timeline. Single
  bootstrap (8-14 giorni full Italia) è più veloce ma higher detection
  risk. **Raccomandato**: iterativo per V1, single per V2.

Le prossime indagini (Turn 3) confronteranno **paid data providers** (compri
il bootstrap invece di scraperlo) con questo stack open-source.

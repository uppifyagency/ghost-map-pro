# 03 · Soluzioni GitHub free / open-source per mass Maps snapshot

Audit 2026 dei repo che possono effettivamente sostenere uno snapshot
Italia in tempo utile, **a complemento** di Ghost Map Pro (non in sostituzione).

---

## Sommario verdetti (riferimenti dettagliati sotto)

| Repo | ⭐ | Lang | Distributed? | Throughput | License | Status 2026 | Verdetto |
|---|---|---|---|---|---|---|---|
| [gosom/google-maps-scraper](https://github.com/gosom/google-maps-scraper) | **3.7k** | Go + Playwright | ✅ K8s + Postgres queue | **120/min** single | MIT | Attivo (Apr 19, 2026) | 🟢 **Top pick per bootstrap distribuito** |
| [omkarcloud/google-maps-scraper](https://github.com/omkarcloud/google-maps-scraper) | 2.6k | Python (Botasaurus) | ❌ Single-device | 12-160/min | MIT | Attivo (Apr 10, 2026) | 🟡 Buono per single-machine, no scale |
| [Crawlee + Playwright + Camoufox](https://github.com/apify/crawlee) | 19k | TS / Python | ✅ via SessionPool | DIY, ~80-200/min | MIT (Apache Camoufox) | Frame attivissimo | 🟢 **Top pick per DIY production-grade** |
| [serpapi/google-maps-scraper](https://github.com/serpapi/google-maps-scraper) | — | wrapper SerpAPI | API service | 1000+/min | MIT (wraps paid API) | API paid | 🔴 Non free al volume Italia |
| [josiahakinloye/store-crawler-google-places](https://github.com/josiahakinloye/store-crawler-google-places) | — | Apify-actor | ✅ via Apify cloud | dipende | MIT | Funziona ma dipende da Apify | 🟡 Buona reference, lock-in Apify |
| [georgekhananaev/google-reviews-scraper-pro](https://github.com/georgekhananaev/google-reviews-scraper-pro) | — | Python | ❌ | review-only | MIT | Attivo | 🔴 Scope diverso (reviews) |
| [zohaibbashir/Google-Maps-Scrapper](https://github.com/zohaibbashir/Google-Maps-Scrapper) | 601 | Python | ❌ | low | MIT | Stale | 🔴 Già scartato Fase A |

---

## 1. 🟢 gosom/google-maps-scraper — il candidato distribuito

**Status**: Go + Playwright. **v1.12.1 (19 aprile 2026).** Mantenuto attivamente, 279 commits, 52 issues aperti (selector regressions noti ma in patch ciclica).

### Architettura

```
seed-job  ──►  PostgreSQL queue  ──►  N workers (containers / pods)
                      ▲                       │
                      └─── deduplication ◄────┘
                                              │
                                              ▼
                                     S3 / Postgres / CSV
```

### Capacità chiave per noi

| Capability | Status |
|---|---|
| Single-machine throughput | **120 places/min** (`-c 8 -depth 1`) |
| **Distributed con Postgres queue** | ✅ Built-in — il vero killer feature per bootstrap |
| **Kubernetes deploy** | ✅ Esempi nella repo |
| **Docker Compose** per local cluster | ✅ Pronto |
| Proxy types | SOCKS5, SOCKS5H, HTTP, HTTPS con auth |
| Output | CSV, JSON, Postgres, S3, custom Go writer |
| Email scraping del sito web | ✅ con flag `-email` |
| Italy-specific | `-lang it -geo IT` |
| Distributed deduplication | ✅ tramite Postgres unique constraint sulla URL place |

### Calcolo realistico per Italia

```
1 worker  = 120 places/min = 172k/giorno teorico
                            = 60-80k/giorno realistico (pause, errors, ban)
10 workers paralleli (10 IP diversi)
        = 600-800k/giorno
        = 4-6 giorni per 3M business
```

**Cost stack**:
- 10 × Hetzner CX22 (2 vCPU, 4GB RAM): €40/mese
- Postgres centralizzato (Supabase Pro): $25/mese
- Proxy residenziali (Webshare/Evomi): ~€100-300/mese durante bootstrap
- **Totale bootstrap (10 giorni)**: ~€80-150 una tantum

**Trade-off di setup**: 1-3 giorni di engineering per K8s/Docker Compose + proxy config + Postgres bootstrap.

### Failure modes documentati

- **Selector drift di marzo 2026**: review counts e hours occasionalmente vuoti
- **Resilienza patch ciclica**: il maintainer fixa, ma il gap tra fix e nuovo break è 1-2 mesi
- **CAPTCHA detection**: nessuna gestione automatica documentata; serve proxy rotation aggressiva

---

## 2. 🟢 Crawlee + Playwright + Camoufox — il DIY production-grade

**Status**: stack documentato in [un articolo Medium di marzo 2026](https://medium.com/@sden999/how-to-build-a-google-maps-reviews-scraper-with-apify-crawlee-and-playwright-c802a4595499). Approccio "build your own" con i tool migliori 2026.

### Componenti

- **[apify/crawlee](https://github.com/apify/crawlee)** (19k⭐) — framework Node.js per crawler. Built-in SessionPool, ProxyConfiguration, RequestQueue, retry+circuit logic.
- **[playwright-extra](https://github.com/berstend/puppeteer-extra)** + stealth plugin — anti-detection layer.
- **[Camoufox](https://github.com/daijro/camoufox)** — patched Firefox source-level (non JS injection): defeats Canvas/WebGL/WebRTC fingerprinting at compile time.
- **Apify Proxy** o residential pool esterno (Bright Data / Smartproxy).

### Throughput stimato

DIY = highly variable. Con setup ottimale:
- 5-10 concurrent Camoufox instances per machine
- 80-200 places/min per machine
- Costo simile a gosom

### Pro vs gosom

- ✅ Più flessibile: puoi customizzare ogni aspetto del crawl (queries, depth, output schema)
- ✅ Camoufox stealth è state-of-the-art 2026
- ✅ TypeScript ecosystem (puoi condividere code con il backend)
- ❌ Devi scrivere TUTTO il logica di parsing Maps (gosom lo dà gratis)
- ❌ Effort iniziale: 1-2 settimane vs 1-3 giorni di gosom

### Quando preferirlo

- Hai già Node.js team
- Vuoi controllo fine sui parametri (es. "estrai solo zone OMI specifiche")
- Vuoi eventualmente integrare logica custom (ATECO classifier, geo-binning)

---

## 3. 🟡 omkarcloud/google-maps-scraper

**Status**: Botasaurus-based, 2.6k stars, attivo (Apr 10, 2026).

### Pro
- One-time payment, no subscriptions
- 50+ data points extracted
- Botasaurus framework (3.7k⭐ underlying) ha track record decente

### Contro
- **No distributed deployment** — single device only
- Crash reports e terminal hangs documentati (issue tracker)
- Layer commerciale ($16/mese SaaS, $28 desktop) → tension con DIY scaling

### Verdetto
Decente per **validazione PoC su una città**, ma **non scala a Italia**. Se vuoi single-machine, gosom è ancora più affidabile.

---

## 4. 🔴 SerpAPI / DataForSEO via wrapper

[serpapi/google-maps-scraper](https://github.com/serpapi/google-maps-scraper) è un **wrapper** per SerpAPI (servizio paid). $50/1k searches × ~2.3M query = **$115.000** per Italia full bootstrap. Out of scope per snapshot self-funded.

Stesso discorso per DataForSEO ($0.002/place × 3M = $6.000), già coperto in `04-paid-data-providers.md`.

---

## 5. Pattern di sintesi: cosa scegliere?

### Decision matrix

| Scenario | Tool | Note |
|---|---|---|
| **PoC singola città (Milano)** | Ghost Map Pro alone | Già pronto, 1-2 giorni |
| **Bootstrap Italia 3M places** | gosom + 10 workers + proxy | 4-6 giorni di scrape, €100-150 + 1-3 giorni setup |
| **Customizzazione parsing schema** | Crawlee + Playwright + Camoufox DIY | 1-2 settimane setup, più flessibile |
| **Updates settimanali post-bootstrap** | Ghost Map Pro distributed via utenti | Volume gestibile, IP residenziali multipli |
| **Coverage gap zones** | Single gosom worker on-demand | "vai a scrapare Lecce questa settimana" |

### Hybrid stack consigliato (vedi `06-poc-architecture.md` per dettagli)

```
Bootstrap T₀:        gosom distributed (4-6 giorni, una tantum)
                            │
                            ▼
                    PostgreSQL "reference dataset"
                            │
                            ├──► Refresh T₁ settimanale top 50 città
                            │       └─► gosom 1-2 workers, scheduled
                            │
                            └──► Long-tail + delta: Ghost Map Pro distributed
                                  └─► utenti free contribuiscono via opt-in
```

---

## 6. Compliance check su gosom + Crawlee

Entrambi MIT, free per uso commerciale. **Ma**: l'output (lista business da Google Maps) ha le stesse implicazioni ToS di GMP (vedi `05-compliance-matrix.md`):

- Maps ToS vieta scraping automatizzato
- Cassazione IT 11272/2021 dice scraping di dati pubblici non è penale
- Sui generis db right ti tutela come operatore SE l'investimento è sostanziale (gosom + workers + proxy = sostanziale ✓)

→ Compliance non è il blocker per i tool — è il blocker per la **redistribuzione** dei dati estratti. Trattato in `05-compliance-matrix.md`.

---

## 7. Repo NON ricorrenti che vale la pena ispezionare per detail

- [gosom/scrapemate](https://github.com/gosom/scrapemate) — il framework Go sotto gosom/google-maps-scraper. Riusabile per altri siti.
- [daijro/camoufox](https://github.com/daijro/camoufox) — patched Firefox. Critical building block del DIY stack.
- [apify/fingerprint-suite](https://github.com/apify/fingerprint-suite) — già ispezionato Phase B; non drop-in MV3, ma utile in Crawlee.
- [Adilnasceng/anti-tab-detect](https://github.com/Adilnasceng/anti-tab-detect) — interessante per Maps tab visibility detection bypass.

Tutti MIT/Apache, no licensing trap.

# GhostMap Pro — Mappa dei candidati di arricchimento/validazione

> **Generato:** 2026-05-28 — ricerca evidence-based (3 agenti paralleli + verifica live VIES).
> **Scopo:** mappa completa dei progetti open-source/API agganciabili ai dati **già catturati** dall'estensione (P.IVA, email, telefono, geo, sito), prima di scegliere cosa costruire.
> **Decisione capacità #1:** P.IVA checksum offline (scelta dall'utente). Vedi §4 per l'algoritmo pronto al porting.

---

## 1. Il principio architetturale (dove agganciare)

Il "next level" **non** si costruisce aggiungendo scraping/chiamate nel hot-path dei content script. Si costruisce trattando il dato già catturato come materia prima per uno **stadio di arricchimento separato**. Esistono 3 punti d'aggancio nativi, in ordine di rischio crescente:

| Punto | File/pattern esistente | Per cosa | Rischio |
|---|---|---|---|
| **A — In-extension, pure-function, offline** | [`lib/EmailValidator.js`](../../lib/EmailValidator.js), [`lib/phone-normalizer.js`](../../lib/phone-normalizer.js), [`background/data-exporter.js`](../../background/data-exporter.js) | Validazione/normalizzazione senza rete | ~zero |
| **B — In-extension, API async** | [`lib/enrichmentRetryQueue.js`](../../lib/enrichmentRetryQueue.js) + [`lib/CircuitBreaker.js`](../../lib/CircuitBreaker.js) | Chiamate a servizi esterni con rate-limit | medio |
| **C — Worker server-side + dashboard** | pattern `opportuni-poc/` (Hono + Postgres + Next.js) | Chiavi API segrete + reportistica/PDF | alto (infra) |

**Insight chiave:** hai già una retry-queue con circuit breaker (punto B). Qualsiasi validazione via API esterna (VIES) è il caso da manuale per quella macchina — rate-limit, cooldown adattivo, persistenza SW-safe già risolti.

---

## 2. Decision matrix — Pilastro A (offline, in-extension)

### 2.1 P.IVA — validazione formale (checksum)

| Progetto | Lang | Licenza | Stelle | Ultima attività | Verdetto MV3 |
|---|---|---|---|---|---|
| **se-panfilov/jsvat** | JS/TS | **MIT** | 139 | npm `jsvat@2.5.4` 2026-03; **repo archiviato** | **PORT-ALGORITHM** (estrai `italy.ts`, ~40 LOC) |
| jsvat-next / @accountable/jsvat | TS | MIT | 14 / — | 2024 | REFERENCE (fork stale) |
| stdnum (koblas) | JS/TS | MIT | — | attivo 2026-05 | REJECT (3.2 MB multi-country) |
| @marketto/codice-fiscale-utils | TS | MIT | — | 2025-05 | REJECT (CF-focused + deps dayjs) |
| codice-fiscale-js | JS | **CC-BY-SA** ⚠ | — | 2025-06 | REJECT (copyleft + CF) |
| fdisotto/partita-iva | PHP | MIT | 7 | 2022 | REFERENCE (PHP) |
| squeeze69/partitaiva | Go | **LGPL-3.0** ⚠ | 5 | 2023 | REFERENCE (Go, LGPL) |
| thesmokinator/italian-tax-validators | Python | MIT | 0 | 2026-03 | REFERENCE (Python) |
| stefanoscerra/ItalianVatHelper | C# | **nessuna** ⚠ | 1 | 2017 | REJECT (no license = no diritti) |
| cfpiva | JS | ISC | — | 2022 | PORT (tiny ma unmaintained) |

**Verdetto:** **portare l'algoritmo (~30 LOC), non vendorare**. Fonte canonica = `jsvat/src/lib/countries/italy.ts` (MIT). Motivi: il pacchetto pieno è 355 KB di regole EU per un bisogno da 30 righe, e il repo è ora **archiviato** (nessun fix futuro) → vendorare dà rischio di manutenzione senza il beneficio di dimensione. Una pure-function ha no eval / no DOM / no network → identica in service worker e content script.

### 2.2 Telefono — normalizzazione + tipo (mobile vs fisso)

| Progetto | npm | Licenza | Stelle | Ultima | Verdetto MV3 |
|---|---|---|---|---|---|
| **libphonenumber-js** | `libphonenumber-js` | **MIT** | ~2.978 | 1.13.3, 2026-05-22 (attivo) | **VENDOR-READY-OFFLINE** |
| google-libphonenumber | `google-libphonenumber` | MIT/Apache (GH NOASSERTION) | ~1.480 | 2026-01 | VENDOR ma pesante (~603 KB); carrier mapper **escluso** |
| @phonecheck/phone-number-validator-js | — | **proprietaria** | 1 | 2026-05 | REJECT (licenza + 22 MB BSON) |
| @devmehq/phone-number-validator-js | — | **BSL 1.1** (non OSI) | — | 2025-11 | REJECT (BSL vieta redistribuzione commerciale) |

**Fatti tipo-numero:** `getNumberType()` ritorna `MOBILE`/`FIXED_LINE`/`FIXED_LINE_OR_MOBILE`. **Solo la metadata `max` porta le regex per-paese del tipo** — `min`/`mobile` non distinguono affidabilmente. L'Italia è favorevole: mobile `3xx` vs fisso `0xx` sono nettamente distinguibili. **Carrier reale non disponibile** in nessun port JS (serve BSON proprietario → reject).
**Verdetto:** vendorare **libphonenumber-js** con metadata `max` o IT-only (generabile con `libphonenumber-metadata-generator`, pochi KB).

### 2.3 Email — qualità offline

| Progetto | Licenza | Stelle | Ultima | Verdetto MV3 |
|---|---|---|---|---|
| **disposable/disposable-email-domains** (lista canonica) | **MIT** | ~648 | commit **giornaliero**, 2026-05-28 (~72.300 domini) | **VENDOR-READY-OFFLINE** |
| deep-email-validator | **MIT** | ~916 | 2026-04 | **PARZIALE**: `validateRegex`/`validateTypo`/`validateDisposable` offline OK; `validateMx`/`validateSMTP` = Node sockets → NEEDS-SERVER |
| @devmehq/email-validator-js | **BSL 1.1** + repo archiviato | 107 | 2025-11 | REJECT |
| Truelist-Labs | proprietaria (SaaS) | — | — | REJECT (NEEDS-SERVER) |

**Pure-offline (vendorabile):** regex RFC-5322, typo/free-provider (`mailcheck`), blocklist disposable, role-based (`info@`,`noreply@`,`sales@`).
**Solo rete/socket (reject client-side):** MX presence, SMTP handshake, esistenza mailbox.
**Verdetto:** validatore offline thin (regex + set role/free + `mailcheck`) + vendorare la **`domains.txt` canonica** come `Set` hashato. ⚠️ NON usare npm `disposable-email-domains@1.0.62` (fermo al 2022) — prendere il `.txt` raw dal repo (aggiornato giornalmente). MX/SMTP rimandati a Worker (o DoH) in fase 2.

---

## 3. Decision matrix — Pilastri B/C (API esterne, P.IVA → dati azienda)

| Fonte | Accesso | Ritorna | Browser-callable? | Verdetto |
|---|---|---|---|---|
| **VIES** (UE ufficiale) | **Gratis**, no key | `valid` + **nome + indirizzo** (IT supportato — verificato live 2026-05-28: `FERRARI S.P.A.`) | **NO** (CORS 403 in preflight; SW fetch possibile con host_permissions) | **NEEDS-WORKER** |
| openapi.com "Company Name IT" | Paid €0.001/call, OAuth2 | nome + città (cheap) / 40+ campi (Dossier) | NO (token) | PAID / NEEDS-WORKER |
| OpenCorporates | Key, free 200/mese | nome, officers, parent/sub | NO | NEEDS-WORKER (quota minima, keying P.IVA debole per IT, licenza share-alike) |
| Registro Imprese / InfoCamere | — | — | — | **Nessuna API gratuita** name-from-P.IVA; visura ~€5 paid |

**VIES — dettagli operativi:**
- Endpoint REST/JSON moderno: `POST https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number`, body `{"countryCode":"IT","vatNumber":"..."}`.
- `GET .../check-status` → disponibilità per-paese (IT spesso "Available" ma a volte "Unavailable").
- Rate-limit per-stato (`MS_MAX_CONCURRENT_REQ`); funzioni async/batch per volumi.
- **ToS (rischio ALTO):** il disclaimer vieta espressamente la ritrasmissione per scopo commerciale e l'uso oltre il supporto all'attività di un "legitimate user". Bulk lead-enrichment è discutibile → query on-demand, non scraping massivo; cache aggressiva lato Worker.

---

## 4. Algoritmo P.IVA — pronto al porting (capacità #1)

Da `jsvat/src/lib/countries/italy.ts` (MIT). 11 cifre `d0…d10`, `d10` = check digit. Variante Luhn ("Odd/Even" italiano):

1. **Pre-processing:** strip prefisso `IT` e non-cifre. Reject se lunghezza ≠ 11 o non numerico. **Tenere la P.IVA come stringa di 11 char** — gli zeri iniziali sono significativi (`00000010215` è valida); mai coercire a Number.
2. Per `i=0..9`: `prod = digit[i] × mult[i]` con `mult = [1,2,1,2,1,2,1,2,1,2]`. Se `prod > 9` → `prod = floor(prod/10) + (prod%10)`. Accumula in `total`.
3. `check = (10 - (total % 10))`; se `check == 10` → `check = 0`.
4. **Valida** sse `check === digit[10]`.

**Edge case office-code (issue #51, ancora APERTA):** jsvat reject se `office < 1` o (`office > 201` & `≠888` & `≠999`), dove `office = Number(digits[7..9])`. Wikipedia/alcuni backend usano `1–121`. Il bound superiore **non è autoritativo** (l'Agenzia delle Entrate assegna codici ufficio sempre più alti) → per uno scraper, **validare solo checksum + lunghezza e allentare/saltare il range office-code** per evitare falsi negativi su P.IVA legittime.

---

## 5. Vincoli MV3 (riassunto)

| Tecnica | In-extension? | Note |
|---|---|---|
| Checksum P.IVA, regex email, libphonenumber-js, disposable-list | ✅ Sì | Pure JS, vendorabile |
| MX lookup / SMTP verify | ❌ No | Niente socket TCP raw; serve Worker o DoH |
| VIES / OpenCorporates / openapi | ❌ No (CORS/key) | Serve Worker (`opportuni-poc` pattern) |
| Codice remoto (CDN/eval) | ❌ Vietato da MV3 | Tutto vendorato localmente |

---

## 6. GDPR (paletti)

- Nome/P.IVA/indirizzo di una **persona giuridica** → generalmente **non** dato personale.
- **Officer/PII** (nomi amministratori, quote da OpenCorporates/openapi Dossier) → **dato personale** → serve base giuridica (legittimo interesse + LIA), minimizzazione, retention, trasparenza Art. 14.
- **Trappola ditte individuali:** P.IVA/nome di una ditta individuale **è** dato personale.
- **Raccomandazione:** conservare inizialmente solo nome+indirizzo entità da VIES; arricchimento officer dietro necessità esplicita. Mantieni il pattern di de-identificazione già in [`lib/opportuni-auth.js`](../../lib/opportuni-auth.js).

---

## 7. Sequenza raccomandata

1. **Capacità #1 (1 giornata, rischio ~zero):** P.IVA checksum offline → modulo `piva-validator` condiviso (UMD: classic script + ES module), colonna CSV "P.IVA valida" + badge sidepanel. PoC in sottocartella del progetto.
2. **Capacità #2 (basso rischio):** telefono mobile/fisso via libphonenumber-js → potenzia `phone-normalizer`.
3. **Capacità #3 (2-3 giorni):** VIES via Worker (`opportuni-poc`), cache Postgres, on-demand. Cross-check nome Maps vs nome VIES.
4. **Strategico:** reportistica automatica sul Worker + dashboard esistente.

---

## Sources

- VIES REST (verificato live 2026-05-28): `ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` + `/check-status`
- [VIES disclaimer/terms](https://ec.europa.eu/taxation_customs/vies/disclaimer.html?locale=En) · [Check a VAT number (VIES) — Your Europe](https://europa.eu/youreurope/business/taxation/vat/check-vat-number-vies/index_en.htm)
- [se-panfilov/jsvat](https://github.com/se-panfilov/jsvat) (algoritmo `italy.ts`, issue #51 office-code)
- [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js) · [google/libphonenumber](https://github.com/google/libphonenumber)
- [disposable/disposable-email-domains](https://github.com/disposable/disposable-email-domains) · [deep-email-validator](https://github.com/mfbx9da4/deep-email-validator)
- [OpenCorporates API](https://api.opencorporates.com/documentation/API-Reference) · [openapi.com Italian Company Name](https://openapi.com/products/italian-company-name) · [InfoCamere](https://www.infocamere.it/en/registro-imprese-principali)

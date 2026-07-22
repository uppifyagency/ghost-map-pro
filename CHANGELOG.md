# Changelog

Tutte le modifiche rilevanti a Ghost Map Pro. Formato ispirato a
[Keep a Changelog](https://keepachangelog.com/it/1.1.0/); versioning
[SemVer](https://semver.org/lang/it/) (allineato a `manifest.json` / `package.json`).

## [9.12.13] — Reliability & hardening (2026-06 → 2026-07)

Tre passaggi di review avversariale sono atterrati sotto questa versione senza bump di
`manifest.json`. Suite **136/136** verde, probe 28/28.

### ATP review (2026-07) — HIGH + MEDIUM + LOW, tutti chiusi
- **Concorrenza / JobQueue** — auto-recovery del circuit breaker della coda e
  persistenza atomica read-modify-write (F1/F2/F3); keepalive del service worker
  vincolato allo start confermato, popup risolti in ritardo legati alla cleanup
  (AS-1/AS-2); `cleanupTabs`/`_forgetWindow` sfoltisce entrambi i tracker solo su
  chiusura confermata (AS-3).
- **Lifecycle MV3** — reconfigure autoritativo dei singleton di ghost-config
  (LC-1/LC-4); burst-cooldown che rispetta lo stop a metà sleep, `AutoScaler.reset`
  che azzera `_paused`, `SessionPool.retiredSessionIds` con cap FIFO (F4/LC-5/LC-6);
  `AutoScaler.stop()` no-op deliberato come da contratto di shutdown (LC-3).
- **Bridge / JSPB** — canaries di drift (count + null + warn, `payload.drift`) e
  guardie di range condivise (`lib/rangeGuards.js`) su entrambe le seam del bridge
  (BR-2/BR-3).
- **Data integrity** — merge array-union dei social via SSOT `lib/enrichmentMerge.js`
  (`mergeSocialMaps`), fallback null dell'enrichment senza "resurrezione" di dati,
  drain post-save che ri-accoda in caso di fallimento (W1/W2/BR-4).
- **Export** — cell-safety CSV/MD via singolo wrapper SSOT (anti formula-injection),
  `scrapeStatus` in JSON export, conteggi del failed-modal sulla email pulita SSOT,
  guardia rating a singolo decimale (BR-1/E1/E3/E5/X3/X4/E4/E6).
- **Extraction** — breaker R16 che esenta i campi opzionali; il detail-fetcher emette
  il rating solo su corroborazione non ambigua; email breaker con backoff esponenziale
  (×2, cap ×16) allineato a `lib/CircuitBreaker` (X1/X2/LC-2).
- **Nuove lib**: `lib/enrichmentMerge.js`, `lib/rangeGuards.js`.

### Forensic review (2026-06-11) — 16/18 chiusi
- Chiusi 16 bug su 18 (commit `bcc7e40`/`ffe684a`/`9d69af1`). Restano 2 decisioni di
  prodotto rimandate: selettori UI "finti" e bypass `robots.txt` (l'utente vuole
  testare prima).

### Audit end-to-end (2026-06-10) — tutti risolti
- Risolti tutti i finding dell'audit `AUDIT_REPORT_2026-06-09.md` in 2 lotti con doppio
  passaggio avversariale (commit `5c59407`); chiusi anche i residui documentati in
  `rimanenze.md` (BUG-2/3/4/5/6/7/8 + F8) — P.IVA non validata non più persa
  silenziosamente in export, type-guard rating asimmetrico.

### Security
- `manifest.json`: web-accessible-resource del watcher ristretta alle origin di
  Google Maps (CO-8).

## [9.12.3] – [9.12.14] — Bug-hunter hardening wave (2026-05-09)

Batch di bug-hunt avversariale (81 bug totali nella campagna, tutti risolti e mergiati).
Highlight:
- **Falsy-defaults codemod** `||` → `??` a livello di codebase per i default delle
  option (evita di scartare `0`/`""`/`false` legittimi) — su `FingerprintGenerator`,
  `AutoScaler`, `SessionPool`, `JobQueue`, `Statistics.calculatePercentiles`.
- **EmailExtractor**: anchor EOS di TIER 1 per il pattern image-size (falsi positivi).
- **URL normalizer**: chiave canonica idempotente (CID) + preservazione URL completo
  in area-search (H-01, strip su `?` prima della canonicalizzazione).
- **Message router**: null-coalesce del payload in `handleMessage`.
- **Robots compliance**: escape regex che mancava `?`.

## [9.12.0] – [9.12.2] — Area-search fix-phase (2026-05-08)
- Fix-phase pass 1 dell'area-search + Wave 1 su hours/rating/website.
- Address parser con anchor ZIP-first (MCP-A) e patch MCP-B combinate.

## [9.11.0] — Area-search detail-fetch (2026-05-07)
- Mirror del detail-fetch v9.10 dentro i tab del popup di area-search.

## [9.10.0] — Enrichment refactor (2026-05-07)
- Singola chiave URL canonica + retry queue per l'enrichment.

## [9.9.0] — Detail-fetch di default (2026-05-06)
- Detail-fetch (`/maps/preview/place`) abilitato di default.

## [9.8.0] — Simplification (2026-05-06)
- Rimosso il ramo SCROLL-CAPTURE (refutato empiricamente) e gating dei log.
  La cattura durante lo scroll passa al watcher di stato + detail-fetcher.

---

Per la storia precedente a v9.8 vedi il log git e i report in `docs/`.

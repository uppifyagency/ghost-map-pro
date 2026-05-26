# Layer: Trend_ghost/

> **Status:** Overview-level mapping.
> **Generated:** 2026-05-26
> **Verdict:** ARCHIVE CANDIDATE — standalone PoC, zero runtime references from main extension.

## Overview

`Trend_ghost/` è un **progetto Chrome extension standalone**, non un fork attivo di GhostMap Pro. È un proof-of-concept per analisi di trend di mercato su Google Maps ("Market Pulse" — come cambia il panorama commerciale di un quartiere nel tempo). Include snapshot immutabili, calcolo di delta, e reporting investor-grade.

**Documentation date:** 2025-12-14 (requirements.md, architecture.md, security-audit.md di buona qualità).
**Sample data:** snapshot reale di Modena (pizzerie) presente — il formato capsule funziona.

## Manifest comparison

| Campo | Root `manifest.json` | `Trend_ghost/manifest.json` |
|---|---|---|
| Name | Ghost Map Pro | TREND_GHOST |
| Version | 9.12.13 | 1.0.0 |
| Focus | Lead extraction (email/P.IVA/phone) | Trend analysis (snapshot diff) |
| Permissions | Extensive | Minimal |

Identità d'estensione distinte → non un fork di codice in evoluzione, ma un progetto separato hostato nella stessa repo.

## File status

### DRIFTED — varianti semplificate di file root (5 file)

| File | LOC Trend_ghost | LOC root | Drift |
|---|---|---|---|
| `lib/config.js` | 80 | 476 | Stripped to essentials. |
| `lib/db.js` | 266 | 1.478 | Schema minimale solo per snapshot. |
| `lib/SelectorEngine.js` | 244 | 1.035 | Core extraction only. |
| `lib/utils.js` | 94 | 770 | Utility subset. |
| `background/sw.js` | 221 | ~3 | SW autonomo (mentre root usa modulo entry minimale + import). |
| `background/area-search.js` | 842 | 3.287 | Portato e semplificato da GMP. |

### UNIQUE TO TREND_GHOST (4 moduli, 574 LOC)

| Modulo | LOC | Cosa fa |
|---|---|---|
| `lib/Snapshot.js` | 133 | Capsule dati immutabile, integrità SHA-256, serializzazione YAML+JSON. |
| `lib/TrendEngine.js` | 115 | Delta computation funzionale puro; analisi trend categoria con Chi-quadrato per significatività. |
| `lib/MarketPulse.js` | 81 | Sintesi report markdown (formattazione investor-grade). |
| `lib/GeoExport.js` | 245 | Export GeoJSON/heatmap per QGIS, kepler.gl, Tableau. |

Altri file drifted/specifici:
- `content/DOMObserver.js`, `content/scraper.js` — observer/scraper semplificati.
- `ui/sidepanel.js` (683 LOC), `ui/sidepanel.css` (582 LOC) — sidepanel trend-specifico con flussi snapshot/comparison/export.

## Cross-references

**ZERO runtime imports.** Nessun file fuori da `Trend_ghost/` carica file dentro `Trend_ghost/`. L'unica menzione fuori è in `file_inventory.txt` (puro elenco file).

## Verdict

**Archive candidate.** PoC con algoritmi unici (TrendEngine, Snapshot immutabilità, MarketPulse) potenzialmente preziosi per feature future, ma completamente disconnesso dall'estensione di produzione.

**Opzioni:**
1. **Archive** in `archive/poc-trend/` o repo separata, se trend analysis non è in roadmap a breve.
2. **Estrarre** i 4 moduli unique (Snapshot/TrendEngine/MarketPulse/GeoExport) in una shared lib se la feature viene approvata.
3. **Lasciare in repo** ma documentare lo status di PoC (oggi non c'è nessun marker che lo indichi chiaramente al di fuori della comparsa in `file_inventory.txt`).

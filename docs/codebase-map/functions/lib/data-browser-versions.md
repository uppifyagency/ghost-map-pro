# lib/data/browser-versions.js (43 LOC)

> **Role:** Single-source-of-truth dataset for the major Chrome/Firefox/Edge/Safari versions used to programmatically expand the fingerprint pool. Kept as a small structured object so a separate scheduled script can refresh it without rewriting fingerprint logic.
> **Consumed by:** `lib/FingerprintGenerator.js` (imports `BROWSER_VERSIONS` at line 22; uses it in `_buildExpandedPool` to enumerate Chrome/Firefox/Edge `× OS × locale` combinations; surfaces via `FingerprintGenerator.getBrowserVersionsMeta()`).

## Module-level

### Imports
None.

### Constants

#### `BROWSER_VERSIONS` — line 18 (exported, also default export at line 43)
Top-level object with five keys:

| Key | Shape | Purpose |
|---|---|---|
| `lastUpdated` | ISO date string (e.g. `'2026-05-03'`) | Stale marker. Per file header (lines 13–15), >120 days = anti-detection risk (not a security issue); the auto-update script flags it. |
| `chrome.majors` | `[136, 135, 134, 133]` (line 23) | Last 4 stable major versions on desktop OS. Used in `_buildChromeProfile` (FG line 522). Comment (lines 21–22) notes 4-version spread is the realism budget. |
| `firefox.majors` | `[136, 135, 134, 128]` (line 28) | Last 3 stable + current ESR. `128` is explicitly flagged as ESR in inline comment. |
| `edge.majors` | `[136, 135, 134, 133]` (line 31) | Mirrors Chrome cadence. |
| `safari.versions` | array of `{ major, minor, webkit }` objects (lines 35–39) | Safari uses a different (major, minor, webkit) shape because UA construction needs all three. |

### Module-level state
None — the export is a frozen-by-convention literal (no `Object.freeze`, but treated as read-only).

## Public API

### `BROWSER_VERSIONS` (named + default export) — lines 18, 43
- **Type:** `{ lastUpdated: string, chrome: { majors: number[] }, firefox: { majors: number[] }, edge: { majors: number[] }, safari: { versions: Array<{major:number,minor:number,webkit:string}> } }`
- **Side-effects:** none.
- **Notes:** consumers must treat as read-only; mutating at runtime would corrupt the singleton fingerprint pool computed at FG module load.

## Domain knowledge

### Structure rationale
- **Chrome/Firefox/Edge** are version-only — UA strings are constructed from a single integer (`major`) because their per-version differences are predictable: only the `Chrome/N.0.0.0` token and the `Sec-CH-UA "Chromium";v="N"` token change.
- **Safari** carries `(major, minor, webkit)` because Safari's UA embeds `Version/17.6` AND `Safari/605.1.15` and the WebKit token is independently versioned. The current generator does **not** iterate Safari (no `_buildSafariProfile`); Safari is represented only via the curated anchor `safari_macos_17` profile (FG line 263). The `safari.versions` field is staged data for future expansion.

### Last-known versions (at `lastUpdated: '2026-05-03'`)
- Chrome stable: **136** (newest), back to **133**
- Firefox stable: **136**, **135**, **134** + ESR **128**
- Edge stable: **136**, back to **133**
- Safari: **18.0** (webkit 618.1.15), **17.6** & **17.5** (webkit 605.1.15)

### Refresh contract
Per file header (lines 4–11):
- Refresher: `scripts/update-fingerprint-versions.mjs`
- Sources of truth:
  - Chrome: `https://chromiumdash.appspot.com/fetch_releases?platform=Win64`
  - Firefox: `https://product-details.mozilla.org/1.0/firefox_versions.json`
  - Edge: manual (tracks Chromium)
  - Safari: manual (tracks Apple stable)
- Hand-edits are allowed between automated runs, but entries must stay **newest-first** within each browser block.

### Drift inside the repo (noted, not a bug here)
`lib/FingerprintGenerator.js` has a hand-maintained banner (lines 25–43) claiming "CURRENT VERSIONS: Chrome 132-134, Firefox 134, Edge 132, Safari 17.6" — older than the `BROWSER_VERSIONS` table itself. The R1 expansion (FG `_buildExpandedPool`, line 517) uses `BROWSER_VERSIONS` so the live pool reflects the newer numbers; the comment is documentation-rot only.

## Cross-module knowledge
- `FingerprintGenerator` consumes `BROWSER_VERSIONS.chrome.majors` / `firefox.majors` / `edge.majors` inside `_buildExpandedPool` (FG lines 522, 532, 542). The Cartesian product `majors × OS-matrix × locales` is the entire R1 expansion mechanism — see `lib/FingerprintGenerator.md` for matrix shapes.
- `FingerprintGenerator.getBrowserVersionsMeta()` (FG line 858) returns a defensive shallow copy so a deploy-validation script can confirm the version table is what was shipped.

## Recent fixes referenced
- **R1 (TIER B)** — file is the input to programmatic profile expansion (10 curated → 50+ via the matrix).

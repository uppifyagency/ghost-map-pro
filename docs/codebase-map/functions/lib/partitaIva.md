# lib/partitaIva.js (~150 LOC) (SSOT — 2026-05-29; BUG-8 #8.1 2026-07-07)

> **Role:** Single source of truth for extracting an Italian Partita IVA (11 digits) from free text (page textContent / meta / raw HTML). Consolidated three drifting regex copies. Every candidate is checksum-validated (`validatePartitaIva` from `lib/sanitize.js`), so a looser composite label pattern can never inject an unrelated 11-digit run. ReDoS-hardened: every gap quantifier is bounded (`{0,20}`/`{0,30}`), and a horizontal-whitespace collapse pre-pass keeps the effective gap within bound (locked by `tests/run-piva-redos-timing-node.mjs`).
> **Consumed by:** `offscreen/parser.js` (`extractItalianTaxCodes`), `background/index.js` (`parseHTMLDirect` fallback), `background/TabScraperFallback.js` (`extractTaxCodesFromText`, run in the SW — see BUG-8 A1). Results flow via `italianTaxCodes` → `buildBusinessUpdates` → `updateBusinessMerge` → DB → CSV export.

## Module-level

### Imports
- `validatePartitaIva` from `./sanitize.js` — the checksum gate.

### Constants
- `STRICT_PATTERNS` — 4 label-anchored patterns ("P.IVA"/"Partita IVA"/"VAT", bare "IT"+11 digits, "Numero IVA"/"N.IVA", "PI"). Tried first, in order.
- `COMPOSITE_PATTERN` — composite-label fallback ("P.IVA/C.F. NNN", "Cod.Fisc./Part.IVA/… NNN"): label + ≤30 non-digit/non-newline chars + 11 digits. Lazy, bounded, ReDoS-safe.
- `ALL_PATTERNS = [...STRICT_PATTERNS, COMPOSITE_PATTERN]`.

## Public API

### `extractPartitaIvaWithRaw(text)` — (NEW, BUG-8 #8.1)
- **Params:** `text: string|any`.
- **Returns:** `{ partitaIva: string|null, partitaIvaRaw: string|null }`.
- **Algorithm:** collapse horizontal whitespace; scan `ALL_PATTERNS` in order; return `{partitaIva: candidate, partitaIvaRaw: null}` on the FIRST checksum-valid match. If none valid, `partitaIvaRaw` carries the FIRST invalid candidate seen (strict-first ordering prefers a label-anchored match over the composite fallback), `partitaIva: null`. Null-safe → `{partitaIva:null, partitaIvaRaw:null}`.
- **Why:** BUG-8 #8.1 — a real P.IVA with an OCR/typo (checksum false negative) was DISCARDED inside the function and vanished; now the rejected candidate is surfaced so it reaches the CSV "Partita IVA (Raw/Unvalidated)" column (col 54) for the user to correct by hand.

### `extractPartitaIva(text)` — line ~135
- **Params:** `text: string|any`.
- **Returns:** `string|null` — canonical 11-digit P.IVA, or null.
- Thin wrapper: `return extractPartitaIvaWithRaw(text).partitaIva;` — **byte-identical** to the pre-BUG-8-#8.1 behaviour (same patterns, order, first-valid-wins). Callers that don't need the raw keep using this.

## Tests
- `tests/run-piva-composite-label-node.mjs`, `run-piva-redos-timing-node.mjs`, `run-piva-raw-export-bug8-node.mjs`, `run-piva-raw-realpath-bug8-node.mjs` (real extraction→ingest→col 54), `run-tab-fallback-piva-extraction-bug8-node.mjs` (SW-side helper), `run-business-updates-piva01-node.mjs`.

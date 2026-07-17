# lib/phone-normalizer.js (159 LOC)

> **Role:** Pure-function E.164-style phone normalizer for European phone formats, with explicit handling of the Italian 06/07 vs French mobile collision (M6-FLAW2 fix). Outputs phone strings either prefixed with the international country code (`+39…`, `+33…`, `+49…`, `+34…`, `+44…`) OR — for Italian landlines without context — preserved as-is to keep the leading 0. Additionally provides Excel-safe CSV formatters that wrap values in `="…"` formulas to defeat Excel's auto-numeric coercion (which would strip leading zeros / `+` signs). Includes a single quote-safe SSOT wrapper `formatExcelTextCsv` (C2-csv-cell, BR-1 fix) that doubles internal quotes to prevent CSV cell splitting on hostile page-forgeable bridge data.
> **Consumed by:** `content/extractor.js`, `background/services/enrichment.js`, `lib/ExportAPI.js` (CSV export uses `formatPhoneForCsv` and `formatPartitaIvaForCsv`), `offscreen/parser.js`.

## Module-level

### Imports
None — fully self-contained.

### Constants
None at module level — all regex/country-code logic is inline.

### Module-level state
None.

## Public API

### `normalizePhone(phone, options = {})` — line 22
- **Params:**
  - `phone: string|any` — raw phone string (may include spaces/dots/dashes/parens).
  - `options.country: 'IT'|'FR'|string` — disambiguation hint for the 06/07 collision. **Defaults to `'IT'`** when omitted (PHONE-01) — this module only ever sees Italian numbers (Italian Maps pipeline + CSV exporter).
- **Returns:** `string` — normalized number, or empty string for falsy input.
- **Algorithm (ordered country-code resolution):**
  1. Falsy → `''`. Cast to string + trim.
  2. **Already prefixed:** starts with `+` → return as-is.
  3. **Strip formatting:** `replace(/[\s\.\-()]/g, '')` builds a digits-only `cleaned` form.
  4. **IT mobile** `^3\d{9}$` (10 digits, starts with 3): prepend `+39`.
  5. **M6-FLAW2 disambiguation** `^0[67]\d{8}$` (10 digits, starts with 06/07). `const country = options.country || 'IT'` (PHONE-01: IT is the default):
     - `country === 'IT'` (incl. no-context default) → `+39 <2-digit area> <8-digit subscriber>` (Italian landline; Rome=06, others e.g. Genova=07).
     - `country === 'FR'` → `+33 <1-digit> <8-digit subscriber>` (French mobile; drop leading 0, single-digit after country code).
     - Any other explicit country → return ORIGINAL `phoneStr` unchanged (does NOT fabricate a `+33` number).
  6. **DE mobile** `^01[567]\d{7,9}$` (10–12 digits, German mobile prefixes 015x/016x/017x): `+49<cleaned[1:]>` (drop leading 0).
  7. **ES mobile** `^[67]\d{8}$` (9 digits, starts with 6 or 7): `+34<cleaned>`.
  8. **UK mobile** `^07\d{9}$` (11 digits): `+44<cleaned[1:]>` (drop leading 0).
  9. **Fallback for landlines / unrecognized:** return ORIGINAL `phoneStr` (preserves leading 0 — crucial for Italian landlines stored without country context).

### `formatPhoneForCsv(phone, options = {})` — line 100
- **Params:**
  - `phone: string` — phone (raw or already normalized).
  - `options.country` — forwarded verbatim to `normalizePhone` (PHONE-01); defaults to IT there.
- **Returns:** `string` — Excel formula `"=""<normalized>"""` wrapped in CSV quotes. Empty string for falsy input.
- **Algorithm:**
  1. `normalizePhone(phone, options)` first.
  2. Wrap in `="value"` Excel formula.
  3. CSV-escape: double-quote internal quotes, surround in quotes. Final on-disk form: `"=""+393939896577"""`.
  4. Excel parses this as text formula `="+393939896577"` and displays the literal string, preserving `+` and leading zeros.

### `formatPartitaIvaForCsv(partitaIva)` — line 142
- **Params:** `partitaIva: string`.
- **Returns:** `string` — Excel formula `"=""<piva>"""`. Empty string for falsy/non-string/empty-after-trim input.
- **Algorithm:** Trim only — no validation, no formatting. Routes through `formatExcelTextCsv` (SSOT) to preserve leading zeros (11-digit Italian P.IVAs frequently start with `0`) AND safely double internal quotes.
- **Notes:** This function does NOT call `validatePartitaIva` from `lib/sanitize.js` — it's purely a presentation-layer helper. Validation happens upstream in `sanitizeBusinessData`.

### `formatExcelTextCsv(value)` — line 110
- **Params:** `value: any` — the value to escape (phone, P.IVA, C.F., or any string needing CSV/Excel safety).
- **Returns:** `string` — Excel formula `"=""<value with internal \" doubled>"""`. Empty string for null/undefined/empty input.
- **Algorithm:**
  1. Cast to string; falsy → `''`.
  2. Replace every `"` with `""` (CSV quote-doubling).
  3. Wrap in `="…"` Excel formula and CSV quotes.
  4. Final form: `"=""01234567890"""` (page-forged hostile input like `+39\",=cmd|…` becomes `"=""+"" 39\\\",=cmd|…"""`, a single CSV cell with embedded quotes, not a column-shifted formula injection).
- **Usage (C2-csv-cell, BR-1 fix):** SSOT for every phone/P.IVA/C.F. cell on BOTH export paths (background/data-exporter.js and lib/ExportAPI.js). Prevents CSV column-shift + formula-injection when the value itself contains a `"` (page-forgeable MAIN-world bridge fields like `observer.js:540` phone relay).

### `export default { normalizePhone, formatPhoneForCsv, formatPartitaIvaForCsv, formatExcelTextCsv }` — line 157

## Internal helpers
None.

## Domain-specific knowledge captured

### Country code resolution (ordered match table)

| Pattern (digits only) | Country | Output | Notes |
|---|---|---|---|
| `^\+` | (any) | unchanged | Already international |
| `^3\d{9}$` | IT mobile | `+39<10digits>` | 10 digits, starts with 3 |
| `^0[67]\d{8}$` + `country:'IT'` | IT landline | `+39 0X XXXXXXXX` | Rome/Genova area codes |
| `^0[67]\d{8}$` + `country:'FR'` | FR mobile | `+33 X XXXXXXXX` | Drop leading 0 |
| `^0[67]\d{8}$` (no context) | IT landline (default) | `+39 0X XXXXXXXX` | PHONE-01: IT is the default (was silent `+33`) |
| `^0[67]\d{8}$` + other explicit country | preserved | unchanged | No `+33` fabrication |
| `^01[567]\d{7,9}$` | DE mobile | `+49<rest>` | 015x/016x/017x |
| `^[67]\d{8}$` | ES mobile | `+34<9digits>` | 9 digits |
| `^07\d{9}$` | UK mobile | `+44<rest>` | 11 digits |
| anything else | preserved | unchanged | Keeps leading 0 |

### M6-FLAW2 disambiguation
Italian landlines (Rome = 06, several Northern provinces = 07x) and French mobiles (07xx active since 2010) share the `0[67]` prefix → ambiguous in isolation. The fix introduces a `country` option:

- Italian context (`'IT'`) → landline shape, prefix `+39 0X `.
- French context (`'FR'`) → mobile shape, prefix `+33 X `, leading 0 dropped.
- No context → **IT landline default** (PHONE-01, 2026-06-09; `options.country || 'IT'`). The previous silent French-mobile (`+33`) default was a corruption bug for Rome (06) and 07 landlines and has been removed.
- Any other explicit country → number preserved unchanged (the function no longer fabricates a `+33` number for non-IT/FR callers).

The caller MAY thread its domain knowledge (Maps locale, scraped country) to override the default, but the default is now correct for this codebase: every consumer (the Italian Maps pipeline and the CSV exporter) only sees Italian numbers, so the no-context path produces an Italian landline rather than a mis-classified French mobile.

### Excel CSV preservation
- Bare phone `+393939896577` written to CSV would be coerced to a number by Excel → loses `+` and may switch to scientific notation.
- Bare P.IVA `03372240360` would lose the leading `0`.
- The `="…"` formula trick (with CSV's `"` → `""` escaping) writes `"=""03372240360"""` on disk; Excel evaluates the formula as a text constant and displays it literally.
- Output is intended for direct CSV cell content, no further escaping needed by the caller.

### What this module does NOT do
- No Luhn / checksum validation of P.IVA (that lives in `lib/sanitize.js`).
- No regex extraction of phones from free text (that lives in `lib/SelectorEngine.js` strategy arrays).
- No length validation (the only length gate is the per-country pattern; everything else passes through).

## Recent fixes referenced
- **BUG-011** — added German/Spanish/UK mobile patterns.
- **M6-FLAW2** — context-aware `country` option for 06/07 IT/FR disambiguation.
- **PHONE-01 (2026-06-09)** — `normalizePhone` now defaults `options.country` to `'IT'` (was `undefined`). The 06/07 no-context input is now treated as an Italian landline (`+39 0X XXXXXXXX`) instead of the old silent French `+33<9digits>` default; French remains available via explicit `{country:'FR'}`, and any other explicit country preserves the number instead of fabricating `+33`. `formatPhoneForCsv(phone, options = {})` now accepts and forwards `options` to `normalizePhone`.

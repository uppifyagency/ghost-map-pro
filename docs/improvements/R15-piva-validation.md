# R15 — Italian VAT (Partita IVA) checksum validation

**Tier**: A · **Status**: shipped · **Risk**: low · **Effort**: ~1h

---

## Problem statement

`offscreen/parser.js:extractItalianTaxCodes()` extracts Partita IVA strings
from page text via regex (e.g., `P.IVA: 12345678901`). The regex only
verifies the *form* (11 digits), not the *checksum*. Garbage like
"99999999999" or "12345678901" matches the regex and reaches the database.

Downstream consequences:
- Email-export CSVs contain syntactically-valid but mathematically-invalid
  PIVAs that fail at the buyer's CRM ingestion.
- Data quality metrics over-report PIVA coverage.
- Future VIES active-check (TIER C) wastes API quota on impossible numbers.

## Decision

Implement the official Agenzia delle Entrate checksum (DM 23/12/1976) inline
in `lib/sanitize.js` as three exported functions:

```js
normalizePartitaIva(value)   // strip "IT" prefix, separators → 11 digits or ''
validatePartitaIva(value)    // boolean: 11 digits AND valid checksum AND not sentinel
sanitizePartitaIva(value)    // canonical 11-digit string OR null
```

Then wire `sanitizePartitaIva` into `sanitizeBusinessData`:

| Input PIVA           | `partitaIva`     | `partitaIvaRaw`     | `partitaIvaInvalid` |
|----------------------|------------------|---------------------|---------------------|
| valid (e.g., `IT 123.4567.8903`) | `'12345678903'` | (unset) | `false` |
| invalid (e.g., `99999999999`)    | `null`         | `'99999999999'` | `true` |
| absent / empty       | unchanged        | (unset)             | (unset)             |

## Algorithm

DM 23/12/1976, Annex A, art. 4:

1. PIVA is exactly 11 digits.
2. The 11th digit is the check digit.
3. For digits in odd positions (1,3,5,7,9) of the first 10: add directly.
4. For digits in even positions (2,4,6,8,10): double them; if the result
   is greater than 9, subtract 9 (equivalent to summing the result's
   digits — a Luhn-variant).
5. Sum both. Check digit = `(10 − sum mod 10) mod 10`.

Additionally, sentinel patterns (`00000000000`, `99999999999`,
`11111111111`, …) are rejected even when the math happens to validate,
because these are administratively-impossible synthetic placeholders.

## Why no library (Marketto, jsvat, etc.)

Steelmanned and rejected:

- **`@marketto/codice-fiscale-utils`**: ~80–100KB minified including the
  `comuni` table. Useless for B2B (we don't validate Codice Fiscale of
  individuals); the bundle hit is not justified by the PIVA-only need.
- **`jsvat`**: covers 30+ EU countries; we only need IT. ~10KB for one
  algorithm we can write in 20 lines.
- **`check-partita-iva`**: external dependency for a 4-line algorithm.

The PIVA checksum has been stable since 1976. The cost of writing it
inline is one function and one test file. The cost of an external
dependency is supply chain risk, bundle bloat, and version churn.

## Tests

`tests/r15-piva-validation.test.js` — 42 cases covering:

- Normalization (8): IT prefix, separators, null/undefined/object input
- Valid acceptance (7): five computed-valid PIVAs + IT prefix + whitespace
- Checksum rejection (6): off-by-one + three sentinels
- Malformed rejection (7): empty / short / long / letters / null / undefined
- Canonicalization (5): canonical form, null on invalid, sentinel rejection
- `sanitizeBusinessData` integration (9): pass-through, raw preservation, flag
  semantics, field preservation

All five reference VALID_PIVAS were checksum-verified before being added
to the test suite (see commit message). Replacing them with arbitrary
"real-company PIVAs from memory" is a known-failure mode and is called
out in the test file header.

## Out of scope

- **VIES active-check** (whether the PIVA is currently registered and
  active with the EU VAT system) — separate ticket, TIER C.
- **PIVA → Codice Fiscale equivalence** for sole proprietors. Unrelated;
  we don't claim either is valid as the other.
- **Province-of-issue lookup** (digits 1–7 encode the provincia). Not used
  by the product; would only add bundle weight.

## Wire-up sites

`lib/sanitize.js:sanitizeBusinessData` is called in the data-ingest path
before `db.saveBusiness`. The validator therefore acts as a *boundary*
filter — invalid PIVAs are dropped (set to null) but the original is
preserved on `partitaIvaRaw` so a future VIES retry pass can revisit it.

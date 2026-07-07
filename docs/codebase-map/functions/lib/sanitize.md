# lib/sanitize.js (219 LOC)

> **Role:** Content-script ingest-boundary sanitization. Three concerns: (1) HTML-tag and control-char strip on DOM-extracted strings (anti-XSS over the `chrome.runtime.sendMessage` wire), (2) prototype-pollution-safe deep merge replacing `Object.assign` for untrusted external data, (3) Italian Partita IVA Luhn-style checksum validation per DM 23/12/1976 — rejects 11-digit-but-mathematically-invalid PIVAs before they enter IndexedDB. Drops invalid PIVA to null while preserving the raw extraction on `partitaIvaRaw` and flagging the record `partitaIvaInvalid: true` so a future VIES active-check pass can revisit it. Sanitizes business-data objects in one call.
> **Consumed by:** `content/extractor.js` (just before `chrome.runtime.sendMessage`), `background/services/enrichment.js` (validates extracted PIVA), `lib/db.js` `saveBusiness` (ingest boundary) + `saveBusinessFillHoles` (BUG-4 DLQ drain, uses `fillHolesMerge`), `background/index.js` `handleBusinessFound` (dedup back-fill via `fillHolesPatch` inside `db.updateBusinessMerge`, BUG-4 inverse 2026-07-07).

## Module-level

### Imports
None — fully self-contained.

### Constants
- `DANGEROUS_KEYS = ['__proto__', 'constructor', 'prototype']` (line 18) — prototype-pollution attack surface for `Object.assign`/spread merges.

### Module-level state
None.

## Public API

### `sanitizeString(value)` — line 28
- **Params:** `value: string|any`.
- **Returns:** `string`.
- **Algorithm:**
  1. `null`/`undefined` → `''`.
  2. `String(value)`.
  3. Strip HTML tags: `replace(/<[^>]*>/g, '')`.
  4. Strip C0 control chars except `\t`, `\n`, `\r`: `replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')`.
- **Notes:** Preserves Unicode, accents, punctuation, business-text whitespace. Does NOT lowercase or trim.

### `safeMerge(target, source)` — line 56
- **Params:** `target: Object`, `source: Object`.
- **Returns:** mutated `target` with safe properties merged from source.
- **Algorithm:**
  1. Non-object source → return target unchanged.
  2. Iterate `Object.keys(source)`.
  3. Skip any key in `DANGEROUS_KEYS`.
  4. **Recursion:** if `sourceValue` is a non-null non-array object, ensure `target[key]` is an object then `safeMerge(target[key], sourceValue)`.
  5. Otherwise direct assignment.
- **Notes:** Arrays are assigned wholesale (not deep-merged). No structural sharing concerns — caller still owns `source`.

### `fillHolesMerge(existing, incoming, skipKeys=[])` — line ~82 (added 2026-05-28)
- **Params:** `existing: Object` (wins on every populated field), `incoming: Object` (donor for missing fields), `skipKeys: string[]` (extra keys never copied).
- **Returns:** `{ merged: Object, changed: boolean }` — `merged` is a **shallow copy** of `existing` plus back-filled holes; `changed` is `false` when nothing was added.
- **Algorithm:** copy `existing`; for each key in `incoming`, skip `DANGEROUS_KEYS ∪ skipKeys`, skip empty donor values (`undefined|null|''`), skip when `existing` already has a non-empty value, else assign + set `changed`. No deep merge (a populated array/object wins). `0` and `false` count as **populated** (not overwritten, not treated as holes).
- **Used by:** still exported; the merge-on-duplicate CALL site moved to `fillHolesPatch` inside `db.updateBusinessMerge` (BUG-4 inverse, see below). `saveBusinessFillHoles` in `lib/db.js` uses `fillHolesMerge` for the DLQ drain.
- **Test:** `tests/run-fill-holes-merge-node.mjs` (14 assertions: additive, no-clobber, idempotent-no-write, skipKeys, proto-pollution, 0/false).

### `fillHolesPatch(existing, incoming, skipKeys=[])` — line ~135 (added 2026-07-07, BUG-4 inverse)
- **Returns:** the SPARSE patch (only the holes `incoming` fills), never the whole record — `{...existing, ...fillHolesPatch(existing, incoming)}` equals `fillHolesMerge(existing, incoming).merged`.
- **Why:** fed to `db.updateBusinessMerge(key, current => fillHolesPatch(current, incoming, ['googleMapsUrl']))` so `handleBusinessFound`'s de-dup back-fill is ATOMIC — the patch is computed against the CURRENT record inside the readwrite tx (closing the read-outside → full-put race that regressed a concurrently-written email/enrichment). An EMPTY patch means "nothing new", so the merge issues NO write — preserving the hot-path skip the old `if (changed) saveBusiness(...)` guard provided.
- Same "empty = undefined|null|''", `DANGEROUS_KEYS ∪ skipKeys` guard, and 0/false-are-populated rule as `fillHolesMerge`.
- **Test:** `tests/run-fullput-race-bug4-node.mjs` (atomic de-dup back-fill preserves concurrent email; empty patch = no write).

### `normalizePartitaIva(value)` — line 112
- **Params:** `value: string|any`.
- **Returns:** `string` — digits-only canonical 11-digit form (or empty if no digits).
- **Algorithm:**
  1. Falsy → `''`.
  2. `String(value).trim().toUpperCase()`.
  3. Drop leading `IT` EU country prefix.
  4. `replace(/\D+/g, '')` keeps only digits.
- **Returns digits string as-is — does NOT enforce 11-digit length** (caller / `validatePartitaIva` enforces).

### `validatePartitaIva(value)` — line 133
- **Params:** raw input.
- **Returns:** `boolean`.
- **Algorithm (Luhn-style per DM 23/12/1976):**
  1. Normalize via `normalizePartitaIva`.
  2. Length must be exactly 11.
  3. Must match `^\d{11}$`.
  4. **Sentinel rejection:** `/^(\d)\1{10}$/` rejects all-zero `00000000000` AND any all-same-digit pattern (`11111111111`, `99999999999`, ...). These pass the math but are administratively invalid.
  5. **Luhn-style sum loop:**
     - For each digit at index `i ∈ [0, 9]`:
       - If `i % 2 === 0` (1-indexed odd position 1/3/5/7/9): add digit directly.
       - Else (1-indexed even position 2/4/6/8/10): double it; if `> 9` subtract 9 (equivalent to digit-sum).
     - `expected = (10 - sum % 10) % 10`.
     - `actual = digit at index 10`.
     - Return `expected === actual`.
- **Notes:** ASCII arithmetic via `charCodeAt(i) - 48` for performance.

### `sanitizePartitaIva(value)` — line 168
- **Params:** raw input.
- **Returns:** canonical 11-digit string if valid, else `null`.
- **Algorithm:** `normalizePartitaIva` then `validatePartitaIva`. Combines the two in one call for ingest-boundary use.

### `sanitizeBusinessData(business)` — line 180
- **Params:** `business: Object` — raw DOM-extracted business record.
- **Returns:** new sanitized object (does not mutate input).
- **Algorithm:**
  1. Non-object → `{}`.
  2. For each own key of `business`:
     - Skip if in `DANGEROUS_KEYS`.
     - If string → `sanitizeString(value)`.
     - Else → direct copy (numbers, booleans, arrays, nested objects pass through unchanged).
  3. **R15 PIVA validation at boundary:** if `sanitized.partitaIva` is a non-empty string:
     - `sanitizePartitaIva(sanitized.partitaIva)` → if null:
       - Preserve raw value on `partitaIvaRaw`.
       - Set `partitaIva = null`.
       - Flag `partitaIvaInvalid = true`.
     - Else: replace `partitaIva` with canonical 11-digit form, set `partitaIvaInvalid = false`.
- **Notes:** Whole record stays useful even when PIVA fails — only the PIVA column is invalidated. The `partitaIvaRaw` preservation lets a future VIES-API active-check pass revisit and possibly recover the data.

## Internal helpers
None — all functions exported.

## Domain-specific knowledge captured

### Luhn algorithm steps (Italian P.IVA / DM 23/12/1976)

```
INPUT:  11 digits, position-indexed 1-11
        d1 d2 d3 d4 d5 d6 d7 d8 d9 d10 d11
        ────────────────  ─── ─────  ───
        province (7)      office(3) check(1)

ODD positions (1,3,5,7,9):   sum_odd  = d1 + d3 + d5 + d7 + d9
EVEN positions (2,4,6,8,10): for each d_even:
                               doubled = d_even * 2
                               if doubled > 9: doubled -= 9
                             sum_even = sum of doubled values

total      = sum_odd + sum_even
expected   = (10 - total % 10) % 10
valid      ⟺ expected === d11
```

Implementation uses 0-indexed loop with `i % 2 === 0` for odd-position (since position 1 == index 0).

### Sentinel rejection rules
Before running the Luhn math, the validator explicitly rejects:
- All zeros: `00000000000`
- All same digit: `^(\d)\1{10}$` — covers `11111111111`, `22222222222`, ..., `99999999999`

These would mathematically pass (sum of 11 identical digits with Luhn doubling always produces a self-consistent check), but are administratively known sentinels — never issued by Agenzia delle Entrate.

### Why R15 lives at the ingest boundary (`sanitizeBusinessData`)
- The extraction layer (`offscreen/parser.js`'s `PARTITA_IVA_PATTERNS`) only matches the SHAPE (11 digits) — many shapes are false positives (phone numbers, IBAN fragments, sequential digits in scraped text).
- Without checksum validation, malformed PIVAs would pollute the database and downstream CRM/export tools.
- Validation lives here (vs. inside extraction) so the regex extractor stays cheap and string-only; cryptographic verification is one O(11) loop per business at save time.
- Raw preservation (`partitaIvaRaw`) is deliberate — VIES (EU VAT Information Exchange System) cross-checks may later confirm a "checksum-invalid" PIVA was actually a typo at the source page (e.g., user-entered with a transposition), and the raw form gives an audit trail.

### Prototype-pollution defense
- `DANGEROUS_KEYS` (`__proto__`, `constructor`, `prototype`) intercepted in BOTH `safeMerge` and `sanitizeBusinessData`.
- Necessary because content-script DOM extraction is fundamentally untrusted: a malicious page could attempt `{__proto__: {polluted: true}}` injection if naively spread.
- `safeMerge` is intended as a drop-in replacement for `Object.assign` when merging external/untrusted data; recursion ensures nested attack vectors are caught.

### Step 03-03 (M1-SEC content-script injection safety)
This module is the M1-SEC hardening: every DOM string is filtered before it crosses the `chrome.runtime.sendMessage` boundary, preventing both XSS into the privileged service-worker context and prototype pollution via untrusted merges.

## Recent fixes referenced
- **M1-SEC / Step 03-03** — content script injection safety hardening (`sanitizeString`, `safeMerge`, `sanitizeBusinessData`).
- **R15 (TIER A)** — Italian P.IVA Luhn checksum validation at ingest boundary.

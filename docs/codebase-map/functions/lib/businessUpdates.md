# lib/businessUpdates.js (59 LOC) (NEW — PIVA-01 2026-06-09)

> **Role:** Pure-function builder of the DB `updates` patch for an email-scrape result. Centralizes the rule that distinguishes **per-scrape** fields (rewritten every run) from **accumulative enrichment** fields (written ONLY when found this run). This guard exists because `updateBusiness()` in `lib/db.js` performs a full `put` — not a hole-filling merge — so any key present in `updates` overwrites the stored value. Emitting empty P.IVA / codice fiscale / social keys on a failed or empty re-scrape would erase enrichment saved by a previous run.
> **Consumed by:** `background/email-scraper-v2.js` (`scrapeEmailForBusiness`) at BOTH save sites — the speculative early-exit save (~line 1472) and the final save (~line 1905).

## Module-level

### Imports
None — fully self-contained.

### Constants
None.

### Module-level state
None — pure function, no side effects.

## Public API

### `buildBusinessUpdates({ emailList, socialLinks, italianTaxCodes, scrapedFrom, lastError = null } = {})` — line 29
- **Params:**
  - `emailList: string[]` — normalized emails found this run (non-array coerced to `[]`).
  - `socialLinks?: object` — `{ platform: url }` map; may be `{}`.
  - `italianTaxCodes?: object` — `{ partitaIva, codiceFiscale }`; either may be `null`.
  - `scrapedFrom?: string` — page the result came from; falsy → `'failed'`.
  - `lastError?: Error` — last error; recorded only when this run produced NO email.
- **Returns:** `object` — an `updates` patch safe to spread over the stored business (`{ ...business, ...updates }`).
- **Algorithm:**
  1. Coerce `emailList` to an array; build the base patch with the **per-scrape** fields written EVERY run: `email` (comma-joined emails or `''`), `emailScraped: true`, `scrapedAt: Date.now()`, `scrapedFrom` (or `'failed'`).
  2. **Accumulative enrichment, conditional:** add `partitaIva` only if `italianTaxCodes.partitaIva` is truthy; add `codiceFiscale` only if `italianTaxCodes.codiceFiscale` is truthy; add `social` only if `socialLinks` has at least one key. When absent this run, the key is omitted so the spread preserves the prior stored value.
  3. **Error recording:** if `email === ''` (no email found) AND `lastError`, add `scrapeError: lastError.message`.
  4. **Error clearing (FORENSIC-2026-06-10 Fase 0 / RES-2):** if `email !== ''` (success), add `scrapeError: null` — the full `put` must explicitly overwrite a stale error from a previous failed run, or `getFailedBusinesses()` (truthiness filter) re-lists the business in "Retry Failed" forever.
  5. Return `updates`.
- **Notes:**
  - **KEY INVARIANT:** `partitaIva` / `codiceFiscale` / `social` are accumulative — written ONLY when found this run; `email` / `emailScraped` / `scrapedAt` / `scrapedFrom` represent the current scrape truth and are written every run.
  - The dominant clobber trigger is the **"Retry Failed"** button, whose targets are exactly the businesses that carry a P.IVA in the footer but no email — a re-scrape that again finds no email (and may early-exit before the P.IVA-bearing page) must NOT overwrite the previously-extracted P.IVA with `null`.
  - `scrapeError` on success is emitted as an **explicit `null`** (RES-2, 2026-06-11). Pre-fix it was omitted, on the wrong assumption that omission "dropped" the prior error — with a full `put` of `{ ...business, ...updates }` omission PRESERVES the stale value instead. On a failed run with no `lastError` the key is still omitted on purpose: the business is still failed and the previous diagnosis is kept.

### `export default { buildBusinessUpdates }` — line 58

## Internal helpers
None.

## Tests
- `tests/run-business-updates-piva01-node.mjs` — REAL module behavior: per-scrape fields always present; enrichment keys omitted on empty/null inputs (clobber-prevention) and present when found; `scrapeError` set on no-email + `lastError`, **explicit `null` on success** (RES-2).
- `tests/run-forensic-phase0-residuals-node.mjs` — RES-2 end-to-end pin: stale `scrapeError` cleared by the merged full put, `getFailedBusinesses` filter replica no longer re-lists; failure paths unchanged (PIVA-01 interplay verified).
- `tests/probe_audit.mjs` — references this module as part of the PIVA-01 audit probe.

## Recent fixes referenced
- **PIVA-01** (2026-06-09) — NEW module. Split per-scrape vs accumulative-enrichment fields so a failed/empty re-scrape can't clobber prior `partitaIva` / `codiceFiscale` / `social` via `updateBusiness`'s full `put`. Extracted from the two inline save sites in `background/email-scraper-v2.js`.
- **RES-2 / FORENSIC-2026-06-10 Fase 0** (2026-06-11) — clear stale `scrapeError` on success via explicit `null` (full-put semantics); fixes infinite re-listing in "Retry Failed".

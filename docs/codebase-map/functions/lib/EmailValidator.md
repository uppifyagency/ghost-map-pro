# lib/EmailValidator.js (277 LOC)

> **Role:** Stateless email validation + 0-100 quality scoring used by enrichment ranking / sorting. RFC-5322-ish format check (length bounds, ASCII chars, double-dot rejection, valid-TLD), plus a weighted score that rewards business-style prefixes (`info`/`sales`/...), penalizes free providers (gmail/yahoo/...), and detects tracking-pixel email patterns (`sentry`, `mixpanel`, `analytics`). Distinct from `EmailExtractor.isValidEmail()` — that one is a junk-filtering gauntlet at extraction time; this one is a normalization + quality-grading utility consumed by enrichment ranking.
> **Consumed by:** `background/services/email-enrichment.js` (sort by score, pick best per domain), `lib/ExportAPI.js`, anything ranking multiple candidate emails per business.

## Module-level

### Imports
- `CONFIG` from `./config.js` — provides `extraction.email.blacklist`, `freeEmailProviders`, `priorityPrefixes`.

### Constants
- None at module level — all data sourced from injected `config`.

### Module-level state
- None — pure stateless class; `this.config` is the only field.

## Public API

### `class EmailValidator` — line 14

### `constructor(config = CONFIG)` — line 15
- Stores config reference (defaults to imported CONFIG singleton).

### `validateFormat(email)` — line 24
- **Params:** `email: string`.
- **Returns:** `boolean` — RFC-style format validity.
- **Algorithm (10 checks):**
  1. Non-empty string, length ≤ 254.
  2. Exactly one `@` symbol (regex `/@/g` length === 1, then split must give 2 parts).
  3. Local part length ∈ [1, 64].
  4. Local part char class `^[a-zA-Z0-9._+-]+$`.
  5. Local part may not start/end with `[._+-]`.
  6. Domain length ∈ [1, 255], chars `^[a-zA-Z0-9.-]+$`, must contain `.`.
  7. TLD (last segment after final dot): ≥ 2 chars, letters only.
  8. Reject `..` (consecutive dots) in domain.
  9. Reject domain starting/ending with `.` or `-`.
  10. Domain-corruption rejects: contains `.fusion`, `.body`, `sendsuccess`; local part has 5+ consecutive digits (`/\d{5,}/`).

### `scoreEmailQuality(email)` — line 110
- **Params:** `email: string`.
- **Returns:** number ∈ [0, 100]. Returns 0 if `validateFormat` fails.
- **Algorithm — base 50 then 7 weighted bonuses/penalties:**
  1. **+20** if local part exactly matches one of `priorityPrefixes` (default: `info|contact|hello|support|sales|admin|mail|office|business|team|press|media`).
  2. **−10** if domain is in `freeEmailProviders` (default: `gmail.com|yahoo.com|hotmail.com|outlook.com|aol.com|icloud.com|mail.com|protonmail.com`); **+15** otherwise (treated as company domain).
  3. **+10** if not blacklisted; **−30** if blacklisted (via `isBlacklisted`).
  4. **+5** if local-part length ∈ [4, 20].
  5. **−5** if local-part contains digit AND the digit-stripped form is NOT in `priorityPrefixes` (penalizes things like `john1234@`).
  6. **+10** if local-part includes any role-based keyword `ceo|founder|owner|manager|director`.
  7. **−20** if local-part includes any spam pattern `noreply|no-reply|donotreply|mailer-daemon|postmaster`.
- Clamped to `[0, 100]`.

### `isBlacklisted(email)` — line 179
- **Returns:** `true` if email is null OR domain equals one of `config.extraction.email.blacklist` OR ends with `.<blacklisted>` (subdomain match).

### `isTrackingEmail(email)` — line 195
- **Returns:** `true` if email (lowercased) contains ANY of 12 tracking substrings: `analytics|tracking|pixel|beacon|metrics|stats|monitor|sentry|bugsnag|segment|mixpanel|amplitude`.

### `getPriority(email)` — line 222
- **Returns:** integer — index of local-part in `config.extraction.email.priorityPrefixes` (lower = higher priority). `100` if not in list, `999` if email is falsy.

### `categorizeEmailDomain(email)` — line 237
- **Returns:** `'business'` | `'personal'` | `'unknown'`.
- **Algorithm:**
  - `unknown` if invalid format.
  - `personal` if domain ∈ `freeEmailProviders`.
  - `business` if domain contains `.biz|.company|.corp|.inc|.ltd`.
  - Otherwise `business` when domain has ≥ 2 segments.

### `normalize(email)` — line 268
- **Returns:** `email.toLowerCase().trim()` or `''` for non-string.

### `export default EmailValidator` — line 277

## Internal helpers
None — all methods public.

## Domain-specific knowledge captured

### Italian placeholder blacklist
This module does NOT carry the 14 Italian placeholder list directly — that list lives in `EmailExtractor.isValidEmail()` Filter 3 (`lib/EmailExtractor.js:643-648`). The 14 placeholder strings rejected there are:

`esempio.it`, `esempio.co`, `esempio.`, `example.`, `test.`, `ilmiosito.com`, `mysite.com`, `tuosito.it`, `yoursite.com`, `placeholder.com`, `sample.com`, `tuodominio.it`, `yourdomain.com`, `miosito.it`, `demo.`, `fake.` (16 strings — 14 + `demo.`/`fake.` short forms).

`EmailValidator` instead relies on the dynamically-loaded `config.extraction.email.blacklist` (consulted by `isBlacklisted`) — runtime configuration rather than hardcoded list.

### Scoring components (weights summary)
| Signal | Weight |
|---|---|
| Base | +50 |
| Priority business prefix (exact) | +20 |
| Company domain (not in free list) | +15 |
| Free email provider | −10 |
| Not blacklisted | +10 |
| Blacklisted | −30 |
| Local length 4–20 | +5 |
| Digit in local AND not a priority prefix | −5 |
| Role keyword `ceo`/`founder`/`owner`/`manager`/`director` | +10 |
| Spam prefix `noreply`/`no-reply`/`donotreply`/`mailer-daemon`/`postmaster` | −20 |

### Tracking-domain detection
12 substring signals (line 198): `analytics`, `tracking`, `pixel`, `beacon`, `metrics`, `stats`, `monitor`, `sentry`, `bugsnag`, `segment`, `mixpanel`, `amplitude`. Substring-match across the whole lowercased email — both local and domain.

### Business-indicator TLDs (categorizeEmailDomain)
`.biz`, `.company`, `.corp`, `.inc`, `.ltd` — substring match within domain.

## Recent fixes referenced
- No explicit fix IDs in this file; module is stable and consumed read-only by enrichment ranking.

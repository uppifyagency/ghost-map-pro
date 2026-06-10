# lib/EmailExtractor.js (972 LOC)

> **Role:** Multi-tier email extractor for arbitrary HTML pages reached via website enrichment. Combines a FAST path (regex over raw HTML — mailto and simple-regex on serialized markup) with a SLOW path (full DOM walk: strict-regex on innerText, mailto links, data-* attributes, URL-encoded hrefs, full HTML source, deobfuscated text, R7 Cloudflare hex decode). Followed by per-email normalization: invisible-char strip, prefix cleanup (`mailto:`/`email:`/`web`/`tel:`/phone artifacts/`%20`/Italian filler), TLD repair (`comlucca`→`com`, `comwww.foo.com`→`com`), Gmail-style dot-fold dedup, OBS-3 Italian CF/P.IVA prefix stripping, then `isValidEmail()` 19-filter blacklist gauntlet. Sanitizes the final survivor against XSS.
> **Consumed by:** `offscreen/parser.js`, `background/services/email-enrichment.js`, anything calling `getEmailExtractor()`.

## Module-level

### Imports
- `logger` from `./utils.js`
- `CONFIG` from `./config.js` (used for `extraction.email.validTLDs`, `.blacklist`, `.freeEmailProviders` etc.)

### Constants & instance state
- `emailRegex` (line 21) — strict, boundary-prefixed: `/(?:^|[\s(<"':;,\[\]])([a-zA-Z][a-zA-Z0-9._%+-]{0,63}@[a-zA-Z0-9][-a-zA-Z0-9.]*\.[a-zA-Z]{2,})/g`. Group 1 is the email itself.
- `simpleEmailRegex` (line 24) — looser fallback `[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g`.

### Singleton state (lines 950–970)
- `_emailExtractorInstance: EmailExtractor|null` — SL-006 single instance.

## Public API

### `class EmailExtractor` — line 15

### `constructor(config = {})` — line 16
- Stores config, freezes both regex instances.

### `extractClean(doc)` — line 93
- **Params:** `doc: Document`.
- **Returns:** `string[]` — deduped, validated, normalized emails.
- **Algorithm:**
  1. **FAST PATH (PATCH #6):** Concatenate `outerHTML`/`innerHTML`.
     - Try `mailto:` regex first — if any pass `isValidEmail`, return immediately.
     - Try `simpleEmailRegex` on HTML; only honored when `matches ≤ 20` (avoids spam-heavy pages). Each match passed through `_stripIdentifierPrefix` before validation, max first 5.
  2. **SLOW PATH:** body `innerText` → strict regex (group 1 → strip prefix → push). Then loose regex matches added if not duplicate.
  3. **Mailto links** (1b): `a[href^="mailto:"]` → strip `mailto:`, drop `?`/`&` query.
  4. **Data attributes** (1c): `[data-email|data-mail|data-contact]`.
  5. **Cloudflare decode** (1c-bis, R7): see `decodeCloudflareEmails`.
  6. **URL-encoded hrefs** (1d): any `href` containing `%40` → `decodeURIComponent` then regex.
  7. **HTML source scan** (1e): emails inside comments/scripts/hidden DOM; skips obvious dev artifacts (`.js|.css|webpack|node_modules`).
  8. **Deobfuscation** (1f): `deobfuscateText` then re-regex.
  9. **Cleanup loop:** per candidate — trim, strip CR/LF/tab/nbsp/zero-width chars (` ​-‍﻿`), strip leading/trailing punctuation (`["':;,\[\]<>()\\]+`), strip backslashes. Lowercase. `cleanEmailPrefix()` → `cleanTLD()` → build dot-fold key `local.replace(/\./g,'') + '@' + domain` (Gmail-style dedupe) → `isValidEmail()` → add.
- **Notes:** Catches thrown errors, returns `[]` on failure.

### `decodeCloudflareEmailHex(hex)` — line 328 (R7)
- **Params:** `hex` string (without leading `#`).
- **Returns:** decoded email or `''` on any guard failure.
- **Algorithm:** Cloudflare format: byte0 = XOR key (parsed as base-16); subsequent bytes XOR'd with key produce ASCII chars.
- **Guards:** length ≥ 4, even length, ≤ 512 chars (DoS), `^[0-9a-fA-F]+$`, decoded result must contain `@` and be ≤ 254 chars.

### `decodeCloudflareEmails(doc)` — line 364 (R7)
- Two shapes scanned: `[data-cfemail]` attribute, and `a[href*="cdn-cgi/l/email-protection"]` with `#hex` fragment. Returns the decoded array.

### `deobfuscateText(text)` — line 403
- **Returns:** text with bracketed/spelled-out obfuscation replaced.
- **6 Tiers (in order):**
  1. **Bracket/paren substitutions:** `[at]`/`[dot]`/`{at}`/`{dot}`/`<at>`/`<dot>`/`(at)`/`(dot)`.
  2. **Double brackets:** `[[at]]`/`[[dot]]`/`((at))`/`((dot))`.
  3. **Word boundaries:** ` at `/` dot `/` AT `/` DOT `/`-at-`/`-dot-`/`_at_`/`_dot_`.
  4. **IT/ES variants:** `[chiocciola]`/`(chiocciola)` (IT @), `[punto]`/`(punto)` (IT .), `[arroba]`/`(arroba)` (ES @).
  5. **Whitespace normalization:** nbsp → space, zero-width-space → ''. (HTML entities `&#64;`/`&#x40;` intentionally NOT decoded — too aggressive, extracted spam.)
  6. **Spacing normalization:** `\s*@\s*` → `@`; `\s*\.\s*(?=[a-z]{2,4}$)` → `.`; `@\w+\s+\.` → `@\w+.`.

### `cleanTLD(email)` — line 498
- **Algorithm:**
  - **GUARD (TLD-02, 2026-06-10):** non-string or `length > 320` → return input unchanged, skipping the multi-ext cleanup regex whose backtracking is quadratic on adversarial multi-KB candidates (probe-measured 4× input → 15× time). 320 = RFC 5321 bound (64 local + `@` + 255 domain); longer candidates are garbage the downstream validators drop anyway. Zero-cost insurance, no behavior change for real emails.
  - **STEP 0:** Detect concatenated fake extensions via long TLD regex (ordered by LENGTH DESC to prevent `.com → .co` truncation). Captures everything up to the first known TLD.
  - Build `validTLDs` list (from `CONFIG.extraction.email.validTLDs` or inline fallback ordered by descending length).
  - **STEP 1 (CRITICAL FIX 2025-12-18):** Scan domain segments LEFT-TO-RIGHT, find FIRST valid TLD; cut everything after it. Handles `altolario@hotmail.comwww.agenziaaltolario.com` → `altolario@hotmail.com`.
  - **STEP 2:** For each segment, check if it STARTS with a valid TLD (`comwww` → `com`) — replace and truncate.

### `isValidEmail(email)` — line 610
- **Returns:** boolean.
- **Algorithm:** Tiered rejection. TIER 1 single instant-reject regex catches ~60 % junk:
  - `INSTANT_REJECT = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot)$|@\d+x(\.|$)|^[\d\.\-]{6,}|@(example|test|placeholder|sample)\.|@www\./i`
  - (BUG-EX-Tier1-Img note in source: previously used `[\.\$]` which only matched literal `$`, missed end-of-string `image@2x` form. Now `(\.|$)`.)
- **TIER 2 (18 individual filters):**
  1. Filter 1: file extensions backup (PNG/JPG/CSS/JS/WOFF/TTF/EOT etc.).
  2. Filter 1b: `@\d+x\.` / `@\d+x$` (image variants).
  3. Filter 2: config blacklist (domain or substring).
  4. Filter 3: hardcoded placeholder domains (`esempio.it|esempio.co|esempio.|example.|test.|ilmiosito.com|mysite.com|tuosito.it|yoursite.com|placeholder.com|sample.com|tuodominio.it|yourdomain.com|miosito.it|domain.com|demo.|fake.`).
  5. Filter 4: TLD > 12 chars.
  6. Filter 5: numeric/phone prefix before letters (`^[\d\.\-]{3,}[a-z]+@`).
  7. Filter 6: long numeric prefix (`^\d{6,}`).
  8. Filter 7: artifact suffixes (`bottom`/`scrivici`/`sendsuccess`).
  9. Filter 8: WordPress/CMS (`wordpress`/`wp-`/`admin@localhost`).
  10. Filter 9: system prefixes (`noreply@|no-reply@|donotreply@|mailer-daemon@|postmaster@|dpo@|privacy@|gdpr@|legal@`).
  11. Filter 10: third-party services / tracking (`adobe.com|vimeo.com|youtube.com|facebook.com|twitter.com|instagram.com|linkedin.com|mailchimp.com|sendgrid.com|sentry.io|sentry.wixpress|wixpress.com|wixpress.co|wix.com|wix.co|editorx.com|hotjar.com|mixpanel.com|amplitude.com|segment.com|googletagmanager.com|google-analytics.com|jotform.com|typeform.com|formstack.com|wufoo.com|cognito.com|formspree.io|netlify.app|getform.io`).
  12. Filter 11: sample/test emails (`sample@gmail.com|test@test.com|abc@xxx.com|user@example.com|email@email.com`) — cleaned of leading punctuation first.
  13. Filter 11b: hex/UUID local part `^[a-f0-9]{20,}$`.
  14. Filter 12: malformed local (empty, leading/trailing dot, leading hyphen).
  15. Filter 13: local > 40 chars.
  16. Filter 15: local length 1.
  17. Filter 16: numeric-only local.
  18. Filter 17: placeholder `your@email|mail@mail.com|email@email.com|theratio_interior@mail.com`.
  19. Filter 18: domain starts with `www.`.
  20. Filter 14 (last): domain base name repeated within local part (concatenation artifact `il.grappolo.tuscanyilgrappolotuscany@gmail.com`).

### `cleanEmailPrefix(email)` — line 818
- **Algorithm:**
  - **STEP 0:** Strip unicode escapes `u003c|u003e` and `<|>`.
  - **STEP 0b:** Strip leading dots.
  - **STEP 1:** 14 prefix patterns: `%20`, `mailto:`, `email:?`, `mail:?`, `e-mail:?`, leading punctuation, `web(?=[a-z])` (preserves `webmaster`), `contact:?`, `tel:?(?=\d)`, `[\d\.\-]{1,15}(?=[a-zA-Z])` (phone artifact: `02-66106053info@` → `info@`), `information(?=[a-z])`, `informazioni(?=[a-z])`, `italia(?=[a-z])`, `italy(?=[a-z])`, `mailsocial(?=@)`. Survives only if cleaned local-part is `>= 3 chars` OR `>=2 with dot`. (LIB-9 fix 2026-05-11 — original predicate was operator-precedence trap.)
  - **STEP 2:** Search for common-prefix words (`info|contact|hello|ciao|support|sales|booking|prenotazioni|eventi|wedding`) inside the local part; if a numeric-only OR single-char prefix sits before it, extract from that index. (P2-003 fix — was over-eager and truncated valid emails like `ainfo@`.)
  - **STEP 3:** Detect domain base inside local part (not `gmail/yahoo/hotmail`) and slice from that index.

### `sanitizeEmail(email)` — line 926
- **Algorithm:** Strip `'"<>`, `javascript:` protocol, event handlers `on\w+=`, control chars `\x00-\x1F`. Returns `''` if no `@` or `.` survives.

### `getEmailExtractor(config = {})` / `resetEmailExtractor()` — lines 957, 968
- SL-006 singleton accessor + test reset.

### `export default EmailExtractor` — line 972

## Internal helpers

### `_stripIdentifierPrefix(email)` — line 65 (OBS-3, 2026-05-17) — **canonical source of 4 copies**
- **Purpose:** strip Italian identifier prefixes that DOM-text concatenation fuses with email local-parts. Examples observed: `GVNRRT64P54A944Oinfo@robertagiovanardi.it` (CF + info), `33912345678info@x.it` (P.IVA / phone + info).
- **Algorithm:** Split at `@`. Two heuristics on local part:
  1. **Codice Fiscale prefix:** `^[A-Za-z]{6}\d{2}[A-Za-z]\d{2}[A-Za-z]\d{3}[A-Za-z]` (16 chars). When matched and `local.length > 16`, strip 16 chars.
  2. **P.IVA prefix:** `^\d{11}` (11 digits). When `local.length > 11`, strip 11 chars.
- **Trade-offs (documented in source):** rejects synthetic legit cases where the entire local-part shaped exactly like a CF or 11-digit P.IVA — judged statistically negligible. Also: any 16-char string matching the CF SHAPE will be stripped even when the 16th char is actually the suffix's first letter (e.g. `GVNRRT64P54A944info` → `nfo`). This accepted over-greedy match is documented in `tests/run-strip-identifier-parity-ci.mjs` fixtures.
- **NEW-3 + NEW-5 4-way duplication:** after the OBS-3 fix, BUG-4 (commit `40a9368`) backported this helper to 2 runtime extractors (`offscreen/parser.js`, `background/index.js`), and NEW-3 (commit `52ed9a3`, PR #70) added a 4th copy nested inside `background/TabScraperFallback.js:extractEmailsFromDOM` (serialized for page-context injection). **NEW-5 CI parity gate** (PR #76, 2026-05-27, `tests/run-strip-identifier-parity-ci.mjs`) extracts each of the 4 bodies via regex, eval-wraps them, and asserts behavioral parity across a 25-fixture grid (100 parity checks). Exits non-zero on ANY drift — wire into pre-commit / CI to prevent silent semantic divergence until DEBT-1 (strategic: portable `lib/EmailExtractor` import) unifies the 4 copies.

## Domain-specific knowledge captured

### Decoder tiers (order of application inside `extractClean`)

1. **FAST mailto regex** on raw HTML (cheapest).
2. **FAST simple-regex** on raw HTML (gated by `≤ 20` matches — guards against pages full of fake addresses).
3. **SLOW strict regex** on `body.innerText`.
4. **SLOW simple regex** on `body.innerText` (fallback for line-start emails).
5. **Mailto link DOM walk** `a[href^="mailto:"]`.
6. **data-* attribute walk** (`data-email|data-mail|data-contact`).
7. **R7 Cloudflare decode** (`[data-cfemail]` + `/cdn-cgi/l/email-protection#hex`).
8. **URL-encoded mailto** (any `href` with `%40`).
9. **HTML source regex** (catches comments/script-bodies/hidden DOM).
10. **`deobfuscateText` 6-tier substitution** then re-regex.
11. **Per-email pipeline:** invisible-char strip → punctuation trim → OBS-3 IT prefix strip → `cleanEmailPrefix` → `cleanTLD` → Gmail-fold dedup → `isValidEmail` 19-filter gauntlet.

### Italian-specific signals
- IT/ES obfuscation tokens `chiocciola|punto|arroba`.
- Italian placeholder domains in Filter 3 (`esempio.it`, `tuodominio.it`, `miosito.it`, `tuosito.it`, `ilmiosito.com`).
- OBS-3 CF/P.IVA prefix scrub.
- Spam prefix word-list (`informazioni|italia|italy`) embedded in Italian Maps DOM concatenation.

## Recent fixes referenced
- **PATCH #6** — FAST PATH on raw HTML (mailto regex + simple regex).
- **BUG FIX #2/#4/#5** — invisible-char & punctuation cleanup, sanitizeEmail XSS strip.
- **BUG-EX-Tier1-Img** — INSTANT_REJECT char class fix `[\.\$]` → `(\.|$)`.
- **BLOCK-L5** — centralized `validTLDs` from CONFIG (with inline fallback).
- **R7 (TIER A)** — Cloudflare email-protection XOR-hex decoder.
- **OBS-3 (2026-05-17)** — Italian Codice Fiscale & P.IVA prefix stripping.
- **SL-006** — singleton pattern via `getEmailExtractor()`.
- **LIB-9 (2026-05-11)** — operator-precedence fix in `cleanEmailPrefix` survival predicate.
- **P2-003** — stricter mid-string prefix extraction (numeric OR single-char only).
- **CRITICAL 2025-12-18** — `cleanTLD` left-to-right scan replacing last-segment-only check.
- **BGW-M5** — `deobfuscateText` expanded patterns.
- **SL-011** — intentional overlap between TIER1 and TIER2 in `isValidEmail`.
- **TLD-02 (2026-06-10)** — `cleanTLD` length guard (non-string or > 320 chars returned unchanged) skipping the quadratic-backtracking multi-ext regex on adversarial multi-KB candidates.
- **TLD-02 follow-through (2026-06-10, adversarial double-pass finding)** — `isValidEmail` Filter 0 now also rejects `length > 254` (RFC 5321 practical max). Closes the bypass the cleanTLD guard created: oversized garbage is returned uncleaned, and the validator previously had NO upper bound, so a huge concatenation ending in a valid TLD could survive into DB/export.

## Bug-Hunter follow-up — OF-1 / BG-13 (2026-05-27 PM)

`cleanTLD` (L498+) aveva DUE punti vulnerabili (entrambi fixati):

1. **STEP 0 preprocessing regex (L503)** — il trailing character class
   pre-fix includeva il punto, quindi il regex consumava interi
   subdomain chain. `info@app.dev.example.com` matchava `info@app.dev`
   come captured group e veniva trimmato (BG-13 / OF-1 corruption).
   Post-fix: trailing pattern usa un literal-dot esplicito seguito da
   `[\-\w]+` (no further dots) — STEP 0 fires solo per single-segment
   garbage tipo `.tatsu`, `.iva`, `.tel`. Loss: il pattern raro
   multi-dot `.com.tatsu-X-Y.tatsu` non più catturato.
2. **Main loop exact-match branch (L541)** — pre-fix trimmava al primo
   TLD valido scan left-to-right (stesso pattern del bug parser.js /
   TabScraperFallback). Post-fix: preserve unconditionally; il branch
   starts-with cattura ancora il garbage `comwww` / `ittel`.

Test: `tests/run-of1-bg13-emailextractor-cleantld-node.mjs` (16/16).
Test pre-esistenti `run-email-validator-tier1-node.mjs` (22/22) e
`run-email-circuit-breaker-persistence-node.mjs` (18/18) verdi.

Vedi `docs/codebase-map/FINDINGS.md` Appendix C, sezione "Extra findings".

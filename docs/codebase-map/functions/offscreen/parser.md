# offscreen/parser.js — function-level map

## Overview
**Role:** runs inside the MV3 offscreen document (`offscreen/index.html`,
opened by `background/sw.js` via the `chrome.offscreen` API). 577 LOC.
Provides DOMParser-based HTML analysis on behalf of the service worker,
which cannot use DOM APIs itself. Receives `parse_html` messages and
returns extracted emails, social links, contact form metadata, contact
links, Italian tax codes, and document title.

**Sandbox isolation:**
- Available: `chrome.runtime` (message bus to SW), `DOMParser`, full DOM
  APIs (the offscreen doc is a real `text/html` document with a window).
- Available: `console`, `performance.now`, `chrome.runtime.id`.
- **Not used / not available in this context:** `chrome.tabs`,
  `chrome.scripting`, `chrome.storage` (not imported here; if needed
  would have to go through the SW). No `window.opener` /
  `window.parent` interaction. Effectively a single-purpose RPC
  endpoint.

## Message handler protocol (L68–L140)

### Registered handler
`chrome.runtime.onMessage.addListener` (L68) — runs *immediately on
script load*. The diagnostic line at L66 logs the registration; L142
confirms post-registration. Registration before parsing functions are
defined is intentional so messages enqueued while the offscreen doc is
warming up are not dropped.

### Sender authentication (B7-4, L77–L86)
```
if (sender?.id && sender.id !== chrome.runtime.id) reject
```
Defense-in-depth — under MV3, `chrome.runtime.onMessage` is already
same-extension-only, but the explicit `chrome.runtime.id` check
protects against future manifest widening.

### Accepted actions
- `parse_html` with `target === 'offscreen'` (L89) — main action.
- `ping` with `target === 'offscreen'` (L132–L136) — health-check;
  responds synchronously with `{status:'alive', timestamp, source:
  'offscreen'}`. Used by the SW to detect a stale offscreen doc.
- Anything else: returns `false` (L139) so the channel does not stay
  open.

### parse_html request shape
```
{
  action: 'parse_html',
  target: 'offscreen',
  requestId: <string|null>,
  payload: { html: <string>, url: <string> }
}
```
- `requestId` (L92) is preserved on the response to allow the SW to
  correlate concurrent parses.

### parse_html response shape
- Success (L107–L117):
  ```
  { success: true, data: <parseHTML result>, emails: <string[]>,
    source: 'offscreen', requestId, parseTimeMs }
  ```
  `emails` is hoisted to top level for backward compat with older SW
  callers; the full result is in `data`.
- Failure (L119–L128):
  ```
  { success: false, error: <message>, emails: [], socialLinks: {},
    source: 'offscreen', requestId }
  ```
- Returns `true` from the listener (L131) to keep the message channel
  open for the async `sendResponse`.

### Caller-side timeout (M3-002 note, L157–L173)
The synchronous `parseHTML` cannot self-interrupt — JavaScript is
single-threaded and `DOMParser.parseFromString` blocks until done. The
protection lives at the caller: `background/index.js →
parseHTMLInOffscreen()` runs a 15-second `Promise.race` and falls back
to `parseHTMLDirect()` (in-SW parsing without DOM). The size limit
(below) is the only protection enforced *inside* this file.

## Module-level state (L23–L60)
- `EMAIL_BLACKLIST` (L24) — pulled from `lib/config.js`
  `extraction.email.blacklist`. Single source of truth.
- `VALID_TLDS` (L25) — same source, `extraction.email.validTLDs`.
- `PARSER_CONFIG` (L26–L32) — local re-shape exposing
  `extraction.social.platforms`.
- `CONFIG` (L35) — alias of `PARSER_CONFIG` for internal use.
- `currentLogLevel = 'warn'` (L47) — OFF-003 production default.
  Levels `debug | info | warn | error`. `error` always logs.
- `logger` (L49–L60) — local inline logger (not `lib/utils.js`'s
  logger) because the offscreen context wants tunable verbosity
  independent of the rest of the extension.
- `domParser = new DOMParser()` (L149) — BLOCK-6 / MED-021: singleton
  for performance (avoids per-call allocation).

### Re-exports for tests (L38)
`export { EMAIL_BLACKLIST, VALID_TLDS, PARSER_CONFIG }` — purely
test-surface, lets `tests/*.test.js` assert against the same
authoritative config.

## Public API
Only the named re-exports (L38) and the side-effect of message-listener
registration. No function exports — the parsing functions are
module-internal.

## Internal helpers

### Main pipeline
- `parseHTML(html, url)` (L151–L204) — orchestrator. Steps:
  1. **Size gate** (L174–L180): reject if `html.length > 5 MB`
     (OFF-004). Throws `'HTML too large: NMB exceeds 5MB limit'`. The
     listener catches and replies `{success:false, error}`.
  2. `domParser.parseFromString(html, 'text/html')` (L182).
  3. `extractEmails(doc)` (L184).
  4. `extractSocialLinks(doc)` (L185).
  5. `findContactForm(doc)` (L186).
  6. `extractContactLinks(doc, url)` (L187).
  7. `extractItalianTaxCodes(doc)` (L188).
  8. Returns `{url, emails, socialLinks, contactForm, contactLinks,
     italianTaxCodes, title: doc.title || ''}` (L195–L203).

### Email extraction (L218–L396)
- `cleanTLD(email)` (L218–L273) — strip garbage appended after a valid
  TLD (e.g. `hotmail.comwww.agenziaaltolario.com` →
  `hotmail.com`). Two-branch scanner:
  - **Exact-TLD branch** with **CO-11 guard** (L226–L259, 2026-05-10):
    if the LAST segment is itself a valid TLD, the domain is
    well-formed and any mid-segment TLD-match is a subdomain label —
    do NOT trim. Pre-fix this branch broke legitimate subdomained
    emails like `info@app.dev.example.com` → `info@app.dev` because
    `.app`, `.dev`, `.pro`, `.shop`, `.tech`, `.info`, `.name`,
    `.mobi`, `.site` are valid TLDs *and* common subdomain labels.
  - **Starts-with-TLD branch** (L262–L269) — unchanged, handles
    unambiguous garbage like `comwww` → `com`.
- `decodeCloudflareHex(hex)` (L280–L294) — **R7 (TIER A)** Cloudflare
  email-protection decoder. Algorithm:
  1. Reject if non-string, len < 4, odd-length, > 512 chars, or
     non-hex (L281–L283).
  2. First byte = XOR key: `parseInt(hex.slice(0,2), 16)` (L284).
  3. For each subsequent pair: `String.fromCharCode(byte ^ key)`
     (L287–L291).
  4. Sanity check: must contain `@` and be ≤ 254 chars (L292).
  5. Returns `''` on any malformed input — caller filter drops it.
- `extractEmails(doc)` (L296–L396) — primary email collector.
  1. **Text source assembly** (L301–L315): `doc.body.textContent`,
     deobfuscate `[at]/(at)/[dot]/(dot)` → `@`/`.` (L302–L305),
     append `mailto:` href values from `a[href^="mailto:"]` (L308–L315).
  2. **R7 Cloudflare decode** (L319–L332): scan `[data-cfemail]`
     attribute and `a[href*="cdn-cgi/l/email-protection"]` href
     fragment; append decoded payloads to `textContent`. Wrapped in
     `try/catch` because some sandboxed DOMs (e.g. truncated /
     malformed pages) throw on `querySelectorAll`.
  3. **Regex extract** (L298, L334): `/[a-zA-Z0-9._%+-]+@
     [a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g`.
  4. **Per-match cleanup** (L336–L393): lowercase + trim;
     **BUG-4 / OBS-3 backport (PR #70, commit `40a9368`, 2026-05-27):**
     `_stripIdentifierPrefix(clean)` invoked FIRST (before phone-prefix
     cleanup) — strips Italian CF (16-char) or P.IVA (11-digit) prefix
     fused into local-part via DOM-text adjacency (e.g.
     `GVNRRT64P54A944Oinfo@architetto.it` → `info@architetto.it`).
     Standalone function defined at L296+ (NEW), byte-identical to
     `lib/EmailExtractor.js:_stripIdentifierPrefix` with LAST-SYNCED
     marker. **NEW-5 4-way parity gate** (PR #76,
     `tests/run-strip-identifier-parity-ci.mjs`, 100/100 GREEN) extracts
     this body via regex + eval and asserts behavioral parity against
     the canonical `lib/EmailExtractor.js` copy on a 25-fixture grid;
     CI exit non-zero on drift. Then continues with: strip unicode-escape prefixes
     (`u003e`/`u003c`, L340), URL-encoded `%20` (L343), phone-number
     prefixes `02-66106053info@` → `info@` (L346), Italian text-label
     prefixes `informazioni`/`italia`/etc (L349), leading dots (L352).
  5. **Multi-extension cleanup** (FIX-007, L358–L361): match `^(.+@
     ...\.(TLD))` where TLDs are length-DESC ordered to prevent
     `.com` → `.co` truncation. Applied **before** `cleanTLD` because
     `cleanTLD` cannot disambiguate over-captured text like
     `gmail.comContattaci`.
  6. `cleanTLD` (L364) — backup for the edge cases multi-ext regex
     missed.
  7. **Filters** (L367–L388):
     - Drop `.png`/`.jpg`/`.gif` (image filename collisions).
     - Drop single-char or numeric-only local part.
     - Drop emails whose domain starts with `www.`.
     - Drop blacklisted domains (exact or `.suffix`).
  8. Dedup via `Set`, return as array.

### Social links (L398–L442)
- `extractSocialLinks(doc)` — scans all `a[href]`, matches against
  `CONFIG.extraction.social.platforms` (facebook, instagram, twitter,
  linkedin, youtube, **tiktok** — M3-HOTFIX, L407). **BLOCK-9 /
  MED-011** (L400): stores arrays of all matched URLs per platform,
  not just the first. Output post-processing (L430–L439): if 0 URLs →
  `null`, if 1 → string (back-compat), if ≥ 2 → array.

### Contact form discovery (L444–L474)
- `findContactForm(doc)` — iterates `form` elements, scores by
  keyword presence in formText/action/id/class (`contact`, `email`,
  `message`, `inquiry`, `touch`). Returns the first form that has BOTH
  a keyword hit AND an `input[type="email"]` / `input[name*="email"]`.
  Shape: `{found: true, action, method: 'post'}` or `{found: false}`.

### Contact links (L476–L519)
- `extractContactLinks(doc, baseUrl)` — collects internal-only
  (`hostname === baseHostname` or `.hostname` ends-with) `<a>` URLs
  whose **text** or **resolved URL** contains a multilingual contact
  keyword (italian, spanish, french, german + english listed L481–L486).
  Skips `javascript:`, `mailto:`, `tel:` schemes (L494). Wraps each URL
  resolution in `try/catch` to ignore malformed hrefs (L510). Returns a
  deduped array.

### Italian tax codes (L525–L569)
- `PARTITA_IVA_PATTERNS` (L525–L530) — 4 regex variants:
  - `P.IVA / Partita IVA / VAT (IT|Number)? : (IT)? ddddddddddd`
  - bare `IT ddddddddddd`
  - `Numero IVA / N. IVA: ddddddddddd`
  - `PI: ddddddddddd`
- `CODICE_FISCALE_PATTERN` (L532) — canonical 16-char CF:
  `6 letters + 2 digits + control letter [A-EHLMPR-T] + 2 digits +
  control letter + 3 digits + final letter`.
- `extractItalianTaxCodes(doc)` (L534–L569) — runs over
  `body.textContent` plus the joined `meta[content]` of all meta tags
  (L541–L545). For each P.IVA pattern: resets `lastIndex` (L549, vital
  because `/.../g` regexes have stateful `lastIndex`), `exec`,
  validates that captured group matches `/^\d{11}$/` (L553) before
  accepting. For CF: single uppercase pass against the uppercased
  text (L562–L566).

## Persistence
None. Offscreen doc has no `chrome.storage` access in this file. All
state is reset whenever the SW closes the offscreen doc.

## DOMParser usage / DOM features touched
- `new DOMParser().parseFromString(html, 'text/html')` (L149, L182) —
  single instance reused.
- Read-only DOM access only: `doc.body.textContent`, `doc.title`,
  `doc.querySelectorAll('...')`, `el.getAttribute(...)`, `link.href`,
  `link.textContent`. No mutations.
- Used selectors: `a[href^="mailto:"]`, `[data-cfemail]`,
  `a[href*="cdn-cgi/l/email-protection"]`, `a[href]`, `form`,
  `input[type="email"]`, `input[name*="email"]`, `meta[content]`.

## Integration with lib/EmailExtractor + lib/EmailValidator
**No integration.** This file has a single import (L19): `CONFIG` from
`lib/config.js`. It does **NOT** import `lib/EmailExtractor.js` or
`lib/EmailValidator.js`. The email-extraction logic here is
self-contained (inline `extractEmails`, `decodeCloudflareHex`,
`cleanTLD`).

`lib/EmailExtractor.js` and `lib/EmailValidator.js` exist and are richer
(EmailExtractor.js is 575+ LOC with multi-ext + trailing-garbage cleanup,
deobfuscation, etc., per the grep at L201/L237/L506/L572) but they are
consumed by *other* contexts (likely `background/sw.js` or the
sidepanel). The duplication is intentional in the current architecture:
the offscreen doc has its own minimal extractor so it can run before any
shared module is wired up. **Flag for Wave 3 consolidation** — the two
implementations of `cleanTLD` and the Cloudflare-hex decoder should be
deduplicated.

## Fixes referenced
- **B7-4** (L77–L86): sender extension-ID validation.
- **OFF-003** (L43–L60): log-level filtering, `warn` default in prod.
- **OFF-004** (L153–L180): 5 MB HTML size cap before parse.
- **OFF-006** (L99–L113): per-parse `performance.now()` timing,
  included in response as `parseTimeMs`.
- **M3-002** (L157–L173): architecture note explaining the
  caller-level 15 s `Promise.race` timeout (offscreen cannot
  self-interrupt synchronous parse).
- **BLOCK-6 / MED-021** (L148–L149): singleton `DOMParser`.
- **R7 (TIER A)** (L275–L294): Cloudflare email-protection decoder
  (XOR-hex).
- **BLOCK-9 / MED-011** (L400, L411–L427): arrays of social links, not
  just first.
- **M3-HOTFIX** (L407, L415): tiktok added to social platforms +
  guard against unknown platforms.
- **CO-11** (2026-05-10, L226–L259): `cleanTLD` no longer truncates
  legitimate subdomained emails like `info@app.dev.example.com`.
- **FIX-007** (L354–L361): multi-extension regex with length-DESC TLD
  ordering, run before `cleanTLD`.
- **AUDIT FIX #2** (referenced in cross-module note at
  `content/gmb/index.js:300–306`): the offscreen doc and content
  scripts share the `chrome.runtime.onMessage` bus; both filter on
  `target === 'offscreen'`.

## Dead code / unused exports
- The diagnostic `[OFFSCREEN-DIAG]` logs at L4–L6, L66, L70–L75, L134,
  L142, L577 use raw `console.log` (bypassing the `logger`) and were
  added for production triage of "offscreen doc not responding" cases.
  Heavy and noisy; candidates for trimming once telemetry confirms the
  offscreen-load path is stable.
- The `error` log-level entry in `logger` (L59) always logs — the
  level-filter check is omitted by design; ensure this is intentional
  (it is: the comment at L59 says "Always log errors").

## Cross-references
- Loaded by `offscreen/index.html` (HTML wrapper for the offscreen
  doc).
- Opened/closed by `background/sw.js` via `chrome.offscreen.create
  Document` / `closeDocument`.
- Caller of the parse RPC: `background/index.js → parseHTMLInOffscreen()`
  (referenced in the M3-002 note at L161–L162).
- Config single-source-of-truth: `lib/config.js` (`extraction.email.
  blacklist`, `extraction.email.validTLDs`,
  `extraction.social.platforms`).
- Sibling but *not imported*: `lib/EmailExtractor.js`,
  `lib/EmailValidator.js` — Wave 3 dedup candidates.

## Bug-Hunter supplementary pass (2026-05-27) — OF-1

`cleanTLD` (L218–L273) fixato per non corrompere email con TLD non in
`VALID_TLDS`. Pre-fix la CO-11 guard ribaltava in modalità trim-aggressivo
quando l'ultimo segmento non era TLD noto: `ceo@tech.app.foo.xyz` →
`ceo@tech.app`. Post-fix: il branch exact-match preserva sempre l'email;
il garbage detection rimane sul branch starts-with (`comwww` → `com`).
Test: `tests/run-of1-parser-cleantld-uncommon-tld-node.mjs` (15/15).

**`cleanTLD` esiste in 3 copie divergenti** nel codebase. Solo questa è
stata fixata in questo pass. Le altre due
(`background/TabScraperFallback.js:1005`, `lib/EmailExtractor.js:498`)
sono extra-finding deferred — vedi `docs/codebase-map/FINDINGS.md`
Appendix C "Extra findings".

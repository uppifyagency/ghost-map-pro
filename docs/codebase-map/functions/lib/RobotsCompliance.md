# lib/RobotsCompliance.js (385 LOC)

> **Role:** Fetch, cache, parse, and enforce robots.txt rules per origin. Lets the scraper claim "ethical / RFC 9309 compliant" while keeping a configurable fail-open vs. fail-closed posture. Critically aligns the identity used to fetch robots.txt with the identity used to fetch pages (R12), eliminating the "two UAs to one origin" anti-correlation signal.
> **Consumed by:** `background/index.js` (line 93 import; registered in ServiceContainer line 414); `background/email-scraper-v2.js` (line 37 import; line 1047 — `robotsChecker.isAllowed()` gate before every page fetch); `tests/r12-r3-robots-compliance.test.js`; `tests/infrastructure.test.js`.

## Module-level

### Imports — lines 7–8
- `logger` from `./utils.js`
- `CONFIG` from `./config.js` — reads `CONFIG.robotsCompliance.{cacheTTLms, fetchTimeoutMs, fallbackUserAgent, strictMode}`.

### Constants
None at module scope (all configurable per-instance).

### Module-level state
- `robotsCompliance` (line 383) — singleton instance, exported named + default.

## Public API

### `class RobotsCompliance` — line 38

#### `constructor(options)` — line 46
- **Params:**
  - `options.strictMode` (default from CONFIG → `false`) — fail-closed on ambiguous fetch errors when `true`.
  - `options.cacheTTLms` (default 24h)
  - `options.fetchTimeoutMs` (default 5000)
  - `options.fallbackUserAgent` (default `'GhostMapProBot'`)
- **Side-effects:** initializes `this.cache: Map<domain, {rules, timestamp}>` (line 48).

#### `isAllowed(url, options = {})` — line 64
- **Params:** `url`, `options.headers` (caller's session headers — UA extracted from here), `options.strict` (per-call override of `strictMode`).
- **Returns:** `Promise<boolean>` — `true` if allowed.
- **Side-effects:** populates the per-domain cache via `_getRules`.
- **Behavior tree:**
  - Malformed URL → `true` (line 75, "never our fault").
  - `_getRules` throws → `strict ? false : true` (line 84).
  - `rules === null` (transient fetch failure / non-OK non-404) → `strict ? false : true` (line 91).
  - `rules === {}` (404 — no robots.txt, per RFC 9309 §2.4) → `true` (line 97).
  - Match the most-specific UA section (`_matchUserAgent`); if hit → `_checkPath(path, matchedRules)` (line 106).
  - Else fall back to `'*'` wildcard section (line 110).
  - Else → `true`.
- **Notes:** `path = urlObj.pathname + (urlObj.search || '')` (line 100) — query-string IS included in the path tested against patterns. This is intentional (matches the BUG-RC `?` escape fix below).

#### `getCrawlDelay(url, options = {})` — line 355
- **Returns:** `Promise<number>` — Crawl-delay seconds for the URL, or `0`.
- **Notes:** picks the same matched UA section first, then `'*'`; swallows all errors → `0`.

#### `clearCache()` — line 371
- **Side-effects:** `this.cache.clear()`. Test seam.

### Private helpers

#### `_extractUserAgent(headers)` — line 120
- Accepts either a plain object (case-insensitive key lookup) or a `Headers` instance (`headers.get('User-Agent')` fallback `'user-agent'`).
- Falls back to `this.fallbackUserAgent` (`'GhostMapProBot'` by default).

#### `_matchUserAgent(rules, userAgent)` — line 143
- Case-insensitive **substring** match per RFC 9309. The matching key is the robots.txt UA token, which appears as a substring of the caller UA.
- **Specificity rule:** sorts tokens by **length DESC** (line 148) → longest matching token wins. Excludes `'*'` from the sort.

#### `_getRules(domain, protocol, userAgent)` — line 161
- Cache check then `_fetchRobotsTxt`. Always writes to cache (even on `null` result — prevents thundering herd).

#### `_fetchRobotsTxt(domain, protocol, userAgent)` — line 176
- Builds `${protocol}//${domain}/robots.txt`.
- **AbortController + 5s timeout** with explicit `DOMException(..., 'AbortError')` reason (lines 184–187, OBS-1 2026-05-17).
- Fetches with `User-Agent: <userAgent>` header.
- **Returns:**
  - `{}` (empty rules dict) on 404 (line 200) — RFC 9309 definitive "no rules".
  - `null` on 5xx/403/401 (line 206) — ambiguous; caller honors `strictMode`.
  - `null` on `AbortError`/network error (line 215).
  - Parsed rules dict on 2xx.

#### `_parseRobotsTxt(text)` — line 226
- Line-based parser. State machine: `currentAgents[]` holds the active UA group; `currentAgents._afterDirective` (a non-array property piggy-backed on the array) flags that a directive has been seen since the last UA — needed so consecutive UA lines share a block (RFC 9309 grouping) but a UA after a directive starts a fresh group.
- Recognized directives (regex, case-insensitive):
  - `User-agent:` (line 236) — pushes into `currentAgents` and ensures `rules[ua] = {allow:[], disallow:[], crawlDelay:null}`.
  - `Disallow:` (line 255) — appends path to every UA in `currentAgents`. Empty path skipped (treated as "allow all", which the longest-match algo handles).
  - `Allow:` (line 264) — same.
  - `Crawl-delay:` (line 273) — float seconds, sanity check `>= 0 && !isNaN`.
- Comments (`#`) stripped at end of each directive value via `(?:\s*#.*)?`.

#### `_checkPath(path, rules)` — line 290 (**LONGEST-MATCH per RFC 9309 §2.2.2**)
- Walks both `allow[]` and `disallow[]`. For each pattern, calls `_matches(path, pattern)`. Tracks the **longest** matching `allow` and the **longest** matching `disallow`.
- Resolution:
  - Neither matched → `true` (allowed).
  - Only allow → `true`.
  - Only disallow → `false`.
  - Both matched → longer wins; **tie → allow wins** (line 310).

#### `_matches(path, pattern)` — line 320
- Empty pattern → `false` (no match).
- `$` suffix → anchored end-of-string.
- Escapes regex specials, then converts `*` → `.*`.
- Final regex: `^<escaped+wildcards>$?`.
- Hard fallback on regex compile failure → simple `startsWith` after stripping `*` (line 347).

## Domain knowledge

### The robots.txt parser algorithm
1. **Lines** are split on `\n`. Blank and `#`-prefixed lines are skipped (line 234).
2. **UA grouping** — consecutive `User-agent:` lines form a single group; the directives that follow apply to **all** UAs in that group. A `User-agent:` after a directive starts a NEW group (the `_afterDirective` flag, lines 241–244).
3. **Per-UA storage** — `rules[ua] = { allow: string[], disallow: string[], crawlDelay: number|null }`. Same UA appearing twice (in disjoint groups) accumulates directives.
4. **Comment stripping** — directive regexes include `(?:\s*#.*)?` to drop end-of-line comments without losing the value.
5. **Matching at lookup time** (not at parse time):
   - UA matching = case-insensitive substring, longest-token-wins (`_matchUserAgent`).
   - Path matching = longest-match per RFC 9309 §2.2.2 (`_checkPath`).

### R12 (TIER A) — Identity alignment with FingerprintGenerator
- **Problem:** if robots.txt is fetched as `GhostMapProBot` while pages are fetched as `Mozilla/5.0 ... Chrome/134 ...`, the origin sees **two distinct identities** correlating on the same IP within seconds. That's an anti-correlation signal a competent anti-bot stack flags.
- **Fix:** `isAllowed(url, { headers })` (line 64) extracts UA from the caller's session headers (`_extractUserAgent`, line 120) and:
  1. Uses that UA in the `User-Agent` header of the robots.txt fetch itself (line 193).
  2. Uses the same UA as the matching key against the parsed rules (line 104, `_matchUserAgent`).
- **Fallback:** when no headers are passed, `this.fallbackUserAgent` (`'GhostMapProBot'`) is used — preserves the legacy behavior so unit tests and ad-hoc calls don't break.
- **Caller pattern** (from `background/email-scraper-v2.js` line 1047): scraper grabs `session.headers` and passes them into `robotsChecker.isAllowed(url, { headers })` so the robots fetch uses the same UA as the subsequent page fetch.

### R3 (TIER A) — Configurable strictMode
- **`strictMode = false` (default):** preserves prior fail-open behavior. Network errors / 5xx / parse errors → request proceeds. Matches industry norms.
- **`strictMode = true`:** any inability to **prove** the URL is allowed → blocked. Conservative posture for compliance-sensitive deployments.
- **Crucial nuance** (lines 33–36): a 404 is **NOT** ambiguous — per RFC 9309 §2.4 it is the definitive "no rules exist" signal and ALWAYS allows. `_fetchRobotsTxt` returns `{}` (not `null`) on 404 (line 200) precisely so strict mode doesn't mis-classify it. Only `null` (transient / non-OK / network) is treated as "unknown".

### BUG-RC regex `?` escape fix — line 332–340 (D.2 audit, 2026-05-09)
- **Bug (pre-fix):** the regex escape character class in `_matches` was `/[.+^${}()|[\]\\]/g` — **missing `?`**. A robots.txt pattern with a literal `?` (e.g. `Disallow: /admin?`) became regex `^/admin?` where `?` is a quantifier meaning **zero-or-one of `n`** → the `n` becomes optional → matches `/admi/users` as well → **over-blocks** unrelated paths.
- **Fix (line 340):** `?` added to the escape class: `/[.+^${}()|[\]\\?]/g`. `*` is intentionally still **out** because the next line (`.replace(/\*/g, '.*')`) converts `*` to wildcard `.*`.
- **Test:** `tests/run-robots-compliance-node.mjs` (Test 3).
- **Why it matters here:** the path the matcher sees is `pathname + search` (line 100), so URLs like `/contact?utm=x` ARE checked against patterns containing `?`. Without the escape, real query-string-bearing URLs were getting over-blocked at the robots gate.

### MV3 Service Worker eviction safety — line 376–383
The instance holds only a per-domain Map of parsed rules with 24h TTL. SW eviction loses the cache; next `isAllowed()` call re-fetches and re-parses from origin. **Compliance correctness is preserved** — the cache is a pure performance optimization, not a state machine. The file tags itself `SW-EVICTION-SAFE: cache rebuilt lazily; no compliance correctness loss.`

## Cross-module knowledge

### FingerprintGenerator alignment
- The caller pattern is: scraper code calls `sessionPool.getSession()` → grabs `session.headers` (which include the `User-Agent` generated by `FingerprintGenerator.generate()`, see SessionPool integration) → passes `{ headers: session.headers }` into both `robotsCompliance.isAllowed(url, ...)` AND the actual `fetch(url, { headers: session.headers })`. Both requests carry the same UA → no anti-correlation tell.
- **NOT enforced at the type level** — a caller that passes `{}` or omits headers will silently fall back to `GhostMapProBot`, re-introducing the misalignment. This is a documented hazard.

### ServiceContainer registration
- `background/index.js` line 414: `container.register('robotsCompliance', robotsCompliance)` — the default-export singleton is the canonical instance.
- `background/email-scraper-v2.js` line 1047: `const robotsChecker = container.has('robotsCompliance') ? container.get('robotsCompliance') : robotsCompliance;` — defensively falls back to the direct import.

## Recent fixes referenced
- **R12 (TIER A)** — UA alignment with FingerprintGenerator (lines 16–25, 64, 104, 120–136, 193).
- **R3 (TIER A)** — configurable `strictMode` (lines 27–37, 84, 91).
- **BUG-RC** — regex `?` escape in `_matches` (lines 332–340).
- **OBS-1** (2026-05-17) — explicit `AbortError` reason in fetch timeout (lines 181–187).
- **B11-6** (2026-05-10) — SW eviction safety classification (lines 376–382).

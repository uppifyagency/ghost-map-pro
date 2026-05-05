# R12 + R3 — RobotsCompliance: UA alignment + configurable strictMode

**Tier**: A · **Status**: shipped · **Risk**: low · **Effort**: ~1h

---

## Problem statement

Two pre-existing issues in `lib/RobotsCompliance.js`:

1. **R12 — Two faces to one origin (correlation signal).**
   The robots.txt fetch hard-coded `User-Agent: GhostMapProBot`, while the
   page fetch a few lines later (`email-scraper-v2.js`) used the rotating
   Chrome/Firefox/Edge fingerprint from `SessionPool`. A defensive site
   logging requests by IP can trivially correlate the two and fingerprint
   the extension regardless of fingerprint rotation.

2. **R3 — Fail-open hard-coded.** Network errors during robots.txt fetch
   (timeout, 5xx, DNS failure, TLS handshake failure) caused the request to
   proceed unconditionally. Compliance-sensitive deployments had no opt-in
   to a conservative posture.

## Decision

Both fixes converge on a single API change to `isAllowed`:

```js
isAllowed(url, { headers, strict } = {})
```

- **`headers`**: caller's session headers. `User-Agent` is extracted
  case-insensitively (works with plain objects and `Headers` instances) and
  used both for the robots.txt HTTP fetch and as the matching key against
  per-UA `User-agent:` sections inside robots.txt.
- **`strict`**: per-call override of `CONFIG.robotsCompliance.strictMode`.

`CONFIG.robotsCompliance.strictMode` defaults to `false` to preserve prior
behavior. Operators flip it to `true` for a fail-closed posture without
touching code.

### Strict mode semantics (precise)

| Outcome of robots.txt fetch | strict=false | strict=true |
|-----------------------------|--------------|-------------|
| 2xx + parsed rules          | applied      | applied     |
| 404 (no robots.txt)         | allow (RFC)  | allow (RFC) |
| 5xx / non-2xx other         | allow        | block       |
| Network error / timeout     | allow        | block       |
| Malformed URL               | allow        | allow       |

The 404 branch is non-negotiable per RFC 9309 §2.4: absence of robots.txt
is the definitive "no rules" outcome and must allow all. Strict mode only
governs *ambiguous* outcomes (we cannot prove either way).

## Additional hardening shipped alongside

While in this file, three latent gaps were closed:

1. **RFC 9309 longest-match resolution** in `_checkPath`. The prior
   "first-match wins, allow beats disallow on equality" was simplified
   below the spec. A site with `Disallow: /admin/` and
   `Allow: /admin/public/` previously denied `/admin/public/index` despite
   intent. The new logic picks the longest-prefix match; ties go to Allow.

2. **End-of-string anchor `$`** in patterns is now respected. Sites that
   write `Disallow: /file$` no longer block `/file/inner` by accident.

3. **`Crawl-delay` parsing** added (was silently ignored) and exposed via
   `getCrawlDelay(url, { headers })`. The pipeline can now honor per-site
   crawl delays without re-parsing robots.txt.

## Wire-up

`background/email-scraper-v2.js:fetchWebsiteHTML()`:

```js
// Before:
const isAllowed = await robotsChecker.isAllowed(url);
const { headers, sessionId } = await getSessionHeaders();

// After:
const { headers, sessionId } = await getSessionHeaders();
const isAllowed = await robotsChecker.isAllowed(url, { headers });
```

Order is now: get session → check robots with that session's UA → fetch
page with the same UA. One identity end-to-end.

## Backward compatibility

- Existing call sites that do `robotsCompliance.isAllowed(url)` continue
  to work; `options` is fully optional.
- Existing tests in `tests/security-tests.js` covering ReDoS protection
  remain valid; the regex escape (M8-SEC1) is preserved verbatim.
- Cache layout unchanged (still keyed by hostname).
- Public `clearCache()` added as a test seam — not used by production.

## Tests

`tests/r12-r3-robots-compliance.test.js` — 17 cases covering:

- UA alignment (4)
- strictMode default and override (5)
- Longest-match path resolution + end-anchor + ReDoS guard (4)
- Crawl-delay parsing (3)
- Cache invariants (2)

## Operational notes

- Set `CONFIG.robotsCompliance.strictMode = true` to make compliance
  audits trivial (the extension stops on any robots.txt ambiguity).
- The fallback UA `'GhostMapProBot'` is now used **only** if a caller
  forgets to pass headers. The pipeline always passes headers.
- The 5-second fetch timeout is now `CONFIG.robotsCompliance.fetchTimeoutMs`
  (was hard-coded). Bump it for sites known to be slow.

## Out of scope (intentionally)

- VIES PIVA validation (separate ticket — TIER C)
- Sitemap discovery via robots.txt `Sitemap:` directive (already handled
  by `lib/SitemapDiscovery.js` with hard-coded paths; could be unified
  later but no user-visible bug today)
- Robots.txt content fetched as a stream rather than `text()` — current
  cap is implicit (response.text() respects body-size limits). Fine for
  today's traffic.

# lib/SitemapDiscovery.js (275 LOC)

> **Role:** Discover contact-relevant URLs on a target site by locating its sitemap (via robots.txt or common paths) and filtering entries by multilingual keywords (`contact`, `contatti`, `kontakt`, ...). A force-multiplier when a homepage doesn't link to contact pages but the sitemap does. Strictly origin-pinned (LIB-16) so a hostile sitemap can't redirect the privileged fetch context to internal hosts.
> **Consumed by:** `background/index.js` (line 31 import); `background/email-scraper-v2.js` (line 23 import; line 1395 — `sitemapDiscovery.discover(homepageUrl)` fired in parallel with the email scrape; awaited at line 1493).

## Module-level

### Imports — lines 7–8
- `CONFIG` from `./config.js` (imported but **unused** in current code — likely dead import or staged for future use).
- `logger` from `./utils.js`.

### Constants
None at module scope.

### Module-level state
- `sitemapDiscovery` (line 274) — singleton instance, named export. No default export.

## Public API

### `class SitemapDiscovery` — line 15

#### `constructor()` — line 16
Initializes two arrays as instance fields:

##### `this.commonPaths` — lines 17–30 (12 entries)
Probed in order during `detectSitemap` when robots.txt doesn't declare one:
`/sitemap.xml`, `/sitemap_index.xml`, `/wp-sitemap.xml`, `/sitemap.php`, `/sitemap.txt`, `/sitemap1.xml`, `/post-sitemap.xml`, `/page-sitemap.xml`, `/sitemaps.xml`, `/sitemap-index.xml`, `/sitemap/sitemap.xml`, `/sitemap/index.xml`.

##### `this.keywords` — lines 33–44 (multilingual keyword list)
Used by `filterRelevantUrls`. Languages: English (`contact`, `about`, `touch`, `support`, `team`, `help`, `inquiry`, `career`, `job`), Italian (`contatti`, `contatto`, `chi-siamo`, `chisiamo`, `storia`, `azienda`, `scrivici`), Spanish (`contacto`, `nosotros`, `quienes`, `historia`, `equipo`), French (`contact`, `propos`, `histoire`, `equipe`), German (`kontakt`, `uber`, `ueber`, `impressum`, `team`).

#### `discover(baseUrl, maxPages = 50)` — line 54
- **Params:** `baseUrl` (string), `maxPages` (default 50 — AUDIT FIX #11 memory cap).
- **Returns:** `Promise<string[]>` — capped list of relevant URLs.
- **Pipeline:** `detectSitemap` → `fetchAndParse` → `filterRelevantUrls` → `.slice(0, maxPages)`.
- **Errors:** all caught; returns `[]` on any failure (line 78). Never throws to caller.

#### `detectSitemap(baseUrl)` — line 86
- **Returns:** `Promise<string | null>` — first sitemap URL found, or `null`.
- **Strategy (in order):**
  1. **robots.txt sniff (line 88–102):** GET `${baseUrl}/robots.txt` with 3s timeout; on `200`, regex `/Sitemap:\s*(https?:\/\/[^\s]+)/i`. First match wins.
  2. **Common-path HEAD probes (line 105–117):** for each of `this.commonPaths`, issue HEAD with 2s timeout; on `200`, return that URL.
- **Side-effects:** debug logs only.

#### `fetchAndParse(url, depth = 0, rootHost = null)` — line 144 (**LIB-16 FIX**)
- **Params:** `url`, recursion `depth`, `rootHost` (auto-pinned at depth 0).
- **Returns:** `Promise<string[]>` — `<loc>` URLs.
- **Recursion bound:** `depth > 1` → `[]` (line 145). Max 2 levels (top + one sub).
- **Side-effects:** logs warnings on invalid URL / non-http(s) scheme / cross-origin sub-sitemap / fetch failure.
- **Behavior:**
  - Parse URL → reject invalid (line 149–150).
  - Reject non-`http:` / non-`https:` (lines 152–155).
  - If `rootHost === null` → pin to `parsedUrl.hostname.toLowerCase()` (line 157).
  - Else require `sub === rootHost || sub.endsWith('.' + rootHost)` (line 160) — same hostname OR subdomain. Reject otherwise.
  - Fetch (5s timeout default) → on `!response.ok` return `[]`.
  - If body contains `<sitemapindex`, treat as index: extract `<loc>` URLs, filter to those containing `page`/`main`/`sitemap` (line 176–178), cap at **3 sub-sitemaps** (`.slice(0, 3)`), recurse with `depth + 1` and `rootHost`.
  - Else extract `<loc>` URLs and return.

#### `extractUrls(xml, tagName = 'loc')` — line 206
- **Returns:** `string[]` — every `<tagName>...</tagName>` content, CDATA-unwrapped, filtered to `startsWith('http')`.
- **Regex:** `<${tagName}>([\s\S]*?)<\/${tagName}>`, `gi`. Non-greedy.

#### `filterRelevantUrls(urls)` — line 224
- **Returns:** subset of `urls` whose lowercase form contains any keyword from `this.keywords`. O(n·k).

#### `fetchWithTimeout(url, method = 'GET', timeoutMs = 5000)` — line 237
- **Returns:** `Promise<Response>`.
- **Throws:** rethrows fetch errors (including `AbortError`) — caller must catch.
- **Behavior:**
  - `AbortController` + timeout with explicit `DOMException(..., 'AbortError')` reason (lines 243–246, OBS-1 2026-05-17).
  - **Rotates a UA** randomly from a **hard-coded 3-element list** (lines 250–253): Chrome 120/Win, Chrome 120/macOS, Firefox 121/Win. Sends `Accept: application/xml,text/xml,*/*;q=0.9`.
  - `clearTimeout` in both success and error paths (lines 265, 268).

## Domain knowledge

### LIB-16 SSRF defense (lines 123–143, 156–165, 184)
- **Pre-fix vulnerability:** `fetchAndParse` recursively followed every `<loc>` URL from a sitemap-index **without restricting the sub-sitemap host to the originating domain**. A malicious site under enrichment could ship:
  ```xml
  <loc>http://169.254.169.254/latest/meta-data/</loc>   <!-- AWS metadata IMDS -->
  <loc>http://10.0.0.1/admin/</loc>                     <!-- intranet -->
  <loc>https://victim.com/internal-api</loc>            <!-- cross-origin probe -->
  ```
  The extension's privileged fetch context would then issue those requests. The body wouldn't be exfiltrated (it's parsed as sitemap XML and discarded if it doesn't match the shape), but the request itself is enough for: (a) cloud metadata oracle, (b) intranet port-scan / response-time oracle, (c) cross-origin probe / cache-poisoning surface, (d) DoS amplification.
- **Fix mechanics:**
  1. Pin `rootHost` on the first call (depth 0) to `parsedUrl.hostname.toLowerCase()` (line 157).
  2. For every sub-URL, require `sub === rootHost || sub.endsWith('.' + rootHost)` (line 160) — same host OR subdomain.
  3. Reject any non-`http:` / non-`https:` scheme up-front (line 152). Blocks `file:`, `data:`, `chrome-extension:`, etc.
  4. Propagate `rootHost` into recursive calls (line 184).
- **Known residual risk (called out in source comment line 142):** DNS rebinding. The check is on the URL hostname string, not on the resolved IP. An attacker controlling DNS for `attacker.com` could resolve to a public IP for the first `robots.txt`/sitemap fetch and then to `127.0.0.1` for a follow-up. Mitigating that needs resolve+pin (not implemented; out of scope per the LIB-2 reference). Same caveat applies to all URL-string-based origin checks in this codebase.

### Sub-sitemap recursion bounds
Two complementary caps:
1. **Depth cap (line 145):** `depth > 1` → `[]`. Means: root sitemap can index sub-sitemaps; sub-sitemaps cannot recurse further. A 3-level sitemap tree (rare in the wild) would have its leaves dropped.
2. **Fan-out cap (line 178):** at the index level, `<loc>` URLs are filtered (keyword `page`/`main`/`sitemap`) and then `.slice(0, 3)` keeps at most 3 sub-sitemap fetches per index. Time-budget choice; large sites with dozens of sub-sitemaps (Yoast WordPress, news sites) won't be exhaustively walked.
3. **Output cap (line 67):** the discover-level `maxPages` (default 50) caps the post-filter URL list — covers the case where a single sitemap legitimately holds thousands of contact-relevant pages.

### UA rotation gap
`fetchWithTimeout` uses its own UA list (Chrome 120 / Firefox 121) instead of `FingerprintGenerator`. The comment at line 248 (`// Use rotating realistic User-Agents (same as background worker)`) is stale — these versions are >6 majors behind the fingerprint pool. Not a security issue but a small anti-correlation tell: robots.txt is fetched as session-UA via `RobotsCompliance`, sitemap is fetched as a different UA via this module. Not flagged as a numbered audit item; logged here for completeness.

### Why discover-pipeline is fire-and-forget
At `background/email-scraper-v2.js` line 1395 the call is `sitemapDiscovery.discover(homepageUrl).catch(err => ...)` — kicked off in parallel with the main email scrape and awaited at line 1493. The module's "never throw, return `[]`" contract (line 75–78) is what makes that pattern safe.

## Cross-module knowledge

### Overlap with `RobotsCompliance`
Both modules independently fetch `/robots.txt` for different reasons:
- `RobotsCompliance._fetchRobotsTxt` (line 176 there) parses `User-agent:` / `Allow:` / `Disallow:` / `Crawl-delay:` directives.
- `SitemapDiscovery.detectSitemap` (line 86 here) only regex-matches `Sitemap:` directives.

There is **no shared cache between them** — same robots.txt may be fetched twice per origin per scrape session. Not flagged as a bug; the fetches are cheap and the responsibilities are clean.

### NavigationHooks / SessionPool
No direct integration. The fetches here intentionally **bypass** the session pool and the navigation hooks because:
- They use ad-hoc UAs (sitemap probing is a low-risk operation that doesn't benefit from per-origin session affinity).
- They're discovery, not data extraction — running them through the Cloudflare/CAPTCHA detection post-hook would create false retries on the sitemap endpoint, which often returns 503/redirects unrelated to bot detection.

## Recent fixes referenced
- **LIB-16** (2026-05-10) — SSRF defense: rootHost pinning + scheme allowlist (lines 123–165, 184).
- **AUDIT FIX #11** — `maxPages` cap on `discover` output (line 67).
- **OBS-1** (2026-05-17) — explicit `AbortError` reason in `fetchWithTimeout` (lines 239–246).

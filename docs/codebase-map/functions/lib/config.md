# lib/config.js (476 LOC)

> **Role:** Central, frozen-in-spirit configuration object `CONFIG` plus dynamic environment detection (development vs production), three feature flags, the IndexedDB schema (v3), rate-limit numbers, selector fallback chains for Google Maps, email blacklist + validTLD sort policy, phone regex set, robots.txt mode, Opportuni cloud-sync defaults, and a `loadConfig()` chrome.storage merger for user overrides (selectors only). Also exports two helpers `getElement` / `getElements` that consume the selector arrays with fallback semantics.
> **Hotspot:** central tuning surface — almost every other module imports CONFIG. The 2026-05-15 ENV detection fix (lines 12–41) was a P0 — previously every install detected as `production`, silencing all `logger.debug()` and the sidepanel activity feed.

## Module-level
### Imports
None at module load. `loadConfig()` does a dynamic `import('./sanitize.js')` only when user-overrides are present (line 446).

### Constants
- **`ENV`** (lines 30–41) — IIFE that returns `'development'` or `'production'`.

### Module-level state
- **`CONFIG`** (lines 43–430, exported) — the singleton config object.

## Class or function-based?
**Function-based** plus a single object literal. No class.

## ENV detection — lines 30–41 (2026-05-15 fix)
Pre-fix detection was DEAD CODE in practice:
- `manifest.version.includes('dev')` only fires if version is manually bumped to e.g. `"9.12.x-dev"` (nobody did).
- `DEV_EXTENSION_IDS.includes(chrome.runtime.id)` compared the runtime extension id against the literal string `"unpacked"`. Chrome generates a random hash for unpacked extensions (e.g. `"kfcdefghij..."`) — NEVER literally `"unpacked"` — so this branch was never taken.

**Consequence pre-fix:** `ENV = 'production'` for everyone → `CONFIG.logging.enabled = false`, `CONFIG.logging.levels.debug = false`, every `logger.debug(...)` silenced, sidepanel activity feed empty.

**Fix:** `manifest.update_url` is the reliable signal — set by Chrome itself when installed from the Web Store; absent on unpacked loads. Logic now:
```
const isUnpacked = !manifest.update_url;
if (isUnpacked || manifest.version.includes('dev')) return 'development';
return 'production';
```
Try/catch fallback returns `'production'` (line 39) — safer default for unknown environments.

## Database — lines 49–64
- **`db.name = 'GhostMapPro_DB_v1'`** (line 57) — PLACEHOLDER. Per the audit-2026-05-07 comment (lines 49–56), real DB name is constructed in `db.js:314` as `'AppDataStore_' + dbId`. This string is kept only so `new Database()` doesn't expose `dbName=undefined`.
- **`db.version = 4`** (line 58) — **W2 (gosom-hardening 2026-07-22)**: bumped from v3 for the additive persisted fields `orderOnlineUrl` / `orderOnlineSource` / `creditCards` (no new index → no `MIGRATIONS[4]` entry; the `onupgradeneeded` loop in `lib/db.js:417` skips absent migration versions, so the bump is a graceful no-op read-through). v3 was the **B8-3 FIX** (added the `hasWebsite` computed index); v2 was the PHASE 3 FIX #22 baseline.
- `db.stores`: `businesses`, `jobs`, `settings`.

## Rate limits — lines 68–85
**`emailScraping`** (PHASE 1 OPTIMIZATION) — Gaussian human-like jitter:
- `meanDelayMs: 1200` (was 1500).
- `jitterStdDev: 400` (was 500).
- `maxConcurrent: 5` (was 3, +67%).
- `burstLimit: 15` (was 10).
- `burstCooldownMs: 15000` (was 20000).
- `retryAttempts: 3`.
- `retryDelayBase: 2000` (base for exponential backoff in `utils.retry`).
- `timeout: 30000` (per-request).

**`apiCalls`** (lines 81–84) — bounds for inter-call sleep:
- `minDelay: 1000`, `maxDelay: 3000` (random additional).

## Selectors with fallback — lines 88–107
Each is an array tried in order by `getElement` / `getElements`:
- **`businessLink`** (lines 90–96):
  1. `a[href*="/maps/place/"][aria-label]`
  2. `a[data-value*="maps/place/"]`
  3. `div[role="article"] a[href*="/maps/place/"]`
  4. `a.hfpxzc` (Google internal class — may change)
  5. `[jsaction*="pane"] a[href*="/maps/place/"]`
- **`scrollContainer`** (lines 97–101):
  1. `div[role="feed"]`
  2. `div.m6QErb[aria-label]`
  3. `div[tabindex="-1"][aria-label]`
- **`businessCard`** (lines 102–106):
  1. `div[role="article"]`
  2. `div.Nv2PK`
  3. `div[jsaction*="mouseover"]`

## Extraction
### Email — lines 110–196
- **`pattern`** (line 113): `/\b[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}@[a-zA-Z0-9][a-zA-Z0-9.-]{0,253}\.[a-zA-Z]{2,}\b/g` — strict; avoids CSS classes and malformed addresses.
- **`minConfidenceScore: 45`** (line 116) — lowered for Gmail acceptance.
- **`priorityPrefixes`** (lines 119–123): 16 entries — `info, contact, hello, support, sales, admin, mail, office, business, team, press, media, service, help, enquiry, inquiry`.
- **`freeEmailProviders`** (lines 126–131): 14 entries — `gmail.com, yahoo.com, hotmail.com, outlook.com, aol.com, icloud.com, mail.com, protonmail.com, live.com, msn.com, yandex.com, gmx.com, zoho.com, tutanota.com`.
- **`blacklist`** (lines 135–169): ~55 entries — English placeholders + `.co` twins, Italian placeholders (`esempio.it, ilmiosito.it, tuosito.it, tuodominio.it, miosito.it` + variants), tracking/analytics (wixpress, sentry, google, cloudflare, amazonaws), form services (jotform, mailchimp, hubspot, sendgrid, mailgun, sparkpostmail), and — **BUG-5 (2026-07-07)** — template/theme placeholders + Italian menu/booking aggregators seen as export noise in the first real run (FINDINGS §DEBT-CSV-1 note): `yourcompany.com`(+.co/.it), `inspiro.com` (WPZoom theme demo), `leggimenu`/`bookta`/`superagenda` (each .it/.com/.co). Matched by suffix-rule in `data-exporter.js#cleanEmailsForCsv` (`domain === d || domain.endsWith('.'+d)` — EXP-02), so `mail.yourcompany.com` is dropped but `notyourcompany.com`/`myleggimenu.it` are NOT.
- **`obfuscationPatterns`** (lines 161–178): 16 patterns decoding `[at]/{at}/<at>/(at)/ at /AT/&#64;` to `@` and similarly for `.`; also collapses `@\s+` → `@` and `\s+\.` → `.`.

#### `validTLDs` — lines 187–195 — BLOCK-L5
Sorted **length DESC** to match longest-first. Critical: prevents `.com → .co` truncation when cleaning corrupted TLDs. Categories:
- 4+ chars (10 entries): `info, name, mobi, asia, jobs, tech, shop, site, online, store`.
- 3 chars (10 entries): `com, org, net, edu, gov, mil, biz, pro, app, dev`.
- 2 chars (17 entries, LAST to prevent false matches): `it, uk, de, fr, es, nl, ch, at, be, eu, us, ca, io, co, me, tv, tel`.

**Why length DESC matters:** a corrupted email like `foo@bar.com.x` could regex-match `.co` (2 chars) before `.com` (3 chars) and produce `foo@bar.co`, silently losing the rest. Sort-DESC ensures the longest valid TLD wins.

### Phone — lines 197–226 (2026-05-05 rewrite)
**`gmbPatterns`** — 13 regexes, MOST SPECIFIC FIRST (the observer engine returns on first match). Pre-rewrite was US-only and produced empty phone columns for Italian pizzerie/pub during MANUAL scrape.
- Italian mobile +39 3xx (3-3-4 and 3-2-2-3 splits): lines 207–208.
- Italian landline +39 0xx (most specific first): lines 210–212.
- Italian mobile without prefix: lines 214–215.
- Italian landline without prefix (5 variants): lines 217–220.
- US fallback: line 222.
- Generic international: line 224.

### Social — lines 227–236
`facebook` (3), `instagram` (2), `twitter` (`twitter.com, x.com`), `linkedin` (1), `youtube` (2), `tiktok` (1).

## Email scraping strategy — lines 240–252
- **`pagesToTry`** (6 paths): `'', /contact, /contatti, /about, /kontakt, /contacto`.
- `maxPagesPerSite: 5` (reduced; smart prioritization).
- `stopOnFirstSuccess: false`.
- `skipOn503: true`.

## Logging — lines 255–265
- `enabled: ENV === 'development'`.
- Per-level flags: `error: true` always, `warn: true`, `info: true`, **`debug: ENV === 'development'`** (BUG-019 — pre-fix debug logging shipped on in production).
- `prefix: '[Ghost Map]'`.

## Errors — lines 268–275
- `maxRetries: 3`, `retryDelay: 1000`, `useExponentialBackoff: true`, `backoffMultiplier: 2`.
- `circuitBreakerThreshold: 10`, `circuitBreakerTimeout: 60000`.

## UI — lines 278–282
- `feedMaxItems: 100`, `statsRefreshInterval: 5000` (PHASE 3 FIX #32 — was 2s, 60% CPU reduction), `notificationDuration: 3000`.

## Centralized limits — lines 285–308
- `MAX_LOG_ENTRIES: 200`, `MAX_FEED_ITEMS: 100`, `MAX_LINE_LENGTH: 800`, `LRU_CACHE_SIZE: 10000`.
- `MAX_SITEMAP_PAGES: 50`.
- `MAX_RETRY_ATTEMPTS: 3`, `DOMAIN_RETRY_BUDGET: 10`, `DOMAIN_RETRY_WINDOW_MS: 3600000` (1h).
- BUG #20 email-extraction limits: `MAX_EMAILS_PER_BUSINESS: 10`, `MAX_PAGES_PER_BUSINESS: 10`, `MAX_DISCOVERED_LINKS: 5`, `FAST_PATH_EMAIL_LIMIT: 5`.
- Observer: `INTERSECTION_MARGIN_MIN: 100`, `INTERSECTION_MARGIN_RANGE: 200`.
- Job queue: `GAUSSIAN_MIN_DELAY: 2000`, `GAUSSIAN_MAX_DELAY: 20000`.

## Offscreen / TabFallback — lines 311–330
- **`offscreen`**: `pingMaxAttempts: 25`, `pingIntervalMs: 200` (BLOCK-L2).
- **`tabFallback.pagePriorities`** (9 entries, BLOCK-L2): priorities 0 (Homepage) → 1 (contact/contatti/kontakt/contacto) → 2 (about/chi-siamo/chi-sono/about-us). Each entry: `{path, label, priority}`.

## SessionPool — lines 333–340 (BUG #10)
- `maxPoolSize: 20`, `maxUsageCount: 30`, `maxErrorScore: 3`, `maxAgeSecs: 1800` (30 min).
- `rotateOnBlock: true`, `persistSessions: true`.

## Statistics — lines 343–346
- `logIntervalSecs: 120`, `persistIntervalMs: 60000`.

## Feature flags — lines 349–353
Three flags only:
- **`autoScrapeEmails: false`**.
- **`cloudFlareDetection: true`**.
- **`sitemapDiscovery: true`**.

## detailFetch — lines 371–377 (v9.8 / v9.9.0)
- `enabled: true` (default flipped ON in v9.9.0 after 97.6% phone coverage observed on Modena pizzerie smoke).
- `maxHrefAgeMs: 30_000` — secondary safety against re-firing on DOM-mutation churn (LRU dedup is primary).
- Concurrency hard-capped at 3 in `detail-fetcher.js`, exponential backoff + kill switch.

## areaSearch — lines 397–400 (v9.11)
- `useDetailFetch: true`, `drainTimeoutMs: 15_000`.
- Independent from `detailFetch.enabled` because Area Search runs N popup tabs (default 8) → 8×3 = 24 concurrent `/maps/preview/place` fetches; larger anti-detection blast radius.

## robotsCompliance — lines 409–416 (R3+R12 Tier A)
- `strictMode: false` (default fail-open: robots.txt 404/timeout/parse → request proceeds).
- `cacheTTLms: 86400000` (24h).
- `fetchTimeoutMs: 5000`.
- `fallbackUserAgent: 'GhostMapProBot'` — used only when caller supplies no headers.

## opportuni — lines 421–429
- `enabled: false` (opt-in via sidepanel toggle).
- `endpoint: 'http://localhost:8787/api/sync'` (PoC plaintext loopback).
- `userToken: null` (populated post-auth).
- `syncIntervalMs: 60_000`, `minBatchSize: 10`, `maxBatchSize: 500`.
- `deidentify: ['email', 'emails', 'phone', 'social']` — fields stripped before POST.

## Functions

#### `loadConfig()` — line 436
- Exported, async, returns `Promise<typeof CONFIG>`.
- Reads `chrome.storage.local['userConfig']`. If present and has `selectors`, **dynamically imports** `./sanitize.js` to use `safeMerge` (M2-SEC2 — prototype-pollution defense) when merging into `CONFIG.selectors`.
- Console-warn on read error (uses `console.warn` directly, NOT `logger.warn` — avoids a circular dependency since `utils.js` imports `config.js`).
- Returns the (possibly mutated) `CONFIG` singleton.

#### `getElement(selectorArray, parent = document)` — line 459
- Exported, sync, returns `Element | null`.
- Iterates the array, returns the first `parent.querySelector(selector)` that succeeds.

#### `getElements(selectorArray, parent = document)` — line 468
- Exported, sync, returns `NodeList | []`.
- Iterates the array, returns the first non-empty `querySelectorAll` result. NOT a union of all matches.

## Exports
- Named: `CONFIG` (line 43), `loadConfig` (line 436), `getElement` (line 459), `getElements` (line 468).
- Default: `CONFIG` (line 476).

## SW eviction
SAFE. `CONFIG` is a static singleton re-created on module reload (which happens on every SW wake). The IIFE for `ENV` re-runs and re-detects environment from the live manifest. The only mutable bit is `loadConfig`'s `safeMerge` into `CONFIG.selectors` — which is also reapplied on every wake because every consumer awaits `loadConfig()` during boot.

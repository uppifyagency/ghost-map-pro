# background/email-scraper-v2.js (2034 LOC)

> **Role:** Core email-scraping engine for the GhostMap Pro MV3 extension. Owns the per-business scrape pipeline — speculative parallel homepage+sitemap prefetch, prioritized contact-page traversal, content-hash duplicate detection, an SW-eviction-safe adaptive circuit breaker (per-domain, persisted via `chrome.storage.session`), lazy DI-resolved SessionPool/Statistics singletons, navigation hook integration (pre/post/error), and Tab fallback routing for JS-rendered or blocked sites. Also exposes URL/email utilities (`isValidScrapableUrl`, `generatePageUrls`, `normalizeEmail`, `isCloudflareChallenge`) and an HTML parser bridge (`parseHTMLInOffscreen`) with race-timer cleanup. Circuit breaker mutations are serialized by a module-scope `Mutex` (BG-2, BG-14) to defeat AutoScaler-induced concurrent read-modify-write races.
> **Hotspot:** 11 commits / 2034 LOC.

## Module-level

### Imports — lines 21-37, 133-134
- `CONFIG` (`../lib/config.js`) — limits, rate-limits, emailScraping config.
- `logger` (`../lib/utils.js`).
- `sitemapDiscovery` singleton (`../lib/SitemapDiscovery.js`).
- `updateBusinessMerge` (`../lib/db.js`) — persistence sink. **BUG-4 (2026-07-07):** replaced `updateBusiness` (stale-snapshot full put). Each save here holds a job-start snapshot; `updateBusinessMerge(business.googleMapsUrl, updates, business)` re-reads the CURRENT record and applies only this job's sparse `updates` inside one readwrite tx, so concurrent detail-fetch enrichment is never regressed. `business` is the fallback only if the row was deleted mid-job.
- `buildBusinessUpdates`, `mergeSocialLinks` (`../lib/businessUpdates.js`) — PIVA-01 + BUG-3; `buildBusinessUpdates` builds the DB `updates` object, omitting `partitaIva`/`codiceFiscale`/`social` when nothing was FOUND this run (BUG-3: the parser's null-filled 6-key social shape no longer counts as "found") and merging found socials per-key with the snapshot's via the `existingSocial` arg, so a failed re-scrape can't clobber prior enrichment (`updateBusiness` is a full put). Used at both save sites in `scrapeEmailForBusiness`. `mergeSocialLinks` is the null-safe intra-job social accumulator used at the three capture sites (homepage line 1539, page loop line 1744, tab fallback line 1957) — found values accumulate, null/empty keys never overwrite.
- `setupOffscreenDocument` (`./offscreen-manager.js`) — HIGH FIX #5 ensures offscreen doc exists before message dispatch.
- `getStatistics` (`../lib/Statistics.js`) — only as a fallback inside `_getStats`; primary access goes through DI container.
- `getNavigationHooks`, `getAutoScaler` — eager singletons (no storage-restore semantics).
- `getSystemMonitor` (LC-1, ATP 2026-07-17) — NOW LAZY via `_getSystemMonitor()` (was eager, won the first-config-wins race).
- `scrapeWithTab`, `shouldRetryWithTab` (`./TabScraperFallback.js`) — Tab-based JS-rendering fallback.
- `container` (`../lib/ServiceContainer.js`) — DI surface; SessionPool/Statistics resolved through it.
- `robotsCompliance` (`../lib/RobotsCompliance.js`) — robots.txt gate.
- `createSessionState` (`../lib/swState.js`) — eviction-safe storage wrapper around `chrome.storage.session`.
- `Mutex` (`../lib/mutex.js`) — module-scope mutual exclusion for circuit-breaker state mutations.
- **Removed (intentionally, per B4-1 / M3-MISS1 comments):** eager `getSessionPool`, `initializeSessionPool`, `setSessionPoolForStats`, `createBusinessContext`, `createPageContext`, `getContextPool`.

### Constants
- **Memory limits (lines 113-115):** `MAX_EMAILS_PER_BUSINESS`, `MAX_PAGES_PER_BUSINESS`, `MAX_DISCOVERED_LINKS` — sourced from `CONFIG.limits`.
- **Circuit breaker thresholds (lines 136-138):**
  - `CIRCUIT_OPEN_THRESHOLD = 5` consecutive failures opens circuit.
  - `CIRCUIT_HALF_OPEN_ATTEMPTS = 2` probe attempts allowed in half-open.
  - `CIRCUIT_BREAKER_MAX_AGE_MS = 3_600_000` (1 h) — opportunistic eviction.
- **Adaptive cooldowns (lines 160-170)** keyed by classified error type:
  - `CLOUDFLARE_PROTECTED` / `CAPTCHA`: 5 min (300 000 ms) — hard block, needs human.
  - `HTTP_429`: 60 s — rate limit, short backoff.
  - `HTTP_403`: 120 s — soft block.
  - `HTTP_503`: 30 s — temporary unavailable.
  - `TIMEOUT`: 15 s — transient network.
  - `EMPTY_HTML`: 30 s — likely JS site, Tab fallback handles it.
  - `CONNECTION_ERROR`: 20 s.
  - `DEFAULT`: 180 s (3 min) — unknown.
- **Fetch timeout (line 1028):** `CONFIG.rateLimits.emailScraping.timeout || 8000` ms (8 s default).
- **Offscreen parse timeout (line 1279):** 10 s hard race.
- **Min valid HTML length (line 1164):** 100 chars; below this is classified `EMPTY_HTML`.
- **Page priority table (lines 380-410):** `homepage=0`, `contact=1`, `about=2`, `other=3` with multilingual path-pattern lists.
- **TLD → language map (lines 666-721):** ~35 country TLDs + generic-TLD fallbacks.
- **Language → contact-path table (lines 727-780):** 19 languages.
- **Hostname keyword hints (lines 786-795):** city/region keywords for language inference on generic TLDs.
- **User agents (lines 577-594):** 8-entry rotation pool (Windows/Mac/Linux Chrome, Firefox, Safari, Android, iOS).
- **JSPB / rate-limit response patterns:** the file does **not** parse JSPB escapes itself; rate-limit signals come from HTTP status codes (429/403/503) and from `SessionPool.handleStatusCode` (which encapsulates JSPB-style retiring policy). The classification surface lives in `getCooldownForError` (lines 203-224) — uppercase substring matching on the error-type tag.

### Module-level state
- `_circuitBreakerState` (line 142) — `createSessionState('email_circuit_breaker.v1', {})`; the entire breaker table. Shape per domain: `{ failures, openedAt, halfOpen, halfOpenAttempts, lastError, updatedAt, cooldownMultiplier? }` (LC-2: multiplier absent on legacy entries — every reader defaults it with `|| 1`).
- `_circuitMutex` (line 157) — single `Mutex` serializing every breaker mutation (BG-2, BG-14).
- `navigationHooks`, `autoScaler` (lines 59-60) — eager DI singletons.
- `_getSystemMonitor()` (lines 71-73) — lazy getter; SystemMonitor moved from eager to lazy (LC-1, ATP 2026-07-17).
- `currentUserAgentIndex` (line 596) — rotating index for the legacy sync header helper.

### Singletons / classes
No classes are declared. The module is a flat collection of pure helpers + one orchestrator (`scrapeEmailForBusiness`). It interacts with three external singletons through DI:
- **SessionPool** (lazy, via `_getPool()` — throws if not yet registered).
- **Statistics** (lazy, via `_getStats()` — falls back to `getStatistics({logIntervalSecs:120})` if container miss).
- **NavigationHooks / AutoScaler / SystemMonitor** (eager — no storage-restore semantics, safe at module load).
- `container.register('navigationHooks', …)` and `container.register('robotsCompliance', …)` happen at module load (lines 70-75) if not already present.

## Public surface
Named exports:
- `prioritizePages` (line 470)
- `isValidScrapableUrl` (line 603)
- `generatePageUrls` (line 862)
- `normalizeEmail` (line 900)
- `getRotatingHeaders` (line 912) — deprecated
- `getSessionHeaders` (line 935)
- `isCloudflareChallenge` (line 951)
- `fetchWebsiteHTML` (line 1024)
- `parseHTMLInOffscreen` (line 1263)
- `scrapeEmailForBusiness` (line 1325) — **the primary entry point** for the job dispatcher
- `isCircuitOpen` (line 240)
- `getCircuitRetryAfterMs` (S8, 2026-08-18) — residual breaker cooldown as retry-delay hint
- `ROBOTS_TXT_DISALLOWED` / `ROBOTS_DISALLOWED_MARKER` (R4 / M14-bis, 2026-08-18) — SSOT for the robots gate's per-page error message and the lowercase honesty marker (`robots_disallowed`) stamped on the business row for a robots-blocked, email-less outcome
- Stats helpers: `getCrawlerStats`, `getCompactStats`, `getSessionStats`, `startStatistics`, `stopStatistics`, `resetStatistics` (lines 1952-1991)
- State helpers: `persistState`, `restoreState` (lines 1997-2009)

Default export (lines 2011-2034) re-exports the above plus internal `recordCircuitSuccess` / `recordCircuitFailure` (HIGH-003 — kept exported for tests/external consumers; since the §3.D.3 cycle break `TabScraperFallback` receives them via `setCircuitHooks` injection, wired at module-eval time right after the imports).

## Functions / class methods

### `_getPool()` — line 85
- **Visibility:** private (underscore-prefixed, not exported).
- **Async:** no.
- **Params:** none.
- **Returns:** `SessionPool` instance from `container.get('sessionPool')`.
- **Side effects:** none.
- **Calls:** `container.has`, `container.get`.
- **Called by:** every function that needs SessionPool — `getSessionHeaders`, `fetchWebsiteHTML`, `getSessionStats`, `persistState`, `restoreState`.
- **Throws:** `Error('[EmailScraper] SessionPool not yet initialized…')` if `index.js initialize()` has not registered the pool — explicit guard against the B4-1 regression.
- **Notes:** B4-1 P0 fix — prevents accidental creation of a pool without `restoreFromStorage:true`.

### `_getStats()` — line 101
- **Visibility:** private.
- **Async:** no.
- **Returns:** Statistics singleton (from container if registered, else lazy-create with 120 s log interval).
- **Notes:** Tolerates early-init race where Statistics is not yet registered (downstream consumers accept this).

### `_evictStaleCircuitEntries(map)` — line 180
- **Visibility:** private, pure.
- **Async:** no.
- **Params:** `map: Record<string, breakerState>`.
- **Returns:** `{cleaned: Record<string, breakerState>, evicted: number}`.
- **Side effects:** none — caller persists.
- **Calls:** `Date.now`, `Object.entries`.
- **Called by:** `recordCircuitFailure` (evict-on-write, B4-2 + B4-3 — replaces the removed periodic `setInterval`).
- **Notes:** Drops entries whose `openedAt`/`updatedAt` is older than `CIRCUIT_BREAKER_MAX_AGE_MS` (1 h).

### `getCooldownForError(errorType)` — line 203
- **Visibility:** private.
- **Async:** no.
- **Params:** `errorType: string | number | null`.
- **Returns:** `number` (ms).
- **Calls:** `String(errorType).toUpperCase()`.
- **Called by:** `isCircuitOpen`, `recordCircuitFailure`.
- **Notes:** LIB-11 fix — defensive `String()` coercion against numeric error codes (`429`). Substring matching on uppercase tag (`CLOUDFLARE`, `CAPTCHA`, `429`, `403`, `503`, `TIMEOUT`, `EMPTY`, `CONNECTION`/`NETWORK`). Mirrors `lib/CircuitBreaker.js`.

### `isCircuitOpen(domain)` — line 240
- **Visibility:** **exported**.
- **Async:** yes.
- **Params:** `domain: string`.
- **Returns:** `Promise<boolean>` — `true` means skip (circuit open or half-open budget exhausted).
- **Side effects:** **may mutate persisted state** — transitions OPEN → HALF_OPEN when cooldown elapses, increments `halfOpenAttempts`, writes back to `chrome.storage.session`.
- **Calls:** `_circuitMutex.runExclusive`, `_circuitBreakerState.get/set`, `getCooldownForError`, `logger.info`.
- **Called by:** `scrapeEmailForBusiness` (line 1346) before any network call; also injected into `TabScraperFallback` via `setCircuitHooks` (HIGH-003, §3.D.3 cycle break).
- **Throws:** propagates storage I/O errors.
- **Notes:** BG-14 fix — the entire read-modify-write is wrapped in `_circuitMutex.runExclusive`. Pre-fix N callers in half-open all read `halfOpenAttempts=0`, all incremented to 1, all wrote back — the budget of 2 was silently bypassed and N concurrent probes hit the domain, usually triggering immediate re-block. The mutex-serialized protocol now strictly admits ≤ `CIRCUIT_HALF_OPEN_ATTEMPTS` probes.

### `getCircuitRetryAfterMs(domain)` — NEW S8 (2026-08-18)
- **Visibility:** **exported**.
- **Async:** yes. **Read-only** (no mutex — no read-modify-write).
- **Returns:** `Promise<number>` — the breaker's residual cooldown for `domain` (adaptive band × LC-2 `cooldownMultiplier`) plus a 2s buffer, clamped to `[15s, 10min]`. Floor covers "state vanished / half-open budget exhausted" (residual ≤ 0 → poll again soon); the 10-min cap bounds LC-2-escalated cooldowns (up to 16× → hours) so a JobQueue attempt never waits longer — the S7 ledger makes even that wait eviction-safe.
- **Called by:** the `scrapeEmailForBusiness` circuit gate, to stamp `retryAfterMs` on the thrown `CIRCUIT_OPEN` error.

### `recordCircuitSuccess(domain)` — line 296
- **Visibility:** private to module, **re-exported** via default export (HIGH-003).
- **Async:** yes.
- **Params:** `domain: string`.
- **Returns:** `Promise<void>`.
- **Side effects:** mutates `_circuitBreakerState`. In half-open → deletes entry (circuit closes). Otherwise decrements `failures` (clamped ≥ 0); deletes entry when count hits 0.
- **Calls:** `_circuitMutex.runExclusive`, `_circuitBreakerState.get/set`.
- **Called by:** `scrapeEmailForBusiness` on success paths (early-exit on speculative win line 1478, post-loop success line 1919, healthy-empty line 1928).
- **Notes:** BG-2 fix — same mutex protocol as `isCircuitOpen` / `recordCircuitFailure`.

### `recordCircuitFailure(domain, errorType='DEFAULT')` — line 331
- **Visibility:** private to module, **re-exported** (HIGH-003).
- **Async:** yes.
- **Side effects:** mutates `_circuitBreakerState`. Failure in half-open → re-opens at `failures=CIRCUIT_OPEN_THRESHOLD` with fresh `openedAt`. Otherwise increments `failures`; at exactly `CIRCUIT_OPEN_THRESHOLD` logs the new cooldown (chosen by `getCooldownForError(errorType)`). Also opportunistically evicts stale entries via `_evictStaleCircuitEntries`.
- **Called by:** `fetchWebsiteHTML` on hook-block (line 1127), Cloudflare-detected (line 1151), classified blocking errors (line 1223); and by `scrapeEmailForBusiness` post-loop when `lastError` is set (line 1925).
- **Notes:** BG-2 fix; B4-2 fix (persistence); B4-3 fix (removed periodic `setInterval` in favor of evict-on-write).

### `getPagePriority(url)` — line 417
- **Visibility:** private.
- **Returns:** number 0-3.
- **Side effects:** none — pure URL classification via path-substring match against `PAGE_PRIORITY` patterns.
- **Throws:** never; URL parse failures yield priority 3.

### `getPageTypeLabel(priority)` — line 452
- Pure label switch for log output.

### `prioritizePages(homepageUrl, sitemapPages, guessedPages, maxPages=5)` — line 470
- **Visibility:** **exported**.
- **Async:** no.
- **Returns:** `string[]` — deduplicated URLs ordered by `getPagePriority` then sitemap-over-guessed tiebreak.
- **Calls:** `isValidScrapableUrl`, `getPagePriority`, `getPageTypeLabel`, `logger.info`.
- **Called by:** `scrapeEmailForBusiness` (line 1527).
- **Notes:** BGW-M1 fix — logs both raw and valid sitemap counts to disambiguate filter losses. If sitemap returned any valid pages, **guessed pages are discarded** (eliminates 404 noise).

### `isHighConfidenceEmail(email, businessDomain)` — line 547
- **Visibility:** private.
- **Returns:** `boolean`.
- **Calls:** `URL`, `Array.some`.
- **Called by:** `scrapeEmailForBusiness` for early-exit decisions (lines 1448, 1667).
- **Notes:** High confidence if local-part starts with `info|contact|hello|ciao|hola|mail|email|enquiries|enquiry|booking|prenotazioni|reservations|support|help|service`, OR email domain matches business domain root token.

### `toHttpsUrl(url)` — line 604 (MAN-01 follow-through, 2026-06-10)
- **Visibility:** **exported**.
- **Returns:** `url` with a leading `http://` rewritten to `https://` (`^`-anchored, case-insensitive); unchanged for https / no-scheme / null / non-string input.
- **Called by:** `scrapeEmailForBusiness` at its entry, to coerce `business.website` before any fetch/navigation.
- **Why:** MAN-01 removed the `http://*` host-permission wildcard. `isValidScrapableUrl` only applied the "Force HTTPS" rewrite to a throwaway validation copy, so the real fetch used the verbatim `http://` URL — which Chrome now blocks. This helper makes the stated intent real at the point of use (covers homepage fetch, generated page URLs, sitemap discovery, tab fallback) and normalizes the persisted record to https.

### `isValidScrapableUrl(url)` — line ~626
- **Visibility:** **exported**.
- **Side effects:** none (P1-1 forces `https://` on output but only locally; the ACTUAL coercion now happens via `toHttpsUrl` at the `scrapeEmailForBusiness` entry — MAN-01 follow-through).
- **Notes:** Blocks social media + marketplace + link-shortener hostnames; requires `.` in hostname; requires `http(s)` protocol; rejects bare-fragment URLs.

### `detectLanguageFromHostname(hostname)` — line 802
- **Visibility:** private.
- **Returns:** ISO language code.
- **Algorithm:** (1) subdomain prefix check (`it.`, `de.`, …); (2) `.ch` → multi-language disambiguation (defaults to `de`); (3) generic-TLD → keyword scan against `HOSTNAME_LANGUAGE_HINTS`, default `en`; (4) ccTLD → `TLD_LANGUAGE_MAP`; (5) fallback `en`.
- **Notes:** C5 fix — prevents an Italian site from being probed with `/kontakt`.

### `generatePageUrls(baseUrl)` — line 862
- **Visibility:** **exported**.
- **Returns:** `string[]` (≤ 5 URLs).
- **Calls:** `detectLanguageFromHostname`, `isValidScrapableUrl`.
- **Called by:** `scrapeEmailForBusiness` (line 1523).

### `normalizeEmail(email)` — line 900
- **Visibility:** **exported**.
- **Returns:** lowercase trimmed string, or `''` for invalid input. PHASE 3 FIX #27.

### `getRotatingHeaders()` — line 912
- **Visibility:** **exported, deprecated.**
- **Returns:** sync headers object using `USER_AGENTS[currentUserAgentIndex]` (incremented modulo length).
- **Notes:** Kept for back-compat; prefer `getSessionHeaders` which fuses a coherent fingerprint via the SessionPool.

### `getSessionHeaders()` — line 935
- **Visibility:** **exported**.
- **Async:** yes.
- **Returns:** `Promise<{headers, sessionId}>`.
- **Calls:** `_getPool().getSession()`.
- **Notes:** R12 — robots.txt probe and page fetch share one identity (single call site in `fetchWebsiteHTML`).

### `isCloudflareChallenge(html)` — line 951
- **Visibility:** **exported**.
- **Returns:** `boolean`.
- **Algorithm:** Requires ≥ 2 matches from a 27-entry indicator list AND HTML size < 50 KB AND no substantial article/main/content structure. P1-002 fix — single-indicator pages (e.g. footer "Ray ID:") no longer false-trigger. BUG-010 fix — added Turnstile, hCaptcha, managed-challenge, DDoS-Guard, `__cf_bm` references.
- **Called by:** `fetchWebsiteHTML` (line 1145, backup), `scrapeEmailForBusiness` (lines 1410, 1608 — homepage + per-page checks before parse).

### `fetchWebsiteHTML(url, pageContext=null)` — line 1024
- **Visibility:** **exported**.
- **Async:** yes.
- **Returns:** `Promise<string>` — raw HTML body.
- **Side effects:**
  - Robots.txt gate via `robotsCompliance.isAllowed` (M8-MISS2 + R12 — same UA as page fetch).
  - `AbortController` with `FETCH_TIMEOUT` (default 8 s) — abort reason is a named `AbortError` `DOMException` (OBS-1 preserves `error.name === 'AbortError'`).
  - Runs `navigationHooks.executePreHooks` → may skip / mutate URL / mutate headers.
  - Calls `_getPool().handleStatusCode(sessionId, status, domain)` — retires session on configured codes.
  - Runs `navigationHooks.executePostHooks` → may flag `block` (→ `markBad` + `recordCircuitFailure(domain, postResult.blockReason)`) or `retry` (throws `HOOK_RETRY_${delay}`). **BUG-5 Step 1 (PR #71, commit `b2ef063`, 2026-05-27):** errorType now propagated from `postResult.blockReason` (line 1127) so the adaptive cooldown table picks the correct band (e.g. CLOUDFLARE_PROTECTED → 5min cooldown vs DEFAULT 3min).
  - Backup `isCloudflareChallenge` check (line 1146-1151) → `markBad` + `recordCircuitFailure(domain, 'CLOUDFLARE_PROTECTED')` + `throw 'CLOUDFLARE_PROTECTED'`. **BUG-5 Step 1:** errorType hard-coded `'CLOUDFLARE_PROTECTED'` at line 1151 (same constant used by `error:` stats at line 1157 and `throw` at line 1159).
  - Empty-HTML check (`<100` chars) → `markBad` + throw `EMPTY_HTML:…`.
  - Success path: `_getPool().markGood`, `_getStats().recordRequest({success:true,…})`, `autoScaler.recordResult(true,…)`.
  - Error path: classifies (`isNotFoundError`, `isBlockingError`), `markBad` (unless 404 — P1-001), `recordCircuitFailure(domain)` for blocking errors (P1-002, line 1223) **— DEBT-2 (Step 2 deferred):** still passes single-arg → falls back to DEFAULT 3min. Step 2 will add `classifyErrorForCircuit(errorMsg)` helper to propagate the band for HTTP_429/HTTP_403/HTTP_503/TIMEOUT/EMPTY_HTML/CONNECTION_ERROR (require feature flag rollout per RCA). Records request to Statistics, AutoScaler only counts true system failures (excludes blocking + 404 + `session retired`).
- **Calls:** `getSessionHeaders`, `robotsCompliance.isAllowed`, `navigationHooks.executePreHooks/executePostHooks/executeErrorHooks`, `fetch`, `_getPool().handleStatusCode/markBad/markGood`, `_getStats().recordRequest`, `autoScaler.recordResult`, `isCloudflareChallenge`, `recordCircuitFailure`.
- **Called by:** `scrapeEmailForBusiness` (homepage at line 1390, per-page at line 1587).
- **Throws:** `ROBOTS_TXT_DISALLOWED`, `HOOK_SKIP_REQUESTED`, `HOOK_RETRY_${ms}`, `Session retired due to …`, `HTTP ${status}: …`, `CLOUDFLARE_PROTECTED`, `EMPTY_HTML: …`, `Timeout after ${ms}ms` (re-mapped from `AbortError`), or pass-through.

### `parseHTMLInOffscreen(html, url, parseHTMLDirect)` — line 1263
- **Visibility:** **exported**.
- **Async:** yes.
- **Returns:** `Promise<{emails, socialLinks, contactLinks?, title?}>`.
- **Side effects:** ensures offscreen doc via `setupOffscreenDocument` (HIGH FIX #5); on setup failure or invalid offscreen response, falls through to the injected `parseHTMLDirect`.
- **Notes:** B4-5 fix — explicit `clearTimeout(parseTimeoutId)` in `finally` so success path doesn't leak the 10 s race timer (previously ~2 MB peak on 200+ concurrent parses).
- **Throws:** never — all failures degrade to direct parse.

### `scrapeEmailForBusiness(business, currentBusinessName, parseHTMLInOffscreenWrapper)` — line 1325
- **Visibility:** **exported, primary entry point.**
- **Async:** yes.
- **Params:**
  - `business: {googleMapsUrl, title, website, phone?, email?, priority?}`.
  - `currentBusinessName: string` — unused for the assignment HIGH-001 noted (strings pass by value).
  - `parseHTMLInOffscreenWrapper: (html,url) => Promise<{emails, socialLinks, contactLinks?, italianTaxCodes?}>` — injected parser (typically `parseHTMLInOffscreen` bound with the direct parser).
- **Returns:** `Promise<{emails:string[], socialLinks:Object, italianTaxCodes:{partitaIva,codiceFiscale}, successfulPage:string|null, duration:number, speculativeWin?:boolean}>`. BUG-3: `socialLinks` is now always a SPARSE map (only found platforms, no null keys) — `mergeSocialLinks` normalizes every capture. **S8 (2026-08-18):** the `{skipped:true, skipReason:'circuit_open'}` return shape is GONE — the circuit gate now throws (see Throws).
- **Side effects:** the full pipeline — multiple `fetchWebsiteHTML` calls, breaker updates, `updateBusinessMerge` DB writes (cloudflare path ~line 1893, speculative-win path ~line 1580, terminal path ~line 2017 — all atomic merges post-BUG-4), Tab fallback launch.
- **Calls (high-level):** `isCircuitOpen`, `fetchWebsiteHTML`, `sitemapDiscovery.discover`, `parseHTMLInOffscreenWrapper`, `isHighConfidenceEmail`, `normalizeEmail`, `isCloudflareChallenge`, `generatePageUrls`, `prioritizePages`, internal `quickHash`, `scrapeWithTab`, `shouldRetryWithTab`, `buildBusinessUpdates`, `updateBusinessMerge`, `recordCircuitSuccess`, `recordCircuitFailure`, `_getStats()` (`recordEmail`, `recordRequest`, `recordBusinessProcessed`, `getStats`, `logProgress`).
- **Called by:** the background scrape orchestrator (job queue dispatcher in `background/index.js`).
- **Throws:** **S8 (2026-08-18):** a retry-eligible `CIRCUIT_OPEN` error (`circuitOpen:true`, `retryAfterMs` = residual breaker cooldown via `getCircuitRetryAfterMs`) when the domain circuit is open at entry. Every OTHER error is still captured into `lastError` and saved as `scrapeError` in the DB record (no re-throw).
- **Notes:**
  - **Circuit-breaker gate** at line ~1467 — **S8 FIX (2026-08-18):** pre-fix it short-circuited to `{skipped:true, skipReason:'circuit_open'}` before any I/O, which `JobQueue._executeJob` counted as SUCCESS — nothing saved on the row, job completed, business silently never enriched again in the run (ATOMIC_DATAFLOW_MAP §3 S8). Now it THROWS `CIRCUIT_OPEN` (retry-eligible; `retryAfterMs` ≥ residual cooldown so the retry lands in the half-open window instead of burning attempts on a closed gate). The gate deliberately does NOT `recordCircuitFailure` (no breaker self-feeding; pinned by test). Skip-reason taxonomy documented at the gate: transient-masked = `circuit_open` (retry); permanent-legitimate = `skipped_invalid_url` (BUG-7, marked pre-enqueue), `cloudflare_protected` (saved with marker), business-deleted (factory returns null), tab-fallback-only circuit skip (internal — main result still saved). Test: `tests/run-s8-circuit-open-retry-node.mjs`.
  - **P0 speculative prefetch** (lines 1390-1398) — homepage `fetch` and `sitemapDiscovery.discover` race in parallel; homepage parsed while sitemap resolves; high-confidence email triggers an immediate `buildBusinessUpdates`-built DB save (lines 1574-1579) + `recordCircuitSuccess` + early return. **PIVA-01:** this speculative save goes through `buildBusinessUpdates` (was an inline `updates` object that unconditionally wrote `partitaIva`/`codiceFiscale`/`social`), so it omits empty P.IVA/C.F./social and never clobbers prior enrichment. **BUG-3:** it also passes `existingSocial: business.social` so found socials merge per-key with the snapshot's instead of replacing the whole object.
  - **Content-hash duplicate detection** (`quickHash`, lines 1549-1571 nested function) — extracts `<main>`/`<article>`/`<div class=content>` content if substantial, hashes a 2 KB sample (head + tail); 2 consecutive matches = SPA detected, traversal aborts.
  - **Sentry-gate (lines 1751-1757)** — if page 1 (the homepage) is blocked by `shouldRetryWithTab` + CAPTCHA/blocking/403, abort HTTP traversal immediately and fall through to Tab fallback.
  - **Tab fallback (lines 1922-1981)** — triggered for ANY case with 0 emails found (JS-PROTECTED EMAIL FIX) — not just blocking errors. Merges emails / social / tax codes from `scrapeWithTab` result; **BUG-3:** the social merge is `mergeSocialLinks(socialLinks, tabResult.socialLinks)` (line 1957) — the old raw spread `{...socialLinks, ...tabResult.socialLinks}` let null keys from the tab result overwrite values found via fetch.
  - **Social capture (BUG-3, 2026-07-07)** — all three capture sites use the null-safe accumulator `mergeSocialLinks` from `lib/businessUpdates.js`: homepage (line 1539, was a plain assignment that seeded the parser's null-filled 6-key object), page loop (line 1744, was gated by `Object.keys(socialLinks).length === 0` — vacuously false after the homepage null-filled assignment, so later-page socials were dropped; now found values accumulate across pages), tab fallback (line 1957). The redundant plain overwrite inside the email-found branch (old `socialLinks = result.socialLinks`) was removed — it let an email-bearing page with no socials clobber socials found on earlier pages.
  - **Terminal persistence (~lines 1998-2040)** — single `updateBusinessMerge(business.googleMapsUrl, updates, business)` at end (BUG-4: was a `updateBusiness` full put of `{...business, ...updates}`). The `updates` object is built by `buildBusinessUpdates({emailList, socialLinks, italianTaxCodes, scrapedFrom: successfulPage, lastError, existingSocial: business.social})`: it merges `email`, `emailScraped:true`, `scrapedAt`, `scrapedFrom`, and includes `partitaIva`/`codiceFiscale`/`social` **only when found this run** (so an empty/failed re-scrape can't erase prior values — the sparse patch composes with the atomic merge), merging found socials per-key with `existingSocial` (BUG-3), and sets `scrapeError` when no email was found this run. **PIVA-01:** the old inline `if (allEmails.size===0 && lastError) updates.scrapeError=…` block was removed — that logic now lives inside the helper. Then breaker bookkeeping: success → `recordCircuitSuccess`; failure → `recordCircuitFailure` (or `recordCircuitSuccess` for "healthy site with no emails" — CRIT-002).
  - **Cloudflare path (lines 1773-1796)** — on `CLOUDFLARE_PROTECTED` (AUDIT FIX #9), saves a `cloudflare_protected` marker (`email:''`, `emailScraped:true`, `scrapedAt`, `scrapedFrom`, `scrapeError`) and returns cleanly. **PIVA-01:** this branch no longer writes `social: {}` (nor the P.IVA/C.F. keys), so a Cloudflare hit on a re-scrape preserves enrichment from a previous run instead of wiping it.
  - **Italian B2B** — P.IVA/C.F. captured before any `break` to survive early exits (note at lines 1716-1718; CRIT-001 also surfaces them in the return value).
  - **Robots outcome (R4 / M14-bis, 2026-08-18)** — `ROBOTS_TXT_DISALLOWED` is thrown by the robots gate in `fetchWebsiteHTML` BEFORE its try block, so it never reaches the fetch catch (no markBad / circuit / AutoScaler accounting — the original M14 "counted as system-failure" finding was REFUTED by this layout). End-to-end it lands: (a) per-page → swallowed into `lastError` by the page-loop catch; (b) homepage → the speculative-prefetch `.catch` now SEEDS `lastError` with it (pre-fix it vanished via `return null`; with an empty page loop — e.g. sitemap proposing only the homepage — the row was saved with NO marker → export lied `no_email` and the breaker recorded success). At the terminal save, an email-less run whose final `lastError` is the robots error is stamped `scrapedFrom`/`scrapeError = 'robots_disallowed'` (honesty convention, like `cloudflare_protected`/`circuit_open`/`skipped_invalid_url`) → export `scrape_failed`; the domain breaker stays NEUTRAL (neither failure — no policy→breaker self-feeding — nor success-reset). Taxonomy: PERMANENT-LEGITIMATE (job completes non-throw; retrying a policy is futile). The tab fallback still runs and does NOT consult robots (product decision #13, forensic 2026-06-10 — deliberately not pinned). **R5-2 FIX (2026-08-19, residuo R4):** the robots marker claims "policy prevented fetching" — when at least one policy-ALLOWED page WAS fetched cleanly (flag `anyPageFetchedClean`, set on homepage-prefetch success and on every page-loop fetch success), a robots-typed final `lastError` is cleared before the terminal accounting, so an email-less partial-disallow row is honestly `no_email` instead of `robots_disallowed`/`scrape_failed`. Order-independent (flag, not loop position); ONLY the robots error is cleared — other lastErrors (404/timeout/Cloudflare) keep pre-existing semantics. Test: `tests/run-r4-robots-outcome-node.mjs` (Test 4).

### `getCrawlerStats()` — line 1952
- Exported, sync. Returns `_getStats().getStats()`.

### `getCompactStats()` — line 1960
- Exported, sync. Returns `_getStats().getCompactStats()`.

### `getSessionStats()` — line 1968
- Exported, sync. Returns `_getPool().getStats()`.

### `startStatistics()` / `stopStatistics()` / `resetStatistics()` — lines 1975-1991
- Exported, sync. Thin wrappers over `_getStats()`.

### `persistState()` — line 1997
- Exported, async. `await _getPool().persist()` then log.

### `restoreState()` — line 2006
- Exported, async. `await _getPool().restore()` then log.

## Sub-systems

### Circuit breaker integration
Three primary operations on the `_circuitBreakerState` table (keyed by hostname):

1. **`isCircuitOpen(domain)`** — read-side gate. Inside the mutex it reads state; if absent, returns `false`. If `elapsed >= cooldownMs` it flips the entry to half-open (lazily — on first probe past the cooldown). Allows up to `CIRCUIT_HALF_OPEN_ATTEMPTS` probes, then blocks. If cooldown has not elapsed, returns `(failures >= CIRCUIT_OPEN_THRESHOLD)`.
2. **`recordCircuitFailure(domain, errorType)`** — write-side, increments failures. On the threshold-crossing failure, stamps `openedAt = now` and logs the adaptive cooldown. A failure while `halfOpen=true` re-opens immediately at the threshold **and escalates `cooldownMultiplier = min(m*2, 16)`** (LC-2, ATP 2026-07-17 — mirrors `lib/CircuitBreaker.js:436`); `isCircuitOpen` multiplies the adaptive base cooldown by it, so a persistently blocked site is re-probed at 2×/4×/…/16× cadence instead of a fixed one.
3. **`recordCircuitSuccess(domain)`** — write-side, decrements failures (clamped); deletes entry once it reaches 0 (or immediately if closing from half-open) — deleting the entry also resets `cooldownMultiplier` (LC-2 recovery). Both record functions are now `export async function` declarations (test seam for `tests/run-atp-medium-lc2-lc3-node.mjs`; hoisting unchanged, top-level `setCircuitHooks` wiring safe).

### Half-open transitions (Mutex BG-14)
- All three functions wrap their `get → mutate → set` in `_circuitMutex.runExclusive` — a single module-scope mutex.
- Without the mutex (pre-BG-14, pre-BG-2): N concurrent workers from AutoScaler with the same domain in half-open all read `halfOpenAttempts=0`, all increment locally to 1, all `set` back — the 2-probe budget collapses to "every worker gets a fresh probe ticket," the protected site is hit with N requests, and the breaker silently misfires.
- **Protocol now:** every state read **and** every dependent write happen atomically within one critical section. `isCircuitOpen` only releases the mutex once the half-open counter is durably persisted.
- **Trade-off acknowledged in code (line 152-156):** workers on **different** domains are also serialized, but the breaker functions only fire on completion/error paths (not the hot fetch loop), so the throughput cost is negligible.

### Cooldown adaptation
- Driven by `getCooldownForError(state.lastError)` — uppercase substring match.
- The `errorType` argument to `recordCircuitFailure` is the classification produced by the caller — e.g. `fetchWebsiteHTML` passes `'CLOUDFLARE_PROTECTED'` from the Cloudflare detector, the literal `error.message` (for the generic blocking branch line 1223, the substring tests against `'captcha' / 'cloudflare' / 'cf-' / 'http 403' / 'http 429'` set `isBlockingError=true` and `recordCircuitFailure(domain)` is called **without** a tag — defaulting to `DEFAULT` 3 min). This is somewhat under-tuned: classified 429 / 403 / Cloudflare blocks from `fetchWebsiteHTML` get the generic 3 min default, **not** their adaptive band — only hook-block (line 1127) and explicit-Cloudflare (line 1151) paths feed an error type into the call, and even there the `errorType` argument is omitted at the call site (defaults to `DEFAULT`). The fine-grained bands therefore activate only on direct callers that pass a tag (none in this file actually do — left as a future tightening).
- **JSPB escape feedback:** this file does **not** parse JSPB rate-limit envelopes. Server-side rate-limit signals reach the breaker only via HTTP status codes filtered through `SessionPool.handleStatusCode` and the navigation-hook block flow.

### SessionPool acquisition (B4-1 lazy DI)
- Resolved lazily on every call via `_getPool()` (line 85) → `container.get('sessionPool')`.
- `index.js initialize()` is the sole site allowed to call `initializeSessionPool({restoreFromStorage:true, …})` and `container.register('sessionPool', …)`.
- Calling `_getPool()` before that **throws** — fail-fast guarantee against the pre-fix regression where this module's module-load `getSessionPool({…})` raced ahead of init, producing a pool without `restoreFromStorage` and a fresh 0-session state on every SW wake.
- Resolution is synchronous (`container.get` is sync), non-blocking — there is no `await` on the container itself.

### Offscreen vs TabScraperFallback routing
- **Offscreen** is the default parsing path (`parseHTMLInOffscreen` → `chrome.runtime.sendMessage({target:'offscreen', action:'parse_html'})` with a 10 s race). On setup failure, offscreen error, invalid response, or timeout → falls through to the injected `parseHTMLDirect` synchronous fallback.
- **TabScraperFallback** routing (lines 1815-1870) is triggered when the static pipeline completes with `allEmails.size === 0`. Two trigger scenarios:
  - `blockingErrorOccurred=true` — a CAPTCHA/Cloudflare/403 was observed.
  - Static pipeline succeeded but found 0 emails — site likely uses JS obfuscation (`data-cfemail`, `eval()` deobfuscation, React/Vue-rendered content).
- The Sentry-gate (line 1751) short-circuits the page loop when page 1 is blocked, getting to Tab fallback faster.
- Tab fallback results are merged (emails / social / tax codes) into the same return record; `lastError` is cleared on Tab success. Social merge is null-safe via `mergeSocialLinks` (BUG-3).

## Persistence touch points (B4-2)
- `_circuitBreakerState` — `createSessionState('email_circuit_breaker.v1', {})` (line 142). Backed by `chrome.storage.session` via `lib/swState.js`. Schema version `v1`. Survives SW eviction.
- Stale-entry eviction is opportunistic on every `recordCircuitFailure` (line 337) — no orphan `setInterval` (B4-3).
- The breaker entry shape stored: `{ failures:number, openedAt:number, halfOpen:boolean, halfOpenAttempts:number, lastError:string|null, updatedAt:number }`.
- Business-level results are persisted via `updateBusinessMerge(business.googleMapsUrl, updates, business)` (lib/db.js): ~lines 1580 (speculative-win), 1893 (Cloudflare path), 2017 (terminal). The speculative-win and terminal `updates` objects are built by `buildBusinessUpdates` (`../lib/businessUpdates.js`, PIVA-01 + BUG-3) so empty P.IVA/C.F./social keys are omitted and found socials are merged per-key with the snapshot's `business.social` (`existingSocial` arg) — the atomic merge preserves fields absent from `updates` from the CURRENT record (not the snapshot), so omitted keys survive a failed re-scrape AND concurrent enrichment is not regressed (BUG-4). Statistics is persisted by `_getStats()` internals (out of scope for this file).

## Recent fixes referenced
- **R4 / M14-bis** (2026-08-18; consts near `_accountedFetchError`, homepage prefetch `.catch`, terminal save + breaker block in `scrapeEmailForBusiness`) — robots-disallow outcome made honest: homepage robots error no longer swallowed silently; email-less robots outcome stamped `robots_disallowed` (scrapedFrom + scrapeError) instead of raw `ROBOTS_TXT_DISALLOWED` + generic `failed`; breaker neutral for robots (pre-fix `recordCircuitFailure` DEFAULT band fed the breaker with a permanent policy outcome). M14 original (AutoScaler system-failure) refuted and pinned. Test: `tests/run-r4-robots-outcome-node.mjs`.
- **R5-2** (2026-08-19; `anyPageFetchedClean` flag in `scrapeEmailForBusiness` + clear-site above `isRobotsOutcome`) — partial-disallow mislabel closed: a clean policy-permitted page fetch falsifies the robots marker's claim, so the seeded robots `lastError` is cleared and the email-less row reads `no_email`. Test: `tests/run-r4-robots-outcome-node.mjs` (Test 4).
- **BUG-4** (2026-07-07; line 24 import, save sites ~1580 speculative / ~1893 cloudflare / ~2017 terminal) — full-put race with a stale snapshot closed. The three saves held the job-start snapshot and full-put `{...business, ...updates}` via `updateBusiness`, regressing any detail-fetch enrichment (placeId, coordinates, reviewCount, hoursRaw, claimStatus, reviewThemes…) that landed in the DB during the (seconds-to-minutes) scrape. All three now call `updateBusinessMerge(business.googleMapsUrl, updates, business)` — an atomic get+put in one readwrite tx that merges the sparse `updates` onto the CURRENT record. Composes with `buildBusinessUpdates` (BUG-3/PIVA-01 unaffected). Pinned by `tests/run-fullput-race-bug4-node.mjs`.
- **BUG-3** (2026-07-07; line 25 import, capture sites 1539/1744/1957, save sites 1574-1578/2010-2014) — social null-clobbering closed. The offscreen parser always returns a 6-key social object with `null` for unfound platforms; the plain assignments/raw spread at the capture sites propagated those nulls (and let a later page wipe socials found earlier in the same job), and `buildBusinessUpdates`' key-count guard then wrote the null-filled object over the stored social on every successful re-scrape (full put). Now: all captures go through `mergeSocialLinks` (null-safe, accumulates found values across pages — the page-loop `length === 0` gate and the redundant overwrite in the email-found branch are gone), and both save sites pass `existingSocial: business.social` so `buildBusinessUpdates` emits `social` only when found and merged per-key with the snapshot. Pinned by `tests/run-business-updates-social-bug3-node.mjs`.
- **PIVA-01** (2026-06-09; line 25 import, speculative save, Cloudflare branch, terminal save — line refs updated by BUG-3, see above) — `scrapeEmailForBusiness` now imports `buildBusinessUpdates` from `lib/businessUpdates.js` and uses it at BOTH save sites (speculative high-confidence early-exit and final save), replacing inline `updates` objects that unconditionally wrote `partitaIva: …||null` / `codiceFiscale: …||null` / `social: socialLinks` (which clobbered prior enrichment on a failed re-scrape, since `updateBusiness` is a full put). The inline `if (allEmails.size===0 && lastError) updates.scrapeError=…` block was removed — that logic now lives in the helper. The `CLOUDFLARE_PROTECTED` branch no longer writes `social: {}`, preserving existing social on a re-scrape.
- **BG-2** (lines 144-157, 297, 332) — `_circuitMutex` introduced; serialized `get → mutate → set` in `recordCircuitFailure` / `recordCircuitSuccess`.
- **BG-14** (lines 241-249) — extended the same mutex to `isCircuitOpen` so half-open transitions and `halfOpenAttempts` increments are atomic.
- **B4-1** (lines 39-94, 100-108, 936, 1093, 1124, 1148, 1167, 1178, 1216, 1969, 1976, 1983, 1990, 1998, 2007) — lazy DI resolution of SessionPool/Statistics via `_getPool()` / `_getStats()`; module-load eager init removed.
- **B4-2** (lines 121-131, 142) — breaker state migrated from in-memory `Map` to `chrome.storage.session` via `createSessionState`, eviction-safe across SW wake.
- **B4-3** — periodic `setInterval` cleanup removed; replaced with evict-on-write inside `recordCircuitFailure` (line 337).
- **B4-5** (lines 1272-1307) — explicit `clearTimeout` on the offscreen-parse race timer to stop the 10 s closure leak.
- **LIB-11** (line 209) — `String(errorType)` coercion in `getCooldownForError` to tolerate numeric error codes.
- **OBS-1** (lines 1030-1036) — explicit `AbortError` reason on fetch timeout, preserves `error.name === 'AbortError'` for downstream classification.
- **P1-001** (lines 1213-1219) — skip `markBad` on 404 (page-not-found is not a block).
- **P1-002** (lines 994, 1126-1127, 1150-1151, 1204-1205, 1221-1223) — require ≥ 2 Cloudflare indicators; record breaker failures on hook-blocks and Cloudflare detections.
- **HIGH-001** (line 1328) — removed dead `currentBusinessName` reassignment.
- **HIGH-002** (lines 1548-1571) — hash main content only (skip dynamic header/footer noise).
- **HIGH-003** (lines 2031-2033) — export `isCircuitOpen` / `recordCircuitSuccess` / `recordCircuitFailure` for `TabScraperFallback`.
- **HIGH FIX #5** (lines 1264-1270) — `setupOffscreenDocument` guarded before message dispatch.
- **CRIT-001** (line 1938) — return `italianTaxCodes` in terminal payload.
- **CRIT-002** (lines 1922-1929) — record breaker outcome even when 0 emails found.
- **BGW-M1** (lines 480-490) — log VALID page count, not raw sitemap count.
- **C5** (lines 654-893) — European language detection system for contact-page guessing.
- **R3 / R12** (lines 1038-1050) — robots.txt probe shares User-Agent with page fetch; strictMode from CONFIG.
- **M8-MISS1/2** (lines 66-76, 1045-1050) — register `navigationHooks` + `robotsCompliance` in ServiceContainer for cross-module resolution.
- **M3-MISS1** (line 32) — removed unused context-pool imports.
- **BLOCK-M3** (lines 110-115) — `CONFIG.limits.*` constants instead of hardcoded magic numbers.
- **PATCH #7** (lines 617-628) — social-media + marketplace + shortener block list.
- **PHASE 3 FIX #27** (line 900) — `normalizeEmail`.
- **AUDIT FIX #9** (lines 1144-1160, 1768-1790) — graceful Cloudflare handling: persist a "cloudflare_protected" marker and return cleanly instead of throwing.
- **LOG-002** (lines 1162-1175) — `EMPTY_HTML` classification.
- **LOG-005** (lines 1728-1761) — clearer `[ERROR]` / `[NEXT PAGE]` log phrasing.
- **CRAWLEE PHASE 2.1 / 2.3** — navigation hooks pre/post/error (lines 1067-1196).
- **CRAWLEE PHASE 3.2** — `autoScaler.recordResult` (lines 1187, 1241).
- **Census §5.7 / §5.8 (2026-08-19)** — (a) rimosso il ramo Cloudflare-on-homepage in `scrapeEmailForBusiness` (irraggiungibile: `homepageHtml` proviene solo da `fetchWebsiteHTML`, il cui unico `return html` è preceduto dallo stesso guard `isCloudflareChallenge(html)` che THROWA il `CLOUDFLARE_PROTECTED` contabilizzato; se mai raggiunto, il throw raw avrebbe bypassato `_accountedFetchError` → doppio conteggio con banda DEFAULT); (b) rimossa la `export async function parseHTMLInOffscreen` duplicata (timeout 10s driftato vs 15s della copia viva locale a `background/index.js`; unico importer era un alias mai chiamato) + la entry nel default export + l'import ora orfano di `setupOffscreenDocument`. Il parsing offscreen entra in questo modulo SOLO via il parametro `parseHTMLInOffscreenWrapper`. Pin: `tests/run-census-dead-code-node.mjs`.

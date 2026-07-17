# background/TabScraperFallback.js (1334 LOC)

> **Role:** Crawlee-inspired JavaScript-rendering fallback for email scraping. When the fetch-based pipeline (`email-scraper-v2`) fails with Cloudflare / 403 / 503 / 429 / DNS / SSL / empty-HTML / CAPTCHA / timeout errors, this module opens a real Chrome **popup window** (200×200, unfocused, at 0,0), waits for the page to load, injects an in-page DOM extractor that pulls emails, social links, and Italian P.IVA / C.F. codes, and then closes the entire popup window atomically. It also owns an SW-eviction-safe persisted ledger of "our" tabs plus a `chrome.tabs.onRemoved` telemetry listener that classifies every close as OWNED_TAB_REMOVE / OWNED_WINDOW_REMOVE / EXTERNAL / UNTRACKED.
> **Hotspot:** 9 commits / 1334 LOC. **0 dedicated tests** despite being on the recovery path and despite owning four mutable in-memory mirrors plus a `chrome.storage.session` ledger.

## Module-level
### Imports (lines 25–30, 107)
- `CONFIG` from `../lib/config.js` — supplies `CONFIG.tabFallback.pagePriorities` (page-priority list) and `CONFIG.extraction.email.{pattern,blacklist}`.
- `logger, sleep` from `../lib/utils.js` — structured logging + Promise-based sleep.
- `getSessionPool` from `../lib/SessionPool.js` — imported but currently held only as `const sessionPool = getSessionPool()` (line 88); **never read** in the rest of the file (dead reference candidate).
- `getStatistics` from `../lib/Statistics.js` — used via lazy getter `_getStats()` (LC-4, ATP 2026-07-17; was eager, now lazy to avoid first-config-wins race).
- ~~`emailScraper` default-import~~ REMOVED (§3.D.3 cycle break, 2026-06-11): the HIGH-003 circuit functions now arrive via the injectable `_circuit` hooks (fail-open defaults) — `setCircuitHooks({isCircuitOpen, recordCircuitFailure})` is called by `email-scraper-v2` (this module's only importer) at module-eval time. This was the only import cycle in the codebase; eslint `import/no-cycle` is now ERROR.
- `createSessionState` from `../lib/swState.js` (line 107) — builds the eviction-safe ledger.

### Constants
- **`TAB_CONFIG`** (lines 36–50) — timeouts + delays + limits:
  - `PAGE_LOAD_TIMEOUT = 10000` (P1-001: reduced from 15s)
  - `EXTRACTION_TIMEOUT = 5000` (declared, never read in file)
  - `TOTAL_TIMEOUT = 30000` (was 45s; race-gate for `scrapePromise`)
  - `BATCH_TIMEOUT = 300000` (declared, never read in file)
  - `PAGE_SETTLE_DELAY = 2000` (raised from 1500 for CAPTCHA avoidance)
  - `BETWEEN_PAGES_DELAY = 2000` (raised from 1000)
  - `MAX_PAGES_TO_TRY = 4` (reduced from 6)
  - `MAX_RETRIES_PER_PAGE = 1` (declared, never read in file)
- **`getPagePriorities()`** (line 54) — lazy CONFIG accessor (BLOCK-L2 centralization fix).
- **`RETRY_ELIGIBLE_ERRORS`** (lines 58–85) — 20-pattern array; classifier for `shouldRetryWithTab`. Includes M4-fix DNS/SSL/connection family + LOG-001 `empty_html` + FIX-MISSING `captcha`.
- **`_CORRELATION_WINDOW_MS = 5000`** (line 252) — onRemoved attribution window.
- **`_CORRELATION_GC_THRESHOLD_MS = 30000`** (line 253) — GC bound for recency maps.

### Module-level state (the dangerous part)
Five separate mirrors of "is this tab ours?" — the comment at lines 244–247 explicitly flags this as anti-pattern with a follow-up TODO to collapse into one `_tabRegistry`:

1. **`_activeTabsState`** (line 111) — `createSessionState('tab_fallback.active_tabs', [])`. Persisted Array (storage-friendly) in `chrome.storage.session`. Source of truth across SW eviction. **B5-4 P0 fix**: pre-fix this was an in-memory `Set<number>` that was wiped on eviction, leaving orphan tabs.
2. **`activeTabWindows: Map<number, number>`** (line 181) — `tabId → windowId` for popup-based cleanup. **B5-3 P0 fix**: lets `cleanupTab` close the whole popup window via `chrome.windows.remove` atomically without a `chrome.tabs.get` round-trip.
3. **`_activeTabsInMemory: Set<number>`** (line 228) — sync mirror of the persisted ledger, populated by `_trackActiveTab`/drained by `_untrackActiveTab`. Exists because the `onRemoved` listener runs synchronously and cannot await the persisted-ledger read. **OBS-2 fix**.
4. **`_recentOurRemoves: Map<tabId, ts>`** (line 230) and **`_recentOurWindowRemoves: Map<windowId, ts>`** (line 232) — our-initiated remove timestamps, used by the listener to classify a close as OWNED_*. 5s correlation window.
5. **`_recentlyOurTabIds: Map<tabId, ts>`** (line 249) and **`_recentlyOurWindowIds: Map<windowId, ts>`** (line 251) — identity-preserving shadow ledgers that retain "this WAS ours" for 30s after `_untrackActiveTab` removes the live entry. **OBS-2 follow-up fix**: pre-fix the listener checked `_activeTabsInMemory.has(tabId)` *after* `_untrackActiveTab` had already deleted, classifying everything as UNTRACKED — empirically confirmed 20 OUR_REMOVE pre-records but 0 classified log lines on 2026-05-17 19:15.

- **`_tabCloseTelemetry`** (lines 254–260) — `{ownedTabRemove, ownedWindowRemove, external, untracked, sinceTs}` counters; exposed via `getTabCloseTelemetry()` and via `globalThis.getTabCloseTelemetry` for SW DevTools.
- **`_telemetryInstalled: boolean`** (line 261) — closure-guard idempotency flag for `_installTabCloseTelemetry`.

## Class or function-based?
**Function-based, free-functions only.** No class. Module-level mutable state (8 mirrors), 14 functions (3 exported, 11 private), one IIFE-style module-load call to `_installTabCloseTelemetry()` at line 417. Default export at lines 1327–1333 re-exports the public API.

## Functions / methods

#### `_trackActiveTab(tabId)` — line 119
- Private, async, params `(tabId: number)`, returns `Promise<void>`.
- **Side-effects:** mutates `_activeTabsInMemory` (sync) and `_activeTabsState` (async chrome.storage.session). Idempotent: skips push when id already present.
- **Type guard:** `typeof tabId === 'number' && Number.isFinite(tabId)` (early return on bad input).
- **Called-by:** `createTab` (line 839).
- **Throws:** never — try/catch downgrades to `logger.debug`.

#### `_untrackActiveTab(tabId)` — line 141
- Private, async, params `(tabId: number)`, returns `Promise<void>`.
- **Side-effects:** removes from `_activeTabsInMemory` (sync) and from `_activeTabsState` (async filter-and-set).
- **Ordering caveat:** runs BEFORE `_recordOwnRemove`/`chrome.windows.remove` in `cleanupTab` (line 1168). This caused the OBS-2 follow-up bug because the listener could no longer see the tab in `_activeTabsInMemory`; fix added the `_recentlyOurTabIds` shadow map populated by `_recordOwnRemove`.
- **Called-by:** `cleanupTab` (line 1168).

#### `_getActiveTabs()` — line 162
- Private, async, returns `Promise<number[]>`. Reads persisted ledger, defensively filters to finite numbers, swallows errors → `[]`.
- **Called-by:** `_installTabCloseTelemetry` (line 318, initial cache populate), `forceCleanupAllTabs` (line 1308).

#### `_recordOwnRemove(target, source)` — line 272
- Private, sync, params `({tabId?: number, windowId?: number}, source: string)`.
- **Side-effects:** writes `Date.now()` into all four recency maps (`_recentOurRemoves`, `_recentOurWindowRemoves`, `_recentlyOurTabIds`, `_recentlyOurWindowIds`); GCs entries older than `_CORRELATION_GC_THRESHOLD_MS` (30s) in all four maps.
- **Logs:** `[TAB CLOSE TELEMETRY] OUR_REMOVE source=… tabId=… windowId=…` at debug level.
- **Called-by:** `createTab` (orphan cleanup, line 831), `cleanupTab` main path (line 1177), cleanupTab recovery (line 1207), cleanupTab tab-fallback (line 1217). **MUST** be called immediately before any `chrome.tabs.remove` or `chrome.windows.remove` in this module — listener correlation depends on it.

#### `_installTabCloseTelemetry()` — line 310
- Private, sync, no params. Idempotent via `_telemetryInstalled` closure guard.
- **Side-effects:** registers `chrome.tabs.onRemoved` listener; primes `_activeTabsInMemory` from persisted ledger (best-effort, race window at SW startup misclassifies as UNTRACKED — flagged as acceptable in comment).
- **Listener logic (lines 322–391):**
  1. `liveTracked = _activeTabsInMemory.has(tabId)`
  2. `recentlyTrackedTab = (_recentlyOurTabIds.get(tabId)` within 30s)
  3. `recentlyTrackedWindow = (_recentlyOurWindowIds.get(removeInfo.windowId)` within 30s)
  4. `tracked = liveTracked || recentlyTrackedTab || recentlyTrackedWindow`. If not tracked → `_tabCloseTelemetry.untracked++` and return.
  5. Classify: `ourTabRemove` (5s match on `_recentOurRemoves`) → `OWNED_TAB_REMOVE`; else `ourWinRemove` (5s match on `_recentOurWindowRemoves`) → `OWNED_WINDOW_REMOVE`; else → `EXTERNAL` (smoking-gun for Chrome popup-cap / user / other extension).
  6. Always logs `[TAB CLOSE TELEMETRY] tabId=… class=… windowClosing=… windowId=… live=… recentTab=… recentWin=…` at WARN.
  7. Drains tab from `_activeTabsInMemory` + `_recentlyOurTabIds` (leaves `_recentlyOurWindowIds` to 30s GC because one popup window holds one tab in practice).
- **Side-effect at install:** attaches `globalThis.getTabCloseTelemetry = getTabCloseTelemetry` (line 395) for DevTools inspection.
- **Module load:** `_installTabCloseTelemetry()` is invoked at line 417 (top-level), so it runs on every SW wake.

#### `getTabCloseTelemetry()` — line 404 (exported)
- Public, sync, no params. Returns `{ownedTabRemove, ownedWindowRemove, external, untracked, sinceTs, sinceMs}` snapshot.
- **Called-by:** module default export (line 1331), `globalThis.getTabCloseTelemetry` for SW DevTools console.

#### `tabExists(tabId)` — line 424
- Private, async. Resolves `true` if `chrome.tabs.get(tabId)` succeeds, `false` on any throw.
- **Called-by:** `scrapeWithTab` at lines 649, 661 (pre-navigation + pre-extraction sanity checks inside the `pagesToTry` loop).

#### `isErrorPage(tabId)` — line 440 (STRANGE-BEHAVIOR-FIX-001)
- Private, async. Returns `{isError: boolean, reason: string|null}`.
- **Checks:** URL prefix `chrome-error://` (extracts error code from `#…`), `chrome://` (non-newtab), `about:blank`, then case-insensitive title scan against a 9-pattern blacklist (`err_connection_refused`, `dns_probe_finished`, etc.).
- **Catches:** any `chrome.tabs.get` throw → `{isError: true, reason: 'TAB_ACCESS_ERROR'}`.
- **Called-by:** `scrapeWithTab` line 614 — gate before page-loop; on positive match records circuit-breaker failure via the injected `_circuit.recordCircuitFailure(domain, 'CONNECTION_ERROR')` hook and short-circuits the whole scrape.

#### `shouldRetryWithTab(error)` — line 502 (exported)
- Public, sync. Returns `boolean`.
- HIGH-004 fix: `null`/`undefined` error → `false` (clean fetch with no emails is NOT a retry trigger).
- Otherwise lowercases `error.message || error` and scans `RETRY_ELIGIBLE_ERRORS` substring-match.
- **Called-by:** export only; intended caller is `email-scraper-v2`.

#### `scrapeWithTab(business, options = {})` — line 528 (exported, main entry)
- Public, async, returns `Promise<{emails, socialLinks, italianTaxCodes, successfulPage, duration[, skipped, error]}>`.
- **Validation:** missing `business.website` → early empty return.
- **Circuit-breaker gate (lines 538–555):** parses URL, calls the injected `_circuit.isCircuitOpen(domain)` hook; if open returns `{skipped: true, ...}`.
- **URL normalization:** prepends `https://` if missing (line 558).
- **Big visible header logging:** `┏━…┃ [TAB FALLBACK] 🔄 Starting…┗━…` (lines 564–571).
- **State:** `tab`, `foundEmails: Set<string>`, `socialLinks: {}`, `italianTaxCodes: {partitaIva: null, codiceFiscale: null}`, `successfulPage: null`.
- **Body:** `Promise.race([scrapePromise, timeoutPromise])` against `config.TOTAL_TIMEOUT` (30s). The inner `scrapePromise` IIFE (lines 586–720):
  1. `createTab(baseUrl, config)` → throws "Failed to create tab" on null.
  2. `waitForPageLoad(tab.id, config)`.
  3. `sleep(PAGE_SETTLE_DELAY)`.
  4. `isErrorPage` check; on hit records circuit failure + returns.
  5. `getOrderedPages(baseUrl, MAX_PAGES_TO_TRY)` → loop:
     - For `i>0`: `tabExists` check, `navigateToPage`, settle delay.
     - Pre-extraction `tabExists` check.
     - `extractEmailsFromTab(tab.id, url, config)`.
     - Dedup into `foundEmails` (lowercase + trim); set `successfulPage`.
     - Early-exit if label includes "Contact" or "ontatt" (high-confidence Italian contact page).
     - Merge socialLinks + italianTaxCodes regardless of email success.
     - `sleep(BETWEEN_PAGES_DELAY)` between pages.
     - Per-page try/catch — errors don't abort the whole scrape.
- **Statistics:** `statistics.recordEmail(true)` on success (line 743).
- **Finally block (lines 781–784):** `await cleanupTab(tab.id)` if `tab` was created. H1-001 fix: guarantees no tab leak on abort/timeout/exception.
- **Throws:** Never propagates; outer catch returns partial result.

#### `createTab(url, config)` — line 810
- Private, async. Returns `Promise<{id, _windowId} | null>`.
- **chrome.windows.create call (lines 817–825):** `{url, type: 'popup', focused: false, left: 0, top: 0, width: 200, height: 200}`.
- **Key fix history:** B5-3 P0 switched from `chrome.tabs.create({active:false})` to `chrome.windows.create({type:'popup', state:'minimized'})`. **2026-05-15 FIX #3** (referenced in inline comment at lines 815–820): Chrome rejects off-screen bounds (>50% must be visible) AND throttles JS in minimized windows. Landing zone settled at 200×200 at (0,0), focused:false. **NOTE:** the 4aa4b8d width/height-removal fix referenced in the brief does NOT match current code — current code DOES set width/height (200×200). Current state of the file keeps width/height explicit; the popup is no longer minimized.
- **Orphan handling (lines 829–836):** if `popupWindow.tabs?.[0].id` is missing, records own-remove + `chrome.windows.remove(popupWindow.id)`.
- **On success (lines 839–848):** `_trackActiveTab(innerTab.id)`, then `activeTabWindows.set(innerTab.id, popupWindow.id)`, then `innerTab._windowId = popupWindow.id` mutation. **BG-1 fix** (referenced inline lines 841–844): pre-fix had a dead `activeTabs.add(innerTab.id)` against an undefined identifier that threw a swallowed `ReferenceError`.
- **Throws:** never; returns null on failure.

#### `waitForPageLoad(tabId, config)` — line 863
- Private, async, returns `Promise<void>` (always resolves).
- **Implementation:** registers `chrome.tabs.onUpdated.addListener(listener)` + a `setTimeout(config.PAGE_LOAD_TIMEOUT)` (10s). Listener resolves on `updatedTabId === tabId && changeInfo.status === 'complete'`. Both paths `clearTimeout` and `removeListener`.
- **Fast-path:** also calls `chrome.tabs.get(tabId)` and resolves immediately if already `status === 'complete'`.
- **P1-003 fix:** all error/timeout paths `resolve()` (not `reject()`) — partial content is still extractable.
- **Called-by:** `scrapeWithTab` (line 603), `navigateToPage` (line 910).

#### `navigateToPage(tabId, url, config)` — line 907
- Private, async. `chrome.tabs.update(tabId, {url})` + `waitForPageLoad`. Re-throws `Navigation failed: ${error.message}` so the per-page try/catch in `scrapeWithTab` can skip.

#### `extractEmailsFromTab(tabId, url, config)` — line 923
- Private, async. Returns `Promise<{emails, socialLinks[, italianTaxCodes]}>`.
- **chrome.scripting.executeScript call (lines 926–930):** `target: {tabId}`, `func: extractEmailsFromDOM`, args `[CONFIG.extraction.email.pattern.source, CONFIG.extraction.email.blacklist]`.
- **Error handling:** "Cannot access" errors logged at debug (chrome:// pages); other errors at warn. Returns empty result on any failure.

#### `extractEmailsFromDOM(emailPatternSource, blacklist)` — line 956 (serialized, runs in PAGE context)
- Private, sync, **executes inside the target tab** (no closure access to module — receives only its two args).
- **Local `VALID_TLDS` array** (line 962, sorted long-first to prevent `.com → .co` truncation).
- **Nested `_stripIdentifierPrefix(email)` function** (lines 980–996, **NEW-3 post-audit fix 2026-05-27**) — strips Italian Codice Fiscale (16-char shape `[A-Z]{6}[0-9]{2}[A-Z][0-9]{2}[A-Z][0-9]{3}[A-Z]`) or P.IVA (11-digit prefix, only when local-part length > 11) accidentally fused into the email local-part via DOM adjacency. **Behaviorally equivalent** to `lib/EmailExtractor.js:_stripIdentifierPrefix` (OBS-3 commit `3ce8b1d`) — this copy uses `match()` + capture groups instead of `test() + slice()` for terser injection code, but produces the same output on all inputs per the **NEW-5 4-way parity gate** (`tests/run-strip-identifier-parity-ci.mjs`, 100/100 GREEN, PR #76). **MUST be nested** because the whole function is serialized via `Function.prototype.toString` and injected via `chrome.scripting.executeScript` — closures from the outer module scope are dropped during the cross-isolated-world serialization. **LAST-SYNCED marker** in the doc comment: any change to `lib/EmailExtractor.js:_stripIdentifierPrefix` MUST be mirrored here AND in `offscreen/parser.js` AND `background/index.js`; the NEW-5 parity gate catches drift at CI time until DEBT-1 unifies via portable import.
- **Inner `cleanTLD(email)` function** (lines 1006–1053, NSA-Level fix 18 Dec 2025) — scans domain segments LEFT-TO-RIGHT, stops at first valid TLD or first segment that STARTS with a valid TLD (handles concatenated garbage like `comwww`). Examples in docblock.
- **Extraction sources:**
  1. `a[href^="mailto:"]` (highest confidence) — lines 1062–1076. **NEW-3:** invokes `_stripIdentifierPrefix(email)` BEFORE `cleanTLD(email)` so DOM-fused CF/P.IVA prefixes are stripped before TLD heuristics run.
  2. `document.body.innerText` regex match (lines 1081–1093) with CSS-pattern filtering (no `..`, no leading/trailing `.`). **NEW-3:** same `_stripIdentifierPrefix` → `cleanTLD` order.
  3. `[data-email], [data-mail], input[type="hidden"]` attribute scan (lines 1098–1113). **NEW-3:** same order.
  4. Social patterns on `document.body.innerHTML` (lines 1116–1131) — Facebook / Instagram / Twitter|X / LinkedIn `(company|in)`.
  5. **Italian P.IVA** (lines 1138–1154) — 4 regex variants including `\bPI[:\s]+(\d{11})\b` for footer-short form. Resets `lastIndex = 0` per pattern to be safe under `gi`.
  6. **Codice Fiscale** (lines 1157–1163) — single strict regex `[A-Z]{6}\d{2}[A-EHLMPR-T]\d{2}[A-Z]\d{3}[A-Z]` against `fullText.toUpperCase()`.
- **Returns:** `{emails: Array.from(Set), socialLinks, italianTaxCodes}`.
- **Side-effects in page:** `console.log('[Ghost Map Tab] ✓ Found P.IVA: …')` and `console.log('[Ghost Map Tab] ✓ Found C.F.: …')` — visible in page DevTools.
- **NEW-3 (BUG-4 post-audit) — 4th runtime extractor parity:** prior to this patch, `extractEmailsFromDOM` was the 4th runtime email extractor (after `offscreen/parser.js:extractEmails`, `background/index.js:parseHTMLDirect`, `lib/EmailExtractor.js:extractClean`) and the ONLY one missing the OBS-3 strip-identifier pass. Tab-fallback path (offscreen+direct fail → popup window injection) was silently saving Italian leads as `gvnrrt64p54a944oinfo@architetto.it` etc. Test parity now 4-way GREEN in `tests/run-obs3-strip-identifier-prefix-node.mjs` (28/28).

#### `cleanupTab(tabId)` — line 1163
- Private, async, returns `Promise<void>`. Idempotent against double-call and concurrent races.
- **Order of operations (critical):**
  1. `_untrackActiveTab(tabId)` — sync mirror + persisted ledger drained FIRST (this is the order that necessitated `_recentlyOurTabIds`).
  2. `windowId = activeTabWindows.get(tabId)` THEN `activeTabWindows.delete(tabId)`.
  3. **Fast path** (windowId defined): `_recordOwnRemove({tabId, windowId}, 'cleanupTab-main')` then `chrome.windows.remove(windowId)` (catches "already closed").
  4. **Recovery path** (windowId undefined — possible after SW eviction wiped the Map but persisted ledger still has the tabId): `chrome.tabs.get(tabId)` → `chrome.windows.get(recoveredWindowId)` → only if `win.type === 'popup'` does it call `chrome.windows.remove(recoveredWindowId)` (lines 1203–1213). **CRITICAL SAFETY** comment (lines 1191–1196): never blindly close the window — could be the user's main browsing window.
  5. **Tab-fallback** (recovered window is not a popup): `_recordOwnRemove({tabId})` + `chrome.tabs.remove(tabId)` (lines 1217–1220).
- **BG-1 fix:** dead `activeTabs.delete(tabId)` removed.

#### `getOrderedPages(baseUrl, maxPages)` — line 1238
- Private, sync. Returns `Array<{url, label}>`.
- **Language detection** from hostname suffix: `.it / italy / italia` → boost `contatti`, `chi-siamo`, `chi-sono` to priority 0.5; `.de / .at / .ch` → boost `kontakt`; `.es` → boost `contacto`.
- Reads from `getPagePriorities()` (CONFIG.tabFallback.pagePriorities), maps→sorts by priority ascending, deduplicates by lowercase URL via `Set seen`, trims trailing slash. Caps to `maxPages`.
- **Fallback** on URL parse error: returns `[{url: baseUrl, label: '🏠 Homepage'}]`.

#### `forceCleanupAllTabs()` — line 1303 (exported)
- Public, async. Reads `_getActiveTabs()` (persisted ledger — **B5-4 fix**: pre-fix read empty in-memory Set after eviction → no-op → orphan accumulation).
- Calls `cleanupTab(tabId)` for each via `Promise.allSettled`.
- **Defensive reset:** `_activeTabsState.set([])` + `activeTabWindows.clear()` (belt-and-suspenders).
- **Called-by:** intended for emergency shutdown / abort flows (no in-file caller).

## Sub-systems

### Tab create + minimize + cleanup lifecycle
Exact sequence per business attempt:
1. `scrapeWithTab` → `createTab(baseUrl, config)`.
2. `createTab` → `chrome.windows.create({url, type:'popup', focused:false, left:0, top:0, width:200, height:200})` (line 817).
3. `_trackActiveTab(innerTab.id)` → writes `_activeTabsInMemory` + `_activeTabsState` (chrome.storage.session).
4. `activeTabWindows.set(innerTab.id, popupWindow.id)`.
5. `scrapeWithTab` → `waitForPageLoad` (chrome.tabs.onUpdated + 10s timeout).
6. `sleep(PAGE_SETTLE_DELAY=2000)`.
7. `isErrorPage(tab.id)` — `chrome.tabs.get` to read URL + title.
8. For each page in `getOrderedPages`: `tabExists` → `chrome.tabs.update(tabId, {url})` → `waitForPageLoad` → `sleep` → `tabExists` → `chrome.scripting.executeScript({target:{tabId}, func: extractEmailsFromDOM, args})`.
9. `finally` → `cleanupTab(tab.id)`:
   - `_untrackActiveTab(tabId)` (sync mirror + persisted ledger).
   - `windowId = activeTabWindows.get(tabId); activeTabWindows.delete(tabId)`.
   - `_recordOwnRemove({tabId, windowId}, 'cleanupTab-main')`.
   - `chrome.windows.remove(windowId)` → atomic popup-window close (also closes inner tab).

**Note on the 4aa4b8d width/height fix referenced in the brief:** current code at lines 817–825 explicitly sets `width: 200, height: 200`. The "removed when minimizing" intent does NOT match this file's current state — the popup is sized, not minimized. If the brief expects width/height to have been removed, that change is not present here.

### Script injection
- Injected via `chrome.scripting.executeScript` (line 926) in `extractEmailsFromTab`.
- The injected function is `extractEmailsFromDOM` (line 956) — declared in this same file. MV3 serializes it across the isolated-world boundary; it has **no closure access** to module state and runs in the page's isolated world.
- Args: `[CONFIG.extraction.email.pattern.source, CONFIG.extraction.email.blacklist]` — only the regex pattern source string and the blacklist array cross the boundary.

### Page-load detection
- Primary: `chrome.tabs.onUpdated.addListener` filtering on `updatedTabId === tabId && changeInfo.status === 'complete'` (line 873).
- Timeout: 10s (`PAGE_LOAD_TIMEOUT`) → resolves (not rejects) per P1-003 fix.
- Fast-path: `chrome.tabs.get(tabId)` immediately after listener install, checks `tab.status === 'complete'`.
- Failure path (tab doesn't exist): catch → resolve with WARN log.

### Tab ownership tracking (B5-4)
The persisted `_activeTabsState` (chrome.storage.session key `tab_fallback.active_tabs`, stored as `Array<number>`) is **the source of truth** across SW eviction. The in-memory `_activeTabsInMemory: Set<number>` is a **sync mirror** for listener-time lookup; it's populated on `_trackActiveTab` and drained on `_untrackActiveTab`. On SW wake, `_installTabCloseTelemetry` primes the in-memory set from the persisted ledger (line 318) — best-effort, may race against early `onRemoved` events.

The `_recentlyOurTabIds` / `_recentlyOurWindowIds` shadow ledgers preserve "this WAS ours" identity for 30s AFTER `_untrackActiveTab` has removed the live entry. Necessary because `cleanupTab` calls `_untrackActiveTab` BEFORE `_recordOwnRemove`/`chrome.windows.remove`, so by the time Chrome fires `onRemoved` the live set says "not ours". TODO at lines 244–247 to collapse to a single `_tabRegistry` Map with state fields.

### Tab close listener (OBS-2)
Installed at module load by `_installTabCloseTelemetry()` (line 417). Classifies every `chrome.tabs.onRemoved` event:
- **OWNED_TAB_REMOVE** — we called `chrome.tabs.remove(tabId)` within 5s (`_recentOurRemoves` match). Increments `_tabCloseTelemetry.ownedTabRemove`.
- **OWNED_WINDOW_REMOVE** — we called `chrome.windows.remove(windowId)` within 5s (`_recentOurWindowRemoves` match). Increments `_tabCloseTelemetry.ownedWindowRemove`.
- **EXTERNAL** — tab WAS ours (live or recently) but no matching our-remove call → smoking gun for Chrome popup-cap / user / other extension closing our popups. Increments `_tabCloseTelemetry.external`.
- **UNTRACKED** — not in our ledger at all → counter only, no log.

**Pre-fix behavior (before aaf09c8 / OBS-2 follow-up):** the listener checked `_activeTabsInMemory.has(tabId)`, but `cleanupTab` had already called `_untrackActiveTab` and drained that set before the `chrome.windows.remove` call. Result: 20 OUR_REMOVE pre-records vs 0 listener `class=` log lines (empirically confirmed scrape 2026-05-17 19:15) — i.e., `OWNED_TAB_REMOVE` and `OWNED_WINDOW_REMOVE` counters were stuck at 0 and everything was misclassified as UNTRACKED. The fix added `_recentlyOurTabIds` + `_recentlyOurWindowIds` 30s-TTL shadow maps populated inside `_recordOwnRemove`, with a second-pass identity check in the listener.

### Eviction-safe persistence
- `chrome.storage.session` key: **`tab_fallback.active_tabs`** — `Array<number>` of currently-open tab IDs created by this module. Owned by `_activeTabsState` (via `createSessionState`, debounced writes).
- Read paths: `_getActiveTabs()` (used by `_installTabCloseTelemetry` startup cache prime + `forceCleanupAllTabs`).
- Write paths: `_trackActiveTab` (push), `_untrackActiveTab` (filter), `forceCleanupAllTabs` (reset to `[]`).
- **48eb5cc fix context:** SW eviction → wiped in-memory Set → `forceCleanupAllTabs` size 0 → orphan tabs. Now backed by `chrome.storage.session` so cleanup survives wake.

### Priority routing
`getOrderedPages(baseUrl, maxPages)` (line 1238) sorts `CONFIG.tabFallback.pagePriorities` by `priority` ascending (lower = tried first), then dedupes and truncates to `MAX_PAGES_TO_TRY=4`. Language detection on hostname suffix injects boosts:
- `.it` / `italy` / `italia` → contatti / chi-siamo / chi-sono → priority 0.5.
- `.de` / `.at` / `.ch` → kontakt → priority 0.5.
- `.es` → contacto → priority 0.5.

Inside `scrapeWithTab`, the loop early-exits on the first email-positive page whose label includes `"Contact"` or `"ontatt"` (Italian "Contatti").

### Tab telemetry (37abaca)
The `chrome.tabs.onRemoved` listener logs at WARN level: `[TAB CLOSE TELEMETRY] tabId=N class=X windowClosing=B windowId=W live=B recentTab=B recentWin=B` (line 372). Counters exposed via `getTabCloseTelemetry()` returning `{ownedTabRemove, ownedWindowRemove, external, untracked, sinceTs, sinceMs}`. Attached to `globalThis.getTabCloseTelemetry` (line 395) for SW DevTools console inspection without imports.

## chrome.tabs.* / chrome.windows.* / chrome.scripting.* operations

| Line | API call | Purpose |
|------|----------|---------|
| 312 | `chrome.tabs.onRemoved.addListener` (existence check) | Feature-detect before install |
| 322 | `chrome.tabs.onRemoved.addListener((tabId, removeInfo) => …)` | Telemetry listener — OBS-2 |
| 426 | `chrome.tabs.get(tabId)` | `tabExists` probe |
| 442 | `chrome.tabs.get(tabId)` | `isErrorPage` URL+title read |
| 817 | `chrome.windows.create({url, type:'popup', focused:false, left:0, top:0, width:200, height:200})` | Create hidden-ish popup window — B5-3 |
| 832 | `chrome.windows.remove(popupWindow.id)` | Orphan-popup cleanup when inner tab id missing |
| 866 | `chrome.tabs.onUpdated.removeListener(listener)` | Cleanup on `waitForPageLoad` timeout |
| 876 | `chrome.tabs.onUpdated.removeListener(listener)` | Cleanup on `status === 'complete'` |
| 881 | `chrome.tabs.onUpdated.addListener(listener)` | Page-load listener |
| 884 | `chrome.tabs.get(tabId)` | Fast-path already-complete check |
| 887 | `chrome.tabs.onUpdated.removeListener(listener)` | Cleanup on fast-path resolve |
| 892 | `chrome.tabs.onUpdated.removeListener(listener)` | Cleanup on fast-path catch |
| 909 | `chrome.tabs.update(tabId, {url})` | Navigate existing tab |
| 926 | `chrome.scripting.executeScript({target:{tabId}, func: extractEmailsFromDOM, args})` | Inject DOM extractor |
| 1178 | `chrome.windows.remove(windowId)` | Main cleanup — popup-window atomic close |
| 1197 | `chrome.tabs.get(tabId)` | Recovery: get tab to discover windowId |
| 1204 | `chrome.windows.get(recoveredWindowId)` | Recovery: verify `win.type === 'popup'` |
| 1208 | `chrome.windows.remove(recoveredWindowId)` | Recovery: atomic popup close |
| 1218 | `chrome.tabs.remove(tabId)` | Tab-fallback (only if window is not a popup) |

Total: 4 `chrome.windows.*` mutating calls, 2 `chrome.tabs.remove`/update call sites, 6 `chrome.tabs.get`/event calls, 1 `chrome.scripting.executeScript`.

## Persistence touch points
| Key | Type | Owner | Read sites | Write sites |
|-----|------|-------|------------|-------------|
| `tab_fallback.active_tabs` | `Array<number>` (chrome.storage.session via `createSessionState`) | this module | `_getActiveTabs` (line 162), `_installTabCloseTelemetry` startup (line 318) | `_trackActiveTab` (line 127), `_untrackActiveTab` (line 149), `forceCleanupAllTabs` reset (line 1317) |

No other persistence written by this module. The `chrome.windows.remove` and tab IDs are intentionally NOT persisted (windowIds and tabIds are SW-lifetime-bound — re-using them across eviction would target wrong windows).

## Recent fixes referenced
- **B5-4** — eviction-safe persisted ledger (`_activeTabsState` via `createSessionState`); replaces in-memory `Set<number>` wiped on SW eviction. Lines 91–172.
- **aaf09c8** — OWNED_TAB_REMOVE / OWNED_WINDOW_REMOVE counters now fire. Pre-fix: `_untrackActiveTab` drained `_activeTabsInMemory` BEFORE `_recordOwnRemove`, so listener saw the tab as untracked and counters were stuck at 0. Fix added `_recentlyOurTabIds` / `_recentlyOurWindowIds` 30s-TTL shadow maps populated inside `_recordOwnRemove`, with two-pass identity check in the listener. Lines 233–251, 326–344.
- **37abaca** — onRemoved telemetry. Counters: `ownedTabRemove`, `ownedWindowRemove`, `external`, `untracked`. Exposed via `getTabCloseTelemetry()` and `globalThis.getTabCloseTelemetry`. Lines 184–414.
- **4aa4b8d** — width/height removed when minimizing popup. **MISMATCH:** the current code at lines 817–825 explicitly sets `width: 200, height: 200` and is NOT minimized (`focused: false`, not `state: 'minimized'`). The 2026-05-15 FIX #3 inline comment (lines 815–820) explicitly explains why: Chrome rejected off-screen bounds AND throttled JS in minimized windows, so the landing zone is 200×200 at (0,0), focused:false. Either 4aa4b8d was reverted/superseded by FIX #3, or the brief's description doesn't match this file.
- **48eb5cc** — SW eviction safety: `_activeTabsState` survives wake; `forceCleanupAllTabs` reads persisted ledger so eviction-orphaned tabs can still be force-closed.
- **B5-3 P0** — switched from `chrome.tabs.create({active:false})` (visible flicker in user's main window) to `chrome.windows.create({type:'popup'})`. Added `activeTabWindows: Map<tabId, windowId>` and atomic `chrome.windows.remove` in `cleanupTab`. Lines 174–181, 791–855, 1163–1226.
- **BG-1** — removed two dead references to an undefined `activeTabs` identifier (`.add` in `createTab`, `.delete` in `cleanupTab`, `.clear` in `forceCleanupAllTabs`) that were throwing swallowed `ReferenceError`s. Lines 841–844, 1167, 1316.
- **HIGH-003** — circuit-breaker integration (gate before tab-create; CONNECTION_ERROR recording after `isErrorPage` hit). Since 2026-06-11 (§3.D.3) both go through the injected `_circuit` hooks instead of a back-import of the orchestrator.
- **HIGH-004** — `shouldRetryWithTab(null) === false` (don't retry clean fetches with no emails).
- **H1-001** — try/finally ensures `cleanupTab` always runs (abort, timeout, exception, race). Lines 768–784.
- **P1-001** — timeouts reduced (15s→10s page-load, 45s→30s total).
- **P1-003** — `waitForPageLoad` resolves (not rejects) on timeout/tab-error.
- **STRANGE-BEHAVIOR-FIX-001** — `isErrorPage` gate detects chrome-error:// pages that block script injection.
- **NSA-Level cleanTLD** (18 Dec 2025, lines 972–1019) — left-to-right TLD scanning to strip concatenated garbage like `hotmail.comwww.agenziaaltolario.com`.
- **LOG-001** — `empty_html` added to `RETRY_ELIGIBLE_ERRORS` (SPA detection).
- **M4** — DNS/SSL/connection-family errors added to `RETRY_ELIGIBLE_ERRORS`.
- **BLOCK-L2** — `pagePriorities` moved to `CONFIG.tabFallback.pagePriorities` (centralized).
- **ITALIAN B2B FEATURE** — P.IVA (4 regex variants incl. `\bPI[:\s]+(\d{11})\b`) + C.F. extraction in `extractEmailsFromDOM`; merged into result regardless of email success.

## Risk surface (zero dedicated tests)
- **Five-mirror ownership tracking** (lines 174–251) is the single most error-prone area; the OBS-2 follow-up bug (counters stuck at 0) was a direct consequence of inter-mirror ordering.
- **`_untrackActiveTab` → `_recordOwnRemove` → `chrome.windows.remove`** ordering is load-bearing; any reorder reintroduces the OBS-2 bug.
- **`extractEmailsFromDOM`** runs in page context with no module-state access and no per-pattern test coverage; the `cleanTLD` LEFT-TO-RIGHT scan is documented but unverified by automated tests.
- **`cleanupTab` recovery path** (lines 1196–1216) gates `chrome.windows.remove` on `win.type === 'popup'` — comment explicitly notes that without this guard the function could close the user's main browsing window. No test asserts this invariant.
- **SW-startup race** in `_installTabCloseTelemetry` (line 317–320 comment): `onRemoved` events arriving before the ledger-read resolves misclassify as UNTRACKED. Documented as acceptable; not testable without controlled timing harness.

## Bug-Hunter supplementary pass (2026-05-27) — BG-16

`_trackActiveTab` (L119–L158) hardened contro silent storage failure.
Pre-fix `await _activeTabsState.set(...)` era wrappato in try/catch
che ingoiava qualsiasi errore al livello debug e ritornava void; il
mirror in-memory aveva il tabId ma il ledger persistente no. Su
eviction successiva il tab diventava orfano invisibile a
`forceCleanupAllTabs` (che legge dal ledger). Post-fix:
- 1 retry transient con backoff 50ms
- ritorno `Promise<boolean>` esplicito (false su definitive failure)
- log a WARN su definitive failure (era debug, invisibile in prod)
- `createTab` (L810+) consuma il return e rolla back il popup window
  appena creato se track fallisce — preferendo aborted extraction
  a orphan popup invisibile

Test: `tests/run-bg16-trackactivetab-silent-fail-orphan-node.mjs` (13/13).
Test pre-esistenti `run-tab-fallback-active-tabs-storage-node.mjs` (13/13)
e `run-f02-drain-deadtab-node.mjs` (15/15) verdi.

Vedi `docs/codebase-map/FINDINGS.md` Appendix C.

## Bug-Hunter follow-up — OF-1 / BG-13 (2026-05-27 PM)

Nested `cleanTLD` dentro `extractEmailsFromDOM` (L1005–L1052) era una copia
pre-CO-11 vulnerabile a entrambi BG-13 (`info@app.dev.example.com` →
`info@app.dev`) e OF-1 (`ceo@tech.app.foo.xyz` → `ceo@tech.app`). Questa
copia gira in page context via `chrome.scripting.executeScript` quindi
non può importare il modulo offscreen — il fix è duplicato verbatim
(in attesa di DEBT-1 unification). Branch exact-match ora preserva
unconditionally; starts-with branch invariato cattura ancora il garbage
tipo `comwww`. Test: `tests/run-of1-bg13-tabscraperfallback-cleantld-node.mjs`
(15/15). Vedi `docs/codebase-map/FINDINGS.md` Appendix C, sezione
"Extra findings".

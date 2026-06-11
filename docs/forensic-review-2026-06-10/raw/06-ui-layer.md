# RAW AGENT REPORT — UI LAYER (agent 6/7, completed 2026-06-10)

> Forensic review subsystem report. Source of truth: code read directly (docs used only for orientation + closed-items list). VERIFIED = agent read the code; SUSPECTED = needs runtime confirmation.

---

# UI LAYER FORENSIC REVIEW — Ghost Map Pro (MV3 sidepanel)

Scope read in full: `ui/sidepanel.js` (2244), `sidepanel.html` (723), `messaging.js`, `sidepanel-reset.js`, `dev-bootstrap.js`, `area-search-modal.js` (776), `failed-modal.js` (785), `storage-modal.js` (464), `animations.js` (466), `welcome.js/.html`. CSS skimmed for dead rules. Baseline `docs/codebase-map/layers/ui.md` + FINDINGS Appendix B/C/D verified against current code. Cross-checked SW dispatcher in `background/index.js`.

---

## A. MACRO — UI architecture

**Boot sequence** (`sidepanel.html:712-721`, load order is load-bearing):
1. `dev-bootstrap.js` — PRIMO; monkey-patches `console.*`, no-op in prod (gated `!manifest.update_url`).
2. `messaging.js` — installs `window.sendMessageWithTimeout` (15s default).
3. `animations.js` — installs `window.GhostMapAnimations`.
4. `failed-modal.js`, `storage-modal.js`, `area-search-modal.js` — each self-injects its modal HTML via `insertAdjacentHTML('beforeend', …)` on DOMContentLoaded/init and binds its own listeners.
5. `sidepanel.js` — main controller; `initialize()` runs on DOMContentLoaded (`sidepanel.js:2150`).

`initialize()` (`sidepanel.js:213-275`): wrapped in try/catch error boundary that rebuilds `document.body` with safe `createElement` nodes on failure (`sidepanel.js:250-273`, UI-001). Registers listeners, loads stats, loads settings, adds `chrome.runtime.onMessage` listener, starts `statsRefreshInterval` = `setInterval(loadStats, 3000)` (`sidepanel.js:232`), and a `beforeunload` cleanup for both intervals (`sidepanel.js:236-245`).

**State sync model = polling + push hybrid (both active):**
- **Polling**: `loadStats()` every 3s (`sidepanel.js:232`) fires `get_stats` + `get_queue_status` in parallel via `sendMessageWithTimeout` (`sidepanel.js:843-846`). Live-stats board, when open, polls `get_live_stats` + `get_autoscaler_stats` every 2s (`liveStatsInterval`, `sidepanel.js:1334`).
- **Push**: `handleBackgroundMessage()` (`sidepanel.js:1561-1915`) handles SW broadcasts; many of them additionally call `loadStats()` (e.g. `business_found`→1649, `email_found`→1662, `queue_progress`→1782), so a push triggers an extra pull. Under heavy scrape load this means one `get_stats`+`get_queue_status` round-trip per inbound business/email message **on top of** the 3s timer. `updateStats` is debounced 100ms (`sidepanel.js:858-864`) to absorb the DOM-write storm, but the IPC round-trips are not debounced.

**Verified UI→SW action list (the doc claims "~23"; real current set sent from `ui/`):**

| Action | File:line | Target | SW case exists? |
|---|---|---|---|
| `start_scraping` | sidepanel.js:438 | content script (`chrome.tabs.sendMessage`) | content/gmb/index.js:302 ✓ |
| `stop_scraping` | sidepanel.js:483 | content script | content/gmb/index.js:306 ✓ |
| `extract_missing_websites` | sidepanel.js:555 | SW | index.js:1133 ✓ |
| `pause_website_extraction` | sidepanel.js:625 | SW | index.js:1136 ✓ |
| `resume_website_extraction` | sidepanel.js:635 | SW | index.js:1140 ✓ |
| `start_email_scraping` | sidepanel.js:670 | SW | index.js:859 ✓ |
| `resume_email_scraping` | sidepanel.js:695 | SW | index.js:865 ✓ |
| `stop_email_scraping` | sidepanel.js:716 | SW | index.js:862 ✓ |
| `retry_failed_businesses` | sidepanel.js:733, failed-modal.js:421 | SW | index.js:887 ✓ |
| `get_stats` | sidepanel.js:844, storage-modal.js:231, area-search-modal.js:718 | SW | index.js:955 ✓ |
| `get_queue_status` | sidepanel.js:845 | SW | index.js:1082 ✓ |
| `export_data` | sidepanel.js:1108 | SW | index.js:944 ✓ |
| `export_emails_markdown` | sidepanel.js:1129 | SW | index.js:947 ✓ |
| `factory_reset` | sidepanel.js:1182 | SW | index.js:1077 ✓ |
| `get_live_stats` | sidepanel.js:1340 | SW | index.js:959 ✓ |
| `get_autoscaler_stats` | sidepanel.js:1389 | SW | index.js:968 ✓ |
| `update_settings` | sidepanel.js:1510 | SW | index.js:980 ✓ |
| `import_url_batch` | sidepanel.js:1984 | SW | index.js:833 ✓ |
| `sync_to_opportuni` | sidepanel.js:2224 | SW | index.js:1253 ✓ |
| `get_old_emailed_business_ids` | storage-modal.js:293 | SW | index.js:1195 ✓ |
| `delete_business_batch` | storage-modal.js:314,377 | SW | index.js:1053 ✓ |
| `get_old_business_ids` | storage-modal.js:359 | SW | index.js:1209 ✓ |
| `clear_data` | storage-modal.js:429 | SW | index.js:1035 ✓ |
| `get_all_businesses` | failed-modal.js:195,464 | SW | index.js:1171 ✓ |
| `get_area_search_status` | area-search-modal.js:498,663 | SW | index.js:1128 ✓ |
| `start_area_search` | area-search-modal.js:630 | SW | index.js:1112 ✓ |
| `pause_area_search` | area-search-modal.js:669 | SW | index.js:1117 ✓ |
| `resume_area_search` | area-search-modal.js:666 | SW | index.js:1120 ✓ |
| `stop_area_search` | area-search-modal.js:677 | SW | index.js:1123 ✓ |

That is **29 distinct actions** (doc's "~23" is STALE/undercount). Two are NEW since the doc: `update_settings` (sidepanel.js:1510) and `sync_to_opportuni` (sidepanel.js:2224); `import_url_batch` and `resume_email_scraping` are also not in the doc's "Messages sent to SW" list. **No orphan UI senders found** — every UI-emitted action has a matching SW/content case. SW cases NOT called by any UI file (dead-from-UI surface): `get_website_extraction_status`, `stop_website_extraction`, `get_businesses_without_website`, `get_failed_jobs`, `retry_failed_jobs`, `get_failed_businesses_count`, `get_performance_stats`, `export_urls`, `delete_business`, `drain_save_dead_letter` — verified zero UI references (Bash grep).

**Inbound (SW→UI push) handled in `handleBackgroundMessage` switch** (`sidepanel.js:1582-1890`): `log_message`, `business_found`/`newBusiness`, `email_found`/`emailFound`, `scraping_progress`/`email_scrape_progress`/`emailScrapeProgress`, `phase2_heartbeat`, `website_progress`/`websiteProgress`, `website_extraction_complete`, `scraping_failed`, `stats_update`, `email_scraping_finished`, `queue_progress`/`queue_ready`, `reset_complete`, `website_extraction_progress`, `website_extraction_finished`, `website_extraction_paused`/`_resumed`, `area_search_warning`, `area_search_captcha_detected`, `detail_fetcher_kill_switch`. The area-search modal ALSO independently listens (`area-search-modal.js:397-412`) for `area_search_progress/complete/warning/captcha_detected` — so warning/captcha are double-dispatched by design (sidepanel = persistent activity feed, modal = banner).

**Progress/stats render**: hero counter animated via `animateCounter` rAF easeOutCubic (`sidepanel.js:1030-1045`); quality gauge via SVG stroke-dasharray (`sidepanel.js:1069-1093`); progress bars via `style.width` %.

**Modal lifecycle**: all three side modals are singletons injected once; open = `style.display='flex'`, close = `'none'`; overlay-click closes. Listeners bound once at injection — **not** per open/close, so no per-cycle listener leak.

---

## B. MICRO — per-file responsibility & DOM/XSS surface

**XSS taint analysis — scraped data is attacker-influenced** (business titles, websites, emails, scrapeError all originate from third-party sites). Traced every `innerHTML`/`insertAdjacentHTML` sink:

- **`failed-modal.js` renderBusinessItem (358-391)** — builds an HTML string assigned via `container.innerHTML = html` (349). Every scraped field is wrapped: `escapeHtml(b.title)` (378), `escapeHtml(b.phone)` (364), `escapeHtml(b.scrapeError)` (368), `escapeHtml(truncateUrl(b.website))` (360), and `href` via `safeHref()` (360,372) which blocks `javascript:`/`data:`/`vbscript:` (552-567). **VERIFIED safe.**
- **`sidepanel.js` renderActivities (1272-1291)** — `innerHTML = items.map(...)`. `a.name` and `a.detail` (which can contain scraped business titles / emails relayed from `log_message` and `business_found` handlers) are `escapeHtml()`-wrapped (1286-1287). **VERIFIED safe.** Minor: `a.status` is interpolated **unescaped** into `class="activity-status ${a.status}"` and `class="activity-detail ${a.status}"` (1285,1287) — but `status` is only ever set internally to `success|warning|error|info` (never from network), so not exploitable. SUSPECTED-only attribute-injection hardening opportunity, not a live bug.
- **`area-search-modal.js`** — all dynamic progress values use `textContent` (updateProgressUI 689-707), never innerHTML with data. The `innerHTML=` calls (624,656,667,704,765…) are static emoji/label strings. handleComplete uses `alert()` (text, 759). **VERIFIED safe.**
- **`storage-modal.js`** — only static `storageModalHTML` injected; all dynamic values via `textContent` (223-252). **VERIFIED safe.**
- **`animations.js` setLoadingState (374-393)** — `element.innerHTML = ...${text}...` where `text` defaults to `'Loading...'`; only internal callers, no scraped data. Safe.
- **`sidepanel.js:272`** `document.body.innerHTML = ''` then `appendChild` — clear-then-build, safe.

**Verdict: XSS is consistently neutralized at every scraped-data sink.** The two render paths that touch network data (failed list, activity feed) both escape. No raw scraped string reaches an HTML sink.

**BUT — escaping is duplicated/inconsistent infrastructure, not applied via the shared util:**
- `lib/sanitize.js` (`sanitizeString`, `safeMerge`) is **NOT imported anywhere in `ui/`** (grep: zero `import`/usage in ui/*.js; the only `sanitize` hit in `failed-modal.js:549` is a comment). The sidepanel uses classic scripts so it cannot `import` it. Escaping is instead re-implemented as a local `escapeHtml` **twice**: `sidepanel.js:2140-2145` and `failed-modal.js:539-544` (byte-identical div.textContent trick). `safeHref` exists only in `failed-modal.js:552` — area-search/storage have no equivalent (they don't build hrefs, so OK today, but no shared guard if they ever do).

**State duplication UI↔SW**: `state.stats` (sidepanel.js:25-34) is a full mirror of SW stats, refreshed every 3s and on push. `state.isExtractingEmails`/`isExtractingWebsites`/`isWebsiteExtractionPaused` are UI-local booleans that the SW also tracks independently — these can desync (e.g. SW restart mid-extraction leaves UI thinking it's idle until the next finished/progress broadcast). `state._lastCircuitOpen` (1708,1724) edge-detection mirrors. The C3-003 comment block (sidepanel.js:539-567) documents prior desync bugs here.

---

## C. NANO — 10–15 most complex/risky functions

| # | Function | File:line | ~LOC | Risk |
|---|---|---|---|---|
| 1 | `handleBackgroundMessage` | sidepanel.js:1561-1915 | ~354 | God-switch with ~25 cases, dual `type`/`action` keys, mixed flat/nested payload reads, `case` blocks declaring `const` without braces (1586,1669,1768,1792,1806) leak into sibling cases' scope. Highest-churn UI function. |
| 2 | `updateStatsDebounced` | sidepanel.js:866-996 | ~130 | Reads 8 stat fields with layered `||`/`??` fallbacks across two response shapes; mutates ~15 DOM nodes + 6 conditional badges + sparkles/confetti side-effects; `missingWebsites` `??`/Math.max guard (969-972). |
| 3 | `startWebsiteExtraction` | sidepanel.js:529-619 | ~90 | State-after-await dance (C3-003); sets `isExtractingWebsites=true` then immediately `false` (572-576); `already_running` early return (563-567); 3 separate button-HTML rebuilds; relies on later broadcasts to finish UI. |
| 4 | `parseUrlFile` | sidepanel.js:2028-2114 | ~86 | Two-strategy regex/delimiter URL extraction over user file content; nested `processUrl` closure; blocked-domain `includes()` substring matching (2096) is over-broad (e.g. `notgoogle.com.evil` contains `google.com`). |
| 5 | `wireOpportuniTab` IIFE | sidepanel.js:2165-2244 | ~80 | Second independent `DOMContentLoaded` listener + own tab-switch logic that duplicates `switchTab` (1520); persists bearer token to `chrome.storage.local` plaintext (2208-2211). |
| 6 | `updateLiveStats` | sidepanel.js:1338-1409 | ~71 | 19 null-guarded DOM writes + a second sequential `get_autoscaler_stats` await (serialized round-trips every 2s). |
| 7 | `loadFailedBusinesses` | failed-modal.js:185-258 | ~73 | Fetches **all** businesses into UI memory, categorizes client-side; error path rebuilds innerHTML + rebinds retry listener. |
| 8 | `exportFailedBusinesses` | failed-modal.js:456-522 | ~67 | Re-fetches all businesses, re-runs `categorizeFailure` per row, hand-rolls CSV with BOM + per-field quoting. |
| 9 | `handleComplete` (area) | area-search-modal.js:710-767 | ~57 | Builds multi-line `alert()` from ~10 optional `result.stats` fields; fires a fire-and-forget `get_stats`; closes modal then resets button on possibly-removed element. |
| 10 | `updateEstimate` (area) | area-search-modal.js:552-601 | ~49 | Reads 6 inputs, grid/batch/time math, toggles estimate + speed-comparison boxes; runs on every keystroke of city/keywords/radius. |
| 11 | `refreshStorageDetails` | storage-modal.js:204-257 | ~53 | `navigator.storage.estimate()` with NaN/Infinity guards (UI-8); 800-byte-per-record size heuristic (245). |
| 12 | `confirmClearAll` | storage-modal.js:399-455 | ~57 | Double-confirm (`confirm`+`prompt "DELETE ALL"`), 60s timeout, tolerant 3-shape success detection (433-437). |
| 13 | `updateEmailProgress` | sidepanel.js:783-822 | ~40 | Nested `setTimeout(1500)` completion-detection that re-checks `state.isExtractingEmails` — race-prone self-terminating progress. |
| 14 | `setupImportHandlers` | sidepanel.js:1925-2019 | ~95 | 5 async listeners incl. file `.text()` parse; optional-chained binds (`btnConfirmImport?.`). |

---

## D. ATOMIC — duplicated logic, magic numbers, leaks, dead code, inconsistent escaping

**Duplicated render/util logic:**
- `escapeHtml` defined twice, identical: `sidepanel.js:2140` + `failed-modal.js:539`. (FINDINGS §4.3 family.)
- Modal HTML-injection + overlay-click-to-close + open/close `display` toggle is copy-pasted across `failed-modal.js:70-132`, `storage-modal.js:142-199`, `area-search-modal.js:338-528` — no shared base.
- CSV-with-BOM download: `sidepanel.js:downloadFile` (1148-1168) vs `failed-modal.js:exportFailedBusinesses` blob path (500-509) — two separate implementations; the EXP-03 comment (1149-1153) explicitly notes the divergence.
- `sendMessageWithRetry` (failed-modal.js:266-285) and raw `chrome.runtime.sendMessage` in area-search-modal duplicate/bypass the shared `messaging.js` helper. **VERIFIED, matches FINDINGS §2.9 / §4.3** — still open: `area-search-modal.js` raw sends at 498,630,663,666,669,677,718; `failed-modal.js` raw at 271,421,464.
- Settings tab-switch logic exists twice: `switchTab` (sidepanel.js:1520-1528) and the inline Opportuni handler (sidepanel.js:2180-2185).

**Magic timeouts/numbers (file:line):**
- `setInterval(loadStats, 3000)` (sidepanel.js:232) — but area-search comment claims "every 5 seconds" (area-search-modal.js:719-720) STALE.
- `liveStatsInterval = setInterval(updateLiveStats, 2000)` (1334).
- `DEBOUNCE_MS = 500` (283); `updateStatsTimeout` 100ms (863); toast 3000ms+200ms (1540-1542); completion `setTimeout(1500)` (804,813); website-done `setTimeout(2000)` (588,601); hero pulse 600ms (885); substat highlight 1000ms (899-907).
- `_CONFETTI_DEBOUNCE_MS=250`, `_CONFETTI_MAX_CONCURRENT=2` (animations.js:135-136); confetti cleanup 3000ms (198); sparkle cleanup 1000ms (240).
- `AREA_SEARCH_WARNING_MIN_MS=8000` (area-search-modal.js:433); avg record size `800` bytes (storage-modal.js:245); import cap `5000` URLs (sidepanel.js:2113).

**Listener / timer leaks:**
- `chrome.runtime.onMessage` listener in `area-search-modal.js:397` added at init, never removed — fine (singleton), but both sidepanel and modal listeners run for every broadcast forever. SUSPECTED noise, not a leak.
- `_areaSearchWarningTimer` properly cleared on close (524-527, UI-2 fix). VERIFIED no leak.
- `updateStatsTimeout` (857) and nested completion `setTimeout`s NOT cleared on `beforeunload` — only `statsRefreshInterval`/`liveStatsInterval` are (236-245). Low impact, SUSPECTED.

**Malformed HTML — VERIFIED bug:** in `sidepanel.html`, the settings `modal-footer` (698-701) is nested **inside** `modal-body` (opened 622) instead of being a sibling, and the `#settingsModal` `modal-overlay` div (604) is **never explicitly closed** before `</body>` (div open/close imbalance 136/135 confirmed via grep). Browser auto-closes, renders, but DOM tree not as authored — footer inherits modal-body padding/scroll.

**Dead CSS (sidepanel.css, ~46 classes with zero HTML/JS references):** `smart-tip*`, `tip-icon/-text/-dismiss`, `activity-item-enhanced/-icon/-title/-subtitle/-time/-badges/-content`, `area-grid-visual`, `area-progress*`, `area-stat*`, `grid-cell`, `progress-recent*`, `progress-speed*`, `progress-eta`, `failed-item-info/-name/-reason/-url`, `toggle-switch/-slider/-group/-info`, `has-website/has-phone`, `text-success/-warning/-error`, `settings-section-title`, `feature-status`, `inactive`. `welcome.css` had **zero** dead rules.

**Dead JS:**
- `ui/sidepanel-reset.js` — ES `export`, but HTML loads only classic scripts; **not referenced anywhere in production** (only tests import it). `resetAll` logic is inline-duplicated at sidepanel.js:1179-1252. VERIFIED, matches FINDINGS §3.3.
- `animations.js` `smartTips`/`SmartTips` no-op stubs (252-267) still exported and still called at sidepanel.js:1002-1003 / showContextualTip (1001-1028) — the entire `showContextualTip` function (28 LOC) does nothing because `tips.show` is a no-op. Dead-by-stub. FINDINGS §3.4.
- `storage-modal.js` `clearExportedBusinesses` legacy alias (342-344) + `window.clearExportedBusinesses` export (461) — dead backward-compat. FINDINGS §3.7.
- `failed-modal.js:434` calls `refreshStats()` — **no such global exists**. The `typeof refreshStats === 'function'` guard makes it a silent no-op, so post-retry stats refresh never runs. SUSPECTED minor bug (stats refresh on next 3s tick anyway).
- `animations.js` exports `pulseElement`, `slideIn`, `slideOut`, `animateProgressBar`, `typewriter`, `setLoadingState`, `createSkeleton`, `formatNumber`, `formatDuration` — none referenced in ui/*.js (only `createSparkles`, `confetti`, `smartTips` consumed). ~9 exported-but-unused animation utilities.

---

## E. REFACTORING — ranked

1. **Decompose `sidepanel.js` into render / state-store / message-bus (highest value).** Concrete:
   - Extract a `MessageBus` module wrapping the `handleBackgroundMessage` switch (1561-1915) into a `{ action: handlerFn }` registry; each handler receives a normalized payload (collapse the `message.payload || message` and `type||action` dual-keying once at the boundary). Kills the `const`-in-bare-case scope leak and the 354-LOC god-switch.
   - Extract a `StatsStore` owning `state.stats` + `previousTotal` with a single `setStats()` that fans out to subscribers (hero, phase counts, badges, preview, quality). Removes the 130-LOC `updateStatsDebounced` DOM-blob.
   - Keep render functions pure (state→DOM). Effort: **2–3 days**, MEDIUM risk (heavy listener surface). Pre-req: flipping `sidepanel.html` to `type="module"` (also unblocks `sanitize.js`/`sidepanel-reset.js` reuse) — do this first as a 1h enabling change.

2. **Modal base-class extraction.** A `BaseModal({ id, html, onOpen })` providing inject-once, `open()/close()`, overlay-click, and the shared `sendMessageWithTimeout`. Migrate failed/storage/area modals onto it. Folds in FINDINGS §2.9 + removes the triple-duplicated lifecycle. Effort: **1 day**, LOW-MED risk.

3. **Shared escaping/util module.** Once on ES modules, replace both local `escapeHtml` + `safeHref` with a single `ui/dom-safe.js` (or extend `lib/sanitize.js`). Effort: **2h**, LOW risk. Until modules land, at minimum de-dup `escapeHtml` into a `window.__gmpEscapeHtml` installed by `messaging.js`.

4. **Delete dead code** (sidepanel-reset.js, SmartTips stubs + showContextualTip, clearExportedBusinesses alias, ~46 dead CSS classes, unused animation exports). Effort: **2h**, LOW risk — but verify each against tests (sidepanel-reset.js IS imported by `tests/sidepanel.test.js`; either rewire as the module or update the test).

---

## F. IMPROVEMENTS

**XSS hardening verdict:** **PASS at the sink level** — every scraped-data render path is consistently `escapeHtml`-wrapped, URLs go through `safeHref`. **However `lib/sanitize.js` is NOT the mechanism** — bypassed entirely in the UI; safety rests on local duplicates. "Is sanitize.js consistently applied?" = **No, sanitize.js is not applied in ui/ at all**. Recommend consolidating onto one shared, tested escaper (E3). Residual nit: `a.status` interpolated unescaped into class attributes (sidepanel.js:1285,1287) — internal-only today; gate to whitelist for defense-in-depth.

**Accessibility quick wins:**
- Modals have no `role="dialog"`/`aria-modal`, no focus trap, **no Escape-to-close** (grep: zero `keydown`/`Escape` handlers in ui/). Only area-search warning banner has `role="alert" aria-live` (area-search-modal.js:125). Add Escape handler + focus management in BaseModal (E2).
- Icon-only buttons (✕ close, settings gear, global reset) rely on `title`, lack `aria-label`; live-stats values lack `aria-live`.
- Toasts (`showToast`, sidepanel.js:1533) not announced — add `role="status"`/`aria-live="polite"` on `#toastContainer`.

**Render performance with large datasets (1000+ rows):**
- **`failed-modal` is the hot spot.** `loadFailedBusinesses` (185-258) requests the **entire** business DB into UI memory (`get_all_businesses`), categorizes all rows client-side (221-226), then `renderFailedList` builds one giant HTML string for every failed row, single `container.innerHTML = html` (349). At 1000+ failures: multi-hundred-KB string + full reflow, no virtualization (`.failed-businesses-list` is `max-height:300px; overflow-y:auto`). `exportFailedBusinesses` re-fetches the whole DB again. Recommend: server-side filtered fetch (mirror the `get_old_*_ids` cursor pattern in SW) + windowed/incremental rendering or `DocumentFragment` batching.
- Activity feed bounded (`MAX_ACTIVITIES=100`, slices 5/20 — sidepanel.js:46,1280) — fine.
- Polling+push duplication: at high discovery rates UI issues many redundant `get_stats`/`get_queue_status` round-trips; DOM writes debounced but IPC is not. Debounce `loadStats()` calls from message handlers (coalesce ≤1 per ~500ms).

---

### Doc-staleness flags for synthesis
- `ui.md` "Messages sent to SW" omits `update_settings`, `sync_to_opportuni`, `import_url_batch`, `resume_email_scraping`; "~23 actions" → real = 29.
- `ui.md` "every 5 seconds" → actual 3s timer (sidepanel.js:232).
- FINDINGS §2.9, §3.3, §3.4, §3.7, §4.3 — all **still VERIFIED-open**. Appendix B/C closed items (UI-1..UI-10, UI-001/002/003, B12-1/2) confirmed present, not re-proposed.

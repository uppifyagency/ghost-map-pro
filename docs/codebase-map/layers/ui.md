# Ghost Map Pro — UI Layer Codebase Map

**Scope:** `/ui/` and `/offscreen/` directories — 17 files, ~11.7k LOC

---

## JavaScript Files (Core UI Logic)

### ui/sidepanel.js (2220 LOC)

**Purpose:** Main sidepanel controller; orchestrates 3-phase workflow (Discover → Extract → Export) with real-time stats, live monitoring of scraping jobs.

**Loaded by:** `ui/sidepanel.html` — last script in execution order (PRIMO). Depends on messaging.js, storage-modal.js, failed-modal.js, area-search-modal.js, animations.js, dev-bootstrap.js loaded first.

**Public API / exposed surface:**
- Window globals: `window.showToast()`, `window.escapeHtml()`, `window.downloadFile()`
- Phase navigation: `switchPhase(phase)`, `getMaxAvailablePhase()`
- Scraping control: `startScraping()`, `stopScraping()`, `startWebsiteExtraction()`, `pauseWebsiteExtraction()`, `startEmailScraping()`, `stopEmailScraping()`
- Data export: `exportCSV()`, `exportMD()`, `resetAll()`
- Activity feed: `addActivity()`, `renderActivities()`, `toggleActivity()`
- Live stats: `toggleLiveStatsBoard()`, `updateLiveStats()`, `stopLiveStatsPolling()`
- Settings: `openSettings()`, `closeSettings()`, `loadSettings()`, `saveSettings()`, `switchTab()`
- URL import (IO7): `setupImportHandlers()`

**DOM elements managed:**
- Main containers: `#phase1Content`, `#phase2Content`, `#phase3Content` — phase-specific sections
- Hero card: `#heroCard`, `#heroNumber`, `#emailCount`, `#websiteCount`, `#phoneCount`, `#heroSparkles`
- Phase navigation: `.phase-item`, `.phase-line`, `.phase-count` (3x)
- Phase 1 (Discover): `#startBtn`, `#stopBtn`, `#statusIndicator`, `#statusText`, `#extractWebsitesBtn`, `#pauseWebsiteBtn`, `#websiteProgressSection`, `#areaSearchBtn`, `#extractTransition`, `#queueCount`
- Phase 2 (Extract): `#emailBtn`, `#stopEmailBtn`, `#emailProgressBar`, `#emailProgressPercent`, `#emailProgressETA`, `#emailCurrentItem`, `#emailProgressLabel`, `#emailShimmer`, `#retryFailedBtn`, `#retrySection`, `#successRate`, `#avgTime`, `#failedCount`, `#failedBadge`, `#exportTransition`
- Phase 3 (Export): `#qualityArc`, `#qualityValue`, `#qualityLabel`, `#previewTotal`, `#previewEmails`, `#previewWebsites`, `#previewPhones`, `#exportCsvBtn`, `#exportMdBtn`, `#viewFailedBtn`, `#resetBtn`
- Live stats board: `#liveStatsBoard`, `#liveStatsToggle`, 18x metrics display (`#liveRuntime`, `#liveConcurrency`, etc.)
- Activity: `#activityList`, `#activityEmpty`, `#toggleActivityBtn`
- Storage: `#storageText`, `#storageFill`, `#storageDetailsBtn`
- Settings modal: `#settingsModal`, `#settingRateLimit`, `#settingMaxConcurrent`, `#settingTimeout`, `#selTitle`, `#selPhone`, `#selWebsite`, `#selAddress` (selector inputs)
- UI overlays: `#toastContainer`, `#loadingOverlay`, `#loadingMessage`

**Listeners registered:**
- Phase clicks: `.phase-item` → `switchPhase()`
- Action buttons: start/stop/extract/pause/email/export/reset/retry
- Settings: open/save/close, tab switching
- Activity: toggle
- Storage: handled by storage-modal.js (delegated)
- Failed businesses: handled by failed-modal.js (delegated)
- Area search: handled by area-search-modal.js (delegated)
- chrome.runtime.onMessage: `handleBackgroundMessage()` — listens for stats updates and progress messages
- Periodic: `statsRefreshInterval` (3s), `liveStatsInterval` (2s), window beforeunload cleanup

**Messages sent to SW:**
- `{action: 'start_scraping'}` — sent to CONTENT SCRIPT (not SW)
- `{action: 'stop_scraping'}` — sent to CONTENT SCRIPT
- `{action: 'extract_missing_websites'}` → SW
- `{action: 'pause_website_extraction'}` → SW
- `{action: 'resume_website_extraction'}` → SW
- `{action: 'start_email_scraping'}` → SW
- `{action: 'stop_email_scraping'}` → SW
- `{action: 'retry_failed_businesses'}` → SW
- `{action: 'get_stats'}` → SW
- `{action: 'get_queue_status'}` → SW
- `{action: 'export_data'}` → SW
- `{action: 'export_emails_markdown'}` → SW
- `{action: 'factory_reset'}` → SW
- `{action: 'get_live_stats'}` → SW
- `{action: 'get_autoscaler_stats'}` → SW

**Internal state:**
- `state.currentPhase` — active phase (1-3)
- `state.isMonitoring` — monitoring active
- `state.isExtractingEmails` — email extraction in progress
- `state.isExtractingWebsites` — website extraction in progress
- `state.isWebsiteExtractionPaused` — website extraction pause flag
- `state.stats` — aggregated stats (total, withEmail, withWebsite, withPhone, queue, failed, successRate, avgTime)
- `state.emailProgress`, `state.websiteProgress` — progress objects
- `state.activities` — feed array (max 100 items)
- `state.currentTabId` — tab ID where monitoring started
- `pendingImportUrls` — IO7 file import
- `statsRefreshInterval`, `liveStatsInterval` — periodic timers

**Side effects:**
- DOM mutation: progress bars, stats counters, activity feed rendering
- chrome.storage.local read/write for settings (rate limit, concurrency, timeout, selectors)
- chrome.tabs.query, chrome.tabs.sendMessage (content script messaging)
- Toast notifications (DOM toast container)
- Modal open/close (storage, failed, area search)
- window.open for CSV/Markdown download
- console logging (debug/error)

**Dependencies:**
- **internal:** ui/messaging.js (sendMessageWithTimeout), storage-modal.js, failed-modal.js, area-search-modal.js (modal open functions), animations.js (confetti, sparkles, smartTips), sidepanel-reset.js (optional)
- **external:** chrome.tabs, chrome.runtime, chrome.storage.local, fetch (for exports), Date/performance APIs

---

### ui/messaging.js (50 LOC)

**Purpose:** Shared timeout-safe message wrapper to prevent SW hang on eviction; used by sidepanel.js, storage-modal.js, failed-modal.js.

**Loaded by:** ui/sidepanel.html — PRIMO (before all other scripts that call sendMessageWithTimeout).

**Public API / exposed surface:**
- `window.sendMessageWithTimeout(message, [timeoutMs=15000])` — returns Promise; rejects with `Error('MESSAGE_TIMEOUT: ...')` on timeout.

**DOM elements managed:** None

**Listeners registered:** None

**Messages sent:** None (utility wrapper only)

**Internal state:** None (stateless IIFE)

**Side effects:** Installs `window.sendMessageWithTimeout` global.

**Dependencies:**
- **external:** chrome.runtime.sendMessage, Promise.race, setTimeout

---

### ui/storage-modal.js (460 LOC)

**Purpose:** Chrome storage breakdown modal; shows IndexedDB usage, cleanup tools, data location on Mac; injection of modal HTML + event listeners.

**Loaded by:** ui/sidepanel.html — classic script (before sidepanel.js).

**Public API / exposed surface:**
- Window functions: `window.openStorageModal()`, `window.closeStorageModal()`, `window.refreshStorageDetails()`, `window.clearOldEmailedBusinesses()`, `window.clearOldBusinesses()`, `window.confirmClearAll()`
- Modal overlay: `#storageModal`

**DOM elements managed:**
- Modal overlay: `#storageModal`
- Overview: `#detailTotalUsed`, `#detailQuota`, `#detailPercent`
- Breakdown: `#indexedDBSize`, `#businessCount`, `#chromeStorageSize`
- Cleanup buttons: `#clearOldEmailedBtn`, `#clearOldBusinessesBtn`, `#confirmClearAllBtn`
- Footer buttons: `#refreshStorageDetailsBtn`, `#closeStorageModalBtn`, `#closeStorageModalFooterBtn`

**Listeners registered:**
- `#storageDetailsBtn` → openStorageModal (via addEventListener in DOMContentLoaded)
- 6 modal buttons (header X, 3 cleanup, 2 footer) → respective handlers (DOMContentLoaded binding)
- Modal overlay click → closeStorageModal

**Messages sent to SW:**
- `{action: 'get_stats'}` → fetch for IndexedDB record count estimate
- `{action: 'get_old_emailed_business_ids', payload: {daysAgo: 7}}` → batch query
- `{action: 'delete_business_batch', urls: [...]}`  (30s timeout)
- `{action: 'get_old_business_ids', payload: {daysAgo: 30}}`
- `{action: 'clear_data'}` (60s timeout for IDB wipe)

**Internal state:** None (modal state is DOM-driven)

**Side effects:**
- DOM mutation: modal HTML injection, visibility toggle
- native alert/confirm/prompt (intentional for destructive operations — BLOCK-10 safety pattern)
- navigator.storage.estimate() (async)
- console logging

**Dependencies:**
- **internal:** ui/messaging.js (sendMessageWithTimeout via window)
- **external:** chrome.runtime.sendMessage, navigator.storage, confirm(), alert(), prompt()

---

### ui/failed-modal.js (779 LOC)

**Purpose:** Shows failed businesses breakdown with 4 categories (no email, cloudflare, error, no website); export + retry UI; modal injection.

**Loaded by:** ui/sidepanel.html — classic script.

**Public API / exposed surface:**
- Window functions: `window.openFailedModal()`, `window.closeFailedModal()`, `window.loadFailedBusinesses()`, `window.exportFailedBusinesses()`
- Modal overlay: `#failedModal`

**DOM elements managed:**
- Modal: `#failedModal`
- Summary: `#failedTotalCount`
- Category counts: `#noEmailCount`, `#cloudflareCount`, `#errorCount`, `#noWebsiteCount`
- List container: `#failedBusinessesList`
- Buttons: `#closeFailedModalBtn`, `#closeFailedModalFooterBtn`, `#exportFailedBtn`, `#retryFailedFromModalBtn`

**Listeners registered:**
- `#viewFailedBtn` or `#failedStatCard` → openFailedModal (DOMContentLoaded)
- 2 close buttons, 1 export, 1 retry (DOMContentLoaded)
- Modal overlay click → closeFailedModal

**Messages sent to SW:**
- `{action: 'get_all_businesses'}` — fetch full business list (with sendMessageWithRetry; 3 attempts)
- `{action: 'retry_failed_businesses'}` → SW

**Internal state:**
- Categorized failure arrays in memory during load (not persisted)

**Side effects:**
- DOM mutation: modal HTML injection, list rendering
- CSV download generation (in-memory Blob)
- console logging
- sendMessageWithRetry loop (exponential backoff)

**Dependencies:**
- **internal:** animations.js (not directly called, but available)
- **external:** chrome.runtime.sendMessage, Blob/URL.createObjectURL, DOMParser-like DOM manipulation

---

### ui/area-search-modal.js (750 LOC)

**Purpose:** Modal for regional grid-based business search with turbo mode (parallel tabs); progress UI with warning banners for CAPTCHA/high-fail-rate; estimates time to completion.

**Loaded by:** ui/sidepanel.html — classic script.

**Public API / exposed surface:**
- `window.openAreaSearchModal()` — opens/restores modal state
- `window.showAreaSearchWarning(payload, kind)` — displays warning banner
- Modal overlay: `#areaSearchModal`

**DOM elements managed:**
- Modal: `#areaSearchModal`
- Config view: `#areaSearchConfig`, `#turboModeToggle`, `#parallelTabsSelect`, `#areaSearchRadius`, `#areaSearchRadiusRange`, `#areaSearchKeywords`, `#areaSearchSpacing`, `#areaSearchEstimate`, `#radiusHint`, `#parallelTabsDisplay`
- Progress view: `#areaSearchProgress`, `#progressPercent`, `#progressBar`, `#progressCurrent`, `#progressTotal`, `#progressBatch`, `#progressTotalBatches`, `#progressElapsed`, `#progressRemaining`, `#batchInfo`, `#progressStatus`, `#turboIndicator`, `#parallelInfo`
- Warning banner (B12 FIX): `#areaSearchWarningBanner`, `#areaSearchWarningIcon`, `#areaSearchWarningText`
- Buttons: `#startAreaSearchBtn`, `#pauseAreaSearchBtn`, `#cancelAreaSearchBtn`, `#closeAreaSearchBtn`

**Listeners registered:**
- Config inputs: city, radius, keywords, spacing → updateEstimate()
- Turbo toggle → show/hide turbo settings, updateEstimate()
- Parallel select → updateEstimate()
- Start/pause/cancel/close buttons
- Modal overlay click → closeAreaSearchModal()
- chrome.runtime.onMessage for area_search_progress, area_search_complete, area_search_warning, area_search_captcha_detected (case-dispatch)

**Messages sent to SW:**
- `{action: 'get_area_search_status'}` → check if search running (on open)
- `{action: 'start_area_search', payload: {city, radiusKm, keywords, spacingKm, parallelTabs, turboMode}}` → start
- `{action: 'pause_area_search'}` / `{action: 'resume_area_search'}` → pause/resume
- `{action: 'stop_area_search'}` → cancel
- `{action: 'get_stats'}` — trigger in handleComplete (background refresh)

**Internal state:**
- `_areaSearchWarningTimer` — auto-hide timer for warning banner (debounced, min 8s display)
- Modal UI state is DOM-driven (config vs. progress view toggle)

**Side effects:**
- DOM mutation: modal HTML injection, config/progress view toggle, progress bar animation, stats update
- chrome.runtime.sendMessage (async, Promise-based)
- chrome.runtime.onMessage listener
- console logging
- alert() for user feedback
- `_areaSearchWarningTimer` setTimeout

**Dependencies:**
- **internal:** animations.js (not directly)
- **external:** chrome.runtime, Promise, Math (estimate calcs)

---

### ui/welcome.js (27 LOC)

**Purpose:** Onboarding page; single button opens Google Maps in new tab and closes welcome window.

**Loaded by:** ui/welcome.html

**Public API / exposed surface:**
- `getStarted()` — click handler

**DOM elements managed:**
- `#getStartedBtn`

**Listeners registered:**
- `#getStartedBtn` click → getStarted()

**Messages sent:** None

**Internal state:** None

**Side effects:**
- chrome.tabs.create (opens Google Maps)
- window.close()

**Dependencies:**
- **external:** chrome.tabs

---

### ui/animations.js (466 LOC)

**Purpose:** UI micro-interactions; confetti, sparkles, counters, ripple effects, skeleton loaders, pulse/slide animations, smart tips (disabled/placeholder).

**Loaded by:** ui/sidepanel.html — early script (before sidepanel.js).

**Public API / exposed surface:**
- `window.GhostMapAnimations` object with:
  - `AnimatedCounter` — class for smooth number transitions
  - `confetti(options)` — particle effect (debounced + concurrent limit)
  - `createSparkles(container, count)` — hero card sparkle burst
  - `smartTips` — placeholder (dead code removed, backward compat stub)
  - `SmartTips` — class placeholder
  - `pulseElement()`, `slideIn()`, `slideOut()`, `animateProgressBar()` — element animations
  - `formatNumber()`, `formatDuration()`, `typewriter()`, `setLoadingState()`, `createSkeleton()` — utilities

**DOM elements managed:** None directly; operates on caller-provided elements.

**Listeners registered:**
- Global click listener for ripple effect (delegated to `.btn` elements)
- Keyframe animations via style injection

**Messages sent:** None

**Internal state:**
- `_lastConfettiAt`, `_activeConfettiContainers` — debounce + concurrent limit tracking

**Side effects:**
- DOM mutation: injects global style tags (animations, ripple CSS, skeleton)
- requestAnimationFrame for counters + animations
- setTimeout for confetti cleanup
- console logging

**Dependencies:**
- **external:** document.createElement, requestAnimationFrame, setTimeout, Math, performance.now

---

### ui/dev-bootstrap.js (114 LOC)

**Purpose:** Dev logger bridge for unpacked extensions; monkey-patches console.* and sends batched logs to local HTTP endpoint (127.0.0.1:9876/log).

**Loaded by:** ui/sidepanel.html — PRIMO (first script, before all others).

**Public API / exposed surface:**
- Monkey-patched: `console.log`, `console.info`, `console.warn`, `console.error`, `console.debug`
- Installed for backward compat: `window.__gmpOrigConsoleWarn`

**DOM elements managed:** None

**Listeners registered:**
- `window.onerror` — unhandled JS errors
- `window.onunhandledrejection` — unhandled promise rejections

**Messages sent:** HTTP POST batches to `http://127.0.0.1:9876/log` (dev server only, NOT production).

**Internal state:**
- `buffer` — log batch array (max 5000 entries)
- `timer` — batch debounce timer (100ms)
- `fails` — failed requests counter (kill after 5)
- `alive` — flag to disable after repeated failures

**Side effects:**
- Monkey-patches console methods (orig functions called after logging)
- HTTP fetch to local dev endpoint
- Sets `window.__gmpOrigConsoleWarn` global
- No-op on production (update_url check)

**Dependencies:**
- **external:** chrome.runtime.getManifest, fetch, AbortController, JSON, setTimeout

---

### ui/sidepanel-reset.js (46 LOC)

**Purpose:** Helper module (export) for website extraction state reset in factory reset flow; prevents dead code duplication in resetAll().

**Loaded by:** Not currently loaded (module export unused in current build). Intended for future modularization or circular dependency resolution.

**Public API / exposed surface:**
- `export function resetWebsiteExtractionState(state, elements)` — resets website progress state and UI

**DOM elements managed:** Operates on passed-in `elements` object (websiteProgressSection, websiteProgressBar, websiteProgressPercent, websiteProgressStats, websiteProgressMessage, missingWebsiteBadge).

**Listeners registered:** None

**Messages sent:** None

**Internal state:** None

**Side effects:** DOM style mutations (display, width, textContent)

**Dependencies:**
- **internal:** none (stateless utility)
- **external:** none

---

## Offscreen Document

### offscreen/parser.js (577 LOC)

**Purpose:** Runs in isolated offscreen document context; parses HTML (via DOMParser) to extract emails, social links, contact forms, Italian tax codes (P.IVA, Codice Fiscale); handles Cloudflare-obfuscated email decoding (R7 TIER A).

**Loaded by:** offscreen/index.html as ES module (`<script type="module" src="parser.js"></script>`).

**Public API / exposed surface:**
- Message listener: `chrome.runtime.onMessage` receives `{action: 'parse_html', target: 'offscreen', payload: {html, url}}`
- Response payload: `{success: true, data: {url, emails[], socialLinks{}, contactForm, contactLinks[], italianTaxCodes}, parseTimeMs}`
- Exports (for testing): `EMAIL_BLACKLIST`, `VALID_TLDS`, `PARSER_CONFIG`
- Diagnostic console logs on parse completion

**DOM elements managed:** None directly; DOMParser creates transient DOM for parsing only.

**Listeners registered:**
- `chrome.runtime.onMessage` — filters on `message.target === 'offscreen'`
- Validates sender extension ID (B7-4 fix: defense-in-depth)
- Handles: `parse_html` (async), `ping` (sync)

**Messages sent:** None (response-only via sendResponse callback)

**Internal state:**
- `logger` object with level filtering (OFF-003 FIX: 'warn' default in production)
- `domParser` singleton (BLOCK-6 FIX: reuse instance)
- Cloudflare hex decoder stateless

**Side effects:**
- DOMParser.parseFromString() — synchronous DOM parse (M3-002 timeout at caller level: 15s race in SW)
- navigator memory use during parse (5MB limit enforced)
- console logging (respects log level)

**Dependencies:**
- **internal:** lib/config.js (`import { CONFIG }`)
- **external:** chrome.runtime, DOMParser, RegExp, String methods, Set

**Public functions exposed:**
- `parseHTML(html, url)` — main entry point called from listener
- `cleanTLD(email)` — CO-11 FIX: subdomain-aware TLD cleanup
- `decodeCloudflareHex(hex)` — R7 TIER A: obfuscated email decoder
- `extractEmails(doc)` — email parsing with multi-strategy cleaning
- `extractSocialLinks(doc)` — BLOCK-9 FIX: arrays of ALL social links per platform
- `findContactForm(doc)` — keyword-based contact form detection
- `extractContactLinks(doc, baseUrl)` — keyword-based internal link extraction
- `extractItalianTaxCodes(doc)` — P.IVA + Codice Fiscale regex extraction

**Sender validation:** `chrome.runtime.id` against message.sender.id (B7-4 fix)

---

## HTML Files

### ui/sidepanel.html (723 LOC)

**Structure:** Main extension sidepanel UI root.

**Scripts loaded (in order):**
1. `design-system.css` (link)
2. `sidepanel.css` (link)
3. `dev-bootstrap.js` — PRIMO (dev logger, monkey-patch console)
4. `messaging.js` — shared sendMessageWithTimeout global
5. `animations.js` — GhostMapAnimations global
6. `welcome.js` (loaded but only for welcome page)
7. `storage-modal.js` — modal HTML injection + listeners
8. `failed-modal.js` — modal HTML injection + listeners
9. `area-search-modal.js` — modal HTML injection + listeners
10. `sidepanel.js` — MAIN controller (last, depends on all above)

**Top-level containers:**
- `.app-container` — root layout
- `.ambient-bg` — CSS background animation
- `<header>` — logo, status, settings, global reset
- `.phase-nav` — 3-phase step indicator (Discover | Extract | Export)
- `.hero-card#heroCard` — main stats display (total, substats)
- `<main class="main-content">` — 3 phase sections
  - `#phase1Content` — monitoring + website extraction + area search + import
  - `#phase2Content` — email extraction + stats + live board + retry
  - `#phase3Content` — quality gauge + export preview + export buttons + reset
- `.activity-feed` — recent activity log (hidden by default)
- `.storage-info` — Chrome storage bar (footer)
- `#settingsModal` — injected by sidepanel.js (settings form)
- `#toastContainer` — notifications
- `#loadingOverlay` — full-page loader

**Modal overlays (injected by modal JS files):**
- `#storageModal` (storage-modal.js)
- `#failedModal` (failed-modal.js)
- `#areaSearchModal` (area-search-modal.js)

---

### ui/welcome.html (133 LOC)

**Structure:** First-run onboarding page.

**Scripts loaded:**
- `welcome.css` (link)
- `welcome.js` (classic script)

**Top-level containers:**
- `.app-container` — root layout
- `.welcome-content` — centered card
  - `.logo-section` — logo + title
  - `.features-card` — 6 feature items (6x `<div class="feature-item">`)
  - `.steps-card` — quick start steps
  - `.warning-box` — legal warning
  - `#getStartedBtn` — CTA

---

### offscreen/index.html (10 LOC)

**Structure:** Minimal, loads only parser.js as ES module.

**Scripts loaded:**
- `parser.js` (ES module `<script type="module">`)

**Top-level containers:** None (body is empty per BLOCK-6 FIX).

---

## CSS Files

### ui/sidepanel.css (2582 LOC)

**Purpose:** Main sidepanel theme; glassmorphism design system, dark mode, animations, component styles (cards, buttons, progress bars, modals, phase nav).

**Scope:** Styles `.app-container`, header, `.phase-nav`, `.hero-card`, `.action-card`, `.progress-*`, `.phase-content`, `.modal-*`, `.btn` variants, `.toast-*`, `.activity-*`, `.storage-*`, `.live-stats-*`, color vars (--slate-*, --primary-*, --success-*, etc.), animation keyframes (@keyframes fade-in, slide-down, pulse, glow).

---

### ui/design-system.css (647 LOC)

**Purpose:** Global design tokens and component library; utility classes, semantic color palette, typography scale, spacing/sizing scales, common component patterns (badges, alerts, forms).

**Scope:** CSS custom properties (`--color-*`, `--bg-*`, `--border-*`, `--shadow-*`, `--text-*`, `--spacing-*`), font-family declarations (Plus Jakarta Sans, Inter), form input styles, utility classes (`.badge`, `.alert-box`, `.loading-spinner`).

---

### ui/welcome.css (299 LOC)

**Purpose:** Welcome page specific theme; centered card layout, feature grid, step list styling.

**Scope:** `.welcome-content`, `.logo-section`, `.features-card`, `.feature-item`, `.steps-card`, `.steps-list`, `.warning-box`, `.btn-cta`, `.footer` — minimal, overrides base design-system defaults.

---

## UI → SW Message Catalog

**Flat list of all `chrome.runtime.sendMessage({type: 'X'})` or `{action: 'X'}` patterns found across ui/ JS files:**

| Action | Source File | Direction | Description |
|--------|-------------|-----------|-------------|
| `start_scraping` | sidepanel.js | → Content Script | Start monitoring on Maps tab |
| `stop_scraping` | sidepanel.js | → Content Script | Stop monitoring |
| `extract_missing_websites` | sidepanel.js | → SW | Batch website extraction from scraped listings |
| `pause_website_extraction` | sidepanel.js | → SW | Pause ongoing website extraction |
| `resume_website_extraction` | sidepanel.js | → SW | Resume paused extraction |
| `start_email_scraping` | sidepanel.js | → SW | Begin email scraping from websites |
| `stop_email_scraping` | sidepanel.js | → SW | Stop email extraction |
| `retry_failed_businesses` | sidepanel.js, failed-modal.js | → SW | Retry businesses with extraction failures |
| `get_stats` | sidepanel.js, storage-modal.js, area-search-modal.js | → SW | Fetch aggregated scraping stats (total, queue, failed, etc.) |
| `get_queue_status` | sidepanel.js | → SW | Fetch pending/failed counts |
| `export_data` | sidepanel.js | → SW | Export full CSV of scraped data |
| `export_emails_markdown` | sidepanel.js | → SW | Export emails as markdown |
| `factory_reset` | sidepanel.js | → SW | Wipe all scraped data and state |
| `get_live_stats` | sidepanel.js | → SW | Fetch real-time scraping metrics (runtime, speeds, errors) |
| `get_autoscaler_stats` | sidepanel.js | → SW | Fetch AutoScaler concurrency + scale metrics |
| `get_old_emailed_business_ids` | storage-modal.js | → SW | Query businesses >7 days old with emails (cleanup) |
| `delete_business_batch` | storage-modal.js | → SW | Delete businesses by URL batch |
| `get_old_business_ids` | storage-modal.js | → SW | Query businesses >30 days old (cleanup) |
| `clear_data` | storage-modal.js | → SW | Full factory reset (clears IndexedDB) |
| `get_all_businesses` | failed-modal.js | → SW | Fetch all business records for failure analysis |
| `get_area_search_status` | area-search-modal.js | → SW | Check if area search job is running |
| `start_area_search` | area-search-modal.js | → SW | Start regional grid search |
| `pause_area_search` | area-search-modal.js | → SW | Pause active area search |
| `resume_area_search` | area-search-modal.js | → SW | Resume paused area search |
| `stop_area_search` | area-search-modal.js | → SW | Cancel area search job |
| `parse_html` | offscreen/parser.js | ← SW (receives) | Request offscreen document to parse HTML; target='offscreen' |
| `ping` | offscreen/parser.js | ← SW (receives) | Health check; returns `{status: 'alive', timestamp}` |

**Inbound messages to UI (from SW via chrome.runtime.onMessage):**

| Message Action | Source | Handler |
|---|---|---|
| `stats_update` | SW | sidepanel.js: `handleBackgroundMessage()` → `loadStats()` |
| `area_search_progress` | SW | area-search-modal.js: `updateProgressUI()` |
| `area_search_complete` | SW | area-search-modal.js: `handleComplete()` |
| `area_search_warning` | SW | area-search-modal.js: `showAreaSearchWarning()` (B12 FIX) |
| `area_search_captcha_detected` | SW | area-search-modal.js: `showAreaSearchWarning()` (B12 FIX, captcha variant) |

---

## Summary

The UI layer is a three-phase workflow controller (Discover → Extract → Export) with modular modal subsystems for storage management, failure analysis, and regional search. All scripts use a shared timeout-safe messaging helper to prevent service worker eviction hangs. The offscreen parser handles HTML extraction (emails, tax codes, social links) in an isolated context. Side panels use glassmorphic dark-mode styling with extensive animations and micro-interactions for user feedback. All inter-process communication is strictly action-based with typed payloads; the UI never mutates backgrounds or calls content scripts except via carefully gated tab messaging.

EOF
echo "Markdown file created successfully"

# ui/sidepanel.js (2333 LOC)

> **Role:** Main UI controller for the Chrome MV3 side panel. Drives a 3-phase workflow (Phase 1 Discover → Phase 2 Extract → Phase 3 Export). Owns all phase sections, the hero card, the activity feed, the settings + opportuni tabs, and the live-stats board. Sends action requests to the background SW (via `sendMessageWithTimeout`) and to the active content script (raw `chrome.tabs.sendMessage`). Listens to broadcasts from the SW (`chrome.runtime.onMessage`) and reflects state in DOM. Modal logic for `storage-modal`, `failed-modal`, and `area-search-modal` is delegated to sibling UI files; this file only opens them or reacts to their callbacks.
> **Hotspot:** 14 commits / 2220 LOC.

---

## Module-level

### Imports
- No ES module imports. Pure global-script (`<script src=...>` order matters).
- Reads `window.sendMessageWithTimeout` (installed by `ui/messaging.js` loaded earlier — UI-3 fix, line 208).
- Reads `window.GhostMapAnimations` (sparkles, confetti, smartTips) lazily (line 877, 1044, 990).
- Exports an API onto `window.GhostMapUI = { showToast, showLoading, hideLoading, addActivity, loadStats, switchPhase }` (line 2129).

### Constants
- `DEBOUNCE_MS = 500` — click-debounce window for start/stop monitoring (M7-RACE1).
- `RUN_RESYNC_TIMEOUT_MS = 4000` (line 240, M16) — bounded timeout for the boot-time run-state resync so a hung SW can't stall listener registration for the wrapper's 15s default.
- `state.MAX_ACTIVITIES = 100` — activity feed cap (line 46, P3-006 fix).
- `CONFIG_DEFAULTS` (local to `loadSettings`, line 1423): `{ rateLimit:12, maxConcurrent:5, timeout:30 }` — synced with `lib/config.js` CONFIG.rateLimits.emailScraping.
- `STORAGE_KEY = 'opportuni_settings'`, `AUTH_KEY = 'opportuni_auth'` (line 2142–2143, in the Opportuni IIFE).
- Periodic intervals: `3000ms` stats refresh (line 232), `2000ms` live-stats poll (line 1313).
- `5000` URL cap per import (`urls.slice(0, 5000)`, line 2089).

### Module-level state
- `let statsRefreshInterval = null` — id of the 3s stats poll (line 13, UI-004).
- `let pendingImportUrls = []` — staged URLs from file-import preview (line 16, IO7).
- `const state` (line 18–49) — single source of UI truth:
  - `currentPhase` (1|2|3), `isMonitoring`, `isExtractingEmails`, `isExtractingWebsites`, `isWebsiteExtractionPaused`
  - `activityExpanded`, `stats` (total/withEmail/withWebsite/withPhone/queue/failed/successRate/avgTime)
  - `emailProgress`, `websiteProgress` (each `{current,total,percent}`)
  - `activities[]`, `previousTotal`, `currentTabId` (the Maps tab id captured at `startScraping`, UI-7)
  - `_lastCircuitOpen` (edge-trigger marker for phase-2 heartbeat, line 1684)
- `let updateStatsTimeout = null` — debouncer for `updateStats` (line 845, MED-017).
- `let liveStatsInterval = null` — id of the 2s live-stats poll (line 1291).

### DOM element references
All cached at script load into the `elements` registry (lines 54–186). Categories:
- **Phase nav:** `phaseItems`, `phaseLines`, `phaseContents`, `phaseCounts{1,2,3}`.
- **Header:** `statusIndicator`, `statusText`, `settingsBtn`, `globalResetBtn`.
- **Hero card:** `heroCard`, `heroNumber`, `emailCount`, `websiteCount`, `phoneCount`.
- **Phase 1 (Discover):** `startBtn`, `stopBtn`, `extractWebsitesBtn`, `pauseWebsiteBtn`, `missingWebsiteBadge`, `websiteProgressSection`+`Bar`+`Percent`+`Stats`+`Message`, `areaSearchBtn`, `extractTransition`, `queueCount`, `goToExtractBtn`.
- **Phase 2 (Extract):** `emailBtn`, `stopEmailBtn`, `emailProgressSection`+`Bar`+`Percent`+`Stats`+`ETA`+`Label`, `emailCurrentItem`/`Text`, `emailShimmer`, `successRate`, `avgTime`, `failedCount`, `failedStatCard`, `retrySection`/`retryFailedBtn`/`retryCount`, `exportTransition`, `goToExportBtn`.
- **Live stats board:** `liveStatsToggle`/`Board` and ~15 numeric tile elements (runtime, req-finished/total, retried, emails, rate, speed, downloaded bytes, CF blocks, rate-limits, timeouts, sessions retired/created, memory, autoscaler tiles).
- **Phase 3 (Export):** `qualityArc`, `qualityValue`, `qualityLabel`, `previewTotal/Emails/Websites/Phones`, `exportCsvBtn`, `exportMdBtn`, `viewFailedBtn`, `failedBadge`, `resetBtn`.
- **Activity:** `activityList`, `activityEmpty`, `toggleActivityBtn`.
- **Storage:** `storageText`, `storageFill`, `storageDetailsBtn` (handled in `storage-modal.js`).
- **Toast + loading:** `toastContainer`, `loadingOverlay`, `loadingMessage`.
- **Settings modal:** `settingsModal`, `closeSettingsBtn`, `cancelSettingsBtn`, `saveSettingsBtn`, `settingRateLimit`, `settingMaxConcurrent`, `settingTimeout`, `tabBtns`, `tabContents`.
- **Selectors tab:** `selTitle`, `selPhone`, `selWebsite`, `selAddress` (custom GMaps DOM-selector overrides → `userConfig.selectors`).

---

## DOM lifecycle

### `DOMContentLoaded` handler
Two listeners are registered at the very bottom:
1. `document.addEventListener('DOMContentLoaded', initialize)` (line 2126) — primary boot.
2. A second `DOMContentLoaded` inside the `wireOpportuniTab` IIFE (line 2145) — wires the optional Opportuni cloud-sync settings tab. Both run on the same event.

`initialize()` (line 261) wraps boot in a try/catch (BLOCK-2 / MED-015):
- Calls `setupEventListeners()`.
- Awaits `loadStats()` then `loadSettings()`.
- Awaits `resyncEmailRunState()` (M16, line 278) — restores the run-active UI if an email-scraping run is still live in the SW. Deliberately awaited BEFORE the push listener registers, so a fresher push can never be overwritten by a stale resync response.
- Registers `chrome.runtime.onMessage.addListener(handleBackgroundMessage)`.
- Starts `statsRefreshInterval = setInterval(loadStats, 3000)`.
- Registers `beforeunload` cleanup (clears `liveStatsInterval` + `statsRefreshInterval`).
- On exception: clears `document.body` and renders a safe XSS-free "Initialization Error" with a Reload button (UI-001 fix, lines 248–273; uses `createElement` + `textContent`, **not** innerHTML).

### Phase transitions
- `switchPhase(phase)` (line 378) — sets `state.currentPhase`, toggles `.active`/`.completed` classes on `.phase-item` items, lights up `.phase-line` separators up to `phase-1`, and reveals `#phase{N}Content`. On phase 3 it lazily refreshes `updateQualityGauge()` + `updateExportPreview()`.
- Gated by `getMaxAvailablePhase()` (line 411): phase 1 only if `state.stats.total === 0`, otherwise all three phases are clickable.
- Auto-promotions: `extractTransition` (Phase 1 → 2 CTA) shown when `state.stats.queue > 0`; `exportTransition` (Phase 2 → 3 CTA) shown on email-progress completion or `email_scraping_finished` broadcast.
- Reset path always returns to Phase 1 (`resetAll()` line 1219).

### Cleanup / reset
- `beforeunload` listener (line 236) — clears both polling intervals.
- `resetAll()` (line 1158) — clears state, resets all progress bars, clears badges, switches to Phase 1, clears activities. Called via `confirmReset()` (line 1152) which fires a native `confirm()` dialog from either `elements.resetBtn` (Phase 3) or `elements.globalResetBtn` (header).

---

## Functions

### `resyncEmailRunState()` — line 242 (M16 FIX, 2026-08-18)
- **Visibility:** top-level
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>` (never rejects — internal try/catch)
- **Side effects:** on active run sets `state.isExtractingEmails = true` + `updateEmailExtractionUI(true)`.
- **Calls:** `sendMessageWithTimeout({ action: 'get_queue_status' }, RUN_RESYNC_TIMEOUT_MS)` (existing pure-read SW action → `jobQueue.getStatus()`), `updateEmailExtractionUI`.
- **Called by:** `initialize()` — awaited BEFORE `handleBackgroundMessage` registration (race guard).
- **Notes:** M16 (ATOMIC_DATAFLOW_MAP §4): pre-fix, reopening the sidepanel during an active email-scraping run showed Idle with Start enabled (post-S6 a duplicate Start got `already_running` but the UI stayed incoherent). Active = `(pending + active + backoff) > 0 && isPaused !== true`: `backoff` counts as live work (R2-F1), while `isPaused` wins because the user Stop is `jobQueue.pause()` with jobs left queued — resyncing that to "running" would undo the Stop. Timeout / SW unreachable ⇒ default Idle (pre-fix behavior). Progress numbers are not restored here: `phase2_heartbeat` (2s cadence) repopulates the bar right after the listener registers. Mirrors the area-search modal's `get_area_search_status` resync (UI-5). Test: `tests/run-m16-sidepanel-run-resync-node.mjs`.

### `initialize()` — line 261
- **Visibility:** top-level
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>`
- **Side effects:** DOM (error fallback), `chrome.runtime.onMessage.addListener`, `setInterval`, `window.addEventListener('beforeunload')`.
- **Calls:** `setupEventListeners`, `loadStats`, `loadSettings`, `resyncEmailRunState` (M16), `handleBackgroundMessage`.
- **Called by:** `DOMContentLoaded`.
- **Notes:** Defense-in-depth XSS-safe error UI (UI-001). Error boundary BLOCK-2 / MED-015. Ordering contract (M16): `resyncEmailRunState()` settles before the push listener registers.

### `createDebouncedClickHandler(handler, btn)` — line 285
- **Visibility:** top-level (factory).
- **Async:** no (returns sync handler that internally awaits `Promise.resolve(handler())`).
- **Params:** `handler:Function`, `btn:HTMLButtonElement`.
- **Returns:** `Function` (the debounced wrapper).
- **Side effects:** disables `btn` for `DEBOUNCE_MS = 500ms` after a click.
- **Called by:** wires `startBtn` + `stopBtn` (line 318–319) — M7-RACE1.

### `setupEventListeners()` — line 306
- **Visibility:** top-level
- **Side effects:** attaches every static listener on the document.
- **DOM elements touched:** all phase buttons, phase items, settings buttons, tab buttons, activity toggle, import handlers (via `setupImportHandlers`).
- **Called by:** `initialize()`.
- **Notes:** `failedStatCard` + `viewFailedBtn` click are deliberately **not** wired here — `failed-modal.js` owns them (line 341, 346). `storageDetailsBtn` likewise belongs to `storage-modal.js` (line 357).

### `switchPhase(phase)` — line 378
- **Visibility:** top-level (also exported on `window.GhostMapUI`).
- **Params:** `phase:number` (1|2|3).
- **Side effects:** mutates `.phase-item`, `.phase-line`, `.phase-content` classes; reveals `#phase{N}Content`.
- **Calls:** `updateQualityGauge`, `updateExportPreview` (only if phase===3).
- **Called by:** phase-nav clicks (line 312), Phase-1→2 CTA (line 324), Phase-2→3 CTA (line 331), `resetAll()` (line 1219).

### `getMaxAvailablePhase()` — line 411
- **Returns:** `1` if no businesses yet, else `3`.
- **Called by:** phase-nav click guard (line 311).

### `startScraping()` — line 419
- **Async:** yes. **Sends to:** the active **content script** (not the SW).
- **Side effects:** sets `state.currentTabId`, flips monitoring UI, toast, activity.
- **Outgoing:** `chrome.tabs.sendMessage(tab.id, { action: 'start_scraping' })`.
- **Guards:** active tab must contain `google.com/maps`.
- **Calls:** `showToast`, `updateMonitoringUI`, `addActivity`.
- **Called by:** debounced click on `startBtn`.

### `stopScraping()` — line 459
- **Async:** yes. **Sends to:** content script of the tab that started monitoring (NOT the focused tab — UI-7 fix at lines 461–479).
- **Side effects:** clears `state.currentTabId`, flips monitoring UI.
- **Outgoing:** `chrome.tabs.sendMessage(state.currentTabId, { action: 'stop_scraping' })`.
- **Calls:** `updateMonitoringUI`, `showToast`, `addActivity`.
- **Notes:** Falls back to the active tab if no `currentTabId` was recorded (defensive, e.g. SW eviction). Wrapped in try/catch on the send so a closed tab doesn't block the UI flip.

### `updateMonitoringUI(isActive)` — line 505
- **Side effects:** toggles `startBtn`/`stopBtn` disabled state, status indicator + text, rewrites button inner HTML (SVG + label).

### `startWebsiteExtraction()` — line 529
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'extract_missing_websites' })`.
- **Side effects:** optimistic pause-button enable, shows progress section; on `response.processed !== undefined` writes results into `updateWebsiteProgress` and reloads stats; on failure resets the button.
- **Notes:** C3-003 "State After Await" fix at lines 540–549 — only sets `state.isExtractingWebsites` AFTER backend confirmation. Treats the response as final (synchronous-completion semantics), then immediately flips back to `false`.

### `pauseWebsiteExtraction()` — line 609
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'pause_website_extraction' })` OR `{ action: 'resume_website_extraction' }`.
- **Side effects:** toggles `state.isWebsiteExtractionPaused`, swaps button label between Pause/Resume.

### `updateWebsiteProgress(progress)` — line 638
- **Side effects:** updates `state.websiteProgress`, writes bar width / `%` / current/total / message.
- **Called by:** local extraction handler, `website_progress` broadcast, `website_extraction_progress` broadcast.

### `startEmailScraping()` — line 649
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'start_email_scraping' })`; on `already_running` also sends `{ action: 'resume_email_scraping' }`.
- **Branches:** `no_targets` → warning toast and reset; `started` / `already_running` → flip UI on.
- **Calls:** `updateEmailExtractionUI`, `showToast`, `addActivity`.

### `stopEmailScraping()` — line 702
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'stop_email_scraping' }`.
- **Side effects:** sets `state.isExtractingEmails = false`, calls `updateEmailExtractionUI(false)`.

### `retryFailedBusinesses()` — line 714
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'retry_failed_businesses' }`. (P3-002)
- **Side effects:** disables/re-enables retry button, hides retry section on success, toasts result.

### `updateEmailExtractionUI(isActive)` — line 749
- **Side effects:** toggles `emailBtn`/`stopEmailBtn` enabled state, shimmer animation, status indicator/text.

### `updateEmailProgress(progress)` — line 771
- **Side effects:** updates `state.emailProgress`, bar/percent/stats/ETA/currentItem.
- **Auto-complete:** if `percent>=100 && current>=total && isExtractingEmails` then after 1.5s delay flips off and reveals `exportTransition` (line 790–802).

### `openAreaSearch()` — line 815
- **Side effects:** sets `#areaSearchModal` `display:flex`. The modal itself is owned by `area-search-modal.js`.

### `loadStats()` — line 825
- **Async:** yes. **Sends to:** SW.
- **Outgoing (parallel):** `{ action: 'get_stats' }` + `{ action: 'get_queue_status' }` via `sendMessageWithTimeout` (B9-2 fix — line 827).
- **Calls:** `updateStats(stats, queueStatus)`.
- **Called by:** initialize, every 3s timer, post-import, post-reset, every relevant broadcast handler.

### `updateStats(stats, queueStatus)` — line 846
- **Side effects:** schedules `updateStatsDebounced` 100ms later (BLOCK-7 / MED-017).

### `updateStatsDebounced(stats, queueStatus)` — line 854
- **Side effects:** populates `state.stats`, animates hero number, triggers sparkles/confetti, updates phase counts, queue/extract transition, success rate, avg time, failed badge, retry section, missing-website badge (UI-10 fix uses `??` + `Math.max(0,...)` at lines 957–960), storage bar, and `updateExportPreview()` when on phase 3.
- **Calls:** `animateCounter`, `checkMilestone`, `showContextualTip`, `updateExportPreview`.

### `showContextualTip()` — line 989
- **Side effects:** dispatches one of four `GhostMapAnimations.smartTips.show(...)` calls based on state thresholds (first 10 / ready-extract / high-failure / ready-export).

### `animateCounter(element, from, to)` — line 1018
- **Side effects:** rAF loop, 500ms easeOutCubic interpolation on `element.textContent`.

### `checkMilestone(count)` — line 1038
- Triggers confetti via `window.GhostMapAnimations.confetti` for {10,25,50,100,250,500,1000}.

### `updateQualityGauge()` — line 1057
- **Side effects:** computes weighted score (email 40% + website 30% + phone 30%), updates SVG `strokeDasharray`, label text + color.

### `updateExportPreview()` — line 1083
- **Side effects:** updates the four `previewX` counters in Phase 3.

### `exportCSV()` — line 1093
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'export_data' }`.
- **Calls:** `showLoading`, `downloadFile`, `showToast`, `hideLoading`.
- **BUG-6 (2026-07-07):** the success toast reads `response.count` with `??` (not `||`) so a truthful `0` (every row dropped) is shown rather than falling back to `state.stats.total`. When `response.discarded > 0` it appends `(N discarded out of radius)`. `count` is now the POST-filter row total returned by `exportData` — it matches the rows actually in the CSV, not the pre-filter DB total.

### `exportMD()` — line 1114
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'export_emails_markdown' }`.
- **Branches:** `success` → download; `no_emails` → info toast; else throw.

### `downloadFile(content, filename, mimeType)` — line 1136
- Blob → `URL.createObjectURL` → invisible `<a download>` click → `revokeObjectURL`.
- **EXP-03 (2026-06-09):** prepends a UTF-8 BOM (`﻿`) when `mimeType` is CSV — detected via `/csv/i.test(mimeType || '')` (L1142) — so Excel opens the export as UTF-8 instead of garbling accents (`Caffè` → `CaffÃ¨`). Guard skips re-adding the BOM if `content` already starts with one, and only applies for string CSV payloads (L1143–1145). Markdown (and any non-CSV mime) is left untouched.

### `confirmReset()` — line 1152
- **Side effects:** native `confirm()` → `resetAll()`. Wired to both `resetBtn` and `globalResetBtn`.

### `resetAll()` — line 1158
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'factory_reset' }`.
- **Side effects:** zeroes `state`, resets every progress bar/percent/stat label/badge, hides export transition, switches to Phase 1, re-renders activities, toast. Also resets website extraction state (M7-MISS7).

### `addActivity(activity)` — line 1236
- Inserts `{id, ...activity, time:'now'}` at head of `state.activities`; caps to `MAX_ACTIVITIES`; re-renders.

### `renderActivities()` — line 1251
- **Side effects:** rebuilds `activityList.innerHTML` with up to 5 (collapsed) or 20 (expanded) items.
- **Notes:** all interpolated values are passed through `escapeHtml` (line 1265–1266). The `getStatusIcon` output is a controlled enum — safe.

### `getStatusIcon(status)` — line 1272
- Returns `'✓' | '⚠' | '✕' | '○'`.

### `toggleActivity()` — line 1281
- Toggles `state.activityExpanded` + class + button label, re-renders.

### `toggleLiveStatsBoard()` — line 1293
- Shows/hides `liveStatsBoard`; toggles 2s `liveStatsInterval = setInterval(updateLiveStats, 2000)`.

### `updateLiveStats()` — line 1317
- **Async:** yes. **Sends to:** SW (two calls).
- **Outgoing:** `{ action: 'get_live_stats' }` then `{ action: 'get_autoscaler_stats' }`.
- **Side effects:** writes every live tile (runtime, finished/total, retried, emails+rate, speed, downloaded bytes, CF blocks, rate-limits, timeouts, sessions retired/created, peak memory MB, concurrency, success rate, scaleUps/scaleDowns).

### `stopLiveStatsPolling()` — line 1391
- Clears `liveStatsInterval`, hides the board, drops `.active` from the toggle.
- **Called by:** `email_scraping_finished` broadcast (line 1743).

### `openSettings()` / `closeSettings()` — lines 1408 / 1412
- Show/hide `settingsModal`.

### `loadSettings()` — line 1416
- **Async:** yes. Reads `chrome.storage.local` keys `ghostMapSettings`, `userConfig`, `ghostmap_feature_flags`. Falls back to `CONFIG_DEFAULTS`. Hydrates rate-limit / max-concurrent / timeout + the four selector inputs.

### `saveSettings()` — line 1455
- **Async:** yes. Validates + persists `ghostMapSettings` + `userConfig.selectors` to `chrome.storage.local`. Then **sends:** `sendMessageWithTimeout({ action:'update_settings', settings })`. Closes modal + toasts.

### `switchTab(tabId)` — line 1499
- Toggles `.active` on tab buttons; sets `display:block` only on matching `tab-{id}` content.

### `showToast(message, type)` — line 1512
- Creates `<div class="toast {type}">`, appends to `toastContainer`, auto-removes after 3s (with 200ms fade class).
- **Exported:** yes, via `window.GhostMapUI.showToast`.

### `showLoading(message)` / `hideLoading()` — lines 1528 / 1533
- Show/hide `loadingOverlay` and set its message text.

### `handleBackgroundMessage(message, sender, sendResponse)` — line 1540
- **The SW → UI message-dispatch center.** See "Incoming broadcasts" section.
- Returns `false` for unhandled messages so other listeners (e.g. area-search-modal) can claim the response slot (UI-6 fix — lines 1868–1890).
- Filters `message.target === 'offscreen'` (line 1543) so offscreen-bound traffic is ignored.
- Filters `log_message` from console-trace noise (lines 1547–1556) but still processes its payload for the activity feed.

### `setupImportHandlers()` — line 1901 (IO7)
- Wires `btnImportFile`/`importFileInput`/`btnConfirmImport`/`btnClearImport`. Reads file text, calls `parseUrlFile`, previews count, on confirm **sends:** `sendMessageWithTimeout({ action:'import_url_batch', payload:{ urls } })`.

### `parseUrlFile(content, filename)` — line 2004
- Two-strategy URL extractor: regex (`https?://[^…]+`) first, then delimiter-split for bare domains. Normalizes to `protocol//hostname`, dedupes, drops a hard-coded social/platform blocklist (google, facebook, twitter, instagram, linkedin, youtube, tiktok, pinterest, amazon, ebay, whatsapp), skips IPs/localhost. Caps at 5000.
- Inner `processUrl(rawUrl)` (line 2051) — domain normalization helper.

### `clearImportState()` — line 2096
- Resets `pendingImportUrls`, hides preview, resets the confirm button.

### `escapeHtml(text)` — line 2116
- Standard textContent-via-div escape; used inside `renderActivities`.

### `wireOpportuniTab()` IIFE — line 2141
- Standalone IIFE wiring the optional Opportuni cloud-sync tab.
- Inner functions: `restore` (reads `STORAGE_KEY` + `AUTH_KEY` from `chrome.storage.local`), `persist` (writes them back, removes auth if token cleared), and the `syncBtn` click handler that **sends:** `sendMessageWithTimeout({ action:'sync_to_opportuni', payload:{ snapshotId, coverageComplete:false, businesses:[] } })`.

---

## Outgoing messages

### To background SW (`chrome.runtime.sendMessage` via `sendMessageWithTimeout`)
Every SW-bound call below uses the **UI-3 helper** (`window.sendMessageWithTimeout`) — yes for all.

| # | Action | Payload | Sender (line) | Expected response |
|---|--------|---------|---------------|-------------------|
| 1 | `extract_missing_websites` | `{}` | `startWebsiteExtraction` L555 | `{ processed, found }` |
| 2 | `pause_website_extraction` | `{}` | `pauseWebsiteExtraction` L613 | `{ status: 'paused' }` |
| 3 | `resume_website_extraction` | `{}` | `pauseWebsiteExtraction` L623 | `{ status: 'resumed' }` |
| 4 | `start_email_scraping` | `{}` | `startEmailScraping` L658 | `{ status: 'started' \| 'already_running' \| 'no_targets', error? }` |
| 5 | `resume_email_scraping` | `{}` | `startEmailScraping` L683 | `{ ok }` |
| 6 | `stop_email_scraping` | `{}` | `stopEmailScraping` L704 | `{ ok }` |
| 7 | `retry_failed_businesses` | `{}` | `retryFailedBusinesses` L721 | `{ success, count?, noFailed?, error? }` |
| 8 | `get_stats` | `{}` | `loadStats` L832 | `{ total, withEmail, withWebsite, withPhone, withoutWebsite?, failed?, successRatePercent?, avgScrapingTimeSeconds?, storageSizeMB?, storageQuotaMB? }` |
| 9 | `get_queue_status` | `{}` | `loadStats` L833 | `{ pending, failed }` |
| 10 | `get_live_stats` | `{}` | `updateLiveStats` L1319 | `{ runtimeFormatted, requestsFinished, requestsTotal, requestsRetried, emailsFound, emailsPerMinute, requestsPerSecond, bytesDownloadedFormatted, cloudflareBlocks, rateLimitHits, timeouts, sessionsRetired, sessionsCreated, peakMemoryMB, error? }` |
| 11 | `get_autoscaler_stats` | `{}` | `updateLiveStats` L1368 | `{ autoscaler:{ currentConcurrency, desiredConcurrency, maxConcurrency, successRate, scaleUpCount, scaleDownCount } }` |
| 12 | `export_data` | `{}` | `exportCSV` L1096 | `{ status:'success', csv, count, discarded }` (BUG-6: `count` = POST-filter rows in the CSV; `discarded` = out-of-radius rows dropped) |
| 13 | `export_emails_markdown` | `{}` | `exportMD` L1117 | `{ status:'success'\|'no_emails', markdown?, count? }` |
| 14 | `factory_reset` | `{}` | `resetAll` L1161 | `{ ok }` |
| 15 | `update_settings` | `{ settings:{rateLimit,maxConcurrent,timeout} }` | `saveSettings` L1489 | `{ ok }` |
| 16 | `import_url_batch` | `{ urls:string[] }` | `setupImportHandlers` L1959 | `{ success, saved, duplicates, error? }` |
| 17 | `sync_to_opportuni` | `{ snapshotId, coverageComplete:false, businesses:[] }` | `wireOpportuniTab` L2200 | `{ success?, skipped?, reason?, error? }` |

### To the content script (`chrome.tabs.sendMessage`, RAW — NOT via the helper)
| # | Action | Target tab | Sender (line) | Expected response |
|---|--------|-----------|---------------|-------------------|
| A | `start_scraping` | `state.currentTabId` (captured at click) | `startScraping` L438 | `{ status: 'started' \| 'already_running' }` |
| B | `stop_scraping` | `state.currentTabId` (UI-7 — NOT the focused tab) | `stopScraping` L483 | (best-effort, try/catch on send) |

**`sendMessageWithTimeout` usage:** all SW calls use it (rows 1–17). Content-script calls (rows A, B) intentionally bypass it because the helper is SW-aware (chrome.runtime), not tab-aware (chrome.tabs).

---

## Incoming broadcasts (`chrome.runtime.onMessage` → `handleBackgroundMessage`)

Dispatched by `switch (message.type || message.action)` (line 1561). Most carry their data on `message.payload`; legacy senders use flat `message.*`. Handler tolerates both.

| Type / Action | Handler block | DOM effect |
|---|---|---|
| `log_message` | L1564 | Filters by level/keyword (EMAIL FOUND / [COMPLETE] / [SAVE] / [BUSINESS] / TAB FALLBACK / [SUCCESS]), pushes to activity feed. |
| `newBusiness` / `business_found` | L1620 | `addActivity({title, +website|no website})`; `loadStats()`. |
| `emailFound` / `email_found` | L1640 | `addActivity({name, status:'success', +email})`; `loadStats()`. UI-03 (2026-06-09): reads `message.payload?.email` first (the SW broadcasts the address under `payload.email`), falling back to `message.email` / `message.business?.email`, else `'Email found'` (L1646) — so the feed shows the actual address. |
| `emailScrapeProgress` / `email_scrape_progress` / `scraping_progress` | L1641 | `updateEmailProgress({current,total,percent,eta,currentItem})`. |
| `phase2_heartbeat` | L1664 (UX-1) | `updateEmailProgress({current,total,percent,currentItem})`; **edge-triggered** circuit-open toast + activity entry (uses `state._lastCircuitOpen` to avoid 2s spam — line 1684). |
| `websiteProgress` / `website_progress` | L1704 | `updateWebsiteProgress(...)`. |
| `websiteExtractionComplete` / `website_extraction_complete` | L1714 | `state.isExtractingWebsites=false`; success toast; `loadStats()`. |
| `scrapingFailed` / `scraping_failed` | L1721 | `addActivity({url, status:error, detail:error})`. |
| `statsUpdate` / `stats_update` | L1730 | `updateStats(message.stats || message)`. |
| `email_scraping_finished` | L1740 | Sets `state.isExtractingEmails=false`; `updateEmailExtractionUI(false)`; **calls `stopLiveStatsPolling()`**; sets bar 100%; reveals export transition; toast; `loadStats()`. |
| `queue_progress` / `queue_ready` | L1755 | `loadStats()`. |
| `reset_complete` | L1761 | Toast; `loadStats()`. |
| `website_extraction_progress` | L1766 | `updateWebsiteProgress({current,total,percent,message:currentItem})`. |
| `website_extraction_finished` | L1779 | Resets `isExtractingWebsites` + `isWebsiteExtractionPaused`; re-enables/relabels the extract + pause buttons; hides progress section; toast; activity; `loadStats()`. |
| `website_extraction_paused` | L1803 | Toast only. |
| `website_extraction_resumed` | L1807 | Toast only. |
| `area_search_warning` | L1816 (B12-1) | Toast + activity entry. `handled = true`. |
| `area_search_captcha_detected` | L1836 (B12-2) | Toast + activity entry with cooldown seconds. `handled = true`. |
| `detail_fetcher_kill_switch` | L1851 (B2-4) | Tripped → red toast+activity; reset → green toast+activity. `handled = true`. |

**ACK semantics (UI-6 fix, line 1886):** `sendResponse({received:true})` + `return true` ONLY when `handled === true` is set explicitly OR a case was matched. For unmatched messages the handler returns `false` so sibling listeners (notably `area-search-modal.js` ~L397) can claim the response slot.

---

## DOM ownership

| Container ID | Owning phase | Possible states |
|---|---|---|
| `#phase1Content` | Phase 1 (Discover) | shows monitoring controls, queue CTA, area-search button, missing-website badge. |
| `#phase2Content` | Phase 2 (Extract) | shows email progress, success rate / avg time / failed stat cards, retry section, export transition CTA. |
| `#phase3Content` | Phase 3 (Export) | quality gauge, export preview, CSV/MD buttons, view-failed, reset. |
| `#heroCard` | global header | normal / `.updating` (briefly) / `.monitoring` (while active). |
| `#statusIndicator` + `#statusText` | global header | `active` ↔ idle/monitoring/extracting. |
| `#liveStatsBoard` | global (toggle) | hidden by default, expands with ~15 live tiles. Owned by `toggleLiveStatsBoard`. |
| `#websiteProgressSection` | Phase 1 | display: none ↔ block (visible only during/after a website-extraction run). |
| `#emailProgressSection` | Phase 2 | similar; the progress shimmer also wraps `#emailProgressLabel`. |
| `#emailCurrentItem` | Phase 2 | shows current URL/business being scraped. |
| `#retrySection` | Phase 2 | visible only when `state.stats.failed > 0`. |
| `#extractTransition` / `#exportTransition` | Phase 1 / Phase 2 | promoter CTAs to the next phase. |
| `#missingWebsiteBadge` / `#failedBadge` | Phase 1 / Phase 3 | inline badge count or hidden. |
| `#activityList` + `#activityEmpty` + `#toggleActivityBtn` | global footer | empty state ↔ list (5 collapsed / 20 expanded). |
| `#storageText` + `#storageFill` | global footer | %% bar of storage quota; clickable region delegated to `storage-modal.js`. |
| `#settingsModal` | overlay | hidden ↔ flex. Owns 4 tabs (General, Selectors, Opportuni, Features). |
| `#loadingOverlay` | overlay | shown during export/reset. |
| `#toastContainer` | overlay | stack of transient toasts. |
| `#importSection` + `#importPreview` + `#importFileInput` | Phase 1 (IO7) | empty ↔ file-selected with URL count badge. |

---

## Modals injected/managed
Sidepanel.js **does not implement** the modal bodies — it only opens them or reacts to their broadcasts.

- **`storage-modal`** — opened by `elements.storageDetailsBtn`, owned entirely by `ui/storage-modal.js`. Sidepanel comment at L357 explicitly skips wiring it. Reuses the same `window.sendMessageWithTimeout` (UI-3, line 200–207 comment).
- **`failed-modal`** — opened by clicking `failedStatCard` (Phase 2) or `viewFailedBtn` (Phase 3). Both clicks are intentionally NOT wired here (L341, L346). Updated by `state.stats.failed` via badge rendering in `updateStatsDebounced` (L932–949) and the retry CTA at L936–948.
- **`area-search-modal`** — `openAreaSearch()` (L815) sets `display:flex` on `#areaSearchModal`. The modal's internal logic + its own `onMessage` listener live in `ui/area-search-modal.js`. Sidepanel relays `area_search_warning` and `area_search_captcha_detected` broadcasts to the global activity feed/toasts (B12-1/B12-2 — L1816, L1836) so the user sees them even when the modal is closed.
- **`settingsModal`** — fully owned here. Open via `openSettings`, close via `closeSettings`, save via `saveSettings`, tab switching via `switchTab`. Contains the General / Selectors / Opportuni tabs; Opportuni is wired by the bottom IIFE.

---

## Polling / intervals

| Source | Period | Cleanup |
|---|---|---|
| `statsRefreshInterval = setInterval(loadStats, 3000)` — line 232 | 3s | `beforeunload` (L242–244). |
| `liveStatsInterval = setInterval(updateLiveStats, 2000)` — line 1313 | 2s | `toggleLiveStatsBoard` off-branch (L1303), `stopLiveStatsPolling` (L1391), `beforeunload` (L237–240), and on `email_scraping_finished` broadcast (L1743). |
| `setTimeout(updateStatsDebounced, 100)` — line 851 | one-shot debounce | cancelled on next `updateStats` (L848). |
| `setTimeout` 500ms (`createDebouncedClickHandler` finally) — line 295 | one-shot debounce | self. |
| `setTimeout(...600ms)` removing `.updating` from heroCard — line 873 | one-shot | self. |
| `setTimeout(...1000ms)` removing `.highlight` from substats — L887/L891/L895 | one-shot | self. |
| `setTimeout(...2000ms)` resetting websiteExtract button — L576 | one-shot | self. |
| `setTimeout(...1500ms)` auto-completion of email progress — L792 | one-shot | self. |
| `setTimeout(...3000ms)` toast lifetime — L1519 | one-shot | self. |
| `setTimeout(...200ms)` toast fade-out — L1521 | one-shot | self. |
| `requestAnimationFrame` loop in `animateCounter` — L1028 | until easing complete | self (loop exits at progress>=1). |

---

## Phase machine

```
Phase 1 (Discover)
  ├── startScraping → content script (start_scraping)
  │     ↳ state.isMonitoring = true after ACK
  ├── stopScraping → content script (stop_scraping) on state.currentTabId
  ├── startWebsiteExtraction → SW (extract_missing_websites)
  │     ↳ pauseWebsiteExtraction → SW (pause/resume_website_extraction)
  ├── openAreaSearch → reveals #areaSearchModal (logic external)
  ├── setupImportHandlers → SW (import_url_batch) [IO7]
  └── Promotion gate: state.stats.queue > 0  →  #extractTransition visible
        ↳ goToExtractBtn → switchPhase(2)

Phase 2 (Extract)
  ├── startEmailScraping → SW (start_email_scraping)
  │     branches:
  │       no_targets        → toast "Run Extract Websites first"
  │       started            → state.isExtractingEmails = true
  │       already_running    → state.isExtractingEmails = true + resume_email_scraping
  ├── stopEmailScraping → SW (stop_email_scraping)
  ├── retryFailedBusinesses → SW (retry_failed_businesses)
  └── Promotion gate: emailProgress.percent >= 100  →  #exportTransition visible
        (also forced by 'email_scraping_finished' broadcast)
        ↳ goToExportBtn → switchPhase(3)

Phase 3 (Export)
  ├── exportCSV → SW (export_data) → downloadFile(csv)
  ├── exportMD → SW (export_emails_markdown) → downloadFile(md)
  ├── viewFailedBtn → opens failed-modal (external)
  └── confirmReset → resetAll → SW (factory_reset) → switchPhase(1)
```

Guards:
- `getMaxAvailablePhase()` (L411) returns 1 until `state.stats.total > 0`; thereafter all three are clickable.
- Phase 3 entry re-runs `updateQualityGauge` + `updateExportPreview` to ensure freshness (L405).
- A reset always returns to Phase 1 (L1219).

---

## Recent fixes referenced
- **IDX-01 follow-through (2026-06-10, adversarial double-pass finding) — `startWebsiteExtraction` branches on `{status:'already_running'}`** BEFORE the `processed !== undefined` success path. Pre-fix the zeroed duplicate-start stats fell into the success branch and showed a false "Done! Found 0 websites"; now an info toast appears, `state.isExtractingWebsites` syncs to the live run, and its `website_extraction_progress`/`_finished` broadcasts drive the UI from there.
- **EXP-03 (2026-06-09) — `downloadFile` prepends a UTF-8 BOM for CSV.** `/csv/i.test(mimeType)` → `'﻿' + content` (L1136–1156) so Excel opens exports as UTF-8 and accents no longer garble. Idempotent (skips if a BOM is already present); Markdown/non-CSV untouched. Matches the BOM already applied in `ui/failed-modal.js`.
- **UI-03 (2026-06-09) — `email_found` / `emailFound` handler reads `message.payload?.email` first** (L1640–1651), falling back to `message.email` / `message.business?.email` / `'Email found'`, so the activity feed shows the actual address the SW broadcasts under `payload.email` (background/index.js:1914).
- **UI-3 (d3ca955) — `sendMessageWithTimeout` hoisted to `ui/messaging.js`.** Local rebind at line 208 (`const sendMessageWithTimeout = window.sendMessageWithTimeout`). All 17 SW-bound calls in this file use it; the two content-script calls intentionally do not (helper is `chrome.runtime`-only).
- **UI-1 (CSP / XSS) — initialization error UI built with `createElement` + `textContent` (lines 248–273)** rather than `innerHTML`, even for system errors. Defense in depth.
- **UI-4 (inline onclick removal) — NOT directly applied to sidepanel.js.** This file uses one `onclick` on a dynamically-created reload button at line 269 (the catastrophic init-failure fallback) — created via `createElement` and `reloadBtn.onclick = () => location.reload()`, not an HTML `onclick=""` attribute, so CSP-safe. The UI-4 fix was applied in `failed-modal.js`.
- **UI-6 (ACK semantics) — lines 1868–1890.** Handler now returns `false` for unmatched messages so sibling listeners (`area-search-modal.js`, `storage-modal.js`) get a chance to ACK. Pre-fix the unconditional `sendResponse({received:true})` + `return true` stole the channel and suppressed their responses.
- **UI-7 — `stopScraping` uses `state.currentTabId` (captured at start), not the focused tab.** Lines 461–479. Prevents the case where a user starts on the Maps tab, switches to Gmail, clicks Stop, and the local UI flips while the original Maps tab keeps observing.
- **UI-8 — `loadStats` (B9-2) wraps SW calls with timeout** so a hung SW can't freeze the sidepanel for Chrome's 5-min default (L827).
- **UI-10 — missing-website badge uses `??` + `Math.max(0,...)`** (L957–960) to preserve a legitimate `0` and zero-floor stale-stats negatives.
- **UI-004 — `statsRefreshInterval` is stored and cleared in `beforeunload`** (L232, L241–244).
- **MED-015 / BLOCK-2** — error boundary around `initialize()` (L217–273).
- **MED-017 / BLOCK-7** — `updateStats` debounced 100ms (L845–852).
- **CRIT-008 / BLOCK-3** — `beforeunload` cleanup for both intervals (L236–245).
- **P3-002** — retry-failed-businesses CTA + handler (L713–747, badge visibility L936–948).
- **P3-006** — `state.MAX_ACTIVITIES = 100` cap on activity feed growth (L46, L1244).
- **M7-RACE1** — debounced click handler factory used on `startBtn` + `stopBtn` (L283–301, L318–319).
- **M7-MISS7** — `resetAll` now also resets website-extraction state + UI (L1170–1211).
- **C3-003** — `startWebsiteExtraction` state-after-await (L540–549).
- **B9-2** — `loadStats` timeout-wrapped (L827).
- **B12-1 / B12-2** — area-search broadcast mirroring (`area_search_warning`, `area_search_captcha_detected`) at L1816 / L1836.
- **B2-4** — `detail_fetcher_kill_switch` toast + activity feed (L1851).
- **UX-1 (2026-05-15)** — `phase2_heartbeat` handler with edge-triggered circuit-open warning (L1664–1702).
- **a1c1fd3 (UI/dialog race in completion-dialog)** — applied to `completion-dialog.js`, not directly here; sidepanel's `email_scraping_finished` handler (L1740–1753) and the auto-completion delay in `updateEmailProgress` (L790–802) feed the dialog the DB-truth stats it needs.
- **2026-05-15 log-noise filter** — `log_message` is no longer echoed in console traces but still feeds the activity feed (L1547–1556).
- **Census §5.4 (2026-08-19)** — 12 orphan dispatcher case labels removed (no sender anywhere in the repo, re-verified by grep post S1-S12/M1-M17/R1-R5): the whole groups `statsUpdate`/`stats_update`, `scrapingFailed`/`scraping_failed`, `websiteProgress`/`website_progress`, `websiteExtractionComplete`/`website_extraction_complete`, plus the orphan aliases `newBusiness` (live sibling `business_found` kept), `emailFound` (live `email_found` kept), `emailScrapeProgress`+`email_scrape_progress` (live `scraping_progress` kept). Live equivalents for the removed groups: `website_extraction_progress`/`website_extraction_finished` (sent by website-extractor) and the DB-truth stats path (`loadStats`→`updateStats`). Anti-resurrection + live-sibling pins: `tests/run-census-dead-code-node.mjs`.
- **Census §5.1 (2026-08-19)** — `ui/sidepanel-reset.js` deleted (never loaded in production; `resetAll()` performs the website-state reset inline — M7-MISS7 behavior pinned by the census runner). Its test-only suite `tests/sidepanel.test.js` and the `tests/index.html` import were removed with it (wave4/B9-1 precedent).

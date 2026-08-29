# ui/sidepanel.js (2284 LOC)

> **Role:** Main UI controller for the Chrome MV3 side panel. Drives a 3-phase workflow (Phase 1 Discover → Phase 2 Extract → Phase 3 Export). Owns all phase sections, the hero card, the activity feed, the settings + opportuni tabs, and the live-stats board. Sends action requests to the background SW (via `sendMessageWithTimeout`) and to the active content script (raw `chrome.tabs.sendMessage`). Listens to broadcasts from the SW (`chrome.runtime.onMessage`) and reflects state in DOM. Modal logic for `storage-modal`, `failed-modal`, and `area-search-modal` is delegated to sibling UI files; this file only opens them or reacts to their callbacks.
> **Hotspot:** 14 commits / 2284 LOC.

---

## Module-level

### Imports
- No ES module imports. Pure global-script (`<script src=...>` order matters).
- Reads `window.sendMessageWithTimeout` (installed by `ui/messaging.js` loaded earlier — UI-3 fix, line 202).
- Reads `window.GhostMapAnimations` lazily for sparkles (`createSparkles`, L952), smart tips (`smartTips`, L1066), and confetti (`confetti`, L1120).
- Exports an API onto `window.GhostMapUI = { showToast, showLoading, hideLoading, addActivity, loadStats, switchPhase }` (line 2193).

### Constants
- `DEBOUNCE_MS = 500` (line 330) — click-debounce window for start/stop monitoring (M7-RACE1).
- `RUN_RESYNC_TIMEOUT_MS = 4000` (line 234, M16) — bounded timeout for the boot-time run-state resync so a hung SW can't stall listener registration for the wrapper's 15s default.
- `state.MAX_ACTIVITIES = 100` — activity feed cap (line 46, P3-006 fix).
- `CONFIG_DEFAULTS` (line 1544, local to `loadSettings`): `{ rateLimit:12, maxConcurrent:5, timeout:30 }` — synced with `lib/config.js` CONFIG.rateLimits.emailScraping.
- `STORAGE_KEY = 'opportuni_settings'`, `AUTH_KEY = 'opportuni_auth'` (lines 2206–2207, in the Opportuni IIFE).
- Periodic intervals: `3000ms` stats refresh (line 279), `2000ms` live-stats poll (line 1434).
- `5000` URL cap per import (`urls.slice(0, 5000)`, line 2153).

### Module-level state
- `let statsRefreshInterval = null` — id of the 3s stats poll (line 13, UI-004).
- `let pendingImportUrls = []` — staged URLs from file-import preview (line 16, IO7).
- `const state` (line 18–49) — single source of UI truth:
  - `currentPhase` (1|2|3), `isMonitoring`, `isExtractingEmails`, `isExtractingWebsites`, `isWebsiteExtractionPaused`
  - `activityExpanded`, `stats` (total/withEmail/withWebsite/withPhone/queue/failed/successRate/avgTime)
  - `emailProgress`, `websiteProgress` (each `{current,total,percent}`)
  - `activities[]`, `previousTotal`, `currentTabId` (the Maps tab id captured at `startScraping`, UI-7)
  - `_lastCircuitOpen` (edge-trigger marker assigned by phase-2 heartbeat, line 1795)
- `let updateStatsTimeout = null` — debouncer for `updateStats` (line 921, MED-017).
- `let liveStatsInterval = null` — id of the 2s live-stats poll (line 1412).

### DOM element references
All cached at script load into the `elements` registry (lines 54–180). Categories:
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

---

## DOM lifecycle

### `DOMContentLoaded` handler
Two listeners are registered at the very bottom:
1. `document.addEventListener('DOMContentLoaded', initialize)` (line 2190) — primary boot.
2. A second `DOMContentLoaded` inside the `wireOpportuniTab` IIFE (line 2209) — wires the optional Opportuni cloud-sync settings tab. Both run on the same event.

`initialize()` (line 255) wraps boot in a try/catch (BLOCK-2 / MED-015):
- Calls `setupEventListeners()`.
- Awaits `loadStats()` then `loadSettings()`.
- Awaits `resyncEmailRunState()` (M16, line 272) — restores the run-active UI if an email-scraping run is still live in the SW. Deliberately awaited BEFORE the push listener registers, so a fresher push can never be overwritten by a stale resync response.
- Registers `chrome.runtime.onMessage.addListener(handleBackgroundMessage)`.
- Starts `statsRefreshInterval = setInterval(loadStats, 3000)`.
- Registers `beforeunload` cleanup (clears `liveStatsInterval` + `statsRefreshInterval`).
- On exception: clears `document.body` and renders a safe XSS-free "Initialization Error" with a Reload button (UI-001 fix, lines 299–320; uses `createElement` + `textContent`, **not** innerHTML).

### Phase transitions
- `switchPhase(phase)` (line 425) — sets `state.currentPhase`, toggles `.active`/`.completed` classes on `.phase-item` items, lights up `.phase-line` separators up to `phase-1`, and reveals `#phase{N}Content`. On phase 3 it lazily refreshes `updateQualityGauge()` + `updateExportPreview()`.
- Gated by `getMaxAvailablePhase()` (line 458): phase 1 only if `state.stats.total === 0`, otherwise all three phases are clickable.
- Auto-promotions: `extractTransition` (Phase 1 → 2 CTA) shown when `state.stats.queue > 0`; `exportTransition` (Phase 2 → 3 CTA) shown on email-progress completion or `email_scraping_finished` broadcast.
- Reset path always returns to Phase 1 (`resetAll()` line 1266).

### Cleanup / reset
- `beforeunload` listener (lines 283–292) — clears both polling intervals.
- `resetAll()` (line 1266) — clears state, resets all progress bars, clears badges, switches to Phase 1, clears activities. Called via `confirmReset()` (line 1260) which fires a native `confirm()` dialog from either `elements.resetBtn` (Phase 3) or `elements.globalResetBtn` (header).

---

## Functions

### `resyncEmailRunState()` — line 236 (M16 FIX, 2026-08-18)
- **Visibility:** top-level
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>` (never rejects — internal try/catch)
- **Side effects:** on active run sets `state.isExtractingEmails = true` + `updateEmailExtractionUI(true)`.
- **Calls:** `sendMessageWithTimeout({ action: 'get_queue_status' }, RUN_RESYNC_TIMEOUT_MS)` (existing pure-read SW action → `jobQueue.getStatus()`), `updateEmailExtractionUI`.
- **Called by:** `initialize()` — awaited BEFORE `handleBackgroundMessage` registration (race guard).
- **Notes:** M16 (ATOMIC_DATAFLOW_MAP §4): pre-fix, reopening the sidepanel during an active email-scraping run showed Idle with Start enabled (post-S6 a duplicate Start got `already_running` but the UI stayed incoherent). Active = `(pending + active + backoff) > 0 && isPaused !== true`: `backoff` counts as live work (R2-F1), while `isPaused` wins because the user Stop is `jobQueue.pause()` with jobs left queued — resyncing that to "running" would undo the Stop. Timeout / SW unreachable ⇒ default Idle (pre-fix behavior). Progress numbers are not restored here: `phase2_heartbeat` (2s cadence) repopulates the bar right after the listener registers. Mirrors the area-search modal's `get_area_search_status` resync (UI-5). Test: `tests/run-m16-sidepanel-run-resync-node.mjs`.

### `initialize()` — line 255
- **Visibility:** top-level
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>`
- **Side effects:** DOM (error fallback), `chrome.runtime.onMessage.addListener`, `setInterval`, `window.addEventListener('beforeunload')`.
- **Calls:** `setupEventListeners`, `loadStats`, `loadSettings`, `resyncEmailRunState` (M16), `handleBackgroundMessage`.
- **Called by:** `DOMContentLoaded`.
- **Notes:** Defense-in-depth XSS-safe error UI (UI-001). Error boundary BLOCK-2 / MED-015. Ordering contract (M16): `resyncEmailRunState()` settles before the push listener registers.

### `createDebouncedClickHandler(handler, btn)` — line 332
- **Visibility:** top-level (factory).
- **Async:** no (returns sync handler that internally awaits `Promise.resolve(handler())`).
- **Params:** `handler:Function`, `btn:HTMLButtonElement`.
- **Returns:** `Function` (the debounced wrapper).
- **Side effects:** disables `btn` for `DEBOUNCE_MS = 500ms` after a click.
- **Called by:** wires `startBtn` + `stopBtn` (lines 365–366) — M7-RACE1.

### `setupEventListeners()` — line 353
- **Visibility:** top-level
- **Side effects:** attaches every static listener on the document.
- **DOM elements touched:** all phase buttons, phase items, settings buttons, tab buttons, activity toggle, import handlers (via `setupImportHandlers`).
- **Called by:** `initialize()`.
- **Notes:** `failedStatCard` + `viewFailedBtn` click are deliberately **not** wired here — `failed-modal.js` owns them (lines 388, 393). `storageDetailsBtn` likewise belongs to `storage-modal.js` (lines 404–405).

### `switchPhase(phase)` — line 425
- **Visibility:** top-level (also exported on `window.GhostMapUI`).
- **Params:** `phase:number` (1|2|3).
- **Side effects:** mutates `.phase-item`, `.phase-line`, `.phase-content` classes; reveals `#phase{N}Content`.
- **Calls:** `updateQualityGauge`, `updateExportPreview` (only if phase===3).
- **Called by:** phase-nav clicks (line 359), Phase-1→2 CTA (line 371), Phase-2→3 CTA (line 378), `resetAll()` (line 1331).

### `getMaxAvailablePhase()` — line 458
- **Returns:** `1` if no businesses yet, else `3`.
- **Called by:** phase-nav click guard (line 358).

### `startScraping()` — line 466
- **Async:** yes. **Sends to:** the active **content script** (not the SW).
- **Side effects:** sets `state.currentTabId`, flips monitoring UI, toast, activity.
- **Outgoing:** `chrome.tabs.sendMessage(tab.id, { action: 'start_scraping' })` (line 485).
- **Guards:** active tab must contain `google.com/maps`.
- **Calls:** `showToast`, `updateMonitoringUI`, `addActivity`.
- **Called by:** debounced click on `startBtn` (line 365).

### `stopScraping()` — line 506
- **Async:** yes. **Sends to:** content script of the tab that started monitoring (NOT the focused tab — UI-7 fix at lines 508–538).
- **Side effects:** clears `state.currentTabId`, flips monitoring UI.
- **Outgoing:** `chrome.tabs.sendMessage(state.currentTabId, { action: 'stop_scraping' })` (line 530).
- **Calls:** `updateMonitoringUI`, `showToast`, `addActivity`.
- **Notes:** Falls back to the active tab if no `currentTabId` was recorded (defensive, e.g. SW eviction). Wrapped in try/catch on the send so a closed tab doesn't block the UI flip.

### `updateMonitoringUI(isActive)` — line 552
- **Side effects:** toggles `startBtn`/`stopBtn` disabled state, status indicator + text, rewrites button inner HTML (SVG + label).

### `startWebsiteExtraction()` — line 576
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'extract_missing_websites' })` (line 602).
- **Side effects:** optimistic pause-button enable, shows progress section; on `response.processed !== undefined` writes results into `updateWebsiteProgress` and reloads stats; on failure resets the button.
- **Notes:** C3-003 "State After Await" fix at lines 616–620 — only sets `state.isExtractingWebsites` AFTER backend confirmation. Treats the response as final (synchronous-completion semantics), then immediately flips back to `false`.

### `pauseWebsiteExtraction()` — line 668
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'pause_website_extraction' })` (line 672) OR `{ action: 'resume_website_extraction' }` (line 682).
- **Side effects:** toggles `state.isWebsiteExtractionPaused`, swaps button label between Pause/Resume.

### `updateWebsiteProgress(progress)` — line 697
- **Side effects:** updates `state.websiteProgress`, writes bar width / `%` / current/total / message.
- **Called by:** local extraction handler, `website_progress` broadcast, `website_extraction_progress` broadcast.

### `startEmailScraping()` — line 708
- **Async:** yes. **Sends to:** SW.
- **Outgoing:** `sendMessageWithTimeout({ action: 'start_email_scraping' })` (line 717); on `already_running` also sends `{ action: 'resume_email_scraping' }` (line 759).
- **Branches:** `no_targets` → warning toast and reset; `paused` / `circuit_open` → held warning and idle UI; `started` / `resumed` / `already_running` → reflect the active continuation in the UI.
- **Calls:** `updateEmailExtractionUI`, `showToast`, `addActivity`.
### `stopEmailScraping()` — line 778
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'stop_email_scraping' }` (line 780).
- **Side effects:** sets `state.isExtractingEmails = false`, calls `updateEmailExtractionUI(false)`.

### `retryFailedBusinesses()` — line 790
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'retry_failed_businesses' }` (line 797). (P3-002)
- **Side effects:** disables/re-enables retry button, hides retry section on success, toasts result.
### `updateEmailExtractionUI(isActive)` — line 825
- **Side effects:** toggles `emailBtn`/`stopEmailBtn` enabled state, shimmer animation, status indicator/text.

### `updateEmailProgress(progress)` — line 847
- **Side effects:** updates `state.emailProgress`, bar/percent/stats/ETA/currentItem.
- **Auto-complete:** if `percent>=100 && current>=total && isExtractingEmails` then after 1.5s delay flips off and reveals `exportTransition` (lines 868–877).

### `openAreaSearch()` — line 891
- **Side effects:** sets `#areaSearchModal` `display:flex` (line 894). The modal itself is owned by `area-search-modal.js`.

### `loadStats()` — line 901
- **Async:** yes. **Sends to:** SW.
- **Outgoing (parallel):** `{ action: 'get_stats' }` + `{ action: 'get_queue_status' }` via `sendMessageWithTimeout` (B9-2 fix — lines 908–909).
- **Calls:** `updateStats(stats, queueStatus)`.
- **Called by:** initialize, every 3s timer, post-import, post-reset, every relevant broadcast handler.

### `updateStats(stats, queueStatus)` — line 922
- **Side effects:** schedules `updateStatsDebounced` 100ms later (BLOCK-7 / MED-017).

### `updateStatsDebounced(stats, queueStatus)` — line 930
- **Side effects:** populates `state.stats`, animates hero number, triggers sparkles/confetti, updates phase counts, queue/extract transition, success rate, avg time, failed badge, retry section, missing-website badge (UI-10 fix uses `??` + `Math.max(0,...)` at lines 1033–1036), storage bar, and `updateExportPreview()` when on phase 3.
- **Calls:** `animateCounter`, `checkMilestone`, `showContextualTip`, `updateExportPreview`.

### `showContextualTip()` — line 1065
- **Side effects:** dispatches one of four `GhostMapAnimations.smartTips.show(...)` calls based on state thresholds (first 10 / ready-extract / high-failure / ready-export).

### `animateCounter(element, from, to)` — line 1094
- **Side effects:** rAF loop, 500ms easeOutCubic interpolation on `element.textContent`.

### `checkMilestone(count)` — line 1114
- Triggers confetti via `window.GhostMapAnimations.confetti` for {10,25,50,100,250,500,1000}.

### `updateQualityGauge()` — line 1133
- **Side effects:** computes weighted score (email 40% + website 30% + phone 30%), updates SVG `strokeDasharray`, label text + color.

### `updateExportPreview()` — line 1159
- **Side effects:** updates the four `previewX` counters in Phase 3.

### `buildExportToastMessage(written, discarded)` — line 1180
- **Visibility:** top-level pure helper.
- **Description:** Formats the export success toast, including out-of-radius discarded rows when present.
- **Called by:** `exportCSV()` calls `buildExportToastMessage` at line 1201.

### `exportCSV()` — line 1186
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'export_data' }` (line 1189).
- **Calls:** `showLoading`, `downloadFile`, `showToast`, `hideLoading`.
- **BUG-6 (2026-07-07):** the success toast reads `response.count` with `??` (not `||`) so a truthful `0` (every row dropped) is shown rather than falling back to `state.stats.total`. When `response.discarded > 0` it appends `(N discarded out of radius)`. `count` is now the POST-filter row total returned by `exportData` — it matches the rows actually in the CSV, not the pre-filter DB total.

### `exportMD()` — line 1213
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'export_emails_markdown' }` (line 1216).
- **Branches:** `success` → download; `no_emails` → info toast; else throw.

### `downloadFile(content, filename, mimeType)` — line 1235
- Blob → `URL.createObjectURL` → invisible `<a download>` click → `revokeObjectURL`.
- **EXP-03 (2026-06-09):** prepends a UTF-8 BOM (`﻿`) when `mimeType` is CSV — detected via `/csv/i.test(mimeType || '')` (L1241) — so Excel opens the export as UTF-8 instead of garbling accents (`Caffè` → `CaffÃ¨`). Guard skips re-adding the BOM if `content` already starts with one, and only applies for string CSV payloads (L1242–L1244). Markdown (and any non-CSV mime) is left untouched.

### `confirmReset()` — line 1260
- **Side effects:** native `confirm()` → `resetAll()`. Wired to both `resetBtn` and `globalResetBtn`.

### `resetAll()` — line 1266
- **Async:** yes. **Sends to:** SW. **Outgoing:** `{ action: 'factory_reset' }` (line 1273).
- **Side effects:** zeroes `state`, resets every progress bar/percent/stat label/badge, hides export transition, switches to Phase 1, re-renders activities, toast. Also resets website extraction state (M7-MISS7).

### `addActivity(activity)` — line 1340
- Inserts `{id, ...activity, time:'now'}` at head of `state.activities`; caps to `MAX_ACTIVITIES`; re-renders.

### `renderActivities()` — line 1355
- **Side effects:** rebuilds `activityList.innerHTML` with up to 5 (collapsed) or 20 (expanded) items.
- **Notes:** all interpolated values are passed through `escapeHtml` (lines 1369–1370). The `getStatusIcon` output is a controlled enum — safe.

### `getStatusIcon(status)` — line 1376
- Returns `'✓' | '⚠' | '✕' | '○'`.

### `toggleActivity()` — line 1385
- Toggles `state.activityExpanded` + class + button label, re-renders.


### `toggleLiveStatsBoard()` — line 1397
- Shows/hides `liveStatsBoard`; toggles 2s `liveStatsInterval = setInterval(updateLiveStats, 2000)`.

### `updateLiveStats()` — line 1421
- **Async:** yes. **Sends to:** SW (two calls).
- **Outgoing:** `{ action: 'get_live_stats' }` (line 1423) then `{ action: 'get_autoscaler_stats' }` (line 1472).
- **Side effects:** writes every live tile (runtime, finished/total, retried, emails+rate, speed, downloaded bytes, CF blocks, rate-limits, timeouts, sessions retired/created, peak memory MB, concurrency, success rate, scaleUps/scaleDowns).

### `stopLiveStatsPolling()` — line 1495
- Clears `liveStatsInterval`, hides the board, drops `.active` from the toggle.
- **Called by:** `email_scraping_finished` broadcast (line 1790).

### `openSettings()` / `closeSettings()` — lines 1512 / 1516
- Show/hide `settingsModal`.

### `loadSettings()` — line 1520
- **Async:** yes. Reads `chrome.storage.local` keys `ghostMapSettings` and `ghostmap_feature_flags`. Falls back to `CONFIG_DEFAULTS` and hydrates the General tab fields.

### `saveSettings()` — line 1549
- **Async:** yes. Validates + persists `ghostMapSettings` to `chrome.storage.local`. Then **sends:** `sendMessageWithTimeout({ action:'update_settings', settings })` (line 1560). Closes modal + toasts.

### `switchTab(tabId)` — line 1570
- Toggles `.active` on tab buttons; sets `display:block` only on matching `tab-{id}` content.

### `showToast(message, type)` — line 1583
- Creates `<div class="toast {type}">`, appends to `toastContainer`, auto-removes after 3s (with 200ms fade class).
- **Exported:** yes, via `window.GhostMapUI.showToast`.

### `showLoading(message)` / `hideLoading()` — lines 1599 / 1604
- Show/hide `loadingOverlay` and set its message text.

### `handleBackgroundMessage(message, sender, sendResponse)` — line 1611
- **The SW → UI message-dispatch center.** See "Incoming broadcasts" section.
- Returns `false` for unhandled messages so other listeners (e.g. area-search-modal) can claim the response slot (UI-6 fix — lines 1933–1937).
- Filters `message.target === 'offscreen'` (line 1614) so offscreen-bound traffic is ignored.
- Filters `log_message` from console-trace noise (lines 1618–1627) but still processes its payload for the activity feed.

### `setupImportHandlers()` — line 1948 (IO7)
- Wires `btnImportFile`/`importFileInput`/`btnConfirmImport`/`btnClearImport`. Reads file text, calls `parseUrlFile`, previews count, on confirm **sends:** `sendMessageWithTimeout({ action:'import_url_batch', payload:{ urls } })` (line 2006).

### `parseUrlFile(content, filename)` — line 2051
- Two-strategy URL extractor: regex (`https?://[^…]+`) first, then delimiter-split for bare domains. Normalizes to `protocol//hostname`, dedupes, drops a hard-coded social/platform blocklist (google, facebook, twitter, instagram, linkedin, youtube, tiktok, pinterest, amazon, ebay, whatsapp), skips IPs/localhost. Caps at 5000.
- Inner `processUrl(rawUrl)` (line 2098) — domain normalization helper.

### `clearImportState()` — line 2143
- Resets `pendingImportUrls`, hides preview, resets the confirm button.

### `escapeHtml(text)` — line 2163
- Standard textContent-via-div escape; used inside `renderActivities`.

### `wireOpportuniTab()` IIFE — line 2188
- Standalone IIFE wiring the optional Opportuni cloud-sync tab.
- Inner functions: `restore` (reads `STORAGE_KEY` + `AUTH_KEY` from `chrome.storage.local`), `persist` (writes them back, removes auth if token cleared), and the `syncBtn` click handler that **sends:** `sendMessageWithTimeout({ action:'sync_to_opportuni', payload:{ snapshotId, coverageComplete:false, businesses:[] } })` (line 2247).

---

## Outgoing messages

### To background SW (`chrome.runtime.sendMessage` via `sendMessageWithTimeout`)
Every SW-bound call below uses the **UI-3 helper** (`window.sendMessageWithTimeout`) — yes for all.

| # | Action | Payload | Sender (line) | Expected response |
|---|--------|---------|---------------|-------------------|
| 1 | `extract_missing_websites` | `{}` | `startWebsiteExtraction` → `sendMessageWithTimeout` L602 | `{ processed, found }` |
| 2 | `pause_website_extraction` | `{}` | `pauseWebsiteExtraction` → `sendMessageWithTimeout` L672 | `{ status: 'paused' }` |
| 3 | `resume_website_extraction` | `{}` | `pauseWebsiteExtraction` → `sendMessageWithTimeout` L682 | `{ status: 'resumed' }` |
| 4 | `start_email_scraping` | `{}` | `startEmailScraping` → `sendMessageWithTimeout` L717 | `{ status: 'started' \| 'resumed' \| 'already_running' \| 'paused' \| 'circuit_open' \| 'resume_failed' \| 'no_targets', error? }` |
| 5 | `resume_email_scraping` | `{}` | `startEmailScraping` → `sendMessageWithTimeout` L759 | `{ status: 'resumed', pending, active }` |
| 6 | `stop_email_scraping` | `{}` | `stopEmailScraping` → `sendMessageWithTimeout` L780 | `{ status: 'paused' }` |
| 7 | `retry_failed_businesses` | `{}` | `retryFailedBusinesses` → `sendMessageWithTimeout` L780 | `{ success, count?, noFailed?, error? }` |
| 8 | `get_stats` | `{}` | `loadStats` → `sendMessageWithTimeout` L891 | `{ total, withEmail, withWebsite, withPhone, withoutWebsite?, failed?, successRatePercent?, avgScrapingTimeSeconds?, storageSizeMB?, storageQuotaMB? }` |
| 9 | `get_queue_status` | `{}` | `loadStats` → `sendMessageWithTimeout` L892 | `{ pending, failed }` |
| 10 | `get_live_stats` | `{}` | `updateLiveStats` → `sendMessageWithTimeout` L1423 | `{ runtimeFormatted, requestsFinished, requestsTotal, requestsRetried, emailsFound, emailsPerMinute, requestsPerSecond, bytesDownloadedFormatted, cloudflareBlocks, rateLimitHits, timeouts, sessionsRetired, sessionsCreated, peakMemoryMB, error? }` |
| 11 | `get_autoscaler_stats` | `{}` | `updateLiveStats` → `sendMessageWithTimeout` L1472 | `{ autoscaler:{ currentConcurrency, desiredConcurrency, maxConcurrency, successRate, scaleUpCount, scaleDownCount } }` |
| 12 | `export_data` | `{}` | `exportCSV` → `sendMessageWithTimeout` L1172 | `{ status:'success', csv, count, discarded }` (BUG-6: `count` = POST-filter rows in the CSV; `discarded` = out-of-radius rows dropped) |
| 13 | `export_emails_markdown` | `{}` | `exportMD` → `sendMessageWithTimeout` L1199 | `{ status:'success'\|'no_emails', markdown?, count? }` |
| 14 | `factory_reset` | `{}` | `resetAll` → `sendMessageWithTimeout` L1256 | `{ ok }` |
| 15 | `update_settings` | `{ settings:{rateLimit,maxConcurrent,timeout} }` | `saveSettings` → `sendMessageWithTimeout` L1560 | `{ ok }` |
| 16 | `import_url_batch` | `{ urls:string[] }` | `setupImportHandlers` → `sendMessageWithTimeout` L2006 | `{ success, saved, duplicates, error? }` |
| 17 | `sync_to_opportuni` | `{ snapshotId, coverageComplete:false, businesses:[] }` | `wireOpportuniTab` → `sendMessageWithTimeout` L2247 | `{ success?, skipped?, reason?, error? }` |

### To the content script (`chrome.tabs.sendMessage`, RAW — NOT via the helper)
| # | Action | Target tab | Sender (line) | Expected response |
|---|--------|-----------|---------------|-------------------|
| A | `start_scraping` | `tab.id` (active Maps tab; saved as `state.currentTabId`) | `startScraping` → `chrome.tabs.sendMessage` L485 | `{ status: 'started' \| 'already_running' }` |
| B | `stop_scraping` | `state.currentTabId` (UI-7 — NOT the focused tab) | `stopScraping` → `chrome.tabs.sendMessage` L530 | (best-effort, try/catch on send) |

**`sendMessageWithTimeout` usage:** all SW calls use it (rows 1–17). Content-script calls (rows A, B) intentionally bypass it because the helper is SW-aware (chrome.runtime), not tab-aware (chrome.tabs).

---

## Incoming broadcasts (`chrome.runtime.onMessage` → `handleBackgroundMessage`)

Dispatched by `switch (message.type || message.action)` (line 1632). Most carry their data on `message.payload`; legacy senders use flat `message.*`. Handler tolerates both.

| Type / Action | Handler block | DOM effect |
|---|---|---|
| `log_message` | L1635 | Filters by level/keyword (EMAIL FOUND / [COMPLETE] / [SAVE] / [BUSINESS] / TAB FALLBACK / [SUCCESS]), pushes to activity feed. |
| `business_found` | L1699 | `addActivity({title, +website|no website})`; `loadStats()`. |
| `email_found` | L1709 | `addActivity({name, status:'success', +email})`; `loadStats()`. UI-03 (2026-06-09): reads `message.payload?.email` first (the SW broadcasts the address under `payload.email`), falling back to `message.email` / `message.business?.email`, else `'Email found'` (L1714) — so the feed shows the actual address. |
| `scraping_progress` | L1721 | `updateEmailProgress({current,total,percent,eta,currentItem})`. |
| `phase2_heartbeat` | L1742 (UX-1) | `updateEmailProgress({current,total,percent,currentItem})`; **edge-triggered** circuit-open toast + activity entry (uses `state._lastCircuitOpen` to avoid 2s spam — line 1778). |
| `email_scraping_finished` | L1787 | Sets `state.isExtractingEmails=false`; `updateEmailExtractionUI(false)`; **calls `stopLiveStatsPolling()`**; sets bar 100%; reveals export transition; toast; `loadStats()`. |
| `queue_progress` / `queue_ready` | L1802 | `loadStats()`. |
| `reset_complete` | L1808 | Toast; `loadStats()`. |
| `website_extraction_progress` | L1813 | `updateWebsiteProgress({current,total,percent,message:currentItem})`. |
| `website_extraction_finished` | L1826 | Resets `isExtractingWebsites` + `isWebsiteExtractionPaused`; re-enables/relabels the extract + pause buttons; hides progress section; toast; activity; `loadStats()`. |
| `website_extraction_paused` | L1850 | Toast only. |
| `website_extraction_resumed` | L1854 | Toast only. |
| `area_search_warning` | L1863 (B12-1) | Toast + activity entry. `handled = true`. |
| `area_search_captcha_detected` | L1883 (B12-2) | Toast + activity entry with cooldown seconds. `handled = true`. |
| `detail_fetcher_kill_switch` | L1898 (B2-4) | Tripped → red toast+activity; reset → green toast+activity. `handled = true`. |

**ACK semantics (UI-6 fix, lines 1933–1937):** `sendResponse({received:true})` + `return true` ONLY when `handled === true` is set explicitly OR a case was matched. For unmatched messages the handler returns `false` so sibling listeners (notably `area-search-modal.js` ~L397) can claim the response slot.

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
| `#settingsModal` | overlay | hidden ↔ flex. Owns 2 tabs (General, Opportuni). |
| `#loadingOverlay` | overlay | shown during export/reset. |
| `#toastContainer` | overlay | stack of transient toasts. |
| `#importSection` + `#importPreview` + `#importFileInput` | Phase 1 (IO7) | empty ↔ file-selected with URL count badge. |

---

## Modals injected/managed
Sidepanel.js **does not implement** the modal bodies — it only opens them or reacts to their broadcasts.

- **`storage-modal`** — opened by `elements.storageDetailsBtn`, owned entirely by `ui/storage-modal.js`. Sidepanel comments at L404–L405 explicitly skip wiring it. Reuses the same `window.sendMessageWithTimeout` (UI-3, lines 194–202 comment).
- **`failed-modal`** — opened by clicking `failedStatCard` (Phase 2) or `viewFailedBtn` (Phase 3). Both clicks are intentionally NOT wired here (L388, L393). Updated by `state.stats.failed` via badge rendering in `updateStatsDebounced` (L991–L1007) and the retry CTA at L995–L1001.
- **`area-search-modal`** — `openAreaSearch()` (L874) sets `display:flex` at L877 on `#areaSearchModal`. The modal's internal logic + its own `onMessage` listener live in `ui/area-search-modal.js`. Sidepanel relays `area_search_warning` and `area_search_captcha_detected` broadcasts to the global activity feed/toasts (B12-1/B12-2 — L1863, L1883) so the user sees them even when the modal is closed.
- **`settingsModal`** — fully owned here. Open via `openSettings`, close via `closeSettings`, save via `saveSettings`, tab switching via `switchTab`. Contains the General and Opportuni tabs; Opportuni is wired by the bottom IIFE.

---

## Polling / intervals

| Source | Period | Cleanup |
|---|---|---|
| `statsRefreshInterval = setInterval(loadStats, 3000)` — line 279 | 3s | `beforeunload` (L283–L292). |
| `liveStatsInterval = setInterval(updateLiveStats, 2000)` — line 1417 | 2s | `toggleLiveStatsBoard` off-branch (L1402–L1410), `stopLiveStatsPolling` (L1495), `beforeunload` (L283–L292), and on `email_scraping_finished` broadcast (L1790). |
| `setTimeout(updateStatsDebounced, 100)` — line 910 | one-shot debounce | cancelled on next `updateStats` (L907). |
| `setTimeout` 500ms (`createDebouncedClickHandler` finally) — lines 342–345 | one-shot debounce | self. |
| `setTimeout(...600ms)` removing `.updating` from heroCard — line 932 | one-shot | self. |
| `setTimeout(...1000ms)` removing `.highlight` from substats — L946/L950/L954 | one-shot | self. |
| `setTimeout(...2000ms)` resetting websiteExtract button — lines 635–648 | one-shot | self. |
| `setTimeout(...1500ms)` auto-completion of email progress — lines 851–860 | one-shot | self. |
| `setTimeout(...3000ms)` toast lifetime — lines 1590–1593 | one-shot | self. |
| `setTimeout(...200ms)` toast fade-out — line 1592 | one-shot | self. |
| `requestAnimationFrame` loop in `animateCounter` — lines 1081–1091 | until easing complete | self (loop exits at progress>=1). |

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
  │       resumed            → state.isExtractingEmails = true (workers recovered)
  │       already_running    → state.isExtractingEmails = true + resume_email_scraping
  │       paused/circuit_open → held warning, idle UI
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
- `getMaxAvailablePhase()` (L458) returns 1 until `state.stats.total > 0`; thereafter all three are clickable.
- Phase 3 entry re-runs `updateQualityGauge` + `updateExportPreview` to ensure freshness (L452–L455).
- A reset always returns to Phase 1 (L1314).

---

## Recent fixes referenced
- **IDX-01 follow-through (2026-06-10, adversarial double-pass finding) — `startWebsiteExtraction` branches on `{status:'already_running'}`** BEFORE the `processed !== undefined` success path. Pre-fix the zeroed duplicate-start stats fell into the success branch and showed a false "Done! Found 0 websites"; now an info toast appears, `state.isExtractingWebsites` syncs to the live run, and its `website_extraction_progress`/`_finished` broadcasts drive the UI from there.
- **EXP-03 (2026-06-09) — `downloadFile` prepends a UTF-8 BOM for CSV.** `/csv/i.test(mimeType)` → `'﻿' + content` (L1218–L1237) so Excel opens the export as UTF-8 and accents no longer garble. Idempotent (skips if a BOM is already present); Markdown/non-CSV untouched.
- **UI-03 (2026-06-09) — `email_found` / `emailFound` handler reads `message.payload?.email` first** (L1709–L1718), falling back to `message.email` / `message.business?.email` / `'Email found'`, so the activity feed shows the actual address the SW broadcasts under `payload.email` (background/index.js:1914).
- **UI-3 (d3ca955) — `sendMessageWithTimeout` hoisted to `ui/messaging.js`.** Local rebind at line 202 (`const sendMessageWithTimeout = window.sendMessageWithTimeout`). All 17 SW-bound calls in this file use it; the two content-script calls intentionally do not (helper is `chrome.runtime`-only).
- **UI-1 (CSP / XSS) — initialization error UI built with `createElement` + `textContent` (lines 297–320)** rather than `innerHTML`, even for system errors. Defense in depth.
- **UI-4 (inline onclick removal) — NOT directly applied to sidepanel.js.** This file uses one `onclick` on a dynamically-created reload button at line 313 (the catastrophic init-failure fallback) — created via `createElement` and `reloadBtn.onclick = () => location.reload()` at line 316, not an HTML `onclick=""` attribute, so CSP-safe. The UI-4 fix was applied in `failed-modal.js`.
- **UI-6 (ACK semantics) — lines 1915–1937.** Handler now returns `false` for unmatched messages so sibling listeners (`area-search-modal.js`, `storage-modal.js`) get a chance to ACK. Pre-fix the unconditional `sendResponse({received:true})` + `return true` stole the channel and suppressed their responses.
- **UI-7 — `stopScraping` uses `state.currentTabId` (captured at start), not the focused tab.** Lines 508–538. Prevents the case where a user starts on the Maps tab, switches to Gmail, clicks Stop, and the local UI flips while the original Maps tab keeps observing.
- **UI-8 — `loadStats` (B9-2) wraps SW calls with timeout** so a hung SW can't freeze the sidepanel for Chrome's 5-min default (L886–L893).
- **UI-10 — missing-website badge uses `??` + `Math.max(0,...)`** (L1010–L1019) to preserve a legitimate `0` and zero-floor stale-stats negatives.
- **UI-004 — `statsRefreshInterval` is stored and cleared in `beforeunload`** (L13, L281–L292).
- **MED-015 / BLOCK-2** — error boundary around `initialize()` (L255–L322).
- **MED-017 / BLOCK-7** — `updateStats` debounced 100ms (L903–L911).
- **CRIT-008 / BLOCK-3** — `beforeunload` cleanup for both intervals (L281–L292).
- **P3-002** — retry-failed-businesses CTA + handler (L772–L806, badge visibility L991–L1007).
- **P3-006** — `state.MAX_ACTIVITIES = 100` cap on activity feed growth (L46, L1347–L1350).
- **M7-RACE1** — debounced click handler factory used on `startBtn` + `stopBtn` (L325–L348, L365–L366).
- **M7-MISS7** — `resetAll` now also resets website-extraction state + UI (L1265–L1306).
- **C3-003** — `startWebsiteExtraction` state-after-await (L616–L620).
- **B9-2** — `loadStats` timeout-wrapped (L886–L893).
- **B12-1 / B12-2** — area-search broadcast mirroring (`area_search_warning`, `area_search_captcha_detected`) at L1863 / L1883.
- **B2-4** — `detail_fetcher_kill_switch` toast + activity feed (L1898).
- **UX-1 (2026-05-15)** — `phase2_heartbeat` handler with edge-triggered circuit-open warning (L1737–L1780).
- **a1c1fd3 (UI/dialog race in completion-dialog)** — applied to `completion-dialog.js`, not directly here; sidepanel's `email_scraping_finished` handler (L1787–L1800) and the auto-completion delay in `updateEmailProgress` (L849–L860) feed the dialog the DB-truth stats it needs.
- **2026-05-15 log-noise filter** — `log_message` is no longer echoed in console traces but still feeds the activity feed (L1618–L1627).
- **Census §5.4 (2026-08-19)** — 12 orphan dispatcher case labels removed (no sender anywhere in the repo, re-verified by grep post S1-S12/M1-M17/R1-R5): the whole groups `statsUpdate`/`stats_update`, `scrapingFailed`/`scraping_failed`, `websiteProgress`/`website_progress`, `websiteExtractionComplete`/`website_extraction_complete`, plus the orphan aliases `newBusiness` (live sibling `business_found` kept), `emailFound` (live `email_found` kept), `emailScrapeProgress`+`email_scrape_progress` (live `scraping_progress` kept). Live equivalents for the removed groups: `website_extraction_progress`/`website_extraction_finished` (sent by website-extractor) and the DB-truth stats path (`loadStats`→`updateStats`). Anti-resurrection + live-sibling pins: `tests/run-census-dead-code-node.mjs`.
- **Census §5.1 (2026-08-19)** — `ui/sidepanel-reset.js` deleted (never loaded in production; `resetAll()` performs the website-state reset inline — M7-MISS7 behavior pinned by the census runner). Its test-only suite `tests/sidepanel.test.js` and the `tests/index.html` import were removed with it (wave4/B9-1 precedent).

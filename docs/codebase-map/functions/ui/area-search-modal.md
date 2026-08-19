# ui/area-search-modal.js (751 LOC)

> **Role:** Configuration + live-progress UI for the area-search feature (Turbo Mode parallel-tab Google Maps coverage of an Italian city). Self-contained: ships the HTML template, an inline `<style>` block, the form-handler logic, the progress updater, and the SW message listener. Dispatches `start/pause/resume/stop_area_search`. Subscribes to 4 SW broadcasts (`progress`, `complete`, `warning`, `captcha_detected`).

> **Bug-fix scars:** M-2 (button-state restore on error), UI-5 (legacy callback form replaced by Promise sendMessage + undefined-response guard), B12-1/B12-2 (in-modal warning banner for previously-silent SW signals), OBS-4 (DB-truth stats display in completion alert).

---

## Module-level

### Imports
None (classic script).

### Constants
- `areaSearchModalHTML` — template literal lines 10–332. **Includes** an inline `<style>` block (lines 178–331) — modal-scoped CSS for the switch toggle, stat cards, range, estimate box, warning banner, form styling.
- `AREA_SEARCH_WARNING_MIN_MS = 8000` (line 433) — minimum on-screen time for the warning banner; collapses bursts of repeated SW warnings within one cooldown.

### Module-level state
- `let _areaSearchWarningTimer = null` (line 432) — id of the auto-hide timer for the warning banner. Cleared and reset on every new warning (line 465) — avoids race where a stale timer hides a fresh warning.

---

## DOM lifecycle

### Inject
`initAreaSearchModal()` (line 338) runs on `DOMContentLoaded` OR immediately if the DOM is already parsed (lines 744–748). Body:
1. `document.body.insertAdjacentHTML('beforeend', areaSearchModalHTML)` (line 339).
2. Caches references to `modal`, `turboToggle`, `parallelSelect`, `radiusInput`, `radiusRange`, `keywordsInput`, `spacingSelect`.
3. Wires close/cancel/start/pause buttons (lines 350–353).
4. Overlay-click-to-close (lines 355–357).
5. Toggle Turbo Mode → show/hide `#turboSettings`, swap start-button label, recompute estimate (lines 360–371).
6. Parallel-tabs select change → updates the inline display + recomputes estimate.
7. Radius range/input two-way sync (lines 380–389).
8. Keywords + spacing input → recompute estimate.
9. **SW message listener registered here** (lines 397–412) — see Messages section.

### Key element IDs

**Config view (`#areaSearchConfig`):**
- `#areaSearchCity` (text input with `<datalist id="italianCities">`, 15 IT cities listed)
- `#areaSearchRadius` + `#areaSearchRadiusRange` (number+range, 10–200 km, default 100)
- `#radiusHint` (computed area display)
- `#areaSearchKeywords` (textarea, one per line)
- `#turboModeToggle` (checkbox, checked by default)
- `#turboSettings` (panel shown only when turbo enabled)
- `#parallelTabsSelect` (4/6/8/10/12, default 8)
- `#areaSearchSpacing` (5/8/12/15 km, default 8)
- `#areaSearchEstimate` (estimate box)
- `#estGridPoints`, `#estTotalSearches`, `#estBatches`, `#estTime`
- `#speedComparison`, `#oldTime`, `#newTime`

**Progress view (`#areaSearchProgress`):**
- `#areaSearchWarningBanner`, `#areaSearchWarningIcon`, `#areaSearchWarningText` (B12-1/B12-2)
- `#progressPercent`, `#progressBar`
- `#turboIndicator`, `#parallelInfo`
- `#progressStatus`
- `#progressCurrent` / `#progressTotal`
- `#progressBatch` / `#progressTotalBatches`
- `#progressElapsed`, `#progressRemaining`
- `#currentSearchInfo`, `#batchInfo`

**Footer:**
- `#cancelAreaSearchBtn` (becomes "Stop" in progress view, line 534)
- `#pauseAreaSearchBtn` (hidden in config view)
- `#startAreaSearchBtn`
- `#closeAreaSearchBtn` (header X)

---

## Public API (on `window`)

- `window.openAreaSearchModal` — line 750. Called from `sidepanel.js` `areaSearchBtn` click handler.
- `window.showAreaSearchWarning` — line 474. **Exported for testability** only (per comment).

### `initAreaSearchModal()` — line 338
- One-shot init: injects + wires.

### `openAreaSearchModal()` — line 477
- **Async.**
- Sets modal display flex.
- **UI-5 FIX:** Promise-form `chrome.runtime.sendMessage({ action: 'get_area_search_status' })` wrapped in try/catch (lines 496–501). Pre-fix used the legacy callback form without checking `chrome.runtime.lastError`; when SW was evicted, the callback fired with `response === undefined`, and `response?.isRunning` was falsy → modal fell through to `showConfigView()` even though a search WAS still running → user pressed Start → SECOND concurrent area search began, compounding the SEC-5 state-corruption fixed on the SW side.
- **Defensive fallback:** if `response === undefined` (SW unreachable), defaults to **progress view** instead of config (lines 505–510) to prevent duplicate start. Comment: "the user can still cancel".

### `closeAreaSearchModal()` — line 517
- `style.display = 'none'`.

### `showConfigView()` / `showProgressView()` — lines 521 / 529
- Toggle visibility of `#areaSearchConfig` vs `#areaSearchProgress`, swap button visibility + labels.

### `updateRadiusHint()` — line 537
- Renders `~{π·r²} km² coverage` next to the radius input.

### `updateEstimate()` — line 543
- Computes grid points (`ceil(π · (r/spacing)²)`), total searches (`gridPoints × keywords`), batches (`ceil(total / parallelTabs)` in turbo, else 1-per-search), estimated minutes (12s per batch in turbo, 30s per search legacy).
- Renders all six metric nodes + the speed-comparison line (shown only when turbo is ≥2x faster than sequential — line 583).
- Bails early (hides the estimate box) if city is empty or no keywords.

### `formatTime(minutes)` — line 594
- Returns `Xm` or `Xh Ym` depending on magnitude.

### `handleStart()` — line 601
- Reads form values, validates city + keywords (alert + early return on empty).
- Disables the Start button, swaps label to "⏳ Starting...".
- **Outgoing:** `chrome.runtime.sendMessage({ action: 'start_area_search', payload: { city, radiusKm, keywords, spacingKm, parallelTabs, turboMode } })` (line 621–631).
- On `response?.status === 'started'`: `showProgressView()`, write the parallel-tabs label into `#parallelInfo`.
- **M-2 FIX (lines 617, 634, 644–648):** tracks `startedSuccessfully`; only restores the button state if the transition to progress view did NOT happen. Pre-fix the `finally` block always restored the button label, briefly making it visible even when the progress view had taken over.

### `handlePause()` — line 652
- Queries `get_area_search_status`. If currently paused, sends `resume_area_search`; else sends `pause_area_search`. Updates button label to "⏸ Pause" / "▶ Resume".

### `handleCancel()` — line 665
- Behavior depends on button label:
  - "Stop" → confirms ("Stop the search?"), sends `stop_area_search`, returns to config view.
  - "Cancel" → `closeAreaSearchModal()`.

### `updateProgressUI(progress)` — line 677
- Writes 8 numeric fields + batch info from the `progress` payload.
- Updates pause button label based on `progress.isPaused`.

### `showAreaSearchWarning(payload, kind)` — line 435 (B12-1/B12-2)
- Toggles `.captcha` modifier class on the banner.
- Three payload shapes handled:
  - `captcha`: `{ cooldownMs, resumeAt }` → `"CAPTCHA detected — extension will retry after cooldown (Xs)"`.
  - `high_wake_fail_rate`: `{ type, rate, failed, total }` → `"High tab wake-fail rate (X% — F/T). Some records will fall back to legacy DOM extraction."`.
  - generic: `{ message, cooldownMs }` → message + optional cooldown suffix.
- Auto-hides after `max(cooldownMs, 8000) + 2000ms` grace (line 464). Previous timer is cleared on new warning to avoid stale-hide races (line 465).

### `handleComplete(result)` — line 701
- Closes modal first (so main UI is visible).
- **M17-4 (2026-08-19):** triggers a REAL sidepanel stats refresh via `window.GhostMapUI?.loadStats?.()` (the modal shares the page with `sidepanel.js`, which exports it; `loadStats` catches its own errors). Pre-fix this sent `{action:'get_stats'}` to the SW and discarded the response — a ghost round-trip that refreshed nothing (`get_stats` is request/response to the SENDER; the sidepanel never saw it), justified by a comment claiming a 5-second sidepanel auto-refresh (the fallback poll is actually every 3s — `sidepanel.js` `statsRefreshInterval`). Test: `tests/run-m17-honesty-quartet-node.mjs` (M17-4).
- **OBS-4 (2026-05-17):** stats are now DB-truth post-reconciliation in `background/area-search.js finishTurbo`. Display total + this-run breakdown: `"Businesses found: N (newThisRun new, duplicates already in DB)"`. Pre-fix showed `"Businesses found: 0"` because the counter was newly-saved-only.
- **SAVE-DLQ (2026-05-28):** appends `saveHealthText` so save loss is no longer silent — distinct, non-conflated lines built from `result.stats`: `recoveredFromQueue` (♻️ recuperati da ricerche precedenti), `failedSaveEvents` (⚠️ salvataggi falliti in questa ricerca — diagnostic), `pendingInQueue` (📥 in coda di recupero), `quotaFailures` (🛑 spazio pieno — per-run counter, no stale flag). Each line shown only when its count > 0.
- Final `alert(...)` with stats + saveHealthText + duration + a "Tip" line.

---

## Messages

### Outgoing (all raw `chrome.runtime.sendMessage`, **not** through `sendMessageWithTimeout`)

| Action | Where | Notes |
|---|---|---|
| `get_area_search_status` | 498, 654 | `openAreaSearchModal`, `handlePause` |
| `start_area_search` | 621 | `handleStart` — full payload |
| `resume_area_search` | 657 | |
| `pause_area_search` | 660 | |
| `stop_area_search` | 668 | |
| ~~`get_stats`~~ | — | REMOVED (M17-4, 2026-08-19): was a ghost round-trip — `handleComplete` now calls `window.GhostMapUI.loadStats()` directly |

**Gap:** these are not wrapped with `sendMessageWithTimeout`. The UI-5 fix only added try/catch + undefined guard to `get_area_search_status`. `start_area_search` and the others can still hang indefinitely on SW eviction. **Migration candidate.**

### Incoming (lines 397–412)
`chrome.runtime.onMessage.addListener` with switch on `message.action`:

| Action | Handler |
|---|---|
| `area_search_progress` | `updateProgressUI(message.payload)` |
| `area_search_complete` | `handleComplete(message.payload)` |
| `area_search_warning` | `showAreaSearchWarning(payload, 'warning')` (B12-1/B12-2) |
| `area_search_captcha_detected` | `showAreaSearchWarning(payload, 'captcha')` (B12-1/B12-2) |

Pre-B12-1/B12-2: the SW emitted the last two but no UI listener was wired — the audit comment at `background/area-search.js:601–604` explicitly flagged this. Fix: dispatch to in-modal banner AND (per the comment at lines 419–421) mirror to sidepanel for the persistent activity feed so the signal survives modal close.

---

## CSP compliance audit

- **No inline `onclick`.** All bindings via `addEventListener` (lines 350–353, 360, 374, 380, 385, 392, 393).
- **No `innerHTML` with user data.** The template is a static literal (city names hard-coded in `<datalist>`). All runtime writes use `textContent` (lines 540, 575–579, 585–586, 680–698, 459).
- **One innerHTML pattern:** `startBtn.innerHTML = '⏳ Starting...'` (line 615), `pauseBtn.innerHTML = '⏸ Pause' / '▶ Resume'` (lines 658, 661, 695). Static strings, safe.
- **No eval, no Function().**
- **Clean.**

---

## Dead code / unused exports

- `window.showAreaSearchWarning` (line 474) — exported "for testability". Confirm there is an actual test consuming it; if not, this is exposing implementation surface unnecessarily.
- No other dead code.

---

## Risks

- **SW IPC hang vulnerability** on `start_area_search` and pause/resume/stop — not wrapped with timeout. A user clicking Start on a freshly-evicted SW will see the Starting... button forever.
- The runtime-message listener (line 397) is **module-scoped** — registered once at init. If `initAreaSearchModal` is called twice (currently guarded by being one-shot DOMContentLoaded), the listener would double-fire. Currently safe but a future refactor that supports modal re-init must remove the listener first.
- The `setTimeout(..., displayMs)` for the warning banner (line 466) is the only timer; cleaned up via `clearTimeout` on each new warning (line 465) **and** by `closeAreaSearchModal` (UI-2 FIX 2026-05-27). Pre-UI-2 the close path did not clear the pending timer — callback was idempotent (banner element still in DOM) but the timer occupied a browser timer slot until firing. Test: `tests/run-ui2-area-search-warning-timer-cleanup-node.mjs`.
- The completion alert uses `result.stats.businessesFound || 0` (line 727) — the `||` would treat a legitimate `0` (DB-truth: no businesses scraped in this run) as nullish. This was the OBS-4 fix scenario; in the current code the breakdown text `(newThisRun new, duplicatesThisRun already in DB)` makes a literal "0 found" still informative, but the underlying `||` should be `??` for full safety.

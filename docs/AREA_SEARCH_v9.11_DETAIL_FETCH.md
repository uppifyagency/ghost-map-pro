# Area Search — detail-fetch mirror (v9.11)

> **TL;DR**: Area Search now wakes the manual-mode observer in each popup
> tab + waits for `/maps/preview/place` fetches to drain before closing.
> Phone coverage target: ~22% (DOM-only) → ≥99% (matches v9.10 manual mode).

## Why

v9.10 introduced auto-enrichment of phone/website/address via the
reverse-engineered `/maps/preview/place` endpoint. It works in manual
mode (user opens Maps, clicks "Start Monitoring"). It did NOT work in
Area Search because:

| Gap | Symptom |
|---|---|
| Observer never started in Area Search popup tabs | `business_found` events never fired from observer → no `_maybeFireDetailFetch` calls |
| Tab closed immediately after `extractEnhanced` | Even if observer started, in-flight detail-fetch requests aborted at tab close → `business_enrichment` payloads lost |
| No telemetry | Couldn't tell if anti-detection (`killSwitch`) was tripping silently |

## What changed

Three helpers added to [background/area-search.js](../background/area-search.js):

1. **`_wakeObserversInTabs(tabs)`** — sends `start_scraping` to each
   popup tab (3× retry, 200ms backoff). Activates the manual-mode
   observer in ISOLATED world before scrolling starts so the
   MutationObserver is already listening when DOM mutations begin.

2. **`_waitForDetailFetcherIdle(tabs, timeoutMs)`** — polls
   `window.__ghostMapDetailFetcherStats()` (MAIN world) every 500ms
   until every tab reports `inflight=0 && queued=0`, or until
   `CONFIG.areaSearch.drainTimeoutMs` (default 15s) expires. Hard cap
   prevents indefinite block.

3. **`_collectDetailFetcherStats(tabs)`** — snapshot per-tab stats for
   the post-batch summary log + cumulative `TURBO_STATE.stats.detailFetch`.

`runTurboV3` calls #1 after `pageLoadWait`, #2 in the `finally` block
before `cleanupTabs`. extractEnhanced remains untouched — it still
runs and feeds `save_business_batch` as before. The two paths converge
in `handleBusinessFound` (canonical DB key from v9.10 ensures no
duplicate-detection races).

## Configuration

```js
// lib/config.js
areaSearch: {
    useDetailFetch: true,        // master flag, set false to revert
    drainTimeoutMs: 15_000       // hard cap on the drain wait
}
```

Rollback path:
- `useDetailFetch: false` → reload extension. Reverts to v9.10
  Area-Search behavior (extractEnhanced only, ~22% phones).

## Manual QA — real-Chrome smoke test

> **Pre-requisites**: Chrome with extension loaded (chrome://extensions
> → Reload after pulling), test query that historically produces many
> phone-less cards (Italian restaurants/pizzerie are reliable).

### Procedure

1. **Reload extension** at chrome://extensions
2. **Open sidepanel**, click the area-search modal
3. **Configure**:
   - Location: Modena
   - Keywords: `pizzeria`
   - Radius: 5km
   - Turbo Mode: ON, parallel tabs: 4 (start small, scale up)
4. **Open the SW DevTools console** (chrome://extensions → click "service
   worker" link). Filter for `[AREA]` and `[RETRY]` and `[ENRICH]`.
5. **Run** Area Search.
6. **Watch the SW console** for these three signals:

| Log line | Meaning |
|---|---|
| `🔔 Observer wake: N ack / 0 fail` | All popup tabs accepted `start_scraping`; observer is alive. |
| `✓ detail-fetcher drained: X/Y succeeded across N tabs in Tms (kill-switch: 0)` | Drain completed cleanly — per-tab fetches landed before tab close. |
| `[ENRICH] Merged deep-fields for <title>` | Each successful merge into IDB. Should appear roughly once per phone-less card. |

7. **Wait for "Idle" status** in sidepanel.
8. **Export CSV** from sidepanel, count non-empty `phone` column.
9. **Compute coverage**: `phones / total_records`. Target ≥99% on
   restaurant/pizzeria queries.

### Failure modes

| Symptom | Diagnosis | Action |
|---|---|---|
| `Observer wake: 0 ack / N fail` | Content script not yet ready when wake message sent. | Increase `pageLoadWait` in TURBO_CONFIG. Or check chrome://extensions for content-script load errors. |
| `detail-fetcher drain TIMEOUT after 15000ms: ... aborted by tab close` | Drain timeout too short for the batch size. Aborted enrichments are lost. | Increase `CONFIG.areaSearch.drainTimeoutMs` to 25000. |
| `kill-switch: N` (where N > 0) | Maps started rate-limiting `/maps/preview/place`. detail-fetcher tripped its kill switch in those tabs. | Reduce `parallelTabs` (e.g. 8 → 4). Or disable for the session: `localStorage.removeItem('gmp.detailFetchEnabled')` in any Maps tab + reload. |
| Phone coverage stays at ~22% | `useDetailFetch=false` somehow, OR observer.start() is failing. | Check `CONFIG.areaSearch.useDetailFetch === true`. Open one of the popup tabs DevTools, check for `[Ghost Map]` logs from observer. |
| `[ENRICH] No existing business for X — queued for retry` log spam | Race window — business_enrichment beat business_found. v9.10 retry queue should drain these. | Verify `[RETRY] drained` lines also appear. If many `[RETRY] expired`, the race window is wider than 30s — investigate. |

### Anti-detection observability

`TURBO_STATE.stats.detailFetch` accumulates across batches:

```js
{
    requested: <total /maps/preview/place fetches issued>,
    succeeded: <responses that yielded fields>,
    killSwitchTrips: <tabs where rate-limit tripped>,
    drainTimeouts: <batches where drain didn't fully complete>
}
```

If `killSwitchTrips > 0` after a single full session, lower
`parallelTabs` or extend `batchDelay` between batches.

## Architecture refresher

```
Area Search batch:
  ├─ chrome.windows.create(popup, /maps/search/...) × N
  │    │
  │    ↓ manifest auto-injects:
  │    │   - loader.js (ISOLATED, document_idle)
  │    │     → imports content/gmb/index.js
  │    │     → DOMObserver constructed but DORMANT
  │    │   - state-watcher.js (MAIN, document_start)
  │    │   - detail-fetcher.js (MAIN, document_start)  ← exposes
  │    │     window.__ghostMapDetailFetcherStats
  │    │
  │    ↓ runTurboV3:
  │    │ await sleep(pageLoadWait)
  │    │ ★ NEW: _wakeObserversInTabs ────→ chrome.tabs.sendMessage('start_scraping')
  │    │                                     → observer.start() in ISOLATED
  │    │                                     → MutationObserver attached
  │    │ injectHumanScroll                  ─→ DOM mutations fire
  │    │                                     → observer.extractBusinessData
  │    │                                     → sendMessage('business_found')
  │    │                                     → _maybeFireDetailFetch
  │    │                                     → postMessage('gmp:detail:request')
  │    │                                     → fetch /maps/preview/place
  │    │                                     → postMessage('gmp:detail:response')
  │    │                                     → sendMessage('business_enrichment')
  │    │ extractEnhanced                    ─→ DOM regex (legacy path, unchanged)
  │    │                                     → save_business_batch → handleBusinessBatch
  │    │ ★ NEW: _waitForDetailFetcherIdle ──→ poll __ghostMapDetailFetcherStats
  │    │                                     until inflight=queued=0 (or 15s)
  │    │ cleanupTabs                        ─→ all in-flight done, safe to close
  │    └─
```

The two enrichment paths (extractEnhanced + observer/detail-fetcher) BOTH
land in `handleBusinessFound`. Canonical DB key (v9.10) ensures the
second path's lookup hits the first path's record → fill-the-holes
merge → no duplicate-save error. Verified in commit `596de7d`.

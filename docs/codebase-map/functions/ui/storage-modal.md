# ui/storage-modal.js (465 LOC)

> **Role:** Self-contained Chrome storage details modal. Renders a fixed HTML template into `document.body` on `DOMContentLoaded`, wires 6 buttons via `addEventListener`, and exposes 7 functions on `window`. Triggers destructive IDB cleanup (clear-old-emailed, clear-old, clear-all) through SW IPC.

> **Carries multiple recent bug-fix scars:** UI-1 (CSP / inline onclick), UI-2 (undefined response guard), UI-3 (SW-eviction timeout), UI-8 (NaN/Infinity in percent), UI-02 (flat `get_stats` response shape), UI-009 (record-size estimate), B10-1/B10-2/B10-3 (truthful labeling + SW-side filter + await on clear).

---

## Module-level

### Imports
None (classic script).

### Constants
- `storageModalHTML` (template literal, lines 13–139) — the full modal markup as a string.
- `avgRecordSize = 800` bytes (line 245, UI-009) — heuristic per-record IDB size used to estimate IndexedDB bytes from the count returned by `get_stats`. Documented breakdown: name(50)+address(100)+phone(15)+email(50)+website(80)+category(40)+placeId(50)+timestamps(50)+social(150)+meta(200)≈785 → rounded to 800.

### Module-level state
None — modal element queried on demand inside each function. The modal stays in the DOM after first inject and is hidden via `style.display = 'none'`.

---

## DOM lifecycle

### Inject
`document.addEventListener('DOMContentLoaded', ...)` (line 142). Body:
1. `document.body.insertAdjacentHTML('beforeend', storageModalHTML)` — injects markup (line 143).
2. Wires `#storageDetailsBtn` → `openStorageModal` (line 147–149).
3. **UI-1 FIX (2026-05-10):** Wires the 6 in-modal buttons by id via `addEventListener` (lines 161–177). The pre-fix inline `onclick=` attributes were blocked by MV3 default CSP (`script-src 'self'`), leaving the destructive panel non-responsive. Bindings:

| id | handler |
|---|---|
| `closeStorageModalBtn` (header X) | `closeStorageModal` |
| `closeStorageModalFooterBtn` (footer Close) | `closeStorageModal` |
| `refreshStorageDetailsBtn` | `refreshStorageDetails` |
| `clearOldEmailedBtn` | `clearOldEmailedBusinesses` |
| `clearOldBusinessesBtn` | `clearOldBusinesses` |
| `confirmClearAllBtn` | `confirmClearAll` |

Defensive `console.warn` if any id is missing (line 175) — guards against HTML/JS drift.

### Key element IDs (in the injected modal)
- Overlay: `#storageModal` (display flex/none)
- Header X: `#closeStorageModalBtn`
- Overview metrics: `#detailTotalUsed`, `#detailQuota`, `#detailPercent`
- Breakdown: `#indexedDBSize`, `#businessCount`, `#chromeStorageSize`
- Cleanup buttons: `#clearOldEmailedBtn`, `#clearOldBusinessesBtn`, `#confirmClearAllBtn`
- Footer: `#refreshStorageDetailsBtn`, `#closeStorageModalFooterBtn`

> **Note on id collision avoidance:** the footer Close button uses `closeStorageModalFooterBtn` (line 135) to avoid collision with the header X `closeStorageModalBtn` (line 18). Documented in source comment line 132–133.

---

## Public API (on `window`)

All exports at lines 458–464:

| Export | Line | Purpose |
|---|---|---|
| `openStorageModal` | 458 | Show modal + trigger refresh. |
| `closeStorageModal` | 459 | Hide modal. |
| `refreshStorageDetails` | 460 | Re-query `navigator.storage.estimate()` + SW stats and re-render. |
| `clearExportedBusinesses` | 461 | **Legacy alias** for `clearOldEmailedBusinesses` (B10-1 truthful-label refactor). |
| `clearOldEmailedBusinesses` | 462 | Clear businesses scraped >7 days ago that have an email. |
| `clearOldBusinesses` | 463 | Clear businesses scraped >30 days ago. |
| `confirmClearAll` | 464 | Two-gate confirm (`confirm()` + `prompt("DELETE ALL")`) then wipe IDB. |

### `openStorageModal()` — line 183
- **Async:** yes (awaits `refreshStorageDetails`).
- **Side effects:** sets `#storageModal.style.display = 'flex'`; calls `refreshStorageDetails()`.
- **Caller (external):** click on `#storageDetailsBtn` (wired in DOMContentLoaded).

### `closeStorageModal()` — line 194
- **Side effects:** sets `#storageModal.style.display = 'none'`.
- **Callers:** header X, footer Close, success path of `confirmClearAll` (line 440).

### `refreshStorageDetails()` — line 204
- **Async:** yes.
- **Side effects:** updates 6 text nodes (`detailTotalUsed`, `detailQuota`, `detailPercent`, `indexedDBSize`, `businessCount`, `chromeStorageSize`).
- **External calls:**
  - `navigator.storage.estimate()` (line 207).
  - `window.sendMessageWithTimeout({ action: 'get_stats' })` (line 231) — UI-3 fix.
- **UI-8 FIX (lines 209–225):** Pre-fix `estimate.usage / estimate.quota` produced `NaN` (both undefined) or `Infinity` (quota=0) and rendered literally as `"NaN%"` / `"Infinity%"`. Now guards `quota > 0` and surfaces `—` (em dash) when not computable. Edge cases handled: private browsing, ChromeOS profiles with quota disabled, mocked `navigator.storage` in tests.
- **UI-02 FIX (2026-06-09, lines 232–236):** `get_stats` returns the **FLAT** `getStatsWithQueue()` object (the sidepanel reads `stats.total` directly) — there is **no** `.stats` wrapper. Pre-fix `const stats = statsResponse?.stats || {}` was always `{}`, so `stats.total` defaulted to `0` and the modal always showed `"0 records / ~0.00 MB"` regardless of actual DB contents. Now reads the response directly: `const stats = statsResponse || {}` (line 236), then consumes `stats.total` for the record count (line 249) and IndexedDB-size estimate (line 246).

### `clearOldEmailedBusinesses()` — line 271
- **Async:** yes.
- **Friction gate:** `confirm(...)` (lines 272–278) with explicit warning that the filter is "age + has-email", not export status.
- **Outgoing messages (SW):**
  - `{ action: 'get_old_emailed_business_ids', payload: { daysAgo: 7 } }` (line 288) — B10-3 server-side filter (pre-fix this fetched the entire DB to the UI and filtered client-side; 8MB+ IPC + truncation risk).
  - `{ action: 'delete_business_batch', urls }` with 30s timeout (line 309–312) — UI-003 batch instead of O(n) per-record.
- **UI-2 FIX (lines 314–325):** explicit `if (!result)` guard before `result.deleted`. Pre-fix accessed `.deleted` on `undefined` when SW was mid-eviction, throwing TypeError swallowed by outer catch as a confusing message while the SW may have actually completed the deletion.
- **Result reporting:** `alert("Deleted N old businesses with emails")` (line 327), then `refreshStorageDetails()`.

### `clearExportedBusinesses()` — line 338
- **B10-1 backward-compat alias:** simply forwards to `clearOldEmailedBusinesses()`. Preserved in case external code is bound to `window.clearExportedBusinesses`. **Candidate for removal in a future major version.**

### `clearOldBusinesses()` — line 345
- Same pattern as `clearOldEmailedBusinesses` but with `daysAgo: 30` and no email-filter component.
- Outgoing: `{ action: 'get_old_business_ids', payload: { daysAgo: 30 } }` (line 354), then `delete_business_batch` (line 372, 30s timeout).
- UI-2 guard at line 379.

### `confirmClearAll()` — line 395
- **Two-gate friction:**
  1. `confirm()` listing what will be deleted (lines 397–402).
  2. `prompt('Type "DELETE ALL" to confirm:')` (line 407) — string-match gate.
- **Outgoing:** `{ action: 'clear_data' }` with **60s** timeout (line 425). Per UI-3 comment, large IDBs (50K+ records) can take 20-30s on a cold SW.
- **B10-2 FIX (lines 410–445):** pre-fix this was fire-and-forget — modal closed immediately. If the SW errored or was in eviction race, the user saw the modal close (= assumed success) while the DB remained intact — silent failure on the most destructive op in the UI. Now awaits SW response, surfaces success/failure, only closes modal on confirmed success.
- **Response shape tolerance (line 429–433):** accepts `{status:'success'}`, `{ok:true}`, or "no error key" as success. Forward-compat for SW handler shape evolution.

---

## Messages

### Outgoing (to SW via `sendMessageWithTimeout`)
| Action | Timeout | Where |
|---|---|---|
| `get_stats` | 15s | line 231 |
| `get_old_emailed_business_ids` | 15s | line 288 |
| `delete_business_batch` | **30s** | line 309, 372 |
| `get_old_business_ids` | 15s | line 354 |
| `clear_data` | **60s** | line 425 |

### Incoming (from SW)
**None.** This modal does not subscribe to `chrome.runtime.onMessage`. It is purely request/response.

---

## CSP compliance audit

- **No inline event handlers** in the JS-emitted template. The pre-existing inline `onclick=` was the bug fixed by UI-1; current template uses `id="..."` only and binds in JS. **Clean** (audit verified by reading lines 13–139).
- **No `innerHTML` with user data.** The only writes are `textContent` (lines 223–248). The injected `storageModalHTML` is a static literal — no interpolation of any variable. **Clean.**
- **`insertAdjacentHTML('beforeend', storageModalHTML)`** (line 143) uses a static string only. **Safe.**
- Native `alert()`, `confirm()`, `prompt()` are used intentionally per BLOCK-10 / LOW-017 comment (lines 5–10) — friction pattern for destructive ops.

---

## Dead code / unused exports

- **`clearExportedBusinesses` alias** (line 338, exported line 457) — pure forwarder. Kept for backward compat per the B10-1 comment. **Candidate for removal** if no external HTML/code binds to `window.clearExportedBusinesses`.

---

## Risks

- The 6 button bindings are paired with id strings in a literal table (lines 161–168). If the template is edited and an id renamed, the `console.warn` defensive log surfaces at runtime but the button silently no-ops in production. A static check (e.g. parse template + assert each id exists) would catch this at build time.
- `refreshStorageDetails` reads `stats.total` off the flat `get_stats` response (UI-02). If the SW returns a successful but malformed response (missing `total` key), the `|| 0` fallback defaults to `0`, so the display reads "~0.00 MB / 0 records" which may look like a real but empty DB rather than an IPC issue. The response shape is now coupled to `getStatsWithQueue()` being flat — if a future SW change re-wraps stats in a `.stats` envelope, this reverts to the UI-02 bug.

---

## Recent fixes referenced

- **UI-02 (2026-06-09):** `refreshStorageDetails` now reads stats from the flat `get_stats` response — `const stats = statsResponse || {}` (line 236) — instead of `statsResponse?.stats`, which was always `{}` because `get_stats` returns the flat `getStatsWithQueue()` object with no `.stats` wrapper. Fixes the modal always showing "0 records / ~0.00 MB".
- **UI-009:** documented `avgRecordSize = 800` byte heuristic for the IndexedDB-size estimate.
- **UI-8 (2026-05-10):** guard `quota > 0` and render `—` instead of `"NaN%"` / `"Infinity%"` in the percent overview.
- **UI-3 (2026-05-11):** route all SW IPC through `sendMessageWithTimeout` so calls reject (15s/30s/60s) instead of hanging on SW eviction.
- **UI-2 (2026-05-10):** explicit `if (!result)` guard before reading `.deleted` on a possibly-`undefined` SW response.
- **UI-1 (2026-05-10):** bind 6 modal buttons via `addEventListener`; pre-fix inline `onclick=` was blocked by MV3 default CSP.
- **B10-1 / B10-2 / B10-3 (2026-05-10):** truthful "clear old emailed" labeling, await on `clear_data`, and SW-side cursor filter for bounded IPC payload.

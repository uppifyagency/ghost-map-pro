# ui/messaging.js (51 LOC)

> **Role:** Shared timeout-protected `chrome.runtime.sendMessage` wrapper, exposed on `window`. Hoisted to a standalone classic script so it can be loaded BEFORE every UI consumer (sidepanel.js + all modals). Fix for **UI-3 (2026-05-11)** — the helper used to live inline in `sidepanel.js` and was not reachable by `storage-modal.js`, which still issued 6 raw `chrome.runtime.sendMessage` calls. If the MV3 service worker was evicted between user click and IPC delivery, those promises hung forever (Chrome never auto-rejects on SW silence) and modals locked up.

---

## Module-level

### IIFE
Entire module is a single `(function(){ 'use strict'; ... })()` at line 21–50. No exports outside the wrapper; the only public surface is the `window.sendMessageWithTimeout` assignment on line 49.

### Constants
- `DEFAULT_TIMEOUT_MS = 15000` (line 24) — default reject window. Per the doc comment, destructive long-running ops (`clear_data`, `delete_business_batch`) should pass an explicit longer timeout (30s / 60s).

### Module-level state
None. Pure stateless helper.

---

## Public API

### `sendMessageWithTimeout(message, timeoutMs = 15000)` — line 31
- **Visibility:** exposed as `window.sendMessageWithTimeout`.
- **Async:** yes.
- **Params:**
  - `message:object` — the `chrome.runtime.sendMessage` payload, e.g. `{ action: 'get_stats' }`.
  - `timeoutMs:number` — reject window, default `15000`.
- **Returns:** `Promise<any>` — resolves with the SW response, rejects with `Error('MESSAGE_TIMEOUT: Background not responding')` after `timeoutMs`.
- **Side effects:** schedules + clears one `setTimeout` per call (cleaned up in `finally`, line 43–45 — no timer leak).
- **Error semantics:**
  - Timeout → throws `Error` with message prefix `MESSAGE_TIMEOUT:`.
  - Underlying `chrome.runtime.sendMessage` rejection → propagated as-is (e.g. `"Could not establish connection. Receiving end does not exist."`).
  - SW responds with `undefined` (no listener) → resolves to `undefined`, **does not** throw. Callers must guard (see `storage-modal.js:322`, `storage-modal.js:379`).
- **Implementation note:** `Promise.race` against a timer; the timer is cleared in `finally` so the unresolved timeout promise can be GC'd.

---

## DOM lifecycle

None. No DOM access, no listeners. Loads inert and exposes one function.

---

## Messages

This module **sends** nothing on its own — it is a wrapper. Callers pass the action payload.

This module **subscribes** to nothing — no `chrome.runtime.onMessage` listener.

---

## CSP compliance

- No `innerHTML`, no inline handlers, no DOM injection.
- No eval, no dynamic `Function()`.
- **Clean.**

---

## Call sites (exhaustive)

Resolved against the current tree:

| File | Lines | Action(s) | Custom timeout |
|---|---|---|---|
| `ui/sidepanel.js` | 208 (alias capture) | — | — |
| `ui/sidepanel.js` | 555, 613, 623, 658, 683, 704, 721, 832–833, 1096, 1117, 1161, 1319, 1368, 1489, 1959, 2200 | `extract_missing_websites`, `pause/resume_website_extraction`, `start/resume/stop_email_scraping`, `retry_failed_businesses`, `get_stats`, `get_queue_status`, `export_data`, `export_emails_markdown`, `factory_reset`, `get_live_stats`, `get_autoscaler_stats`, `update_settings`, import-related | default 15s |
| `ui/storage-modal.js` | 231 | `get_stats` | default |
| `ui/storage-modal.js` | 288 | `get_old_emailed_business_ids` | default |
| `ui/storage-modal.js` | 309 | `delete_business_batch` | **30000** |
| `ui/storage-modal.js` | 354 | `get_old_business_ids` | default |
| `ui/storage-modal.js` | 372 | `delete_business_batch` | **30000** |
| `ui/storage-modal.js` | 425 | `clear_data` | **60000** |

### Non-consumers (notable)

- `ui/area-search-modal.js` — uses raw `chrome.runtime.sendMessage` at lines 498, 621, 654, 657, 660, 668, 709. **Gap:** the same SW-eviction risk that motivated UI-3 still applies to this modal. See `area-search-modal.md` UI-5 comment for partial mitigation (try/catch + undefined-response guard on `get_area_search_status`), but `start_area_search` / `pause_area_search` / `stop_area_search` / `resume_area_search` are not wrapped.
- `ui/failed-modal.js` — uses its own local `sendMessageWithRetry` helper (line 266) with 3 retries + exponential backoff. Does **not** consume `sendMessageWithTimeout`. The two helpers solve different problems (timeout vs. retry); consider unifying.
- `ui/welcome.js` — calls `chrome.tabs.create`, no `runtime.sendMessage`.

---

## Load order constraint

Per `ui/sidepanel.html:713–721`, the script order is:

```
dev-bootstrap.js
messaging.js        ← must be before any modal/sidepanel script
animations.js
failed-modal.js
storage-modal.js
area-search-modal.js
sidepanel.js
```

If a future commit re-orders these, `window.sendMessageWithTimeout` will be `undefined` at module-load time of the modals and `sidepanel.js:208` (`const sendMessageWithTimeout = window.sendMessageWithTimeout`) will capture `undefined`. The aliasing is intentional (see comment lines 200–207) but creates a load-order trap; a defensive `if (!fn) throw` at the top of `sidepanel.js` would surface drift early.

---

## Dead code / unused exports

None. The single exported function has 7+ consumers.

---

## Risks

- **Silent `undefined` return** when SW has no listener: callers must explicitly guard (`if (!response) {...}`). Documented in `storage-modal.js` UI-2 fix (lines 314–325 / 378–382). Not all call sites in `sidepanel.js` apply the same guard — audit recommended.
- **No request-id correlation:** if SW responds AFTER the timeout, the late response is discarded silently (resolved promise was already rejected). Acceptable for idempotent reads (`get_stats`); risky for state-mutating actions where the user may retry while a slow SW is still completing the first call. The 30s/60s timeouts for destructive ops mitigate but do not eliminate.

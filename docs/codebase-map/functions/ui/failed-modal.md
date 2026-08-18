# ui/failed-modal.js (779 LOC, of which ~270 LOC are CSS string at the tail)

> **Role:** "Failed Businesses" modal — categorizes records that did not produce an email into 4 buckets (noEmail, cloudflare, error, noWebsite), displays counts + a per-business list, exports a CSV, and offers a one-click "Retry All Failed" that delegates to the SW.

> **Self-contained:** ships its own HTML, its own CSS (`modalStyles` injected at the end), its own `sendMessageWithRetry` (which since **S11** routes every attempt through the shared `window.sendMessageWithTimeout` from `messaging.js`), and its own `escapeHtml` / `safeHref` helpers.

---

## Module-level

### Imports
`cleanEmailsForCsv` from `../lib/exportSanitize.js` (**E6**, ATP 2026-07-17) and `categorizeFailure` from `../lib/failedCategories.js` (**S11**, 2026-08-18 — the predicate moved there VERBATIM so the SW `get_failed_businesses` action filters with the exact same algorithm). The file is an **ES module** — `ui/sidepanel.html:730` loads it with `type="module"`. The `window.*` exports at the tail (openFailedModal/…) still expose the handlers globally; listeners self-attach via `DOMContentLoaded` (fires after the deferred module executes). Transitive import chain (exportSanitize → config → businessUpdates) is pure — no chrome/DOM at module-eval. Messaging relies on `window.sendMessageWithTimeout` from the classic `ui/messaging.js`, loaded before this module (pinned by sidepanel-html tests).

### Constants
- `failedModalHTML` — template literal lines 14–67. Static markup, no interpolation.
- `modalStyles` — template literal lines 570–776. CSS-only.

### Module-level state
None. All state is queried from the DOM on each refresh.

---

## DOM lifecycle

### Inject
`document.addEventListener('DOMContentLoaded', ...)` (line 70):
1. `document.body.insertAdjacentHTML('beforeend', failedModalHTML)` (line 71).
2. Wires the trigger pair: both `#viewFailedBtn` AND `#failedStatCard` open the modal (lines 74–77) — single handler `openFailedModal` for either.
3. Wires close, export, retry buttons (lines 79–97).
4. Overlay-click-to-close (lines 100–107) — `e.target === modal` guard so child clicks don't dismiss.

Styles are injected at the very end (line 779: `document.head.insertAdjacentHTML('beforeend', modalStyles)`).

### Key element IDs (in the injected modal)
- Overlay: `#failedModal`
- Header X: `#closeFailedModalBtn`
- Counters: `#failedTotalCount`, `#noEmailCount`, `#cloudflareCount`, `#errorCount`, `#noWebsiteCount`
- List container: `#failedBusinessesList`
- Footer: `#exportFailedBtn`, `#retryFailedFromModalBtn`, `#closeFailedModalFooterBtn`
- Runtime-rendered retry inside error state: `#failedModalRetryBtn` (created in `loadFailedBusinesses` error branch, line 247).

---

## Public API (on `window`)

Lines 564–567:

| Export | Purpose |
|---|---|
| `openFailedModal` | Show modal + call `loadFailedBusinesses`. |
| `closeFailedModal` | Hide modal. |
| `exportFailedBusinesses` | Export CSV of categorized failures. |
| `loadFailedBusinesses` | Re-fetch + re-render. |

### `openFailedModal()` — line 113
- **Async:** yes. Displays modal then awaits `loadFailedBusinesses`.

### `closeFailedModal()` — line 127
- **Side effects:** `style.display = 'none'`.

### `categorizeFailure(business)` — **moved to `lib/failedCategories.js` (S11)**
- **Pure function.** Returns `'noEmail' | 'cloudflare' | 'error' | 'noWebsite' | null`. Lives in the lib layer since S11 (2026-08-18) so the SW `get_failed_businesses` action and this modal share ONE predicate; the modal imports it. Relation to the SW retry-set (lib/db.js `getFailedBusinesses`) — extra display-only categories and the one retry-only divergence — is documented in the lib file's header and pinned by `tests/run-s11-failed-modal-slim-payload-node.mjs`.
- **Priority order:** has-email → null; has-cloudflare-error → 'cloudflare'; scraped+error → 'error'; scraped+no-email → 'noEmail'; no-website → 'noWebsite'; otherwise null (pending, not a failure).
- **E6 (ATP 2026-07-17):** `hasEmail` is derived from `cleanEmailsForCsv(business.email)`, NOT raw `business.email` truthiness. A business whose only emails are blacklisted/garbage has `business.email` truthy but the cleaned value empty — the raw check under-counted failures vs the authoritative CSV (which uses the same SSOT). Test: `tests/run-atp-low-lc3-x3-x4-e4-e6-node.mjs` (static/text; the modal DOM rendering is not exercised headless — a manual click-test in the extension is recommended).
- **Cloudflare match:** case-insensitive substring + literal `'cloudflare_protected'` (lines 154–158).
- **Used by:** `loadFailedBusinesses` (line 222) and `exportFailedBusinesses` (line 462).

### `loadFailedBusinesses()` — line 185
- **Async:** yes. Sets list container to `<div class="loading-state">Loading...`.
- **Outgoing:** `sendMessageWithRetry({ action: 'get_failed_businesses' }, 3)` (**S11** — failed-only subset; pre-fix this pulled the ENTIRE DB via the get-all action). Response `{status, businesses, count, total}`; `total===0` renders the "No businesses in database yet" empty state, `total>0` with zero failures renders the success state.
- Categorizes the returned (already-filtered) businesses with the shared predicate, calls `updateCounts` + `renderFailedList`.
- **Error path (lines 234–257):** swaps the list container for an error state. The retry button is rendered with `id="failedModalRetryBtn"` and bound via `addEventListener` after innerHTML write (lines 252–255). **UI-4 fix** — see below.

### `sendMessageWithRetry(message, maxRetries = 3)` — line 266
- **Local retry loop over the SHARED wrapper** (S11): each attempt is `window.sendMessageWithTimeout(message)` (15s bound), retried on rejection with exponential backoff (`1000 * attempt` ms between attempts).
- Returns the SW response or throws the last error (worst case ≈ 3×15s + 3s backoff before the error state renders — bounded, never the pre-S11 infinite hang on raw `chrome.runtime.sendMessage`).
- **Note:** if the SW resolves with `undefined`, this returns `undefined` immediately (no retry).

### `updateCounts(failed)` — line 291
- Mutates 5 text nodes with the array lengths.

### `renderFailedList(failed)` — line 312
- Builds 4 category sections via `renderCategory` (lines 319–333). If all four are empty, renders a success state ("No failed businesses").
- Writes via `container.innerHTML = html` (line 349) — **see CSP audit below**.

### `renderBusinessItem(b, errorType)` — line 358
- Returns an HTML string for one row.
- **Escapes all user fields** with `escapeHtml(b.title)`, `escapeHtml(b.phone)`, `escapeHtml(b.scrapeError)` (lines 364–381).
- **URLs:** wraps `b.website` + `b.googleMapsUrl` with `safeHref(...)` (lines 360, 372) — blocks `javascript:`, `data:`, `vbscript:` schemes (UI-002 fix, lines 546–560).

### `truncateUrl(url)` — line 398
- Hostname+path display, capped at 50 chars with `...` suffix.

### `retryFailedFromModal()` — line 412
- **Outgoing:** `window.sendMessageWithTimeout({ action: 'retry_failed_businesses' })` (**S11** — was the last raw `chrome.runtime.sendMessage` in the modal).
- **Response shape:** matches the actual `retry_failed_businesses` handler — `{ success, count }` / `{ noFailed }` / `{ success: false, error }`. **UI-01 fix** (2026-06-09), see below.
- On `response?.success`: alert `Retrying {count} failed businesses` + close modal + call `refreshStats` if defined globally (lines 429–436).
- On `response?.noFailed`: informational alert "No failed businesses to retry." (lines 437–438).
- Else: `alert('Error: ' + (response?.error || 'Could not start retry'))` (lines 439–440).

### `exportFailedBusinesses()` — line 450
- **Outgoing:** `sendMessageWithRetry({ action: 'get_failed_businesses' })` (**S11** — second former whole-DB load point; deliberately NOT cached/shared with `loadFailedBusinesses`: open and export are distinct gestures, possibly minutes apart, and a retry may have run in between — fresh small fetch beats a staleness bug).
- Defensive re-filter by the shared `categorizeFailure !== null` (no-op today — SW already filtered), builds a 6-column CSV (`Business Name, Website, Phone, Category, Error Reason, Google Maps URL`).
- BOM prefix `﻿` for Excel compatibility (line 470).
- Download via `Blob` + `URL.createObjectURL` + anchor click + `revokeObjectURL` (lines 495–503).
- Filename: `ghost_map_failed_${ISO-date}.csv`.

### `escapeCsvField(field)` — line 523
- Doubles inner quotes, replaces newlines with space.

### `escapeHtml(text)` — line 533
- `div.textContent = text; return div.innerHTML;` — the DOM-encode trick. XSS-safe for HTML-text-content interpolation. **Does not** escape for attribute context, but `renderBusinessItem` only uses it inside attributes that are themselves wrapped in double quotes after passing through it — acceptable because the entity-encoded output contains no unescaped quote characters.

### `safeHref(url)` — line 546
- Blocks `javascript:`, `data:`, `vbscript:` (case-insensitive). Adds `https://` if no scheme. Returns `'#'` for blocked URLs after a `console.warn`.

---

## Messages

### Outgoing (all via `window.sendMessageWithTimeout` since S11 — zero raw `chrome.runtime.sendMessage`)
| Action | Helper | Where |
|---|---|---|
| `get_failed_businesses` | `sendMessageWithRetry` (3 attempts, 1s/2s backoff, each attempt 15s-bounded) | `loadFailedBusinesses`, `exportFailedBusinesses` |
| `retry_failed_businesses` | `window.sendMessageWithTimeout` direct | `retryFailedFromModal` |

### Incoming
**None.** No `chrome.runtime.onMessage` listener.

---

## CSP compliance audit

### UI-4 inline `onclick` fix — STATUS: **APPLIED** at lines 236–255

The bug pre-fix lived in the error-state render of `loadFailedBusinesses`. The original markup contained:

```html
<button onclick="loadFailedBusinesses()" ...>Retry</button>
```

which the MV3 default CSP (`script-src 'self'`) blocked exactly like UI-1 in `storage-modal.js`. Result: when the SW was unavailable, the user saw a Retry button that did nothing on click; the only recovery was closing and re-opening the modal.

**Current code (line 243–255):** renders with `id="failedModalRetryBtn"` (no inline handler), then queries and binds via `addEventListener('click', loadFailedBusinesses)`. Comment block at lines 236–242 documents the fix. **Verified clean.**

### Other CSP findings

- `container.innerHTML = html` (line 349) — **html is constructed via `renderBusinessItem` which escapes every user field through `escapeHtml` and every URL through `safeHref`.** No raw user data reaches the parser. **Safe by construction**, but the pattern is fragile: any future addition of a field to `renderBusinessItem` that forgets to wrap with `escapeHtml` would XSS. Consider moving to a DOM-builder helper.
- `listContainer.innerHTML = '<div class="loading-state">...'` (line 190) — static string, safe.
- Error state innerHTML (lines 243–251) — interpolates `error.message` through `escapeHtml`. Safe.
- The injected `modalStyles` block (line 779) is static — no user data, no risk.

---

## Dead code / unused exports

- The `failed-item` / `.business-info` / `.business-name` CSS classes (lines 608–633) appear unused — the actual row markup in `renderBusinessItem` uses `failed-business-item` / `failed-business-header` / `failed-business-details`. **Candidate for CSS cleanup.**
- Stray `}` at line 774 inside the `<style>` block — orphan closing brace after the BLOCK-10 LOW-020 comment about removed properties. Does not break CSS parsing (browsers tolerate it as an unmatched block boundary) but is a code-smell. Worth tidying.

---

## Recent fixes referenced

- **UI-01 (2026-06-09):** `retryFailedFromModal` now branches on `response?.success` / `response?.noFailed` / `response?.error` — the real shape returned by the `retry_failed_businesses` handler (`{success,count}` / `{noFailed}` / `{success:false,error}`). It previously matched the dead `response.status === 'retrying'` / `'no_targets'` (the shape of the deprecated `retry_failed_jobs`), so the modal always showed a false "Could not start retry" error even when the retry had started. Aligned with the correct consumer in `ui/sidepanel.js:723–731`. Comment block at lines 423–428.
- **UI-4 (2026-05-10):** replaced inline `onclick="loadFailedBusinesses()"` in the error-state Retry button (blocked by MV3 CSP `script-src 'self'`) with `id="failedModalRetryBtn"` + `addEventListener`. See CSP audit above.
- **UI-002:** `safeHref` blocks `javascript:` / `data:` / `vbscript:` schemes in rendered URLs.

---

## Risks

- ~~`retryFailedFromModal` uses raw `chrome.runtime.sendMessage`~~ — **RESOLVED by S11 (2026-08-18)**: every outgoing message goes through `window.sendMessageWithTimeout`; test-pinned (`run-s11-failed-modal-slim-payload-node.mjs` s11a/s11w).
- `sendMessageWithRetry` does not handle SW returning `undefined` (no listener) — first call resolves to `undefined`, `loadFailedBusinesses` throws "No response from background script" (line 198). Acceptable, but means the 3-retry budget is wasted on a connection that genuinely has no listener (no throw to catch).
- `categorizeFailure` includes the rule "no-website → noWebsite" only AFTER "was-scraped → ...". A business that has no website AND is somehow flagged `emailScraped:true` (data corruption) would be classed as `noEmail` instead of `noWebsite`. Low-risk but worth a defensive comment.

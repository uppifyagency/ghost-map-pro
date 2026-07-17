# ui/failed-modal.js (779 LOC, of which ~270 LOC are CSS string at the tail)

> **Role:** "Failed Businesses" modal — categorizes records that did not produce an email into 4 buckets (noEmail, cloudflare, error, noWebsite), displays counts + a per-business list, exports a CSV, and offers a one-click "Retry All Failed" that delegates to the SW.

> **Self-contained:** ships its own HTML, its own CSS (`modalStyles` injected at the end), its own `sendMessageWithRetry` (does **not** use the shared `messaging.js`), and its own `escapeHtml` / `safeHref` helpers.

---

## Module-level

### Imports
`cleanEmailsForCsv` from `../lib/exportSanitize.js` (**E6**, ATP 2026-07-17). The file is now an **ES module** — `ui/sidepanel.html:730` loads it with `type="module"`. It was a classic script; converted so `categorizeFailure` can key off the SSOT-cleaned email instead of the raw value (see below). The `window.*` exports at the tail (openFailedModal/…) still expose the handlers globally; listeners self-attach via `DOMContentLoaded` (fires after the deferred module executes). Transitive import chain (exportSanitize → config → businessUpdates) is pure — no chrome/DOM at module-eval.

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

### `categorizeFailure(business)` — line 141
- **Pure function.** Returns `'noEmail' | 'cloudflare' | 'error' | 'noWebsite' | null`.
- **Priority order:** has-email → null; has-cloudflare-error → 'cloudflare'; scraped+error → 'error'; scraped+no-email → 'noEmail'; no-website → 'noWebsite'; otherwise null (pending, not a failure).
- **E6 (ATP 2026-07-17):** `hasEmail` is derived from `cleanEmailsForCsv(business.email)`, NOT raw `business.email` truthiness. A business whose only emails are blacklisted/garbage has `business.email` truthy but the cleaned value empty — the raw check under-counted failures vs the authoritative CSV (which uses the same SSOT). Test: `tests/run-atp-low-lc3-x3-x4-e4-e6-node.mjs` (static/text; the modal DOM rendering is not exercised headless — a manual click-test in the extension is recommended).
- **Cloudflare match:** case-insensitive substring + literal `'cloudflare_protected'` (lines 154–158).
- **Used by:** `loadFailedBusinesses` (line 222) and `exportFailedBusinesses` (line 462).

### `loadFailedBusinesses()` — line 185
- **Async:** yes. Sets list container to `<div class="loading-state">Loading...`.
- **Outgoing:** `sendMessageWithRetry({ action: 'get_all_businesses' }, 3)` (line 195).
- Categorizes all returned businesses, calls `updateCounts` + `renderFailedList`.
- **Error path (lines 234–257):** swaps the list container for an error state. The retry button is rendered with `id="failedModalRetryBtn"` and bound via `addEventListener` after innerHTML write (lines 252–255). **UI-4 fix** — see below.

### `sendMessageWithRetry(message, maxRetries = 3)` — line 266
- **Local helper, not shared with `messaging.js`.** Different semantics: retries on `chrome.runtime.sendMessage` rejection with exponential backoff (`1000 * attempt` ms between attempts).
- Returns the SW response or throws the last error.
- **Note:** does **not** time out a hanging promise — if the SW resolves with `undefined`, this returns `undefined` immediately (no retry). Complements rather than replaces `sendMessageWithTimeout`.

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
- **Outgoing:** raw `chrome.runtime.sendMessage({ action: 'retry_failed_businesses' })` (line 421) — **not** wrapped with timeout.
- **Response shape:** matches the actual `retry_failed_businesses` handler — `{ success, count }` / `{ noFailed }` / `{ success: false, error }`. **UI-01 fix** (2026-06-09), see below.
- On `response?.success`: alert `Retrying {count} failed businesses` + close modal + call `refreshStats` if defined globally (lines 429–436).
- On `response?.noFailed`: informational alert "No failed businesses to retry." (lines 437–438).
- Else: `alert('Error: ' + (response?.error || 'Could not start retry'))` (lines 439–440).

### `exportFailedBusinesses()` — line 450
- **Outgoing:** `sendMessageWithRetry({ action: 'get_all_businesses' })` (line 458).
- Filters by `categorizeFailure !== null`, builds a 6-column CSV (`Business Name, Website, Phone, Category, Error Reason, Google Maps URL`).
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

### Outgoing
| Action | Helper | Where |
|---|---|---|
| `get_all_businesses` | `sendMessageWithRetry` (3 retries, 1s/2s/3s backoff) | lines 195, 458 |
| `retry_failed_businesses` | raw `sendMessage` | line 421 |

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

- `retryFailedFromModal` uses raw `chrome.runtime.sendMessage` (line 421) — same SW-eviction hang risk that motivated UI-3 for storage-modal. **Should be migrated to `sendMessageWithTimeout`.**
- `sendMessageWithRetry` does not handle SW returning `undefined` (no listener) — first call resolves to `undefined`, `loadFailedBusinesses` throws "No response from background script" (line 198). Acceptable, but means the 3-retry budget is wasted on a connection that genuinely has no listener (no throw to catch).
- `categorizeFailure` includes the rule "no-website → noWebsite" only AFTER "was-scraped → ...". A business that has no website AND is somehow flagged `emailScraped:true` (data corruption) would be classed as `noEmail` instead of `noWebsite`. Low-risk but worth a defensive comment.

# ui/sidepanel-reset.js (46 LOC)

> **Role:** Single-export helper that resets website-extraction UI state (the Phase 1 sub-flow `extract_missing_websites` and its progress bar / badge). Was introduced to address M7-MISS7 — the gap where the legacy `resetAll()` in `sidepanel.js` did not clear website extraction state during factory reset.

> **Status: DECLARED SEAM — NOT LOADED IN PRODUCTION.** This is an ES module with `export function`, but `sidepanel.html` loads classic `<script>` tags (no `type="module"`). The function is **only imported by `tests/sidepanel.test.js:29`**. Production `resetAll()` in `sidepanel.js:1158` performs the state mutations inline rather than calling this helper.

---

## Module-level

### Imports
None.

### Constants / state
None.

---

## Public API

### `export function resetWebsiteExtractionState(state, elements)` — line 18

**Visibility:** ES module export.

**Params:**
- `state: object` — the sidepanel state object (the in-memory bag from `sidepanel.js` line 18).
- `elements: object` — the DOM element cache (the `elements` registry in `sidepanel.js`).

**Returns:** `void`.

**Side effects (all mutations, no IPC, no SW broadcast):**

State mutations (lines 20–22):
- `state.isExtractingWebsites = false`
- `state.isWebsiteExtractionPaused = false`
- `state.websiteProgress = { current: 0, total: 0, percent: 0 }`

DOM mutations (lines 25–45) — all optional-chain-guarded against missing elements:
- `elements.websiteProgressSection.style.display = 'none'`
- `elements.websiteProgressBar.style.width = '0%'`
- `elements.websiteProgressPercent.textContent = '0%'`
- `elements.websiteProgressStats.textContent = '0 / 0'`
- `elements.websiteProgressMessage.textContent = ''`
- `elements.missingWebsiteBadge.style.display = 'none'`
- `elements.missingWebsiteBadge.textContent = '0'`

---

## State reset scope

| Layer | Reset? |
|---|---|
| `state.isExtractingWebsites` / `isWebsiteExtractionPaused` / `websiteProgress` | **YES** |
| `state.isMonitoring` / `isExtractingEmails` / `emailProgress` | NO |
| `state.activities` / `stats` / `currentTabId` | NO |
| **IndexedDB** | NO |
| **chrome.storage.local** | NO |
| **chrome.runtime.sendMessage broadcast** | NO |

This helper resets **UI state only**, scoped to the website-extraction sub-feature. It is **not** a factory reset:
- IDB wipe lives in `background/index.js` triggered by `{ action: 'clear_data' }` (called by `storage-modal.js confirmClearAll`).
- `chrome.storage.local` clearing lives in `sidepanel.js resetAll()` (line 1158) via `{ action: 'factory_reset' }`.
- This helper would need to be **called from** `resetAll()` to participate; currently it is not.

---

## Confirmation flow

**None — this helper has no UI of its own.** It performs the reset unconditionally when called. Confirmation gating is the responsibility of the caller. In `sidepanel.js`, `confirmReset()` (line 1152) shows a native `confirm()` dialog before invoking `resetAll()`; if a future caller wires this helper in, the gate should remain at the caller layer.

---

## Side effects (broadcast / notify other modals)

**None.** No `chrome.runtime.sendMessage` call, no `dispatchEvent`, no localStorage write. Pure local DOM/state mutation.

---

## DOM lifecycle

- No `DOMContentLoaded` listener.
- No module-level execution; only a function definition.
- **No modal injection.**

---

## Messages

- **Outgoing:** none.
- **Incoming:** none.

---

## CSP compliance audit

- No `innerHTML`, no inline handlers, no `eval`.
- Pure property assignments + `textContent`.
- **Clean.**

---

## Test usage

`tests/sidepanel.test.js:29` imports `resetWebsiteExtractionState`; the assertion at line 210 calls it with a mocked `state` + `elements` object and verifies post-call values. The test exists to lock in the semantics so a future caller (or `sidepanel.js` if migrated) cannot regress the field set.

---

## Dead code / unused exports

**The entire module is effectively dead in the runtime build** (per the architecture audit at `docs/architecture.html:473`: `"(declared seam, not imported by sidepanel.html script tags)"`).

The audit row at `docs/architecture.html:1402` marks this as **B9-6 P1?** — "Suspected pattern issue (top-level state manipulation, possibly missing `await` on storage clear) — not yet read". Now that this file is read in full:

- The "missing await on storage clear" concern is **N/A** — there is no storage call at all, the helper is purely synchronous DOM mutation.
- The "top-level state manipulation" concern is **resolved by inspection** — all mutations are inside the exported function body, none at module scope.

**Recommendation:** either (a) wire it into `resetAll()` in `sidepanel.js` so production benefits from the fix, or (b) delete the file (test included) and rely on the inline state mutations already present in `resetAll()`. Keeping it as a "tested but unwired" seam is the worst of both worlds — it advertises a contract the runtime does not honor.

---

## Risks

- **Drift risk:** the inline state-reset in `sidepanel.js resetAll()` (lines 1158+, mutates `state.isExtractingWebsites` directly at line 1171) can diverge from this helper. The test verifies the helper but does not verify `resetAll()`, so a regression in `resetAll()` is not caught by the existing suite. Wiring the helper would close the gap.
- **ESM-in-classic-script trap:** the `export` keyword makes the file ineligible as a `<script>` tag inclusion in `sidepanel.html`. If a future maintainer tries to add it without `type="module"`, the script will error on parse. The current state (not included at all) is the only working option without a build step.

# ui/welcome.js (27 LOC)

> **Role:** Minimal onboarding-page bootstrap. The welcome page (`ui/welcome.html`) is opened by `background/index.js` on extension install (`chrome.runtime.onInstalled.addListener`, line 615/644). This script wires the single "Get Started" CTA: opens Google Maps in a new tab, then closes the welcome tab.

> **Smallest UI module in the codebase.** No modal, no IPC, no state machine, no persisted "seen" flag.

---

## Module-level

### Imports
None (classic script, included as `<script src="welcome.js"></script>` at `ui/welcome.html:131`).

### Constants / state
None.

---

## Onboarding state machine

**There is no state machine.** The welcome flow is a single screen:

1. Extension installs → `background/index.js:643–646` opens `ui/welcome.html` in a new tab.
2. User reads the static feature list (`ui/welcome.html:47–90`), including the email-extraction feature copy, and quick-start steps (`ui/welcome.html:93–102`).
3. User clicks `#getStartedBtn` → `getStarted()` runs.
4. New tab opens at `https://www.google.com/maps` → welcome tab closes.

There is no "step 2", no progress indicator, no skip button. The CTA is the only interactive element on the page.

---

## First-run detection

**Performed in `background/index.js`, NOT in this file.** The check is the `onInstalled` event's `details.reason === 'install'` branch (line 642). This fires:
- ONCE on first install.
- NOT on updates (the `else if (details.reason === 'update')` branch only logs the version).
- NOT on browser restart.

The welcome page is therefore opened exactly once per profile-extension pair, by the SW. `welcome.js` itself has no awareness of "first run" — it always renders the same CTA.

---

## Persisted state ("has user seen welcome?")

**No persisted flag is written by this module.** No `chrome.storage.local.set`, no `localStorage` write, no IDB write.

Re-opening `welcome.html` directly (e.g. via the URL bar) shows the same page again — there is no "you've already seen this" branch. The `onInstalled` gate in `background/index.js` is the only "seen" signal, and it lives in Chrome's installation event log, not in extension storage.

> **Design implication:** if a user un-installs and re-installs the extension, the welcome page re-opens. This is intentional — re-install is a legitimate "fresh start" signal.

---

## DOM lifecycle

### `DOMContentLoaded` handler — line 11
```js
document.addEventListener('DOMContentLoaded', () => {
    const startButton = document.getElementById('getStartedBtn');
    if (startButton) {
        startButton.addEventListener('click', getStarted);
    }
});
```

- Single listener attached to `#getStartedBtn` (line 116 of `welcome.html`).
- Null-guarded (the `if (startButton)` check prevents crashing if the markup drifts).

### Cleanup
None needed — when the tab closes via `window.close()`, all listeners are GC'd with the page.

---

## Functions

### `getStarted()` — line 19
- **Async:** no (returns the `chrome.tabs.create` Promise without awaiting).
- **Side effects:**
  - `chrome.tabs.create({ url: 'https://www.google.com/maps' })` — opens new tab.
  - On success: `window.close()` — closes the current welcome tab.
  - On failure: `console.error('Failed to open Google Maps:', err)` — leaves the welcome tab open so the user can retry.
- **No IPC.** Does not call `chrome.runtime.sendMessage`.

---

## Messages

- **Outgoing:** none (`chrome.tabs.create` is a tabs API call, not runtime IPC).
- **Incoming:** none — no `chrome.runtime.onMessage` listener.

---

## Cross-references to welcome.html

Scripts loaded by `welcome.html`:
- `welcome.js` only (line 131 of welcome.html).
- **NOT loaded:** `dev-bootstrap.js`, `messaging.js`, `animations.js`, `sidepanel.js`, any modal. This page lives in its own minimal realm.

Linked assets in `welcome.html`:
- External: Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) via `<link rel="stylesheet">` — lines 8–12. This requires network access at first run; if offline, the page still renders with fallback fonts.
- Local: `welcome.css` (line 13).

HTML structure used by this script (via element id):
- `#getStartedBtn` — the only id this script touches.

The rest of the welcome.html DOM (logo SVG, feature list, steps, warning box) is **static — never modified by JS**. No `innerHTML` writes from this module.

---

## CSP compliance audit

- **No `innerHTML`, no inline handlers, no `eval`.**
- Network egress: only the Google Fonts CSS loaded by `welcome.html` itself (CSS `<link>` element, not via this script). The MV3 default CSP allows this for extension HTML pages without modification.
- **`chrome.tabs.create`** does not go through CSP — it is a privileged extension API call.
- **Clean.**

---

## Dead code / unused exports

- **None.** The module has one event listener and one function, both used.

---

## Risks

- **`window.close()` is fire-and-forget after the Promise resolves**, not before. If `chrome.tabs.create` is slow (e.g. browser is under load), there is a brief window where both tabs are open. Negligible UX issue.
- **No telemetry.** There is no way to detect, from the extension side, whether a user actually clicked Get Started vs. closed the tab. If conversion measurement becomes important, a `chrome.runtime.sendMessage({ action: 'welcome_cta_clicked' })` could be added before `chrome.tabs.create`. Currently not warranted.
- **Hard-coded English copy** in welcome.html — no i18n. Per user-memory the project is Italian-leaning, but the welcome page is in English. Out of scope for this mapping; flagged for future work.

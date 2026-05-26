# content/gmb/loader.js — function-level map

## Overview
27-line bootstrap shim. Declared in `manifest.json` as the **ISOLATED-world**
content script for `https://www.google.com/maps/*`, `run_at: document_idle`
(manifest.json:39–48). Its sole responsibility is to dynamic-`import()` the
ES-module `content/gmb/index.js`, which in turn pulls in the rest of the
ISOLATED-world graph (`observer.js`, `lib/config.js`, `lib/utils.js`).

Per Wave 2A folklore, loader.js was claimed to be the file that batches
businesses to the SW. **That claim is refuted by the code**: loader.js does
no batching, no message dispatch, no R-STATE bridge — it is a 14-line IIFE
plus three diagnostic `console.log` lines. All batching/lifecycle/bridge
logic lives in `content/gmb/index.js` and `content/gmb/observer.js`.

## Module-level state
None. The file contains no module variables.

## Public API
None. Not an ES module (the manifest loads it as a classic content script —
no `export`/`import` at the top level). The only public surface is the
side-effect of the dynamic import.

## Internal helpers / control flow
- **L11–L12** — pre-import diagnostic logs (`console.log`). Intentionally
  raw `console.log` (not the project `logger`) because the logger module
  has not yet been imported (see BLOCK-8 / LOW-008 comment L7–L10). These
  three lines are the only signal you get if the dynamic import itself
  fails (e.g. `chrome.runtime.getURL` mis-resolves, MV3 CSP blocks the
  import, file missing from the bundle).
- **L14–L27** — async IIFE:
  - L16: `chrome.runtime.getURL('content/gmb/index.js')` resolves an
    extension-relative URL into a `chrome-extension://...` URL. Required
    because dynamic `import()` from a content script must use the
    extension-origin URL, not a relative path.
  - L17–L19: `await import(src)` triggers ES-module evaluation of
    `index.js`, which side-effect-registers the `chrome.runtime.onMessage`
    listener and auto-initializes the observer (`index.js:371`).
  - L20–L26: catch block logs `error.message` + `error.stack`. There is
    **no retry** and **no fallback** — if the import fails the content
    script silently degrades to no-op.

## Batching strategy
**None in this file.** The batching question is moot for loader.js. The
SW message path is `index.js:handleNewBusiness` → `chrome.runtime.sendMessage
({ action: 'business_found', payload: business })` (index.js:201–204) —
**one business per message**, not a batch. The B2-7 localStorage queue
(`index.js:117–189`) is a retry/recovery mechanism, not a batch. There is
no `business_batch` action anywhere in the codebase reachable from this
path (the term appears to be a Wave 2A misattribution).

## Lifecycle
- **Start:** the IIFE fires once at `document_idle` per Maps page load.
- **Stop:** never. The IIFE returns; teardown of any state lives inside
  `index.js` (`_teardownFlushInterval` on `pagehide` / `beforeunload`,
  index.js:288–296).
- **Reload behavior:** Maps SPA navigations do NOT re-run content scripts;
  the script-loaded state persists across in-page URL changes within the
  same Maps tab.

## R-STATE bridge MAIN→ISOLATED
**Not set up here.** Loader.js does not register any `window.addEventListener
('message', …)` and does not postMessage anything. The R-STATE bridge is
owned by `observer.js` (which receives the MAIN-world JSPB state from
`maps-state-watcher.js`) — see manifest.json:50–58 for the MAIN-world
declaration. Loader.js is purely the ISOLATED-world ES-module bootstrap.

## Persistence
None. No `chrome.storage`, no `localStorage`, no `sessionStorage` reads or
writes.

## Fixes referenced
- **BLOCK-8 / LOW-008** (L7–L10): justifies use of raw `console.log` before
  the logger module is available. Three logs are kept as the
  diagnostic-of-last-resort for content-script-injection failures.

## Dead code / unused exports
None — file has no exports and every line is reachable on first load.

## Cross-references
- Imported target: `content/gmb/index.js` (path constructed at L16).
- Manifest declaration: `manifest.json:39–48`.
- Sibling MAIN-world entry: `content/gmb/maps-state-watcher.js` +
  `content/gmb/detail-fetcher.js` (manifest.json:50–58).

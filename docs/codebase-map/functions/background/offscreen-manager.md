# background/offscreen-manager.js (241 LOC)

> **Role:** Race-free lifecycle controller for the single MV3 offscreen document used by HTML parsing. Owns the atomic "creating" lock (FIX-001), enforces a dual-timeout protocol (2026-05-15 deadlock guards) to prevent a hung setup from freezing the SW job queue, and pings the offscreen document until it confirms readiness before any caller is allowed to send `parse_html`.
> **Loaded by:** `background/index.js` lines 55–58 (imports `setupOffscreenDocument`, `ensureOffscreenReady` and rewraps them at index.js lines 2097, 2104).
> **Singleton/stateful?** yes — module-level `offscreenCreating` promise lock survives within a single SW lifetime (dies on eviction; that is intentional — on wake, a fresh setup is performed).

## Module-level
### Imports
- `logger`, `sleep` from `../lib/utils.js` (line 16)
- `CONFIG` from `../lib/config.js` (line 17) — reads `CONFIG.offscreen.pingMaxAttempts` and `CONFIG.offscreen.pingIntervalMs` (defaults 25 × 200 ms in `lib/config.js` line 311–314)

### Constants
- `SETUP_TOTAL_TIMEOUT_MS = 15000` (line 34) — bounds the entire `setupOffscreenDocument` operation for both caller A (the worker creating the doc) and caller B (any caller waiting on caller A's in-flight promise).
- `PING_SINGLE_TIMEOUT_MS = 1500` (line 35) — bounds each individual `chrome.runtime.sendMessage` ping inside `ensureOffscreenReady`. `chrome.runtime.sendMessage` has no native timeout, so without this guard a single dead ping could block the entire ping budget.

### Module-level state
- `let offscreenCreating = null` (line 20) — atomic lock: holds the in-flight setup promise while creation is in progress; `null` otherwise. Used as the synchronization primitive in the FIX-001 lock pattern.

### Side effects at load time
None. Module defines exports only. Lock is initialized to `null`. No top-level await (MV3 forbids it in SW modules — explicitly noted in `website-extractor.js` line 378–384, applied here as a design constraint).

## Public API

### `setupOffscreenDocument()` — line 59
- **Visibility:** exported (`export async function`)
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>` — resolves once the offscreen document is created (or confirmed reused) AND has been pinged to readiness.
- **Side effects:** assigns/clears `offscreenCreating`; may call `chrome.offscreen.createDocument`; emits diagnostic logs via `logger`.
- **Calls:** `_withTimeout` (lines 70, 167), `chrome.runtime.getContexts` (line 91, again at 137), `chrome.offscreen.createDocument` (line 128), `ensureOffscreenReady` (lines 121, 147), `logger.info/debug/warn`.
- **Called by:** `background/index.js` wrapper `setupOffscreenDocument` (≈line 2097); also called by `ensureOffscreenReady`'s callers indirectly through the dual-call sequence in `email-scraper-v2.js`.
- **Throws:** propagates any unexpected error from `chrome.offscreen.createDocument` (line 157). The "Only a single offscreen" error is swallowed (line 153–154) — treated as success because Chrome already has the doc. Caller A also throws `TIMEOUT(caller-A-setup, 15000ms)` (line 167) if any internal step exceeds the budget. Caller B throws `TIMEOUT(caller-B-wait, 15000ms)` if forced to fall through.
- **Notes:** **FIX-001 atomic lock pattern.** The `chrome.runtime.getContexts` check (line 91) is performed *inside* the lock, not before it. Previously, two near-simultaneous callers could both pass a pre-lock context-empty check and both try to `createDocument` — only one succeeded, the other tripped on "Only a single offscreen…" Now caller B blocks at line 67 (`if (offscreenCreating)`) until caller A's IIFE settles.
  - **Dual-timeout protocol (deadlock guard, 2026-05-15):**
    1. Caller B's wait on `offscreenCreating` is wrapped in `_withTimeout(…, SETUP_TOTAL_TIMEOUT_MS, 'caller-B-wait')` at line 70 — if caller A hangs (offscreen went silent mid-setup, `sendMessage` never resolves), caller B no longer waits forever. On timeout, `offscreenCreating` is force-cleared (line 74) and caller B falls through to start its own fresh setup.
    2. Caller A itself wraps the entire IIFE in `_withTimeout(…, SETUP_TOTAL_TIMEOUT_MS, 'caller-A-setup')` at line 167 — even caller A cannot hang forever inside `getContexts` / `createDocument` / `ensureOffscreenReady`.
  - This protocol resolved an observed freeze: scrape stuck >50 s on `mariannamero.it` after `[FIX-001] Already creating offscreen document, waiting…` (described in comment block lines 22–35).
  - **BG-10 await-readiness-on-reuse (2026-05-10).** When `existingContext.length > 0` at line 107, the function previously early-returned without verifying the existing doc was responsive. Two callers arriving ~50 ms apart could thus race: caller A starts the create + ping loop, caller B finds the context already there and returns immediately, sends `parse_html`, and falls through the 15 s message timeout because the doc isn't yet ready — degrading to `parseHTMLDirect` fallback. Now caller B also `await ensureOffscreenReady()` (line 121) before returning, guaranteeing the doc is responsive. The reuse pattern matters because Chrome MV3 caps at 1 offscreen document per extension.

### `ensureOffscreenReady()` — line 179
- **Visibility:** exported (`export async function`)
- **Async:** yes
- **Params:** none
- **Returns:** `Promise<void>` — resolves on first verified `{status:'alive', source:'offscreen'}` response (line 215).
- **Side effects:** sends ping messages via `chrome.runtime.sendMessage`; sleeps between attempts; emits diagnostic logs.
- **Calls:** `_withTimeout` (line 202), `chrome.runtime.sendMessage` (line 203), `sleep` (line 229), `logger.*`.
- **Called by:** `setupOffscreenDocument` (lines 121, 147); re-exported and rewrapped in `background/index.js` (≈line 2104).
- **Throws:** `Error('Offscreen document not responsive after creation')` (line 235) after exhausting `CONFIG.offscreen.pingMaxAttempts` (default 25 × 200 ms ≈ 5 s of total ping window, with each ping itself capped at 1500 ms).
- **Notes:** **BUG-001 source verification** (line 215) — response must carry both `status === 'alive'` AND `source === 'offscreen'` to be accepted, preventing a race where a content script's `ping` listener could ack first. Per-ping `_withTimeout` (line 202) is the second leg of the dual-timeout protocol: `chrome.runtime.sendMessage` is not natively interruptible in MV3, so a silent offscreen would burn the entire ping budget on attempt #1 without it.

## Internal helpers

### `_withTimeout(promise, ms, label)` — line 37 (private)
- **Visibility:** module-private (no export).
- **Async:** returns a Promise; not declared `async`.
- **Params:** `promise: Promise<T>`, `ms: number` (timeout budget), `label: string` (surfaced in the rejection message for log triage).
- **Returns:** `Promise<T>` — settles with `promise`'s result, or rejects with `Error('TIMEOUT(<label>, <ms>ms)')`.
- **Side effects:** sets and clears a `setTimeout` timer. The `.finally(() => clearTimeout(timer))` at line 47 prevents the timer from keeping the SW alive after settle.
- **Calls:** `Promise.race`, `setTimeout`, `clearTimeout`.
- **Called by:** `setupOffscreenDocument` (lines 70, 167) and `ensureOffscreenReady` (line 202).
- **Throws:** see returns.
- **Notes:** the centerpiece of the 2026-05-15 deadlock guard. Same pattern reused independently in `website-extractor.js` line 457 for the `executeScript` timeout (B5-2 fix).

## Persistence touch points
None. This module holds only in-memory state (the `offscreenCreating` lock). All persistence around the offscreen doc lives elsewhere; this module is purely lifecycle.

## chrome.* API usage
- `chrome.runtime.getContexts(...)` — line 91 (existing-context check, inside lock) and line 137 (post-create diagnostic).
- `chrome.runtime.getURL('offscreen/index.html')` — line 93 (filter for the lookup).
- `chrome.offscreen.createDocument({url, reasons:['DOM_SCRAPING'], justification:…})` — line 128.
- `chrome.runtime.sendMessage({action:'ping', target:'offscreen'})` — line 203 (inside ping loop, wrapped in `_withTimeout`).

## Recent fixes referenced
- **FIX-001** — atomic lock pattern; context check moved inside the lock (lines 6–9, 51–52, 88–90).
- **BG-10** (2026-05-10) — await readiness on reuse (lines 108–123). Prevents the second-caller race where reuse returned before the doc was responsive.
- **BUG-001** — ping-response source verification (line 213). Filters out content-script acks.
- **BLOCK-L2** — ping cadence read from `CONFIG.offscreen` instead of magic numbers (lines 182–183).
- **2026-05-15 deadlock guard** — dual `_withTimeout` wrappers (lines 22–35, 60–66, 81–82, 164–167, 195–201). Resolved the `mariannamero.it` >50 s freeze.

No unused imports detected (`logger`, `sleep`, `CONFIG` all in use). No TODO/FIXME comments in this file.

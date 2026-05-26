# background/message-validator.js (44 LOC)

> **Role:** Defense-in-depth authentication gate for `chrome.runtime.onMessage`. Validates that an incoming message originates from our own extension and — for the small set of destructive actions — that it comes from an extension-page context (popup / options / offscreen / SW iframe) rather than an injected content-script tab. Pure, sync, side-effect-free; the caller (the SW message handler in `background/index.js`) is responsible for actually rejecting or allowing the message based on the returned verdict.
> **Loaded by:** `background/index.js` line 94 (`import { validateMessageSender } from './message-validator.js'`). Used in the central `chrome.runtime.onMessage` listener to gate every incoming message before dispatch.
> **Singleton/stateful?** no — single pure function, no module-level state beyond a frozen `Set` of action names.

## Module-level
### Imports
None. The module is dependency-free, which is part of the M2-SEC1 hardening posture — no transitive code can subvert the validator by reaching into its imports.

### Constants
- `DESTRUCTIVE_ACTIONS = new Set(['factory_reset', 'clear_data'])` (line 11) — the **closed list** of message actions that require an extension-page sender, not a tab sender.

### Module-level state
None.

### Side effects at load time
None.

## Public API

### `validateMessageSender(sender, action, ownExtensionId)` — line 21
- **Visibility:** exported (`export function`).
- **Async:** no — pure sync.
- **Params:**
  - `sender: chrome.runtime.MessageSender` — the second argument Chrome passes to `chrome.runtime.onMessage` listeners. Of interest: `sender.id` (the sender extension ID), `sender.tab` (defined when the sender is a content script, `undefined` otherwise).
  - `action: string` — the `action` field of the incoming message payload (e.g. `'ping'`, `'factory_reset'`, `'export_csv'`).
  - `ownExtensionId: string` — our own `chrome.runtime.id`. Injected (not read from `chrome.runtime` directly) so the function is unit-testable without a real Chrome global.
- **Returns:** `{ allowed: boolean, reason?: string }` — `allowed:true` on pass; `allowed:false` plus a human-readable `reason` on every reject path. The reason is intended for diagnostic logging at the call site, not for echoing back to the sender.
- **Side effects:** none (no logging, no throws — verdict-only).
- **Calls:** `DESTRUCTIVE_ACTIONS.has(action)` (line 36).
- **Called by:** the `chrome.runtime.onMessage` listener in `background/index.js`. The listener supplies `chrome.runtime.id` as the third argument and gates dispatch on the returned `allowed` flag.
- **Throws:** never. By design — a thrown validator would let the listener swallow real attack signals via its error handler.
- **Notes:** see "Authentication scheme" below for the M2-SEC1 logic.

## Internal helpers
None — the file is a single function.

## M2-SEC1 authentication scheme

The validator runs three checks in order and short-circuits on the first failure. There is no allow-list; the only positive identity gate is "your `sender.id` equals our `ownExtensionId`".

### Check 1 — Missing sender ID (lines 22–27)
```
if (!sender || !sender.id) → { allowed:false, reason:'Rejected: missing sender ID' }
```
A message with no `sender.id` cannot be attributed to any known sender. Chrome populates `sender.id` for all messages from extension pages and content scripts of an installed extension; an absent ID is anomalous (test-stub, malformed dispatch, or — historically — a corner case in some MV2 paths). Rejecting outright.

### Check 2 — Foreign extension ID (lines 29–34)
```
if (sender.id !== ownExtensionId) → { allowed:false, reason:`Rejected: unexpected sender ID "${sender.id}"` }
```
**This is the "sender = self extension ID" gate.** A message that survives Chrome's externally-connectable filter (we don't declare `externally_connectable` in the manifest, so this should be impossible) AND carries a non-matching `sender.id` is a misconfiguration or a hostile probe. Reject and log the actual ID for forensic value.

The function does NOT trust `sender.url`, `sender.origin`, or any other surface — only `sender.id` against the injected `ownExtensionId`. Single field, single comparison: minimal attack surface, no string-parsing pitfalls.

### Check 3 — Destructive action from tab context (lines 36–41)
```
if (DESTRUCTIVE_ACTIONS.has(action) && sender.tab !== undefined)
  → { allowed:false, reason:`Rejected: destructive action "${action}" must originate from extension page, not tab context` }
```
A message from a content script always has `sender.tab` populated (with the tab's URL, ID, etc.). A message from a popup/options/offscreen/SW-iframe page has `sender.tab === undefined`. The destructive-action gate refuses to wipe user data on behalf of a content script — even though we just verified the content script belongs to us (Check 2 passed), we don't want a compromised page-side script in a user's open tab to be able to issue `factory_reset` or `clear_data`. These actions can only be requested by extension UI surfaces.

### What counts as "destructive" (line 11)
Exactly two actions, both whole-database wipes:
- `'factory_reset'` — full reset of stats, business store, session pool, settings (BUG-016 family in `background/index.js`).
- `'clear_data'` — clears the IndexedDB business store and related caches.

Adding a new destructive action requires extending this `Set` literal. There is no dynamic registration. This is intentional: the gating policy is auditable in one line.

## Persistence touch points
None.

## chrome.* API usage
None **at call time** — the function takes a `MessageSender`-shaped object as a parameter, never reaches into `chrome.*` itself. This is what makes the module trivially unit-testable in pure Node.

## Recent fixes referenced
- **M2-SEC1** — message origin validation (entire file). Defense-in-depth complement to the manifest's lack of `externally_connectable` declaration: even if Chrome's own filter were bypassed, the in-process check would still catch a foreign sender.

## Flags (unused/dead-code)
- No unused imports (the file has zero imports).
- No TODO/FIXME comments.
- No dead code.
- Minor observation: the `reason` strings contain raw `sender.id` values (line 32). When the validator is wired up in `background/index.js`, the caller is expected to log the reason — fine for local diagnostics, but the value should not be forwarded to an external surface (e.g. sent over the network or shown in unfiltered UI), since an attacker probing with crafted IDs could potentially pollute logs with arbitrary strings. Not a defect here, just a downstream-consumer note.

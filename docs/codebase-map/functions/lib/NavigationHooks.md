# lib/NavigationHooks.js (627 LOC)

> **Role:** Crawlee-inspired modular pre/post/error hook pipeline wrapping every page fetch. Lets the scraper inject directives (skip / retry / modify-headers / block) at three lifecycle points (pre-fetch, post-fetch, on-error) while keeping the detection logic (Cloudflare, CAPTCHA, rate-limit, soft-block, cookie-consent, redirect, error-page) factored into independent, prioritizable, individually-disable-able hook functions.
> **Consumed by:** `background/email-scraper-v2.js` (line 31 import; line 59 — `const navigationHooks = getNavigationHooks();`; line 1067 `executePreHooks`; line 1119 `executePostHooks`; line 1199 error-hook integration).

## Module-level

### Imports — line 22
- `logger` from `./utils.js`.

### Constants
None at module scope.

### Module-level state
- `_instance` (line 605) — module-private singleton ref for `getNavigationHooks()`.

## Public API

### `class NavigationHooks` — line 28

#### `constructor()` — line 29
Initializes three hook arrays (`preHooks`, `postHooks`, `errorHooks`) and a `hookStats` counter object (`preExecuted`, `postExecuted`, `errorExecuted`, `hookErrors`).

#### `addPreHook(fn, options)` — line 52
- **Params:** `fn` (receives `context`), `options.name` (string, defaults to `preHook_<idx>`), `options.priority` (number; lower = runs first; default `100`).
- **Side-effects:** pushes onto `this.preHooks`, re-sorts by `priority` ASC, debug-logs.
- **Notes:** every hook has `enabled: true` on insert.

#### `addPostHook(fn, options)` — line 69
Same shape as `addPreHook`; populates `this.postHooks`.

#### `addErrorHook(fn, options)` — line 86
Same shape; populates `this.errorHooks`. Hook fn signature: `(context, error) => result`.

#### `executePreHooks(context)` — line 107
- **Returns:** `Promise<{ skip, retry, modifiedHeaders, modifiedUrl }>` — merged result across all enabled hooks.
- **Merge semantics:**
  - `skip` is sticky-true (any hook returning `skip:true` → stays true).
  - `retry` is sticky-true.
  - `modifiedHeaders` are object-spread accumulated (later hooks override earlier keys, line 127–130).
  - `modifiedUrl` is last-write-wins (line 132–134).
- **Short-circuit:** when `result.skip` becomes true, the loop breaks (line 137–140) — remaining hooks are NOT executed.
- **Error containment:** any hook throw → `hookStats.hookErrors++`, logged WARN, **continues** with subsequent hooks (line 142–146).

#### `executePostHooks(context)` — line 157
- **Returns:** `Promise<{ retry, retryDelay, block, blockReason, extractedData }>`.
- **Merge semantics:**
  - `retry` sticky-true; `retryDelay` is `Math.max(...)` across hooks (line 176).
  - `block` sticky-true; `blockReason` last-write-wins (line 178–181).
  - `extractedData` object-spread accumulated (line 182–186).
- **Short-circuit:** when `result.block` becomes true, loop breaks (line 190–193). Remaining hooks NOT executed.
- **Error containment:** as above.

#### `executeErrorHooks(context, error)` — line 210
- **Returns:** `Promise<{ retry, retryDelay, handled }>`.
- **Merge semantics:** `retry` sticky-true; `retryDelay` Math.max; `handled` is sticky-true.
- **Short-circuit:** loop breaks when `handled` becomes true (line 231).

#### `setHookEnabled(name, enabled)` — line 250
- Walks ALL three arrays for a hook with `name === name`; flips its `.enabled` flag.
- **Returns:** `true` if found, `false` otherwise.

#### `removeHook(name)` — line 264
- Searches preHooks → postHooks → errorHooks in order; splices the first match.
- **Returns:** `true` on removal, `false` if not found.
- **Notes:** the `||` short-circuit means a hook named identically in two arrays only removes the first one found (preHooks wins).

#### `getStats()` — line 282
- **Returns:** `hookStats` spread + `preHooksCount`, `postHooksCount`, `errorHooksCount`.

#### `clear()` — line 294
- Empties all three arrays (does NOT reset `hookStats`).

### Built-in hooks (module-level exports)

#### `cloudflareDetectionHook` (post-hook) — line 310
- **Reads:** `context.response`, `context.html`.
- **Detection criteria (line 314–323):**
  - `response.status === 503`, OR
  - `response.headers['cf-ray']` present, OR
  - `response.headers['cf-cache-status']` present, OR
  - HTML contains any of: `'Checking your browser'`, `'cf-browser-verification'`, `'__cf_chl_opt'`, `'challenge-platform'`.
- **Returns on hit:** `{ retry: true, retryDelay: 5000, block: true, blockReason: 'Cloudflare protection' }`. Note both `block` AND `retry` are set — the merge contract means `block` short-circuits the post-hook loop.

#### `captchaDetectionHook` (post-hook) — line 342
- **Reads:** `context.html` (early-returns null if absent).
- **Detection criteria (lines 348–362):** keeps the English markers (`'g-recaptcha'`, `'h-captcha'`, `'data-sitekey'`, `'recaptcha/api'`, `'hcaptcha.com'`, `'unusual traffic'`, `'verify you are human'`, `'please complete the security check'`) and adds case-insensitive Italian markers: `'traffico insolito'`, `'verifica che sei umano'`, `'verifica di essere umano'`, `'dimostra di essere umano'`, `'controllo di sicurezza'`, and `'completa il controllo di sicurezza'`.
- **Returns on hit:** `{ block: true, blockReason: 'CAPTCHA protection', extractedData: { hasCaptcha: true } }`.

#### `rateLimitDetectionHook` (post-hook) — line 380
- **Reads:** `context.response`, `context.html`.
- **Detection criteria (lines 383–392):**
  - `response.status === 429` OR `=== 503`, OR
  - `response.headers['retry-after']` present, OR
  - HTML contains any of: `'rate limit'`, `'too many requests'`, `'slow down'`, `'request limit exceeded'`.
- **Returns on hit:** `{ retry: true, retryDelay: <parsed Retry-After × 1000 OR 30000>, extractedData: { rateLimited: true } }`.
- **Retry-After parsing (lines 395–404):** `parseInt(header, 10)`, NaN-safe; otherwise default 30s.

#### `softBlockDetectionHook` (post-hook) — line 421
- **Reads:** `context.html`, `context.url`.
- **Detection criteria (lines 426–434):** HTML length `< 500` chars AND contains any of `'Access Denied'`, `'Forbidden'`, `'blocked'`, `'not available'`, `'error'`.
- **Returns on hit:** `{ block: true, blockReason: 'Soft block (short error page)', extractedData: { softBlocked: true } }`.
- **Notes:** the `'error'` substring is broad — any short page mentioning "error" qualifies. False positives are tolerated by design (you'd rather retry-with-new-fingerprint than scrape a poisoned response).

#### `cookieConsentHook` (post-hook) — line 453
- **Reads:** `context.html`.
- **Detection criteria (lines 458–463):** HTML contains any of `'cookie-consent'`, `'cookie-notice'`, `'gdpr-consent'`, `'accept cookies'`, `'cookie policy'`.
- **Returns on hit:** `{ extractedData: { hasCookieConsent: true } }`. **Informational only — does NOT block or retry.**

#### `redirectDetectionHook` (post-hook) — line 479
- **Reads:** `context.html`, `context.url`.
- **Detection criteria:**
  - Meta-refresh regex `/<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["']?\d+;?\s*url=([^"'>]+)/i` (line 485). Returns `{ extractedData: { hasMetaRedirect: true, redirectUrl } }`.
  - JS redirect substring scan: `'window.location'`, `'location.href'`, `'location.replace'` (lines 498–501). Returns `{ extractedData: { hasJsRedirect: true } }`.
- **Notes:** does not chase the redirect — purely observational. Caller decides what to do.

#### `errorPagePreHook` (pre-hook) — line 516
- **Reads:** `context.response`.
- **Returns:**
  - `response.status === 404` → `{ skip: true, extractedData: { is404: true } }`.
  - `response.status === 403` or `401` → `{ skip: true, extractedData: { isBlocked: true, status } }`.
  - Other 4xx → `null` (continues processing).
- **Notes:** NOT registered by `createDefaultHooks()` — must be explicitly added by the caller. Pre-hook receiving a `response` implies the framework runs pre-hooks AFTER fetch in some flows (or it's used by callers that pre-probe).

### Factory & singleton

#### `createDefaultHooks(options)` — line 549
- **Registers, in this order (post-hooks):**
  1. `cloudflare` — priority 10 (runs first)
  2. `captcha` — priority 20
  3. `rateLimit` — priority 30
  4. `softBlock` — priority 40
  5. `redirect` — priority 50 (skippable via `options.detectRedirects === false`)
  6. `cookieConsent` — priority 100 (skippable via `options.detectCookieConsent === false`)
- **Returns:** the configured `NavigationHooks` instance.
- **Notes:** does NOT register `errorPagePreHook` or any error hooks. Pre-hooks and error-hooks must be added explicitly.

#### `getNavigationHooks(options)` — line 612
Lazy singleton via `_instance`; calls `createDefaultHooks(options)` on first access. `options` is ignored on subsequent calls.

#### `resetNavigationHooks()` — line 622
Calls `_instance.clear()` then nulls `_instance`. **Test seam** — `clear()` empties the hook arrays but `getStats()` counters survive (clear doesn't reset stats; resetNavigationHooks does because the instance gets replaced on next `get`).

## Domain knowledge

### Hook priority system
- **Numeric priority, lower runs first.** Sorted on every `addX` call. Stable for equal priorities only because `Array.sort` is stable in modern V8 (relied upon implicitly).
- **Default priority 100** — when you don't specify, your hook runs after all built-ins except `cookieConsent` (also 100). Insertion order tie-breaks at priority 100.
- **Built-in ordering rationale:** cheapest / most-decisive checks first.
  - `cloudflare` (10) — header sniff first; if hit, block immediately.
  - `captcha` (20) — substring scan; if hit, block.
  - `rateLimit` (30) — status check + header; if hit, retry with Retry-After delay.
  - `softBlock` (40) — only meaningful if previous didn't fire.
  - `redirect` (50) — informational; placed before cookies because redirect changes the URL semantics.
  - `cookieConsent` (100) — informational only; cheapest to run last because never blocks.

### Built-in detector list
| Hook | Type | Source | What it looks for | Action |
|---|---|---|---|---|
| `cloudflareDetectionHook` | post | response + html | `status===503` ∨ `cf-ray` ∨ `cf-cache-status` ∨ `Checking your browser` ∨ `cf-browser-verification` ∨ `__cf_chl_opt` ∨ `challenge-platform` | block + retry 5s |
| `captchaDetectionHook` | post | html | English CAPTCHA markers plus case-insensitive Italian markers (`traffico insolito`, `verifica che sei umano`, `verifica di essere umano`, `dimostra di essere umano`, `controllo di sicurezza`, `completa il controllo di sicurezza`) | block |
| `rateLimitDetectionHook` | post | response + html | `status∈{429,503}` ∨ `Retry-After` header ∨ `rate limit` ∨ `too many requests` ∨ `slow down` ∨ `request limit exceeded` | retry (`Retry-After×1000` else 30s) |
| `softBlockDetectionHook` | post | html | `length<500` ∧ contains (`Access Denied` ∨ `Forbidden` ∨ `blocked` ∨ `not available` ∨ `error`) | block |
| `cookieConsentHook` | post | html | `cookie-consent` ∨ `cookie-notice` ∨ `gdpr-consent` ∨ `accept cookies` ∨ `cookie policy` | informational only |
| `redirectDetectionHook` | post | html | meta-refresh regex ∨ `window.location` ∨ `location.href` ∨ `location.replace` | informational only |
| `errorPagePreHook` | pre | response | `status===404` → skip; `status∈{401,403}` → skip+blocked | skip (NOT default-registered) |

### Enable/disable per hook
- `setHookEnabled(name, enabled)` (line 250) toggles the `.enabled` flag without removing the hook. Allows runtime A/B'ing of detectors.
- `removeHook(name)` (line 264) deletes the hook entirely.
- Each `execute*` loop checks `if (!hook.enabled) continue;` (lines 116, 167, 218).

### Error containment philosophy
A hook throwing is treated as "this detector is broken, the page might still be fine" — `hookStats.hookErrors++`, log WARN, continue. Means buggy custom hooks never crash the scrape. Trade-off: a critical detector that silently throws will mis-classify everything as "no block detected".

### Short-circuit semantics
- **Pre-hooks**: `skip` breaks the loop. `retry` does NOT (retry directives accumulate even if multiple hooks request retry).
- **Post-hooks**: `block` breaks the loop. `retry` does NOT (multiple retry-with-delay directives merge via `Math.max`).
- **Error-hooks**: `handled` breaks the loop.

### MV3 Service Worker eviction safety (lines 596–604)
- The instance holds hook arrays + stats. Hook **logic** lives in the closures themselves (the built-in detectors are module-level exports, not captured-state functions), so re-registering at SW wake reconstitutes behavior fully.
- Statistics reset on every SW wake — observable but harmless.
- Tag in source: `SW-EVICTION-SAFE: ephemeral singleton; hooks re-registered at every SW wake init.`

## Cross-module knowledge

### SessionPool + NavigationHooks integration (via email-scraper-v2)
The two infrastructure modules are NOT coupled directly; they integrate in the scraper:
1. `background/email-scraper-v2.js` line 59 obtains the singleton: `const navigationHooks = getNavigationHooks();`.
2. Per-URL fetch sequence (line 1067 onward):
   - Build `hookContext` (`{ url, session, headers, ... }`) — where `session.headers` come from `SessionPool.getSession()` (which generated them via `FingerprintGenerator`).
   - `await navigationHooks.executePreHooks(hookContext)` — may return `skip:true` (URL skipped) or `modifiedHeaders` (header injection before fetch).
   - Fetch the page.
   - Build `postHookContext` (`{ response, html, url, session, ... }`).
   - `await navigationHooks.executePostHooks(postHookContext)` (line 1119) — may return `block:true` (mark session bad, retire fingerprint) or `retry:true` (queue retry with delay).
   - On fetch throw: `navigationHooks.executeErrorHooks(ctx, err)` (line 1199 region).

### Implicit dependency on FingerprintGenerator
The hooks don't import FingerprintGenerator — but their **action contract** (block → retire session → SessionPool generates a NEW fingerprint for the next attempt) means anti-detection signal flows are:
`FingerprintGenerator` produces UA → `SessionPool` attaches to session → request fires → `NavigationHooks.executePostHooks` decides block/retry → `SessionPool.markBad` retires the fingerprint → next attempt gets a fresh fingerprint.

This is the project's core anti-detection feedback loop. A bug in any of the three modules (incoherent fingerprint, missed detection, or session-pool reuse of a flagged fingerprint) collapses the loop.

## Recent fixes referenced
- **CRAWLEE FEATURE 2.1** — modular pre/post/error hook system (file header, line 20).
- **B11-6** (2026-05-10) — SW eviction safety classification (lines 587–597).

## BUG-5 follow-through
- The Italian CAPTCHA markers at source lines 347–362 improve the shared hook's HTML signal, including the measured `/sorry` text `traffico insolito`. The website-extractor BUG-5 path does not depend on this hook: it classifies the final tab URL before script injection.

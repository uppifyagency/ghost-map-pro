# lib/utils.js (755 LOC)

> **Role:** Shared utility library — throttled-broadcast structured logger, Gaussian/integer random, Promise sleep, exponential-backoff retry, debounce, throttle, safe JSON parse, URL/domain helpers, error serialization, phone validation/display formatter (normalization lives ONLY in `lib/phone-normalizer.js` since UTL-01), **comprehensive CSV escape with formula-injection + DDE prevention (HIGH FIX #7)**, deep clone, runtime context detection (SW vs content script), unique ID generator, percentage/truncate helpers, viewport visibility check, MutationObserver-backed wait-for-element.
> **Hotspot:** imported almost everywhere. The throttled logger has been touched repeatedly (PHASE 3 FIX #23 + BUG FIX #7 + BUG-015) for SW-termination resilience and to stop dropping important messages.

## Module-level
### Imports (line 12)
- `CONFIG` from `./config.js` — for logging levels, retry defaults, dev/prod flags.

### Constants
- **`broadcastThrottle = new Map()`** (line 34) — `level → lastBroadcastTimestamp`.
- **`THROTTLE_MS`** (lines 36–44) — per-level broadcast-log throttle bounds in ms: `error:0, warn:1, info:100, debug:5`. **B11-5 FIX (2026-05-29):** `info` raised 0 → 100 (cap ~10 logs/sec) to stop dev-log-bridge flooding during scrape bursts; errors/warns stay near-unthrottled. Test: `tests/run-wave4-cleanup-node.mjs`.

## Throttle map per log level — lines 36–41 (BUG FIX #7)
| Level | Throttle (ms) |
|---|---|
| `error` | 0 — never throttle; critical |
| `warn` | 1 — minimal |
| `info` | 0 — NO throttling; all messages get through |
| `debug` | 5 — minimal |

Pre-fix had a single throttle constant that DROPPED important info/warn messages during active scraping bursts. Per-level breaks the over-aggressive global throttle.

## Class or function-based?
**Function-based**. One frozen `logger` object literal (lines 101–130) + free utility exports. Default export at lines 729–754 re-aggregates ~23 named exports.

## Functions

### Logging

#### `broadcastLog(level, message)` — line 53 (private)
- **PHASE 3 FIX #23:** in production, drop debug logs ONLY if `CONFIG.logging.levels.debug === false` (line 55). Other levels always pass the production filter.
- **Per-level throttle** (lines 60–68): compare `now - lastBroadcast` against `THROTTLE_MS[level]`. Updates `broadcastThrottle.set(level, now)` after pass.
- **BUG-015 FIX (lines 71–89):** guards `chrome.runtime.sendMessage` with `typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function'` because `chrome.runtime` can become undefined during SW termination. Wraps the entire call in a try/catch to swallow "Extension context invalidated" exceptions; logging must never crash the extension. The `.catch(() => {})` on the sendMessage promise itself silently ignores "UI not open" errors.
- Sends: `{action: 'log_message', payload: {level, message, timestamp, prefix}}`.

#### `logger` — lines 101–130 (exported)
Four methods (`error / warn / info / debug`), each:
1. Guard on `CONFIG.logging.levels[level]` (line 103/110/117/124).
2. Stringify args via `.join(' ')`.
3. Call `console.error/warn/log` with `CONFIG.logging.prefix` (`[Ghost Map]` by default).
4. Call `broadcastLog(level, message)`.

The `debug` method adds an inline `'[DEBUG]'` token to the console output (line 126) but broadcasts at the `'debug'` level (FIX comment line 127 — pre-fix broadcast at `'info'`).

### Randomization

#### `randomGaussian(mean, stdDev)` — line 143
- Exported, sync, returns `number`.
- **Box-Muller transform:** `z0 = sqrt(-2 ln(u1)) * cos(2π u2)`, then `z0 * stdDev + mean`.
- Used for human-like delays.

#### `randomInt(min, max)` — line 159
- Exported, sync. `Math.floor(Math.random() * (max - min + 1)) + min` — inclusive both ends.

#### `randomDelay(meanMs, stdDevMs = meanMs * 0.2)` — line 175
- Exported, async, returns `Promise<void>`.
- `Math.max(0, randomGaussian(meanMs, stdDevMs))` then `setTimeout`. Default stdDev is 20% of mean.

#### `sleep(ms)` — line 187
- Exported. Standard Promise-wrapped setTimeout.

### Retry / control flow

#### `retry(fn, options)` — line 206
- Exported, async, returns whatever `fn()` returns; throws last error on exhaustion.
- **Options** (defaults from `CONFIG.errors`):
  - `maxAttempts` (default 3).
  - `baseDelay` (default 1000).
  - `useBackoff` (default true).
  - `backoffMultiplier` (default 2).
  - `onRetry` callback `(attempt, error, delay) => void`.
- **Delay calc** (line 227): `useBackoff ? baseDelay * pow(backoffMultiplier, attempt - 1) : baseDelay`.
- Logs `Retry attempt N/Max after Xms: <msg>` (warn) before each sleep.
- Re-throws on final attempt (`attempt === maxAttempts` → `throw error`).

#### `debounce(func, wait)` — line 255
- Exported, sync, returns a wrapped function.
- Trailing-edge debounce: each call resets a single shared `setTimeout`. `clearTimeout(timeout)` is called twice (once in `later`, once before re-scheduling) — second is functionally redundant but harmless.

#### `throttle(func, limit)` — line 278
- Exported, sync, returns a wrapped function.
- Leading-edge: if not `inThrottle`, invoke immediately and gate via boolean for `limit` ms.
- No trailing-edge call — last invocations during the gate are dropped.

### JSON / URL / domain

#### `safeJsonParse(str, fallback = null)` — line 297
- Exported, sync. Wraps `JSON.parse` in try/catch; on throw logs warn + returns fallback.

#### `normalizeUrl(url)` — line 315
- Exported, sync. Strips tracking params (`utm_source, utm_medium, utm_campaign, fbclid, gclid`) and hash. Returns original string on `URL` throw.

#### `getDomain(url)` — line 336
- Exported, sync. Returns `new URL(url).hostname` or `null` on throw.

#### `serializeError(error)` — line 358 (PHASE 4 FIX #39)
- Exported, sync. Standardizes error serialization for JSON-safe logging.
- `Error` instance → `{message, name, stack: dev-only, code}`.
- Plain object → `{message: obj.message || String(obj), name: obj.name || 'UnknownError', ...obj}`.
- Primitives → `{message: String(error), name: 'UnknownError'}`.
- **stack is only included in dev** (`CONFIG.isDevelopment ? error.stack : undefined`) — protects from leaking internals into production logs.

### Phone — validation + display formatter

#### `isValidPhone(phone)` — line 387
- Exported, sync, returns `boolean`.
- Strips non-`\d+`, requires digit count in **[9, 15]** (line 399). The 9-digit floor (lowered 2026-05-05 from 10) accepts short Italian landlines like Rome `06 + 7-digit`. 15-digit ceiling matches ITU-T E.164.
- If starts with `+`, total length must be ≥ 11.

#### ~~`normalizePhone(phone)`~~ — **REMOVED (UTL-01, 2026-06-10)**
- ~~Exported, sync, returned `string | null`. US-centric E.164: stripped leading `1` if 11-digit, silently prepended `+1` to any 10-digit number without `+`.~~
- **Deleted entirely** — named export AND default-object entry removed, replaced by an explanatory comment (lines 411–417). It had zero active importers, but observer.js imports `isValidPhone` from this file and `normalizePhone` from `lib/phone-normalizer.js`: a single import slip would have rewritten Italian numbers as US `+1` (same defect class as PHONE-01). Phone normalization has exactly ONE owner: `lib/phone-normalizer.js` (IT default). Recoverable from git history.

#### `formatPhoneForDisplay(phone)` — line 542 (PHASE 3 FIX #26)
- Exported, sync, display-only — DB still stores E.164.
- **IT (+39)** (lines 549–561): 10 digits → `06 1234 5678`; 9 digits → `06 123 4567`.
- **UK (+44)** (lines 564–577): 10 digits → London `020 1234 5678` or non-London `0XXX 123 4567`. Other lengths → `0` + number.
- **DE (+49)** (lines 580–592): 10 digits → `030 12345678` (Berlin); 11 digits → `0211 1234567` (Düsseldorf); else `0` + number.
- **US/CA (+1)** (lines 595–599): 12 chars → `(555) 123-4567`.
- **US no prefix** (lines 602–605): 10 digits → `(555) 123-4567`.
- **Unknown international with +** (lines 607–619): regex-decompose `^(\+\d{1,3})(\d{3,4})(\d+)$` → `+CC AAA-BBB-CCCC`. Falls back to as-is on no match.

### CSV escape — line 430 (HIGH FIX #7)

#### `escapeCsv(str)` — exported
- Returns `''` on null/undefined.
- **Pre-processing** (lines 433–436):
  - Replace `[\r\n]+` with single space.
  - Strip null bytes `\0`.
  - Trim.
- **DANGEROUS_PREFIXES** (lines 439–452): `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, `|`, `%`, `!`, `^`. If `stringValue.startsWith(prefix)` for any → prepend `'` (single quote) to neutralize formula evaluation in Excel / Google Sheets / LibreOffice.
- **DDE_PATTERNS** (lines 455–461): `^cmd\|`, `^powershell\|`, `^MSEXCEL\|`, `^\+\s*cmd`, `^=\s*cmd`. Match any → same single-quote neutralization. Defends Dynamic Data Exchange remote-execution.
- **CSV quoting** (lines 477–480): if value contains `,`, `"`, `\n`, or `\r` → wrap in `"..."` with internal `"` doubled to `""`.

### Other utilities

#### `deepClone(obj)` — line 494
- Exported, sync. `JSON.parse(JSON.stringify(obj))`. **WARNING in docstring:** does NOT preserve functions, undefined, or circular references.

#### `isServiceWorker()` — line 506
- Exported, sync. `typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope`.

#### `isContentScript()` — line 519
- Exported, sync. `typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id && typeof document !== 'undefined'`.

#### `generateId()` — line 631
- Exported, sync. `Date.now().toString(36) + Math.random().toString(36).substring(2)` (BUG #22 — was deprecated `substr`).

#### `formatTimestamp(ts)` — line 643
- Exported, sync. `new Date(ts).toLocaleString()`.

#### `percentage(value, total)` — line 655
- Exported, sync. Returns `0` if `total === 0`; else `Math.round((value/total) * 100)`.

#### `truncate(str, maxLength)` — line 668
- Exported, sync. Adds `...` if truncated; uses `substring(0, maxLength - 3)`.

#### `isInViewport(element)` — line 682
- Exported, sync. `getBoundingClientRect` checked against `window.innerHeight/Width` or document fallback. Returns true only if FULLY visible.

#### `waitForElement(selector, timeout = 10000)` — line 702
- Exported, async, returns `Promise<HTMLElement>`.
- Fast-path: synchronous `querySelector` before observer setup.
- Otherwise MutationObserver on `document.body` with `{childList: true, subtree: true}`. Disconnects on resolve.
- Outer setTimeout(timeout) rejects with `Error('Element <selector> not found within <Xms>')`.

## Default export — lines 729–754
Re-aggregates: `logger, randomGaussian, randomInt, randomDelay, sleep, retry, debounce, throttle, safeJsonParse, normalizeUrl, getDomain, serializeError, isValidPhone, formatPhoneForDisplay, escapeCsv, deepClone, isServiceWorker, isContentScript, generateId, formatTimestamp, percentage, truncate, isInViewport, waitForElement`. (`normalizePhone` removed by UTL-01.)

## SW eviction
SAFE for the function body. The `broadcastThrottle` Map is module-scope state but rebuilds on SW wake (acceptable: throttle history is purely advisory, not data). All other functions are pure or have effects only on caller-owned objects.

## Recent fixes referenced
- **UTL-01 (2026-06-10):** deleted the US-centric `normalizePhone` (silently prefixed `+1` to 10-digit numbers) — named export and default-object entry both removed, replaced by an explanatory comment at lines 411–417. Zero active importers, but observer.js imports `isValidPhone` from here and `normalizePhone` from `lib/phone-normalizer.js`; one import slip would have rewritten Italian numbers as US. `lib/phone-normalizer.js` is the single owner of phone normalization.

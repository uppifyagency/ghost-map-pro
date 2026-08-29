# background/websiteExtractionDecision.js (40 LOC)

> **Role:** Pure, browser-independent classification seam for the website-extraction result. It identifies Google anti-automation interstitials from the final URL before the DOM extractor can turn a block into a false `no_website` result.
> **Loaded by:** `background/website-extractor.js` lines 13–16.
> **Singleton/stateful?** no — stateless functions and one error-code constant.

## Module-level

### Imports
None. Uses the standard `URL` constructor supplied by the runtime.

### Constants
- `GOOGLE_BLOCKED_ERROR_CODE` (line 5) — stable `'GOOGLE_BLOCKED'` code attached to the dedicated extraction error and recognized by the worker catch path.

### Module-level state
None.

### Side effects at load time
None.

## Public API

### `classifyExtractionOutcome({finalUrl, websiteFound})` — line 22
- **Visibility:** exported.
- **Async:** no — pure sync.
- **Returns:** `'found' | 'no_website' | 'blocked'`.
- **URL handling:** parses `finalUrl` inside a `try/catch`; absent or malformed values use the safe `websiteFound` fallback.
- **Block rule:** a Google hostname (including country-domain and Google subdomain forms) whose pathname is exactly `/sorry` or `/recaptcha`, or begins with either segment (`/sorry/...`, `/recaptcha/...`), returns `'blocked'` before `websiteFound` is considered. Matching is case-insensitive for the path.
- **Fallback rule:** normal Maps URLs, consent redirects, lookalike paths (`/sorry-not-a-block`, `/recaptchav3`, `/recaptcha-docs`), non-Google hosts, and malformed URLs return `'found'` when `websiteFound` is truthy and `'no_website'` otherwise.
- **Called by:** `background/website-extractor.js` line 492 after `waitForTabLoad` and the final `chrome.tabs.get`.
- **Tests:** `tests/run-website-extractor-sorry-node.mjs` lines 28–139 (pure URL property matrix).

### `isGoogleHostname(hostname)` — line 7
- Private helper.
- Accepts `google.<ccTLD>`, common two-part country domains such as `google.co.uk`, and arbitrary subdomains of those hosts while rejecting lookalike suffixes such as `google.com.evil.example`.

## BUG-5 flow

```text
popup Maps URL
    │ waitForTabLoad
    ▼
chrome.tabs.get(tabId).url
    │
    ├─ Google /sorry or /recaptcha segment → blocked
    │       │
    │       └─ GOOGLE_BLOCKED_ERROR_CODE → worker catch
    │                              → stats.blocked + failure streak
    │
    └─ anything else → DOM extraction → found or genuine no_website
```

`background/website-extractor.js` skips `chrome.scripting.executeScript` on the blocked branch, closes the popup from its catch cleanup, and emits `stats.blocked` in `website_extraction_finished`.

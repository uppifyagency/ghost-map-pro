# content/gmb/scroller.js — function-level map

## Overview
**STATUS: DEAD CODE / LEGACY STUB. 109 LOC. NOT LOADED IN PRODUCTION.**

This file exports an ES class `HumanScroller` for which **no production
code path imports it**:
- `manifest.json` does not list it as a content_script (verified —
  manifest declares only `loader.js`, `maps-state-watcher.js`,
  `detail-fetcher.js`).
- `content/gmb/loader.js` does not reference it.
- `content/gmb/index.js` does not import it.
- `content/gmb/observer.js` does not import it.
- Project-wide `grep -rn "scroller\|HumanScroller"` returns only two
  files: this file itself, and `tests/performance.test.js` — and the
  test does NOT `import` from this file. It uses an **inline copy** of
  the class at `tests/performance.test.js:26–30` (comment:
  `// INLINE COPY: HumanScroller (from content/gmb/scroller.js)`).

The header comment at L7–L13 acknowledges the status explicitly:
> "This file is INTENTIONALLY kept as a utility stub. It provides useful
> helper functions (scrollToTop, scrollToBottom, isAtEnd) that may be
> used for future features. Not removing to preserve API." (BLOCK-8 /
> LOW-007 fix.)

This is consistent with the user-memory note that the **scroll-capture
path was removed in v9.8 after empirical refutation** — the v9.8+
capture pipeline is the JSPB state polling + detail-fetcher path, not a
DOM-scroll/scroll-trigger path.

**Recommendation:** archive to `legacy/` or delete. Even the
`tests/performance.test.js` does not import the file, so removal would
not break tests. Leaving in `content/gmb/` is misleading — it implies
it's part of the active gmb pipeline.

## Module-level state
None at module scope. State is instance-level on `HumanScroller`.

## Public API
- `export class HumanScroller` (L17–L107)
- `export default HumanScroller` (L109) — both named and default export
  point at the same class.

### Static fields (L19–L20)
- `MIN_SCROLL_EVENTS_PER_SECOND = 1`
- `MAX_SCROLL_EVENTS_PER_SECOND = 3` — M5-DETECT6 (anti-bot detection)
  human-rate ceiling.

### Constructor (L22–L29)
- Accepts a CSS `containerSelector`.
- Initializes `isScrolling = false`, `_scrollEventTimestamps = []`,
  and per-instance copies of the min/max bounds.
- Logs `'Scroller initialized (manual mode - not used)'` — the message
  itself confirms the "not used" status (L28).

### Methods
- `recordScrollEvent()` (L36–L48) — M5-DETECT6 sliding-window throttle.
  Drops timestamps older than 1 s, returns `false` if there are already
  ≥ `maxScrollEventsPerSecond` (3) in the last second, otherwise pushes
  current time and returns `true`. Pure logic, no DOM I/O.
- `getScrollSpeedBounds()` (L54–L59) — returns `{minEventsPerSecond,
  maxEventsPerSecond}`.
- `async start()` (L64–L67) — **no-op**. Logs "Auto-scroll not
  available in manual mode. Please scroll manually." and returns.
- `stop()` (L72–L75) — sets `isScrolling = false`, logs "Scroller
  stopped".
- `isAtEnd()` (L80–L86) — checks if the container scrolled past
  `scrollHeight - 50`. Pure DOM read, no side effect. Returns `false`
  if container selector misses.
- `scrollToTop()` (L91–L96) — `container.scrollTo({top:0,
  behavior:'smooth'})`. No-op if container missing.
- `scrollToBottom()` (L101–L106) — symmetric to `scrollToTop`.

## Persistence
None.

## Fixes referenced
- **BLOCK-8 / LOW-007** (L10–L13): the rationale for keeping the stub
  instead of deleting it post-v9.8 removal.
- **M5-DETECT6** (L19, L36): scroll-rate cap matching observed-human
  cadence. Was the anti-bot countermeasure when auto-scroll existed;
  now only exercised by the inline test copy.

## Dead code / unused exports
**Entire file.** Production-side dead. The only reader is
`tests/performance.test.js`, and it does NOT import this file — it
copies the class inline. Concrete evidence:
- No `import .*scroller` matches in production source.
- No `HumanScroller` constructor calls outside the test inline copy.
- The constructor's own log line at L28 admits "not used".

## Cross-references
- Inline test copy: `tests/performance.test.js:26–30` (class
  definition) and `:78–93` (test suite "M5-DETECT6: HumanScroller
  scroll speed").
- Imports: `../../lib/utils.js` (logger) — only consumer of an external
  module from this file.
- **Archive candidate.** Suggest moving to `legacy/scroller.js` or
  deleting outright; tests do not depend on the file.

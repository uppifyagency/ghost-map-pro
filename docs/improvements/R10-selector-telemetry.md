# R10 — SelectorEngine telemetry (selector decay early-warning)

**Tier**: A · **Status**: shipped · **Risk**: low · **Effort**: ~3h

---

## Problem statement

`lib/SelectorEngine.js` ships a layered fallback chain for every field:

```text
title: aria-label → h1.DUwDvf → .fontHeadlineLarge → [role=heading] → .qBF1Pd → .NrDZNb
```

The CSS-class strategies (`.DUwDvf`, `.qBF1Pd`, `.NrDZNb`) are documented
to change every ~6 months ([SelectorEngine.js#L40-L44]). Today the engine
silently degrades when Google re-mints class names: extraction continues
because there's *some* fallback that still works, but operators don't know
the brittle classes are dead until the FINAL fallback fails too — by which
time pages don't extract any title at all and customers complain.

We need a leading indicator: the proportion of extractions that depend on
brittle class-selectors vs. semantic ones (`aria-*`, `role=`, `data-*`).
Rising class-share is the canary for an imminent UI change.

## Decision

Per-instance counters in `SelectorEngine`, with snapshot-style ingest into
`Statistics`. Three new APIs:

```js
// SelectorEngine
selectorEngine.getTelemetry()         // raw counter snapshot
selectorEngine.getTelemetryDigest()   // grouped per-field
selectorEngine.resetTelemetry()       // test seam

// Statistics
stats.recordSelectorTelemetry(snapshot)  // ingest a snapshot (deltaMode=true)
stats.getSelectorDecayReport()           // operator dashboard view
```

`extractAll()` exposes the winning strategy on a non-enumerable
`_strategies` field of the result object — useful for callers that want
per-extraction provenance without mucking up serialization.

`extractField()` is now overloaded:
- `extractField(container, strategies)` → plain value (legacy callers)
- `extractField(container, strategies, field)` → `{ value, strategy }`,
  records telemetry under the given field name

The legacy form is preserved verbatim. No call site needs to change for
back-compat. Internal `extractAll()` uses the new form.

## "Brittle" detection rule

A strategy hit is logged as a **brittle class-selector** iff:

1. The signature is `<field>|selector:<sel>`
2. `<sel>` matches `\.[A-Za-z0-9_-]+` (has a CSS class)
3. `<sel>` does NOT contain `[aria-...]`, `[role=...]` or `[data-...]`
   (no semantic anchor)

This excludes things like `[role=heading][aria-level=1]` (semantic, stable)
while including `h1.DUwDvf` and `.qBF1Pd` (the genuinely fragile ones).

## Operator workflow

```js
// In background/index.js startup or shutdown:
const report = stats.getSelectorDecayReport();
console.log(`Selector class-share: ${(report.classShare * 100).toFixed(1)}%`);
//   classShare > 0.5  →  YOU ARE ABOUT TO BREAK
//   classShare > 0.25 →  add new aria-/role-based fallbacks
//   classShare < 0.10 →  healthy
```

The report is also emitted into the existing `logCrawleeStats()` cycle so
it shows up in the periodic console dump without UI plumbing.

## Production wire-up (post-loop addendum)

The end-to-end forwarding from content-script SelectorEngine to the SW
Statistics singleton is wired through three pieces:

1. **Content script** — `content/gmb/observer.js`
   - `start()` arms `setInterval(this._flushSelectorTelemetry, 60000)`
   - `stop()` clears the interval and sends a final flush (best-effort)
   - `_flushSelectorTelemetry()` reads the engine's snapshot, sends a
     `chrome.runtime.sendMessage({ action: 'selector_telemetry', payload })`,
     and on `response.ok` calls `engine.resetTelemetry()` so the next
     flush represents only the delta since this ack.

2. **Service worker handler** — `background/index.js`, `case 'selector_telemetry'`
   - Calls `getStatistics().recordSelectorTelemetry(snapshot, { deltaMode: false })`.
   - `deltaMode: false` is correct for this caller because the content
     script resets after each successful send: every snapshot is an
     additive delta, not a cumulative running total.

3. **Statistics aggregator** — already shipped (R10 core)
   - `recordSelectorTelemetry(snapshot, { deltaMode })`
   - `getSelectorDecayReport()` for the operator dashboard view

The `tests/run-r10-wireup-node.mjs` smoke harness simulates 3
round-trips of this loop and asserts the SW accumulator stays correct
across reset cycles.

## Failure modes (post-loop addendum)

- **chrome.runtime.lastError on send**: handled silently; the snapshot
  stays in the engine and is re-sent on the next flush. No data loss.
- **No SW listener registered yet**: same. Best-effort delivery.
- **Content-script tear-down (Maps tab closed) before ack**: stop() sends
  a final synchronous flush attempt; if delivery fails the unflushed
  snapshot is lost. Acceptable because metrics are inherently sampled
  data, not authoritative records.

## Performance

Per-extraction cost: one `Map.get` + one `Map.set` per strategy attempt.
For `extractAll()` over 6 fields × 3-6 strategies = ~30 Map operations.
Negligible vs. the DOM walk underneath.

Memory: per-engine telemetry map; one entry per *unique strategy signature*
across the engine's lifetime. Bounded by the (small) number of strategies
defined in the constructor — typically <50 entries per engine.

## Why no Statistics import inside SelectorEngine

A leaf utility importing the Statistics singleton would create a circular
dependency (`Statistics → SessionPool → ... → SelectorEngine →
Statistics`). The shape we shipped — engine exposes a snapshot, caller
forwards — keeps the engine pure and the Statistics singleton in charge of
aggregation. Same pattern Crawlee uses for `BasicCrawler.stats`.

## Tests

`tests/run-r10-node.mjs` (Node smoke runner, will be ported to the
browser harness in tests/r10-selector-telemetry.test.js): 22 cases.

- `extractField` returns `{ value, strategy }` and records hits/attempts
- aria-label hit before class fallback is attempted
- Class fallback hits are recorded with the correct signature
- `extractAll` exposes non-enumerable `_strategies` map
- `Statistics.recordSelectorTelemetry` aggregates correctly
- deltaMode prevents double-counting on re-sample
- `getSelectorDecayReport` produces correct class-share
- Legacy 2-arg `extractField` still returns plain string (no telemetry)

## Out of scope

- **Auto-healing selectors** (Scrapling-style similarity matching).
  Steelmanned and rejected in the deep assessment: storage cost too high,
  cold-start problem unsolved, false-positive risk in data extraction.
  The right intervention is observability + manual update, which this
  ticket gives.
- **Persisted telemetry across SW restarts.** Today the counters are
  in-memory per session. Persisting requires a periodic flush to
  chrome.storage; deferred until we see real volume justifying it.
- **R16: per-strategy circuit breaker** (skip strategies with sustained
  zero hit-rate). Tracked separately as TIER B.

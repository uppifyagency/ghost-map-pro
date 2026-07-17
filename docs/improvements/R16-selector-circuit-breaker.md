# R16 — Per-strategy circuit breaker in SelectorEngine

**Tier**: B · **Status**: shipped · **Risk**: low · **Effort**: ~3h

---

## Problem statement

The fallback chain in `SelectorEngine` retries every strategy on every
extraction. When Google rolls a new build and the brittle class
`.DUwDvf` is dead, we still pay one `querySelector` per card per strategy
— forever. With 120 cards/page × 3-6 strategies/field × 6 fields, that's
~3000 doomed `querySelector` calls per page.

Telemetry (R10) tells operators *that* selectors are decaying. R16 makes
the engine *act on it* by skipping strategies that have failed N
consecutive times.

## Decision

Add a per-strategy circuit breaker keyed by the same `signature` that R10
uses, with three tunables:

```js
new SelectorEngine({
    breakerThreshold: 30,   // consecutive misses → open
    breakerSkipCount:  100, // calls to skip while open
    breakerEnabled:    true, // master switch
    breakerExemptFields: ['rating', 'reviews', 'phone'] // X1: see below
});
```

**X1 amendment (ATP 2026-07-17)**: fields whose absence is a legitimate
business state (`rating`, `reviews`, `phone` — many places simply have
none) are **exempt** from the breaker. The engine instance persists
across cards (one per `DOMObserver`), so 30 consecutive rating-less
cards used to open ALL rating strategies and blank the next 100 cards
that DID show a rating — the breaker (a performance concern) was
changing data (an SRP violation). Exempt fields keep full R10 telemetry
(hits/attempts) but never open a circuit. Trade-off explicitly accepted:
`phone` has ~13 `text_pattern` regexes that now always run on cards
without a phone — the CPU ceiling R16 provided no longer applies to the
exempt fields. Configurable via `breakerExemptFields`.

Behavior contract:

1. Each `extractField()` call iterates strategies in order. For each
   strategy, the engine checks `_isCircuitOpen(signature)`. If open, the
   strategy is **skipped** (no DOM call) and the open-budget decrements.
2. If the strategy executes and returns a value, `_closeCircuit` resets
   the consecutive-miss count to 0 and clears any open-budget.
3. If the strategy executes and returns null/undefined OR throws,
   `_recordMiss` increments. When `consecutiveMisses ≥ threshold`, the
   open budget is set to `breakerSkipCount`.
4. Once `openSkipsLeft` reaches 0 (skip budget exhausted), the strategy
   runs again — giving it a chance to recover if Google reverted the UI.

## Why this is safe

- **Telemetry honesty preserved**: a skipped strategy still records an
  `attempt`. The `hitRate` and `classShare` reports stay meaningful;
  operators see the strategy as "attempted but suppressed" via
  `getCircuitState()`.
- **Per-strategy isolation**: opening `aria-label` does not affect
  `h1.DUwDvf` or vice-versa. A site whose `aria-label` is missing for
  one specific page (DOM degradation, A/B test, etc.) opens the breaker
  briefly — but other strategies keep being tried, so extraction
  recovers via the chain.
- **Self-healing**: `breakerSkipCount` is finite. Even on a "stuck"
  open circuit, the strategy is retried after the skip budget runs out.
  No human intervention required to recover.
- **Off switch**: `breakerEnabled: false` disables it entirely while
  still recording telemetry. Useful during incident response if a false
  positive is suspected.

## Default tunables and rationale

- `breakerThreshold = 30`: roughly the size of one Maps results page.
  If a strategy missed every card on a full page, it's reasonable to
  suspect the strategy is dead, not just the data.
- `breakerSkipCount = 100`: ≈ 5 minutes of extraction at typical
  throughput. Long enough to save real CPU, short enough that recovery
  is automatic if Google reverts.

These are exposed as constructor options so different fields can have
different posture (e.g., `phone` is high-stakes — increase its
threshold to be conservative).

## Tests

`tests/run-r16-node.mjs` — 19 cases:

- Threshold + skipCount semantics (3)
- Skip-budget consumption decrements (4)
- Successful hit closes circuit immediately (4)
- `breakerEnabled: false` disables the feature (1)
- Per-strategy isolation (3)
- `resetCircuits` test seam (2)
- Backward-compat: legacy 2-arg `extractField` does not engage circuit (2)

## Steelman of objections

**"What if a strategy is briefly dead during a deploy and the breaker
opens, then it comes back but we're skipping it?"**
Answer: skip is bounded. After `breakerSkipCount` calls (≈ 5 minutes)
the strategy is retried. The cost of the temporary skip is one missed
field on ~100 pages — well within tolerance.

**"This is over-engineering — pages are slow because of network, not
querySelector."**
Measured on a Maps results page: 6 fields × 4 strategies × 100 cards =
2400 querySelector calls. ~2-4ms total. Not a hot path. The real value
of R16 is the **signal** in `getCircuitState()`: when a strategy opens
its breaker, that's a precise leading indicator of selector decay,
fed by the runtime itself rather than by manual log-reading. R10 says
"class is hit a lot"; R16 says "aria-label was definitely supposed to
hit but didn't, 30 times in a row, here's the smoking gun."

**"Why not unify with the per-domain CircuitBreaker in `lib/CircuitBreaker.js`?"**
Different domain. The HTTP-level `CircuitBreaker` operates on hosts and
HTTP status codes. The selector-level breaker operates on DOM-extraction
strategies. Coupling them would obscure both. The naming overlap is
acknowledged.

## Out of scope

- **Cross-engine state sharing.** Each `SelectorEngine` instance has its
  own state. If the codebase rotates engines per-page (it doesn't
  today), state would reset per-engine. If that ever changes, expose a
  shared state via the existing `Statistics` singleton — same pattern
  as R10's telemetry.
- **Persistence.** Circuit state lives in memory; a SW restart resets
  it. Acceptable: 5 minutes of CPU savings is not worth a chrome.storage
  read on every extract.

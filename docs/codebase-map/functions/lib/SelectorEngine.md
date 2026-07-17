# lib/SelectorEngine.js (1035 LOC)

> **Role:** Dynamic, strategy-array-based field extractor for Google Maps DOM (search-result cards and detail panel). Each field (`title`/`rating`/`reviews`/`website`/`phone`/`address`/`category`) is described as an ordered array of "strategies" (attribute / selector / content-regex / text-pattern); the engine tries them in priority order and returns the first plausible hit. Carries two pieces of self-defensive telemetry: R10 per-strategy hit counters (so operators can spot CSS classes decaying before they break extraction) and R16 per-strategy circuit-breaker (so dead `.DUwDvf`-style classes stop being queried after N consecutive misses). R17 plausibility validators reject wrong-shape hits (rating > 5, category looking like currency). A separate `extractDetailFields()` reads the Maps detail panel for CSV-only enrichment (placeId, description, claim status, last-updated, review themes/distribution, back-fill phone).
> **Consumed by:** `content/extractor.js`, `content/area-search/*`, `background/index.js` startup (forwards telemetry to `Statistics`), audit scripts under `opportuni-poc/scripts/maps_audit/`.

## Module-level

### Imports
- `logger` from `./utils.js` — only used in inline comments; no logging within the engine itself (leaf utility).

### Constants
- `STRATEGY_TYPES = ['attribute', 'selector', 'content', 'text_pattern']` (line 69) — enumeration of supported strategy kinds.

### Module-level helpers
- `strategySignature(field, strategy)` (line 77) — private (top-level, not exported). Builds a stable telemetry key. Shape:
  - `attribute` → `<field>|attribute:<attrName>@<selector?>`
  - `selector`  → `<field>|selector:<sel>`
  - `content`   → `<field>|content@<sel?>[<pattern.source slice 32>]`
  - `text_pattern` → `<field>|text_pattern:<pattern.source slice 48>`

## Public API

### `class SelectorEngine` — line 96

### `constructor(config = {})` — line 97
- **Params:** `config` — accepts `breakerThreshold` (default 30), `breakerSkipCount` (default 100), `breakerEnabled` (default true).
- **State initialized:**
  - `this._telemetry: Map<signature, {hits, attempts, lastHitAt}>` (R10)
  - `this._circuitState: Map<signature, {consecutiveMisses, openSkipsLeft}>` (R16)
  - `this.strategies` — object mapping each field to its ordered strategy array (see Domain section).

### `extractAll(container)` — line 235
- **Params:** `container: Element` — typically a Maps list-card or detail-root element.
- **Returns:** plain object with each field → extracted value (or null). A non-enumerable `_strategies` property records the winning signature per field for telemetry consumers (so `JSON.stringify` stays clean).
- **Algorithm:** iterates `this.strategies` entries, dispatches to `extractField(container, strategies, field)`, stores both value and winning strategy.

### `extractField(container, strategies, field)` — line 271
- **Params:** `container`, `strategies: Array<StrategyDescriptor>`, optional `field: string` (omit → legacy 2-arg form returning plain value).
- **Returns:** with `field` → `{value, strategy: signature|null}`; without → plain value.
- **Algorithm:** For each strategy: (1) build signature, (2) if R16 circuit open → record attempt & skip, (3) record attempt, (4) `executeStrategy()`, (5) on raw value → run `_validateFieldValue()` (R17) → if `null` count miss and continue, (6) for URL-like values run `looksLikeUrl()` / `isExcludedDomain()` and prepend `https://` if needed, (7) record hit + close breaker, (8) return.
- **Notes:** Exception in `executeStrategy` is swallowed and counted as miss — keeps the chain alive across DOM corruption.

### `extractDetailFields(container, pageUrl)` — line 573
- **Params:** `container` (detail-panel root `[role="main"][aria-label=...]`), optional `pageUrl` (defaults to `globalThis.location?.href`).
- **Returns:** `{placeId, description, claimStatus, lastUpdatedByOwner, reviewThemes[], reviewDistribution, phone}`.
- **Algorithm (7 sub-extractions, each in its own try/catch):**
  1. **placeId** (line 590): regex `!1s(0x[a-f0-9]+:0x[a-f0-9]+)` against URL; fallback `?cid=` numeric.
  2. **description** (line 619): scans buttons inside the FIRST `region[aria-label^="Informazioni"]`, rejects structured-info prefixes (`Indirizzo|Telefono|Sito web|Orari|Plus Code|Copia|...|Lunedì|...|Sunday|Sun`), passes raw through `_cleanDescription()`; accepts only if length ≥ 12.
  3. **claimStatus** (line 664): builds corpus via `_claimSignalCorpus()`, matches `/rivendica|sei il proprietario|claim this business/i` → `unclaimed`; `/aggiornato da questa attivit[àa]|updated by this business/i` → `claimed`; else `unknown`.
  4. **lastUpdatedByOwner** (line 683): scans `[aria-label]` for `aggiornato da questa attività <duration> fa` (IT) or `updated by this business <duration> ago` (EN). Duration tokens: minuti/ore/giorni/settimane/mesi/anni and EN equivalents.
  5. **reviewThemes** (line 707): `[role="radio"][aria-label*="citato in"|"mentioned in"]`; parses `<theme>, citato in <N> recensioni`. Capped at 50.
  6. **reviewDistribution** (line 733): `[role="img"][aria-label]` matching `^([1-5])\s*(?:stelle|stars?),\s*(\d[\d.,]*)\s*(?:recensioni|reviews?)/i`. Takes FIRST occurrence per star to dodge "Ricerche correlate" leak.
  7. **phone back-fill** (line 769): `button[data-item-id^="phone"]` — tries `href tel:`, then `aria-label` (call/chiama/telefono), then `.Io6YTe` text. Accepts only when digit count ∈ [9,15].

### `executeStrategy(container, strategy)` — line 891
- Dispatcher: routes by `strategy.type` to `extractAttribute`/`extractSelector`/`extractContent`/`extractTextPattern`.

### `extractAttribute(container, {value, selector, pattern, multi})` — line 907
- Reads `attrName = value`. With `multi+selector` → `querySelectorAll` and map per-element via `_extractAttrFromElement`; else single element. `pattern` optionally captures group 1.

### `extractSelector(container, {value, multi})` — line 941
- `querySelector(value).textContent.trim()`. With `multi` → array of trimmed texts.

### `extractContent(container, {pattern, selector, context, multi})` — line 955
- Reads `textContent` of `selector`/`context`, applies `pattern`; supports `multi`. `context` mode iterates `querySelectorAll(context)` and returns first text matching the pattern.

### `extractTextPattern(container, {pattern, multi})` — line 999
- Scans `container.innerText`. `multi` → deduped global-flag matches; else single match group 1 fallback group 0.

### `getCircuitState()` — line 433 / `resetCircuits()` — line 449
- R16 introspection / reset (used by tests, ops dashboards).

### `getTelemetry()` — line 484 / `getTelemetryDigest()` — line 505 / `resetTelemetry()` — line 528
- R10 introspection. Digest aggregates by field and flags "brittle class" hits (selector containing `.<className>` with no semantic anchor like `[aria-*]`/`[role=*]`/`[data-*]`).

### `looksLikeUrl(str)` — line 1014 / `isExcludedDomain(domain)` — line 1023
- URL plausibility heuristic and hardcoded blocklist of platforms (google/maps/facebook/instagram/twitter/x.com/youtube/linkedin/tiktok/pinterest/booking/tripadvisor/expedia/hotels/airbnb/yelp/paginegialle/tuttocitta/apple/play.google/android).

## Internal helpers (private, underscore-prefixed)

### `_validateFieldValue(value, validator)` — line 339 (R17)
- Validators:
  - `'rating'` — accepts `^\d+(?:[.,]\d+)?$`, parses float, requires `0 ≤ n ≤ 5`, returns `n.toFixed(1)`. **X4 (ATP 2026-07-17):** also rejects a multi-digit fraction (`m[2].length > 1`) — a Maps rating is always single-decimal, so "1.234" (a thousands-separated review COUNT = 1,234) or "3.25" would otherwise mis-parse as rating 1.2 / 3.3. Rejecting only ever empties a dubious rating, never invents a wrong one.
  - `'integer'` — strips `[()\s.,]`, requires `^\d+$`, returns string.
  - `'category'` — rejects rating-shape (`^\d+[.,]\d+$`), currency (`[€$£]`), price ranges (`^[·•]?\s*\d+[-–]\d+`), CTAs (`aggiungi|add|claim|reclama|suggerisci|edit|modifica|condividi|share|salva|save|indicazioni|directions`), strings > 80 chars.
- Array-valued (`multi:true`) inputs are validated element-wise; null array → null.

### `_isCircuitOpen(signature)` — line 390 / `_recordMiss(signature)` — line 405 / `_closeCircuit(signature)` — line 421 (R16)
- Misses ≥ `breakerThreshold` open circuit for `breakerSkipCount` calls. Any hit fully resets `{consecutiveMisses, openSkipsLeft}`.

### `_recordAttempt(signature)` — line 457 / `_recordHit(signature)` — line 470 (R10)
- Counter bumpers.

### `_claimSignalCorpus(container)` — line 816
- Concatenates `container.textContent` + every `[aria-label]` descendant attribute. Caps at 16 000 chars.

### `_cleanDescription(raw)` — line 839
- Strips Material-Symbols private-use Unicode (`U+E000–U+F8FF`), collapses whitespace, removes IT/EN service-flag tails (`Prevede la consumazione…`/`Offre il servizio…`/`Effettua consegne…`/`Dine-in`/`Takeout`/`Delivery`), cuts at first bullet that introduces a service keyword (`Consumazione|Asporto|Consegna|Dine-in|Takeout|Delivery|Wi-Fi|Servizio`). Rejects leftover "chips-only" fragments. Truncates to 400 chars with ellipsis.

### `_extractAttrFromElement(element, attrName, pattern)` — line 926
- Reads attribute, optionally captures pattern group 1, trims.

## Domain-specific knowledge captured

### Strategy arrays (lines 125–227)

- **`title`** (line 126): primary = `[aria-label]` of container, then `h1.DUwDvf`. Fallbacks: `.fontHeadlineLarge`, `[role="heading"][aria-level="1"]`, `.qBF1Pd`, `.NrDZNb` (stale 0/3 in 2026-05-05 audit but kept as cheap fallbacks).
- **`rating`** (line 135): aria-label patterns `(\d+(?:[.,]\d+)?)\s*stars?` (US) and `…\s*stelle` (IT); content `^(\d+(?:[.,]\d+)?)$` inside `span[aria-hidden="true"]`; `span.ceNzKf` and `.MW4etd`. **ALL FIVE strategies carry `validate:'rating'`** (BUG-1 fix, 2026-07-07). The validator is the single normalization point: it converts comma→dot and enforces `0 ≤ n ≤ 5`, returning `n.toFixed(1)` (e.g. `"4,7"→"4.7"`). Rationale: before the fix the three higher-priority strategies (aria/content) had no validator, so they won by order and returned the raw `"4,7"`, which `parseFloat` in `observer.js:1144` truncated to the integer `4`. Adding the validator to every strategy fixes acquisition in ONE place AND lets a wrong out-of-range capture (e.g. `"8,5"`) fall through to a valid lower-priority strategy.
- **`reviews`** (line 152): aria `(\d[\d.,]*)\s*reviews?` / `(\d[\d.,]*)\s*recension[ei]`; content `\((\d[\d.,]*)\)`; `span.F7nice` and `.UY7F9` also `\((\d[\d.,]*)\)`. **ALL FIVE strategies carry `validate:'integer'`** (BUG-2 fix, 2026-07-07). Two mechanisms closed: (a) the content pattern used to be `\(?(\d+)\)?` with the parens OPTIONAL, so it grabbed the FIRST number anywhere on the card ("88TRE Pub"→88, "Art Café 4,6 (163)"→4); requiring literal `(...)` re-anchors it. (b) the aria patterns used to be `(\d+)\s*…` which could not span the thousands separator ("1.234 recensioni"→234, "1,234 reviews"→234) and missed the singular "recensione"; capturing `(\d[\d.,]*)` hands the full grouped number to the integer validator (which strips `.`/`,` grouping → 1234) and `recension[ei]` matches the singular.
- **`website`** (line 151): authoritative `a[data-item-id="authority"]` href; aria selectors for "website"/"sito web"; `a.CsEnBe`; data-value/data-url buttons; last-resort text patterns scanning domain TLDs (`.it|.com|.net|.org|.eu|.info|.hotel`) and `www.*`.
- **`phone`** (line 166): detail-page selectors first — `button[data-item-id^="phone"]` href `tel:` / aria-label (call|chiama|telefono) / `.Io6YTe`. List-card selectors — `span[role="img"][aria-label*="phone"|"telefono"] + div`, `span.UsdlK`. Then a large stack of text-pattern regexes covering IT mobile/landline in all observed spacing splits: `+39 3xx 3-3-4` and `3-2-2-3`, `+39 0xx 4+4` (Rome/Milan), `3+4` (restaurants), single-segment, prefix-less variants, compact `0xxx-xxxxxxxx`, and generic `+CC` fallback. (Background: 2026-05-05 IT pizzerie/pub regression — single-`\s*` patterns couldn't span multi-space subscribers like `050 123 4567`; expanded set restored cross-locale support.)
- **`address`** (line 212): `button[data-item-id="address"]` aria-label / `.Io6YTe`; text pattern matching Italian street-type prefixes (`Via|Viale|Corso|Piazza|Piazzale|Strada|Largo|Vicolo`).
- **`category`** (line 217): `button[jsaction*="category"]` is the only reliable selector (2026-05-05 audit); `.DkEaL`, `.fontBodyMedium > span > span`, `.W4Efsd:last-child .W4Efsd:first-child span:first-child` retained as fallbacks but all gated by `validate:'category'`.

### Detail-panel extraction (extractDetailFields)
- placeId derives from URL data-param `!1s0xHEX:0xHEX` (stable since 2018); fallback `?cid=N`.
- description lives in the FIRST `region[aria-label^="Informazioni"]` — later regions host structured fields whose CTAs ("Ulteriori informazioni sui plus code") can pass content filters.
- Maps now ships TWO regions sharing the same aria-label; restricting to `descRegions[0]` is the defense.
- Italian weekday labels use `ì` (U+00EC); regex uses non-word-boundary lookaheads `(?:[,\s:]|$)` because JS `\b` does not treat accented chars as word characters.

## Recent fixes referenced
- **R10** (TIER A) — per-strategy hit telemetry (decay early warning).
- **R16** (TIER B) — per-strategy circuit-breaker (dead-class CPU savings).
- **R17** (2026-05-05) — plausibility validators (rating/integer/category).
- **BUG-1 / RATING-LOCALE-1** (2026-07-07) — added `validate:'rating'` to the three previously-unvalidated rating strategies (aria `stars?`/`stelle`, `span[aria-hidden]` content). Fixes Italian comma-decimal ratings being truncated to integers at acquisition (`parseFloat("4,7") === 4`). Normalization lives in `_validateFieldValue('rating')` (single point, applied by all rating strategies).
- **BUG-2 / REVIEWS-COUNT-1** (2026-07-07) — re-anchored the reviews strategies and added `validate:'integer'` to all of them. The whole-card content pattern was un-anchored (`\(?(\d+)\)?` → first bare number) and the aria patterns (`(\d+)\s*…`) could not span thousands separators nor match the singular "recensione". Separator removal already lives in `_validateFieldValue('integer')` (single point); the pattern widening to `(\d[\d.,]*)` / mandatory `(...)` just delivers the full grouped number to it. Rating strategies (BUG-1) intentionally untouched. Test: `tests/run-reviews-count-bug2-node.mjs`. Related detail-fetcher half is DF-PARSE-1 (see `content-gmb/detail-fetcher.md`).
- **X1 / ATP-MEDIUM** (2026-07-17) — R16 breaker no longer applies to fields whose absence is a legitimate business state: `breakerExemptFields` (default `['rating','reviews','phone']`, constructor-configurable). The persistent per-DOMObserver instance meant 30 rating-less cards opened all rating strategies and blanked the next 100 cards that HAD a rating (performance concern mutating data — SRP). Exempt fields keep full R10 telemetry; structural fields (title/website/address/category) keep full R16 behaviour. Test: `tests/run-atp-medium-x1-x2-node.mjs`. Doc: `docs/improvements/R16-selector-circuit-breaker.md` (X1 amendment).
- **R-DETAIL** (2026-05-05) — CSV-only deep extraction in `extractDetailFields`.
- **2026-05-05 IT phone regression** — expanded text-pattern stack to match multi-space subscriber splits.

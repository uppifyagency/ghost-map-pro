# ui/animations.js (467 LOC)

> **Role:** UI animation primitives and micro-interactions. Self-installs a global ripple effect on all `.btn` elements and a small CSS keyframe library, then exposes 12+ helpers on `window.GhostMapAnimations` for callers (`sidepanel.js` references `createSparkles`, `confetti`, and `smartTips`). All primitives use the modern Web Animations API (`element.animate(...)`) or `requestAnimationFrame`; no jQuery, no Anime.js.

> **Bug-fix scars:** BUG-Bulk-Falsy-Defaults codemod (`||` → `??` for numeric defaults), UI-9 (rate-limit + stack-limit on `confetti()`), BLOCK-10 / MED-20 (SmartTips dead-code culled to a no-op stub).

---

## Module-level

### Imports
None (classic script).

### Constants (module-private)
- `_CONFETTI_DEBOUNCE_MS = 250` (line 135) — collapse rapid confetti calls.
- `_CONFETTI_MAX_CONCURRENT = 2` (line 136) — hard cap on simultaneous on-screen particle containers.

### Module-level state
- `let _lastConfettiAt = 0` (line 137) — timestamp of last call (debounce gate).
- `let _activeConfettiContainers = 0` (line 138) — current live container count.

Both are reset implicitly: `_lastConfettiAt` advances on every accepted call; `_activeConfettiContainers` decrements in the 3s cleanup timeout.

---

## Animation primitives

### `class AnimatedCounter` — line 9
- Smoothly animates a number element from its current value to a target.
- `constructor(element, options)`:
  - `options.duration ?? 800` (BUG-Bulk-Falsy-Defaults: `??` not `||`, so `duration: 0` for instant animation is respected — line 17–20).
  - `options.easing ?? 'easeOutExpo'` (one of the 4 in `AnimatedCounter.easings`).
  - `options.suffix ?? ''`, `options.decimals ?? 0`.
- Static `easings` (lines 24–29): `linear`, `easeOutExpo`, `easeOutQuart`, `easeOutCubic`.
- `animateTo(targetValue)` (line 31):
  - Uses `requestAnimationFrame` chained recursion (lines 36–55).
  - Updates `element.textContent` each frame.
  - **No timer to clean up** — `rAF` auto-stops when `progress === 1`.

### `initRippleEffect()` — line 62
- Injects a `<style>` with `.btn { position: relative; overflow: hidden }` + a `.ripple` class + a `@keyframes ripple` rule.
- Installs a **document-level** `click` listener (line 80) that walks up to the nearest `.btn`, computes the click position, appends a `<span class="ripple">` particle sized to the larger button dimension, and removes it after 600ms via `setTimeout`.
- **Side effects:** the document-level listener stays for the page lifetime. **No teardown** — acceptable for a long-lived sidepanel.
- **Cleanup:** the ripple span uses `setTimeout(() => ripple.remove(), 600)` (line 94). One timer per click. **No leak** under normal use; on a manic click spree, up to (clicks-in-600ms) timers exist concurrently then drain.

### `createSkeleton(width, height)` — line 101
- Returns a `<div class="skeleton">` with a shimmer gradient. Caller appends it. No timers.

### `confetti(options)` — line 140
- **Rate-limited** (250ms debounce) AND **stack-limited** (max 2 concurrent containers). UI-9 fix — pre-fix every call appended a new full-viewport `pos:fixed z-index:9999` container with 50 particles + a 3000ms cleanup timer; rapid SW `stats_update` broadcasts could pile up containers.
- Creates `particleCount` (default 50) `<div>` particles in a single container, each with a Web Animations `element.animate(...)` keyframe set (lines 185–191) and random color, size, position, rotation.
- **Cleanup:** single `setTimeout(..., 3000)` removes the container and decrements `_activeConfettiContainers` (lines 198–201). One timer per accepted call.

### `createSparkles(container, count = 6)` — line 212
- Distributes `count` `.hero-sparkle` divs in a circular pattern around the container center, each with a 50ms-stepped animation delay.
- Uses `requestAnimationFrame` once (line 235) to add the `.animate` class on the next frame (avoids first-frame flicker).
- **Cleanup:** `setTimeout(() => sparkle.remove(), 1000)` per sparkle (line 240). For `count=6`, that's 6 timers; cleared by execution after 1s. **No leak.**

### `smartTips` + `class SmartTips` — lines 252, 260
- **DEAD CODE STUB** (BLOCK-10 MED-20). The original `SmartTips` system was disabled (had `return;` at top of `show()`) and the entire class body was removed. Both `smartTips` (object with no-op methods) and `SmartTips` (class with no-op methods) are kept as **placeholders** for backward compatibility with any code referencing them — `sidepanel.js:990–991` still reads `window.GhostMapAnimations.smartTips`.
- **Effective behavior:** every method returns undefined. No DOM, no timers, no state. Safe to leave; future removal requires also stripping the `smartTips` access in `sidepanel.js`.

### `pulseElement(element, duration = 600)` — line 272
- Single Web Animations `element.animate(...)` call. Three keyframes: scale + box-shadow ripple. No timer.

### `slideIn(element, direction, duration)` / `slideOut(element, direction, duration)` — lines 286, 304
- Four directions: `up`, `down`, `left`, `right`. Easing on slide-in: `cubic-bezier(0.34, 1.56, 0.64, 1)` (subtle bounce). On slide-out: `ease-in`.
- `slideOut` returns `animation.finished` — a `Promise` callers can `await` for chained close+remove.

### `animateProgressBar(element, fromPercent, toPercent, duration = 500)` — line 325
- Single Web Animations call, `fill: 'forwards'` to retain the end state.

### `formatNumber(num)` — line 339
- `1.2M`/`3.4K`/`123` formatter.

### `formatDuration(seconds)` — line 345
- `Xs`/`Ym Zs`/`Xh Ym` formatter.

### `typewriter(element, text, speed = 50)` — line 354
- Uses `setInterval` (line 359). **Cleared with `clearInterval`** when text is exhausted (line 364). Returns a Promise that resolves on completion.
- **No leak** if `text` is finite. If the caller swaps the element while typing, the interval keeps writing to the orphan element until done — minor inefficiency, not a leak.

### `setLoadingState(element, isLoading, options)` — line 374
- Stores `element.innerHTML` in `element.dataset.originalContent`, replaces it with an inline `<svg class="spin">` + text. **Restores** on `isLoading=false`. The CSS class `.spin` is defined in `initAnimations` (line 411).
- **Uses `innerHTML`** with a templated SVG. The `text` and `spinnerSize` come from caller-supplied `options` — see CSP audit below.

### `initAnimations()` — line 398
- Injects a `<style>` with `@keyframes shimmer`, `@keyframes spin`, `.spin`, `.fade-in`, `@keyframes fadeIn`, `.scale-in`, `@keyframes scaleIn`.
- Calls `initRippleEffect()`.
- Logs `[Animations] Initialized`.

### Auto-init (lines 442–446)
Runs `initAnimations()` on `DOMContentLoaded` or immediately if DOM already parsed.

---

## Public API — `window.GhostMapAnimations` (lines 451–466)

| Export | Type |
|---|---|
| `AnimatedCounter` | class |
| `confetti` | function |
| `createSparkles` | function |
| `smartTips` | object (no-op stub) |
| `SmartTips` | class (no-op stub) |
| `pulseElement` | function |
| `slideIn` | function |
| `slideOut` | function |
| `animateProgressBar` | function |
| `formatNumber` | function |
| `formatDuration` | function |
| `typewriter` | function |
| `setLoadingState` | function |
| `createSkeleton` | function |

`initRippleEffect` and `initAnimations` are **not** exported — they self-install.

---

## DOM API usage

- **`requestAnimationFrame`** — used in `AnimatedCounter.animateTo` (lines 51, 55) and `createSparkles` (line 235).
- **Web Animations API (`element.animate(...)`)** — used in `confetti` (line 185), `pulseElement` (line 273), `slideIn`/`slideOut` (lines 294, 312), `animateProgressBar` (line 326). Modern, GPU-accelerated, auto-cleanup.
- **CSS keyframes** — defined in `initRippleEffect` (`@keyframes ripple`) and `initAnimations` (`shimmer`, `spin`, `fadeIn`, `scaleIn`). Injected via `style.textContent = '...'` then `head.appendChild(style)`.
- **`setInterval` / `clearInterval`** — `typewriter` only (lines 359, 364). Properly cleared.
- **`setTimeout`** — used for animation cleanups: ripple (line 94, 600ms), confetti (line 198, 3000ms), sparkles (line 240, 1000ms). All scheduled-then-fired, none stored for cancellation — acceptable because they always fire.

---

## Leak risks

| Primitive | Timer/Listener | Lifecycle | Risk |
|---|---|---|---|
| `initRippleEffect` document `click` listener | permanent | sidepanel lifetime | **None** (intentional global) |
| Ripple `<span>` `setTimeout(600)` | one per click | self-fires | **None** |
| `confetti` `setTimeout(3000)` | one per accepted call | self-fires | **None** post UI-9 (capped at 2 concurrent) |
| `createSparkles` `setTimeout(1000)` | one per sparkle (≤count) | self-fires | **None** |
| `typewriter` `setInterval` | one per call | `clearInterval` at end | **None** |
| `AnimatedCounter` `rAF` chain | self-stops at `progress===1` | auto | **None** |
| Web Animations | auto-detached | auto | **None** |

**Verdict:** no leaks identified. The UI-9 fix removed the only known pile-up vector.

---

## CSP compliance audit

- `style.textContent = '...'` (lines 64, 401) — injecting CSS, not script. **Safe.** CSP's `style-src` is permissive enough by default to allow inline `<style>` elements.
- `setLoadingState` uses `element.innerHTML = \`<svg ...>${text}\`` (line 380) with `text` from `options.text` (default `'Loading...'`). **If the caller passes untrusted text, this is an XSS vector.** Audit shows all callers pass static strings (e.g. `'Starting...'`, `'Exporting...'`). **Currently safe**, but the helper has no defensive escape — a comment block + `textContent` rewrite would harden it.
- No inline `onclick`, no `eval`, no `Function()`.
- **Mostly clean** — flag `setLoadingState` as a minor smell.

---

## Dead code / unused exports

- **`smartTips` (line 252) and `SmartTips` class (line 260)** — explicitly documented stubs. Per BLOCK-10 MED-20 comment, the original SmartTips system was culled but the export is kept to avoid breaking `sidepanel.js:990–991`. **Candidate for full removal** in a future cleanup pass that also removes the consumer.
- All other primitives have at least one consumer in `sidepanel.js` or `area-search-modal.js`.

---

## Risks

- The document-level click listener installed by `initRippleEffect` (line 80) attaches to **every** click, walks the DOM upward, and runs `getBoundingClientRect()` + creates a DOM node on every `.btn` click. Cost is negligible per click but is non-zero for rapid keyboard-driven UIs. **No action needed.**
- `confetti` particles use `element.animate(...)` with no `keep` policy — they animate to opacity 0 but stay in the DOM until the container's 3s timeout removes the whole container. Pixels-per-frame cost during the 1.5–2.5s animation window is fine for ≤50 particles.

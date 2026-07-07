/**
 * BUG-1 (RATING-LOCALE-1) — node smoke runner.
 * Run: node tests/run-rating-locale-bug1-node.mjs
 *
 * ROOT CAUSE (confirmed 2026-07-07):
 *   The rating strategies in lib/SelectorEngine.js:137-139 (aria-label
 *   "stars"/"stelle" patterns and the span[aria-hidden] content pattern)
 *   had NO `validate` hook. On Maps in Italian the raw capture is "4,7"
 *   (comma decimal). Because these unvalidated strategies rank ABOVE the
 *   validated selector strategies (span.ceNzKf / .MW4etd, lines 141-142)
 *   they WIN by order and return the raw comma string. Downstream in
 *   content/gmb/observer.js:1144 `parseFloat("4,7")` === 4 → the rating is
 *   stored as an INTEGER. The truncation happens at ACQUISITION, not in CSV.
 *
 * SEMANTICS UNDER TEST (desired, post-fix):
 *   - IT "4,7" (comma)  → acquired as 4.7 (float), NOT 4.
 *   - US "4.7" (dot)    → stays 4.7 (regression guard).
 *   - "5" (integer)     → 5.
 *   - Out-of-range / non-rating captures by a higher-priority strategy are
 *     REJECTED by the validator so a lower-priority VALID strategy can win
 *     (defends against "wrong strategy wins purely by order").
 *   - No rating present  → null (observer then falls back to state rating).
 *
 * This runner exercises BOTH levels:
 *   (1) SelectorEngine.extractAll(container).rating — the extraction seam.
 *   (2) The exact observer.js:1144 mapping expression fed with the REAL
 *       engine output (not a hand-copied value) — the acquisition seam.
 *
 * LAST-SYNCED: 2026-07-07 with lib/SelectorEngine.js rating strategies
 *              (135-143) and content/gmb/observer.js:1144.
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

// ─── Mirror of the observer.js:1144 acquisition mapping ────────────────────
// LAST-SYNCED: content/gmb/observer.js:1144
//   rating: extractedData.rating ? parseFloat(extractedData.rating) : stateRating
function observerMapRating(extractedRating, stateRating = null) {
    return extractedRating ? parseFloat(extractedRating) : stateRating;
}

// ─── Minimal DOM stubs (same spirit as tests/run-r16-node.mjs) ─────────────
function makeTextEl(text) {
    return {
        get textContent() { return text; },
        get innerText() { return text; },
        getAttribute: () => null,
        hasAttribute: () => false,
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

/**
 * Build a Maps-list-card-like container.
 *  - ariaLabel     → the container's own aria-label (rating strat 1/2 read this)
 *  - contextEls    → map of context-selector → [elements] (rating strat 3)
 *  - selectorMap   → map of selector → element (rating strat 4/5)
 */
function makeContainer({ ariaLabel = null, contextEls = {}, selectorMap = {} } = {}) {
    return {
        getAttribute: (n) => (n === 'aria-label' ? ariaLabel : null),
        hasAttribute: (n) => (n === 'aria-label' ? ariaLabel != null : false),
        get textContent() { return ''; },
        get innerText() { return ''; },
        querySelector: (sel) => selectorMap[sel] || null,
        querySelectorAll: (sel) => contextEls[sel] || (selectorMap[sel] ? [selectorMap[sel]] : [])
    };
}

const engine = new SelectorEngine();

console.log('\n🔴 BUG-1 — RATING-LOCALE-1 (comma-decimal truncation)\n');

// ─────────────────────────────────────────────────────────────────────────
// SECTION A — the core bug: Italian comma rating must NOT truncate
// (fails on current code: engine returns "4,7", parseFloat("4,7") === 4)
// ─────────────────────────────────────────────────────────────────────────
console.log('── A: IT comma rating via aria-label "stelle" ──\n');
{
    const c = makeContainer({ ariaLabel: 'Pizzeria Bella · 4,7 stelle · 1.234 recensioni' });
    const r = engine.extractAll(c).rating;
    check('A1 SelectorEngine normalizes "4,7" → "4.7" (not raw comma)', r, '4.7');
    check('A2 observer mapping parseFloat → 4.7 (NOT truncated to 4)',
        observerMapRating(r), 4.7);
}

console.log('\n── A: IT comma rating via span[aria-hidden] content ──\n');
{
    const c = makeContainer({
        contextEls: { 'span[aria-hidden="true"]': [makeTextEl('4,7')] }
    });
    const r = engine.extractAll(c).rating;
    check('A3 content-strategy normalizes "4,7" → "4.7"', r, '4.7');
    check('A4 observer mapping → 4.7', observerMapRating(r), 4.7);
}

// ─────────────────────────────────────────────────────────────────────────
// SECTION B — regression guards: dot form + integers untouched
// ─────────────────────────────────────────────────────────────────────────
console.log('\n── B: US dot form + integer (must stay correct) ──\n');
{
    const c = makeContainer({ ariaLabel: 'Nice Place · 4.7 stars · 1,234 reviews' });
    const r = engine.extractAll(c).rating;
    check('B1 "4.7 stars" stays 4.7', observerMapRating(r), 4.7);
}
{
    const c = makeContainer({ ariaLabel: 'Bar Sport · 5 stelle · 88 recensioni' });
    const r = engine.extractAll(c).rating;
    check('B2 integer "5" → 5', observerMapRating(r), 5);
}

// ─────────────────────────────────────────────────────────────────────────
// SECTION C — validator defends against "wrong strategy wins by order"
// ─────────────────────────────────────────────────────────────────────────
console.log('\n── C: out-of-range higher-priority capture is rejected, valid one wins ──\n');
{
    // aria-label yields an impossible "8,5" (a rating is always 0–5); the
    // real rating lives in the validated span.ceNzKf. Pre-fix: "8,5" wins by
    // order → parseFloat → 8 (garbage). Post-fix: validator rejects 8,5 and
    // the engine falls through to the valid "4,7".
    const c = makeContainer({
        ariaLabel: 'Weird Place · 8,5 stelle',
        selectorMap: { 'span.ceNzKf': makeTextEl('4,7') }
    });
    const r = engine.extractAll(c).rating;
    check('C1 out-of-range aria capture rejected, valid selector wins → "4.7"', r, '4.7');
    check('C2 observer mapping → 4.7 (no 8 garbage)', observerMapRating(r), 4.7);
}

console.log('\n── C: no rating present → null (state fallback path) ──\n');
{
    const c = makeContainer({ ariaLabel: 'Just A Name With No Rating' });
    const r = engine.extractAll(c).rating;
    check('C3 no rating → null', r, null);
    check('C4 observer mapping falls back to stateRating (4.2)',
        observerMapRating(r, 4.2), 4.2);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

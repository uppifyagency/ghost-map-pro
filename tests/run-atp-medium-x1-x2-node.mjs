/**
 * ATP MEDIUM cluster ① — X1 + X2 (data extraction integrity).
 * Run: node tests/run-atp-medium-x1-x2-node.mjs
 *
 * X1 — lib/SelectorEngine.js: the R16 per-strategy circuit breaker conflates
 *   "selector is dead" with "field is legitimately absent on this card".
 *   SelectorEngine is a PERSISTENT instance per DOMObserver (observer.js:72),
 *   so after `breakerThreshold` consecutive cards WITHOUT a rating, the
 *   breaker opens ALL rating strategies and the next `breakerSkipCount`
 *   cards WITH a visible rating extract null. The breaker is a *performance*
 *   concern and must never change *data* (SRP).
 *   CONTRACT: fields whose absence is a legitimate business state
 *   (rating, reviews, phone) are exempt from the breaker. Structural
 *   fields (title, …) keep full R16 behaviour.
 *
 * X2 — content/gmb/detail-fetcher.js:246-249: when no rating tuple is
 *   corroborated by a displayed "<N> recensioni/reviews" string, the code
 *   falls back to ratingTuples[0], which in multi-tuple /preview/place
 *   bodies is often a NEIGHBOUR place's aggregate (related-places carousel).
 *   The neighbour's rating rides enrichmentMerge.js:94 → CSV Rating cell:
 *   a WRONG value on the UI path, worse than a missing one.
 *   CONTRACT: with ≥2 tuples and NO corroboration, emit NEITHER rating NOR
 *   reviewCount. Single-tuple bodies keep the prior fallback (regression
 *   c7/c8 of run-reviews-count-bug2-node.mjs stays green).
 *
 * LAST-SYNCED: 2026-07-17 with lib/SelectorEngine.js extractField/_recordMiss
 *              and content/gmb/detail-fetcher.js rating-tuple selection.
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const { SelectorEngine } = await import('../lib/SelectorEngine.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const DETAIL_FETCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'detail-fetcher.js');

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

// ─── Minimal element stubs (same approach as run-reviews-count-bug2-node.mjs) ──
function stubCard({ aria = null, text = '' } = {}) {
    return {
        getAttribute: (n) => (n === 'aria-label' ? aria : null),
        hasAttribute: (n) => (n === 'aria-label' ? aria != null : false),
        querySelector: () => null,
        querySelectorAll: () => [],
        get textContent() { return text; },
        get innerText() { return text; }
    };
}
const emptyCard = () => stubCard();

// ═══ X1 — breaker must not poison optional-field extraction ═══════════════
console.log('\nX1 — R16 breaker vs legitimately-absent optional fields');
{
    // 3 cards without a rating (legitimate absence), then one WITH a rating.
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 5 });
    for (let i = 0; i < 3; i++) {
        engine.extractField(emptyCard(), engine.strategies.rating, 'rating');
    }
    const r = engine.extractField(stubCard({ aria: '4,7 stelle' }), engine.strategies.rating, 'rating');
    check('x1a rating survives 3 rating-less cards (breaker must not open)', r.value, '4.7');

    const openRating = engine.getCircuitState().filter(s => s.signature.startsWith('rating|') && s.isOpen);
    check('x1b no rating strategy circuit is open', openRating.length, 0);
}
{
    // Same for reviews.
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 5 });
    for (let i = 0; i < 3; i++) {
        engine.extractField(emptyCard(), engine.strategies.reviews, 'reviews');
    }
    const r = engine.extractField(stubCard({ aria: '163 recensioni' }), engine.strategies.reviews, 'reviews');
    check('x1c reviews survives 3 reviews-less cards', r.value, '163');
}
{
    // Same for phone (text_pattern path).
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 5 });
    for (let i = 0; i < 3; i++) {
        engine.extractField(emptyCard(), engine.strategies.phone, 'phone');
    }
    const r = engine.extractField(stubCard({ text: 'Pizzeria Anna · +39 02 5830 6292' }), engine.strategies.phone, 'phone');
    const first = Array.isArray(r.value) ? r.value[0] : r.value;
    check('x1d phone survives 3 phone-less cards', /02\s*5830\s*6292/.test(String(first)), true);
}
{
    // GUARD (must be green before AND after the fix): structural fields keep
    // full R16 breaker behaviour — the exemption must be scoped, not global.
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 5 });
    for (let i = 0; i < 3; i++) {
        engine.extractField(emptyCard(), engine.strategies.title, 'title');
    }
    const aria = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    check('x1e title breaker still opens after threshold (R16 intact)', aria?.isOpen, true);
}

// ═══ X2 — non-corroborated multi-tuple fallback must emit nothing ══════════
console.log('\nX2 — detail-fetcher neighbour-tuple fallback');

// Drive the REAL content/gmb/detail-fetcher.js in a vm (same harness as
// run-reviews-count-bug2-node.mjs) — no hand-copied mirror that could drift.
function runRealDetailFetcher(rawBody) {
    return new Promise((resolve, reject) => {
        const listeners = {};
        const sandbox = {};
        let srcRef = sandbox;
        const mockFetch = () => Promise.resolve({
            status: 200,
            headers: { get: (h) => (/^content-type$/i.test(h) ? 'application/json; charset=UTF-8' : null) },
            text: () => Promise.resolve(rawBody),
        });
        Object.assign(sandbox, {
            window: sandbox, globalThis: sandbox, self: sandbox,
            console, Date, JSON, Object, Array, Set, Map, WeakSet, Math,
            parseInt, parseFloat, Number, String, Boolean, RegExp, Error, Promise, Symbol,
            setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t),
            performance: { now: () => Date.now() },
            AbortController, DOMException, fetch: mockFetch,
            location: { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/x' },
            // S2 FIX (2026-08-18): the request handler now re-checks the
            // feature flag per request — simulate the ENABLED state.
            localStorage: { getItem: (k) => (k === 'gmp.detailFetchEnabled' ? '1' : null), setItem() {} },
        });
        sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
        sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
        sandbox.postMessage = (data, origin) => {
            const evt = { source: srcRef, data, origin };
            (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch { /* ignore */ } });
        };
        const REQ_ID = 'x2-c';
        const hardTimeout = setTimeout(() => reject(new Error('no gmp:detail:response within 8s')), 8000);
        sandbox.addEventListener('message', (e) => {
            if (e && e.data && e.data.type === 'gmp:detail:response' && e.data.id === REQ_ID) {
                clearTimeout(hardTimeout);
                resolve(e.data);
            }
        });
        vm.createContext(sandbox);
        srcRef = vm.runInContext('globalThis', sandbox);
        vm.runInContext(readFileSync(DETAIL_FETCHER_SRC, 'utf8'), sandbox, { filename: 'detail-fetcher.js' });
        sandbox.postMessage({
            type: 'gmp:detail:request', id: REQ_ID,
            payload: { cid: '0x1:0x2', fid: '/g/11xyz', placeId: 'ChIJdummyPlaceId', lat: 45.0, lng: 9.0 },
        }, sandbox.location.origin);
    });
}
const asPreviewBody = (decoy) => ")]}'\n" + decoy;

const neighbourTuple = 'null,null,null,4.9,50';         // carousel neighbour
const subjectTuple = '"€€",null,null,4.3,2442'; // subject, price-banded

{
    // AMBIGUOUS: two tuples, NO displayed review-count text anywhere.
    // Current code picks ratingTuples[0] = NEIGHBOUR (4.9/50). Contract: emit neither.
    // NB: `]` after each tuple — the anchor regex ends in `\b`, which needs a
    // non-word char after the count ('50MID' would NOT match, '50]' does).
    const body = 'HDR' + 'Z'.repeat(500) + neighbourTuple + ']MID' + 'Z'.repeat(500) + subjectTuple + ']';
    const resp = await runRealDetailFetcher(asPreviewBody(body));
    check('x2a ambiguous multi-tuple: rating NOT emitted', resp.fields?.rating ?? null, null);
    check('x2b ambiguous multi-tuple: reviewCount NOT emitted', resp.fields?.reviewCount ?? null, null);
}
{
    // GUARD: corroborated subject still wins (existing BUG-2 fix, must stay green).
    const body = 'HDR' + neighbourTuple + ']MID' + subjectTuple + '] — 2.442 recensioni';
    const resp = await runRealDetailFetcher(asPreviewBody(body));
    check('x2c corroborated: subject rating 4.3', resp.fields?.rating, 4.3);
    check('x2d corroborated: subject reviewCount 2442', resp.fields?.reviewCount, 2442);
}
{
    // AMBIGUOUS CORROBORATION (review finding, 2026-07-17): BOTH the
    // neighbour's and the subject's counts are displayed as text (typical
    // related-places carousel: each card renders its own "N recensioni").
    // A first-corroborated-wins pick would return the NEIGHBOUR with false
    // confidence. Contract: ≥2 DISTINCT corroborated tuples → emit nothing.
    const body = 'HDR' + neighbourTuple + ']MID' + subjectTuple + '] — 50 recensioni … 2.442 recensioni';
    const resp = await runRealDetailFetcher(asPreviewBody(body));
    check('x2g both corroborated (distinct): rating NOT emitted', resp.fields?.rating ?? null, null);
    check('x2h both corroborated (distinct): reviewCount NOT emitted', resp.fields?.reviewCount ?? null, null);
}
{
    // GUARD: the SAME tuple serialized twice (duplicate, not ambiguous) is
    // ONE distinct corroborated aggregate → still emitted.
    const body = 'HDR' + subjectTuple + ']MID' + subjectTuple + '] — 2.442 recensioni';
    const resp = await runRealDetailFetcher(asPreviewBody(body));
    check('x2i duplicate identical corroborated tuple: rating 4.3 kept', resp.fields?.rating, 4.3);
    check('x2j duplicate identical corroborated tuple: reviewCount 2442 kept', resp.fields?.reviewCount, 2442);
}
{
    // GUARD: single-tuple body keeps prior fallback (c7/c8 parity).
    const body = 'HDR' + 'Z'.repeat(2000) + subjectTuple;
    const resp = await runRealDetailFetcher(asPreviewBody(body));
    check('x2e single tuple: rating 4.3 kept', resp.fields?.rating, 4.3);
    check('x2f single tuple: reviewCount 2442 kept', resp.fields?.reviewCount, 2442);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
}
process.exit(failed > 0 ? 1 : 0);

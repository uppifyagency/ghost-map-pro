/**
 * BUG-2 (REVIEWS-COUNT-1 / DF-PARSE-1) — node smoke runner.
 * Run: node tests/run-reviews-count-bug2-node.mjs
 *
 * ROOT CAUSE — THREE independent mechanisms, all confirmed by probe:
 *
 *   (a) lib/SelectorEngine.js reviews content strategy `\(?(\d+)\)?` runs on
 *       the ENTIRE card textContent with parens OPTIONAL, so it captures the
 *       FIRST number anywhere on the card:
 *         "88TRE Pub"            → 88   (should be null)
 *         "88TRE Pub 4,6 (163)"  → 88   (should be 163)
 *         "Art Café 4,6 (163)"   → 4    (should be 163)  ← the rating==reviews
 *                                                            Verona run artefact
 *
 *   (b) lib/SelectorEngine.js aria strategies `(\d+)\s*reviews?` /
 *       `(\d+)\s*recensioni` cannot span the thousands separator (IT ".", US
 *       ",") because `\d+` stops at the separator, AND they carry no validator:
 *         "1.234 recensioni"     → 234   (should be 1234)
 *         "1,234 reviews"        → 234   (should be 1234)
 *         "1 recensione"         → (no match — singular missed)  (should be 1)
 *
 *   (c) content/gmb/detail-fetcher.js reviewCount anchor uses `text.match()`
 *       (FIRST match) of `null,null,null,<rating>,<reviewCount>` over the WHOLE
 *       body. A /preview/place response can embed a neighbour-place tuple of the
 *       same shape earlier in the body, so the subject's reviewCount (and the
 *       rating that rides on the same tuple) is reported as the NEIGHBOUR's.
 *
 * DESIRED SEMANTICS (post-fix):
 *   "1.234 recensioni" → 1234   |   "1,234 reviews" → 1234   |   "(163)" → 163
 *   "88TRE Pub Café 4,6 (163)" → 163 (NOT 88, NOT 4)   |   no reviews → null
 *   "1 recensione" (singular) → 1   |   final record value is a NUMBER (F8).
 *
 * The separator removal lives in `_validateFieldValue('integer')` (the single,
 * shared normalization point — same design as BUG-1's `'rating'` validator);
 * the strategy patterns are widened to `(\d[\d.,]*)` / anchored to `(...)` so
 * the FULL grouped number reaches the validator instead of a truncated tail.
 *
 * LAST-SYNCED: 2026-07-07 with lib/SelectorEngine.js reviews strategies
 *              (152-158), _validateFieldValue('integer') (368-375), and
 *              content/gmb/detail-fetcher.js reviewCount anchor (~217).
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const { SelectorEngine } = await import('../lib/SelectorEngine.js');

const __dirname = dirname(fileURLToPath(import.meta.url));
const DETAIL_FETCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'detail-fetcher.js');

// ─── Drive the REAL content/gmb/detail-fetcher.js (residuo #2.2) ─────────────
// The detail-fetcher runs in the MAIN world as a CLASSIC script (manifest
// `world:MAIN` + <script src> fallback) — it cannot ES-import a shared lib/
// module, and there is no bundler. So instead of a hand-copied MIRROR of its
// reviewCount/rating anchor (which could silently drift from production), we
// load the REAL source verbatim into a Node vm, mock ONLY the network, and
// drive its public message contract — exactly like the high-fidelity replay
// runner (tests/runtime/run-detail-fetcher-replay-node.mjs). If detail-fetcher.js
// changes how it parses rating/reviewCount, THIS exercises the change.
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
        const REQ_ID = 'bug2-c';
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
        // Valid payload shape (isValidDetailPayload): observer.js-style ids.
        sandbox.postMessage({
            type: 'gmp:detail:request', id: REQ_ID,
            payload: { cid: '0x1:0x2', fid: '/g/11xyz', placeId: 'ChIJdummyPlaceId', lat: 45.0, lng: 9.0 },
        }, sandbox.location.origin);
    });
}
// Wrap a decoy body as a valid XSSI /preview/place response so it passes the
// fetcher's content-type + `)]}'` gate and reaches extractFieldsFromBody.
const asPreviewBody = (decoy) => ")]}'\n" + decoy;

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

// ─── Mirror of the observer.js:1145 acquisition mapping ────────────────────
// LAST-SYNCED: content/gmb/observer.js:1145
//   reviews: extractedData.reviews ? parseInt(extractedData.reviews) : stateReviews
function observerMapReviews(extractedReviews, stateReviews = null) {
    return extractedReviews ? parseInt(extractedReviews) : stateReviews;
}

// ─── Minimal DOM stubs ─────────────────────────────────────────────────────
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
 *  - ariaLabel   → container aria-label (reviews aria strategies 1/2 read it)
 *  - text        → container textContent/innerText (content strategy 3 reads it)
 *  - selectorMap → map of selector → element (content strategies 4/5)
 */
function makeContainer({ ariaLabel = null, text = '', selectorMap = {} } = {}) {
    return {
        getAttribute: (n) => (n === 'aria-label' ? ariaLabel : null),
        hasAttribute: (n) => (n === 'aria-label' ? ariaLabel != null : false),
        get textContent() { return text; },
        get innerText() { return text; },
        querySelector: (sel) => selectorMap[sel] || null,
        querySelectorAll: (sel) => (selectorMap[sel] ? [selectorMap[sel]] : [])
    };
}

function reviewsOf(cfg) {
    return new SelectorEngine().extractAll(makeContainer(cfg)).reviews;
}

console.log('\n🔴 BUG-2 — REVIEWS-COUNT-1 + DF-PARSE-1\n');

// ─────────────────────────────────────────────────────────────────────────
// MECHANISM (a) — greedy first-number on whole-card content
// ─────────────────────────────────────────────────────────────────────────
console.log('── (a) content strategy must anchor to "(N)", NOT the first number ──\n');
{
    const r = reviewsOf({ text: '88TRE Pub Café 4,6 (163)' });
    check('a1 "88TRE Pub Café 4,6 (163)" → "163" (NOT 88, NOT 4)', r, '163');
    check('a2 observer mapping → 163 (number)', observerMapReviews(r), 163);
}
{
    const r = reviewsOf({ text: 'Art Café 4,6 (163)' });
    check('a3 "Art Café 4,6 (163)" → "163" (NOT 4 — the rating-shaped trap)', r, '163');
}
{
    const r = reviewsOf({ text: '88TRE Pub' });
    check('a4 "88TRE Pub" (no review count) → null (NOT 88)', r, null);
    check('a5 observer mapping falls back to stateReviews (12)',
        observerMapReviews(r, 12), 12);
}

// ─────────────────────────────────────────────────────────────────────────
// MECHANISM (b) — thousands separator + singular, via aria-label
// ─────────────────────────────────────────────────────────────────────────
console.log('\n── (b) aria strategies must span the thousands separator ──\n');
{
    const r = reviewsOf({ ariaLabel: 'Trattoria · 4,7 stelle · 1.234 recensioni' });
    check('b1 IT "1.234 recensioni" → "1234" (NOT 234)', r, '1234');
    check('b2 observer mapping → 1234 (number)', observerMapReviews(r), 1234);
}
{
    const r = reviewsOf({ ariaLabel: 'Nice Place · 4.7 stars · 1,234 reviews' });
    check('b3 US "1,234 reviews" → "1234" (NOT 234)', r, '1234');
}
{
    const r = reviewsOf({ text: 'Pizzeria (1.234)' });
    check('b4 content "(1.234)" → "1234" (NOT 1)', r, '1234');
}
{
    const r = reviewsOf({ ariaLabel: 'Bar Nuovo · 5,0 stelle · 1 recensione' });
    check('b5 singular "1 recensione" → "1"', r, '1');
    check('b6 observer mapping → 1 (number)', observerMapReviews(r), 1);
}

// ─────────────────────────────────────────────────────────────────────────
// MECHANISM (b') — regression guard for the plain "(163)" happy path
// ─────────────────────────────────────────────────────────────────────────
console.log('\n── (b\') plain "(163)" still works ──\n');
{
    const r = reviewsOf({ text: 'Osteria del Sole (163)' });
    check("b'1 \"(163)\" → \"163\"", r, '163');
    check("b'2 F8 guard: observer result is a NUMBER",
        typeof observerMapReviews(r), 'number');
}

// ─────────────────────────────────────────────────────────────────────────
// MECHANISM (c) — detail-fetcher reviewCount first-match on whole body
// ─────────────────────────────────────────────────────────────────────────
console.log('\n── (c) detail-fetcher reviewCount must NOT be the first-match neighbour ──\n');

// PRE-FIX replica of the production anchor — first-match on the whole body.
// Kept ONLY for the bug-repro assertion below (mirrors Section F of
// run-detail-fields-parser-node.mjs which keeps extractAddressBUGGY). This is a
// FROZEN copy of the OLD (buggy) behaviour, deliberately NOT synced to
// production — it documents what the bug WAS; the FIX assertions below run the
// REAL detail-fetcher.js, not a copy.
function extractRatingAndReviewCountBUGGY(text) {
    const fields = {};
    const m = text.match(/null,null,null,([1-5]\.\d),(\d{1,7})\b/);
    if (m) { fields.rating = parseFloat(m[1]); fields.reviewCount = parseInt(m[2], 10); }
    return fields;
}

// A /preview/place body where a NEIGHBOUR-place aggregate tuple is serialized
// BEFORE the subject's. The subject renders its own aggregate count as the
// display string "2.442 recensioni"; the neighbour's 50 is NOT displayed.
const neighbourTuple = 'null,null,null,4.9,50,[[["Neighbour Bar"]]]';
const subjectDisplay = '"2.442 recensioni",null,"aqs"]';
const subjectTuple = 'null,null,null,4.3,2442,[[[["E:EUR_1_TO_10","1-10 €"]]]]';
const decoyBody = 'HDR' + neighbourTuple + 'X'.repeat(3000) + subjectDisplay + subjectTuple;

{
    // Document the mechanism: the buggy first-match reports the NEIGHBOUR.
    const bug = extractRatingAndReviewCountBUGGY(decoyBody);
    check('c1 PRE-FIX repro: first-match returns neighbour reviewCount 50 (bug)',
        bug.reviewCount, 50);
    check('c2 PRE-FIX repro: first-match also mis-reports rating 4.9 (bug)',
        bug.rating, 4.9);

    // The fix must lock onto the subject's corroborated tuple — asserted against
    // the REAL detail-fetcher.js (loaded in a vm), NOT a mirror.
    const resp = await runRealDetailFetcher(asPreviewBody(decoyBody));
    check('c3 REAL fetcher ok (200 + XSSI parsed)', resp.ok, true);
    check('c4 FIX: reviewCount = subject 2442 (NOT neighbour 50)', resp.fields?.reviewCount, 2442);
    check('c5 FIX: rating rides along = subject 4.3 (NOT 4.9)', resp.fields?.rating, 4.3);
    check('c6 FIX: reviewCount is a NUMBER', typeof resp.fields?.reviewCount, 'number');
}
{
    // Regression: single-place body (no neighbour, no display corroboration)
    // must still resolve via the first (only) tuple — unchanged behaviour.
    const singleBody = 'HDR' + 'Z'.repeat(2000) + subjectTuple;
    const resp = await runRealDetailFetcher(asPreviewBody(singleBody));
    check('c7 single-tuple body still extracts reviewCount 2442', resp.fields?.reviewCount, 2442);
    check('c8 single-tuple body still extracts rating 4.3', resp.fields?.rating, 4.3);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

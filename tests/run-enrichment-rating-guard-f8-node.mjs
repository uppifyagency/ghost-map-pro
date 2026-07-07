/**
 * F8 — asymmetric type-guard on `rating` in the enrichment merge patch.
 *
 * MECHANISM (confirmed by two independent adversarial reviews):
 *   lib/enrichmentMerge.js filled `rating` via
 *     if ((cur.rating == null || cur.rating === '') && f.rating != null) patch.rating = f.rating;
 *   i.e. WITHOUT the `typeof === 'number' && Number.isFinite` guard that the
 *   sibling `reviewCount` branch (and the EXP-01 lat/lng branches) carry.
 *   The detail-fetcher's MAIN-world postMessage bridge is page-forgeable, and
 *   `rating` lands UNESCAPED in the CSV "Rating" cell (background/data-exporter.js
 *   ~460: `b.rating || ''`, no escapeCsv). Today the detail-fetcher always emits
 *   a parseFloat number, so it is latent — but a legacy/forged STRING rating
 *   (e.g. "4,4" with an Italian decimal comma) would flow unescaped into the CSV
 *   and column-shift the row: "4,4" splits the cell, so Reviews spills into
 *   Address and every column after shifts left. That is exactly the F8 scenario.
 *
 * FIX (defense-in-depth, symmetric with reviewCount): accept `f.rating` only when
 *   it is a finite number in the rating domain 0–5 (BUG-1 acquisition validator
 *   uses the same 0–5 range; the coord/reviewCount branches likewise range-check).
 *
 * RED (pre-fix):  the string "4,4" is accepted into the patch → the first case
 *                 fails, proving the vector is live.
 * GREEN (post-fix): only finite numbers in 0–5 fill the hole; strings, NaN,
 *                   Infinity, and out-of-range numbers are all rejected.
 *
 * Run: node tests/run-enrichment-rating-guard-f8-node.mjs
 */
import { computeEnrichmentPatch } from '../lib/enrichmentMerge.js';

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

const EMPTY = { title: 'Bar Roma' }; // no rating key → hole

console.log('\n=== F8: string rating rejected (CSV column-shift vector) ===');
const p1 = computeEnrichmentPatch(EMPTY, { rating: '4,4' });
ok('rating "4,4" (Italian comma string) is NOT put in the patch', !('rating' in p1));
const p2 = computeEnrichmentPatch(EMPTY, { rating: '4.7' });
ok('rating "4.7" (plain numeric string) is NOT put in the patch', !('rating' in p2));

console.log('\n=== F8: valid numeric rating still fills the hole (zero regression) ===');
const p3 = computeEnrichmentPatch(EMPTY, { rating: 4.7 });
ok('rating 4.7 (finite number) fills the hole', p3.rating === 4.7);
const p4 = computeEnrichmentPatch({ title: 'X', rating: '' }, { rating: 4.2 });
ok('empty-string current rating is a hole → number 4.2 fills it', p4.rating === 4.2);
const p5 = computeEnrichmentPatch(EMPTY, { rating: 0 });
ok('rating 0 (finite, in-range 0–5) fills the hole', p5.rating === 0);
const p6 = computeEnrichmentPatch(EMPTY, { rating: 5 });
ok('rating 5 (upper bound) fills the hole', p6.rating === 5);

console.log('\n=== F8: NaN / Infinity rejected ===');
ok('rating NaN rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: NaN })));
ok('rating Infinity rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: Infinity })));
ok('rating -Infinity rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: -Infinity })));

console.log('\n=== F8: out-of-range numbers rejected (0–5 range check, coherent with BUG-1) ===');
ok('rating 99 (above 5) rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: 99 })));
ok('rating -1 (below 0) rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: -1 })));
ok('rating 5.1 (just above 5) rejected', !('rating' in computeEnrichmentPatch(EMPTY, { rating: 5.1 })));

console.log('\n=== F8: populated rating is never overwritten (BUG-1 hole-fill preserved) ===');
const p7 = computeEnrichmentPatch({ title: 'X', rating: 4.5 }, { rating: 3.0 });
ok('populated numeric rating not overwritten by a valid incoming number', !('rating' in p7));
const p8 = computeEnrichmentPatch({ title: 'X', rating: 4.5 }, { rating: '4,4' });
ok('populated rating not overwritten by a forged string either', !('rating' in p8));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

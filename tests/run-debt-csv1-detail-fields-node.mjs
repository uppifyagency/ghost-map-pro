/**
 * DEBT-CSV-1 regression — detail-fetcher reviewCount / hoursRaw /
 * hoursDaysFound wired end-to-end (decision: WIRE, 2026-06-11).
 *
 * Pre-fix data flow (FINDINGS.md Appendix D):
 *   content/gmb/detail-fetcher.js extracted reviewCount (:220), hoursRaw
 *   (:275) and hoursDaysFound (:276-278), but the ISOLATED-world forwarder
 *   `_maybeFireDetailFetch` (content/gmb/observer.js — NOT _tryEnrichDetail,
 *   which is the R-DETAIL panel path) rebuilt `fields` with a
 *   whitelist of only {phone, website, address, rating, latitude, longitude}
 *   — the three fields died at boundary 1. Downstream, the v9.12 hole-filling
 *   merge in _doEnrichmentMerge (background/index.js) and the
 *   hoursFound/hoursMissing telemetry counters were UNREACHABLE dead code,
 *   and the CSV never saw the values.
 *
 * Fix (wire, not remove — merge + telemetry + export consumers all existed):
 *   1. observer.js `_tryEnrichDetail` forwards the 3 fields (guards mirror
 *      the merge's own: != null for the numerics, truthy for hoursRaw).
 *   2. CSV surfacing — ROLLED BACK (2026-06-11, sera). The first real
 *      export (Verona run) proved the detail-fetcher values are NOT yet
 *      user-grade: hoursRaw is a raw 1000-char JSPB slice (PROVISIONAL
 *      telemetry input), and the rating/reviewCount anchor regex
 *      mis-parses (review counts equal to digits in the business NAME:
 *      88TRE→88, Pub 900→900). CSV cells are back to b.openingHours/'',
 *      b.reviews/'' — the fields still reach DB + JSON export, and the
 *      fallbacks may return once the parser is validated (DF-PARSE-1).
 *      hoursDaysFound stays DB/telemetry-only.
 *
 * Scope:
 *   • Static: observer.js forwards the 3 fields inside _maybeFireDetailFetch;
 *     index.js merge block still consumes them (hole-filling guards intact,
 *     plus the EXP-01-style type guards added on the numerics — the
 *     postMessage bridge is page-forgeable and reviewCount lands unescaped
 *     in the CSV Reviews cell).
 *   • REAL module behavior: background/data-exporter.js generateCSV —
 *     fallback semantics for Reviews / Opening Hours cells.
 *   • Static: lib/ExportAPI.js Reviews fallback.
 *
 * Run: node tests/run-debt-csv1-detail-fields-node.mjs
 *
 * LAST-SYNCED: 2026-06-11 with observer.js _maybeFireDetailFetch (~:540),
 *   background/index.js _doEnrichmentMerge (~:1632), data-exporter.js
 *   generateCSV rows (~:360), ExportAPI.js exportAsCSV (~:643).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { generateCSV } from '../background/data-exporter.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── STATIC: observer.js forwards the 3 fields ────────────────────────────
console.log('\n━━━ Static: observer.js _maybeFireDetailFetch forwarding ━━━');
const obsSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');

// Locate the forwarding block: from the phone forward to the sendMessage.
const fwdBlock = obsSrc.match(
    /if \(result\.fields\.phone\)[\s\S]*?action: 'business_enrichment'/
);
checkTrue('forwarding block located', !!fwdBlock);
if (fwdBlock) {
    const blk = fwdBlock[0];
    checkTrue('forwards reviewCount with != null guard (0 reviews is a value)',
        /if \(result\.fields\.reviewCount != null\) fields\.reviewCount = result\.fields\.reviewCount;/.test(blk));
    checkTrue('forwards hoursRaw (truthy guard, mirrors merge)',
        /if \(result\.fields\.hoursRaw\) fields\.hoursRaw = result\.fields\.hoursRaw;/.test(blk));
    checkTrue('forwards hoursDaysFound with != null guard (0 days is a value)',
        /if \(result\.fields\.hoursDaysFound != null\) fields\.hoursDaysFound = result\.fields\.hoursDaysFound;/.test(blk));
    checkTrue('original 4-field whitelist untouched',
        /fields\.phone/.test(blk) && /fields\.website/.test(blk)
        && /fields\.address/.test(blk) && /fields\.rating/.test(blk));
    checkTrue('EXP-01 coords forwarding untouched',
        /fields\.latitude = ids\.lat/.test(blk) && /fields\.longitude = ids\.lng/.test(blk));
}

// Detail-fetcher still produces the 3 fields (the upstream source).
const dfSrc = readFileSync(resolve(root, 'content/gmb/detail-fetcher.js'), 'utf8');
checkTrue('detail-fetcher still extracts reviewCount', /fields\.reviewCount = parseInt\(/.test(dfSrc));
checkTrue('detail-fetcher still extracts hoursRaw', /fields\.hoursRaw = text\.slice\(/.test(dfSrc));
checkTrue('detail-fetcher still extracts hoursDaysFound', /fields\.hoursDaysFound = /.test(dfSrc));

// ─── STATIC: merge policy (moved to lib/enrichmentMerge.js, BUG-4 inverse) ─
// BUG-4 inverse (2026-07-07): the per-field merge moved out of the inline
// `merged.* = f.*` block in _doEnrichmentMerge into the pure, importable
// `computeEnrichmentPatch(current, fields)` — applied ATOMICALLY inside
// db.updateExistingBusiness so it can't regress concurrent email-scraper writes.
// The hole-filling guards + numeric type-guards live there now (naming: cur/patch).
console.log('\n━━━ Static: lib/enrichmentMerge.js computeEnrichmentPatch consumers ━━━');
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const emSrc = readFileSync(resolve(root, 'lib/enrichmentMerge.js'), 'utf8');
checkTrue('index.js _doEnrichmentMerge delegates to computeEnrichmentPatch via updateExistingBusiness (atomic)',
    /updateExistingBusiness\(\s*[\s\S]*computeEnrichmentPatch\(current, f\)/.test(idxSrc));
checkTrue('merge consumes f.reviewCount (hole-filling guard intact)',
    /\(cur\.reviewCount == null \|\| cur\.reviewCount === ''\) && f\.reviewCount != null/.test(emSrc));
checkTrue('merge consumes f.hoursRaw (hole-filling guard intact)',
    /if \(!cur\.hoursRaw && f\.hoursRaw\) patch\.hoursRaw = f\.hoursRaw;/.test(emSrc));
checkTrue('merge consumes f.hoursDaysFound (hole-filling guard intact)',
    /cur\.hoursDaysFound == null && f\.hoursDaysFound != null/.test(emSrc));
checkTrue('hours telemetry still keyed on f.hoursRaw (stays in index.js _doEnrichmentMerge)',
    /if \(f\.hoursRaw\) \{[\s\S]{0,200}hoursDaysFoundSum/.test(idxSrc));
// Adversarial-review hardening: the bridge is page-forgeable and reviewCount
// lands UNESCAPED in the CSV Reviews cell — the merge must type-validate the
// numerics (EXP-01 standard, same trust boundary as lat/lng above it).
checkTrue('merge type-guards f.reviewCount (number, finite, >= 0 — formula-injection hardening)',
    // BR-3 (ATP 2026-07-17): the inline numeric guard moved to the shared
    // predicate isPlausibleReviewCount (lib/rangeGuards.js) — same semantics,
    // pinned behaviourally by tests/run-atp-medium-as1-as2-br2-br3-node.mjs.
    /isPlausibleReviewCount\(f\.reviewCount\)/.test(emSrc)
    || /typeof f\.reviewCount === 'number' && Number\.isFinite\(f\.reviewCount\) && f\.reviewCount >= 0/.test(emSrc));
checkTrue('merge type-guards f.hoursDaysFound (number, finite)',
    /typeof f\.hoursDaysFound === 'number' && Number\.isFinite\(f\.hoursDaysFound\)/.test(emSrc));

// ─── REAL: generateCSV — rollback semantics pinned ────────────────────────
console.log('\n━━━ Real module: generateCSV (fallbacks ROLLED BACK) ━━━');

const base = {
    category: '', phone: '', website: '', email: '', address: '', social: {},
};
const detailOnly = {            // card gave nothing; detail-fetch back-filled
    ...base, title: 'DetailOnly', googleMapsUrl: 'https://maps.google.com/?cid=1',
    reviewCount: 321, hoursRaw: 'lunedi 09-18; martedi 09-18',
};
const cardWins = {              // card-extracted values must NOT be overridden
    ...base, title: 'CardWins', googleMapsUrl: 'https://maps.google.com/?cid=2',
    reviews: 55, reviewCount: 999, openingHours: 'Mon 9-18', hoursRaw: 'SHOULD_NOT_APPEAR',
};
const zeroReviews = {           // card-extracted 0 keeps historical 0 → '' cell
    ...base, title: 'ZeroReviews', googleMapsUrl: 'https://maps.google.com/?cid=3',
    reviews: 0, reviewCount: 777,
};
const neither = {               // no source at all → empty cells
    ...base, title: 'Neither', googleMapsUrl: 'https://maps.google.com/?cid=4',
};

const csv = generateCSV([detailOnly, cardWins, zeroReviews, neither]);
const lines = csv.split('\n');
const header = lines[0].split(',');
const reviewsIdx = header.indexOf('Reviews');
const hoursIdx = header.indexOf('Opening Hours');
checkTrue('Reviews and Opening Hours columns exist (no schema change)',
    reviewsIdx !== -1 && hoursIdx !== -1);
// BUG-8 (2026-07-07): 53 → 54 after the "Partita IVA (Raw/Unvalidated)" column.
// W2 (gosom-hardening 2026-07-22): 54 → 57 after the three appended columns
// (Order Online URL / Order Online Source / Credit Cards). This test's concern is
// unchanged: DEBT-CSV-1 added NO near-duplicate hours/reviews columns — the
// Reviews/Opening Hours schema is intact (asserted above); only the unrelated
// append-only additions moved the total to 57.
check('column count = 57 (BUG-8 raw-P.IVA + W2 order-online/creditCards appended; no DEBT-CSV-1 near-dupes)', header.length, 57);

// Fixtures avoid commas except hoursRaw — locate rows by title; for the
// hours cell (quoted, contains ;) assert on the raw line.
const rowOf = (t) => lines.slice(1).find(l => l.startsWith(t + ','));
const cellsOf = (t) => rowOf(t).split(',');

// ROLLBACK pins: detail-fetcher values must NOT surface in the CSV until
// the parser is validated (DF-PARSE-1) — they remain DB/JSON-only.
check('detail-only row: reviewCount does NOT surface in Reviews (rollback)',
    cellsOf('DetailOnly')[reviewsIdx], '');
checkTrue('detail-only row: hoursRaw does NOT surface in Opening Hours (raw JSPB slice)',
    !rowOf('DetailOnly').includes('lunedi 09-18'));
check('card-wins row: card reviews kept (55, not 999)', cellsOf('CardWins')[reviewsIdx], '55');
checkTrue('card-wins row: card openingHours kept',
    rowOf('CardWins').includes('Mon 9-18') && !rowOf('CardWins').includes('SHOULD_NOT_APPEAR'));
check('zero-reviews row: historical 0 → empty cell, detail 777 NOT surfaced',
    cellsOf('ZeroReviews')[reviewsIdx], '');
check('neither row: Reviews cell empty', cellsOf('Neither')[reviewsIdx], '');
checkTrue('neither row: Opening Hours cell empty', cellsOf('Neither')[hoursIdx] === '');

// ─── STATIC: ExportAPI CSV rollback ───────────────────────────────────────
// S12 UPDATE (2026-08-18): exportAsCSV no longer emits its own Reviews cell —
// it delegates to generateCSV (whose rollback this runner already asserts
// dynamically above). The static pin now checks (a) no reviewCount fallback
// ever reappears in ExportAPI and (b) the delegation is in place, so the
// DEBT-CSV-1 rollback keeps covering the API path structurally.
console.log('\n━━━ Static: lib/ExportAPI.js exportAsCSV Reviews (rollback) ━━━');
const apiSrc = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');
checkTrue('ExportAPI has no reviewCount fallback and delegates CSV to generateCSV',
    !/b\.reviews \?\? b\.reviewCount/.test(apiSrc)
    && /import\s*\{[^}]*generateCSV[^}]*\}\s*from\s*['"]\.\.\/background\/data-exporter\.js['"]/.test(apiSrc));

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

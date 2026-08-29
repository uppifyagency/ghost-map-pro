/**
 * YIELD-01 (2026-08-27) — the per-batch yield fed to the saturation detector.
 * Run: node tests/run-area-search-yield-counter-node.mjs
 *
 * BUG THIS LOCKS OUT, measured on a real run against an empty profile:
 *   Area Search reported `[BATCH SAVE DIRECT] 0 saved, 10 duplicates` on the
 *   FIRST batch against an empty IndexedDB, 19 batches in a row, while
 *   `[BUSINESS] Saved:` fired 132 times and the DB really grew past 76 rows.
 *   Every insert is performed by the per-card `business_found` path; by the
 *   time the batch-save path runs, each row already exists, so `batchStats.saved`
 *   is structurally 0. runTurboV3 fed that 0 straight into the saturation
 *   detector as `newBusinesses`, so `[OPTIMIZER] Low yield batch (0 new)` fired
 *   on every batch and the run self-terminated with "Area saturated" after
 *   MAX_CONSECUTIVE_LOW_YIELD batches, no matter the real yield.
 *
 *   Blast radius: on a province of 133 grid points × 8 keywords (~178 batches)
 *   the run stops after 3, covering under 2% of the grid while the UI claims
 *   completion.
 *
 * SPEC: real DB growth is the yield. `batchStats.saved` is only a degraded
 * fallback for when the count is unavailable, and it must never be preferred
 * over an available count.
 */

import { _batchYield } from '../background/area-search.js';

let passed = 0, failed = 0;
const failures = [];

function check(label, actual, expected) {
    if (actual === expected) { passed++; console.log(`  ok   ${label}`); return; }
    failed++;
    failures.push(`${label}: expected ${expected}, got ${actual}`);
    console.log(`  FAIL ${label}: expected ${expected}, got ${actual}`);
}

console.log('\nYIELD-01: per-batch yield feeding the saturation detector\n');

check('the measured bug: saved=0 while the DB grew by 10 counts as 10',
    _batchYield({ dbCountBefore: 0, dbCountAfter: 10, batchSaved: 0 }), 10);

check('a genuinely saturated batch still reads 0',
    _batchYield({ dbCountBefore: 240, dbCountAfter: 240, batchSaved: 0 }), 0);

check('growth wins over a batchSaved that disagrees',
    _batchYield({ dbCountBefore: 100, dbCountAfter: 118, batchSaved: 3 }), 18);

check('a shrinking count never yields a negative',
    _batchYield({ dbCountBefore: 50, dbCountAfter: 42, batchSaved: 0 }), 0);

check('count unavailable falls back to batchSaved',
    _batchYield({ dbCountBefore: null, dbCountAfter: null, batchSaved: 7 }), 7);

check('a half-available count falls back rather than treating null as zero',
    _batchYield({ dbCountBefore: null, dbCountAfter: 30, batchSaved: 4 }), 4);

check('NaN from a failed count falls back instead of poisoning the counter',
    _batchYield({ dbCountBefore: NaN, dbCountAfter: 30, batchSaved: 5 }), 5);

check('no signal at all reads 0 rather than undefined',
    _batchYield({}), 0);

// ─────────────────────────────────────────────────────────────────────────
// YIELD-01b (2026-08-27): the SAMPLING POINT, not the helper.
//
// The first fix put `_batchYield` in place but sampled `dbCountBefore` at
// step 5 of the batch body ("EXTRACT AND SAVE"), by which point the tabs had
// been created, loaded and scrolled and the content scripts had already
// written every card of the batch through the per-card `business_found`
// path. So before === after, the yield read 0 on a batch that had really
// added ~60 rows, and the run still self-terminated after three batches.
//
// Measured on Bologna: `[OPTIMIZER] Low yield batch (0 new)` three times
// while the DB grew to 189 records, stopping at 18 searches out of 1161.
//
// Every assertion above still passed while that was broken, because they
// exercise the helper and the bug was in where its arguments come from.
// This invariant is about ORDER IN THE SOURCE, so that is what is asserted.
// ─────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../background/area-search.js', import.meta.url), 'utf8');

const sampleAt = src.indexOf('const dbCountBefore = await dbInstance.countBusinesses()');
const tabsAt = src.indexOf('await createTabsWithRecovery(batch)');
const extractAt = src.indexOf('===== 5. EXTRACT AND SAVE BUSINESSES =====');
const loopAt = src.indexOf('while (TURBO_STATE.isRunning && TURBO_STATE.currentBatch < TURBO_STATE.totalBatches)');

check('dbCountBefore is sampled exactly once',
    (src.match(/const dbCountBefore = await dbInstance\.countBusinesses\(\)/g) || []).length, 1);

check('the sample sits inside the batch loop', sampleAt > loopAt, true);

check('THE BUG: the sample happens BEFORE any tab is created',
    sampleAt < tabsAt, true);

check('...and therefore before the extract-and-save step',
    sampleAt < extractAt, true);

check('dbCountAfter is still sampled after the extract step',
    src.indexOf('const dbCountAfter = await dbInstance.countBusinesses()') > extractAt, true);

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); }
// Importing area-search.js leaves MV3 handles armed, so the process never
// drains on its own and a piped stdout would never flush.
process.exit(failed === 0 ? 0 : 1);

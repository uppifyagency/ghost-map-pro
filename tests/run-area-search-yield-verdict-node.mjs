/**
 * EMPTY-CELL-01 (2026-08-27) — a sea cell is not a saturated area.
 * Run: node tests/run-area-search-yield-verdict-node.mjs
 *
 * BUG THIS LOCKS OUT, measured on the Rimini run AFTER the YIELD-01 fix:
 *   the run stopped at 18 searches out of 48 with three consecutive low-yield
 *   batches. Rimini is coastal and the grid is hex-packed over a bounding
 *   circle, so several cells fall in the Adriatic. Those batches surfaced ZERO
 *   cards — that is geography, not an exhausted area — yet they fed the same
 *   `consecutiveLowYield` counter as a genuinely saturated cell and tripped
 *   `_finishReason = 'saturated'`. Ferrara and Ravenna are coastal too.
 *
 * SPEC: `found` (cards surfaced) decides which counter moves.
 *   found > 0, yield >= LOW_YIELD_THRESHOLD  → producing        → reset both
 *   found > 0, yield <  LOW_YIELD_THRESHOLD  → really exhausted → advance lowYield
 *   found === 0                              → empty terrain    → advance empty ONLY
 *
 * Treating empty batches as neutral removes the only bound on a systemically
 * broken run (consent wall, network down, selector rot: every batch reports
 * zero), so MAX_CONSECUTIVE_EMPTY bounds it with a DISTINCT reason. "The area
 * is done" and "the engine is broken" must not share a log line.
 */

import { _yieldVerdict } from '../background/area-search.js';

let passed = 0, failed = 0;
const failures = [];

function check(label, actual, expected) {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; console.log(`  ok   ${label}`); return; }
    failed++;
    failures.push(`${label}: expected ${e}, got ${a}`);
    console.log(`  FAIL ${label}: expected ${e}, got ${a}`);
}

/** Feed a sequence of batches through the verdict, threading the counters. */
function sweep(batches) {
    let low = 0, empty = 0;
    const stops = [];
    for (const b of batches) {
        const v = _yieldVerdict({ found: b.found, newBusinesses: b.new, consecutiveLowYield: low, consecutiveEmpty: empty });
        low = v.consecutiveLowYield;
        empty = v.consecutiveEmpty;
        stops.push(v.stop);
    }
    return { low, empty, stops };
}

const DUP = { found: 10, new: 0 };   // cards surfaced, all duplicates → real saturation
const SEA = { found: 0, new: 0 };    // no cards at all → empty terrain
const GOOD = { found: 12, new: 9 };  // producing

console.log('\nEMPTY-CELL-01: what a finished batch means for early termination\n');

// ── the real saturation signal still works ────────────────────────────────
check('three duplicate-only batches still saturate, on the third',
    sweep([DUP, DUP, DUP]).stops, [null, null, 'saturated']);

check('two duplicate-only batches do not stop yet',
    sweep([DUP, DUP]).stops, [null, null]);

// ── the measured bug ──────────────────────────────────────────────────────
check('THE BUG: three sea cells do NOT report saturation',
    sweep([SEA, SEA, SEA]).stops, [null, null, null]);

check('sea cells leave the low-yield counter untouched at 0',
    sweep([SEA, SEA, SEA]).low, 0);

// ── a sea cell is neutral, not a reset ────────────────────────────────────
check('a sea cell mid-streak neither advances nor resets low-yield: still saturates',
    sweep([DUP, DUP, SEA, DUP]).stops, [null, null, null, 'saturated']);

// ── the bound on a broken engine ──────────────────────────────────────────
check('eight consecutive empty batches stop the run with reason "empty"',
    sweep(Array(8).fill(SEA)).stops.slice(-1), ['empty']);

check('seven empty batches do not stop',
    sweep(Array(7).fill(SEA)).stops.filter(Boolean), []);

check('one productive batch clears the empty streak',
    sweep([...Array(7).fill(SEA), GOOD]).empty, 0);

check('...and the run survives seven more empty cells afterwards',
    sweep([...Array(7).fill(SEA), GOOD, ...Array(7).fill(SEA)]).stops.filter(Boolean), []);

// ── a producing batch resets everything ───────────────────────────────────
check('a producing batch resets both counters',
    sweep([DUP, DUP, GOOD]), { low: 0, empty: 0, stops: [null, null, null] });

check('yield exactly at the threshold counts as producing, not low',
    _yieldVerdict({ found: 5, newBusinesses: 2, consecutiveLowYield: 2, consecutiveEmpty: 0 }),
    { consecutiveLowYield: 0, consecutiveEmpty: 0, stop: null });

check('yield one below the threshold counts as low',
    _yieldVerdict({ found: 5, newBusinesses: 1, consecutiveLowYield: 2, consecutiveEmpty: 0 }),
    { consecutiveLowYield: 3, consecutiveEmpty: 0, stop: 'saturated' });

// ── degraded inputs never poison the counters ─────────────────────────────
check('a missing found count is treated as empty terrain, not as saturation',
    _yieldVerdict({ newBusinesses: 0, consecutiveLowYield: 2, consecutiveEmpty: 0 }),
    { consecutiveLowYield: 2, consecutiveEmpty: 1, stop: null });

check('NaN counters restart from 0 rather than propagating NaN',
    _yieldVerdict({ found: 10, newBusinesses: 0, consecutiveLowYield: NaN, consecutiveEmpty: NaN }),
    { consecutiveLowYield: 1, consecutiveEmpty: 0, stop: null });

check('no arguments at all is an empty batch, and does not stop the run',
    _yieldVerdict(), { consecutiveLowYield: 0, consecutiveEmpty: 1, stop: null });

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); }
// Importing area-search.js leaves MV3 handles armed, so the process never
// drains on its own and a piped stdout would never flush.
process.exit(failed === 0 ? 0 : 1);

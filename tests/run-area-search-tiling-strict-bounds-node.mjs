/**
 * area-search hex-grid tiling — STRICT OUTER BOUNDS regression test.
 *
 * Run: node tests/run-area-search-tiling-strict-bounds-node.mjs
 *
 * Bug context:
 *   The original `generateGrid` (background/area-search.js:3106-3142) filters
 *   tile centers with `px*px + y*y <= radiusKm*radiusKm` — an INNER bound on
 *   the center alone. Because each Google Maps tile covers a ~4 km radius
 *   around its center (GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM), a center
 *   located AT the perimeter (dist == r) produces a tile that extends
 *   r + 4 km from origin — i.e. the tile overflows the user-selected disc.
 *
 * Strict-bounds invariant (the intended contract, restored 2026-05-26):
 *     ∀ center ∈ generateGrid(r, s):  dist(center, origin) + TILE_RADIUS ≤ r
 *
 * Trade-off accepted by product owner: fewer tiles, possible gaps near the
 * perimeter — but NO tile ever extends past the user's disc.
 *
 * Secondary invariant: n_centers ≥ 1. Strict bounds can otherwise produce
 * zero centers when spacing > r − tile_radius; we still need to search SOMETHING.
 *
 * Scope: pure-geometry replica of generateGrid in (px, y) km-space. The
 * lat/lon projection via destPoint() is a coordinate change that does not
 * affect the geometric invariant under test (Euclidean ≈ geodesic within
 * ~10⁻⁶ on 10 km — well below the 1e-6 tolerance we use).
 *
 * LAST-SYNCED: 2026-05-26 with background/area-search.js:3106-3142.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const __dirname = dirname(fileURLToPath(import.meta.url));

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, detail = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

// ─── INLINE: pure-geometry replica of generateGrid ───────────────────────
// Mirrors background/area-search.js:3106-3142 with two changes for testability:
//   (a) skip destPoint() — emit raw (px, y) so we can assert geometry directly
//   (b) skip HumanBehavior.shuffle() — irrelevant to the bound invariant
//
// IMPORTANT: this function MUST mirror the FILTER LOGIC of the production
// generateGrid exactly. If production changes the filter, this replica must
// be updated; otherwise the regression test silently rots.
const GRID_OPTIMIZER = {
    GOOGLE_EFFECTIVE_RADIUS_KM: 4,
    MIN_OPTIMAL_SPACING: 6.9
};

function generateGridReplica(radiusKm, spacingKm) {
    const optimalSpacing = Math.max(spacingKm, GRID_OPTIMIZER.MIN_OPTIMAL_SPACING);
    const rowHeight = optimalSpacing * Math.sqrt(3) / 2;
    const points = [];

    for (let y = -radiusKm; y <= radiusKm; y += rowHeight) {
        const rowIndex = Math.round(y / rowHeight);
        const xOffset = (rowIndex % 2) * (optimalSpacing / 2);

        for (let x = -radiusKm; x <= radiusKm; x += optimalSpacing) {
            const px = x + xOffset;

            // ◀── THIS IS THE LINE UNDER TEST (production area-search.js:3127)
            // Pre-fix:  if (px * px + y * y <= radiusKm * radiusKm)
            // Post-fix: if (sqrt(px²+y²) + tile_radius <= radiusKm)
            if (FILTER(px, y, radiusKm)) {
                points.push({ px, y, dist: Math.sqrt(px * px + y * y) });
            }
        }
    }

    // Production failsafe (post-fix): if no centers, emit origin.
    if (points.length === 0 && FAILSAFE_ENABLED) {
        points.push({ px: 0, y: 0, dist: 0 });
    }

    return { points, optimalSpacing, rowHeight };
}

// FILTER is rebound per-scenario so we can run pre-fix and post-fix variants
// from the same replica. The test invokes scenarios with FILTER set to either
// the original predicate or the strict-bounds predicate.
let FILTER = null;
let FAILSAFE_ENABLED = false;

const PREFIX_FILTER = (px, y, r) => px * px + y * y <= r * r;
const STRICT_FILTER = (px, y, r) => {
    const dist = Math.sqrt(px * px + y * y);
    return dist + GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM <= r;
};

// ─── SCENARIOS — the 4 UI dropdown options ──────────────────────────────
const SCENARIOS = [
    { label: 'Maximum precision (s=5)',  radiusKm: 10, spacingKm: 5  },
    { label: 'Standard (s=8)',           radiusKm: 10, spacingKm: 8  },
    { label: 'Fast (s=12)',              radiusKm: 10, spacingKm: 12 },
    { label: 'Very Fast (s=15)',         radiusKm: 10, spacingKm: 15 },
];
const TILE_RADIUS = GRID_OPTIMIZER.GOOGLE_EFFECTIVE_RADIUS_KM;
const TOL = 1e-6;

// ─── HELPER — run a single scenario and report ───────────────────────────
function runScenario(scenario, mode) {
    const { radiusKm, spacingKm, label } = scenario;
    const { points, optimalSpacing } = generateGridReplica(radiusKm, spacingKm);
    const maxCenter = points.reduce((m, p) => Math.max(m, p.dist), 0);
    const maxEdge = maxCenter + TILE_RADIUS;
    const overflow = Math.max(0, maxEdge - radiusKm);
    return {
        label, mode, radiusKm, spacingKm,
        optimalSpacing: +optimalSpacing.toFixed(3),
        nCenters: points.length,
        dMaxCenter: +maxCenter.toFixed(3),
        dMaxEdge: +maxEdge.toFixed(3),
        overflow: +overflow.toFixed(3),
        passes: maxEdge <= radiusKm + TOL && points.length >= 1
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// MODE A — PRE-FIX (original production filter)
// Used only to PROVE the test is RED before the fix is applied.
// Expected: at least s=5 and s=8 overflow (d_max_edge > 10).
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== MODE A: original production filter (px²+y² ≤ r²) — expected RED ===\n');
FILTER = PREFIX_FILTER;
FAILSAFE_ENABLED = false;
const preFixResults = SCENARIOS.map(s => runScenario(s, 'pre-fix'));
for (const r of preFixResults) {
    console.log(`  ${r.label.padEnd(28)}  s=${r.spacingKm}  spacing=${r.optimalSpacing}  n=${r.nCenters}  d_center=${r.dMaxCenter}  d_edge=${r.dMaxEdge}  Δ=${r.overflow >= 0 ? '+' : ''}${(r.dMaxEdge - r.radiusKm).toFixed(3)}`);
}
const preFixOverflowCount = preFixResults.filter(r => r.dMaxEdge > r.radiusKm + TOL).length;
checkTrue(`pre-fix has ≥2 scenarios with d_edge > r (bug repro)`, preFixOverflowCount >= 2,
    `got ${preFixOverflowCount} overflow scenarios out of ${SCENARIOS.length}`);

// ═══════════════════════════════════════════════════════════════════════════
// MODE B — STRICT-BOUNDS (post-fix) — the contract the production code MUST honour.
//
// After the fix is applied to background/area-search.js:3127, the replica's
// STRICT_FILTER must reproduce the same n_centers and bounds. This is the
// SOURCE OF TRUTH for the regression check.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== MODE B: strict outer bound (√(px²+y²) + tile_radius ≤ r) — expected GREEN ===\n');
FILTER = STRICT_FILTER;
FAILSAFE_ENABLED = true;
const postFixResults = SCENARIOS.map(s => runScenario(s, 'post-fix'));
for (const r of postFixResults) {
    console.log(`  ${r.label.padEnd(28)}  s=${r.spacingKm}  spacing=${r.optimalSpacing}  n=${r.nCenters}  d_center=${r.dMaxCenter}  d_edge=${r.dMaxEdge}  Δ=${(r.dMaxEdge - r.radiusKm).toFixed(3)}`);
}

console.log('\n=== INVARIANT CHECKS (post-fix MUST satisfy all) ===\n');
for (const r of postFixResults) {
    checkTrue(`[${r.label}] no tile overflow: d_max_edge=${r.dMaxEdge} ≤ r=${r.radiusKm}`,
        r.dMaxEdge <= r.radiusKm + TOL,
        `overflow by ${(r.dMaxEdge - r.radiusKm).toFixed(3)} km`);
    checkTrue(`[${r.label}] at least 1 center emitted (n=${r.nCenters})`,
        r.nCenters >= 1);
}

// ═══════════════════════════════════════════════════════════════════════════
// MODE C — PRODUCTION CODE BEHAVIORAL GATE
//
// We extract the actual `if (...)` filter expression from production source,
// reconstruct it as a JS Function, and run the 4 scenarios with it. The
// behavioral outcome (n_centers, d_max_edge per scenario) MUST match MODE B.
//
// This is behavioral (not AST-shape) — any mutation that changes filter
// semantics for at least one scenario flips the gate RED.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== MODE C: production filter — behavioral parity with MODE B ===\n');
const prodSrc = readFileSync(join(__dirname, '..', 'background', 'area-search.js'), 'utf8');
const fnMatch = prodSrc.match(/function generateGrid\([^)]*\) \{([\s\S]*?)\n\}/);
checkTrue('generateGrid function found in production source', fnMatch !== null);

if (fnMatch) {
    const body = fnMatch[1];
    // Find the inner `for (let x ...)` loop's first `if (...)` — that's the filter.
    // Anchor on the loop opener so we don't grab the failsafe `if (points.length...)`.
    const innerLoopMatch = body.match(/for \(let x = -radiusKm[\s\S]*?if \(([^)]+(?:\([^)]*\))?[^)]*)\)\s*\{/);
    checkTrue('filter expression located inside x-loop', innerLoopMatch !== null);

    if (innerLoopMatch) {
        const filterExpr = innerLoopMatch[1].trim();
        console.log(`  filter expression extracted: ${filterExpr}`);

        // Also extract the prelude inside the x-loop: every `const ... = ...;`
        // declaration between `const px = x + xOffset;` and the filter `if`.
        // This captures `dist` and `tileRadius` AS THE PRODUCTION CODE DEFINES
        // THEM — so mutations like `tileRadius = 0` are surfaced.
        const preludeMatch = body.match(/const px = x \+ xOffset;([\s\S]*?)if \(/);
        checkTrue('filter prelude (const decls before filter) located', preludeMatch !== null);
        const prelude = preludeMatch ? preludeMatch[1] : '';

        // Reconstruct the filter as a callable. Inject the constants it relies on.
        // eslint-disable-next-line no-new-func
        const PROD_FILTER = new Function('px', 'y', 'radiusKm', 'GRID_OPTIMIZER',
            `${prelude} return (${filterExpr});`);

        FILTER = (px, y, r) => PROD_FILTER(px, y, r, GRID_OPTIMIZER);
        FAILSAFE_ENABLED = true;
        const prodResults = SCENARIOS.map(s => runScenario(s, 'prod'));

        for (let i = 0; i < SCENARIOS.length; i++) {
            const p = prodResults[i];
            const b = postFixResults[i];
            console.log(`  ${p.label.padEnd(28)}  prod: n=${p.nCenters} d_edge=${p.dMaxEdge}    expected: n=${b.nCenters} d_edge=${b.dMaxEdge}`);
            checkTrue(`[${p.label}] production filter matches strict-bounds (n=${p.nCenters}=${b.nCenters})`,
                p.nCenters === b.nCenters && Math.abs(p.dMaxEdge - b.dMaxEdge) < TOL,
                `n_prod=${p.nCenters} vs n_expected=${b.nCenters}; d_prod=${p.dMaxEdge} vs d_expected=${b.dMaxEdge}`);
            checkTrue(`[${p.label}] production filter respects strict-bounds invariant (d_edge ≤ r)`,
                p.dMaxEdge <= p.radiusKm + TOL);
        }
    }
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} checks passed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * BUG-4 #4.1 — the racy read→full-put primitive stays REMOVED (regression guard).
 *
 * Run: node tests/run-dead-racy-primitive-item5-node.mjs
 *
 * BUG-4 replaced every live field-update writer with the atomic
 * `updateBusinessMerge` (get+put in ONE readwrite tx). But two dead symbols
 * survived as a TRAP:
 *   • `Database.updateBusiness(url, updates)` — a read→full-put across TWO
 *     transactions (the BUG-4 race).
 *   • `resetFailedForRetry()` — its only caller, itself with ZERO callers.
 * Wiring resetFailedForRetry to a "retry all failed" button would have silently
 * reintroduced the race. Both were deleted. This guard fails if either the racy
 * method or its dead caller is re-added, OR if any PRODUCTION module starts
 * calling them.
 *
 * KEPT ON PURPOSE (asserted below): the standalone `updateBusiness(business)`
 * full-object export — a DIFFERENT symbol (single-tx put) used only by the
 * BUG-4 characterization test (run-fullput-race-bug4-node.mjs) to demonstrate
 * the old lossy path. It has no production callers.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Strip block + line comments so the guard reasons about CODE only — a comment
// (e.g. the tombstone explaining WHY the symbols were removed) legitimately
// mentions them and must NOT trip the guard. Good-enough for this scan: the
// tokens we search for never occur inside string literals in these files.
function stripComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
const DB_SRC = stripComments(readFileSync(join(ROOT, 'lib', 'db.js'), 'utf8'));

let passed = 0, failed = 0;
function ok(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

console.log('\n━━━ BUG-4 #4.1 — racy primitive removed + no callers ━━━\n');

// ── 1. The racy method + its dead caller are gone from lib/db.js ──
ok('lib/db.js no longer DEFINES the racy 2-tx method `async updateBusiness(url, updates)`',
    !/async\s+updateBusiness\s*\(\s*url\s*,\s*updates\s*\)/.test(DB_SRC));
ok('lib/db.js no longer DEFINES `resetFailedForRetry`',
    !/\bresetFailedForRetry\s*\(/.test(DB_SRC));

// ── 2. The atomic replacement still exists ──
ok('the atomic `updateBusinessMerge` is still present (the sanctioned writer)',
    /async\s+updateBusinessMerge\s*\(/.test(DB_SRC));

// ── 3. The standalone full-object export is deliberately KEPT (test-only ref) ──
ok('the standalone `export async function updateBusiness(business)` is kept (BUG-4 char. ref)',
    /export\s+async\s+function\s+updateBusiness\s*\(\s*business\s*\)/.test(DB_SRC));

// ── 4. No PRODUCTION module calls the removed symbols ──
const PROD_DIRS = ['background', 'content', 'ui', 'lib', 'offscreen'];
function walk(dir) {
    let files = [];
    let entries = [];
    try { entries = readdirSync(dir); } catch { return files; }
    for (const e of entries) {
        const p = join(dir, e);
        let s; try { s = statSync(p); } catch { continue; }
        if (s.isDirectory()) files = files.concat(walk(p));
        else if (e.endsWith('.js')) files.push(p);
    }
    return files;
}
const prodFiles = PROD_DIRS.flatMap(d => walk(join(ROOT, d)));

let resetCallers = [], methodCallers = [];
for (const f of prodFiles) {
    const src = stripComments(readFileSync(f, 'utf8'));
    const rel = f.slice(ROOT.length + 1);
    // Any invocation of resetFailedForRetry (definition already removed; this
    // catches a re-add elsewhere or a call site).
    if (/\bresetFailedForRetry\s*\(/.test(src)) resetCallers.push(rel);
    // A 2-argument `.updateBusiness(x, y)` call is the racy-method signature.
    // (The standalone export is `updateBusiness(business)` — ONE arg — allowed.)
    if (/\.updateBusiness\s*\([^),]+,[^)]+\)/.test(src)) methodCallers.push(rel);
}
ok('no production file references `resetFailedForRetry(`',
    resetCallers.length === 0, `callers: ${resetCallers.join(', ')}`);
ok('no production file calls the 2-arg racy `.updateBusiness(url, updates)`',
    methodCallers.length === 0, `callers: ${methodCallers.join(', ')}`);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed === 0 ? 0 : 1);

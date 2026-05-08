/**
 * Audit A.4 — node smoke runner for the TIER 1 INSTANT_REJECT regex
 * in lib/EmailExtractor.js:533 (`isValidEmail`).
 *
 * Run: node tests/run-email-validator-tier1-node.mjs
 *
 * BUG CLASS (BUG-EX-Tier1-Img):
 *   The TIER 1 regex contains alternative `@\d+x[\.\$]` — a char class
 *   with literal dot and literal dollar. Inside `[...]`, `\$` is NOT an
 *   end-of-string anchor, just the literal `$` character.
 *
 *   Filter 1b at line 556 explicitly tests `/@\d+x\./i || /@\d+x$/i` —
 *   so the *intent* is "catch @<digit>x followed by dot OR end-of-string".
 *   TIER 1's char class fails to encode the EOS anchor → canonical
 *   `image@2x` (end-of-string) is silently MISSED by TIER 1, caught only
 *   by Filter 1b later.
 *
 *   No functional regression today (Filter 1b compensates), but TIER 1's
 *   declared job is broken for the canonical image-size case.
 *
 * FIX:
 *   `@\d+x[\.\$]` → `@\d+x(\.|$)` — alternation with proper EOS anchor.
 *
 * The runner replicates BOTH the pre-fix and post-fix regex inline and
 * asserts each fixture case under both — proving the bug exists pre-fix
 * AND that the fix closes it post-fix.
 *
 * LAST-SYNCED: 2026-05-08 with lib/EmailExtractor.js:533 (TIER 1) +
 *              lib/EmailExtractor.js:556 (Filter 1b).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(__dirname, 'fixtures', 'email-validator-tier1-corpus.json');
const corpus = JSON.parse(readFileSync(fixturePath, 'utf8'));

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

// ─── PRE-FIX TIER 1 regex (BUG: char class `[\.\$]` instead of EOS anchor) ─
// LAST-SYNCED with lib/EmailExtractor.js:533 (pre-fix shape).
const TIER1_PRE_FIX = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot)$|@\d+x[\.\$]|^[\d\.\-]{6,}|@(example|test|placeholder|sample)\.|@www\./i;

// ─── POST-FIX TIER 1 regex (alternation with proper EOS anchor) ───────────
// LAST-SYNCED target: replace `@\d+x[\.\$]` with `@\d+x(\.|$)` in
// lib/EmailExtractor.js:533 INSTANT_REJECT.
const TIER1_POST_FIX = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?|ttf|eot)$|@\d+x(\.|$)|^[\d\.\-]{6,}|@(example|test|placeholder|sample)\.|@www\./i;

console.log('\n=== TIER 1 INSTANT_REJECT — pre-fix vs post-fix corpus ===\n');
console.log(`Fixture: ${fixturePath}`);
console.log(`Bug ID:  ${corpus.bug_id}`);
console.log(`Cases:   ${corpus.cases.length}\n`);

for (const c of corpus.cases) {
    const preActual = TIER1_PRE_FIX.test(c.input);
    const postActual = TIER1_POST_FIX.test(c.input);
    check(`PRE-FIX  match for "${c.input}" (${c.category})`, preActual, c.preFixTier1Match);
    check(`POST-FIX match for "${c.input}" (${c.category})`, postActual, c.postFixTier1Match);
}

// ─── Sanity: fix actually changes behaviour for at least one case ─────────
const divergent = corpus.cases.filter(c => c.preFixTier1Match !== c.postFixTier1Match);
if (divergent.length === 0) {
    failed++;
    console.log(`\n  ❌ MEANINGFULNESS: corpus has zero divergent cases — test does not exercise the fix`);
} else {
    passed++;
    console.log(`\n  ✅ MEANINGFULNESS: ${divergent.length} cases diverge between pre-fix and post-fix (proves fix is real)`);
}

// ─── Sanity: at least one EOS image-size case is fixed by post-fix ────────
const eosFixed = corpus.cases.find(
    c => c.category.startsWith('image-size-eos') &&
         c.preFixTier1Match === false &&
         c.postFixTier1Match === true
);
if (!eosFixed) {
    failed++;
    console.log(`  ❌ COVERAGE: no fixture case proves the @<digit>x EOS bug is closed`);
} else {
    passed++;
    console.log(`  ✅ COVERAGE: case "${eosFixed.input}" proves the @<digit>x EOS bug is closed by post-fix`);
}

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

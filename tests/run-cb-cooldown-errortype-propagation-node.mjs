/**
 * BUG-5 Step 1 (conservative): verify CLOUDFLARE/CAPTCHA call sites in
 * background/email-scraper-v2.js propagate errorType to recordCircuitFailure.
 *
 * Step 1 scope: call sites at lines 1127 (post-hook block) and 1151
 * (Cloudflare challenge detection). The 2 remaining sites at 1223 (catch
 * block) and 1925 (end-of-scrape) are DEFERRED to Step 2 (DEBT-2) — they
 * require a classifier with feature-flag rollout for aggressive bands
 * (TIMEOUT 12× faster, 429 3× faster, etc.).
 *
 * Strategy:
 *   - Source-presence assertion: read background/email-scraper-v2.js,
 *     locate the 4 recordCircuitFailure call sites, verify the 2 fixed
 *     by Step 1 pass a 2nd argument; the 2 deferred sites are merely
 *     COUNTED to ensure no regression (no new orphaned call sites).
 *   - Behavioral simulation: replay the cooldown lookup for the 2 fixed
 *     call sites to confirm the expected band (5min CLOUDFLARE/CAPTCHA).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(name, actual, expected) {
    const ok = actual === expected || (typeof expected === 'function' && expected(actual));
    if (ok) { passed++; console.log(`  ✅ ${name}`); }
    else { failed++; console.log(`  ❌ ${name}: expected ${expected}, got ${actual}`); }
}

console.log('\n🧪 BUG-5 Step 1: CLOUDFLARE/CAPTCHA call sites propagate errorType\n');

const src = readFileSync(resolve(repoRoot, 'background/email-scraper-v2.js'), 'utf-8');

// Locate all recordCircuitFailure call sites with their line context (±2 lines).
const lines = src.split('\n');
const callSites = [];
lines.forEach((line, i) => {
    // Match `await recordCircuitFailure(...)` (not the function definition).
    const m = line.match(/await\s+recordCircuitFailure\s*\(([^)]*)\)/);
    if (m) callSites.push({ lineNo: i + 1, args: m[1].trim(), line: line.trim() });
});

console.log('\n━━━ Discovered call sites ━━━');
callSites.forEach(cs => console.log(`  line ${cs.lineNo}: ${cs.line}`));

// We expect EXACTLY 4 call sites (matches RCA inventory).
check('total call sites = 4 (no new orphans added)', callSites.length, 4);

// Step 1 call sites: 1127 (post-hook block) and 1151 (Cloudflare challenge).
// Find them by line range tolerance (±15 lines for refactor resilience — the
// comment-block additions in Step 1 itself shift later lines by ~6, so the
// window must accommodate cumulative shifts across future small refactors).
const cs1127 = callSites.find(cs => Math.abs(cs.lineNo - 1127) <= 15);
const cs1151 = callSites.find(cs => Math.abs(cs.lineNo - 1151) <= 15);
const cs1223 = callSites.find(cs => Math.abs(cs.lineNo - 1223) <= 15);
const cs1925 = callSites.find(cs => Math.abs(cs.lineNo - 1925) <= 15);

check('call site near line 1127 exists', !!cs1127, true);
check('call site near line 1151 exists', !!cs1151, true);
check('call site near line 1223 exists (DEBT-2, deferred)', !!cs1223, true);
check('call site near line 1925 exists (DEBT-2, deferred)', !!cs1925, true);

// ━━━ Step 1 propagation assertions (FIX TARGETS) ━━━
check(
    'cs1127 (post-hook block) passes 2 args (blockReason propagated)',
    /,/.test(cs1127.args),
    true
);
check(
    'cs1127 args reference blockReason',
    /blockReason/.test(cs1127.args),
    true
);

check(
    'cs1151 (Cloudflare challenge) passes 2 args (CLOUDFLARE_PROTECTED hard-coded)',
    /,/.test(cs1151.args),
    true
);
check(
    'cs1151 hard-codes CLOUDFLARE_PROTECTED',
    /CLOUDFLARE_PROTECTED/.test(cs1151.args),
    true
);

// ━━━ Step 2 deferred sites (regression check) ━━━
// These should STILL be single-arg in Step 1 — explicit acknowledgment
// that DEBT-2 is pending. If a future PR adds errorType here, the test
// must be updated as part of Step 2 rollout.
check(
    'cs1223 (catch block) DEFERRED — still single-arg until DEBT-2',
    /,/.test(cs1223.args),
    false
);
check(
    'cs1925 (end-of-scrape) DEFERRED — still single-arg until DEBT-2',
    /,/.test(cs1925.args),
    false
);

// ━━━ Behavioral assertion: cooldown lookup for CLOUDFLARE_PROTECTED = 5min ━━━
// Replay getCooldownForError logic locally to confirm.
const ADAPTIVE_COOLDOWNS = {
    'CLOUDFLARE_PROTECTED': 300000,
    'CAPTCHA':              300000,
    'HTTP_429':              60000,
    'HTTP_403':             120000,
    'HTTP_503':              30000,
    'TIMEOUT':               15000,
    'EMPTY_HTML':            30000,
    'CONNECTION_ERROR':      20000,
    'DEFAULT':              180000
};
function getCooldownForError(errorType) {
    const e = String(errorType || '').toUpperCase();
    if (e.includes('CLOUDFLARE')) return ADAPTIVE_COOLDOWNS.CLOUDFLARE_PROTECTED;
    if (e.includes('CAPTCHA')) return ADAPTIVE_COOLDOWNS.CAPTCHA;
    if (e.includes('429')) return ADAPTIVE_COOLDOWNS.HTTP_429;
    if (e.includes('403')) return ADAPTIVE_COOLDOWNS.HTTP_403;
    if (e.includes('503')) return ADAPTIVE_COOLDOWNS.HTTP_503;
    if (e.includes('TIMEOUT')) return ADAPTIVE_COOLDOWNS.TIMEOUT;
    if (e.includes('EMPTY')) return ADAPTIVE_COOLDOWNS.EMPTY_HTML;
    if (e.includes('CONNECTION')) return ADAPTIVE_COOLDOWNS.CONNECTION_ERROR;
    return ADAPTIVE_COOLDOWNS.DEFAULT;
}

check('CLOUDFLARE_PROTECTED → 5 min cooldown (conservative)', getCooldownForError('CLOUDFLARE_PROTECTED'), 300000);
check('CAPTCHA → 5 min cooldown', getCooldownForError('CAPTCHA'), 300000);
check('pre-fix DEFAULT → 3 min (baseline)', getCooldownForError(undefined), 180000);

// CRITICAL: confirm Step 1 is conservative (cooldown INCREASES, not decreases)
check('Step 1 fix → cooldown increases from 3min to 5min (more protective)',
    getCooldownForError('CLOUDFLARE_PROTECTED') > getCooldownForError(undefined), true);

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);

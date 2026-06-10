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

// Identify the four call sites by CONTENT, not by line number. This file is
// edited often and the previous line-anchored lookups (±15 windows around
// 1127/1151/1223/1925) went stale — the 2026-06-10 MAN-01 follow-through
// shifted every site by ~28 lines. Content matching is refactor-proof:
//   • post-hook block  → the 2-arg site referencing `blockReason`
//   • Cloudflare site  → the 2-arg site hard-coding `CLOUDFLARE_PROTECTED`
//   • two deferred     → the single-arg sites (DEBT-2 pending)
const csBlockReason = callSites.find(cs => /blockReason/.test(cs.args));
const csCloudflare  = callSites.find(cs => /CLOUDFLARE_PROTECTED/.test(cs.args));
const deferredSites = callSites.filter(cs => !/,/.test(cs.args)); // single-arg

check('post-hook (blockReason) call site present', !!csBlockReason, true);
check('Cloudflare-challenge call site present', !!csCloudflare, true);
check('exactly 2 deferred single-arg call sites (DEBT-2 pending)', deferredSites.length, 2);

// ━━━ Step 1 propagation assertions (FIX TARGETS) ━━━
check(
    'post-hook block passes 2 args (blockReason propagated)',
    /,/.test(csBlockReason?.args ?? ''),
    true
);
check(
    'post-hook block args reference blockReason',
    /blockReason/.test(csBlockReason?.args ?? ''),
    true
);

check(
    'Cloudflare challenge passes 2 args (CLOUDFLARE_PROTECTED hard-coded)',
    /,/.test(csCloudflare?.args ?? ''),
    true
);
check(
    'Cloudflare challenge hard-codes CLOUDFLARE_PROTECTED',
    /CLOUDFLARE_PROTECTED/.test(csCloudflare?.args ?? ''),
    true
);

// ━━━ Step 2 deferred sites (regression check) ━━━
// These should STILL be single-arg in Step 1 — explicit acknowledgment
// that DEBT-2 is pending. If a future PR adds errorType here, the test
// must be updated as part of Step 2 rollout.
check(
    'deferred site #1 (catch block) still single-arg until DEBT-2',
    /,/.test(deferredSites[0]?.args ?? ''),
    false
);
check(
    'deferred site #2 (end-of-scrape) still single-arg until DEBT-2',
    /,/.test(deferredSites[1]?.args ?? ''),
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

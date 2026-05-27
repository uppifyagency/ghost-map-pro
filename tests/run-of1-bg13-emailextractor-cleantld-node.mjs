/**
 * OF-1 / BG-13 — EmailExtractor.cleanTLD residual copy.
 *
 * Run: node tests/run-of1-bg13-emailextractor-cleantld-node.mjs
 *
 * Bug (pre-fix): EmailExtractor.cleanTLD has TWO unsafe pieces:
 *
 *   1. STEP 0 preprocessing regex (line 503):
 *        /^(.+@.+?\.(?:TLDS))[.\-\w]+$/
 *      The trailing class `[.\-\w]+$` includes the DOT, so the pattern
 *      greedily eats subdomain chains. `info@app.dev.example.com`
 *      matches `info@app.dev` because `.example.com` is consumed by
 *      `[.\-\w]+$`. Same BG-13 / OF-1 corruption as the loop below.
 *
 *   2. Main loop (line 541): scans LEFT-TO-RIGHT and trims at the
 *      first valid TLD, no last-segment guard. Identical to the
 *      pre-CO-11 version. Vulnerable to both BG-13 and OF-1.
 *
 * Fix:
 *   • Loop: same as OF-1 on offscreen/parser.js — preserve email on
 *     exact-TLD match, keep starts-with branch for unambiguous garbage.
 *   • STEP 0: tighten the trailing class to `\.[\-\w]+$` (require a
 *     literal dot separator, disallow further dots inside the garbage
 *     tail). This narrows STEP 0 to single-segment trailing garbage
 *     (`.tatsu`, `.iva`, etc.) while preserving multi-segment subdomain
 *     chains. The pattern `.com.tatsu-X-Y.tatsu` (multi-dot garbage,
 *     rare) is no longer caught by STEP 0 but BG-13 / OF-1 are no
 *     longer corrupted by it either — net safety win for the
 *     italian-B2B target where `.ai`, `.dev`, `.xyz` adoption is rising.
 *
 * Coverage:
 *   T1 — STATIC: STEP 0 regex uses `\.[\-\w]+$` (explicit dot + no-dot tail).
 *   T2 — STATIC: main loop exact-match branch preserves email
 *        (no `slice(0, i + 1)` trim under the exact-match condition).
 *   T3 — PURE LOGIC: STEP 0 still catches single-segment trailing garbage
 *        (`info@domain.com.tatsu` → `info@domain.com`).
 *   T4 — PURE LOGIC: STEP 0 does NOT corrupt BG-13 or OF-1 cases.
 *   T5 — PURE LOGIC: main loop preserves BG-13 and OF-1.
 *   T6 — PURE LOGIC: main loop starts-with branch still trims garbage.
 *
 * LAST-SYNCED: 2026-05-27 with lib/EmailExtractor.js (cleanTLD ~line 498).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function checkEq(label, a, b) {
    const ok = JSON.stringify(a) === JSON.stringify(b);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
}

console.log('\n━━━ STATIC: EmailExtractor.cleanTLD ━━━');
const src = readFileSync(resolve(root, 'lib/EmailExtractor.js'), 'utf8');

// Slice the cleanTLD method body (class method, 4-space indent).
const cleanTldMethod = src.match(/cleanTLD\(email\) \{[\s\S]*?^    \}/m);
checkTrue('cleanTLD method extracted', !!cleanTldMethod);
if (cleanTldMethod) {
    const body = cleanTldMethod[0];

    // T1: STEP 0 regex must use `\.[\-\w]+$` (explicit dot, no inner dots).
    // Anti-regression: the pre-fix `[.\-\w]+$` pattern (dot inside class)
    // must NOT appear in the cleanTLD body.
    checkTrue('STEP 0 regex does NOT use the unsafe `[.\\-\\w]+$` tail',
        !/\[\.\\-\\w\]\+\$/.test(body),
        'BG-13 + OF-1: dot inside the trailing char class lets the regex eat subdomain chains');

    // Positive: STEP 0 uses the tightened pattern with explicit `\.`
    checkTrue('STEP 0 regex uses tightened tail `\\.[\\-\\w]+$`',
        /\\\.\[\\-\\w\]\+\$/.test(body),
        'BG-13 + OF-1: requires explicit dot + no-dot tail to limit trim to single-segment garbage');

    // T2: main loop exact-match branch must preserve email.
    // Heuristic: the body after STEP 0 should not contain
    // `cleanSegments = domainSegments.slice(0, i + 1);` under an
    // `if (validTLDs.includes(segment))` branch. We check that the
    // first slice() call inside the loop falls under the starts-with
    // branch (i.e., comes after a `segment.startsWith(validTLD)` test).
    // Simpler check: under the exact-match if, there must be a `return email`
    // (not a `return cleanedEmail`).
    const exactMatchBranch = body.match(/if \(validTLDs\.includes\(segment\)\) \{[\s\S]*?\n\s{12}\}/);
    checkTrue('exact-match branch extracted', !!exactMatchBranch);
    if (exactMatchBranch) {
        const branch = exactMatchBranch[0];
        checkTrue('exact-match branch does NOT slice/trim',
            !/cleanSegments\s*=\s*domainSegments\.slice/.test(branch),
            'BG-13 + OF-1: trim corrupts BG-13 subdomain chains and OF-1 uncommon TLDs');
    }
}

// ─── PURE LOGIC: replicate the post-fix cleanTLD ──────────────────────
const VALID_TLDS_EX = [
    'info', 'name', 'mobi', 'asia', 'jobs', 'tech', 'shop', 'site', 'online', 'store',
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'biz', 'pro', 'app', 'dev',
    'it', 'uk', 'de', 'fr', 'es', 'nl', 'ch', 'at', 'be', 'eu', 'us', 'ca',
    'io', 'co', 'me', 'tv', 'tel',
];

// Tightened STEP 0 regex (explicit `\.` + no-dot tail).
const STEP_0_REGEX = /^(.+@.+?\.(?:info|name|mobi|tech|shop|site|online|store|com|org|net|edu|gov|mil|biz|pro|app|dev|eu|uk|de|fr|es|nl|ch|at|be|us|ca|io|co|me|tv|it))\.[\-\w]+$/i;

function cleanTLDPostFix(email) {
    // STEP 0 — tightened: single-segment trailing garbage only
    const multi = email.match(STEP_0_REGEX);
    if (multi && multi[1]) email = multi[1];

    const parts = email.split('@');
    if (parts.length !== 2) return email;
    const [localPart, domainPart] = parts;
    const domainSegments = domainPart.split('.');
    if (domainSegments.length < 2) return email;

    for (let i = 1; i < domainSegments.length; i++) {
        const segment = domainSegments[i].toLowerCase();
        if (VALID_TLDS_EX.includes(segment)) {
            return email; // post-fix: preserve on exact-match
        }
        for (const validTLD of VALID_TLDS_EX) {
            if (segment.startsWith(validTLD) && segment.length > validTLD.length) {
                const cleanSegments = domainSegments.slice(0, i + 1);
                cleanSegments[i] = validTLD;
                return `${localPart}@${cleanSegments.join('.')}`;
            }
        }
    }
    return email;
}

console.log('\n━━━ T3 PURE: STEP 0 catches single-segment trailing garbage ━━━');
checkEq('info@domain.com.tatsu → info@domain.com',
    cleanTLDPostFix('info@domain.com.tatsu'), 'info@domain.com');
checkEq('user@example.it.iva → user@example.it',
    cleanTLDPostFix('user@example.it.iva'), 'user@example.it');

console.log('\n━━━ T4 PURE: STEP 0 does NOT corrupt BG-13 / OF-1 ━━━');
checkEq('info@app.dev.example.com (BG-13) preserved',
    cleanTLDPostFix('info@app.dev.example.com'), 'info@app.dev.example.com');
checkEq('ceo@tech.app.foo.xyz (OF-1) preserved',
    cleanTLDPostFix('ceo@tech.app.foo.xyz'), 'ceo@tech.app.foo.xyz');
checkEq('foo@webmail.pro.brand.it (BG-13) preserved',
    cleanTLDPostFix('foo@webmail.pro.brand.it'), 'foo@webmail.pro.brand.it');

console.log('\n━━━ T5 PURE: main loop preserves BG-13 / OF-1 (post-STEP-0) ━━━');
checkEq('admin@info.shop.brand.com', cleanTLDPostFix('admin@info.shop.brand.com'),
    'admin@info.shop.brand.com');

console.log('\n━━━ T6 PURE: starts-with garbage still trimmed ━━━');
checkEq('altolario@hotmail.comwww.agenziaaltolario.com',
    cleanTLDPostFix('altolario@hotmail.comwww.agenziaaltolario.com'),
    'altolario@hotmail.com');
checkEq('info@example.ittel → info@example.it',
    cleanTLDPostFix('info@example.ittel'), 'info@example.it');
checkEq('info@plinioilgiovane.comtel → info@plinioilgiovane.com',
    cleanTLDPostFix('info@plinioilgiovane.comtel'), 'info@plinioilgiovane.com');

console.log('\n━━━ T7 PURE: clean email unchanged ━━━');
checkEq('foo@bar.com', cleanTLDPostFix('foo@bar.com'), 'foo@bar.com');
checkEq('user@mail.example.org', cleanTLDPostFix('user@mail.example.org'), 'user@mail.example.org');

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

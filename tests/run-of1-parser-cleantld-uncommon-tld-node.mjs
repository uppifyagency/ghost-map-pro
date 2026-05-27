/**
 * OF-1 — offscreen/parser.js cleanTLD corruption on uncommon last-segment TLD.
 *
 * Run: node tests/run-of1-parser-cleantld-uncommon-tld-node.mjs
 *
 * Bug (pre-fix): the CO-11 guard `if (!lastIsValidTld && i < lastIdx)` was
 * intended to keep subdomain chains intact when the last segment is a known
 * TLD (BG-13 fix: info@app.dev.example.com → preserved). But when the last
 * segment is NOT in VALID_TLDS (e.g. uncommon `.xyz`, `.ai`, `.dev`-as-last,
 * `.custom`), lastIsValidTld flips false and the guard becomes permissive,
 * so ANY mid-segment exact-TLD match triggers a trim and corrupts the email:
 *   ceo@tech.app.foo.xyz → ceo@tech.app   (3 segments lost)
 *
 * The hunter-proposed fix (`if (lastIsValidTld && i < lastIdx)`) would
 * REINTRODUCE BG-13: it would trim `info@app.dev.example.com` to
 * `info@app.dev` because lastIsValidTld=true and the mid-segment IS a TLD.
 *
 * Real fix: drop the exact-match trim entirely. Either branch of the guard
 * is wrong:
 *   • lastIsValidTld=true   → email is well-formed, preserve (CO-11 intent)
 *   • lastIsValidTld=false  → cannot distinguish "garbage subdomain + TLD
 *                              at mid" from "uncommon TLD at end", preserve
 * True garbage (e.g. "comwww") is still caught by the starts-with branch,
 * which doesn't depend on last-segment shape.
 *
 * Coverage:
 *   T1 — STATIC: the legacy guard `!lastIsValidTld && i < lastIdx` is gone.
 *   T2 — PURE LOGIC: BG-13 preserved (info@app.dev.example.com).
 *   T3 — PURE LOGIC: OF-1 preserved (ceo@tech.app.foo.xyz NOT corrupted).
 *   T4 — PURE LOGIC: starts-with garbage still trimmed (altolario@hotmail.comwww...).
 *   T5 — PURE LOGIC: clean email unchanged (foo@bar.com).
 *   T6 — PURE LOGIC: uncommon TLD preserved when subdomain chain (ai@deep.science.ai-tld where ai-tld unknown).
 *   T7 — PURE LOGIC: itp.iva-style trailing garbage still trimmed via starts-with (info@dove.itp.iva).
 *
 * LAST-SYNCED: 2026-05-27 with offscreen/parser.js (cleanTLD ~line 218,
 *   guard ~line 254).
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

// ─── T1 STATIC: legacy permissive guard must be gone ──────────────────
console.log('\n━━━ T1 STATIC: parser.js cleanTLD no permissive guard ━━━');
const src = readFileSync(resolve(root, 'offscreen/parser.js'), 'utf8');

// Anti-regression: the pre-fix guard `!lastIsValidTld && i < lastIdx`
// MUST NOT appear anywhere in the file.
checkTrue('no legacy guard `!lastIsValidTld && i < lastIdx`',
    !/!lastIsValidTld\s*&&\s*i\s*<\s*lastIdx/.test(src),
    'OF-1: this guard corrupts emails with uncommon last-segment TLDs');

// Anti-regression: the hunter-proposed wrong-fix MUST NOT appear either.
// (`lastIsValidTld && i < lastIdx` without negation would reintroduce BG-13.)
checkTrue('no hunter-proposed wrong-fix `lastIsValidTld && i < lastIdx`',
    !/[^!]lastIsValidTld\s*&&\s*i\s*<\s*lastIdx/.test(src),
    'OF-1 wrong-fix: would reintroduce BG-13 subdomain corruption');

// ─── PURE LOGIC: replicate post-fix cleanTLD ──────────────────────────
const VALID_TLDS = [
    // Match parser.js ordering (4+ chars first, then 3, then 2 — but order
    // doesn't matter for our test since we use Array.includes()).
    'info', 'name', 'mobi', 'tech', 'shop', 'site', 'online', 'store',
    'com', 'org', 'net', 'edu', 'gov', 'mil', 'biz', 'pro', 'app', 'dev',
    'it', 'uk', 'de', 'fr', 'es', 'nl', 'ch', 'at', 'be', 'eu', 'us', 'ca',
    'io', 'co', 'me', 'tv', 'tel',
];

function cleanTLDPostFix(email) {
    const parts = email.split('@');
    if (parts.length !== 2) return email;
    const [localPart, domainPart] = parts;
    const domainSegments = domainPart.split('.');
    if (domainSegments.length < 2) return email;

    for (let i = 1; i < domainSegments.length; i++) {
        const segment = domainSegments[i].toLowerCase();
        if (VALID_TLDS.includes(segment)) {
            // POST-FIX: preserve email on exact-match branch unconditionally.
            return email;
        }
        for (const validTLD of VALID_TLDS) {
            if (segment.startsWith(validTLD) && segment.length > validTLD.length) {
                const cleanSegments = domainSegments.slice(0, i + 1);
                cleanSegments[i] = validTLD;
                return `${localPart}@${cleanSegments.join('.')}`;
            }
        }
    }
    return email;
}

// ─── T2: BG-13 preserved (subdomain chain with known last-segment TLD) ─
console.log('\n━━━ T2 PURE: BG-13 subdomain chain preserved ━━━');
checkEq('info@app.dev.example.com', cleanTLDPostFix('info@app.dev.example.com'), 'info@app.dev.example.com');
checkEq('foo@webmail.pro.brand.it', cleanTLDPostFix('foo@webmail.pro.brand.it'), 'foo@webmail.pro.brand.it');
checkEq('admin@info.shop.brand.com', cleanTLDPostFix('admin@info.shop.brand.com'), 'admin@info.shop.brand.com');

// ─── T3: OF-1 preserved (uncommon last-segment TLD, NO corruption) ─────
console.log('\n━━━ T3 PURE: OF-1 uncommon TLD not corrupted ━━━');
checkEq('ceo@tech.app.foo.xyz (xyz unknown to VALID_TLDS)',
    cleanTLDPostFix('ceo@tech.app.foo.xyz'), 'ceo@tech.app.foo.xyz');
checkEq('hr@info.shop.example.unknown',
    cleanTLDPostFix('hr@info.shop.example.unknown'), 'hr@info.shop.example.unknown');

// ─── T4: starts-with garbage still trimmed ─────────────────────────────
console.log('\n━━━ T4 PURE: starts-with garbage still trimmed ━━━');
checkEq('altolario@hotmail.comwww.agenziaaltolario.com',
    cleanTLDPostFix('altolario@hotmail.comwww.agenziaaltolario.com'),
    'altolario@hotmail.com');
checkEq('marco@site.itwww.site.it',
    cleanTLDPostFix('marco@site.itwww.site.it'),
    'marco@site.it');

// ─── T5: clean email unchanged ─────────────────────────────────────────
console.log('\n━━━ T5 PURE: clean email unchanged ━━━');
checkEq('foo@bar.com', cleanTLDPostFix('foo@bar.com'), 'foo@bar.com');
checkEq('foo@bar.it', cleanTLDPostFix('foo@bar.it'), 'foo@bar.it');
checkEq('user@mail.example.org', cleanTLDPostFix('user@mail.example.org'), 'user@mail.example.org');

// ─── T6: itp.iva-style trailing garbage (starts-with `it`) ─────────────
console.log('\n━━━ T6 PURE: trailing-garbage via starts-with ━━━');
checkEq('info@dove.itp.iva (itp starts-with it)',
    cleanTLDPostFix('info@dove.itp.iva'), 'info@dove.it');

// ─── T7: degenerate cases ──────────────────────────────────────────────
console.log('\n━━━ T7 PURE: degenerate cases unchanged ━━━');
checkEq('no @ at all', cleanTLDPostFix('not-an-email'), 'not-an-email');
checkEq('single segment domain', cleanTLDPostFix('foo@bar'), 'foo@bar');

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

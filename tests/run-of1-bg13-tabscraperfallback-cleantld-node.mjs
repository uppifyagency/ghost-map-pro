/**
 * OF-1 / BG-13 — TabScraperFallback.cleanTLD residual copy.
 *
 * Run: node tests/run-of1-bg13-tabscraperfallback-cleantld-node.mjs
 *
 * Bug (pre-fix): the nested `cleanTLD` inside `extractEmailsFromDOM`
 * (lines 1005–1052) is a verbatim copy of the pre-CO-11 version of the
 * function. It trims at the FIRST valid TLD scanned left-to-right with
 * no last-segment guard, so it corrupts legitimate subdomain emails:
 *   info@app.dev.example.com   → info@app.dev          (BG-13)
 *   ceo@tech.app.foo.xyz       → ceo@tech.app          (OF-1)
 *
 * Note: this copy runs in page context (injected via
 * chrome.scripting.executeScript), so closures from module scope are
 * dropped and the function has to live inside extractEmailsFromDOM.
 * Importing from offscreen/parser is impossible — the fix is duplicated
 * (until DEBT-1 unification).
 *
 * Fix: same as OF-1 on offscreen/parser.js — drop the exact-match trim
 * branch (preserve email on exact-TLD match), keep the starts-with
 * branch for unambiguous "comwww" / "ittel" garbage.
 *
 * Coverage:
 *   T1 — STATIC: the nested cleanTLD function has no
 *        `if (i < domainSegments.length - 1)` trim under the exact-match
 *        branch (the unsafe pre-fix pattern).
 *   T2 — PURE LOGIC: BG-13 subdomain chain preserved.
 *   T3 — PURE LOGIC: OF-1 uncommon last-segment TLD preserved.
 *   T4 — PURE LOGIC: starts-with garbage still trimmed.
 *   T5 — PURE LOGIC: clean email unchanged.
 *
 * LAST-SYNCED: 2026-05-27 with background/TabScraperFallback.js
 *   (extractEmailsFromDOM nested cleanTLD ~line 1005).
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

console.log('\n━━━ STATIC: TabScraperFallback nested cleanTLD ━━━');
const src = readFileSync(resolve(root, 'background/TabScraperFallback.js'), 'utf8');

// Slice the nested cleanTLD function inside extractEmailsFromDOM.
// The function lives inside another function and uses 8-space indent.
const nestedCleanTld = src.match(/function cleanTLD\(email\) \{[\s\S]*?\n    \}\n/);
checkTrue('nested cleanTLD extracted', !!nestedCleanTld);
if (nestedCleanTld) {
    const body = nestedCleanTld[0];
    // Slice the exact-match branch (from `if (VALID_TLDS.includes(segment))` to the
    // matching `}` of that if-block, not including the starts-with for-loop).
    const exactMatchBranch = body.match(/if \(VALID_TLDS\.includes\(segment\)\) \{[\s\S]*?return email;\s*\n\s*\}/);
    checkTrue('exact-match branch extracted', !!exactMatchBranch);
    if (exactMatchBranch) {
        const branch = exactMatchBranch[0];
        // T1: the unsafe pre-fix trim pattern must be gone.
        checkTrue('exact-match branch does NOT trim via slice',
            !/cleanSegments\s*=\s*domainSegments\.slice/.test(branch),
            'BG-13 + OF-1: exact-match trim corrupts subdomain chains and uncommon TLDs');
        checkTrue('exact-match branch does NOT use `i < domainSegments.length - 1` guard',
            !/i\s*<\s*domainSegments\.length\s*-\s*1/.test(branch),
            'BG-13 + OF-1: this is the trim guard from the pre-fix version');
    }
}

// ─── PURE LOGIC: replicate post-fix nested cleanTLD ──────────────────
const VALID_TLDS_TS = [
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
        if (VALID_TLDS_TS.includes(segment)) {
            return email; // post-fix: preserve on exact-match
        }
        for (const validTLD of VALID_TLDS_TS) {
            if (segment.startsWith(validTLD) && segment.length > validTLD.length) {
                const cleanSegments = domainSegments.slice(0, i + 1);
                cleanSegments[i] = validTLD;
                return `${localPart}@${cleanSegments.join('.')}`;
            }
        }
    }
    return email;
}

console.log('\n━━━ T2 PURE: BG-13 subdomain chain preserved ━━━');
checkEq('info@app.dev.example.com', cleanTLDPostFix('info@app.dev.example.com'), 'info@app.dev.example.com');
checkEq('foo@webmail.pro.brand.it', cleanTLDPostFix('foo@webmail.pro.brand.it'), 'foo@webmail.pro.brand.it');
checkEq('admin@info.shop.brand.com', cleanTLDPostFix('admin@info.shop.brand.com'), 'admin@info.shop.brand.com');

console.log('\n━━━ T3 PURE: OF-1 uncommon TLD not corrupted ━━━');
checkEq('ceo@tech.app.foo.xyz', cleanTLDPostFix('ceo@tech.app.foo.xyz'), 'ceo@tech.app.foo.xyz');
checkEq('hr@info.shop.example.unknown', cleanTLDPostFix('hr@info.shop.example.unknown'), 'hr@info.shop.example.unknown');

console.log('\n━━━ T4 PURE: starts-with garbage still trimmed ━━━');
checkEq('altolario@hotmail.comwww.agenziaaltolario.com',
    cleanTLDPostFix('altolario@hotmail.comwww.agenziaaltolario.com'),
    'altolario@hotmail.com');
checkEq('marco@site.itwww.site.it',
    cleanTLDPostFix('marco@site.itwww.site.it'),
    'marco@site.it');
checkEq('info@dove.itp.iva (starts-with `it`)',
    cleanTLDPostFix('info@dove.itp.iva'), 'info@dove.it');

console.log('\n━━━ T5 PURE: clean email unchanged ━━━');
checkEq('foo@bar.com', cleanTLDPostFix('foo@bar.com'), 'foo@bar.com');
checkEq('foo@bar.it', cleanTLDPostFix('foo@bar.it'), 'foo@bar.it');
checkEq('user@mail.example.org', cleanTLDPostFix('user@mail.example.org'), 'user@mail.example.org');

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

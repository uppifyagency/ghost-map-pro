/**
 * looksLikeDomain TLD upper-bound expansion (B5-6 fix).
 *
 * Run: node tests/run-looks-like-domain-tld-bound-node.mjs
 *
 * Scope (B5-6 fix invariants):
 *   • Modern long ICANN TLDs (.museum, .versicherung, .construction) match
 *   • Short TLDs (.com, .it, .uk, .br) still match
 *   • Multi-segment apex (business.co.uk) matches via last TLD .uk
 *   • Single-segment "domain" (no .) does NOT match
 *   • Numeric / mixed TLD does NOT match (RFC 1123 + ICANN policy)
 *   • TLD > 24 chars does NOT match (defensive upper bound for garbage strings)
 *
 * NOT in scope:
 *   • The full extractWebsiteFromPage logic — only the helper.
 *
 * LAST-SYNCED: 2026-05-10 with background/website-extractor.js:287-300
 *              and background/area-search.js:1523-1540 (both bumped 6→24).
 */

let passed = 0, failed = 0;

function expect(label, actual, expected) {
    const eq = actual === expected;
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${expected}, got ${actual}`); }
}

// Replicate the post-fix helper inline (test-isolation; the production code
// is inlined inside extractWebsiteFromPage / chrome.scripting.executeScript
// in two locations and is not directly exportable).
function looksLikeDomain(str) {
    if (!str || str.length < 4 || !str.includes('.')) return false;
    str = str.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    const parts = str.split('.');
    if (parts.length < 2) return false;
    const tld = parts[parts.length - 1];
    return tld.length >= 2 && tld.length <= 24 && /^[a-z]+$/.test(tld);
}

console.log('\n📦 looksLikeDomain — TLD upper bound 6 → 24 (B5-6 fix)\n');

console.log('Group 1: short TLDs (regression check)');
expect('com',     looksLikeDomain('acme.com'), true);
expect('it',      looksLikeDomain('pizzeria.it'), true);
expect('uk',      looksLikeDomain('foo.uk'), true);
expect('br',      looksLikeDomain('exemplo.br'), true);
expect('co.uk',   looksLikeDomain('business.co.uk'), true);
expect('com.br',  looksLikeDomain('exemplo.com.br'), true);

console.log('\nGroup 2: long TLDs (the B5-6 motivating cases)');
expect('museum',         looksLikeDomain('museodelcinema.museum'), true);
expect('versicherung',   looksLikeDomain('test.versicherung'), true);
expect('construction',   looksLikeDomain('builder.construction'), true);
expect('photography',    looksLikeDomain('studio.photography'), true);
expect('international',  looksLikeDomain('globe.international'), true); // 13 chars

console.log('\nGroup 3: input sanitization (regression check)');
expect('with https://',   looksLikeDomain('https://acme.com'), true);
expect('with http://',    looksLikeDomain('http://acme.com'), true);
expect('with www. + path', looksLikeDomain('www.acme.com/about'), true);

console.log('\nGroup 4: rejections (regression check)');
expect('no dot',          looksLikeDomain('acme'), false);
expect('too short',       looksLikeDomain('a.b'), false);
expect('null',            looksLikeDomain(null), false);
expect('empty',           looksLikeDomain(''), false);
expect('numeric tld',     looksLikeDomain('foo.123'), false);
expect('mixed-case normalized to lowercase', looksLikeDomain('foo.cOm'), true); // helper toLowerCases internally
expect('digits + letters tld',  looksLikeDomain('foo.c0m'), false);
expect('hyphen in tld',   looksLikeDomain('foo.co-m'), false);

console.log('\nGroup 5: defensive upper bound (B5-6 contract)');
expect('25-char tld',     looksLikeDomain('foo.' + 'x'.repeat(25)), false);
expect('100-char tld',    looksLikeDomain('foo.' + 'x'.repeat(100)), false);
expect('exactly 24 tld',  looksLikeDomain('foo.' + 'x'.repeat(24)), true);

// ─── REPORT ──────────────────────────────────────────────────────────────────

console.log(`\n${passed} passed · ${failed} failed`);
if (failed > 0) process.exit(1);

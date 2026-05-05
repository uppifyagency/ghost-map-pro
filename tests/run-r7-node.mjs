/**
 * Node smoke runner for R7 (Cloudflare email-protection decoder)
 * Run: node tests/run-r7-node.mjs
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test' } };

const { EmailExtractor } = await import('../lib/EmailExtractor.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        const msg = `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
        failures.push(msg);
        console.log(`  ❌ ${msg}`);
    }
}

// Verified-good CF fixtures (encoded with the inverse algorithm; see commit msg)
const FIXTURES = [
    { hex: '422b2c242d02273a232f322e276c212d2f', email: 'info@example.com',     key: 0x42 },
    { hex: '7f1c10110b1e1c0b3f1e1c121a511610', email: 'contact@acme.io',       key: 0x7f },
    { hex: '0169646d6d6e2a7564727541656e6c2f6474', email: 'hello+test@dom.eu', key: 0x01 },
];

const ex = new EmailExtractor();

console.log('\n=== R7: decodeCloudflareEmailHex (pure decoder) ===\n');

FIXTURES.forEach(({ hex, email, key }) => {
    check(`decode key=0x${key.toString(16)}: ${email}`, ex.decodeCloudflareEmailHex(hex), email);
});

console.log('\n=== R7: malformed input rejection ===\n');
check('empty string → ""', ex.decodeCloudflareEmailHex(''), '');
check('null → ""', ex.decodeCloudflareEmailHex(null), '');
check('odd length → ""', ex.decodeCloudflareEmailHex('aaa'), '');
check('non-hex chars → ""', ex.decodeCloudflareEmailHex('zzzz'), '');
check('mixed case hex accepted', !!ex.decodeCloudflareEmailHex('422B2C242D02273A232F322E276C212D2F'), true);
check('too long (>512) → ""', ex.decodeCloudflareEmailHex('aa'.repeat(257)), '');
check('decodes-without-@ → ""',
    ex.decodeCloudflareEmailHex('414040404040'), ''); // 'A' XOR'd, no @
check('only key byte → ""', ex.decodeCloudflareEmailHex('aa'), '');

console.log('\n=== R7: decodeCloudflareEmails (DOM walker) ===\n');

// Minimal fake DOM: querySelectorAll returns array; getAttribute reads from a map.
function fakeDoc(elements) {
    return {
        querySelectorAll(sel) {
            return elements.filter(e => e._matchesSelector === sel);
        }
    };
}
function elWithAttr(matchSelector, attrs) {
    return {
        _matchesSelector: matchSelector,
        getAttribute(name) { return attrs[name] ?? null; }
    };
}

{
    const doc = fakeDoc([
        elWithAttr('[data-cfemail]', { 'data-cfemail': FIXTURES[0].hex }),
        elWithAttr('[data-cfemail]', { 'data-cfemail': FIXTURES[1].hex }),
        elWithAttr('a[href*="cdn-cgi/l/email-protection"]', {
            href: '/cdn-cgi/l/email-protection#' + FIXTURES[2].hex
        })
    ]);
    const result = ex.decodeCloudflareEmails(doc);
    check('finds emails from data-cfemail attrs',
        result.includes('info@example.com') && result.includes('contact@acme.io'), true);
    check('finds email from /cdn-cgi/l/email-protection link',
        result.includes('hello+test@dom.eu'), true);
    check('total count matches', result.length, 3);
}

{
    // Document with no CF elements
    const doc = fakeDoc([]);
    check('empty doc returns []', ex.decodeCloudflareEmails(doc), []);
}

{
    // Document with malformed cfemail (should be skipped, not crash)
    const doc = fakeDoc([
        elWithAttr('[data-cfemail]', { 'data-cfemail': 'not-hex-at-all' }),
        elWithAttr('[data-cfemail]', { 'data-cfemail': FIXTURES[0].hex })
    ]);
    const result = ex.decodeCloudflareEmails(doc);
    check('malformed entries are dropped silently', result, ['info@example.com']);
}

{
    // Null doc
    check('null doc returns []', ex.decodeCloudflareEmails(null), []);
    check('doc without querySelectorAll returns []', ex.decodeCloudflareEmails({}), []);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

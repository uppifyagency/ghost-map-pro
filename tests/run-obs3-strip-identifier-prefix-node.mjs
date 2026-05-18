/**
 * OBS-3 (2026-05-17) — node smoke runner for EmailExtractor._stripIdentifierPrefix.
 * Run: node tests/run-obs3-strip-identifier-prefix-node.mjs
 *
 * Tests the heuristic that strips Italian identifier prefixes (Codice Fiscale
 * 16 chars, P.IVA 11 digits) from DOM-fused email matches.
 *
 * BUG FIXED (commit 3ce8b1d): pre-fix, adjacent DOM elements like
 *   <dd>GVNRRT64P54A944O</dd><dd>info@robertagiovanardi.it</dd>
 * collapsed via body.innerText into "GVNRRT64P54A944Oinfo@robertagiovanardi.it"
 * and both the strict regex (anchored at ^) and simple fallback regex matched
 * the entire prefix as the local-part. Result: unusable email saved to DB.
 *
 * SPEC: identify CF and P.IVA prefixes at the start of the local-part and
 * strip them, returning the email starting at the first non-identifier char.
 * Trade-offs documented in lib/EmailExtractor.js:_stripIdentifierPrefix.
 *
 * NOTE on TDD: the helper is duplicated below (LAST-SYNCED marker) rather
 * than imported from lib/EmailExtractor.js to avoid pulling logger.js and
 * obfuscation-decoder.js side effects into Node. Same pattern as
 * tests/run-h02-stats-apply-node.mjs.
 *
 * LAST-SYNCED: 2026-05-18 with lib/EmailExtractor.js:_stripIdentifierPrefix
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = actual === expected;
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

// LAST-SYNCED: 2026-05-18 with lib/EmailExtractor.js:_stripIdentifierPrefix
function _stripIdentifierPrefix(email) {
    if (typeof email !== 'string') return email;
    const atIdx = email.indexOf('@');
    if (atIdx <= 0) return email;
    const local = email.slice(0, atIdx);
    const rest = email.slice(atIdx); // includes the @

    // 1. Italian Codice Fiscale: 6 letters, 2 digits, 1 letter, 2 digits,
    //    1 letter, 3 digits, 1 letter — 16 chars total.
    const cf = /^[A-Za-z]{6}\d{2}[A-Za-z]\d{2}[A-Za-z]\d{3}[A-Za-z]/;
    if (cf.test(local) && local.length > 16) {
        return local.slice(16) + rest;
    }

    // 2. Italian P.IVA: 11 consecutive digits at start.
    if (/^\d{11}/.test(local) && local.length > 11) {
        return local.slice(11) + rest;
    }

    return email;
}

console.log('\n🧪 OBS-3: _stripIdentifierPrefix spec\n');

console.log('━━━ Codice Fiscale prefix cases ━━━');

// 1. CF + info: the canonical observed bug (architects scrape 2026-05-17 19:18).
check(
    'CF + info@domain → strip CF, return info@domain',
    _stripIdentifierPrefix('GVNRRT64P54A944Oinfo@robertagiovanardi.it'),
    'info@robertagiovanardi.it'
);

// 2. CF lowercase (regex tolerates both cases).
check(
    'CF lowercase + info@domain → strip CF',
    _stripIdentifierPrefix('gvnrrt64p54a944oinfo@robertagiovanardi.it'),
    'info@robertagiovanardi.it'
);

// 3. Pure CF as full local-part: strip yields invalid email "@domain".
//    Accepted trade-off: addresses shaped exactly like a CF are negligible.
check(
    'CF only (no suffix) → empty local-part (caller validates and drops)',
    _stripIdentifierPrefix('MRCCST69S43E289C@x.it'),
    'MRCCST69S43E289C@x.it'  // local.length === 16, NOT > 16, so no strip
);

// 4. CF + longer suffix: typical real case.
check(
    'CF + "amministrazione@" → strip CF, return "amministrazione@"',
    _stripIdentifierPrefix('MRCCST69S43E289Camministrazione@studiomarchini.it'),
    'amministrazione@studiomarchini.it'
);

console.log('\n━━━ Italian P.IVA prefix cases ━━━');

// 5. P.IVA (11 digits) + info: secondary observed pattern.
check(
    'P.IVA + info@domain → strip 11 digits, return info@domain',
    _stripIdentifierPrefix('01234567890info@example.it'),
    'info@example.it'
);

// 6. Pure P.IVA as full local-part: same accepted edge.
check(
    'P.IVA only (no suffix, length === 11) → no strip',
    _stripIdentifierPrefix('01234567890@example.it'),
    '01234567890@example.it'  // local.length === 11, NOT > 11, so no strip
);

// 7. Phone number 11-digit collision (false-positive case, accepted).
//    Italian phones are usually 9-10 digits; 11-digit phones (with leading 0
//    or country prefix in non-international form) hit the same heuristic.
check(
    '11-digit phone + info → strip 11 digits (accepted false-positive)',
    _stripIdentifierPrefix('33912345678info@example.com'),
    'info@example.com'
);

console.log('\n━━━ Pass-through cases (no strip expected) ━━━');

// 8. Plain legit email: no prefix → no change.
check(
    'plain "info@domain" → unchanged',
    _stripIdentifierPrefix('info@robertagiovanardi.it'),
    'info@robertagiovanardi.it'
);

// 9. Short numeric prefix (< 11 digits): no strip.
check(
    '8-digit prefix → unchanged (not P.IVA length)',
    _stripIdentifierPrefix('12345678info@example.com'),
    '12345678info@example.com'
);

// 10. Mixed alpha-numeric prefix that doesn't match CF or P.IVA shape.
check(
    'random alphanumeric prefix (not CF shape) → unchanged',
    _stripIdentifierPrefix('abc123xyz789info@example.com'),
    'abc123xyz789info@example.com'
);

// 11. Email with dot in local-part: unchanged.
check(
    'standard dotted local-part → unchanged',
    _stripIdentifierPrefix('mario.rossi@studio.it'),
    'mario.rossi@studio.it'
);

console.log('\n━━━ Defensive / edge inputs ━━━');

// 12. Non-string input.
check('null input → null', _stripIdentifierPrefix(null), null);
check('undefined input → undefined', _stripIdentifierPrefix(undefined), undefined);
check('numeric input → returned as-is', _stripIdentifierPrefix(42), 42);

// 13. Missing @ → unchanged.
check('no @ in string → unchanged', _stripIdentifierPrefix('GVNRRT64P54A944O'), 'GVNRRT64P54A944O');

// 14. @ at start (no local-part): unchanged.
check('leading @ → unchanged', _stripIdentifierPrefix('@example.com'), '@example.com');

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);

if (failed > 0) {
    process.exit(1);
}

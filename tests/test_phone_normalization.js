/**
 * Phone Normalization Tests
 * Step 02-01: Italian 06/07 landline vs French mobile normalization
 *
 * Tests run with Node.js: node tests/test_phone_normalization.js
 * Uses dynamic import for ES module compatibility.
 */

async function runTests() {
    // Dynamic import for ES module
    const { normalizePhone, formatPhoneForCsv } = await import('../lib/phone-normalizer.js');

    let passed = 0;
    let failed = 0;
    const failures = [];

    function assertEqual(actual, expected, description) {
        if (actual === expected) {
            passed++;
            console.log(`  PASS: ${description}`);
        } else {
            failed++;
            const msg = `  FAIL: ${description}\n        Expected: ${JSON.stringify(expected)}\n        Actual:   ${JSON.stringify(actual)}`;
            console.log(msg);
            failures.push(msg);
        }
    }

    // ============================================================
    // ACCEPTANCE TEST: Italian 06-prefixed landlines not misclassified as French mobile
    // ============================================================
    console.log('\n=== Acceptance: Italian 06-prefixed landlines not misclassified as French mobile ===');

    // AC1: Italian context - '0612345678' normalizes to '+39 06 12345678' not '+33612345678'
    assertEqual(
        normalizePhone('0612345678', { country: 'IT' }),
        '+39 06 12345678',
        "Italian context: '0612345678' -> '+39 06 12345678' (Rome landline)"
    );

    // AC1 extended: Italian context with 07 prefix
    assertEqual(
        normalizePhone('0712345678', { country: 'IT' }),
        '+39 07 12345678',
        "Italian context: '0712345678' -> '+39 07 12345678' (Italian landline)"
    );

    // AC2: French context - '0612345678' still normalizes to +33 correctly
    assertEqual(
        normalizePhone('0612345678', { country: 'FR' }),
        '+33 6 12345678',
        "French context: '0612345678' -> '+33 6 12345678' (French mobile)"
    );

    // AC2 extended: French 07 prefix in French context
    assertEqual(
        normalizePhone('0712345678', { country: 'FR' }),
        '+33 7 12345678',
        "French context: '0712345678' -> '+33 7 12345678' (French mobile)"
    );

    // ============================================================
    // UNIT TESTS: Backward compatibility (no context)
    // ============================================================
    console.log('\n=== Unit: Default country is IT (PHONE-01) ===');

    // PHONE-01: with no explicit country the module now defaults to IT, so a
    // Rome (06) landline normalizes to +39 — NOT the old silent-French +33 that
    // corrupted every 06/07 landline scraped from Italian Maps. (This test
    // previously asserted the buggy +33 as "backward compat" and protected it.)
    assertEqual(
        normalizePhone('0612345678'),
        '+39 06 12345678',
        "No context: '0612345678' -> '+39 06 12345678' (IT default, was buggy +33)"
    );

    // Italian mobile still works without context
    assertEqual(
        normalizePhone('3939896577'),
        '+393939896577',
        "No context: Italian mobile '3939896577' -> '+393939896577'"
    );

    // Italian landline without 06/07 prefix preserved
    assertEqual(
        normalizePhone('059 123456'),
        '059 123456',
        "No context: Italian landline '059 123456' preserved as-is"
    );

    // Already has country code
    assertEqual(
        normalizePhone('+393939896577'),
        '+393939896577',
        "Already normalized: '+393939896577' unchanged"
    );

    // Empty input
    assertEqual(
        normalizePhone(''),
        '',
        "Empty string returns empty string"
    );

    assertEqual(
        normalizePhone(null),
        '',
        "Null returns empty string"
    );

    // Italian context with non-06/07 landline falls through to default
    assertEqual(
        normalizePhone('0583464632', { country: 'IT' }),
        '0583464632',
        "Italian context: non-06/07 landline '0583464632' preserved as-is"
    );

    // Italian mobile with Italian context still works
    assertEqual(
        normalizePhone('3939896577', { country: 'IT' }),
        '+393939896577',
        "Italian context: mobile '3939896577' -> '+393939896577'"
    );

    // ============================================================
    // SUMMARY
    // ============================================================
    console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed out of ${passed + failed} tests ===`);

    if (failed > 0) {
        console.log('\nFailed tests:');
        failures.forEach(f => console.log(f));
        process.exit(1);
    } else {
        process.exit(0);
    }
}

runTests().catch(err => {
    console.error('Test runner error:', err);
    process.exit(1);
});

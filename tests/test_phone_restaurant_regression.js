/**
 * Regression test: pizzerie/ristoranti/pub phone extraction
 *
 * Issue (2026-05-05): the manual-scrape path produced empty phone columns for
 * Italian restaurant categories, while area-search worked. Public-admin rows
 * were unaffected. Three structural defects were fixed:
 *
 *   1. SelectorEngine.strategies.phone[].text_pattern landline regexes had a
 *      single `\s*` slot — they could not span "050 123 4567" (Maps' typical
 *      restaurant format with internal subscriber spaces).
 *   2. The list-card aria-label selector matched only `phone` (EN); IT Maps
 *      uses `telefono` and was therefore never hit.
 *   3. lib/utils.js isValidPhone required ≥10 digits, silently rejecting
 *      valid 9-digit Italian landlines (e.g. Rome 06+7-digit subscriber).
 *   4. Detail-panel phone was never extracted — restaurants that hide phone
 *      from the list card had no second-chance back-fill path.
 *
 * Tests run with Node.js: node tests/test_phone_restaurant_regression.js
 *
 * The test set is deliberately scoped to pure-function/regex behavior so it
 * runs without jsdom. The DOM-dependent extraction is verified by direct
 * pattern matching against the same strings the live observer would feed.
 */

async function runTests() {
    const { CONFIG } = await import('../lib/config.js');
    const { isValidPhone } = await import('../lib/utils.js');
    const { SelectorEngine } = await import('../lib/SelectorEngine.js');
    const { normalizePhone } = await import('../lib/phone-normalizer.js');

    let passed = 0;
    let failed = 0;
    const failures = [];

    function assertEqual(actual, expected, description) {
        const a = JSON.stringify(actual);
        const e = JSON.stringify(expected);
        if (a === e) {
            passed++;
            console.log(`  PASS: ${description}`);
        } else {
            failed++;
            const msg = `  FAIL: ${description}\n        Expected: ${e}\n        Actual:   ${a}`;
            console.log(msg);
            failures.push(msg);
        }
    }

    function assertTrue(actual, description) {
        if (actual === true) {
            passed++;
            console.log(`  PASS: ${description}`);
        } else {
            failed++;
            const msg = `  FAIL: ${description} (got ${JSON.stringify(actual)})`;
            console.log(msg);
            failures.push(msg);
        }
    }

    function assertFalse(actual, description) {
        if (actual === false) {
            passed++;
            console.log(`  PASS: ${description}`);
        } else {
            failed++;
            const msg = `  FAIL: ${description} (got ${JSON.stringify(actual)})`;
            console.log(msg);
            failures.push(msg);
        }
    }

    /**
     * Run text against the SelectorEngine.strategies.phone text_pattern entries
     * the same way the observer would (multi:true → /g match), and return the
     * first non-empty hit. Mirrors the production code path's first-match wins
     * semantics.
     */
    function extractPhoneFromText(text, strategies) {
        const textPatterns = strategies.filter(s => s.type === 'text_pattern');
        for (const strategy of textPatterns) {
            const matches = text.match(new RegExp(strategy.pattern, 'g'));
            if (matches && matches.length > 0) return matches[0].trim();
        }
        return null;
    }

    function extractPhoneFromConfig(text) {
        for (const pattern of CONFIG.extraction.phone.gmbPatterns) {
            const m = text.match(pattern);
            if (m) return m[0].trim();
        }
        return null;
    }

    // ============================================================
    // ACCEPTANCE 1: SelectorEngine handles Italian formatted landlines
    // ============================================================
    console.log('\n=== Acceptance 1: SelectorEngine landline patterns (the regression) ===');
    const engine = new SelectorEngine();

    // The format that REGRESSED (restaurant Maps cards):
    const pizzeriaCardText = 'Antica Pizzeria Fiorentina · 4,4 · Pizzeria · 050 123 4567 · Aperto';
    const r1 = extractPhoneFromText(pizzeriaCardText, engine.strategies.phone);
    assertEqual(
        r1,
        '050 123 4567',
        "Pizzeria card text 'Antica … 050 123 4567 …' → '050 123 4567' (PRIMARY REGRESSION)"
    );

    // Format that always worked (public admin):
    const adminCardText = 'Comune di Roma · Via Roma 1 · 06 12345678';
    const r2 = extractPhoneFromText(adminCardText, engine.strategies.phone);
    assertTrue(
        r2 !== null && r2.includes('12345678'),
        "Public admin card text → phone extracted (control case unchanged)"
    );

    // Mobile in restaurant card
    const restaurantMobile = 'Pizzeria da Mario · 4,7 · +39 333 123 4567 · Aperto';
    const r3 = extractPhoneFromText(restaurantMobile, engine.strategies.phone);
    assertEqual(
        r3,
        '+39 333 123 4567',
        "Restaurant card with mobile → '+39 333 123 4567'"
    );

    // Compact landline (still must work)
    const compactLandline = 'Bar Pizzeria Anna · Via Carlo Barlassina, 8 · 0295039140';
    const r4 = extractPhoneFromText(compactLandline, engine.strategies.phone);
    assertTrue(
        r4 !== null && r4.replace(/\D/g, '').length >= 9,
        "Compact landline '0295039140' is matched"
    );

    // Italian landline with +39 prefix and spaces
    const prefixedLandline = 'Telefono: +39 02 5830 6292';
    const r5 = extractPhoneFromText(prefixedLandline, engine.strategies.phone);
    assertEqual(
        r5,
        '+39 02 5830 6292',
        "'+39 02 5830 6292' (Telefono prefix + double space)"
    );

    // ============================================================
    // ACCEPTANCE 2: CONFIG.extraction.phone.gmbPatterns (fallback path)
    // ============================================================
    console.log('\n=== Acceptance 2: CONFIG.gmbPatterns (observer.extractPhone fallback) ===');

    const r6 = extractPhoneFromConfig('Pizzeria · 050 123 4567 · Aperto');
    assertEqual(
        r6,
        '050 123 4567',
        "CONFIG fallback handles '050 123 4567' (was US-only before fix)"
    );

    const r7 = extractPhoneFromConfig('Telefono: 02 5830 6292');
    assertTrue(
        r7 !== null && r7.replace(/\D/g, '').includes('5830'),
        "CONFIG fallback handles '02 5830 6292'"
    );

    // ============================================================
    // ACCEPTANCE 3: isValidPhone accepts 9-digit Italian landlines
    // ============================================================
    console.log('\n=== Acceptance 3: isValidPhone min digit count ===');

    assertTrue(
        isValidPhone('06 1234567'),
        "'06 1234567' (9 digits, Rome short landline) accepted"
    );
    assertTrue(
        isValidPhone('06 12345678'),
        "'06 12345678' (10 digits, Rome modern) accepted"
    );
    assertTrue(
        isValidPhone('+39 050 123 4567'),
        "'+39 050 123 4567' accepted"
    );
    assertFalse(
        isValidPhone('06 1234'),
        "'06 1234' (6 digits) STILL rejected"
    );
    assertFalse(
        isValidPhone('1234567890123456'),
        "16-digit string rejected"
    );

    // ============================================================
    // ACCEPTANCE 4: extractDetailFields extracts phone from detail panel
    // ============================================================
    console.log('\n=== Acceptance 4: extractDetailFields phone extraction ===');

    // Mock the minimal DOM surface the function reads (no jsdom required —
    // we shim Element-like objects with the exact attributes/methods used).
    const phoneBtn = {
        getAttribute(name) {
            if (name === 'href') return 'tel:+390258306292';
            if (name === 'aria-label') return 'Telefono: 02 5830 6292';
            return null;
        },
        querySelector(sel) {
            if (sel === '.Io6YTe') {
                return { textContent: '02 5830 6292' };
            }
            return null;
        }
    };
    const detailMock = {
        querySelectorAll(sel) {
            if (sel === 'button[data-item-id^="phone"]') return [phoneBtn];
            return [];
        },
        textContent: '',
        getAttribute() { return null; }
    };

    const det = engine.extractDetailFields(detailMock, 'https://www.google.com/maps/place/Antica+Pizzeria/');
    assertEqual(
        det.phone,
        '+390258306292',
        "extractDetailFields prefers tel: href when present"
    );

    // Fallback to aria-label when href is missing
    const phoneBtnNoHref = {
        getAttribute(name) {
            if (name === 'href') return null;
            if (name === 'aria-label') return 'Telefono: 050 123 4567';
            return null;
        },
        querySelector() { return null; }
    };
    const detailNoHref = {
        querySelectorAll(sel) {
            if (sel === 'button[data-item-id^="phone"]') return [phoneBtnNoHref];
            return [];
        },
        textContent: '',
        getAttribute() { return null; }
    };
    const det2 = engine.extractDetailFields(detailNoHref, '');
    assertEqual(
        det2.phone,
        '050 123 4567',
        "extractDetailFields falls back to aria-label 'Telefono: …'"
    );

    // No phone → null
    const detailEmpty = {
        querySelectorAll() { return []; },
        textContent: '',
        getAttribute() { return null; }
    };
    const det3 = engine.extractDetailFields(detailEmpty, '');
    assertEqual(det3.phone, null, "Empty detail panel → phone null");

    // ============================================================
    // ACCEPTANCE 5: end-to-end normalize → safe round-trip
    // ============================================================
    console.log('\n=== Acceptance 5: end-to-end normalize round-trip ===');

    // Pizzeria with mobile contact (typical case)
    const flow1 = '+39 333 123 4567';
    assertTrue(isValidPhone(flow1), "'+39 333 123 4567' is valid");
    assertEqual(
        normalizePhone(flow1),
        '+39 333 123 4567',
        "'+39 333 123 4567' preserved after normalize"
    );

    // Pizzeria with short landline (post-fix path)
    const flow2 = '06 1234567';
    assertTrue(isValidPhone(flow2), "9-digit Rome landline valid");
    assertEqual(
        normalizePhone(flow2),
        '06 1234567',
        "9-digit landline preserved (no E.164 mangling)"
    );

    // ============================================================
    // RESULTS
    // ============================================================
    console.log(`\n${'='.repeat(60)}`);
    console.log(`RESULTS: ${passed} passed, ${failed} failed`);
    console.log('='.repeat(60));

    if (failed > 0) {
        console.log('\nFAILURES:');
        failures.forEach(f => console.log(f));
        process.exit(1);
    }

    console.log('\nAll tests passed.');
}

runTests().catch((err) => {
    console.error('TEST RUNNER ERROR:', err);
    process.exit(2);
});

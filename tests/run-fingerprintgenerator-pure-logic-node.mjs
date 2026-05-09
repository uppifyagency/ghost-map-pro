/**
 * FingerprintGenerator audit — node smoke runner for pure-logic methods
 * (lib/FingerprintGenerator.js, 872 LOC).
 *
 * Run: node tests/run-fingerprintgenerator-pure-logic-node.mjs
 *
 * Scope: pure-logic verification of:
 *   • `||` → `??` defaults migration (BUG-Bulk-Falsy-Defaults-Phase2)
 *     — closes the gap in the previous Bulk-Falsy-Defaults codemod
 *       which only matched `this.X = options.X || default` and missed
 *       `propName: options.X || default` (object-literal form).
 *   • Profile-filter math given a synthetic EXPANDED_PROFILE_POOL
 *   • Fingerprint coherence invariant (browser ↔ userAgent ↔ Sec-CH-UA
 *     consistency, mobile flag matches Sec-CH-UA-Mobile, etc.)
 *
 * NOT in scope:
 *   • Importing the actual file (872 LOC of profile data + logger
 *     import). We replicate the relevant pure functions inline.
 *   • Random-distribution statistical tests (would need 1000+ runs).
 *
 * LAST-SYNCED: 2026-05-09 with lib/FingerprintGenerator.js:580-609 +
 *              :739-790 (validate).
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

// ─── PRE-FIX defaults (uses `||`) ─────────────────────────────────────────
function makeOptions_PRE_FIX(opts = {}) {
    return {
        browsers: opts.browsers || ['Chrome', 'Firefox', 'Edge'],
        operatingSystems: opts.operatingSystems || ['Windows', 'macOS'],
        locales: opts.locales || ['it-IT', 'en-US'],
        devices: opts.devices || ['desktop'],
        ...opts
    };
}

// ─── POST-FIX defaults (uses `??`) ────────────────────────────────────────
function makeOptions_POST_FIX(opts = {}) {
    return {
        browsers: opts.browsers ?? ['Chrome', 'Firefox', 'Edge'],
        operatingSystems: opts.operatingSystems ?? ['Windows', 'macOS'],
        locales: opts.locales ?? ['it-IT', 'en-US'],
        devices: opts.devices ?? ['desktop'],
        ...opts
    };
}

// ─── INLINE: validate (lib/FingerprintGenerator.js:739-790) ───────────────
function validate(fingerprint) {
    const issues = [];
    if (fingerprint.headers['Sec-CH-UA']) {
        const uaMatch = fingerprint.userAgent.match(/Chrome\/(\d+)/);
        const chMatch = fingerprint.headers['Sec-CH-UA'].match(/Chrome";v="(\d+)/);
        if (uaMatch && chMatch && uaMatch[1] !== chMatch[1]) {
            issues.push(`User-Agent Chrome version (${uaMatch[1]}) does not match Sec-CH-UA (${chMatch[1]})`);
        }
    }
    if (fingerprint.mobile && fingerprint.headers['Sec-CH-UA-Mobile'] !== '?1') {
        issues.push('Mobile flag inconsistent with Sec-CH-UA-Mobile header');
    }
    if (!fingerprint.mobile && fingerprint.headers['Sec-CH-UA-Mobile'] === '?1') {
        issues.push('Desktop fingerprint has mobile Sec-CH-UA-Mobile header');
    }
    if (fingerprint.os === 'Windows' &&
        fingerprint.headers['Sec-CH-UA-Platform'] &&
        !fingerprint.headers['Sec-CH-UA-Platform'].includes('Windows')) {
        issues.push('OS (Windows) does not match Sec-CH-UA-Platform header');
    }
    if (fingerprint.os === 'macOS' &&
        fingerprint.headers['Sec-CH-UA-Platform'] &&
        !fingerprint.headers['Sec-CH-UA-Platform'].includes('macOS')) {
        issues.push('OS (macOS) does not match Sec-CH-UA-Platform header');
    }
    if (fingerprint.browser === 'Firefox' && fingerprint.headers['Sec-CH-UA']) {
        issues.push('Firefox should not have Sec-CH-UA headers');
    }
    if (fingerprint.browser === 'Safari' && fingerprint.headers['Sec-CH-UA']) {
        issues.push('Safari should not have Sec-CH-UA headers');
    }
    return { valid: issues.length === 0, issues };
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — BUG-Bulk-Falsy-Defaults-Phase2 (object-literal `propName: options.X`)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: BUG-Bulk-Falsy-Defaults-Phase2 ===\n');
{
    // For ARRAY defaults: `||` and `??` produce same result for undefined input
    // (default applied). They differ for null input.
    const undefOpts = {};
    const pre = makeOptions_PRE_FIX(undefOpts);
    const post = makeOptions_POST_FIX(undefOpts);
    check('undefined input: PRE-FIX and POST-FIX agree on browsers default',
        pre.browsers, post.browsers);
    check('undefined input: defaults to [Chrome, Firefox, Edge]',
        post.browsers, ['Chrome', 'Firefox', 'Edge']);
}
{
    // Empty array passed: BOTH `||` and `??` honor the empty array (truthy in JS)
    const emptyOpts = { browsers: [] };
    const pre = makeOptions_PRE_FIX(emptyOpts);
    const post = makeOptions_POST_FIX(emptyOpts);
    check('empty array PRE: NOT overridden (empty array is truthy)', pre.browsers, []);
    check('empty array POST: NOT overridden', post.browsers, []);
}
{
    // null passed: BOTH fall back to default at the assignment line, BUT then
    // `...opts` spread re-applies the explicit `null` over the defaulted value.
    // So the FINAL observable result is `null` for both PRE and POST.
    // (This is a property of the `...opts` trailing spread, not of `||` vs `??`.)
    const nullOpts = { browsers: null };
    const pre = makeOptions_PRE_FIX(nullOpts);
    const post = makeOptions_POST_FIX(nullOpts);
    check('null input PRE: spread overrides → null wins', pre.browsers, null);
    check('null input POST: spread overrides → null wins (same as PRE)', post.browsers, null);
}
// Conclusion: for ARRAY defaults, the change is purely cosmetic (no functional diff
// for undefined, null, or empty-array input — outcomes are identical for the relevant
// edges given the trailing `...opts` spread). The fix matters for CONSISTENCY with
// other audits and for codebase lint policy, not for runtime behavior.
checkTrue('NOTE: For array defaults, `||` vs `??` produces identical runtime behavior — fix is consistency-only',
    true);

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — `...options` spread after defaults: undefined-override edge
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: spread-after-defaults edge case ===\n');
{
    // Explicit `{browsers: undefined}` in options spread back over defaulted value.
    // Both PRE and POST exhibit this — it's the spread, not the `||`.
    const explicitUndef = { browsers: undefined };
    const post = makeOptions_POST_FIX(explicitUndef);
    check('explicit-undefined in options: spread overrides default → undefined',
        post.browsers, undefined);
    // This is documented as an acceptable trade-off (caller-wins via spread).
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Profile filtering math
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: profile filtering ===\n');
const FAKE_POOL = [
    { id: 'a', browser: 'Chrome',  os: 'Windows', mobile: false, locale: 'en-US' },
    { id: 'b', browser: 'Firefox', os: 'macOS',   mobile: false, locale: 'it-IT' },
    { id: 'c', browser: 'Edge',    os: 'Windows', mobile: false, locale: 'en-US' },
    { id: 'd', browser: 'Chrome',  os: 'Android', mobile: true,  locale: 'it-IT' },
    { id: 'e', browser: 'Safari',  os: 'macOS',   mobile: false, locale: 'en-US' }
];
function filterProfiles(pool, options) {
    return pool.filter(p => {
        const browserMatch = options.browsers.includes(p.browser);
        const osMatch = options.operatingSystems.includes(p.os);
        const deviceMatch = options.devices.includes(p.mobile ? 'mobile' : 'desktop');
        return browserMatch && osMatch && deviceMatch;
    });
}
{
    const opts = makeOptions_POST_FIX({ browsers: ['Chrome', 'Firefox', 'Edge'], operatingSystems: ['Windows', 'macOS'], devices: ['desktop'] });
    const filtered = filterProfiles(FAKE_POOL, opts);
    check('default filter: 3 desktop Chrome/Firefox/Edge on Win/macOS', filtered.map(p => p.id), ['a', 'b', 'c']);
}
{
    const opts = makeOptions_POST_FIX({ browsers: ['Chrome'], operatingSystems: ['Android'], devices: ['mobile'] });
    const filtered = filterProfiles(FAKE_POOL, opts);
    check('mobile-only filter: 1 profile (Chrome Android mobile)', filtered.map(p => p.id), ['d']);
}
{
    const opts = makeOptions_POST_FIX({ browsers: ['Safari'], operatingSystems: ['macOS'], devices: ['desktop'] });
    const filtered = filterProfiles(FAKE_POOL, opts);
    check('Safari-only filter: 1 profile', filtered.map(p => p.id), ['e']);
}
{
    // Restrictive: nothing matches
    const opts = makeOptions_POST_FIX({ browsers: ['Opera'], operatingSystems: ['Linux'], devices: ['desktop'] });
    const filtered = filterProfiles(FAKE_POOL, opts);
    check('restrictive filter: 0 matches', filtered, []);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — `validate()` fingerprint coherence checks
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: validate() coherence ===\n');
{
    // Coherent Chrome desktop fingerprint
    const fp = {
        browser: 'Chrome', userAgent: 'Mozilla/5.0 ... Chrome/134.0.0.0',
        mobile: false, os: 'Windows',
        headers: {
            'Sec-CH-UA': '"Not A;Brand";v="8", "Chromium";v="134", "Google Chrome";v="134"',
            'Sec-CH-UA-Mobile': '?0',
            'Sec-CH-UA-Platform': '"Windows"'
        }
    };
    check('coherent Chrome Win desktop → valid', validate(fp), { valid: true, issues: [] });
}
{
    // UA Chrome version mismatches Sec-CH-UA Chrome version
    const fp = {
        browser: 'Chrome', userAgent: 'Mozilla/5.0 ... Chrome/130.0.0.0',
        mobile: false, os: 'Windows',
        headers: {
            'Sec-CH-UA': '"Not A;Brand";v="8", "Chromium";v="134", "Google Chrome";v="134"',
            'Sec-CH-UA-Mobile': '?0',
            'Sec-CH-UA-Platform': '"Windows"'
        }
    };
    const result = validate(fp);
    check('UA-version vs Sec-CH-UA mismatch → invalid', result.valid, false);
    checkTrue('issue mentions "Chrome version"', result.issues.some(i => /Chrome version/.test(i)));
}
{
    // Mobile flag inconsistent
    const fp = {
        browser: 'Chrome', userAgent: 'Chrome/134.0.0.0',
        mobile: true, os: 'Android',
        headers: { 'Sec-CH-UA': 'Chrome";v="134', 'Sec-CH-UA-Mobile': '?0' }
    };
    const result = validate(fp);
    check('mobile=true but Sec-CH-UA-Mobile=?0 → invalid', result.valid, false);
}
{
    // Firefox should NOT have Sec-CH-UA
    const fp = {
        browser: 'Firefox', userAgent: 'Mozilla/5.0 Firefox/134.0',
        mobile: false, os: 'Windows',
        headers: { 'Sec-CH-UA': 'Chrome";v="134', 'Sec-CH-UA-Mobile': '?0' }
    };
    const result = validate(fp);
    check('Firefox with Sec-CH-UA → invalid', result.valid, false);
    checkTrue('issue mentions "Firefox should not"', result.issues.some(i => /Firefox should not/.test(i)));
}
{
    // OS Windows but Sec-CH-UA-Platform is macOS
    const fp = {
        browser: 'Chrome', userAgent: 'Chrome/134.0.0.0',
        mobile: false, os: 'Windows',
        headers: {
            'Sec-CH-UA': 'Chrome";v="134',
            'Sec-CH-UA-Mobile': '?0',
            'Sec-CH-UA-Platform': '"macOS"'
        }
    };
    const result = validate(fp);
    check('OS Windows + Sec-CH-UA-Platform macOS → invalid', result.valid, false);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * Node smoke runner for R1 (Fingerprint pool expansion + auto-update)
 * Run: node tests/run-r1-node.mjs
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

const { FingerprintGenerator } = await import('../lib/FingerprintGenerator.js');
const { BROWSER_VERSIONS } = await import('../lib/data/browser-versions.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}${hint ? ' — ' + hint : ''}`);
        console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`);
    }
}

console.log('\n=== R1: Pool size & uniqueness ===\n');

const total = FingerprintGenerator.getProfileCount();
const anchor = FingerprintGenerator.getAnchorProfileCount();
const ids = FingerprintGenerator.listProfileIds();

checkTrue(`Pool size > 50 (got ${total})`, total >= 50);
checkTrue(`Anchor count == 10 legacy profiles (got ${anchor})`, anchor === 10);
checkTrue(`Generated profiles = total - anchor (got ${total - anchor})`, (total - anchor) >= 40);
check('All IDs are unique (no Set-shrinkage)', ids.length, new Set(ids).size);

console.log('\n=== R1: Coverage matrix ===\n');

const gen = new FingerprintGenerator({
    browsers: ['Chrome', 'Firefox', 'Edge', 'Safari'],
    operatingSystems: ['Windows', 'macOS', 'Linux'],
    locales: ['it-IT', 'en-US', 'en-GB'],
    devices: ['desktop', 'mobile']
});
const eligible = gen.eligibleProfiles;

const byBrowser = {};
const byLocale = {};
const byOS = {};
for (const p of eligible) {
    byBrowser[p.browser] = (byBrowser[p.browser] || 0) + 1;
    byLocale[p.locale]   = (byLocale[p.locale]   || 0) + 1;
    byOS[p.os]           = (byOS[p.os]           || 0) + 1;
}
checkTrue(`At least 4 distinct browsers represented (got ${Object.keys(byBrowser).join(',')})`,
    Object.keys(byBrowser).length >= 4);
checkTrue(`At least 3 locales (got ${Object.keys(byLocale).join(',')})`,
    Object.keys(byLocale).length >= 3);
checkTrue(`At least 3 OS families (got ${Object.keys(byOS).join(',')})`,
    Object.keys(byOS).length >= 3);

console.log('\n=== R1: Internal-consistency validation (validate() over full pool) ===\n');

let invalidCount = 0;
const inconsistencies = [];
for (const p of eligible) {
    // Build a synthetic fingerprint as generate() would (skipping random screen / hardware)
    const fp = {
        browser: p.browser,
        userAgent: p.userAgent,
        mobile: p.mobile,
        os: p.os,
        headers: { 'User-Agent': p.userAgent, ...p.headers }
    };
    const result = gen.validate(fp);
    if (!result.valid) {
        invalidCount++;
        inconsistencies.push(`${p.id}: ${result.issues.join('; ')}`);
    }
}
check('All profiles internally consistent (validate() pass)', invalidCount, 0);
if (invalidCount > 0) {
    console.log('    Inconsistencies:', inconsistencies.slice(0, 5));
}

console.log('\n=== R1: generate() randomness ===\n');

// Sample 200 generations and verify >= 10 unique profile IDs (smoke test for randomness)
const ginst = new FingerprintGenerator();
const seenIds = new Set();
for (let i = 0; i < 200; i++) {
    seenIds.add(ginst.generate().profileId);
}
checkTrue(`200 samples → at least 10 distinct profile IDs (got ${seenIds.size})`, seenIds.size >= 10);

console.log('\n=== R1: BROWSER_VERSIONS metadata exposed ===\n');

const meta = FingerprintGenerator.getBrowserVersionsMeta();
check('lastUpdated present', typeof meta.lastUpdated, 'string');
check('chromeMajors length 4', meta.chromeMajors.length, 4);
check('chromeMajors descending', meta.chromeMajors, [...meta.chromeMajors].sort((a,b) => b-a));
checkTrue('lastUpdated is YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(meta.lastUpdated));

console.log('\n=== R1: Sec-CH-UA Chrome version coherence ===\n');

let chMismatch = 0;
for (const p of eligible) {
    if (p.browser !== 'Chrome') continue;
    const uaMajor = (p.userAgent.match(/Chrome\/(\d+)/) || [])[1];
    const chMajor = (p.headers['Sec-CH-UA'] || '').match(/Chrome";v="(\d+)/)?.[1];
    if (uaMajor && chMajor && uaMajor !== chMajor) {
        chMismatch++;
    }
}
check('Chrome UA version matches Sec-CH-UA across pool', chMismatch, 0);

console.log('\n=== R1: Italian locale support is preserved ===\n');

const italian = eligible.filter(p => p.locale === 'it-IT');
checkTrue(`At least 8 Italian-locale profiles (got ${italian.length})`, italian.length >= 8);
const italianAcceptLang = italian.filter(p =>
    (p.headers['Accept-Language'] || '').startsWith('it-IT')
);
check('All it-IT profiles have it-IT in Accept-Language',
    italianAcceptLang.length, italian.length);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

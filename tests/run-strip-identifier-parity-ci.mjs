/**
 * NEW-5 (2026-05-27) — CI parity gate for the 4 copies of
 * `_stripIdentifierPrefix`.
 *
 * After BUG-4 (commit 40a9368) + NEW-3 (commit 52ed9a3), the
 * strip-identifier helper exists in 4 places:
 *
 *   1. lib/EmailExtractor.js          — class method (canonical source,
 *                                       OBS-3 commit 3ce8b1d)
 *   2. offscreen/parser.js            — standalone fn (BUG-4 backport)
 *   3. background/index.js            — standalone fn (BUG-4 backport)
 *   4. background/TabScraperFallback.js — nested fn (NEW-3 backport,
 *                                          inside extractEmailsFromDOM
 *                                          for serialized injection)
 *
 * DEBT-1 (strategic, P2 next sprint) will unify these by making
 * lib/EmailExtractor portable to offscreen + page contexts and
 * collapsing the 4 copies into a single import. Until DEBT-1 lands,
 * this CI gate prevents silent semantic drift across the 4 copies.
 *
 * Strategy:
 *   - Extract each `_stripIdentifierPrefix` function body via regex.
 *   - Wrap in `new Function('email', body)` so we can invoke it.
 *     (The helper is self-contained — uses only built-ins, no
 *     module-scope closures — so eval-extraction is safe.)
 *   - Run a comprehensive fixture suite (~25 inputs spanning CF,
 *     P.IVA, edge cases, defensive) against all 4 implementations.
 *   - Assert byte-equal outputs across all 4.
 *
 * Behavioral parity ≠ byte parity: the 4 copies use slightly different
 * idioms (match-group vs test+slice, `at` vs `atIdx`, etc.) — checking
 * for syntactic identity would false-positive on cosmetic differences.
 * Behavioral parity catches the only kind of drift that actually matters.
 *
 * Run: node tests/run-strip-identifier-parity-ci.mjs
 * CI: this test exits non-zero on ANY drift; wire to pre-commit / CI.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

// ─── Body-extraction helper (brace-matching, comment-aware) ─────────────
function sliceFunctionBody(src, signatureRegex) {
    const m = src.match(signatureRegex);
    if (!m) return null;
    const start = m.index + m[0].length;
    let depth = 1, i = start;
    let inLine = false, inBlock = false, inString = false, stringChar = '';
    while (i < src.length && depth > 0) {
        const c = src[i], next = src[i + 1];
        if (inLine) { if (c === '\n') inLine = false; }
        else if (inBlock) { if (c === '*' && next === '/') { inBlock = false; i++; } }
        else if (inString) { if (c === '\\') i++; else if (c === stringChar) inString = false; }
        else if (c === '/' && next === '/') { inLine = true; i++; }
        else if (c === '/' && next === '*') { inBlock = true; i++; }
        else if (c === '"' || c === "'" || c === '`') { inString = true; stringChar = c; }
        else if (c === '{') depth++;
        else if (c === '}') depth--;
        i++;
    }
    return depth === 0 ? src.slice(start, i - 1) : null;
}

// ─── Load all 4 sources + extract bodies ────────────────────────────────
const sources = {
    'lib/EmailExtractor.js': readFileSync(resolve(repoRoot, 'lib/EmailExtractor.js'), 'utf-8'),
    'offscreen/parser.js': readFileSync(resolve(repoRoot, 'offscreen/parser.js'), 'utf-8'),
    'background/index.js': readFileSync(resolve(repoRoot, 'background/index.js'), 'utf-8'),
    'background/TabScraperFallback.js': readFileSync(resolve(repoRoot, 'background/TabScraperFallback.js'), 'utf-8'),
};

const bodies = {
    'lib/EmailExtractor.js':            sliceFunctionBody(sources['lib/EmailExtractor.js'],
                                            /_stripIdentifierPrefix\s*\(\s*email\s*\)\s*\{/),
    'offscreen/parser.js':              sliceFunctionBody(sources['offscreen/parser.js'],
                                            /function\s+_stripIdentifierPrefix\s*\(\s*email\s*\)\s*\{/),
    'background/index.js':              sliceFunctionBody(sources['background/index.js'],
                                            /function\s+_stripIdentifierPrefix\s*\(\s*email\s*\)\s*\{/),
    'background/TabScraperFallback.js': sliceFunctionBody(sources['background/TabScraperFallback.js'],
                                            /function\s+_stripIdentifierPrefix\s*\(\s*email\s*\)\s*\{/),
};

// ─── Build callable functions from each body ────────────────────────────
const fns = {};
for (const [file, body] of Object.entries(bodies)) {
    if (body === null) {
        console.error(`❌ FATAL: could not extract _stripIdentifierPrefix body from ${file}`);
        process.exit(2);
    }
    try {
        fns[file] = new Function('email', body);
    } catch (e) {
        console.error(`❌ FATAL: body extracted from ${file} failed to compile: ${e.message}`);
        console.error(`---\n${body}\n---`);
        process.exit(2);
    }
}

// ─── Fixture suite — behavioral parity grid ─────────────────────────────
//
// Each fixture is `[input, expected]`. `expected` is what ALL 4 functions
// MUST return (byte-equal). The suite spans:
//   - Italian Codice Fiscale prefix (uppercase, lowercase, with various
//     suffix shapes)
//   - Italian P.IVA prefix (11 digits + suffix)
//   - Pure CF / P.IVA as the entire local-part (preserved — too short to
//     have a residual local-part after strip)
//   - Random / structured non-matching prefixes (must be unchanged)
//   - Defensive: null, undefined, numeric, no-@ string, leading @
//   - Boundary lengths: 10-digit, 12-digit, 15-letter / 17-char CF-shape

const fixtures = [
    // ── Codice Fiscale prefix ───────────────────────────────────────────
    ['GVNRRT64P54A944Oinfo@robertagiovanardi.it',          'info@robertagiovanardi.it'],
    ['gvnrrt64p54a944oinfo@robertagiovanardi.it',          'info@robertagiovanardi.it'],
    ['MRCCST69S43E289Camministrazione@studiomarchini.it',  'amministrazione@studiomarchini.it'],
    ['MRCCST69S43E289C@x.it',                              'MRCCST69S43E289C@x.it'],   // CF only, no suffix
    ['MRCCST69S43E289C0@x.it',                             '0@x.it'],                  // CF + 1-char suffix

    // ── P.IVA prefix ────────────────────────────────────────────────────
    ['01234567890info@example.it',                         'info@example.it'],
    ['01234567890@example.it',                             '01234567890@example.it'],  // P.IVA only
    ['33912345678info@example.com',                        'info@example.com'],        // 11-digit phone collision

    // ── Pass-through (no strip) ─────────────────────────────────────────
    ['info@robertagiovanardi.it',                          'info@robertagiovanardi.it'],
    ['12345678info@example.com',                           '12345678info@example.com'],  // 8 digits < P.IVA
    ['abc123xyz789info@example.com',                       'abc123xyz789info@example.com'],
    ['mario.rossi@studio.it',                              'mario.rossi@studio.it'],
    ['a@b.c',                                              'a@b.c'],
    ['1234567890info@example.com',                         '1234567890info@example.com'], // 10 digits < P.IVA

    // ── Defensive / edge ────────────────────────────────────────────────
    [null, null],
    [undefined, undefined],
    [42, 42],
    [true, true],
    ['', ''],
    ['GVNRRT64P54A944O',  'GVNRRT64P54A944O'],   // no @
    ['@example.com',      '@example.com'],       // leading @
    ['info@', 'info@'],                          // trailing @, no domain — `atIdx > 0` so local extracted but no CF/PIVA prefix; pass through

    // ── Boundary: CF-shape that BREAKS at the 3-digit group ─────────────
    // GVNRRT-64-P-54-A-94X — third digit slot is `X`, regex fails at \d{3}.
    ['GVNRRT64P54A94XYZ@x.it', 'GVNRRT64P54A94XYZ@x.it'],
    // ── Boundary: 7 leading letters break the [A-Za-z]{6}\d{2} junction ──
    ['ABCDEFG12H34I56JKnext@x.it', 'ABCDEFG12H34I56JKnext@x.it'],
    // ── Accepted false-positive (documented in OBS-3): any 16-char string
    //    matching the CF SHAPE will be stripped, including over-greedy
    //    matches where the 16th char is the suffix's first letter. This
    //    fixture pins that behavior so a future regressor narrowing the
    //    regex (e.g. negative lookahead on suffix) doesn't silently change
    //    the contract on the other 3 copies.
    ['GVNRRT64P54A944info@x.it', 'nfo@x.it'],
];

// ─── Run the grid ───────────────────────────────────────────────────────
let totalChecks = 0, drifted = 0, baselineFails = 0;
const driftLog = [];

console.log('\n🧪 NEW-5: 4-way `_stripIdentifierPrefix` parity gate\n');
console.log(`Fixtures: ${fixtures.length} × Implementations: ${Object.keys(fns).length}\n`);

const baselineFile = 'lib/EmailExtractor.js';
const baseline = fns[baselineFile];

for (const [input, expected] of fixtures) {
    totalChecks++;
    const baselineActual = baseline(input);

    // First, confirm the baseline itself matches the spec (catches a
    // regression in lib/EmailExtractor.js).
    const baselineOk = Object.is(baselineActual, expected);
    if (!baselineOk) {
        baselineFails++;
        driftLog.push(`BASELINE FAIL (${baselineFile}): input=${JSON.stringify(input)} expected=${JSON.stringify(expected)} got=${JSON.stringify(baselineActual)}`);
        continue;
    }

    // Then check each other implementation matches the baseline output.
    for (const [file, fn] of Object.entries(fns)) {
        if (file === baselineFile) continue;
        const actual = fn(input);
        if (!Object.is(actual, baselineActual)) {
            drifted++;
            driftLog.push(`DRIFT in ${file}: input=${JSON.stringify(input)} baseline=${JSON.stringify(baselineActual)} got=${JSON.stringify(actual)}`);
        }
    }
}

// ─── Report ─────────────────────────────────────────────────────────────
if (baselineFails === 0 && drifted === 0) {
    console.log(`  ✅ All ${fixtures.length} fixtures pass on all ${Object.keys(fns).length} implementations`);
    console.log(`  ✅ Total parity checks: ${totalChecks * (Object.keys(fns).length - 1)} (fixtures × non-baseline impls)`);
    console.log(`\n━━━ Summary ━━━`);
    console.log(`  ✅ Passed: ${totalChecks * Object.keys(fns).length} (no drift)`);
    console.log(`  ✅ Failed: 0`);
    process.exit(0);
}

console.log(`  ❌ Baseline regressions: ${baselineFails}`);
console.log(`  ❌ 4-way parity drift events: ${drifted}`);
console.log('\nDrift log:');
for (const line of driftLog) console.log('  ' + line);
console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${totalChecks * Object.keys(fns).length - baselineFails - drifted}`);
console.log(`  ❌ Failed: ${baselineFails + drifted}`);
process.exit(1);

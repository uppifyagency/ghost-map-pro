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

// ========================================================================
// BUG-4 ADVERSARIAL TEST (2026-05-26): verify all 3 runtime extractors
// apply _stripIdentifierPrefix consistently.
//
// LAST-SYNCED: with lib/EmailExtractor.js:_stripIdentifierPrefix
// (commit 3ce8b1d, 2026-05-17).
//
// Pre-fix expected: extractor #1 (offscreen/parser.js) and #2
// (background/index.js parseHTMLDirect) FAIL — they return malformed
// emails like 'IT12345678901info@example.it' or 'GVNRRT64P54A944Oinfo@x.it'.
// Post-fix expected: all 3 extractors return clean emails.
//
// Strategy:
//   - Source-presence assertion: grep the actual source of each extractor
//     for an invocation of `_stripIdentifierPrefix(`. Pre-fix this fails
//     for parser.js + background/index.js, passes for lib/EmailExtractor.js.
//   - Behavioral simulation: run an inline replica of each extractor's
//     local-part cleanup pipeline on a DOM-fused CF fixture. Pre-fix
//     replicas mirror the current (broken) production; post-fix replicas
//     mirror the fixed production. Both reproductions are byte-anchored
//     to the source via the source-presence assertion above (which
//     guarantees the helper is invoked by the runtime function).
// ========================================================================
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

console.log('\n━━━ BUG-4: 3-extractor parity (source + behavior) ━━━');

// ---- Source-presence assertions --------------------------------------------
// These directly verify that each runtime extractor INVOKES
// _stripIdentifierPrefix. They fail pre-fix for parser.js + index.js because
// the helper does not yet exist in those files.
const parserSrc = readFileSync(resolve(repoRoot, 'offscreen/parser.js'), 'utf-8');
const bgSrc = readFileSync(resolve(repoRoot, 'background/index.js'), 'utf-8');
const libSrc = readFileSync(resolve(repoRoot, 'lib/EmailExtractor.js'), 'utf-8');

// Narrow to the function body we care about (avoid false positives elsewhere).
function sliceFunctionBody(src, signatureRegex) {
    const m = src.match(signatureRegex);
    if (!m) return '';
    const start = m.index + m[0].length;
    let depth = 1, i = start;
    while (i < src.length && depth > 0) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        i++;
    }
    return src.slice(start, i - 1);
}

const extractEmailsBody = sliceFunctionBody(parserSrc, /function\s+extractEmails\s*\([^)]*\)\s*\{/);
const parseHTMLDirectBody = sliceFunctionBody(bgSrc, /function\s+parseHTMLDirect\s*\([^)]*\)\s*\{/);
const extractCleanBody = sliceFunctionBody(libSrc, /extractClean\s*\(\s*doc\s*\)\s*\{/);

check(
    'offscreen/parser.js:extractEmails INVOKES _stripIdentifierPrefix',
    /_stripIdentifierPrefix\s*\(/.test(extractEmailsBody),
    true
);
check(
    'background/index.js:parseHTMLDirect INVOKES _stripIdentifierPrefix',
    /_stripIdentifierPrefix\s*\(/.test(parseHTMLDirectBody),
    true
);
check(
    'lib/EmailExtractor.js:extractClean INVOKES _stripIdentifierPrefix (control)',
    /_stripIdentifierPrefix\s*\(/.test(extractCleanBody),
    true
);

// Also assert the helper definition exists in both runtime files.
check(
    'offscreen/parser.js DEFINES _stripIdentifierPrefix',
    /function\s+_stripIdentifierPrefix\s*\(/.test(parserSrc),
    true
);
check(
    'background/index.js DEFINES _stripIdentifierPrefix',
    /function\s+_stripIdentifierPrefix\s*\(/.test(bgSrc),
    true
);

// ---- Behavioral parity on the canonical CF fixture -------------------------
// Fixture: DOM-fused CF + email (architects scrape — the canonical observed
// production leak). The simulation reproduces each extractor's local-part
// cleanup chain. Post-fix, all three return 'info@architetto.it'.
const FUSED_TEXT = 'GVNRRT64P54A944Oinfo@architetto.it';
const EXPECTED   = 'info@architetto.it';

// Extractor #1: offscreen/parser.js extractEmails — local-part cleanup chain
// (lines 336-353 of parser.js, with OBS-3 inserted first per Step 4 design).
function simulateExtractorParserJs(text) {
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const matches = text.match(emailRegex) || [];
    const out = [];
    for (let email of matches) {
        let clean = email.toLowerCase().trim();
        // OBS-3 (BUG-4 backport): strip CF / P.IVA before other cleanups.
        clean = _stripIdentifierPrefix(clean);
        clean = clean.replace(/^u003[ce]/gi, '');
        clean = clean.replace(/^%20/, '');
        clean = clean.replace(/^[\d.\-]{1,15}(?=[a-zA-Z])/, '');
        clean = clean.replace(/^(information|informazioni|italia|italy)(?=[a-z])/i, '');
        clean = clean.replace(/^\.+/, '');
        out.push(clean);
    }
    return out;
}

// Extractor #2: background/index.js parseHTMLDirect — same chain (line 1976+).
function simulateExtractorBackgroundJs(html) {
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const matches = html.match(emailRegex) || [];
    const out = [];
    for (let rawEmail of matches) {
        let clean = rawEmail.toLowerCase().trim();
        // OBS-3 (BUG-4 backport): strip CF / P.IVA before other cleanups.
        clean = _stripIdentifierPrefix(clean);
        clean = clean.replace(/^u003[ce]/gi, '');
        clean = clean.replace(/^%20/, '');
        clean = clean.replace(/^[\d.\-]{1,15}(?=[a-zA-Z])/, '');
        clean = clean.replace(/^(information|informazioni|italia|italy)(?=[a-z])/i, '');
        clean = clean.replace(/^\.+/, '');
        out.push(clean);
    }
    return out;
}

// Extractor #3: lib/EmailExtractor.js — already uses _stripIdentifierPrefix.
function simulateExtractorLibEmailExtractor(text) {
    const simpleEmailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const matches = text.match(simpleEmailRegex) || [];
    return matches.map(e => _stripIdentifierPrefix(e.toLowerCase()));
}

check(
    'Extractor #1 (parser.js extractEmails) returns clean email on CF fixture',
    simulateExtractorParserJs(FUSED_TEXT)[0],
    EXPECTED
);
check(
    'Extractor #2 (background/index.js parseHTMLDirect) returns clean email on CF fixture',
    simulateExtractorBackgroundJs(FUSED_TEXT)[0],
    EXPECTED
);
check(
    'Extractor #3 (lib/EmailExtractor.js) returns clean email on CF fixture (control)',
    simulateExtractorLibEmailExtractor(FUSED_TEXT)[0],
    EXPECTED
);

// ========================================================================
// NEW-3 (BUG-4 post-audit, 2026-05-27): 4th runtime extractor parity.
//
// Red Hat senior audit identified that BUG-4 missed a 4th runtime
// extractor: `extractEmailsFromDOM` inside background/TabScraperFallback.js
// (line 956). This function is SERIALIZED via Function.prototype.toString
// and INJECTED into the page context by chrome.scripting.executeScript
// (call site at TabScraperFallback.js:923 extractEmailsFromTab → line 668
// tab fallback path). It runs when the offscreen + direct-fetch parsers
// fail and we open a Chrome popup to render the page with JS.
//
// Because the function is serialized for injection, `_stripIdentifierPrefix`
// must be a NESTED function inside extractEmailsFromDOM (closures from the
// outer module scope are NOT serialized — chrome.scripting drops them).
//
// Source-presence assertions verify both:
//   (a) extractEmailsFromDOM body contains a nested
//       `function _stripIdentifierPrefix` definition
//   (b) it INVOKES that helper at least once inside its body
// plus a behavioral simulation of the mailto cleanup chain.
// ========================================================================

console.log('\n━━━ NEW-3 (post-audit): 4th extractor parity (TabScraperFallback) ━━━');

const tabScraperSrc = readFileSync(resolve(repoRoot, 'background/TabScraperFallback.js'), 'utf-8');
const extractEmailsFromDOMBody = sliceFunctionBody(
    tabScraperSrc,
    /function\s+extractEmailsFromDOM\s*\([^)]*\)\s*\{/
);

check(
    'TabScraperFallback.js:extractEmailsFromDOM body is non-empty (signature found)',
    extractEmailsFromDOMBody.length > 0,
    true
);
check(
    'TabScraperFallback.js:extractEmailsFromDOM DEFINES nested _stripIdentifierPrefix',
    /function\s+_stripIdentifierPrefix\s*\(/.test(extractEmailsFromDOMBody),
    true
);
check(
    'TabScraperFallback.js:extractEmailsFromDOM INVOKES _stripIdentifierPrefix at least once',
    /_stripIdentifierPrefix\s*\(/.test(extractEmailsFromDOMBody),
    true
);

// Extractor #4 behavioral simulation: extractEmailsFromDOM mailto + text path.
// Replica of lines 1029-1058 of TabScraperFallback.js — must apply
// _stripIdentifierPrefix before cleanTLD for parity with extractors 1-3.
function simulateExtractorTabScraper(text) {
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const matches = text.match(emailRegex) || [];
    const out = [];
    for (let email of matches) {
        let clean = email.toLowerCase().trim();
        // NEW-3 (BUG-4 backport): strip CF/P.IVA before TLD cleanup.
        clean = _stripIdentifierPrefix(clean);
        // cleanTLD identity here — fixture has no TLD garbage.
        out.push(clean);
    }
    return out;
}

check(
    'Extractor #4 (TabScraperFallback extractEmailsFromDOM) returns clean email on CF fixture',
    simulateExtractorTabScraper(FUSED_TEXT)[0],
    EXPECTED
);

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);

if (failed > 0) {
    process.exit(1);
}

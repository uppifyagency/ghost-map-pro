/**
 * ATP LOW cluster L-C3 — X3 + X4 + E4 + E6 (export / extraction coherence).
 * Run: node tests/run-atp-low-lc3-x3-x4-e4-e6-node.mjs
 *
 * X4 — lib/SelectorEngine.js `_validateFieldValue(v,'rating')` accepts a
 *   thousands-separated review COUNT that happens to land in [0,5] after
 *   parse (e.g. "1.234" = 1,234 reviews → mis-read as rating 1.2; "3.25" → 3.3).
 *   A Maps rating is ALWAYS single-decimal ("4,7").
 *   CONTRACT: reject a value whose fractional part has > 1 digit (single-decimal
 *   only); keep accepting genuine ratings ("4,7"→"4.7", "5"→"5.0").
 *
 * E4 — lib/ExportAPI.js exportAsJSON emits `emailScraped:true` with an empty
 *   email and NO derived status → a consumer can't tell "scraped, no email" from
 *   "not yet scraped".
 *   CONTRACT: each JSON business record carries `scrapeStatus` from the SSOT
 *   deriveScrapeStatus(b, cleanedEmail).
 *
 * X3 — the JSON export spreads `{...b}`, carrying reviewCount/hoursRaw that the
 *   CSV treats as DB-only ("Balanced Abstraction: leaky export"). Reconciled
 *   per the tracker's own note ("outside the CSV UI; present in JSON"): the JSON
 *   export is the FULL-FIDELITY record BY DESIGN (those are useful lead
 *   attributes), made self-describing by the E4 scrapeStatus. The contract:
 *   the spread stays (no field-stripping) AND the intent is documented.
 *
 * E6 — ui/failed-modal.js categorizeFailure() uses RAW `business.email`
 *   truthiness (~:144), so a business whose only emails are blacklisted/garbage
 *   (cleanEmailsForCsv → '') is NOT counted as failed → undercount vs the
 *   authoritative CSV. failed-modal was a classic script (no SSOT import).
 *   CONTRACT: failed-modal is an ES module importing the SSOT cleanEmailsForCsv,
 *   categorizeFailure keys off the CLEANED email, and sidepanel.html loads it
 *   with type="module". (Static/text verification only — the modal DOM
 *   rendering is not exercised headless.)
 *
 * LAST-SYNCED: 2026-07-17 with lib/SelectorEngine.js:384-392,
 *   lib/ExportAPI.js exportAsJSON (~:792-810), lib/exportSanitize.js
 *   deriveScrapeStatus, ui/failed-modal.js categorizeFailure (~:141-150),
 *   ui/sidepanel.html:730.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const failures = [];
const eq = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const ok = (label, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(label + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
};

// ═══ X4 — rating validator rejects thousands-separated counts ══════════════
console.log('\nX4 — SelectorEngine rating validator single-decimal only');
{
    const mod = await import('../lib/SelectorEngine.js');
    const SelectorEngine = mod.SelectorEngine || mod.default;
    const e = new SelectorEngine();
    const rate = (v) => e._validateFieldValue(v, 'rating');
    // THE X4 bug: a thousands-separated count in [1000,5999] slips through.
    eq('x4a "1.234" (1,234 reviews) rejected as a rating', rate('1.234'), null);
    eq('x4b "3.25" (2-decimal, not a rating) rejected', rate('3.25'), null);
    eq('x4c "4.999" rejected (3 decimals)', rate('4.999'), null);
    // Guards — genuine single-decimal ratings still accepted:
    eq('x4d "4,7" → "4.7" (IT comma)', rate('4,7'), '4.7');
    eq('x4e "4.7" → "4.7"', rate('4.7'), '4.7');
    eq('x4f "5" → "5.0" (whole rating)', rate('5'), '5.0');
    eq('x4g "0" → "0.0"', rate('0'), '0.0');
    eq('x4h out-of-range "6" still rejected', rate('6'), null);
}

// ═══ E4 + X3 — JSON export is self-describing & full-fidelity ═══════════════
console.log('\nE4 + X3 — exportAsJSON scrapeStatus + full-fidelity spread');
{
    // E4 behavioural guard — the SSOT status derivation the export must use.
    const { deriveScrapeStatus } = await import('../lib/exportSanitize.js');
    eq('e4-guard scraped + empty email → "no_email" (not ambiguous)',
        deriveScrapeStatus({ emailScraped: true, email: '' }, ''), 'no_email');
    eq('e4-guard not scraped → "pending"',
        deriveScrapeStatus({ emailScraped: false }, ''), 'pending');

    // E4 + X3 structural — exportAsJSON's record map.
    const src = readFileSync(join(ROOT, 'lib/ExportAPI.js'), 'utf8');
    const jsonIdx = src.indexOf('exportAsJSON');
    ok('e4-guard exportAsJSON found', jsonIdx !== -1);
    const body = src.slice(jsonIdx, jsonIdx + 2500);
    ok('e4a each JSON record carries a derived scrapeStatus',
        /scrapeStatus\s*:\s*deriveScrapeStatus\(/.test(body), body.replace(/\s+/g, ' ').slice(0, 400));
    ok('x3a JSON export stays full-fidelity (spreads the whole record, no field-strip)',
        /\.\.\.b\b/.test(body));
    ok('x3b full-fidelity intent is documented (X3)',
        /X3\b/.test(body));
}

// ═══ E6 — failed-modal counts failures via the CLEANED email (SSOT) ════════
console.log('\nE6 — failed-modal categorizeFailure uses cleaned email');
{
    const src = readFileSync(join(ROOT, 'ui/failed-modal.js'), 'utf8');
    ok('e6a failed-modal imports the SSOT cleanEmailsForCsv',
        /import\s*\{[^}]*cleanEmailsForCsv[^}]*\}\s*from\s*['"][^'"]*exportSanitize\.js['"]/.test(src));
    // S11 (2026-08-18): categorizeFailure moved VERBATIM from ui/failed-modal.js
    // to lib/failedCategories.js so the SW get_failed_businesses action can share
    // it. The E6 CONTRACT is unchanged (cleaned-email SSOT) — the body pins below
    // now read the lib file, and the modal must import the shared function.
    ok('e6-s11 failed-modal imports the shared categorizeFailure (lib/failedCategories.js)',
        /import\s*\{[^}]*categorizeFailure[^}]*\}\s*from\s*['"]\.\.\/lib\/failedCategories\.js['"]/.test(src));
    const catSrc = readFileSync(join(ROOT, 'lib/failedCategories.js'), 'utf8');
    // categorizeFailure must key off the CLEANED email, not raw business.email truthiness.
    const fnIdx = catSrc.indexOf('function categorizeFailure');
    ok('e6-guard categorizeFailure found', fnIdx !== -1);
    const fn = catSrc.slice(fnIdx, fnIdx + 700);
    ok('e6b categorizeFailure derives hasEmail from cleanEmailsForCsv (not raw business.email)',
        /cleanEmailsForCsv\(\s*business\.email\s*\)/.test(fn),
        fn.replace(/\s+/g, ' ').slice(0, 300));
    ok('e6c no raw `business.email && business.email.trim()` truthiness left in categorizeFailure',
        !/business\.email\s*&&\s*business\.email\.trim\(\)\s*!==\s*''/.test(fn));

    // sidepanel.html must load failed-modal as a module (so the import resolves).
    const html = readFileSync(join(ROOT, 'ui/sidepanel.html'), 'utf8');
    ok('e6d sidepanel.html loads failed-modal.js as type="module"',
        /<script[^>]*type=["']module["'][^>]*src=["']failed-modal\.js["']|<script[^>]*src=["']failed-modal\.js["'][^>]*type=["']module["']/.test(html),
        (html.match(/<script[^>]*failed-modal\.js[^>]*>/) || [''])[0]);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) { console.log('\nFailures:'); failures.forEach(f => console.log('  - ' + f)); }
process.exit(failed > 0 ? 1 : 0);

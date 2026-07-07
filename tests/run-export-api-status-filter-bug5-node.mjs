/**
 * BUG-5 #5.1 (2026-07-07) — the "status that lies" class + divergent weak email
 * filter, alive in lib/ExportAPI.js (the API-gated export path).
 *
 * Pre-fix defects (rimanenze.md #5.1):
 *   1. exportAsCSV derived Scrape Status from the RAW b.email
 *      (`emailScraped ? (b.email ? 'success' : 'no_email') : 'pending'`) while the
 *      Email cell was filtered — so a record whose only address was blacklisted
 *      (office@yourcompany.com) exported an EMPTY Email cell but 'success'. Lie.
 *   2. ExportAPI's LOCAL cleanEmails() was a DIVERGENT, weaker filter: a hardcoded
 *      list WITHOUT the CONFIG blacklist (yourcompany.com / leggimenu.it passed)
 *      AND substring match (`domain.includes('test.com')` wrongly dropped
 *      info@ecotest.com — the EXP-02 regression already fixed on the UI path).
 *
 * Fix: extract the canonical helpers to lib/exportSanitize.js (SSOT, lib-layer)
 * and have BOTH background/data-exporter.js and lib/ExportAPI.js use
 * cleanEmailsForCsv + deriveScrapeStatus. This test pins the SSOT semantics and
 * source-pins that ExportAPI no longer hand-rolls the status or the weak filter.
 *
 * Run: node tests/run-export-api-status-filter-bug5-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

globalThis.chrome = globalThis.chrome || { runtime: { getManifest: () => ({ version: '1.0.0-test', name: 'test' }) } };

const { cleanEmailsForCsv, deriveScrapeStatus } = await import('../lib/exportSanitize.js');

let passed = 0, failed = 0;
const eq = (label, actual, expected) => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

console.log('\n=== BUG-5 #5.1: ExportAPI reuses the canonical filter + honest status ===\n');

console.log('SSOT semantics (CONFIG blacklist, suffix-match, honest status):');
{
    // CONFIG blacklist filtering (the local list missed these).
    eq('blacklisted office@yourcompany.com filtered', cleanEmailsForCsv('office@yourcompany.com'), '');
    eq('blacklisted info@leggimenu.it filtered', cleanEmailsForCsv('info@leggimenu.it'), '');
    // EXP-02: suffix-match must NOT drop a look-alike (substring match wrongly did).
    eq('look-alike info@ecotest.com SURVIVES (suffix-match, not substring)',
        cleanEmailsForCsv('info@ecotest.com'), 'info@ecotest.com');
    // Mixed: only the usable address survives.
    eq('mixed list keeps only the usable address',
        cleanEmailsForCsv('office@yourcompany.com, info@realbar.it'), 'info@realbar.it');
}

console.log('\nHonest status (derived from the POST-filter email, not raw):');
{
    const allBlacklisted = { emailScraped: true, email: 'office@yourcompany.com' };
    const cleaned = cleanEmailsForCsv(allBlacklisted.email);
    eq('all-blacklisted → Email cell empty', cleaned, '');
    eq('all-blacklisted → status no_email (NOT the "success" lie)', deriveScrapeStatus(allBlacklisted, cleaned), 'no_email');

    const real = { emailScraped: true, email: 'info@realbar.it' };
    eq('usable email → success', deriveScrapeStatus(real, cleanEmailsForCsv(real.email)), 'success');
    const pending = { emailScraped: false };
    eq('not scraped → pending', deriveScrapeStatus(pending, ''), 'pending');
}

console.log('\nSource-pin: ExportAPI wiring uses the SSOT, not the divergent locals:');
{
    const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');
    ok('ExportAPI imports cleanEmailsForCsv from exportSanitize',
        /import\s*\{[^}]*cleanEmailsForCsv[^}]*\}\s*from\s*['"]\.\/exportSanitize\.js['"]/.test(src));
    ok('ExportAPI imports deriveScrapeStatus from exportSanitize',
        /import\s*\{[^}]*deriveScrapeStatus[^}]*\}\s*from\s*['"]\.\/exportSanitize\.js['"]/.test(src));
    ok('the lying inline status expression is GONE',
        !/emailScraped\s*\?\s*\(\s*b\.email\s*\?\s*['"]success['"]/.test(src),
        'status must come from deriveScrapeStatus(b, cleanedEmail)');
    ok('the divergent local cleanEmails() is no longer defined',
        !/function\s+cleanEmails\s*\(/.test(src),
        'the weak substring/no-blacklist filter must be removed');
    ok('exportAsCSV calls deriveScrapeStatus', /deriveScrapeStatus\s*\(/.test(src));
}

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

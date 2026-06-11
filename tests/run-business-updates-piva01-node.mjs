/**
 * PIVA-01 regression — buildBusinessUpdates() must never clobber existing
 * partitaIva / codiceFiscale / social on a failed or empty re-scrape.
 *
 * Root cause (AUDIT_REPORT_2026-06-09.md): updateBusiness() is a full `put`,
 * and the old inline `updates` objects always included
 * `partitaIva: ...||null, codiceFiscale: ...||null, social: socialLinks`.
 * A failed re-scrape (Retry Failed on a P.IVA-only business) therefore wiped
 * valid enrichment. This runner pins the fixed semantics.
 *
 * Run: node tests/run-business-updates-piva01-node.mjs
 */
import { buildBusinessUpdates } from '../lib/businessUpdates.js';

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`); }
};
const ok = (label, cond) => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}`); }
};

// A business enriched by a previous successful run.
const stored = {
    id: 'biz1', title: 'Bar Roma', website: 'https://barroma.it',
    partitaIva: '01234567890', codiceFiscale: 'RSSMRA80A01H501U',
    social: { facebook: 'https://facebook.com/barroma' },
    email: 'info@barroma.it',
};

console.log('\n=== PIVA-01: failed re-scrape preserves prior enrichment ===');
{
    const updates = buildBusinessUpdates({
        emailList: [], socialLinks: {},
        italianTaxCodes: { partitaIva: null, codiceFiscale: null },
        scrapedFrom: null, lastError: new Error('fetch failed'),
    });
    ok('omits partitaIva key when not found', !('partitaIva' in updates));
    ok('omits codiceFiscale key when not found', !('codiceFiscale' in updates));
    ok('omits social key when empty', !('social' in updates));
    eq('records scrapeError when no email', updates.scrapeError, 'fetch failed');
    ok('still marks emailScraped', updates.emailScraped === true);
    eq('scrapedFrom falls back to failed', updates.scrapedFrom, 'failed');

    const merged = { ...stored, ...updates };
    eq('merge PRESERVES partitaIva', merged.partitaIva, '01234567890');
    eq('merge PRESERVES codiceFiscale', merged.codiceFiscale, 'RSSMRA80A01H501U');
    eq('merge PRESERVES social', merged.social, { facebook: 'https://facebook.com/barroma' });
}

console.log('\n=== PIVA-01: successful enrichment writes the new values ===');
{
    const updates = buildBusinessUpdates({
        emailList: ['nuovo@barroma.it'],
        socialLinks: { instagram: 'https://instagram.com/barroma' },
        italianTaxCodes: { partitaIva: '99999999999', codiceFiscale: null },
        scrapedFrom: 'https://barroma.it/contatti',
    });
    eq('found P.IVA written', updates.partitaIva, '99999999999');
    ok('absent C.F. omitted (not nulled)', !('codiceFiscale' in updates));
    eq('found social written', updates.social, { instagram: 'https://instagram.com/barroma' });
    eq('email written', updates.email, 'nuovo@barroma.it');
    // FORENSIC-2026-06-10 Fase 0 (RES-2): on success scrapeError is now
    // explicitly null — the full put must overwrite a stale error from a
    // previous failed run, or getFailedBusinesses re-lists the business
    // forever. (Pre-fix this asserted the key was absent.)
    eq('scrapeError cleared (null) when email found', updates.scrapeError, null);
    eq('scrapedFrom recorded', updates.scrapedFrom, 'https://barroma.it/contatti');
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

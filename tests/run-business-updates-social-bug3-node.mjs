/**
 * BUG-3 regression — social null-clobbering on re-scrape.
 *
 * Root cause (adversarial review 2026-07-07):
 *   1. offscreen/parser.js extractSocialLinks() ALWAYS returns a 6-key object
 *      (facebook/instagram/twitter/linkedin/youtube/tiktok) with null for the
 *      platforms it did not find. So `Object.keys(socialLinks).length > 0` in
 *      buildBusinessUpdates was ALWAYS true and `updates.social` was written
 *      with the null-filled object on every successful scrape — and since
 *      updateBusiness() is a full put, `{ ...business, ...updates }` replaced
 *      the WHOLE stored social object, erasing socials found by previous runs.
 *   2. Even with some socials found, `updates.social = socialLinks` replaced
 *      the entire snapshot.social — keys found in a previous run but not in
 *      this one were dropped.
 *   3. Intra-job, email-scraper-v2.js merged tab-fallback socials with a raw
 *      spread `{ ...socialLinks, ...tabResult.socialLinks }` (null keys
 *      overwrite found values) and page-loop results with plain overwrites.
 *
 * Fixed semantics (this runner pins them):
 *   - a found (non-null) social value is always written/updated;
 *   - a not-found (null) key NEVER overwrites an existing value (neither the
 *     DB value from previous runs nor an intra-job value);
 *   - an all-null social object produces NO `social` key in updates;
 *   - `updates.social`, when present, is merged per-key with the snapshot's
 *     existing social (buildBusinessUpdates receives `existingSocial`).
 *
 * Run: node tests/run-business-updates-social-bug3-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildBusinessUpdates } from '../lib/businessUpdates.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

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

// Exactly what offscreen/parser.js extractSocialLinks() returns for a site
// with NO social links: 6 keys, all null.
const parserAllNull = {
    facebook: null, instagram: null, twitter: null,
    linkedin: null, youtube: null, tiktok: null,
};

// A business enriched by a previous successful run.
const stored = {
    id: 'biz1', title: 'Bar Roma', website: 'https://barroma.it',
    social: { facebook: 'https://facebook.com/barroma' },
    email: 'info@barroma.it',
};

console.log('\n=== BUG-3.1: parser all-null social object must NOT clobber stored social ===');
{
    const updates = buildBusinessUpdates({
        emailList: ['info@barroma.it'],
        socialLinks: parserAllNull, // successful scrape, site simply has no socials
        italianTaxCodes: { partitaIva: null, codiceFiscale: null },
        scrapedFrom: 'https://barroma.it',
        existingSocial: stored.social,
    });
    ok('all-null social object omitted from updates', !('social' in updates));
    const merged = { ...stored, ...updates };
    eq('full-put merge PRESERVES stored social', merged.social,
        { facebook: 'https://facebook.com/barroma' });
}

console.log('\n=== BUG-3.2: 1 found + 5 nulls merges with snapshot social (no null keys) ===');
{
    const updates = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...parserAllNull, instagram: 'https://instagram.com/barroma' },
        scrapedFrom: 'https://barroma.it',
        existingSocial: stored.social,
    });
    ok('social present in updates when something was found', 'social' in updates);
    eq('found value written', updates.social?.instagram, 'https://instagram.com/barroma');
    eq('snapshot facebook preserved in updates.social', updates.social?.facebook,
        'https://facebook.com/barroma');
    ok('no null keys leak into updates.social',
        updates.social && Object.values(updates.social).every(v => v != null));
    const merged = { ...stored, ...updates };
    eq('full-put merge keeps both platforms', merged.social, {
        facebook: 'https://facebook.com/barroma',
        instagram: 'https://instagram.com/barroma',
    });
}

console.log('\n=== BUG-3.3: record WITHOUT a social field (existingSocial undefined) ===');
{
    const updates = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...parserAllNull, twitter: 'https://x.com/barroma' },
        existingSocial: undefined,
    });
    eq('only the found key is written', updates.social, { twitter: 'https://x.com/barroma' });
}

console.log('\n=== BUG-3.4: legacy social with extra non-null key + polluted null keys ===');
{
    const legacy = {
        pinterest: 'https://pinterest.com/barroma', // platform no longer scraped
        facebook: null,                             // null pollution from pre-fix runs
    };
    const updates = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...parserAllNull, instagram: 'https://instagram.com/barroma' },
        existingSocial: legacy,
    });
    eq('legacy non-null key preserved', updates.social?.pinterest, 'https://pinterest.com/barroma');
    ok('legacy null pollution dropped', !('facebook' in (updates.social || {})));
    eq('found key written', updates.social?.instagram, 'https://instagram.com/barroma');
}

console.log('\n=== BUG-3.5: invariants that already held pre-fix (guard against regressions) ===');
{
    // Found value must UPDATE a differing existing value (found always wins).
    const u1 = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...parserAllNull, facebook: 'https://facebook.com/barroma-new' },
        existingSocial: { facebook: 'https://facebook.com/barroma-old' },
    });
    eq('found value overwrites existing value', u1.social?.facebook,
        'https://facebook.com/barroma-new');

    // Multi-link platforms come back as arrays (BLOCK-9/MED-011) — arrays are "found".
    const u2 = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...parserAllNull, facebook: ['https://facebook.com/a', 'https://facebook.com/b'] },
        existingSocial: undefined,
    });
    eq('array value treated as found', u2.social?.facebook,
        ['https://facebook.com/a', 'https://facebook.com/b']);

    // Truly empty object (tab-path shape) stays omitted.
    const u3 = buildBusinessUpdates({ emailList: [], socialLinks: {}, existingSocial: stored.social });
    ok('empty {} social omitted', !('social' in u3));
    // No socialLinks arg at all.
    const u4 = buildBusinessUpdates({ emailList: [] });
    ok('missing socialLinks omitted', !('social' in u4));
}

console.log('\n=== BUG-3.6: mergeSocialLinks — intra-job accumulator semantics ===');
{
    let mergeSocialLinks = null;
    try {
        ({ mergeSocialLinks } = await import('../lib/businessUpdates.js'));
    } catch { /* handled below */ }
    ok('mergeSocialLinks exported from lib/businessUpdates.js',
        typeof mergeSocialLinks === 'function');
    if (typeof mergeSocialLinks === 'function') {
        // homepage found facebook; contact page (with the email) found nothing →
        // parser all-null object must not wipe facebook.
        const afterHomepage = mergeSocialLinks({}, { ...parserAllNull, facebook: 'https://facebook.com/x' });
        eq('found key accumulated (sparse, no nulls)', afterHomepage, { facebook: 'https://facebook.com/x' });
        const afterContact = mergeSocialLinks(afterHomepage, parserAllNull);
        eq('all-null incoming never clobbers accumulated values', afterContact,
            { facebook: 'https://facebook.com/x' });
        // later page finds instagram → accumulates alongside facebook.
        const afterMore = mergeSocialLinks(afterContact, { ...parserAllNull, instagram: 'https://instagram.com/x' });
        eq('later finds accumulate', afterMore,
            { facebook: 'https://facebook.com/x', instagram: 'https://instagram.com/x' });
        // incoming found value replaces base value for the same key.
        eq('incoming found value wins per-key',
            mergeSocialLinks({ facebook: 'old' }, { facebook: 'new' }), { facebook: 'new' });
        // null/undefined inputs are safe.
        eq('null-safe', mergeSocialLinks(null, undefined), {});
    }
}

console.log('\n=== BUG-3.7: email-scraper-v2.js call sites use the safe merge (source pin) ===');
{
    const src = readFileSync(resolve(repoRoot, 'background/email-scraper-v2.js'), 'utf-8');

    // The raw spread that let tab-fallback null keys overwrite found values.
    ok('no raw spread of tabResult.socialLinks over socialLinks',
        !/\{\s*\.\.\.socialLinks\s*,\s*\.\.\.tabResult\.socialLinks\s*\}/.test(src));
    // The plain overwrites in the homepage / page-loop paths.
    ok('no plain overwrite from homepageResult.socialLinks',
        !/socialLinks\s*=\s*homepageResult\.socialLinks\s*;/.test(src));
    ok('no plain overwrite from result.socialLinks',
        !/socialLinks\s*=\s*result\.socialLinks\s*;/.test(src));
    // The safe accumulator is actually used at the capture sites.
    const mergeCalls = (src.match(/socialLinks\s*=\s*mergeSocialLinks\s*\(/g) || []).length;
    ok(`mergeSocialLinks used at >= 3 capture sites (found ${mergeCalls})`, mergeCalls >= 3);

    // BUG-3 #3.1 / BUG-4 #4.3 (2026-07-07): the save sites must resolve the social
    // (and P.IVA raw) merge against the CURRENT db record read INSIDE the merge
    // transaction — NOT the stale job-start snapshot. So they use the FUNCTION form
    // updateBusinessMerge(key, (current) => buildBusinessUpdates({… existingSocial:
    // current?.social …}), business). A save built from `business.social` (snapshot)
    // would drop a platform a concurrent worker wrote after the snapshot.
    ok('no save site builds from the STALE snapshot existingSocial: business.social',
        !/existingSocial\s*:\s*business\.social/.test(src),
        'must read current?.social inside the tx, not the job-start snapshot');
    const currentSocialArgs = (src.match(/existingSocial\s*:\s*current\?\.social/g) || []).length;
    ok(`>=3 save sites read existingSocial: current?.social (found ${currentSocialArgs})`,
        currentSocialArgs >= 3);
    const currentPivaArgs = (src.match(/existingPartitaIva\s*:\s*current\?\.partitaIva/g) || []).length;
    ok(`>=3 save sites pass existingPartitaIva: current?.partitaIva (found ${currentPivaArgs})`,
        currentPivaArgs >= 3);
}

console.log('\n=== BUG-4 #4.3 / social seam: buildBusinessUpdates merges over CURRENT social ===');
{
    // Concurrent writer added `instagram` to the DB AFTER the job snapshot; this
    // run only re-found facebook. Passing the CURRENT social (as the function-form
    // save now does) must preserve instagram.
    const u = buildBusinessUpdates({
        emailList: ['info@x.it'],
        socialLinks: { facebook: 'https://facebook.com/x2' },
        existingSocial: { facebook: 'https://facebook.com/x', instagram: 'https://instagram.com/x' },
    });
    eq('found facebook refreshed', u.social.facebook, 'https://facebook.com/x2');
    eq('concurrently-added instagram preserved (read from current)', u.social.instagram, 'https://instagram.com/x');
}

console.log('\n=== BUG-8 P2: a run finding only a raw P.IVA must NOT pollute col 54 when a valid P.IVA already exists ===');
{
    // This run parsed only an invalid candidate; the CURRENT record already holds a
    // checksum-valid P.IVA. Writing the raw would show a valid col 6 + noise col 54.
    const polluting = buildBusinessUpdates({
        emailList: [],
        italianTaxCodes: { partitaIva: null, partitaIvaRaw: '12345678901' },
        existingPartitaIva: '12345678903',   // valid P.IVA already stored
    });
    ok('no partitaIvaRaw written when a valid P.IVA already exists', !('partitaIvaRaw' in polluting));

    // Contrast: no existing valid P.IVA → the raw IS surfaced (BUG-8 #8.1 intent).
    const surfacing = buildBusinessUpdates({
        emailList: [],
        italianTaxCodes: { partitaIva: null, partitaIvaRaw: '12345678901' },
        existingPartitaIva: null,
    });
    eq('raw surfaced when no valid P.IVA exists', surfacing.partitaIvaRaw, '12345678901');
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

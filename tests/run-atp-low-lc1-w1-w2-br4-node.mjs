/**
 * ATP LOW cluster L-C1 — W1 + W2 + BR-4 (data-integrity on write paths).
 * Run: node tests/run-atp-low-lc1-w1-w2-br4-node.mjs
 *
 * W1 — lib/businessUpdates.js social merge is REPLACE-per-platform, not UNION:
 *   `buildBusinessUpdates:89` = `{ ...pickFoundSocial(existingSocial), ...found }`
 *   and `mergeSocialLinks:148` = `{ ...pickFoundSocial(base), ...pickFoundSocial(incoming) }`.
 *   Run 1 stored `instagram:[urlHome,urlContact]`; run 2 (stopOnFirstSuccess)
 *   re-found only `[urlHome]` → replace drops urlContact. No concurrency needed.
 *   CONTRACT (reconciled with the pinned BUG-3 invariant "found scalar wins"):
 *     union per platform ONLY when EITHER side is an array (multi-link
 *     platforms) so a subset re-scrape can't drop an acquired URL; pure
 *     scalar-vs-scalar keeps "found wins" (BUG-3.5). Exposed as a single SSOT
 *     `mergeSocialMaps(base, incoming)` consumed by BOTH seams.
 *
 * W2 — background/index.js `_doEnrichmentMerge` passes `existing` as the
 *   updateBusinessMerge fallback. If the row was deleted between the read and
 *   the merge tx (e.g. "Clear all" during an in-flight enrichment), db.js:1130
 *   `base = current || fallbackRecord` RESURRECTS the deleted row → 1 ghost.
 *   Enrichment is pure hole-fill and must NEVER create a row.
 *   CONTRACT: the enrichment merge passes `null` (not `existing`) as fallback,
 *   so a deleted row stays deleted (db.js already no-ops on a null base:1131).
 *
 * BR-4 — background/index.js post-save drain calls
 *   `enrichmentRetryQueue.takeIfReady(dbKey)` (which DROPS the entry + clears
 *   its retry timers) THEN merges; on merge throw the catch only `warn`s → the
 *   enrichment is lost (contrast `_fireRetry`, which drops only on success).
 *   CONTRACT: the onRetry handler is a shared reference, and the post-save
 *   drain catch RE-ENQUEUES the payload so the timer retries still get a
 *   chance (the queue's same-key enqueue merges fields — no data loss).
 *
 * LAST-SYNCED: 2026-07-17 with lib/businessUpdates.js:52-149,
 *   background/index.js _doEnrichmentMerge (~1638-1662) + post-save drain
 *   (~1527-1539) + enqueue site (~1608-1614), lib/enrichmentRetryQueue.js.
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

const allNull = { facebook: null, instagram: null, twitter: null, linkedin: null, youtube: null, tiktok: null };

// ═══ W1 — social union preserves acquired multi-link URLs ═══════════════════
console.log('\nW1 — social merge UNION for arrays, found-wins for scalars');
{
    const mod = await import('../lib/businessUpdates.js');
    const { buildBusinessUpdates, mergeSocialLinks } = mod;
    ok('w1a mergeSocialMaps SSOT exported', typeof mod.mergeSocialMaps === 'function');

    // THE W1 loss: stored instagram is a 2-URL array; this run re-found only the
    // first. Replace drops urlContact; UNION must keep both.
    const u = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...allNull, instagram: ['https://instagram.com/home'] },
        existingSocial: { instagram: ['https://instagram.com/home', 'https://instagram.com/contact'] },
    });
    eq('w1b array subset re-scrape KEEPS the previously-acquired URL',
        u.social?.instagram,
        ['https://instagram.com/home', 'https://instagram.com/contact']);

    // mergeSocialLinks (intra-job accumulator) unions arrays too: page A found
    // [a]; page B found [a,b]. Neither URL may be lost.
    if (typeof mergeSocialLinks === 'function') {
        const acc = mergeSocialLinks(
            { instagram: ['https://instagram.com/a'] },
            { ...allNull, instagram: ['https://instagram.com/a', 'https://instagram.com/b'] });
        eq('w1c intra-job array accumulation unions (no loss, deduped)',
            acc.instagram, ['https://instagram.com/a', 'https://instagram.com/b']);
    }

    // Reconciliation guards — the pinned BUG-3.5 invariants must STILL hold:
    const scalar = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...allNull, facebook: 'https://facebook.com/new' },
        existingSocial: { facebook: 'https://facebook.com/old' },
    });
    eq('w1d scalar-vs-scalar: found still wins (BUG-3.5 preserved)',
        scalar.social?.facebook, 'https://facebook.com/new');

    const singleSided = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...allNull, instagram: 'https://instagram.com/x' },
        existingSocial: { facebook: 'https://facebook.com/x' },
    });
    eq('w1e single-sided platforms preserved (BUG-3.2 preserved)',
        singleSided.social, { facebook: 'https://facebook.com/x', instagram: 'https://instagram.com/x' });

    // Dedup: found array already contains the stored URL → no duplicate.
    const dedup = buildBusinessUpdates({
        emailList: [],
        socialLinks: { ...allNull, instagram: ['https://instagram.com/home'] },
        existingSocial: { instagram: 'https://instagram.com/home' },
    });
    eq('w1f mixed scalar-existing + array-found unions & dedups',
        dedup.social?.instagram, 'https://instagram.com/home');
}

// ═══ W2 — enrichment merge must not resurrect a deleted row ═════════════════
console.log('\nW2 — _doEnrichmentMerge passes null fallback (no resurrect)');
{
    const src = readFileSync(join(ROOT, 'background/index.js'), 'utf8');
    const fnIdx = src.indexOf('async function _doEnrichmentMerge');
    ok('w2-guard _doEnrichmentMerge found', fnIdx !== -1);
    const fnEnd = src.indexOf('\nasync function', fnIdx + 10);
    const fn = src.slice(fnIdx, fnEnd === -1 ? fnIdx + 2000 : fnEnd);
    // The updateBusinessMerge call inside the enrichment merge must pass `null`
    // as the 3rd arg, NOT `existing` (which would re-insert a deleted row).
    const call = fn.slice(fn.indexOf('updateBusinessMerge('));
    const callBody = call.slice(0, call.indexOf(');') + 2);
    ok('w2a enrichment merge passes a null fallback',
        /,\s*null\s*\)/.test(callBody), callBody.replace(/\s+/g, ' '));
    ok('w2b enrichment merge does NOT pass `existing` as fallback',
        !/,\s*existing\s*\)/.test(callBody), callBody.replace(/\s+/g, ' '));
}

// ═══ BR-4 — post-save drain re-enqueues on merge failure ═══════════════════
console.log('\nBR-4 — post-save drain re-enqueues instead of losing the payload');
{
    // Behavioural: the queue mechanism the fix relies on — after takeIfReady
    // DROPS an entry, a re-enqueue restores the retry safety net.
    const { EnrichmentRetryQueue } = await import('../lib/enrichmentRetryQueue.js');
    const q = new EnrichmentRetryQueue();
    const handler = async () => true;
    q.enqueue('k1', { googleMapsUrl: 'u', fields: { rating: 4 } }, handler);
    const taken = q.takeIfReady('k1');
    ok('br4a takeIfReady drops the entry (size 0 after take)', q.getStats().size === 0);
    ok('br4b taken payload carries the fields', taken?.fields?.rating === 4);
    // Re-enqueue restores it (this is what the fix must do on merge failure).
    q.enqueue('k1', taken, handler);
    ok('br4c re-enqueue restores the entry (size 1)', q.getStats().size === 1);
    q._reset();

    // Structural: index.js actually re-enqueues in the post-save drain catch,
    // and both the enqueue site and the re-enqueue use the SAME shared handler.
    const src = readFileSync(join(ROOT, 'background/index.js'), 'utf8');
    const drainIdx = src.indexOf('takeIfReady(dbKey)');
    ok('br4-guard post-save drain found', drainIdx !== -1);
    const drain = src.slice(drainIdx, drainIdx + 900);
    ok('br4d drain catch re-enqueues the payload',
        /catch[\s\S]*?enrichmentRetryQueue\.enqueue\(/.test(drain),
        drain.replace(/\s+/g, ' ').slice(0, 300));
    // The onRetry handler must be a shared reference (used by BOTH the initial
    // enqueue and the re-enqueue) — an inline closure at only one site means the
    // re-enqueue can't reuse it.
    const handlerRefs = (src.match(/_enrichmentRetryHandler\b/g) || []).length;
    ok(`br4e shared onRetry handler referenced at >= 2 sites (found ${handlerRefs})`,
        handlerRefs >= 2);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) { console.log('\nFailures:'); failures.forEach(f => console.log('  - ' + f)); }
process.exit(failed > 0 ? 1 : 0);

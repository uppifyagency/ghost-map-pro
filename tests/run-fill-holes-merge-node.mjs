/**
 * fillHolesMerge — regression test for the merge-on-duplicate fix.
 *
 * Context: the DUALPATH instrumented run (2026-05-28) proved that during an
 * area search the content-script observer saves each card first, so
 * area-search's later save (carrying the radius stamp) hit the duplicate
 * branch and was discarded 79/79 (first-save-wins, no merge). The fix makes
 * handleBusinessFound back-fill holes on duplicate via fillHolesMerge.
 *
 * These tests lock the merge contract: additive-only, never clobber, and
 * `changed=false` when nothing new (so the hot path skips the DB write).
 *
 * Run: node tests/run-fill-holes-merge-node.mjs
 */

import { fillHolesMerge } from '../lib/sanitize.js';

let passed = 0, failed = 0;
const fails = [];
function assert(cond, desc) {
    if (cond) { passed++; console.log(`  PASS: ${desc}`); }
    else { failed++; const m = `  FAIL: ${desc}`; console.log(m); fails.push(m); }
}

// ── 1. The real bug: observer-rich record + area-search stamp ──────────────
{
    const existing = {  // observer saved first: rich, has coords, NO stamp
        googleMapsUrl: 'k1', title: 'Alfa Serramenti',
        latitude: 40.64, longitude: 14.84, knowledgeGraphId: '/g/abc',
    };
    const incoming = {  // area-search later: lean, HAS stamp, no coords
        googleMapsUrl: 'k1', title: 'Alfa Serramenti',
        searchCenterLat: 40.6824, searchCenterLon: 14.7681, searchRadiusKm: 20,
    };
    const { merged, changed } = fillHolesMerge(existing, incoming, ['googleMapsUrl']);
    assert(changed === true, 'stamp arrival => changed=true');
    assert(merged.searchCenterLat === 40.6824 && merged.searchRadiusKm === 20, 'stamp fields back-filled');
    assert(merged.latitude === 40.64 && merged.knowledgeGraphId === '/g/abc', 'observer coords/KGID preserved');
}

// ── 2. Idempotent re-fire: nothing new => no write ─────────────────────────
{
    const existing = { googleMapsUrl: 'k', title: 'X', phone: '+39 089 111', latitude: 40.6 };
    const incoming = { googleMapsUrl: 'k', title: 'X', phone: '+39 089 111', latitude: 40.6 };
    const { changed } = fillHolesMerge(existing, incoming, ['googleMapsUrl']);
    assert(changed === false, 'identical re-fire => changed=false (no DB write on hot path)');
}

// ── 3. No-clobber: populated fields always win over incoming ───────────────
{
    const existing = { title: 'Real Name', phone: '+39 089 999', website: 'https://real.it' };
    const incoming = { title: 'WRONG', phone: '+39 000 000', website: 'https://wrong.it', email: 'a@b.it' };
    const { merged, changed } = fillHolesMerge(existing, incoming);
    assert(merged.title === 'Real Name' && merged.phone === '+39 089 999' && merged.website === 'https://real.it',
        'existing populated fields never overwritten');
    assert(merged.email === 'a@b.it' && changed === true, 'genuinely-missing field (email) back-filled');
}

// ── 4. Empty donor values are ignored ──────────────────────────────────────
{
    const existing = { title: 'X' };  // phone missing
    const incoming = { phone: '', website: null, email: undefined, address: 'Via Roma 1' };
    const { merged, changed } = fillHolesMerge(existing, incoming);
    assert(!('phone' in merged) || merged.phone === undefined, "empty-string donor not copied");
    assert(merged.website === undefined && merged.email === undefined, 'null/undefined donor not copied');
    assert(merged.address === 'Via Roma 1' && changed === true, 'non-empty donor copied');
}

// ── 5. skipKeys never copied (even when existing lacks them) ───────────────
{
    const existing = { title: 'X' };  // no googleMapsUrl
    const incoming = { googleMapsUrl: 'DIFFERENT', title: 'X' };
    const { merged, changed } = fillHolesMerge(existing, incoming, ['googleMapsUrl']);
    assert(merged.googleMapsUrl === undefined, 'skipKey not copied');
    assert(changed === false, 'only-skipKey donor => changed=false');
}

// ── 6. Prototype-pollution keys are never copied ───────────────────────────
{
    const incoming = JSON.parse('{"__proto__": {"polluted": true}, "title": "X"}');
    const { merged } = fillHolesMerge({}, incoming);
    assert(({}).polluted === undefined && merged.polluted === undefined, '__proto__ not merged (no pollution)');
}

// ── 7. existing wins on falsy-but-meaningful values (0, false) ─────────────
{
    const existing = { rating: 0, claimed: false };
    const incoming = { rating: 4.5, claimed: true };
    const { merged, changed } = fillHolesMerge(existing, incoming);
    assert(merged.rating === 0 && merged.claimed === false, '0/false count as populated (not overwritten)');
    assert(changed === false, 'no change when only 0/false would be overwritten');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) { console.error('\nFailures:\n' + fails.join('\n')); process.exit(1); }

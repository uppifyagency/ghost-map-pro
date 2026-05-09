/**
 * D.3 audit — H-01 Strip-On-Question-Before-Canonical bug repro+fix runner.
 *
 * Run: node tests/run-h01-strip-on-question-node.mjs
 *
 * BUG (H-01, area-search-deep-dive.html §H-01, P1 confirmed):
 *   extractEnhanced (background/area-search.js:1704) does
 *   `url = url.split('?')[0]` BEFORE passing url to handleBusinessFound.
 *   handleBusinessFound calls getCanonicalDbKey, which calls
 *   normalizeGoogleMapsUrl, which matches `!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)`
 *   anywhere in the raw URL string. If the data-param sits in the querystring
 *   (shape B in the corpus), split('?')[0] DROPS it → fallback canonicalization
 *   to placeIdentifier-only, key DEGRADED. Path B (DOM observer with full URL)
 *   produces the correct cid-form key. Two different keys → 2 records in DB
 *   for the same business.
 *
 * For shape A (modern Maps, !1s in PATH), split('?')[0] preserves !1s, so
 * the bug doesn't manifest. Empirical Maps post-2024 emits shape A almost
 * exclusively, but the code is structurally fragile to schema changes.
 *
 * This runner builds a 30-URL fixture covering all shapes (A/B/C/D/E),
 * compares getCanonicalDbKey(url) vs getCanonicalDbKey(url.split('?')[0]),
 * and asserts the divergence pattern matches the bug class.
 *
 * NOT in scope: actual area-search.js fix (separate concern — the corpus
 * proves the canonical key DIVERGES under split, which is the entire
 * mechanism of H-01).
 *
 * LAST-SYNCED: 2026-05-09 with lib/urlNormalizer.js:185-231 (getCanonicalDbKey)
 *              and background/area-search.js:1704 (split site).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'maps-url-h01-corpus.json'), 'utf8'));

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

// ─── INLINED COPY of urlNormalizer (no logger import for node-isolation) ───
// LAST-SYNCED with lib/urlNormalizer.js:21-84 + 185-231.
// POST-FIX: dataMatch also catches `cid=` form for idempotency
// (BUG-URL-Idempotency-Cid).
function normalizeGoogleMapsUrl(url) {
    if (!url || typeof url !== 'string') return null;
    if (url.startsWith('import://')) return url;
    try {
        const urlObj = new URL(url);
        if (!urlObj.pathname.includes('/maps/place/')) return null;
        const placeMatch = url.match(/\/maps\/place\/([^\/\?#@]+)/);
        if (placeMatch) {
            const placeIdentifier = placeMatch[1];
            const dataMatch =
                url.match(/!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)/) ||
                url.match(/[?&]cid=(0x[0-9a-fA-F]+(?::|%3A)0x[0-9a-fA-Fx]+)/i);
            if (dataMatch) {
                const placeId = dataMatch[1].replace(/%3A/gi, ':');
                return `https://www.google.com/maps/place/${placeIdentifier}?cid=${placeId}`;
            }
            let normalizedIdentifier = placeIdentifier;
            try { normalizedIdentifier = encodeURIComponent(decodeURIComponent(placeIdentifier)); } catch (e) {}
            return `https://www.google.com/maps/place/${normalizedIdentifier}`;
        }
        urlObj.search = '';
        urlObj.hash = '';
        let normalizedPath = urlObj.pathname.replace(/\/+$/, '');
        return `https://www.google.com${normalizedPath}`;
    } catch (error) {
        return null;
    }
}

// PRE-FIX replica (kept for regression-proof bug-class assertion)
function normalizeGoogleMapsUrl_PRE_FIX(url) {
    if (!url || typeof url !== 'string') return null;
    if (url.startsWith('import://')) return url;
    try {
        const urlObj = new URL(url);
        if (!urlObj.pathname.includes('/maps/place/')) return null;
        const placeMatch = url.match(/\/maps\/place\/([^\/\?#@]+)/);
        if (placeMatch) {
            const placeIdentifier = placeMatch[1];
            const dataMatch = url.match(/!1s(0x[0-9a-fA-F]+:[0-9a-fA-Fx]+)/);
            if (dataMatch) return `https://www.google.com/maps/place/${placeIdentifier}?cid=${dataMatch[1]}`;
            let normalizedIdentifier = placeIdentifier;
            try { normalizedIdentifier = encodeURIComponent(decodeURIComponent(placeIdentifier)); } catch (e) {}
            return `https://www.google.com/maps/place/${normalizedIdentifier}`;
        }
        urlObj.search = '';
        urlObj.hash = '';
        return `https://www.google.com${urlObj.pathname.replace(/\/+$/, '')}`;
    } catch (error) {
        return null;
    }
}
function getCanonicalDbKey_PRE_FIX(url) {
    if (!url || typeof url !== 'string') return url;
    if (url.startsWith('import://')) return url;
    const seed = normalizeGoogleMapsUrl_PRE_FIX(url) || url;
    try {
        let s = String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
        const u = new URL(s);
        u.searchParams.delete('hl'); u.searchParams.delete('authuser');
        u.searchParams.delete('biw'); u.searchParams.delete('bih'); u.searchParams.delete('dpr');
        return u.toString();
    } catch (error) {
        return String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
    }
}

function getCanonicalDbKey(url) {
    if (!url || typeof url !== 'string') return url;
    if (url.startsWith('import://')) return url;
    const step1 = normalizeGoogleMapsUrl(url);
    const seed = step1 || url;
    try {
        let s = String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
        const u = new URL(s);
        u.searchParams.delete('hl');
        u.searchParams.delete('authuser');
        u.searchParams.delete('biw');
        u.searchParams.delete('bih');
        u.searchParams.delete('dpr');
        return u.toString();
    } catch (error) {
        return String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — Per-shape divergence audit
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== H-01 split-on-? vs full-URL canonical key divergence ===\n');
console.log(`Corpus: ${corpus.cases.length} cases across shapes A (path-data),`);
console.log(`B (query-data), C (no-data), D (degraded), E (edge cases).\n`);

const divergent = [];
const same = [];
const expectations = {
    'A': 'SAME — !1s preserved in path-only segment, split harmless',
    'B': 'DIVERGE — !1s lives in querystring, split drops it → key degrades',
    'C': 'SAME — no !1s in URL, no data to lose',
    'D': 'depends — http→https, no-www, fragment, double-slash etc.',
    'E': 'depends — ambiguous edge cases'
};

for (const c of corpus.cases) {
    const stripped = c.url.split('?')[0];
    const fullKey = getCanonicalDbKey(c.url);
    const strippedKey = getCanonicalDbKey(stripped);
    const isSame = fullKey === strippedKey;
    const shapeFamily = c.id.split('-')[0];
    if (isSame) same.push({ ...c, fullKey, strippedKey });
    else divergent.push({ ...c, fullKey, strippedKey });
}

// Print table
console.log('CASE     SHAPE                            DIVERGE  EXPECTATION');
console.log('───────  ───────────────────────────────  ───────  ───────────');
for (const c of corpus.cases) {
    const fullKey = getCanonicalDbKey(c.url);
    const strippedKey = getCanonicalDbKey(c.url.split('?')[0]);
    const diverge = fullKey !== strippedKey ? 'YES' : 'no ';
    const family = c.id.split('-')[0];
    console.log(`  ${c.id.padEnd(7)}${c.shape.padEnd(33)}${diverge.padEnd(9)}${expectations[family] || '-'}`);
}
console.log('');

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — Assert: shape A (path-data) NEVER diverges
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Shape A (path-data) — split MUST be harmless ===\n');
const shapeA = corpus.cases.filter(c => c.id.startsWith('A-'));
for (const c of shapeA) {
    const full = getCanonicalDbKey(c.url);
    const stripped = getCanonicalDbKey(c.url.split('?')[0]);
    check(`${c.id} (${c.shape}): split === full`, stripped, full);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Assert: shape B (query-data) DIVERGES (proves the bug exists)
// PRE-FIX of urlNormalizer is also asserted to confirm the bug exists in
// the original code (not introduced by the post-fix).
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Shape B (query-data) — split MUST diverge (bug repro) ===\n');
const shapeB = corpus.cases.filter(c => c.id.startsWith('B-'));
for (const c of shapeB) {
    const full = getCanonicalDbKey(c.url);
    const stripped = getCanonicalDbKey(c.url.split('?')[0]);
    checkTrue(`${c.id} (${c.shape}): split !== full (DIVERGES)`, stripped !== full);
    // Also verify with PRE-FIX to prove H-01 exists in original code
    const fullPre = getCanonicalDbKey_PRE_FIX(c.url);
    const strippedPre = getCanonicalDbKey_PRE_FIX(c.url.split('?')[0]);
    checkTrue(`${c.id}: PRE-FIX urlNormalizer also diverges (H-01 confirmed)`, strippedPre !== fullPre);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — Assert: full-URL key extracts cid (canonical-cid form)
//          for shape B, while stripped fall back to placeIdentifier-only
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Shape B post-fix property: full-URL key contains cid ===\n');
for (const c of shapeB) {
    const full = getCanonicalDbKey(c.url);
    const stripped = getCanonicalDbKey(c.url.split('?')[0]);
    checkTrue(`${c.id}: full-URL key contains "cid="`, /cid=/.test(full));
    checkTrue(`${c.id}: stripped-URL key does NOT contain "cid="`, !/cid=/.test(stripped));
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — Idempotence: getCanonicalDbKey(getCanonicalDbKey(x)) === getCanonicalDbKey(x)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Idempotence check: canonical(canonical(x)) === canonical(x) ===\n');
for (const c of corpus.cases) {
    const k1 = getCanonicalDbKey(c.url);
    const k2 = getCanonicalDbKey(k1);
    check(`${c.id}: idempotent`, k2, k1);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 6 — import:// passthrough preserved (IO7 contract)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== import:// passthrough ===\n');
const importCase = corpus.cases.find(c => c.shape === 'import-synthetic');
check('import:// pass-through full url', getCanonicalDbKey(importCase.url), importCase.url);

// ═══════════════════════════════════════════════════════════════════════════
// SUMMARY
// ═══════════════════════════════════════════════════════════════════════════
console.log(`\n=== Divergence summary ===\n`);
console.log(`Total cases:     ${corpus.cases.length}`);
console.log(`Diverging:       ${divergent.length}`);
console.log(`Same:            ${same.length}`);
console.log(`Diverging IDs:   ${divergent.map(d => d.id).join(', ')}`);
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

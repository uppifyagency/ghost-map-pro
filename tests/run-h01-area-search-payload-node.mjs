/**
 * H-01 area-search-side fix — node smoke runner.
 *
 * Run: node tests/run-h01-area-search-payload-node.mjs
 *
 * Closes the H-01 finding from D.3 audit. The urlNormalizer-side fix
 * (BUG-URL-Idempotency-Cid) was applied separately on `audit/D3-url-normalizer-h01`.
 * This runner validates the area-search.js side: extractEnhanced
 * (line ~1699) must use the URL-stripped form for LOCAL per-tab dedup
 * but pass the FULL URL into the businesses[] payload so
 * `getCanonicalDbKey` in handleBusinessFound has the complete data-param
 * to canonicalize from.
 *
 * The runner inlines the relevant per-link processing logic and asserts:
 *   1. Local dedup: same place URL with different querystring is skipped
 *      on second visit (the seenKey strip is preserved, so query-string
 *      variations don't re-emit the same business).
 *   2. Payload: the emitted `googleMapsUrl` field is the FULL URL,
 *      including any querystring. This is what enables handleBusinessFound
 *      → getCanonicalDbKey to extract `!1s0xHEX:0xHEX` from the
 *      querystring-data shape (B in the D.3 corpus).
 *
 * Pattern: dual-helper PRE_FIX (strips before payload) + POST_FIX
 * (preserves payload) for regression-proof bug-class assertion.
 *
 * LAST-SYNCED: 2026-05-09 with background/area-search.js:1697-1736 + 1830.
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got falsy`); }
}

// ─── PRE-FIX simulation: strips url BEFORE payload ────────────────────────
// LAST-SYNCED with pre-fix area-search.js:1701-1706 + payload at :1817
function processLinks_PRE_FIX(linkUrls) {
    const businesses = [];
    const seen = new Set();
    for (const linkUrl of linkUrls) {
        let url = linkUrl;
        if (!url || !url.includes('/maps/place/')) continue;
        url = url.split('?')[0];        // ⚠️ strips before payload
        if (seen.has(url)) continue;
        seen.add(url);
        businesses.push({ googleMapsUrl: url });  // ⚠️ payload gets stripped url
    }
    return businesses;
}

// ─── POST-FIX simulation: dedup-only-strip + full-url payload ────────────
// LAST-SYNCED with post-fix area-search.js:1722-1724 + payload at :1835
function processLinks_POST_FIX(linkUrls) {
    const businesses = [];
    const seen = new Set();
    for (const linkUrl of linkUrls) {
        const url = linkUrl;
        if (!url || !url.includes('/maps/place/')) continue;
        const seenKey = url.split('?')[0];
        if (seen.has(seenKey)) continue;
        seen.add(seenKey);
        businesses.push({ googleMapsUrl: url });  // ✅ payload gets FULL url
    }
    return businesses;
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — local dedup behavior (must be PRESERVED post-fix)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: local per-tab dedup ===\n');
{
    const links = [
        'https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB?hl=it',
        'https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB?authuser=0',  // SAME path, different query
        'https://www.google.com/maps/place/Eataly/data=!1s0xCCC:0xDDD?hl=it'
    ];
    const out = processLinks_POST_FIX(links);
    check('POST-FIX: dedup by path (3 links → 2 businesses)', out.length, 2);
    check('POST-FIX: 1st business googleMapsUrl is FULL with query', out[0].googleMapsUrl, links[0]);
    check('POST-FIX: 2nd business googleMapsUrl is the Eataly link (not Sorbillo dup)', out[1].googleMapsUrl, links[2]);
}
{
    // Same test on PRE-FIX: dedup behavior is the same (3 → 2), but
    // the payload urls are STRIPPED.
    const links = [
        'https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB?hl=it',
        'https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB?authuser=0',
        'https://www.google.com/maps/place/Eataly/data=!1s0xCCC:0xDDD?hl=it'
    ];
    const out = processLinks_PRE_FIX(links);
    check('PRE-FIX: dedup by path (same 3 → 2 count)', out.length, 2);
    check('PRE-FIX: 1st business googleMapsUrl is STRIPPED (no query)', out[0].googleMapsUrl,
        'https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — payload preserves data-param in QUERYSTRING (the H-01 bug case)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: H-01 payload-preserves-querystring-data (shape B) ===\n');
{
    // Shape B: !1s lives in the QUERYSTRING (legacy/alternate Maps form)
    const links = [
        'https://www.google.com/maps/place/Acme/?data=!1s0xAAA:0xBBB&hl=it'
    ];
    const postOut = processLinks_POST_FIX(links);
    const preOut = processLinks_PRE_FIX(links);

    checkTrue('POST-FIX: payload retains "!1s" data-param (canonicalize sees it)',
        /!1s0xAAA:0xBBB/.test(postOut[0].googleMapsUrl));
    checkTrue('POST-FIX: payload retains "?data=" querystring marker',
        /\?data=/.test(postOut[0].googleMapsUrl));
    check('PRE-FIX: payload LOST "!1s" because data was in querystring',
        /!1s/.test(preOut[0].googleMapsUrl), false);
    check('PRE-FIX: payload is path-only (no query)',
        preOut[0].googleMapsUrl, 'https://www.google.com/maps/place/Acme/');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — invariant: skip non-/maps/place/ links
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: filter non-place links ===\n');
{
    const links = [
        'https://www.google.com/maps/search/pizza',     // search, not place
        'https://www.google.com/maps/place/X/data=!1s0xA:0xB',
        '',                                              // empty
        null,                                            // null
        'https://example.com/random'                     // unrelated domain
    ];
    const out = processLinks_POST_FIX(links);
    check('Only /maps/place/ links pass through', out.length, 1);
    check('The one passing is the place link', out[0].googleMapsUrl, links[1]);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — sanity: shape A (!1s in path) is unaffected by the fix
// (both pre and post produce equivalent payload for canonicalization)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: shape A invariance (!1s in path) ===\n');
{
    const links = ['https://www.google.com/maps/place/Sorbillo/data=!1s0xAAA:0xBBB?hl=it'];
    const post = processLinks_POST_FIX(links)[0].googleMapsUrl;
    const pre = processLinks_PRE_FIX(links)[0].googleMapsUrl;
    // Both contain !1s — both can be canonicalized successfully
    checkTrue('POST-FIX shape A: contains !1s', /!1s/.test(post));
    checkTrue('PRE-FIX shape A: contains !1s (path strip is harmless)', /!1s/.test(pre));
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * B10-3 audit — server-side filter for storage-modal cleanup actions.
 *
 * Run: node tests/run-server-side-cleanup-filter-node.mjs
 *
 * Pre-fix: ui/storage-modal.js clearExportedBusinesses + clearOldBusinesses
 * fetched ALL businesses via get_all_businesses then filtered client-side.
 * On a 10K+ business DB, the IPC payload was 8MB+ which Chrome MV3 can
 * silently truncate at ~10MB internal limit. P1 scalability bug.
 *
 * Fix: 3-layer change.
 *   1. lib/db.js: getOldEmailedBusinessIds(cutoffMs) + getOldBusinessIds —
 *      cursor-based scan, returns only googleMapsUrl identifiers (not
 *      full records). Memory-bounded.
 *   2. background/index.js: case 'get_old_emailed_business_ids' +
 *      'get_old_business_ids' SW handlers.
 *   3. ui/storage-modal.js: callers use new actions, no longer fetch
 *      full record lists.
 *
 * Scope:
 *   • Static: lib/db.js has getOldEmailedBusinessIds + getOldBusinessIds
 *     methods on Database class with cursor-based scan.
 *   • Static: lib/db.js has top-level export wrappers.
 *   • Static: background/index.js imports + cases for both actions,
 *     daysAgo coercion + cutoff calculation.
 *   • Static: ui/storage-modal.js no longer dispatches get_all_businesses
 *     in the cleanup paths.
 *   • Pure logic: cursor scan filters by cutoff + emailness, returns
 *     bounded ID list.
 *   • Pure logic: cutoff calculation (daysAgo * 86400000) correct.
 *
 * NOT in scope:
 *   • Importing lib/db.js or background/index.js (depend on indexedDB,
 *     chrome.* APIs). We replicate cursor + filter inline.
 *
 * LAST-SYNCED: 2026-05-10 with lib/db.js (~line 790 method block,
 *   ~line 1255 export wrappers), background/index.js (~line 824).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── STATIC: lib/db.js ────────────────────────────────────────────────────
console.log('\n━━━ Static: lib/db.js ━━━');
const dbSrc = readFileSync(resolve(root, 'lib/db.js'), 'utf8');

checkTrue('Database.getOldEmailedBusinessIds method defined',
    /async\s+getOldEmailedBusinessIds\s*\(cutoffMs\)/.test(dbSrc));
checkTrue('Database.getOldBusinessIds method defined',
    /async\s+getOldBusinessIds\s*\(cutoffMs\)/.test(dbSrc));

const emailedMethod = dbSrc.match(/async\s+getOldEmailedBusinessIds[\s\S]*?\n    \}/);
checkTrue('getOldEmailedBusinessIds body extracted', !!emailedMethod);
if (emailedMethod) {
    const blk = emailedMethod[0];
    checkTrue('uses cursor scan (openCursor)',
        /openCursor\(\)/.test(blk));
    checkTrue('filters by ts < cutoffMs',
        /ts\s*<\s*cutoffMs/.test(blk));
    checkTrue('filters on b.email truthy',
        /b\.email/.test(blk));
    checkTrue('pushes only googleMapsUrl (not full record)',
        /ids\.push\(b\.googleMapsUrl\)/.test(blk));
    checkTrue('readonly transaction',
        /['"]readonly['"]/.test(blk));
}

const oldIdsMethod = dbSrc.match(/async\s+getOldBusinessIds[\s\S]*?\n    \}/);
checkTrue('getOldBusinessIds body extracted', !!oldIdsMethod);
if (oldIdsMethod) {
    const blk = oldIdsMethod[0];
    checkTrue('uses cursor scan',
        /openCursor\(\)/.test(blk));
    checkTrue('filters by timestamp || createdAt fallback',
        /b\.timestamp\s*\|\|\s*b\.createdAt/.test(blk));
    checkTrue('NO email filter (any old business)',
        !/b\.email/.test(blk));
}

// Top-level export wrappers
checkTrue('export getOldEmailedBusinessIds wrapper',
    /export\s+async\s+function\s+getOldEmailedBusinessIds\s*\(cutoffMs\)/.test(dbSrc));
checkTrue('export getOldBusinessIds wrapper',
    /export\s+async\s+function\s+getOldBusinessIds\s*\(cutoffMs\)/.test(dbSrc));

// ─── STATIC: background/index.js ──────────────────────────────────────────
console.log('\n━━━ Static: background/index.js ━━━');
const bgSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');

checkTrue('imports getOldEmailedBusinessIds from db.js',
    /import\s*\{[\s\S]*?getOldEmailedBusinessIds[\s\S]*?\}\s*from\s*['"]\.\.\/lib\/db\.js['"]/.test(bgSrc));
checkTrue('imports getOldBusinessIds from db.js',
    /import\s*\{[\s\S]*?getOldBusinessIds[\s\S]*?\}\s*from\s*['"]\.\.\/lib\/db\.js['"]/.test(bgSrc));

checkTrue('case get_old_emailed_business_ids exists',
    /case\s+['"]get_old_emailed_business_ids['"]/.test(bgSrc));
checkTrue('case get_old_business_ids exists',
    /case\s+['"]get_old_business_ids['"]/.test(bgSrc));

const emailedCase = bgSrc.match(
    /case\s+['"]get_old_emailed_business_ids['"][\s\S]*?return\s+\{[^}]*\};\s*\}/
);
checkTrue('emailed case body extracted', !!emailedCase);
if (emailedCase) {
    const blk = emailedCase[0];
    checkTrue('coerces daysAgo with default 7',
        /daysAgo[\s\S]*?7/.test(blk));
    checkTrue('cutoff = Date.now() - daysAgo * 86400000',
        /Date\.now\(\)\s*-\s*\(daysAgo\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000\)/.test(blk));
    checkTrue('returns urls (not full records)',
        /urls:\s*ids/.test(blk));
    checkTrue('returns count',
        /count:\s*ids\.length/.test(blk));
}

const oldCase = bgSrc.match(
    /case\s+['"]get_old_business_ids['"][\s\S]*?return\s+\{[^}]*\};\s*\}/
);
checkTrue('old case body extracted', !!oldCase);
if (oldCase) {
    const blk = oldCase[0];
    checkTrue('coerces daysAgo with default 30',
        /daysAgo[\s\S]*?30/.test(blk));
}

// ─── STATIC: ui/storage-modal.js ──────────────────────────────────────────
console.log('\n━━━ Static: ui/storage-modal.js ━━━');
const uiSrc = readFileSync(resolve(root, 'ui/storage-modal.js'), 'utf8');

// B10-1 rename (2026-05-10): the 7-day + email cleanup logic was renamed
// clearExportedBusinesses → clearOldEmailedBusinesses (truthful labeling);
// clearExportedBusinesses survives only as a thin alias that forwards here.
const clearExportedBody = uiSrc.match(
    /async\s+function\s+clearOldEmailedBusinesses[\s\S]*?\n\}/
);
checkTrue('clearOldEmailedBusinesses body extracted', !!clearExportedBody);
if (clearExportedBody) {
    const blk = clearExportedBody[0];
    checkTrue('uses get_old_emailed_business_ids action',
        /action:\s*['"]get_old_emailed_business_ids['"]/.test(blk));
    checkTrue('does NOT use get_all_businesses (server-side filter)',
        !/get_all_businesses/.test(blk),
        'CRITICAL: pre-fix bug — fetching all businesses is the scalability problem');
    checkTrue('passes daysAgo: 7 in payload',
        /daysAgo:\s*7/.test(blk));
}

const clearOldBody = uiSrc.match(
    /async\s+function\s+clearOldBusinesses[\s\S]*?\n\}/
);
checkTrue('clearOldBusinesses body extracted', !!clearOldBody);
if (clearOldBody) {
    const blk = clearOldBody[0];
    checkTrue('uses get_old_business_ids action',
        /action:\s*['"]get_old_business_ids['"]/.test(blk));
    checkTrue('does NOT use get_all_businesses',
        !/get_all_businesses/.test(blk));
    checkTrue('passes daysAgo: 30 in payload',
        /daysAgo:\s*30/.test(blk));
}

// ─── PURE LOGIC: cursor + filter semantics ────────────────────────────────
console.log('\n━━━ Pure logic: cursor filter ━━━');

// Replicate getOldEmailedBusinessIds inline
function fakeGetOldEmailedIds(records, cutoffMs) {
    const ids = [];
    for (const b of records) {
        const ts = b.scrapedAt || b.timestamp || 0;
        if (ts < cutoffMs && b.email && b.googleMapsUrl) {
            ids.push(b.googleMapsUrl);
        }
    }
    return ids;
}

function fakeGetOldIds(records, cutoffMs) {
    const ids = [];
    for (const b of records) {
        const ts = b.timestamp || b.createdAt || 0;
        if (ts < cutoffMs && b.googleMapsUrl) {
            ids.push(b.googleMapsUrl);
        }
    }
    return ids;
}

const NOW = 1700000000000; // fixed reference timestamp
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;

const dataset = [
    { googleMapsUrl: 'A', email: 'a@a', timestamp: NOW - 10 * 24 * 60 * 60 * 1000 }, // 10d old, has email
    { googleMapsUrl: 'B', email: 'b@b', timestamp: NOW - 5 * 24 * 60 * 60 * 1000 },  // 5d old, has email
    { googleMapsUrl: 'C', timestamp: NOW - 8 * 24 * 60 * 60 * 1000 },                // 8d old, NO email
    { googleMapsUrl: 'D', email: 'd@d', timestamp: NOW - 100 * 24 * 60 * 60 * 1000 },// 100d old, has email
    { googleMapsUrl: 'E', email: 'e@e', scrapedAt: NOW - 9 * 24 * 60 * 60 * 1000 },  // scrapedAt 9d
    { /* NO googleMapsUrl */ email: 'f@f', timestamp: NOW - 50 * 24 * 60 * 60 * 1000 },
];

// Test 1: 7-day cutoff with email → A, D, E (not B = 5d old, not C = no email, not F = no url)
{
    const result = fakeGetOldEmailedIds(dataset, NOW - SEVEN_DAYS);
    check('7d cutoff with email: A, D, E', result.sort(), ['A', 'D', 'E']);
}

// Test 2: 30-day cutoff with email → only D (>30d old + email)
{
    const result = fakeGetOldEmailedIds(dataset, NOW - THIRTY_DAYS);
    check('30d cutoff with email: only D', result, ['D']);
}

// Test 3: 30-day cutoff (no email filter)
// D (100d old) → included
// E has scrapedAt only (no timestamp/createdAt) → fallback ts=0 → 0 < cutoff → included
// (this preserves pre-fix client-side behavior: missing timestamp treated
// as "very old". Orphan records with no provenance get cleaned up.)
{
    const result = fakeGetOldIds(dataset, NOW - THIRTY_DAYS);
    check('30d cutoff (any): D + E (E missing timestamp → epoch fallback)',
        result.sort(), ['D', 'E']);
}

// Test 4: 7-day cutoff (no email filter) → A (10d), C (8d), D (100d), E (scrapedAt-fallback... wait)
// Note: getOldBusinessIds uses (b.timestamp || b.createdAt). E has scrapedAt only, NO timestamp/createdAt → ts=0 → 0 < cutoff → included if has url
// E.scrapedAt is irrelevant for getOldBusinessIds (uses timestamp/createdAt). So E.ts = 0 → 0 < anything → INCLUDED with url.
{
    const result = fakeGetOldIds(dataset, NOW - SEVEN_DAYS);
    check('7d cutoff (any): A, C, D, E', result.sort(), ['A', 'C', 'D', 'E']);
}

// Test 5: empty dataset
{
    const result = fakeGetOldEmailedIds([], NOW - SEVEN_DAYS);
    check('empty dataset: empty result', result, []);
}

// Test 6: nothing matches
{
    const recent = [
        { googleMapsUrl: 'X', email: 'x@x', timestamp: NOW - 1000 } // 1s old
    ];
    const result = fakeGetOldEmailedIds(recent, NOW - SEVEN_DAYS);
    check('all recent: empty result', result, []);
}

// Test 7: payload size — IDs only, no full records
// Verify the payload "shape" returned would be small
{
    const ids = fakeGetOldEmailedIds(dataset, NOW - SEVEN_DAYS);
    const payloadSize = JSON.stringify({ urls: ids, count: ids.length }).length;
    // 3 strings of 1-char + count + JSON overhead = ~40 bytes
    checkTrue('payload size << full records',
        payloadSize < 100, `actual: ${payloadSize} bytes`);

    // For comparison: full records would be much larger
    const fullPayloadSize = JSON.stringify({ businesses: dataset }).length;
    checkTrue('full-record payload would be larger',
        fullPayloadSize > payloadSize * 3,
        `ids=${payloadSize}B vs full=${fullPayloadSize}B`);
}

// ─── PURE LOGIC: scalability — 10K records ────────────────────────────────
console.log('\n━━━ Pure logic: 10K-record scalability ━━━');

// Generate a large dataset
const bigDataset = [];
for (let i = 0; i < 10000; i++) {
    bigDataset.push({
        googleMapsUrl: `https://www.google.com/maps/place/biz${i}`,
        email: i % 3 === 0 ? `email${i}@example.com` : null,
        timestamp: NOW - (i % 50) * 24 * 60 * 60 * 1000,
        title: `Business ${i}`,
        address: `Address ${i}, City`.repeat(10), // ~80B per entry
    });
}

// Test 8: large dataset returns IDs only (small payload)
{
    const start = Date.now();
    const ids = fakeGetOldEmailedIds(bigDataset, NOW - SEVEN_DAYS);
    const elapsed = Date.now() - start;
    checkTrue('10K filter completes quickly (< 100ms)',
        elapsed < 100, `actual: ${elapsed}ms`);
    checkTrue('10K filter result count > 0', ids.length > 0);

    const idsPayloadSize = JSON.stringify({ urls: ids }).length;
    const fullPayloadSize = JSON.stringify({ businesses: bigDataset }).length;
    checkTrue('IDs payload << full records (>10x smaller)',
        idsPayloadSize * 10 < fullPayloadSize,
        `ids=${idsPayloadSize}B vs full=${fullPayloadSize}B`);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

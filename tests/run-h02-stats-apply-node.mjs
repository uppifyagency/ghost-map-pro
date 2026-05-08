/**
 * H-02 (2026-05-08) — node smoke runner for _applyBatchStatsToTurbo helper.
 * Run: node tests/run-h02-stats-apply-node.mjs
 *
 * Tests the pure per-batch-stats-apply helper extracted in
 *   fix(area-search): stats.businessesFound counts unique-saved, not DOM-extracted (H-02)
 *
 * BUG FIXED: pre-H-02, area-search.js:1253 did
 *     TURBO_STATE.stats.businessesFound += batchStats.found
 * which counted DOM-extracted businesses including duplicates that saveBatch
 * deduplicated. Toast read businessesFound and inflated 10–30% over what was
 * persisted to IndexedDB (per docs/area-search-deep-dive.html §H-02).
 *
 * SPEC: businessesFound must equal sum(batchStats.saved) across batches;
 * duplicatesFound is the new sibling counter for observability.
 *
 * NOTE on TDD: the helper is duplicated here (LAST-SYNCED marker below)
 * rather than imported from background/area-search.js because that file has
 * top-level MV3 service-worker side effects (chrome.alarms listeners,
 * sessionPool init) that crash a node import. Same pattern as
 * tests/area_search_detail_drain.test.js. This is a SPEC LOCK-IN, not a
 * runtime-validation TDD step — real runtime parity is verified by code
 * review + real-Chrome QA per docs handoff §6.5.
 *
 * LAST-SYNCED: 2026-05-08 with background/area-search.js _applyBatchStatsToTurbo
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

// LAST-SYNCED: 2026-05-08 with background/area-search.js _applyBatchStatsToTurbo
function _applyBatchStatsToTurbo(stats, batch) {
    stats.businessesFound += batch.saved;
    stats.duplicatesFound = (stats.duplicatesFound || 0) + (batch.duplicates || 0);
    stats.withWebsite     += batch.websites;
    stats.withPhone       += batch.phones;
}

console.log('\n🧪 H-02: _applyBatchStatsToTurbo spec\n');

// Test 1: businessesFound counts saved, not found (the H-02 bug)
{
    const stats = { businessesFound: 0, withWebsite: 0, withPhone: 0 };
    const batch = { found: 10, saved: 7, duplicates: 3, websites: 2, phones: 5 };
    _applyBatchStatsToTurbo(stats, batch);
    check('businessesFound = saved (not found)', stats.businessesFound, 7);
}

// Test 2: duplicatesFound tracked separately (new field)
{
    const stats = { businessesFound: 0, withWebsite: 0, withPhone: 0 };
    const batch = { found: 10, saved: 7, duplicates: 3, websites: 2, phones: 5 };
    _applyBatchStatsToTurbo(stats, batch);
    check('duplicatesFound = duplicates', stats.duplicatesFound, 3);
}

// Test 3: duplicatesFound accumulates across batches
{
    const stats = { businessesFound: 0, withWebsite: 0, withPhone: 0 };
    const batch1 = { found: 5, saved: 3, duplicates: 2, websites: 1, phones: 1 };
    const batch2 = { found: 8, saved: 6, duplicates: 2, websites: 3, phones: 4 };
    _applyBatchStatsToTurbo(stats, batch1);
    _applyBatchStatsToTurbo(stats, batch2);
    check('businessesFound accumulates saved across batches', stats.businessesFound, 9);
    check('duplicatesFound accumulates across batches', stats.duplicatesFound, 4);
}

// Test 4: websites/phones still applied (no regression on existing fields)
{
    const stats = { businessesFound: 0, withWebsite: 0, withPhone: 0 };
    const batch = { found: 10, saved: 7, duplicates: 3, websites: 2, phones: 5 };
    _applyBatchStatsToTurbo(stats, batch);
    check('withWebsite preserved', stats.withWebsite, 2);
    check('withPhone preserved', stats.withPhone, 5);
}

// Test 5: missing batch.duplicates field treated as 0 (defensive)
{
    const stats = { businessesFound: 0, withWebsite: 0, withPhone: 0 };
    const batch = { found: 5, saved: 5, websites: 1, phones: 2 };  // no duplicates field
    _applyBatchStatsToTurbo(stats, batch);
    check('missing batch.duplicates → duplicatesFound stays 0', stats.duplicatesFound, 0);
}

console.log(`\n${passed}/${passed + failed} passed\n`);
process.exit(failed > 0 ? 1 : 0);

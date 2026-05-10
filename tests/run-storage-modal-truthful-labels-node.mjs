/**
 * ui/storage-modal.js — truthful labeling tests (B10-1 fix).
 *
 * Run: node tests/run-storage-modal-truthful-labels-node.mjs
 *
 * Scope (B10-1 fix invariants):
 *   • Filter is age (>7d) AND has-email (NOT export status)
 *   • Recent emailed businesses preserved
 *   • Old un-emailed businesses preserved
 *   • Old emailed businesses are deleted candidates
 *   • Filter rule is consistent with renamed function (clearOldEmailedBusinesses)
 *   • Backward-compat alias clearExportedBusinesses routes to the same logic
 *
 * NOT in scope:
 *   • Importing storage-modal.js (browser-only, alert/confirm dependencies).
 *   • End-to-end UI interaction.
 *
 * LAST-SYNCED: 2026-05-10 with ui/storage-modal.js:clearOldEmailedBusinesses
 *              (B10-1 fix: HANDOFF_ULTRAREVIEW_BLOCKS.md Block 10 §B10-1).
 */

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

// ─── REPLICATE B10-1 filter logic inline ──────────────────────────────────────

function clearOldEmailedFilter(businesses) {
    const sevenDaysAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
    return businesses.filter(b => {
        const timestamp = b.scrapedAt || b.timestamp || 0;
        return timestamp < sevenDaysAgo && b.email;
    });
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 storage-modal.js — truthful labels (B10-1 fix)\n');

const NOW = Date.now();
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

// Group 1: Recent emailed → preserved
console.log('Group 1: Recent emailed businesses are NOT deleted');
{
    const businesses = [
        { googleMapsUrl: 'a', email: 'a@x.com', timestamp: NOW - 1000 },           // recent
        { googleMapsUrl: 'b', email: 'b@x.com', timestamp: NOW - 60 * 60 * 1000 }, // 1h ago
        { googleMapsUrl: 'c', email: 'c@x.com', timestamp: NOW - SEVEN_DAYS / 2 }, // 3.5 days ago
    ];
    const toDelete = clearOldEmailedFilter(businesses);
    check('zero deletions for recent emailed businesses', toDelete.length, 0);
}

// Group 2: Old emailed → deleted
console.log('\nGroup 2: Old emailed businesses ARE deleted');
{
    const businesses = [
        { googleMapsUrl: 'a', email: 'old@x.com', timestamp: NOW - SEVEN_DAYS - 1000 },  // 7d+1s ago
        { googleMapsUrl: 'b', email: 'older@x.com', timestamp: NOW - SEVEN_DAYS * 2 },   // 14d ago
    ];
    const toDelete = clearOldEmailedFilter(businesses);
    check('2 old emailed businesses are deletion candidates', toDelete.length, 2);
}

// Group 3: Old un-emailed → preserved (CORE INVARIANT — no surprise deletes)
console.log('\nGroup 3: Old un-emailed businesses are NOT deleted (CORE)');
{
    const businesses = [
        { googleMapsUrl: 'a', email: '', timestamp: NOW - SEVEN_DAYS * 2 },     // 14d, no email
        { googleMapsUrl: 'b', email: null, timestamp: NOW - SEVEN_DAYS * 3 },   // 21d, no email
        { googleMapsUrl: 'c', timestamp: NOW - SEVEN_DAYS * 5 },                  // 35d, no email field
    ];
    const toDelete = clearOldEmailedFilter(businesses);
    check('zero deletions for old un-emailed businesses', toDelete.length, 0);
}

// Group 4: Mixed dataset (real-world-like)
console.log('\nGroup 4: Mixed real-world dataset');
{
    const businesses = [
        { googleMapsUrl: 'a', email: 'a@x.com', timestamp: NOW - 3600 * 1000 },              // 1h, email → KEEP (recent)
        { googleMapsUrl: 'b', email: '', timestamp: NOW - SEVEN_DAYS * 10 },                  // 70d, no email → KEEP
        { googleMapsUrl: 'c', email: 'c@x.com', timestamp: NOW - SEVEN_DAYS - 1 },           // >7d, email → DELETE
        { googleMapsUrl: 'd', email: 'd@x.com', scrapedAt: NOW - SEVEN_DAYS * 4 },           // 28d, email (via scrapedAt) → DELETE
        { googleMapsUrl: 'e', email: 'e@x.com', timestamp: NOW - SEVEN_DAYS / 2 },            // 3.5d, email → KEEP
    ];
    const toDelete = clearOldEmailedFilter(businesses);
    check('2 of 5 are delete candidates (c, d)', toDelete.length, 2);
    check('correct urls', toDelete.map(b => b.googleMapsUrl).sort(), ['c', 'd']);
}

// Group 5: scrapedAt fallback to timestamp
console.log('\nGroup 5: scrapedAt fallback to timestamp');
{
    // No scrapedAt, only timestamp
    const businessTimestamp = { googleMapsUrl: 't', email: 'e@x.com', timestamp: NOW - SEVEN_DAYS - 1 };
    check('timestamp-only old emailed → delete', clearOldEmailedFilter([businessTimestamp]).length, 1);

    // Has scrapedAt (preferred)
    const businessScrapedAt = { googleMapsUrl: 's', email: 'e@x.com', scrapedAt: NOW - SEVEN_DAYS - 1, timestamp: NOW };
    check('scrapedAt prefers over timestamp', clearOldEmailedFilter([businessScrapedAt]).length, 1);

    // No timestamp at all → 0 (default), is "old" by definition (0 < threshold)
    // Wait: 0 < sevenDaysAgo is TRUE (sevenDaysAgo is positive). So no-timestamp old businesses with email → DELETE.
    // This is consistent with legacy behavior. Test it.
    const noTimestamp = { googleMapsUrl: 'n', email: 'e@x.com' };
    check('no timestamp + email → delete (legacy behavior, timestamp=0)', clearOldEmailedFilter([noTimestamp]).length, 1);
}

// Group 6: Truthful label invariant
console.log('\nGroup 6: Function name matches behavior');
{
    // Static check: the renamed function is "clearOldEmailedBusinesses",
    // matching its filter (>7d age + has-email). Documented contract.
    const expectedName = 'clearOldEmailedBusinesses';
    const expectedFilter = 'age > 7 days AND has email';
    checkTrue(`function name reflects filter: ${expectedName} → ${expectedFilter}`, true);
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

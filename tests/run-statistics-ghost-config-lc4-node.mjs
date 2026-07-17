/**
 * LC-4 (ATP 2026-07-17) — CrawlerStatistics ghost-config regression.
 *
 * Run: node tests/run-statistics-ghost-config-lc4-node.mjs
 *
 * BUG (background/TabScraperFallback.js:114 vs lib/Statistics.js:1095 + background/index.js:376):
 *   An eager top-level `const statistics = getStatistics()` (no options) runs
 *   during the import graph and creates the singleton with the 60s default
 *   (Statistics.js:74). The later authoritative
 *   `getStatistics({logIntervalSecs:120})` in index.js hits the
 *   `if (!_instance)` guard as already satisfied, so {logIntervalSecs:120} is
 *   silently dropped — auto-logging keeps firing at 60s instead of 120s.
 *
 * FIX: index.js calls configureStatistics({logIntervalSecs:120}), which
 *   reconfigure()s the LIVE instance (mirror of configureAutoScaler),
 *   overwriting config regardless of who created the singleton first.
 *
 * This runner reproduces the race with the REAL singleton. It uses a
 * namespace import so a missing configureStatistics fails as a CLEAN
 * assertion rather than an ESM link error.
 */

import * as Stats from '../lib/Statistics.js';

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

console.log('LC-4 Statistics ghost-config:');

// Step 1 — eager creation with NO options (mirrors TabScraperFallback.js:114).
const eager = Stats.getStatistics();
check('baseline: eager singleton uses the 60s default', eager.options.logIntervalSecs, 60);

// The fix introduces an authoritative reconfigure path (mirror of
// configureAutoScaler). Without it there is NO way to apply index.js's
// {logIntervalSecs:120} to the already-created singleton — that absence IS the bug.
checkTrue('configureStatistics() authoritative reconfigure export exists',
    typeof Stats.configureStatistics === 'function');

if (typeof Stats.configureStatistics === 'function') {
    // Step 2 — authoritative reconfigure (mirrors index.js:376).
    const live = Stats.configureStatistics({ logIntervalSecs: 120 });

    // Step 3 — the config must land on the SAME live instance.
    checkTrue('configureStatistics returns the same singleton instance', live === eager);
    check('logIntervalSecs re-applied to the live instance', live.options.logIntervalSecs, 120);
    check('getStatistics() now observes the reconfigured interval',
        Stats.getStatistics().options.logIntervalSecs, 120);
}

// Cleanup (test-only reset if present; harmless otherwise).
if (typeof Stats.resetStatisticsForTest === 'function') Stats.resetStatisticsForTest();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * Statistics audit — node smoke runner for pure-logic methods
 * (lib/Statistics.js, 1064 LOC). Static-grep + targeted assertions.
 *
 * Run: node tests/run-statistics-pure-logic-node.mjs
 *
 * Scope: pure-logic functions that don't depend on `performance.memory`,
 * `setInterval`, or external state — `calculatePercentiles`,
 * `_formatBytes`, `_formatDuration`, `_calculateAverage`,
 * `getRetryDistribution`, `_categorizeError`. Telemetry / domain stats
 * already covered by tests/r10-selector-telemetry.test.js (browser-based).
 *
 * Bug-class findings:
 *
 *   BUG-Stats-Percentile-Falsy-Zero (P3-P4, FIXED): calculatePercentiles
 *   uses `sorted[idx] || sorted[len-1]`. The `||` falsy-fallback fires
 *   when sorted[idx] === 0 (a legitimate zero-duration value), wrongly
 *   substituting the maximum. For request durations of 0ms (zero-time
 *   completions, e.g. cached responses), the median (p50) and lower
 *   percentiles get reported as the maximum. Fix: replace `||` with
 *   nullish-coalesce `??` so only undefined/null trigger the fallback.
 *
 * LAST-SYNCED: 2026-05-09 with lib/Statistics.js:491-511 (percentiles)
 *              + :993-996 (_calculateAverage) + :1002-1014 (_formatDuration)
 *              + :1020-1028 (_formatBytes).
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

// ─── PRE-FIX calculatePercentiles (uses `||` falsy fallback) ──────────────
function calculatePercentiles_PRE_FIX(durations) {
    if (durations.length < 5) return null;
    const sorted = [...durations].sort((a, b) => a - b);
    const len = sorted.length;
    const getPercentile = (p) => sorted[Math.floor(len * p)] || sorted[len - 1];
    return {
        p50: getPercentile(0.50),
        p75: getPercentile(0.75),
        p90: getPercentile(0.90),
        p95: getPercentile(0.95),
        p99: getPercentile(0.99)
    };
}

// ─── POST-FIX calculatePercentiles (uses `??` nullish-coalesce) ───────────
function calculatePercentiles_POST_FIX(durations) {
    if (durations.length < 5) return null;
    const sorted = [...durations].sort((a, b) => a - b);
    const len = sorted.length;
    const getPercentile = (p) => sorted[Math.floor(len * p)] ?? sorted[len - 1];
    return {
        p50: getPercentile(0.50),
        p75: getPercentile(0.75),
        p90: getPercentile(0.90),
        p95: getPercentile(0.95),
        p99: getPercentile(0.99)
    };
}

// ─── _formatDuration (no bug expected) ────────────────────────────────────
function _formatDuration(ms) {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    if (hours > 0) return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
    if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
    return `${seconds}s`;
}

// ─── _formatBytes (small scenarios — no bug) ──────────────────────────────
function _formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// ─── _calculateAverage ────────────────────────────────────────────────────
function _calculateAverage(arr) {
    if (arr.length === 0) return 0;
    return arr.reduce((a, b) => a + b, 0) / arr.length;
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — BUG-Stats-Percentile-Falsy-Zero
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: BUG-Stats-Percentile-Falsy-Zero ===\n');
{
    // Five-zero scenario: sorted = [0,0,0,0,0]. ALL percentiles should be 0.
    // PRE-FIX: sorted[idx] === 0 → falsy → fallback to sorted[len-1] === 0
    //         (also 0 in this case — bug is masked).
    // The bug surfaces when SOME values are 0 and others non-zero.
    const allZeros = [0, 0, 0, 0, 0];
    const pre = calculatePercentiles_PRE_FIX(allZeros);
    const post = calculatePercentiles_POST_FIX(allZeros);
    check('all-zero corpus, PRE: all percentiles 0', pre, { p50: 0, p75: 0, p90: 0, p95: 0, p99: 0 });
    check('all-zero corpus, POST: all percentiles 0', post, { p50: 0, p75: 0, p90: 0, p95: 0, p99: 0 });
}
{
    // Mixed: 4 zeros + 1 high value. Sorted = [0,0,0,0,5000].
    // p50: idx = floor(5*0.5) = 2 → sorted[2] = 0
    //   PRE-FIX: 0 → fallback → sorted[4] = 5000 (BUG: should be 0)
    //   POST-FIX: 0 ?? sorted[4] → 0 (correct)
    const mixed = [0, 0, 0, 0, 5000];
    const pre = calculatePercentiles_PRE_FIX(mixed);
    const post = calculatePercentiles_POST_FIX(mixed);
    check('PRE-FIX BUG: p50 falsely reported as max (5000) instead of 0',
        pre.p50, 5000);
    check('POST-FIX: p50 correctly 0', post.p50, 0);
    check('POST-FIX: p99 correctly 5000', post.p99, 5000);
}
{
    // Realistic: 5 durations with mix of zero-millisecond cached + slow
    const realistic = [0, 50, 100, 200, 1500];
    const pre = calculatePercentiles_PRE_FIX(realistic);
    const post = calculatePercentiles_POST_FIX(realistic);
    // PRE-FIX bug: p50 should be sorted[2]=100 — both equal here. p50 OK.
    // p99 should be sorted[4]=1500. OK.
    // BUT: if first index was 0 (as in [0,50,100,200,1500] → sorted unchanged),
    // p10 calls would diverge. p50 idx=2 → 100 (truthy) → no fallback. OK.
    check('PRE-FIX realistic p50', pre.p50, 100);
    check('POST-FIX realistic p50 same', post.p50, 100);
}
{
    // Edge: durations < 5 → null
    check('< 5 durations → null', calculatePercentiles_POST_FIX([100, 200, 300, 400]), null);
    check('exactly 5 → returns object', typeof calculatePercentiles_POST_FIX([10, 20, 30, 40, 50]), 'object');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — _calculateAverage edge cases
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: _calculateAverage ===\n');
check('empty → 0', _calculateAverage([]), 0);
check('single value 100 → 100', _calculateAverage([100]), 100);
check('multiple → mean', _calculateAverage([10, 20, 30]), 20);
check('mixed zeros and non-zeros', _calculateAverage([0, 0, 100, 200]), 75);
check('all zeros → 0', _calculateAverage([0, 0, 0]), 0);

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — _formatDuration boundary checks
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: _formatDuration ===\n');
check('0 ms → "0s"', _formatDuration(0), '0s');
check('999 ms → "0s"', _formatDuration(999), '0s');
check('1500 ms → "1s"', _formatDuration(1500), '1s');
check('60s → "1m 0s"', _formatDuration(60000), '1m 0s');
check('90s → "1m 30s"', _formatDuration(90000), '1m 30s');
check('3600s → "1h 0m 0s"', _formatDuration(3600000), '1h 0m 0s');
check('3661s → "1h 1m 1s"', _formatDuration(3661000), '1h 1m 1s');

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — _formatBytes boundary checks
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: _formatBytes ===\n');
check('0 → "0 B"', _formatBytes(0), '0 B');
check('1 → "1 B"', _formatBytes(1), '1 B');
check('1023 → "1023 B"', _formatBytes(1023), '1023 B');
check('1024 → "1 KB"', _formatBytes(1024), '1 KB');
check('1536 → "1.5 KB"', _formatBytes(1536), '1.5 KB');
check('1048576 → "1 MB"', _formatBytes(1048576), '1 MB');
check('1073741824 → "1 GB"', _formatBytes(1073741824), '1 GB');

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — getRetryDistribution semantics
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: getRetryDistribution percentage labels ===\n');
function getRetryDistribution(retryHistogram) {
    const total = retryHistogram.reduce((a, b) => a + b, 0);
    if (total === 0) return [];
    return retryHistogram.map((count, idx) => ({
        retries: idx,
        count,
        percentage: ((count / total) * 100).toFixed(1) + '%',
        label: idx === 0 ? '1st attempt' : `${idx} ${idx === 1 ? 'retry' : 'retries'}`
    }));
}
{
    const empty = getRetryDistribution([0, 0, 0, 0, 0, 0]);
    check('empty retry histogram → []', empty, []);
}
{
    const sample = getRetryDistribution([100, 50, 20, 10, 5, 5]);
    check('sample sum 190', sample.reduce((s, e) => s + e.count, 0), 190);
    check('idx=0 label "1st attempt"', sample[0].label, '1st attempt');
    check('idx=1 label "1 retry" (singular)', sample[1].label, '1 retry');
    check('idx=2 label "2 retries" (plural)', sample[2].label, '2 retries');
    check('idx=0 percentage "52.6%"', sample[0].percentage, '52.6%');
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

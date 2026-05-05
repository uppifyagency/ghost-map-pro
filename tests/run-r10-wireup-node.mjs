/**
 * R10 wire-up smoke test.
 *
 * Simulates the production data-flow: content-script SelectorEngine
 * accumulates hits → flush snapshot → SW Statistics.recordSelectorTelemetry
 * with deltaMode=false → engine resets local counters → next flush adds.
 *
 * Verifies that a "real" sequence of flushes accumulates correctly without
 * either double-counting or losing data.
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');
const { CrawlerStatistics } = await import('../lib/Statistics.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

function ariaContainer(label) {
    return {
        querySelector: () => null,
        querySelectorAll: () => [],
        getAttribute: (n) => (n === 'aria-label' ? label : null),
        get textContent() { return ''; },
        get innerText() { return ''; }
    };
}

function emptyContainer() {
    return {
        querySelector: () => null,
        querySelectorAll: () => [],
        getAttribute: () => null,
        get textContent() { return ''; },
        get innerText() { return ''; }
    };
}

console.log('\n=== R10 wire-up: simulated content-script ↔ SW message round-trips ===\n');

const engine = new SelectorEngine();
const stats = new CrawlerStatistics({ logIntervalSecs: 0 });

// ROUND 1: 5 successful aria-label hits
for (let i = 0; i < 5; i++) {
    engine.extractField(ariaContainer(`Biz ${i}`), engine.strategies.title, 'title');
}
let snap = engine.getTelemetry();
check('Round 1 snapshot: aria has 5 hits',
    snap.find(s => s.signature === 'title|attribute:aria-label')?.hits, 5);

// Simulate SW handler with deltaMode=false (additive)
stats.recordSelectorTelemetry(snap, { deltaMode: false });

// Content script resets on ack
engine.resetTelemetry();
check('After reset: engine snapshot empty', engine.getTelemetry().length, 0);

// ROUND 2: 3 more aria hits + 2 misses (forces fallback chain to also fire)
for (let i = 0; i < 3; i++) {
    engine.extractField(ariaContainer(`Biz ${i + 5}`), engine.strategies.title, 'title');
}
for (let i = 0; i < 2; i++) {
    engine.extractField(emptyContainer(), engine.strategies.title, 'title');
}
snap = engine.getTelemetry();
const ariaR2 = snap.find(s => s.signature === 'title|attribute:aria-label');
check('Round 2 snapshot: aria has 3 hits (post-reset)', ariaR2.hits, 3);
check('Round 2 snapshot: aria has 5 attempts (3 hits + 2 misses)', ariaR2.attempts, 5);

// Send round 2
stats.recordSelectorTelemetry(snap, { deltaMode: false });
engine.resetTelemetry();

// SW-SIDE EXPECTATIONS: total accumulated hits = 5 + 3 = 8
const swEntry = stats.stats.selectorHits.get('title|attribute:aria-label');
check('SW accumulator: aria-label total hits = 8 (5 + 3)', swEntry.hits, 8);
check('SW accumulator: aria-label total attempts = 5 + 5 = 10', swEntry.attempts, 10);
check('SW total hits across pool', stats.stats.selectorTotalHits, 8);

// ROUND 3: simulate complete dead aria-label (all misses), strategies fall through
// to brittle classes which also miss (no DOM elements). Class hits should NOT
// appear because the class strategies also miss.
for (let i = 0; i < 4; i++) {
    engine.extractField(emptyContainer(), engine.strategies.title, 'title');
}
snap = engine.getTelemetry();
const ariaR3 = snap.find(s => s.signature === 'title|attribute:aria-label');
check('Round 3 snapshot: aria has 0 hits, 4 attempts', { h: ariaR3.hits, a: ariaR3.attempts }, { h: 0, a: 4 });

stats.recordSelectorTelemetry(snap, { deltaMode: false });

// After round 3: aria attempts = 10 + 4 = 14, hits still 8
const finalAria = stats.stats.selectorHits.get('title|attribute:aria-label');
check('SW accumulator: aria-label hits unchanged = 8', finalAria.hits, 8);
check('SW accumulator: aria-label attempts now = 14', finalAria.attempts, 14);

// Decay report: classShare should rise as aria misses accumulate
const report = stats.getSelectorDecayReport();
console.log('  ℹ️ Decay report:', JSON.stringify(report.byField.title));
check('Decay report has title field', !!report.byField.title, true);

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

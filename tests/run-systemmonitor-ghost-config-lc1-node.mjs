/**
 * LC-1 (ATP 2026-07-17) — SystemMonitor ghost-config regression.
 *
 * Run: node tests/run-systemmonitor-ghost-config-lc1-node.mjs
 *
 * BUG (background/email-scraper-v2.js:74 vs lib/SystemMonitor.js:492 + background/index.js:382):
 *   An eager top-level `const systemMonitor = getSystemMonitor()` runs during
 *   the import graph and creates the singleton with NO options. The later
 *   authoritative `initializeSystemMonitor({onCritical, ...})` then finds the
 *   `if (!_instance)` guard already satisfied, so getSystemMonitor(options)
 *   IGNORES the options — onWarning/onCritical/onRecovered stay null. The
 *   anti-OOM brake at SystemMonitor._evaluateState() (`this.onCritical?.()`,
 *   SystemMonitor.js:315) becomes a permanent no-op: on a critical memory
 *   transition NOTHING fires and concurrency is never reduced.
 *
 * FIX: initializeSystemMonitor() routes through configureSystemMonitor(),
 *   which reconfigure()s the LIVE instance (mirror of configureAutoScaler),
 *   re-applying options + callbacks regardless of who created the singleton.
 *
 * This runner reproduces the exact race with the REAL singleton and proves
 * the callback both (a) lands on the live instance and (b) actually FIRES on
 * a critical transition. Uses a huge snapshotIntervalMs so the periodic tick
 * never fires during the test; the critical transition is driven manually.
 */

import {
    getSystemMonitor,
    initializeSystemMonitor,
    stopSystemMonitor
} from '../lib/SystemMonitor.js';

let passed = 0, failed = 0;
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

console.log('LC-1 SystemMonitor ghost-config:');

// Step 1 — eager creation with NO options (mirrors email-scraper-v2.js:74,
// executed during the import graph before index.js initialize()).
getSystemMonitor();

// Step 2 — authoritative init with the anti-OOM callback (mirrors index.js:382).
let criticalFired = false;
await initializeSystemMonitor({
    snapshotIntervalMs: 3600000, // 1h: periodic tick must not fire during the test
    memoryCriticalRatio: 0.9,
    onCritical: () => { criticalFired = true; }
});

const mon = getSystemMonitor();

// (a) The callback must be wired onto the LIVE instance (not dropped).
checkTrue('onCritical wired to the live instance (config not dropped)',
    typeof mon.onCritical === 'function');

// (b) The anti-OOM brake must actually FIRE on a critical transition.
// lastState is 'normal' after the init snapshot (node -> estimate ratio 0),
// so this drives a normal->critical transition.
mon._evaluateState({
    memory: { ratio: 0.95 },   // above memoryCriticalRatio (0.9)
    tabs: { total: 0 },
    storage: { ratio: 0 }
});
checkTrue('onCritical INVOKED on critical transition (anti-OOM brake alive)',
    criticalFired);

// Cleanup — clear the snapshot interval so node can exit.
stopSystemMonitor();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

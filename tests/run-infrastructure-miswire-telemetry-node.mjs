/**
 * NEW-4 (2026-05-27) — production-visible telemetry for the BUG-3 mis-wire
 * defensive warn.
 *
 * BUG-3 Step 1 (PR #72, commit 8e814b5) added `logger.warn` on each phase
 * when the expected component method is missing. The warn surfaces only in
 * DevTools — production users running unpacked or packed without DevTools
 * open have zero signal that a future regression has re-introduced the
 * mis-wire trap.
 *
 * DEBT-3 (PR #74) closed Root Cause A of BUG-3 structurally by renaming
 * the Map and exporting a frozen namespace. Empirically the warn should
 * now fire zero times in production — but NEW-4 instruments it anyway so
 * a non-zero count is observable and triageable.
 *
 * Spec — module exports + globalThis hook:
 *   - `getInfraMiswireTelemetry()` returns a snapshot object with:
 *       { jobQueue, systemMonitor, autoScaler, circuitBreaker, sessionPool,
 *         totalShutdowns, totalMiswires, lastMiswirePhase, lastMiswireTs,
 *         sinceTs, sinceMs }
 *   - `globalThis.getInfraMiswireTelemetry` is attached at module load
 *     (matches the `getTabCloseTelemetry` precedent at
 *     background/TabScraperFallback.js:395).
 *   - Each phase mis-wire increments the matching phase counter +
 *     totalMiswires + updates lastMiswirePhase / lastMiswireTs.
 *   - Healthy components do NOT increment the counters.
 *   - Snapshot returns a clone — caller cannot mutate live counters.
 *
 * Run: node tests/run-infrastructure-miswire-telemetry-node.mjs
 */

const mod = await import('../lib/infrastructure.js');
const { shutdownInfrastructure, getInfraMiswireTelemetry } = mod;

let passed = 0, failed = 0;
function check(label, ok, detail = '') {
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

// Silence the expected warn output during behavioral runs.
const realWarn = console.warn;
const realInfo = console.log;
let suppressOutput = false;
console.warn = (...args) => { if (!suppressOutput) realWarn(...args); };
console.log = (...args) => { if (!suppressOutput) realInfo(...args); };

console.log('\n🧪 NEW-4: infrastructure mis-wire telemetry\n');

// ─── Layer 1: API surface + globalThis hook ─────────────────────────────
console.log('━━━ API surface ━━━');

check('exports `getInfraMiswireTelemetry` function',
    typeof getInfraMiswireTelemetry === 'function');

check('`globalThis.getInfraMiswireTelemetry` is callable',
    typeof globalThis.getInfraMiswireTelemetry === 'function');

const initialSnap = getInfraMiswireTelemetry();
const expectedKeys = ['jobQueue', 'systemMonitor', 'autoScaler', 'circuitBreaker',
                      'sessionPool', 'totalShutdowns', 'totalMiswires',
                      'lastMiswirePhase', 'lastMiswireTs', 'sinceTs', 'sinceMs'];
for (const k of expectedKeys) {
    check(`snapshot.${k} present`, k in initialSnap, `keys: ${Object.keys(initialSnap)}`);
}

check('initial totalMiswires === 0', initialSnap.totalMiswires === 0);
check('initial totalShutdowns === 0', initialSnap.totalShutdowns === 0);
check('initial lastMiswirePhase === null', initialSnap.lastMiswirePhase === null);
check('initial sinceTs is a positive number',
    typeof initialSnap.sinceTs === 'number' && initialSnap.sinceTs > 0);
check('initial sinceMs is non-negative', initialSnap.sinceMs >= 0);

// ─── Layer 2: counters increment on mis-wire ────────────────────────────
console.log('\n━━━ Mis-wire counter increment per phase ━━━');

const beforeMiswireRun = getInfraMiswireTelemetry();
const tsBefore = Date.now();

suppressOutput = true;
// Pass objects WITHOUT the expected methods — each is a mis-wire.
await shutdownInfrastructure({
    jobQueue: { /* missing stop */ },
    systemMonitor: { /* missing stop */ },
    autoScaler: { /* missing stop */ },
    circuitBreaker: { /* missing stopCleanupTimer */ },
    sessionPool: { /* missing shutdown */ }
});
suppressOutput = false;

const afterMiswireRun = getInfraMiswireTelemetry();

check('jobQueue counter incremented by 1',
    afterMiswireRun.jobQueue === beforeMiswireRun.jobQueue + 1);
check('systemMonitor counter incremented by 1',
    afterMiswireRun.systemMonitor === beforeMiswireRun.systemMonitor + 1);
check('autoScaler counter incremented by 1',
    afterMiswireRun.autoScaler === beforeMiswireRun.autoScaler + 1);
check('circuitBreaker counter incremented by 1',
    afterMiswireRun.circuitBreaker === beforeMiswireRun.circuitBreaker + 1);
check('sessionPool counter incremented by 1',
    afterMiswireRun.sessionPool === beforeMiswireRun.sessionPool + 1);
check('totalMiswires += 5',
    afterMiswireRun.totalMiswires === beforeMiswireRun.totalMiswires + 5);
check('totalShutdowns += 1',
    afterMiswireRun.totalShutdowns === beforeMiswireRun.totalShutdowns + 1);
check('lastMiswirePhase set (last phase processed = sessionPool)',
    afterMiswireRun.lastMiswirePhase === 'sessionPool');
check('lastMiswireTs >= tsBefore (recent)',
    afterMiswireRun.lastMiswireTs >= tsBefore);

// ─── Layer 3: healthy wiring does NOT increment counters ────────────────
console.log('\n━━━ Healthy wiring does NOT bump counters (negative control) ━━━');

const beforeHealthy = getInfraMiswireTelemetry();
suppressOutput = true;
await shutdownInfrastructure({
    jobQueue:      { stop: async () => {} },
    systemMonitor: { stop: () => {} },
    autoScaler:    { stop: () => {} },
    circuitBreaker:{ stopCleanupTimer: () => {} },
    sessionPool:   { shutdown: async () => {} }
});
suppressOutput = false;
const afterHealthy = getInfraMiswireTelemetry();

check('totalMiswires UNCHANGED after healthy shutdown',
    afterHealthy.totalMiswires === beforeHealthy.totalMiswires);
check('jobQueue counter UNCHANGED', afterHealthy.jobQueue === beforeHealthy.jobQueue);
check('sessionPool counter UNCHANGED', afterHealthy.sessionPool === beforeHealthy.sessionPool);
check('totalShutdowns += 1 (still counts the call)',
    afterHealthy.totalShutdowns === beforeHealthy.totalShutdowns + 1);

// ─── Layer 4: partial mis-wire (only some phases bad) ───────────────────
console.log('\n━━━ Partial mis-wire — only failing phases counted ━━━');

const beforePartial = getInfraMiswireTelemetry();
suppressOutput = true;
await shutdownInfrastructure({
    jobQueue:      { stop: async () => {} },           // healthy
    systemMonitor: { /* missing stop */ },              // mis-wire
    autoScaler:    { stop: () => {} },                  // healthy
    circuitBreaker:{ /* missing stopCleanupTimer */ },  // mis-wire
    sessionPool:   { shutdown: async () => {} }         // healthy
});
suppressOutput = false;
const afterPartial = getInfraMiswireTelemetry();

check('partial: jobQueue counter UNCHANGED',
    afterPartial.jobQueue === beforePartial.jobQueue);
check('partial: systemMonitor counter +1',
    afterPartial.systemMonitor === beforePartial.systemMonitor + 1);
check('partial: autoScaler counter UNCHANGED',
    afterPartial.autoScaler === beforePartial.autoScaler);
check('partial: circuitBreaker counter +1',
    afterPartial.circuitBreaker === beforePartial.circuitBreaker + 1);
check('partial: sessionPool counter UNCHANGED',
    afterPartial.sessionPool === beforePartial.sessionPool);
check('partial: totalMiswires += 2 (only the 2 bad phases)',
    afterPartial.totalMiswires === beforePartial.totalMiswires + 2);
check('partial: lastMiswirePhase = circuitBreaker (last bad phase processed before sessionPool good)',
    afterPartial.lastMiswirePhase === 'circuitBreaker');

// ─── Layer 5: snapshot is a clone — caller cannot mutate live state ─────
console.log('\n━━━ Snapshot immutability — caller mutation does NOT leak ━━━');

const snap = getInfraMiswireTelemetry();
snap.jobQueue = 999999;
snap.totalMiswires = 999999;
const snap2 = getInfraMiswireTelemetry();

check('caller mutation does not affect live jobQueue counter',
    snap2.jobQueue !== 999999);
check('caller mutation does not affect live totalMiswires',
    snap2.totalMiswires !== 999999);

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
if (failed > 0) process.exit(1);

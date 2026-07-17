/**
 * ATP MEDIUM cluster ② — LC-2 + LC-3 (infrastructure).
 * Run: node tests/run-atp-medium-lc2-lc3-node.mjs
 *
 * LC-2 — background/email-scraper-v2.js inline circuit breaker: on a
 *   half-open failure it re-opens with `failures=THRESHOLD, openedAt=now`
 *   but NO cooldown escalation, while the lib breaker
 *   (lib/CircuitBreaker.js) escalates `cooldownMultiplier = min(m*2, 16)`.
 *   A site behind Cloudflare/CAPTCHA is re-probed at a FIXED cadence
 *   forever, burning a fingerprint per probe (Connascence of Algorithm at
 *   distance — divergent duplicate).
 *   CONTRACT: half-open failure escalates the effective cooldown ×2 per
 *   cycle (capped ×16, mirroring the lib); success/recovery resets it.
 *   Tested against the REAL module (imported with mock chrome.storage) —
 *   requires `recordCircuitFailure`/`recordCircuitSuccess` to be exported
 *   as test seams (isCircuitOpen already is).
 *
 * LC-3 — lib/infrastructure.js:156-162 calls `autoScaler.stop()` but
 *   lib/AutoScaler.js has NO stop() → `_recordMiswire('autoScaler')` fires
 *   on EVERY shutdown → totalMiswires >= totalShutdowns always → a real
 *   future mis-wire is buried in noise (poka-yoke destroyed).
 *   CONTRACT: AutoScaler exposes an idempotent stop() honouring the
 *   shutdown contract; a shutdown with a real AutoScaler records ZERO
 *   mis-wires; genuinely mis-wired components still record.
 *
 * LAST-SYNCED: 2026-07-17 with background/email-scraper-v2.js (isCircuitOpen
 *              L273, recordCircuitSuccess L340, recordCircuitFailure L375,
 *              ADAPTIVE_COOLDOWNS.TIMEOUT=15000) and lib/infrastructure.js
 *              shutdownInfrastructure Phase 3.
 */

import { installMockChromeStorage } from '../lib/swState.js';
installMockChromeStorage();
globalThis.chrome.runtime = globalThis.chrome.runtime || { getManifest: () => ({ version: '9.0.1' }), id: 'test' };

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

// Controllable clock — the breaker reads Date.now() at call time.
const realNow = Date.now.bind(Date);
let clockOffset = 0;
Date.now = () => realNow() + clockOffset;

// ═══ LC-2 — email inline breaker must escalate half-open-failure cooldown ══
console.log('\nLC-2 — email breaker exponential backoff (TIMEOUT base cooldown = 15s)');

const emailMod = await import('../background/email-scraper-v2.js');
const { isCircuitOpen } = emailMod;
const recordCircuitFailure = emailMod.recordCircuitFailure;
const recordCircuitSuccess = emailMod.recordCircuitSuccess;

check('lc2-seam recordCircuitFailure exported (test seam)', typeof recordCircuitFailure, 'function');
check('lc2-seam recordCircuitSuccess exported (test seam)', typeof recordCircuitSuccess, 'function');

if (typeof recordCircuitFailure === 'function' && typeof recordCircuitSuccess === 'function') {
    const D = 'lc2.example';
    // Open the circuit: 5 consecutive TIMEOUT failures.
    for (let i = 0; i < 5; i++) await recordCircuitFailure(D, 'TIMEOUT');
    check('lc2a circuit open after threshold (guard)', await isCircuitOpen(D), true);

    // Base cooldown elapsed → half-open probe allowed (guard).
    clockOffset += 16_000;
    check('lc2b half-open probe allowed after base cooldown (guard)', await isCircuitOpen(D), false);

    // Half-open failure #1 → re-open. CONTRACT: cooldown escalates to ~30s.
    await recordCircuitFailure(D, 'TIMEOUT');
    clockOffset += 16_000; // 16s after re-open: inside the escalated window
    check('lc2c 16s after 1st half-open fail: STILL blocked (×2 backoff)', await isCircuitOpen(D), true);
    clockOffset += 15_000; // 31s after re-open: escalated cooldown elapsed
    check('lc2d 31s after 1st half-open fail: probe allowed (backoff bounded)', await isCircuitOpen(D), false);

    // Half-open failure #2 → re-open. CONTRACT: cooldown escalates to ~60s.
    await recordCircuitFailure(D, 'TIMEOUT');
    clockOffset += 45_000; // 45s after re-open: inside ×4 window
    check('lc2e 45s after 2nd half-open fail: STILL blocked (×4 backoff)', await isCircuitOpen(D), true);
    clockOffset += 20_000; // 65s after re-open: ×4 cooldown elapsed
    check('lc2f 65s after 2nd half-open fail: probe allowed', await isCircuitOpen(D), false);

    // Recovery resets the escalation: success in half-open closes the circuit…
    await recordCircuitSuccess(D);
    check('lc2g success in half-open closes circuit (guard)', await isCircuitOpen(D), false);
    // …and a fresh open uses the BASE cooldown again (multiplier reset).
    for (let i = 0; i < 5; i++) await recordCircuitFailure(D, 'TIMEOUT');
    check('lc2h re-opened fresh circuit blocks (guard)', await isCircuitOpen(D), true);
    clockOffset += 16_000;
    check('lc2i fresh circuit probes after BASE cooldown (multiplier was reset)', await isCircuitOpen(D), false);
} else {
    // Seams missing — behavioural contract cannot run yet; count them RED.
    for (const lbl of ['lc2a', 'lc2b', 'lc2c', 'lc2d', 'lc2e', 'lc2f', 'lc2g', 'lc2h', 'lc2i']) {
        check(`${lbl} (blocked: test seams not exported)`, 'not-run', 'run');
    }
}

// ═══ LC-3 — AutoScaler honours the shutdown contract ═══════════════════════
console.log('\nLC-3 — shutdownInfrastructure vs AutoScaler.stop()');

const { AutoScaler } = await import('../lib/AutoScaler.js');
const { shutdownInfrastructure, getInfraMiswireTelemetry } = await import('../lib/infrastructure.js');

{
    const scaler = new AutoScaler();
    check('lc3a AutoScaler exposes stop()', typeof scaler.stop, 'function');

    let threw = false;
    try {
        if (typeof scaler.stop === 'function') { scaler.stop(); scaler.stop(); } // idempotent
        else threw = true;
    } catch { threw = true; }
    check('lc3b stop() is callable and idempotent (no throw)', threw, false);
}
{
    // A shutdown with a REAL AutoScaler must record ZERO autoScaler mis-wires.
    const before = getInfraMiswireTelemetry();
    await shutdownInfrastructure({ autoScaler: new AutoScaler() });
    const after = getInfraMiswireTelemetry();
    check('lc3c real AutoScaler shutdown: no autoScaler mis-wire', after.autoScaler - before.autoScaler, 0);
    check('lc3d real AutoScaler shutdown: no mis-wire at all', after.totalMiswires - before.totalMiswires, 0);
}
{
    // GUARD (green before AND after): the poka-yoke must still fire for a
    // genuinely mis-wired component.
    const before = getInfraMiswireTelemetry();
    await shutdownInfrastructure({ systemMonitor: {} });
    const after = getInfraMiswireTelemetry();
    check('lc3e genuinely mis-wired component still recorded (poka-yoke intact)', after.systemMonitor - before.systemMonitor, 1);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
}
process.exit(failed > 0 ? 1 : 0);

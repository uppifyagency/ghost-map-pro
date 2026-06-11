/**
 * background/index.js — keepalive alarm config tests (B1-1 fix).
 *
 * Run: node tests/run-keepalive-alarm-config-node.mjs
 *
 * Scope (B1-1 invariants — verified via static source analysis):
 *   • alarms.create call uses periodInMinutes >= 0.5 (Chrome production minimum)
 *   • alarms.create call includes delayInMinutes (avoids first-fire race)
 *   • Idle timer reset uses chrome.runtime.getPlatformInfo (documented pattern),
 *     NOT chrome.runtime.sendMessage self-ping (undocumented hack)
 *   • startKeepAlive AND alarms.onAlarm listener both follow this pattern
 *
 * Why static analysis: alarms behavior is browser-only. Verifying the SOURCE
 * matches the documented MV3 contract is the right level of test for a fix
 * whose entire point is "use the documented APIs correctly".
 *
 * LAST-SYNCED: 2026-05-10 with background/index.js:startKeepAlive +
 *              alarms.onAlarm listener (B1-1 fix: HANDOFF_ULTRAREVIEW_BLOCKS.md).
 */

import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const indexPath = join(__dirname, '..', 'background', 'index.js');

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

console.log('\n📦 keepalive alarm config (B1-1 fix)\n');

const src = await readFile(indexPath, 'utf-8');

// Locate startKeepAlive function.
// 2026-06-11 (forensic #5 follow-up): signature gained a `holder` param — the
// keepalive alarm is refcounted across email-scraping and area-search flows.
const startKeepAliveMatch = src.match(/function startKeepAlive\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
checkTrue('startKeepAlive function found', startKeepAliveMatch !== null);

if (startKeepAliveMatch) {
    const body = startKeepAliveMatch[1];

    console.log('\nGroup 1: alarms.create config');

    // Must include delayInMinutes (first-fire race fix)
    checkTrue('delayInMinutes present', /delayInMinutes\s*:\s*0?\.5/.test(body));

    // periodInMinutes must be >= 0.5 (Chrome production minimum)
    const periodMatch = body.match(/periodInMinutes\s*:\s*([\d.]+)/);
    checkTrue('periodInMinutes present', periodMatch !== null);
    if (periodMatch) {
        const period = parseFloat(periodMatch[1]);
        checkTrue(`periodInMinutes (${period}) >= 0.5 (production minimum)`, period >= 0.5);
        checkTrue(`periodInMinutes (${period}) NOT 0.33 (silently clamped)`, period !== 0.33);
    }

    console.log('\nGroup 2: idle-timer reset mechanism');

    // Should use getPlatformInfo (documented), not sendMessage self-ping
    checkTrue('uses chrome.runtime.getPlatformInfo (documented pattern)',
        /chrome\.runtime\.getPlatformInfo\s*\(\s*\)/.test(body));
    checkTrue('does NOT use chrome.runtime.sendMessage heartbeat hack',
        !/chrome\.runtime\.sendMessage\(\{\s*action\s*:\s*['"]heartbeat['"]/.test(body));
}

// Locate alarms.onAlarm listener block (must also use getPlatformInfo)
console.log('\nGroup 3: alarms.onAlarm listener');
const onAlarmMatch = src.match(/chrome\.alarms\.onAlarm\.addListener\(\s*\(alarm\)\s*=>\s*\{([\s\S]*?)\n\}\);/);
checkTrue('onAlarm listener found', onAlarmMatch !== null);

if (onAlarmMatch) {
    const body = onAlarmMatch[1];

    // Same discipline as startKeepAlive
    checkTrue('listener uses getPlatformInfo (documented)',
        /chrome\.runtime\.getPlatformInfo\s*\(\s*\)/.test(body));
    checkTrue('listener does NOT use sendMessage heartbeat hack',
        !/chrome\.runtime\.sendMessage\(\{\s*action\s*:\s*['"]heartbeat['"]/.test(body));
}

// Cross-check: 'B1-1' marker in source documents the fix
console.log('\nGroup 4: documentation marker');
checkTrue('B1-1 fix marker present in source', /B1-1/.test(src));

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

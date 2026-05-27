/**
 * UI-2 — area-search-modal warning timer cleanup on modal close.
 *
 * Run: node tests/run-ui2-area-search-warning-timer-cleanup-node.mjs
 *
 * Bug (pre-fix): showAreaSearchWarning schedules a setTimeout to hide
 * the banner after max(cooldownMs, MIN_MS)+2s and stores the id in
 * _areaSearchWarningTimer. closeAreaSearchModal only flips the modal's
 * display to none — the timer keeps running and fires after the modal
 * is gone. No crash (banner element still in DOM, callback is idempotent),
 * but the timer is a leaked resource that fires after the modal closes
 * and, more visibly, the banner element retains its `display:flex` state
 * if the timer never gets a chance to clear it before re-open.
 *
 * Severity reassessment: the hunter labelled this HIGH. In practice the
 * timer does not accumulate (showAreaSearchWarning at line 465 clears the
 * previous timer before setting a new one) and the callback is harmless,
 * so the bug is LOW — good hygiene, not a hot path.
 *
 * Fix (minimal scope): clear the timer in closeAreaSearchModal. Out of
 * scope: hiding the banner element itself — that is a UX fix for a
 * separate "stale banner on reopen" issue, not the leaked-timer bug.
 *
 * Coverage:
 *   T1 — STATIC: closeAreaSearchModal contains clearTimeout
 *        on _areaSearchWarningTimer.
 *   T2 — STATIC: closeAreaSearchModal nulls out _areaSearchWarningTimer
 *        after clearing (so the next show cycle sees a clean slate).
 *
 * LAST-SYNCED: 2026-05-27 with ui/area-search-modal.js
 *   (_areaSearchWarningTimer decl ~line 432, closeAreaSearchModal ~line 517).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

console.log('\n━━━ UI-2 STATIC: closeAreaSearchModal clears warning timer ━━━');
const src = readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8');

// Slice closeAreaSearchModal function body.
const closeFn = src.match(/function\s+closeAreaSearchModal\s*\(\s*\)\s*\{[\s\S]*?\n\}/);
checkTrue('closeAreaSearchModal function extracted', !!closeFn);
if (closeFn) {
    const body = closeFn[0];
    checkTrue('closeAreaSearchModal calls clearTimeout(_areaSearchWarningTimer)',
        /clearTimeout\s*\(\s*_areaSearchWarningTimer\s*\)/.test(body),
        'UI-2: timer leaks after modal close, fires post-close');
    checkTrue('closeAreaSearchModal nulls _areaSearchWarningTimer',
        /_areaSearchWarningTimer\s*=\s*null/.test(body),
        'UI-2: leaves stale id, next show cycle cannot detect already-cleared');
}

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

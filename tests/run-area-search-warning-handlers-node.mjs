/**
 * B12-1 + B12-2 audit — orphan area_search_warning + area_search_captcha_detected
 * UI handler wiring test runner.
 *
 * Run: node tests/run-area-search-warning-handlers-node.mjs
 *
 * Pre-fix (audit comment 2026-05-07): SW emitted these runtime messages
 * but no UI listener was wired — users saw scraping silently slow/halt
 * with no signal explaining why.
 *
 * Post-fix: handlers wired in:
 *   • ui/area-search-modal.js (in-modal banner with min 8s display time)
 *   • ui/sidepanel.js         (Activity Feed entry + toast)
 *
 * Scope:
 *   • Static source: ui/area-search-modal.js handler dispatches both
 *     'area_search_warning' and 'area_search_captcha_detected' to
 *     showAreaSearchWarning() with correct kind ('warning' | 'captcha').
 *   • Static source: showAreaSearchWarning() implements debounce timer
 *     (clearTimeout on new warning) and min 8s display.
 *   • Static source: ui/sidepanel.js handleBackgroundMessage has cases
 *     for both message actions, calls showToast + addActivity.
 *   • Static source: areaSearchWarningBanner element exists in HTML
 *     template; .warning-banner CSS class defined.
 *   • Pure logic: showAreaSearchWarning composes correct text for each
 *     payload shape (warning {message, cooldownMs}, warning
 *     {type:'high_wake_fail_rate', rate, failed, total}, captcha
 *     {cooldownMs, resumeAt}).
 *   • Pure logic: timer debouncing — newer warning cancels older timer.
 *   • Pure logic: missing payload field defaults to safe fallback.
 *
 * NOT in scope:
 *   • Importing area-search-modal.js / sidepanel.js (they depend on DOM
 *     and chrome.* runtime). We replicate the warning compose semantics
 *     inline.
 *
 * LAST-SYNCED: 2026-05-10 with ui/area-search-modal.js (showAreaSearchWarning
 *   ~line 425) and ui/sidepanel.js handleBackgroundMessage (~line 1726).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function checkContains(label, haystack, needle) {
    checkTrue(label, haystack.includes(needle), `expected to contain ${JSON.stringify(needle)}`);
}

// ─── STATIC: ui/area-search-modal.js ──────────────────────────────────────
console.log('\n━━━ Static: ui/area-search-modal.js ━━━');
const modalSrc = readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8');

// Banner element in HTML template
checkTrue('areaSearchWarningBanner element exists in HTML template',
    /id=["']areaSearchWarningBanner["']/.test(modalSrc));
checkTrue('Banner has aria-live="polite"',
    /aria-live=["']polite["']/.test(modalSrc));
checkTrue('Banner has role="alert"',
    /role=["']alert["']/.test(modalSrc));

// CSS
checkTrue('.warning-banner CSS class defined',
    /\.warning-banner\s*\{/.test(modalSrc));
checkTrue('.warning-banner.captcha CSS variant defined',
    /\.warning-banner\.captcha\s*\{/.test(modalSrc));

// Message handler dispatch
checkTrue('handler has case area_search_warning',
    /case\s*['"]area_search_warning['"]/.test(modalSrc));
checkTrue('handler has case area_search_captcha_detected',
    /case\s*['"]area_search_captcha_detected['"]/.test(modalSrc));
checkTrue("handler dispatches showAreaSearchWarning(payload, 'warning')",
    /showAreaSearchWarning\([^,]+,\s*['"]warning['"]\)/.test(modalSrc));
checkTrue("handler dispatches showAreaSearchWarning(payload, 'captcha')",
    /showAreaSearchWarning\([^,]+,\s*['"]captcha['"]\)/.test(modalSrc));

// showAreaSearchWarning implementation
checkTrue('showAreaSearchWarning function defined',
    /function\s+showAreaSearchWarning\s*\(/.test(modalSrc));
checkTrue('Min display time constant present (>=8000ms)',
    /AREA_SEARCH_WARNING_MIN_MS\s*=\s*8000/.test(modalSrc));
checkTrue('Debounce: clearTimeout(_areaSearchWarningTimer) before new setTimeout',
    /clearTimeout\(_areaSearchWarningTimer\)/.test(modalSrc));
checkTrue('Banner null-check (modal not yet rendered)',
    /if\s*\(!banner.*?return/.test(modalSrc));
checkTrue("Captcha branch sets banner.classList.toggle('captcha', isCaptcha)",
    /classList\.toggle\(['"]captcha['"]/.test(modalSrc));
checkTrue('Banner shown via banner.style.display = "flex"',
    /banner\.style\.display\s*=\s*['"]flex['"]/.test(modalSrc));

// ─── STATIC: ui/sidepanel.js ──────────────────────────────────────────────
console.log('\n━━━ Static: ui/sidepanel.js ━━━');
const sidepanelSrc = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');

checkTrue('sidepanel handler has case area_search_warning',
    /case\s*['"]area_search_warning['"]/.test(sidepanelSrc));
checkTrue('sidepanel handler has case area_search_captcha_detected',
    /case\s*['"]area_search_captcha_detected['"]/.test(sidepanelSrc));

// Extract bodies of those cases for deeper checks
const warningCaseMatch = sidepanelSrc.match(
    /case\s*['"]area_search_warning['"][\s\S]*?break;/
);
checkTrue('warning case body extracted', !!warningCaseMatch);
if (warningCaseMatch) {
    const body = warningCaseMatch[0];
    checkTrue('warning case calls showToast', /showToast\(/.test(body));
    checkTrue('warning case calls addActivity', /addActivity\(/.test(body));
    checkTrue("warning case uses status:'warning'",
        /status:\s*['"]warning['"]/.test(body));
    checkTrue('warning case branches on payload.type === high_wake_fail_rate',
        /high_wake_fail_rate/.test(body));
}

const captchaCaseMatch = sidepanelSrc.match(
    /case\s*['"]area_search_captcha_detected['"][\s\S]*?break;/
);
checkTrue('captcha case body extracted', !!captchaCaseMatch);
if (captchaCaseMatch) {
    const body = captchaCaseMatch[0];
    checkTrue('captcha case calls showToast', /showToast\(/.test(body));
    checkTrue('captcha case calls addActivity', /addActivity\(/.test(body));
    checkTrue("captcha case uses status:'error'",
        /status:\s*['"]error['"]/.test(body));
    checkTrue('captcha case displays cooldown seconds (cooldownMs / 1000)',
        /cooldownMs\s*\/\s*1000/.test(body));
}

// ─── STATIC: background/area-search.js audit comments updated ────────────
console.log('\n━━━ Static: background/area-search.js audit comments ━━━');
const areaSearchSrc = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');

checkTrue('B12-1 audit comment removed/updated',
    !/AUDIT 2026-05-07: no UI listener wired for area_search_warning/.test(areaSearchSrc),
    'pre-fix audit comment must be replaced with B12-1 FIX note');
checkTrue('B12-2 audit comment removed/updated',
    !/AUDIT 2026-05-07: no UI listener wired \(verified\)\. UX decision pending/.test(areaSearchSrc),
    'pre-fix audit comment must be replaced with B12-2 FIX note');
checkTrue('B12-1 FIX comment added',
    /B12-1 FIX/.test(areaSearchSrc));
checkTrue('B12-2 FIX comment added',
    /B12-2 FIX/.test(areaSearchSrc));

// ─── PURE LOGIC: showAreaSearchWarning compose semantics ──────────────────
console.log('\n━━━ Pure logic: warning text composition ━━━');

// Inline replica of compose logic from showAreaSearchWarning
function composeWarningText(payload, kind) {
    const isCaptcha = kind === 'captcha';
    if (isCaptcha) {
        const cd = (payload && typeof payload.cooldownMs === 'number') ? payload.cooldownMs : 0;
        return `CAPTCHA detected — extension will retry after cooldown (${Math.round(cd / 1000)}s)`;
    } else if (payload && payload.type === 'high_wake_fail_rate') {
        const pct = Math.round((payload.rate || 0) * 100);
        return `High tab wake-fail rate (${pct}% — ${payload.failed}/${payload.total}). Some records will fall back to legacy DOM extraction.`;
    } else if (payload && typeof payload.message === 'string') {
        const cd = (typeof payload.cooldownMs === 'number') ? Math.round(payload.cooldownMs / 1000) : null;
        return cd !== null ? `${payload.message} (cooldown: ${cd}s)` : payload.message;
    } else {
        return 'Area search warning (no details).';
    }
}

// Test 1: captcha with cooldown
check('captcha with 30s cooldown',
    composeWarningText({ cooldownMs: 30000, resumeAt: Date.now() + 30000 }, 'captcha'),
    'CAPTCHA detected — extension will retry after cooldown (30s)');

// Test 2: captcha with no cooldown (defensive)
check('captcha with missing cooldown defaults to 0s',
    composeWarningText({}, 'captcha'),
    'CAPTCHA detected — extension will retry after cooldown (0s)');

// Test 3: warning with high_wake_fail_rate
check('high_wake_fail_rate warning',
    composeWarningText({ type: 'high_wake_fail_rate', rate: 0.45, failed: 9, total: 20 }, 'warning'),
    'High tab wake-fail rate (45% — 9/20). Some records will fall back to legacy DOM extraction.');

// Test 4: warning with message + cooldown
check('warning with message + cooldown',
    composeWarningText({ message: 'Captcha detection triggered. Pausing.', cooldownMs: 60000 }, 'warning'),
    'Captcha detection triggered. Pausing. (cooldown: 60s)');

// Test 5: warning with message but NO cooldown
check('warning with message but no cooldown',
    composeWarningText({ message: 'Generic warning' }, 'warning'),
    'Generic warning');

// Test 6: empty payload defaults
check('empty payload fallback',
    composeWarningText({}, 'warning'),
    'Area search warning (no details).');

// Test 7: null payload fallback
check('null payload fallback',
    composeWarningText(null, 'warning'),
    'Area search warning (no details).');

// ─── PURE LOGIC: timer debounce semantics ─────────────────────────────────
console.log('\n━━━ Pure logic: timer debounce ━━━');

// Replicate the timer behavior with a mock setTimeout
function makeTimerHarness() {
    const fired = [];
    let nextTimerId = 1;
    const pending = new Map();
    const fakeSetTimeout = (fn, ms) => {
        const id = nextTimerId++;
        pending.set(id, { fn, ms, fired: false });
        return id;
    };
    const fakeClearTimeout = (id) => {
        if (pending.has(id)) {
            pending.set(id, { ...pending.get(id), cleared: true });
        }
    };
    const tick = () => {
        for (const [id, entry] of pending) {
            if (!entry.cleared && !entry.fired) {
                entry.fn();
                entry.fired = true;
                fired.push(id);
            }
        }
    };
    return { fakeSetTimeout, fakeClearTimeout, tick, fired, pending };
}

// Replicate the debounce logic from showAreaSearchWarning
function showWarning(state, payload, kind, harness, MIN_MS = 8000) {
    const isCaptcha = kind === 'captcha';
    const cdMs = (payload && typeof payload.cooldownMs === 'number') ? payload.cooldownMs : 0;
    const displayMs = Math.max(cdMs, MIN_MS) + 2000;
    if (state.timer !== null) harness.fakeClearTimeout(state.timer);
    state.timer = harness.fakeSetTimeout(() => {
        state.timer = null;
        state.hidden = true;
    }, displayMs);
    state.hidden = false;
    state.lastDisplayMs = displayMs;
}

// Test 8: single warning sets timer
{
    const state = { timer: null, hidden: true };
    const harness = makeTimerHarness();
    showWarning(state, { cooldownMs: 30000 }, 'captcha', harness);
    checkTrue('single warning sets timer', state.timer !== null);
    check('display time = max(30000, 8000) + 2000', state.lastDisplayMs, 32000);
}

// Test 9: short cooldown still uses min 8s
{
    const state = { timer: null, hidden: true };
    const harness = makeTimerHarness();
    showWarning(state, { cooldownMs: 1000 }, 'warning', harness);
    check('short cooldown clamped to MIN_MS', state.lastDisplayMs, 10000);
}

// Test 10: second warning clears first timer
{
    const state = { timer: null, hidden: true };
    const harness = makeTimerHarness();
    showWarning(state, { cooldownMs: 30000 }, 'captcha', harness);
    const firstTimer = state.timer;
    showWarning(state, { cooldownMs: 60000 }, 'captcha', harness);
    const secondTimer = state.timer;
    checkTrue('second warning replaced timer', firstTimer !== secondTimer);
    checkTrue('first timer was cleared',
        harness.pending.get(firstTimer).cleared === true);
    checkTrue('second timer NOT cleared',
        !harness.pending.get(secondTimer).cleared);
}

// Test 11: timer fires → state.hidden becomes true
{
    const state = { timer: null, hidden: true };
    const harness = makeTimerHarness();
    showWarning(state, { cooldownMs: 5000 }, 'warning', harness);
    checkTrue('immediately after show, hidden is false', !state.hidden);
    harness.tick();
    checkTrue('after tick, hidden is true', state.hidden);
    check('after fire, timer is null', state.timer, null);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

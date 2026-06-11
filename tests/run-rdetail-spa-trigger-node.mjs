/**
 * Forensic #2 (2026-06-11) — R-DETAIL trigger dead for SPA navigation.
 *
 * Bug: observer.js (ISOLATED world) monkey-patched ITS OWN history.pushState
 * and listened to its own synthetic `ghostmap:locationchange` — but the page's
 * SPA navigation happens on the MAIN-world history object, which the ISOLATED
 * patch can never see. The dominant flow (click on a list card → /maps/place/
 * detail panel) therefore NEVER fired the R-DETAIL trigger; only popstate
 * (back/forward) and the initial fire worked.
 *
 * Fix: the MAIN-world watcher (maps-state-watcher.js) already patches the
 * page's real history and dispatches `gmp:urlchange` on window. DOM events
 * cross isolated-world boundaries, so observer.js now listens to that event
 * (+ popstate) and the dead ISOLATED history patch is deleted.
 *
 * Scope (static source — the two files form a cross-world EVENT-NAME CONTRACT
 * that no import-based test can see; this is the same idiom as
 * run-state-watcher-rearm-node.mjs):
 *   • observer.js: _setupDetailWatcher listens to `gmp:urlchange`.
 *   • observer.js: _teardownDetailWatcher removes the same listener.
 *   • observer.js: the dead ISOLATED history patch is gone (no pushState
 *     reassignment, no ghostmap:locationchange, no __ghostMapHistoryHooked).
 *   • observer.js: popstate listener and initial fire are still present.
 *   • maps-state-watcher.js: dispatches `gmp:urlchange` from BOTH the
 *     pushState and replaceState wrappers (the producing side of the contract).
 *
 * LAST-SYNCED: 2026-06-11 with content/gmb/observer.js _setupDetailWatcher /
 *   _teardownDetailWatcher and content/gmb/maps-state-watcher.js
 *   installUrlChangeWatcher.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

const observerSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');
const watcherSrc = readFileSync(resolve(root, 'content/gmb/maps-state-watcher.js'), 'utf8');

console.log('\n━━━ observer.js (ISOLATED) — consuming side ━━━');
const setupBody = observerSrc.match(/_setupDetailWatcher\(\)\s*\{[\s\S]*?\n    \}/)?.[0] || '';
const teardownBody = observerSrc.match(/_teardownDetailWatcher\(\)\s*\{[\s\S]*?\n    \}/)?.[0] || '';
checkTrue('_setupDetailWatcher found', setupBody.length > 0);
checkTrue('_teardownDetailWatcher found', teardownBody.length > 0);
checkTrue('setup listens to gmp:urlchange (MAIN-world SPA signal)',
    /addEventListener\(\s*['"]gmp:urlchange['"]/.test(setupBody));
checkTrue('setup still listens to popstate (back/forward + degraded path)',
    /addEventListener\(\s*['"]popstate['"]/.test(setupBody));
checkTrue('setup still has the initial fire for the current URL',
    setupBody.includes('this._onDetailUrlMaybeChanged()'));
checkTrue('teardown removes the gmp:urlchange listener',
    /removeEventListener\(\s*['"]gmp:urlchange['"]/.test(teardownBody));
checkTrue('dead ISOLATED history patch deleted: no pushState reassignment',
    !/history\.pushState\s*=/.test(observerSrc),
    'observer.js must not patch history — ISOLATED world never sees page pushState');
checkTrue('dead synthetic event deleted: no ghostmap:locationchange anywhere',
    !observerSrc.includes('ghostmap:locationchange'));
checkTrue('dead idempotency sentinel deleted: no __ghostMapHistoryHooked',
    !observerSrc.includes('__ghostMapHistoryHooked'));

console.log('\n━━━ maps-state-watcher.js (MAIN) — producing side ━━━');
const dispatchCount = (watcherSrc.match(/dispatchEvent\(new Event\(\s*['"]gmp:urlchange['"]\s*\)\)/g) || []).length;
checkTrue('dispatches gmp:urlchange from both pushState and replaceState wrappers',
    dispatchCount >= 2, `found ${dispatchCount} dispatch sites, expected ≥2`);
checkTrue('wrappers patch the REAL page history (MAIN world)',
    /history\.pushState\s*=\s*_ourPushWrapper/.test(watcherSrc));

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

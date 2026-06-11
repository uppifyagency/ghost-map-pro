/**
 * Forensic #5 + #7 (2026-06-11) — keepalive leak + dishonest finishTurbo.
 *
 * #5 KEEPALIVE LEAK: startKeepAlive() fired on 'start_area_search' but
 * stopKeepAlive() only in the MANUAL 'stop_area_search' handler. A run that
 * completed on its own (or aborted, or saturated) left the 30s alarm keeping
 * the SW alive indefinitely — battery/resource leak defeating the MV3
 * lifecycle design. Fix: every run-end path converges in finishTurbo, which
 * now invokes an _onRunFinished hook; background/index.js registers
 * stopKeepAlive() there.
 *
 * #7 DISHONEST FINISH:
 *   (a) the 3-consecutive-batch-errors abort called resetTurboState() BEFORE
 *       finishTurbo computed `Date.now() - TURBO_STATE.startTime` → startTime
 *       null → ~56-year "epochal" duration in the dialog (the same bug was
 *       fixed in broadcastProgress but not here), and the dialog stats were
 *       wiped. Fix: abort no longer resets early (finishTurbo resets at the
 *       end of every path) + defensive startTime guard.
 *   (b) every exit path showed "Area Search Complete! 🎉" — fix: payload now
 *       carries reason: completed|stopped|aborted|saturated and the modal
 *       picks an honest header.
 *
 * Static-source idiom (run-state-watcher-rearm-node.mjs): area-search.js is a
 * chrome-bound MV3 module, not importable in Node.
 *
 * LAST-SYNCED: 2026-06-11 with background/area-search.js (finishTurbo,
 * stopTurbo, abort branch, saturation branch), background/index.js
 * (setOnRunFinished registration), ui/area-search-modal.js (handleComplete).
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

const asSrc = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const modalSrc = readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8');

console.log('\n━━━ #5 keepalive — every run-end path releases the alarm ━━━');
checkTrue('area-search.js exports setOnRunFinished',
    /export\s*\{[^}]*setOnRunFinished[^}]*\}/.test(asSrc));
checkTrue('default export exposes setOnRunFinished too',
    /export default \{[^}]*setOnRunFinished[^}]*\}/.test(asSrc));
const finishBody = asSrc.match(/async function finishTurbo\(\)[\s\S]*?\n\}/)?.[0] || '';
checkTrue('finishTurbo located', finishBody.length > 0);
checkTrue('finishTurbo invokes the _onRunFinished hook',
    /_onRunFinished\?\.\(/.test(finishBody));
checkTrue('hook invocation is exception-guarded (a bad hook cannot break finalize)',
    /try\s*\{\s*_onRunFinished\?\.\([\s\S]*?\}\s*catch/.test(finishBody));
checkTrue('index.js registers stopKeepAlive via setOnRunFinished (area-search holder)',
    /AreaSearch\.setOnRunFinished\(\s*\([^)]*\)\s*=>\s*\{[\s\S]{0,300}?stopKeepAlive\(\s*'area-search'\s*\)/.test(idxSrc));
// Adversarial follow-up B1: the alarm is SHARED with email scraping — the
// refcount must exist and both flows must use distinct holders.
checkTrue('keepalive is holder-refcounted (_keepAliveHolders set exists)',
    /_keepAliveHolders\s*=\s*new Set\(\)/.test(idxSrc));
checkTrue('stopKeepAlive only clears the alarm when NO holders remain',
    /_keepAliveHolders\.delete\([\s\S]{0,200}?_keepAliveHolders\.size\s*>\s*0[\s\S]{0,200}?return/.test(idxSrc));
checkTrue('email-scraping flow uses its own holder tag',
    /startKeepAlive\('email-scraping'\)/.test(idxSrc) && /stopKeepAlive\('email-scraping'\)/.test(idxSrc));
checkTrue('area-search flow uses its own holder tag',
    /startKeepAlive\('area-search'\)/.test(idxSrc) && /stopKeepAlive\('area-search'\)/.test(idxSrc));
checkTrue('factory reset clears ALL holders (stopKeepAliveAll)',
    /function stopKeepAliveAll\(\)/.test(idxSrc) && /stopKeepAliveAll\(\);/.test(idxSrc));

console.log('\n━━━ #7a — no epochal duration on abort ━━━');
const abortBranch = asSrc.match(/Aborting area search[\s\S]{0,900}?break;/)?.[0] || '';
checkTrue('abort branch located', abortBranch.length > 0);
const abortCodeOnly = abortBranch.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
checkTrue('abort branch NO LONGER calls resetTurboState() before finishTurbo',
    !/resetTurboState\(\)/.test(abortCodeOnly),
    'early reset nulls startTime → 56-year duration + wiped dialog stats');
checkTrue('abort branch tags reason aborted', /_finishReason\s*=\s*'aborted'/.test(abortBranch));
checkTrue('finishTurbo guards null startTime for duration',
    /TURBO_STATE\.startTime\s*\?\s*Date\.now\(\)\s*-\s*TURBO_STATE\.startTime\s*:\s*0/.test(finishBody));
checkTrue('finishTurbo still resets state at the end (BUG-002 memory-leak cover)',
    /resetTurboState\(\)/.test(finishBody));

console.log('\n━━━ #7b — honest reason on every exit path ━━━');
checkTrue('saturation branch tags reason saturated',
    /_finishReason\s*=\s*'saturated'/.test(asSrc));
checkTrue('stopTurbo tags reason stopped (only when a run is active)',
    /if\s*\(TURBO_STATE\.isRunning\)\s*_finishReason\s*=\s*'stopped'/.test(asSrc));
checkTrue('startTurboV3 clears stale reason at run start',
    /_finishReason\s*=\s*null;[\s\S]{0,400}Object\.assign\(TURBO_STATE/.test(asSrc));
checkTrue('finishTurbo consumes reason once (default completed)',
    /const reason\s*=\s*_finishReason\s*\|\|\s*'completed';\s*\n\s*_finishReason\s*=\s*null;/.test(finishBody));
checkTrue('area_search_complete payload carries reason',
    /action:\s*'area_search_complete',\s*\n\s*payload:\s*\{[\s\S]*?reason/.test(asSrc));

console.log('\n━━━ #7b — modal renders reason honestly ━━━');
checkTrue('modal reads result.reason with completed fallback',
    /result\.reason\s*\|\|\s*'completed'/.test(modalSrc));
for (const r of ['completed', 'stopped', 'aborted', 'saturated']) {
    checkTrue(`modal has a distinct header for "${r}"`, new RegExp(`${r}:\\s*'`).test(modalSrc));
}
checkTrue('aborted header is NOT celebratory',
    /aborted:\s*'⚠️/.test(modalSrc));
checkTrue('stopped header is NOT celebratory',
    /stopped:\s*'⏹️/.test(modalSrc));

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

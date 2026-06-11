/**
 * Forensic #8 (2026-06-11) — sidepanel.html malformed markup + phantom
 * refreshStats() in failed-modal.js.
 *
 * (a) The settings modal's .modal-footer was authored INSIDE .modal-body and
 *     the #settingsModal overlay div was never closed (136 div openings vs
 *     135 closings, counted mechanically). The HTML parser auto-corrects, so
 *     the live DOM differed from the authored markup (footer inheriting the
 *     body's padding/scroll). Fix: footer is a sibling of .modal-body inside
 *     .modal-content; overlay properly closed.
 * (b) failed-modal.js:434 called refreshStats(), a function that exists
 *     NOWHERE in the repo — the typeof guard made it a silent no-op, so the
 *     main panel stats never refreshed after "Retry All Failed". Fix: call
 *     the real facade, window.GhostMapUI.loadStats().
 *
 * Run: node tests/run-sidepanel-html-integrity-node.mjs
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

console.log('\n━━━ #8a sidepanel.html — authored markup == intended DOM ━━━');
const rawHtml = readFileSync(resolve(root, 'ui/sidepanel.html'), 'utf8');
const html = rawHtml.replace(/<!--[\s\S]*?-->/g, ''); // comments must not skew counts

const opens = (html.match(/<div\b/g) || []).length;
const closes = (html.match(/<\/div>/g) || []).length;
check('div openings == div closings', opens, closes);

// Nesting must never go negative (a stray close would also balance the count).
{
    let depth = 0, neverNegative = true;
    for (const line of html.split('\n')) {
        depth += (line.match(/<div\b/g) || []).length - (line.match(/<\/div>/g) || []).length;
        if (depth < 0) { neverNegative = false; break; }
    }
    checkTrue('div nesting depth never goes negative and ends at 0', neverNegative && depth === 0);
}

// The settings modal footer must be a SIBLING of .modal-body (i.e. the body
// closes before the footer opens), not nested inside it.
{
    const modal = html.slice(html.indexOf('id="settingsModal"'));
    const bodyStart = modal.indexOf('class="modal-body"');
    const footerStart = modal.indexOf('class="modal-footer"');
    checkTrue('settings modal has both modal-body and modal-footer',
        bodyStart !== -1 && footerStart !== -1);
    const between = modal.slice(bodyStart, footerStart);
    let depth = 1; // we start inside the modal-body div
    for (const m of between.matchAll(/<div\b|<\/div>/g)) {
        depth += m[0] === '</div>' ? -1 : 1;
    }
    // `between` ends just before `class="modal-footer"`, so the footer's own
    // `<div ` IS included (+1). Sibling layout: body's close is in between
    // (-1) → depth 1 (just the footer's open). Nested (pre-fix) layout: body
    // never closed → depth 2.
    check('modal-footer opens AFTER modal-body closed (sibling, not child)', depth, 1);
}

console.log('\n━━━ #8b failed-modal — stats refresh goes to a REAL function ━━━');
const failedModalSrc = readFileSync(resolve(root, 'ui/failed-modal.js'), 'utf8');
const sidepanelSrc = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');
checkTrue('failed-modal no longer references phantom refreshStats',
    !/\brefreshStats\s*\(/.test(failedModalSrc));
checkTrue('failed-modal calls window.GhostMapUI.loadStats() (guarded)',
    /window\.GhostMapUI\?\.loadStats\s*===\s*'function'/.test(failedModalSrc) &&
    /window\.GhostMapUI\.loadStats\(\)/.test(failedModalSrc));
checkTrue('sidepanel.js actually exposes loadStats on window.GhostMapUI',
    /window\.GhostMapUI\s*=\s*\{[\s\S]*?\bloadStats\b[\s\S]*?\}/.test(sidepanelSrc),
    'the target of the fix must exist — phantom-function bug all over again otherwise');

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

/**
 * CT-4 — observer postMessage origin check falsy-bypass regression test.
 *
 * Run: node tests/run-ct4-observer-origin-check-falsy-node.mjs
 *
 * Bug (pre-fix): `if (event.origin && event.origin !== location.origin) return;`
 * Short-circuit AND: when event.origin is falsy ("", null, undefined),
 * the whole condition is false, the return never fires, and the message
 * proceeds to type-dispatch unvalidated.
 *
 * In standard window.postMessage from MAIN world the browser sets
 * event.origin to the document origin, so this path is hard to reach
 * legitimately. The risk is theoretical (future MessageChannel /
 * Worker / sandbox-null integrations) but the fix is one operator and
 * has no behavioural cost on legitimate senders — every legit sender
 * in the codebase uses window.postMessage(..., location.origin),
 * so event.origin will be location.origin (not falsy).
 *
 * Fix: drop the `event.origin &&` short-circuit so falsy origins are
 * rejected as not-equal to location.origin.
 *
 * Coverage:
 *   T1 — STATIC: line 182 uses the strict form
 *        `if (event.origin !== location.origin) return;` (no `&&`).
 *   T2 — PURE LOGIC: event.origin === location.origin → message processed.
 *   T3 — PURE LOGIC: event.origin === '' (falsy) → message dropped.
 *   T4 — PURE LOGIC: event.origin === null (falsy) → message dropped.
 *   T5 — PURE LOGIC: event.origin === 'https://evil.example' → dropped.
 *
 * LAST-SYNCED: 2026-05-27 with content/gmb/observer.js (state-map
 *   listener guard ~line 182).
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
function checkEq(label, a, b) {
    const ok = JSON.stringify(a) === JSON.stringify(b);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
}

// ─── T1 STATIC: origin check must be strict (no short-circuit) ────────
console.log('\n━━━ T1 STATIC: observer.js origin guard is strict ━━━');
const src = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');

// Anti-regression: the legacy short-circuit pattern MUST NOT appear.
checkTrue('no legacy short-circuit `event.origin && event.origin !==`',
    !/event\.origin\s*&&\s*event\.origin\s*!==/.test(src),
    'CT-4: short-circuit allows falsy origin to bypass guard');

// Positive: strict equality form must be present at least once.
checkTrue('strict guard `if (event.origin !== location.origin) return;` present',
    /if\s*\(\s*event\.origin\s*!==\s*location\.origin\s*\)\s*return\s*;/.test(src),
    'CT-4: missing the post-fix strict form');

// ─── PURE LOGIC: replicate the listener gate ─────────────────────────
// We do not import observer.js (instance class bound to chrome.* APIs).
// We replicate the gate exactly per the post-fix source.
function makeGate(locationOrigin) {
    const received = [];
    function onMessage(event) {
        if (event.origin !== locationOrigin) return;
        received.push(event.data);
    }
    return { onMessage, received };
}

// ─── T2: same-origin → processed ──────────────────────────────────────
console.log('\n━━━ T2 PURE: same-origin message processed ━━━');
{
    const g = makeGate('https://www.google.com');
    g.onMessage({ origin: 'https://www.google.com', data: { type: 'gmp:state-map' } });
    checkEq('same-origin message reaches dispatch', g.received.length, 1);
}

// ─── T3: empty-string origin (falsy) → dropped ────────────────────────
console.log('\n━━━ T3 PURE: empty-string origin (falsy) dropped ━━━');
{
    const g = makeGate('https://www.google.com');
    g.onMessage({ origin: '', data: { type: 'gmp:state-map' } });
    checkEq('falsy "" origin rejected (post-fix)', g.received.length, 0);
}

// ─── T4: null origin → dropped ────────────────────────────────────────
console.log('\n━━━ T4 PURE: null origin dropped ━━━');
{
    const g = makeGate('https://www.google.com');
    g.onMessage({ origin: null, data: { type: 'gmp:state-map' } });
    checkEq('null origin rejected', g.received.length, 0);
}

// ─── T5: cross-origin → dropped (regression on legit case) ────────────
console.log('\n━━━ T5 PURE: cross-origin dropped (no regression) ━━━');
{
    const g = makeGate('https://www.google.com');
    g.onMessage({ origin: 'https://evil.example', data: { type: 'gmp:state-map' } });
    checkEq('cross-origin rejected', g.received.length, 0);
}

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

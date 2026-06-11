/**
 * Wave 4 audit — P2/P3 batch cleanup.
 *
 * Run: node tests/run-wave4-cleanup-node.mjs
 *
 * 5 fixes bundled per audit explicit annotation "batch merge, low-risk":
 *
 *   B11-5 (P2): lib/utils.js THROTTLE_MS.info: 0 → 100 (max 10 logs/sec).
 *   B11-3 (P3): RETIRED 2026-05-29 — the original intent (encodeURIComponent
 *               the placeIdentifier+placeId in the dataMatch branch) is HARMFUL,
 *               not low-risk: that branch feeds getCanonicalDbKey, whose
 *               explicit contract (urlNormalizer.js:241 "DO NOT REFACTOR to
 *               encodeURIComponent ... silently orphans existing data") forbids
 *               it. e.g. 'Bar+Sport' → encode → 'Bar%2BSport' ≠ existing key →
 *               mass dedup failure (v9.8.1 silent-loss class). Also moot: the
 *               extraction regex [^/?#@]+ already excludes ?/#. The assertion is
 *               inverted into a REGRESSION GUARD that the dataMatch branch stays
 *               raw and the DO-NOT-REFACTOR guard remains.
 *   B12-5 (P3): content/gmb/index.js — removed deprecated cases
 *               force_collect_all, get_status, reset + getStatus + reset
 *               private helpers.
 *   B7-MOD:     background/offscreen-manager.js — removed unused
 *               closeOffscreenDocument() (zero callers, audited).
 *   B9-1 (P3):  ui/sidepanel-debounce.js — removed dead code module
 *               (zero importers).
 *
 * Scope:
 *   • Static: B11-5 — THROTTLE_MS.info >= 100, comment documents reason.
 *   • Static: B11-3 — placeIdentifier passed through encodeURIComponent
 *                     +decodeURIComponent in the dataMatch branch (not
 *                     just fallback).
 *   • Static: B12-5 — case 'force_collect_all'|'get_status'|'reset'
 *                     removed from switch; getStatus/reset functions gone.
 *   • Static: B7-MOD — closeOffscreenDocument removed; default export
 *                     no longer references it.
 *   • Static: B9-1 — sidepanel-debounce.js file does NOT exist.
 *   • Pure logic: B11-5 — throttle prevents broadcast within 100ms window.
 *   • Pure logic: B11-3 — encoding survives `?`/`#`/`&` chars.
 *
 * NOT in scope:
 *   • Runtime DOM/chrome.* tests for B12-5/B7-MOD/B9-1 (deletions only —
 *     existence/non-existence is the test).
 *
 * LAST-SYNCED: 2026-05-29. B11-5 + B12-5 applied to production; B11-3 retired
 *   (inverted into a regression guard — see above); B7-MOD + B9-1 already done.
 */

import { readFileSync, existsSync } from 'node:fs';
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
function checkFalse(label, condition, hint = '') {
    checkTrue(label, !condition, hint);
}

// ─── B11-5: THROTTLE_MS.info ───────────────────────────────────────────────
console.log('\n━━━ B11-5: lib/utils.js THROTTLE_MS.info ━━━');
const utilsSrc = readFileSync(resolve(root, 'lib/utils.js'), 'utf8');

const throttleMatch = utilsSrc.match(/THROTTLE_MS\s*=\s*\{([\s\S]*?)\}/);
checkTrue('THROTTLE_MS extracted', !!throttleMatch);
if (throttleMatch) {
    const blk = throttleMatch[1];
    checkTrue('info >= 100ms throttle (was 0 = unlimited)',
        /info:\s*100/.test(blk),
        'pre-fix: info: 0 → 100+ msg/sec spam');
    checkTrue('B11-5 FIX comment present',
        /B11-5 FIX/.test(utilsSrc));
}

// ─── B11-3 (RETIRED → regression guard): urlNormalizer canonical-key contract ─
console.log('\n━━━ B11-3 (guard): lib/urlNormalizer.js dataMatch stays RAW ━━━');
const urlNormSrc = readFileSync(resolve(root, 'lib/urlNormalizer.js'), 'utf8');

// The dataMatch branch feeds getCanonicalDbKey, whose canonical byte sequence
// keys thousands of existing IndexedDB rows. Pre-encoding the placeIdentifier
// here (the original B11-3 ask) would change that key and orphan all of them.
// GUARD: assert the branch stays RAW and the DO-NOT-REFACTOR contract remains.
const dataMatchBranch = urlNormSrc.match(
    /if\s*\(dataMatch\)[\s\S]*?return\s+`https:[\s\S]*?`;/
);
checkTrue('dataMatch branch extracted', !!dataMatchBranch);
if (dataMatchBranch) {
    const blk = dataMatchBranch[0];
    checkFalse('dataMatch branch does NOT encodeURIComponent the placeIdentifier (would orphan keys)',
        /encodeURIComponent\(decodeURIComponent\(placeIdentifier\)\)/.test(blk),
        'B11-3 was RETIRED — encoding here breaks the canonical DB key');
    checkTrue('dataMatch returns the RAW placeIdentifier (canonical contract)',
        /place\/\$\{placeIdentifier\}\?cid=/.test(blk));
}
checkTrue('getCanonicalDbKey retains the DO-NOT-REFACTOR-to-encodeURIComponent guard',
    /DO NOT REFACTOR to encodeURIComponent/.test(urlNormSrc));

// ─── B12-5: deprecated content-script actions removed ──────────────────────
console.log('\n━━━ B12-5: content/gmb/index.js deprecated removals ━━━');
const contentSrc = readFileSync(resolve(root, 'content/gmb/index.js'), 'utf8');

checkFalse('case force_collect_all REMOVED',
    /case\s*['"]force_collect_all['"]/.test(contentSrc));
checkFalse('case get_status REMOVED',
    /case\s*['"]get_status['"]/.test(contentSrc));
checkFalse('case reset REMOVED',
    /case\s*['"]reset['"]/.test(contentSrc));

// Helpers removed
checkFalse('function getStatus() REMOVED',
    /function\s+getStatus\(\)/.test(contentSrc));
checkFalse('function reset() REMOVED',
    /^function\s+reset\(\)/m.test(contentSrc));
checkTrue('B12-5 FIX comment present (audit trail)',
    /B12-5 FIX/.test(contentSrc));

// start_scraping and stop_scraping STILL PRESENT (not removed)
checkTrue("'start_scraping' case retained",
    /case\s*['"]start_scraping['"]/.test(contentSrc));
checkTrue("'stop_scraping' case retained",
    /case\s*['"]stop_scraping['"]/.test(contentSrc));

// ─── B7-MOD: closeOffscreenDocument removed ────────────────────────────────
console.log('\n━━━ B7-MOD: background/offscreen-manager.js closeOffscreenDocument removed ━━━');
const offscreenSrc = readFileSync(resolve(root, 'background/offscreen-manager.js'), 'utf8');

checkFalse('closeOffscreenDocument function REMOVED',
    /function\s+closeOffscreenDocument\(/.test(offscreenSrc));
checkFalse('export of closeOffscreenDocument REMOVED',
    /export\s+async\s+function\s+closeOffscreenDocument/.test(offscreenSrc));
checkFalse('default export no longer references closeOffscreenDocument',
    /default[\s\S]*?closeOffscreenDocument/.test(offscreenSrc));
checkTrue('setupOffscreenDocument STILL exported',
    /export\s+async\s+function\s+setupOffscreenDocument/.test(offscreenSrc));
checkTrue('ensureOffscreenReady STILL exported',
    /export\s+async\s+function\s+ensureOffscreenReady/.test(offscreenSrc));

// ─── B9-1: sidepanel-debounce.js removed ───────────────────────────────────
console.log('\n━━━ B9-1: ui/sidepanel-debounce.js removed ━━━');

checkFalse('ui/sidepanel-debounce.js DOES NOT exist',
    existsSync(resolve(root, 'ui/sidepanel-debounce.js')),
    'file should be deleted');

// Verify no orphan references
function searchInDir(dir, pattern, exts = ['.js', '.html', '.json']) {
    const found = [];
    const entries = require('fs').readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) {
            found.push(...searchInDir(full, pattern, exts));
        } else if (exts.some(e => entry.name.endsWith(e))) {
            const content = readFileSync(full, 'utf8');
            if (pattern.test(content)) found.push(full);
        }
    }
    return found;
}
// Use simpler approach: just check the main entry points.
// Forensic #6 (2026-06-11): extended to the browser-test harness — a stale
// sidepanel-debounce import in tests/sidepanel.test.js killed the whole
// tests/index.html module graph and this scan never looked there.
const mainFiles = ['ui/sidepanel.html', 'ui/sidepanel.js', 'manifest.json',
    'tests/index.html', 'tests/sidepanel.test.js'];
for (const f of mainFiles) {
    const path = resolve(root, f);
    if (existsSync(path)) {
        const content = readFileSync(path, 'utf8');
        checkFalse(`${f} has NO sidepanel-debounce references`,
            /sidepanel-debounce/.test(content),
            'orphan reference would break runtime load');
    }
}

// ─── PURE LOGIC: B11-5 throttle behavior ───────────────────────────────────
console.log('\n━━━ Pure logic: B11-5 throttle ━━━');

function makeFakeBroadcastLog(throttleMs) {
    const lastBroadcast = new Map();
    return function broadcast(level, _msg, now) {
        const last = lastBroadcast.get(level) || 0;
        const interval = throttleMs[level] ?? 0;
        if (now - last < interval) return false; // throttled
        lastBroadcast.set(level, now);
        return true;
    };
}

// Test: with info: 100, max 10/sec; with info: 0, all pass
{
    const fast = makeFakeBroadcastLog({ info: 0, error: 0 });
    let permitted = 0;
    for (let t = 0; t < 1000; t += 10) {
        if (fast('info', 'msg', t)) permitted++;
    }
    check('info:0 → all 100 pass (no throttle)', permitted, 100);
}

{
    const throttled = makeFakeBroadcastLog({ info: 100, error: 0 });
    let permitted = 0;
    for (let t = 0; t < 1000; t += 10) {
        if (throttled('info', 'msg', t)) permitted++;
    }
    // last=0 initially. At t=0: 0-0=0 < 100 → throttled. last stays 0.
    // At t=100: 100-0=100 NOT < 100 → passes. last=100.
    // Pattern: passes at t=100, 200, ..., 900 = 9 passes per 1000ms window.
    // (10 passes/sec is the asymptotic rate; first 100ms is "warmup".)
    check('info:100 → 9 pass per 1000ms (10/sec asymptotic)',
        permitted, 9);
}

{
    const throttled = makeFakeBroadcastLog({ info: 100, error: 0 });
    let permitted = 0;
    // errors should NOT be throttled even with info throttled
    for (let t = 0; t < 1000; t += 10) {
        if (throttled('error', 'msg', t)) permitted++;
    }
    check('error throttle 0 → all pass', permitted, 100);
}

// ─── PURE LOGIC: B11-3 retirement rationale (why encoding breaks the key) ────
console.log('\n━━━ Pure logic: B11-3 encode would orphan canonical keys ━━━');

// Demonstrates the concrete harm that retired B11-3: a place identifier with
// '+' (extremely common — Maps uses '+' for spaces in the /place/ segment)
// changes byte sequence under encodeURIComponent, diverging from the existing
// canonical key produced by URL.toString() in getCanonicalDbKey.
{
    const raw = 'Bar+Sport';
    const encoded = encodeURIComponent(decodeURIComponent(raw)); // the B11-3 transform
    checkTrue("encodeURIComponent mutates 'Bar+Sport' → 'Bar%2BSport' (key divergence)",
        encoded === 'Bar%2BSport' && encoded !== raw,
        `encoded=${encoded}`);
}
// And the raw form is what survives URL path serialization unchanged:
{
    const u = new URL('https://www.google.com/maps/place/Bar+Sport?cid=0x1:0x2');
    checkTrue("raw 'Bar+Sport' survives URL.toString() unchanged (existing key shape)",
        u.toString().includes('/place/Bar+Sport'),
        `actual: ${u.toString()}`);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

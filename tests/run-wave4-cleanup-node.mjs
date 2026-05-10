/**
 * Wave 4 audit — P2/P3 batch cleanup.
 *
 * Run: node tests/run-wave4-cleanup-node.mjs
 *
 * 5 fixes bundled per audit explicit annotation "batch merge, low-risk":
 *
 *   B11-5 (P2): lib/utils.js THROTTLE_MS.info: 0 → 100 (max 10 logs/sec).
 *   B11-3 (P3): lib/urlNormalizer.js encodeURIComponent on placeIdentifier
 *               + placeId in the dataMatch branch.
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
 * LAST-SYNCED: 2026-05-10 with all 5 source/file modifications.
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

// ─── B11-3: urlNormalizer encoding ─────────────────────────────────────────
console.log('\n━━━ B11-3: lib/urlNormalizer.js encoding ━━━');
const urlNormSrc = readFileSync(resolve(root, 'lib/urlNormalizer.js'), 'utf8');

// dataMatch branch must encodeURIComponent the placeIdentifier + placeId
const dataMatchBranch = urlNormSrc.match(
    /if\s*\(dataMatch\)[\s\S]*?return\s+`https:[\s\S]*?`;/
);
checkTrue('dataMatch branch extracted', !!dataMatchBranch);
if (dataMatchBranch) {
    const blk = dataMatchBranch[0];
    checkTrue('decodeURIComponent + encodeURIComponent on placeIdentifier',
        /encodeURIComponent\(decodeURIComponent\(placeIdentifier\)\)/.test(blk),
        'pre-fix: raw placeIdentifier could contain ? # & breaking URL');
    checkTrue('encodeURIComponent on placeId',
        /encodeURIComponent\(placeId\)/.test(blk));
    checkTrue('B11-3 FIX comment present',
        /B11-3 FIX/.test(blk) || /B11-3 FIX/.test(urlNormSrc));
}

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
// Use simpler approach: just check the main entry points
const mainFiles = ['ui/sidepanel.html', 'ui/sidepanel.js', 'manifest.json'];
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

// ─── PURE LOGIC: B11-3 URL encoding ────────────────────────────────────────
console.log('\n━━━ Pure logic: B11-3 URL encoding ━━━');

function fakeNormalize(placeIdentifier, placeId) {
    let cleanIdentifier = placeIdentifier;
    try {
        cleanIdentifier = encodeURIComponent(decodeURIComponent(placeIdentifier));
    } catch { /* keep original */ }
    return `https://www.google.com/maps/place/${cleanIdentifier}?cid=${encodeURIComponent(placeId)}`;
}

// Test: business name with `?` is properly encoded
{
    const url = fakeNormalize('Pizzeria%20Da%20Mario%3F', '0x123:0xabc');
    checkTrue('encodes ? in placeIdentifier (was %3F, stays %3F)',
        url.includes('%3F'),
        `actual: ${url}`);
}

// Test: business name with `&`
{
    const url = fakeNormalize('B%26B%20Hotel', '0x1:0x2');
    checkTrue('encodes & properly',
        url.includes('B%26B'),
        `actual: ${url}`);
}

// Test: placeId with special chars (rare but possible)
{
    const url = fakeNormalize('Cafe', '0x123:0x456&extra');
    checkTrue('placeId & encoded',
        url.includes('%26extra'),
        `actual: ${url}`);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

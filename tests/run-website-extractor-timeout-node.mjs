/**
 * B5-2 audit — extractWebsiteFromGMB extractionTimeout enforcement.
 *
 * Run: node tests/run-website-extractor-timeout-node.mjs
 *
 * Pre-fix: WEBSITE_EXTRACTION_CONFIG.extractionTimeout (8000ms) was
 * declared but NOT enforced. chrome.scripting.executeScript has no
 * built-in timeout and no AbortSignal support in MV3, so a hung page
 * (CAPTCHA / blocked JS / infinite redirect) blocked the worker
 * indefinitely. With concurrency=3, 1 hung page = 33% throughput loss.
 *
 * Fix: Promise.race wrapping with a setTimeout-based reject. clearTimeout
 * in finally so the success path doesn't leak the timer.
 *
 * Scope:
 *   • Static: extractWebsiteFromGMB wraps executeScript with Promise.race.
 *   • Static: timer cleared in finally block.
 *   • Static: timeout error message is 'EXTRACTION_TIMEOUT'.
 *   • Pure logic: timer fires after extractionTimeout ms when execute
 *     hangs.
 *   • Pure logic: success path completes before timer; timer cleared.
 *   • Pure logic: failure path (executeScript reject) propagates without
 *     waiting for timer.
 *   • Pure logic: clearTimeout in finally even on success.
 *
 * NOT in scope:
 *   • Importing background/website-extractor.js (depends on chrome.tabs,
 *     chrome.scripting, db). We replicate Promise.race semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with background/website-extractor.js
 *   extractWebsiteFromGMB Promise.race block (~line 246-265).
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

// ─── STATIC: background/website-extractor.js ──────────────────────────────
console.log('\n━━━ Static: background/website-extractor.js ━━━');
const src = readFileSync(resolve(root, 'background/website-extractor.js'), 'utf8');

const extractFnMatch = src.match(/async function extractWebsiteFromGMB\([\s\S]*?\n\}/);
checkTrue('extractWebsiteFromGMB body extracted', !!extractFnMatch);
if (extractFnMatch) {
    const blk = extractFnMatch[0];

    checkTrue('Promise.race used',
        /Promise\.race\(\[/.test(blk));
    checkTrue('extractionTimeoutP variable created',
        /(extractionTimeoutP|new Promise\(.*reject)/.test(blk));
    checkTrue('setTimeout used for timeout',
        /setTimeout\(\s*\(?\)?\s*=>\s*reject/.test(blk) ||
        /setTimeout\(\s*\(\)\s*=>\s*reject/.test(blk));
    checkTrue('Timeout error has EXTRACTION_TIMEOUT message',
        /['"]EXTRACTION_TIMEOUT['"]/.test(blk));
    checkTrue('Uses WEBSITE_EXTRACTION_CONFIG.extractionTimeout',
        /WEBSITE_EXTRACTION_CONFIG\.extractionTimeout/.test(blk));
    checkTrue('clearTimeout in finally block',
        /finally\s*\{\s*[\s\S]*?clearTimeout/.test(blk),
        'CRITICAL: timer must be cleared on both success AND timeout to avoid leaking SW alive');
    checkTrue('chrome.scripting.executeScript still called inside Promise.race',
        /Promise\.race\(\[\s*chrome\.scripting\.executeScript/.test(blk));
}

// ─── PURE LOGIC: timeout fires after extractionTimeout ms ─────────────────
console.log('\n━━━ Pure logic: timeout fires ━━━');

// Replicate the Promise.race wrapper semantics
async function fakeExtractWithTimeout(executeScriptPromise, timeoutMs) {
    let timer;
    const timeoutP = new Promise((_, reject) => {
        timer = setTimeout(
            () => reject(new Error('EXTRACTION_TIMEOUT')),
            timeoutMs
        );
    });
    try {
        const results = await Promise.race([executeScriptPromise, timeoutP]);
        return { ok: true, results };
    } finally {
        clearTimeout(timer);
    }
}

// Test 1: hung executeScript → timeout fires
{
    const start = Date.now();
    const hung = new Promise(() => { /* never resolves */ });
    let caught = null;
    try {
        await fakeExtractWithTimeout(hung, 50); // 50ms timeout
    } catch (e) {
        caught = e.message;
    }
    const elapsed = Date.now() - start;
    check('hung script: error is EXTRACTION_TIMEOUT', caught, 'EXTRACTION_TIMEOUT');
    checkTrue('hung script: elapsed >= 50ms', elapsed >= 50);
    checkTrue('hung script: elapsed < 200ms (no extra wait)', elapsed < 200,
        `actual elapsed: ${elapsed}ms`);
}

// Test 2: fast success → no timeout, results returned
{
    const fast = Promise.resolve([{ result: 'website.com' }]);
    const result = await fakeExtractWithTimeout(fast, 1000);
    check('fast success: ok=true', result.ok, true);
    check('fast success: results passthrough', result.results, [{ result: 'website.com' }]);
}

// Test 3: executeScript reject → propagates without waiting
{
    const start = Date.now();
    const failed = Promise.reject(new Error('CHROME_API_ERROR'));
    let caught = null;
    try {
        await fakeExtractWithTimeout(failed, 5000); // long timeout, should not fire
    } catch (e) {
        caught = e.message;
    }
    const elapsed = Date.now() - start;
    check('reject: error message preserved', caught, 'CHROME_API_ERROR');
    checkTrue('reject: elapsed < 100ms (no timeout wait)', elapsed < 100,
        `actual elapsed: ${elapsed}ms`);
}

// Test 4: clearTimeout in finally — even on success
{
    let timerCleared = false;
    let activeTimerId = null;
    const fakeSetTimeout = (fn, ms) => {
        activeTimerId = setTimeout(fn, ms);
        return activeTimerId;
    };
    const fakeClearTimeout = (id) => {
        clearTimeout(id);
        if (id === activeTimerId) timerCleared = true;
    };

    // Simulate the finally block
    let timer;
    const fast = Promise.resolve([{ result: 'ok' }]);
    const timeoutP = new Promise((_, reject) => {
        timer = fakeSetTimeout(() => reject(new Error('EXTRACTION_TIMEOUT')), 5000);
    });
    try {
        await Promise.race([fast, timeoutP]);
    } finally {
        fakeClearTimeout(timer);
    }
    checkTrue('success path: timer was cleared', timerCleared);
}

// Test 5: clearTimeout in finally — even on timeout
{
    let clearedAfterTimeout = false;
    const hung = new Promise(() => { });
    let timer;
    const timeoutP = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('EXTRACTION_TIMEOUT')), 30);
    });
    try {
        await Promise.race([hung, timeoutP]);
    } catch {
        // ignore
    } finally {
        clearTimeout(timer);
        clearedAfterTimeout = true;
    }
    checkTrue('timeout path: finally still ran', clearedAfterTimeout);
}

// Test 6: race winner is fastest
{
    const fast = new Promise(r => setTimeout(() => r([{ result: 'fast' }]), 10));
    const slowTimeout = 1000;
    const start = Date.now();
    const result = await fakeExtractWithTimeout(fast, slowTimeout);
    const elapsed = Date.now() - start;
    check('fast wins race', result.results, [{ result: 'fast' }]);
    checkTrue('elapsed < 100ms (fast won)', elapsed < 100,
        `actual elapsed: ${elapsed}ms`);
}

// ─── PURE LOGIC: throughput restoration ───────────────────────────────────
console.log('\n━━━ Pure logic: worker throughput recovery ━━━');

// Simulate 3 concurrent workers, 1 hangs, 2 healthy.
// Without timeout: 1 worker stuck = 33% throughput lost.
// With timeout: hung worker fails fast, recovers.
async function simulateWorker(executeScriptPromise, timeoutMs) {
    try {
        const result = await fakeExtractWithTimeout(executeScriptPromise, timeoutMs);
        return { status: 'ok', value: result.results };
    } catch (e) {
        return { status: 'error', error: e.message };
    }
}

// Test 7: 3-worker batch, 1 hangs — all complete within timeout window
{
    const start = Date.now();
    const workers = [
        simulateWorker(Promise.resolve('a.com'), 50),
        simulateWorker(new Promise(() => { /* hangs */ }), 50),
        simulateWorker(Promise.resolve('c.com'), 50),
    ];
    const results = await Promise.all(workers);
    const elapsed = Date.now() - start;
    check('worker 1: ok', results[0].status, 'ok');
    check('worker 2: error EXTRACTION_TIMEOUT', results[1].error, 'EXTRACTION_TIMEOUT');
    check('worker 3: ok', results[2].status, 'ok');
    checkTrue('all 3 complete within ~50ms (not blocked by hang)',
        elapsed < 200, `actual: ${elapsed}ms`);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

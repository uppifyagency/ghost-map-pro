/**
 * B2-7 audit — content-script pending businesses queue.
 *
 * Run: node tests/run-pending-businesses-queue-node.mjs
 *
 * Pre-fix: handleNewBusiness's sendWithRetry was fire-and-forget. After
 * 3 failed retries (200+400+800ms = 1.4s) the business was lost silently.
 * Most common cause: SW eviction during scrape burst → race between SW
 * dying and SW being woken up.
 *
 * Fix: persist to localStorage queue on retry exhaustion. Drain on:
 *   (1) module load (top-level call)
 *   (2) periodic setInterval(60s)
 *   (3) visibilitychange to 'visible'
 *   (4) opportunistic on next sendMessage success
 *
 * Cap: 100 entries (~100KB JSON, well below 5MB localStorage quota).
 * Single-flight via _flushingPendingBusinesses flag.
 *
 * Scope:
 *   • Static: PENDING_BUSINESSES_KEY constant + cap constant.
 *   • Static: _readPendingBusinesses, _writePendingBusinesses,
 *     _appendPendingBusiness, flushPendingBusinesses helper functions.
 *   • Static: handleNewBusiness retry-exhaustion path appends to queue.
 *   • Static: handleNewBusiness success path opportunistically calls flush.
 *   • Static: top-level flush call + setInterval(60s) + visibilitychange.
 *   • Pure logic: queue cap drops oldest entries (FIFO).
 *   • Pure logic: localStorage exception handling (read + write try/catch).
 *   • Pure logic: single-flight prevents concurrent flush RMW.
 *   • Pure logic: drain re-queues failures, drops successes.
 *
 * NOT in scope:
 *   • Importing content/gmb/index.js (depends on chrome.runtime, DOM,
 *     observer chain). We replicate queue semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with content/gmb/index.js B2-7 helpers
 *   (~lines 108-200).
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

// ─── STATIC: content/gmb/index.js ──────────────────────────────────────────
console.log('\n━━━ Static: content/gmb/index.js ━━━');
const indexSrc = readFileSync(resolve(root, 'content/gmb/index.js'), 'utf8');

checkTrue('PENDING_BUSINESSES_KEY constant defined',
    /const\s+PENDING_BUSINESSES_KEY\s*=\s*['"]gmp:pending_businesses['"]/.test(indexSrc));
checkTrue('PENDING_BUSINESSES_CAP constant defined',
    /const\s+PENDING_BUSINESSES_CAP\s*=\s*100/.test(indexSrc));
checkTrue('_flushingPendingBusinesses flag declared',
    /let\s+_flushingPendingBusinesses\s*=\s*false/.test(indexSrc));

// Helper functions
checkTrue('_readPendingBusinesses defined',
    /function\s+_readPendingBusinesses\(\)/.test(indexSrc));
checkTrue('_writePendingBusinesses defined',
    /function\s+_writePendingBusinesses\(/.test(indexSrc));
checkTrue('_appendPendingBusiness defined',
    /function\s+_appendPendingBusiness\(/.test(indexSrc));
checkTrue('flushPendingBusinesses defined as async',
    /async\s+function\s+flushPendingBusinesses\(\)/.test(indexSrc));

// localStorage usage with try/catch
checkTrue('_readPendingBusinesses wraps localStorage.getItem in try/catch',
    /function\s+_readPendingBusinesses[\s\S]*?try\s*\{[\s\S]*?localStorage\.getItem\([\s\S]*?\}\s*catch/.test(indexSrc));
checkTrue('_writePendingBusinesses wraps localStorage.setItem in try/catch',
    /function\s+_writePendingBusinesses[\s\S]*?try\s*\{[\s\S]*?localStorage\.setItem\([\s\S]*?\}\s*catch/.test(indexSrc));

// Cap enforcement
checkTrue('_writePendingBusinesses caps via slice(arr.length - CAP)',
    /\.slice\(arr\.length\s*-\s*PENDING_BUSINESSES_CAP\)/.test(indexSrc));

// Single-flight
checkTrue('flushPendingBusinesses checks _flushingPendingBusinesses',
    /if\s*\(_flushingPendingBusinesses\)\s*return/.test(indexSrc));
checkTrue('flushPendingBusinesses sets flag in try/finally',
    /_flushingPendingBusinesses\s*=\s*true[\s\S]*?finally\s*\{\s*_flushingPendingBusinesses\s*=\s*false/.test(indexSrc));

// Drain logic
const flushBody = indexSrc.match(/async\s+function\s+flushPendingBusinesses\(\)[\s\S]*?\n\}/);
checkTrue('flushPendingBusinesses body extracted', !!flushBody);
if (flushBody) {
    const blk = flushBody[0];
    checkTrue('flush iterates pending entries',
        /for\s*\(\s*const\s+item\s+of\s+pending\s*\)/.test(blk));
    checkTrue('flush retries via chrome.runtime.sendMessage',
        /chrome\.runtime\.sendMessage\(/.test(blk));
    checkTrue('flush re-queues failures',
        /remaining\.push\(item\)/.test(blk));
    checkTrue('flush writes remaining queue',
        /_writePendingBusinesses\(remaining\)/.test(blk));
}

// handleNewBusiness wiring
const handleBody = indexSrc.match(/function\s+handleNewBusiness\(business\)[\s\S]*?\n\}/);
checkTrue('handleNewBusiness body extracted', !!handleBody);
if (handleBody) {
    const blk = handleBody[0];
    checkTrue('handleNewBusiness retry-exhaustion appends to queue',
        /_appendPendingBusiness\(business\)/.test(blk));
    checkTrue('handleNewBusiness success calls flushPendingBusinesses opportunistically',
        /flushPendingBusinesses\(\)/.test(blk));
}

// Top-level triggers
checkTrue('Top-level flush call exists (module load)',
    /flushPendingBusinesses\(\)\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(indexSrc));
checkTrue('setInterval(60s) flush trigger exists',
    /setInterval\(\(\)\s*=>\s*\{[\s\S]*?flushPendingBusinesses\(\)[\s\S]*?\},\s*60000\)/.test(indexSrc));
checkTrue('visibilitychange flush trigger exists',
    /addEventListener\('visibilitychange'/.test(indexSrc));

// ─── PURE LOGIC: queue cap (FIFO drop) ────────────────────────────────────
console.log('\n━━━ Pure logic: queue cap ━━━');

function makeFakeStorage() {
    const store = new Map();
    return {
        getItem: (k) => store.has(k) ? store.get(k) : null,
        setItem: (k, v) => { store.set(k, v); },
        removeItem: (k) => { store.delete(k); },
        _store: store
    };
}

function fakeWrite(storage, key, arr, cap = 100) {
    try {
        const capped = arr.length > cap ? arr.slice(arr.length - cap) : arr;
        storage.setItem(key, JSON.stringify(capped));
    } catch { /* ignore */ }
}

function fakeRead(storage, key) {
    try {
        const raw = storage.getItem(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
}

// Test 1: queue cap drops oldest
{
    const s = makeFakeStorage();
    const arr = [];
    for (let i = 0; i < 150; i++) arr.push({ business: { id: i }, ts: Date.now() });
    fakeWrite(s, 'k', arr, 100);
    const read = fakeRead(s, 'k');
    check('queue capped at 100', read.length, 100);
    check('first entry id = 50 (FIFO drop kept latest)', read[0].business.id, 50);
    check('last entry id = 149', read[99].business.id, 149);
}

// Test 2: under cap = no drop
{
    const s = makeFakeStorage();
    const arr = [];
    for (let i = 0; i < 50; i++) arr.push({ business: { id: i }, ts: Date.now() });
    fakeWrite(s, 'k', arr, 100);
    check('under cap: full array preserved', fakeRead(s, 'k').length, 50);
}

// Test 3: empty queue read
{
    const s = makeFakeStorage();
    check('empty storage returns []', fakeRead(s, 'k'), []);
}

// Test 4: corrupt JSON returns []
{
    const s = makeFakeStorage();
    s.setItem('k', 'NOT_JSON_{');
    check('corrupt JSON returns []', fakeRead(s, 'k'), []);
}

// Test 5: non-array JSON returns []
{
    const s = makeFakeStorage();
    s.setItem('k', '{"foo":1}');
    check('object JSON returns []', fakeRead(s, 'k'), []);
}

// ─── PURE LOGIC: localStorage exception handling ──────────────────────────
console.log('\n━━━ Pure logic: localStorage exception ━━━');

// Storage that throws on every operation (private browsing simulation)
function makeThrowingStorage() {
    return {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('QuotaExceededError'); },
        removeItem: () => { throw new Error('SecurityError'); }
    };
}

// Test 6: read returns [] when storage throws
{
    const s = makeThrowingStorage();
    check('throwing read returns []', fakeRead(s, 'k'), []);
}

// Test 7: write doesn't throw when storage throws
{
    const s = makeThrowingStorage();
    let threw = false;
    try {
        fakeWrite(s, 'k', [{ business: {}, ts: 1 }], 100);
    } catch { threw = true; }
    check('throwing write does not propagate', threw, false);
}

// ─── PURE LOGIC: single-flight ────────────────────────────────────────────
console.log('\n━━━ Pure logic: single-flight ━━━');

let _flushing = false;
const flushCallCount = { entered: 0, completed: 0 };

async function fakeFlush() {
    if (_flushing) return;
    _flushing = true;
    flushCallCount.entered++;
    try {
        // simulate async work
        await new Promise(r => setTimeout(r, 5));
        flushCallCount.completed++;
    } finally {
        _flushing = false;
    }
}

// Test 8: concurrent flush calls — only one enters
{
    flushCallCount.entered = 0;
    flushCallCount.completed = 0;
    _flushing = false;
    await Promise.all([
        fakeFlush(), fakeFlush(), fakeFlush(), fakeFlush()
    ]);
    check('only 1 flush entered', flushCallCount.entered, 1);
    check('only 1 flush completed', flushCallCount.completed, 1);
}

// Test 9: sequential flush calls — each enters
{
    flushCallCount.entered = 0;
    flushCallCount.completed = 0;
    _flushing = false;
    await fakeFlush();
    await fakeFlush();
    check('2 sequential flushes entered', flushCallCount.entered, 2);
}

// ─── PURE LOGIC: drain semantics ──────────────────────────────────────────
console.log('\n━━━ Pure logic: drain ━━━');

async function fakeDrain(storage, key, sendMessage) {
    const pending = fakeRead(storage, key);
    if (pending.length === 0) return { drained: 0, remaining: 0 };
    const remaining = [];
    let drained = 0;
    for (const item of pending) {
        try {
            await sendMessage({ action: 'business_found', payload: item.business });
            drained++;
        } catch {
            remaining.push(item);
        }
    }
    fakeWrite(storage, key, remaining, 100);
    return { drained, remaining: remaining.length };
}

// Test 10: drain — all succeed
{
    const s = makeFakeStorage();
    s.setItem('k', JSON.stringify([
        { business: { id: 1 }, ts: 1 },
        { business: { id: 2 }, ts: 2 }
    ]));
    const result = await fakeDrain(s, 'k', async () => ({ ok: true }));
    check('drain all succeed: drained=2', result.drained, 2);
    check('drain all succeed: remaining=0', result.remaining, 0);
    check('drain all succeed: queue empty', fakeRead(s, 'k'), []);
}

// Test 11: drain — all fail (SW still dead)
{
    const s = makeFakeStorage();
    s.setItem('k', JSON.stringify([
        { business: { id: 1 }, ts: 1 },
        { business: { id: 2 }, ts: 2 }
    ]));
    const result = await fakeDrain(s, 'k', async () => { throw new Error('SW dead'); });
    check('drain all fail: drained=0', result.drained, 0);
    check('drain all fail: remaining=2', result.remaining, 2);
    check('drain all fail: queue intact', fakeRead(s, 'k').length, 2);
}

// Test 12: drain — partial success
{
    const s = makeFakeStorage();
    s.setItem('k', JSON.stringify([
        { business: { id: 1 }, ts: 1 },
        { business: { id: 2 }, ts: 2 },
        { business: { id: 3 }, ts: 3 }
    ]));
    let i = 0;
    const result = await fakeDrain(s, 'k', async () => {
        i++;
        if (i === 2) throw new Error('transient');
        return { ok: true };
    });
    check('drain partial: drained=2', result.drained, 2);
    check('drain partial: remaining=1', result.remaining, 1);
    const stillThere = fakeRead(s, 'k');
    check('drain partial: failed item re-queued', stillThere[0].business.id, 2);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

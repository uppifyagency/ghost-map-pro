/**
 * SAVE-DLQ (2026-05-28) — regression runner for the area-search save-error
 * recovery fix (RCA: docs/feature/fix-area-search-save-error-swallow/rca.md).
 *
 * Run: node tests/run-save-dead-letter-node.mjs
 *
 * DEFECT (LATENT, HIGH design): the area-search turbo save path discarded
 * saveResult.errors (no UI signal), had no retry, and no dead-letter — a
 * transient store.put failure silently lost a record; finishTurbo's DB-truth
 * reconciliation masked the shortfall.
 *
 * FULL FIX (user-approved, Revision v3):
 *   1. lib/db.js — saveBusiness retries TRANSIENT put failures (excl. quota).
 *   2. lib/saveDeadLetter.js — chrome.storage.local DLQ, bounded + budgeted
 *      drain + age-out; QuotaExceededError is NEVER enqueued.
 *   3. background/index.js — handleBusinessBatch routes quota vs transient,
 *      enqueue is exception-safe (never escapes → never trips the outer
 *      whole-batch catch); drain_save_dead_letter handler.
 *   4. background/area-search.js — accumulate errors, thread failedSaveEvents
 *      + pendingInQueue + quotaFailures, budgeted drain at finalize.
 *   5. ui/area-search-modal.js — surface the loss (no longer silent).
 *
 * Test layers (mirrors tests/run-batchsave-preventdefault-node.mjs conventions):
 *   • REAL    — lib/saveDeadLetter.js IS importable (only depends on
 *               chrome.storage.local + navigator.storage, both mockable).
 *   • STATIC  — regex assertions against production files (db.js, index.js,
 *               area-search.js, area-search-modal.js) that can't be imported
 *               (top-level MV3 SW side-effects / DOM).
 *   • LOGIC   — replicate the handleBusinessBatch catch to prove the
 *               exception-safety property (no escape) the reviewer flagged.
 *
 * LAST-SYNCED: 2026-05-28.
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

// ─── chrome.storage.local mock (in-memory; optional quota trip) ────────────
function installChromeMock({ full = false } = {}) {
    const mem = {};
    globalThis.chrome = {
        storage: {
            local: {
                async get(key) {
                    const k = typeof key === 'string' ? key : (key && key[0]);
                    return k in mem ? { [k]: mem[k] } : {};
                },
                async set(obj) {
                    if (full) {
                        const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e;
                    }
                    Object.assign(mem, obj);
                }
            }
        }
    };
    return mem;
}
function installNavigatorMock(usage, quota) {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        enumerable: originalDescriptor?.enumerable ?? true,
        writable: true,
        value: { storage: { estimate: async () => ({ usage, quota }) } }
    });
    return () => {
        if (originalDescriptor) Object.defineProperty(globalThis, 'navigator', originalDescriptor);
        else delete globalThis.navigator;
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// LAYER 1 — REAL module: lib/saveDeadLetter.js
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ REAL: lib/saveDeadLetter.js ━━━');

installChromeMock();
const dlq = await import('../lib/saveDeadLetter.js');

// enqueue + count
{
    await dlq.enqueueDeadLetter({ googleMapsUrl: 'a', title: 'A' }, 'AbortError');
    await dlq.enqueueDeadLetter({ googleMapsUrl: 'b', title: 'B' }, 'UnknownError');
    check('enqueue → count = 2', await dlq.getDeadLetterCount(), 2);
}

// drain success (single-attempt saveFn), removes drained, keeps failures
{
    installChromeMock();
    await dlq.enqueueDeadLetter({ googleMapsUrl: 'ok1' }, 'AbortError');
    await dlq.enqueueDeadLetter({ googleMapsUrl: 'bad' }, 'AbortError');
    await dlq.enqueueDeadLetter({ googleMapsUrl: 'ok2' }, 'AbortError');
    const saveFn = async (b) => { if (b.googleMapsUrl === 'bad') throw new Error('still failing'); };
    const r = await dlq.drainDeadLetter(saveFn);
    check('drain: 2 recovered', r.drained, 2);
    check('drain: 1 remains (still-failing kept)', r.remaining, 1);
    check('count after drain = 1', await dlq.getDeadLetterCount(), 1);
}

// drain budget: maxRecords stops early, rest preserved untouched
{
    installChromeMock();
    for (let i = 0; i < 10; i++) await dlq.enqueueDeadLetter({ googleMapsUrl: 'r' + i }, 'AbortError');
    let attempts = 0;
    const saveFn = async () => { attempts++; };
    const r = await dlq.drainDeadLetter(saveFn, { maxRecords: 3 });
    check('drain budget: examined ≤ 3', r.examined, 3);
    check('drain budget: only 3 saved', attempts, 3);
    check('drain budget: 7 preserved', await dlq.getDeadLetterCount(), 7);
}

// drain time budget: injectable clock proves maxMs halts the pass
{
    installChromeMock();
    for (let i = 0; i < 5; i++) await dlq.enqueueDeadLetter({ googleMapsUrl: 't' + i }, 'AbortError');
    let t = 0;
    const clock = () => (t += 2000); // each call advances 2s
    let saves = 0;
    const r = await dlq.drainDeadLetter(async () => { saves++; }, { maxMs: 3000, now: clock });
    checkTrue('drain time budget halts early (<5 saved)', saves < 5, `saved=${saves}`);
    checkTrue('drain time budget preserves remainder', (await dlq.getDeadLetterCount()) > 0);
}

// bounded cap: oldest dropped
{
    installChromeMock();
    const CAP = dlq.DLQ_CAP;
    for (let i = 0; i < CAP + 5; i++) await dlq.enqueueDeadLetter({ googleMapsUrl: 'c' + i }, 'AbortError');
    check('cap enforced: count == DLQ_CAP', await dlq.getDeadLetterCount(), CAP);
}

// QuotaExceeded on the DLQ write itself → enqueue REJECTS (caller must wrap)
{
    installChromeMock({ full: true });
    let threw = false;
    try { await dlq.enqueueDeadLetter({ googleMapsUrl: 'x' }, 'AbortError'); }
    catch { threw = true; }
    checkTrue('enqueue rejects when storage.local is full (caller wraps)', threw,
        'this is WHY index.js must try/catch the enqueue');
}

// isStorageActuallyFull — re-verifies real pressure (kills stale "full" signal)
{
    const restoreNavigator = installNavigatorMock(99, 100);
    try {
        checkTrue('isStorageActuallyFull true at 99%', await dlq.isStorageActuallyFull());
    } finally {
        restoreNavigator();
    }
    const restoreNavigatorAfter = installNavigatorMock(10, 100);
    try {
        checkTrue('isStorageActuallyFull false at 10% (no stale alert)', !(await dlq.isStorageActuallyFull()));
    } finally {
        restoreNavigatorAfter();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// LAYER 2 — STATIC: production wiring
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ STATIC: lib/db.js retry ━━━');
const dbSrc = readFileSync(resolve(root, 'lib/db.js'), 'utf8');
checkTrue('db.js: _saveBusinessOnce extracted', /_saveBusinessOnce\s*\(/.test(dbSrc));
checkTrue('db.js: _isTransientDbError classifier', /_isTransientDbError\s*\(/.test(dbSrc));
checkTrue('db.js: quota excluded from retry', /QuotaExceededError'\s*\)\s*return false/.test(dbSrc),
    'quota must fast-fail, never retry');
checkTrue('db.js: saveBusiness has a retry loop', /MAX_SAVE_ATTEMPTS|attempt\s*<=\s*MAX/.test(dbSrc));
checkTrue('db.js: backoff via setTimeout', /setTimeout\(.*\b(backoff|backoffMs|r\b)/.test(dbSrc) || /backoffMs/.test(dbSrc));
// Forensic #3 (2026-06-11): the legacy export wrapper had signature (business)
// and dropped the options bag — the DLQ drain's {retry:false} never reached
// Database.saveBusiness, so dead-letter records silently retried 3× anyway.
checkTrue('db.js: legacy saveBusiness wrapper FORWARDS options (forensic #3)',
    /export\s+async\s+function\s+saveBusiness\s*\(\s*business\s*,\s*options\s*\)/.test(dbSrc) &&
    /dbInstance\.saveBusiness\s*\(\s*business\s*,\s*options\s*\)/.test(dbSrc),
    'wrapper must be (business, options) → dbInstance.saveBusiness(business, options)');
// BUG-4 (2026-07-07): the DLQ drain now re-saves via saveBusinessFillHoles — a
// SINGLE-attempt (no retry loop) atomic fill-holes merge — instead of
// saveBusiness(b,{retry:false}). Both are single-attempt; the merge additionally
// stops the frozen 14-day-old snapshot from regressing fields later runs
// enriched. The forensic #3 concern (no hidden 3× retry) is preserved because
// saveBusinessFillHoles has no retry loop.
checkTrue('index.js: DLQ drain uses single-attempt saveBusinessFillHoles (BUG-4)',
    /drainDeadLetter\(\s*\(\s*b\s*\)\s*=>\s*saveBusinessFillHoles\(\s*b\s*\)\s*\)/
        .test(readFileSync(resolve(root, 'background/index.js'), 'utf8')));
checkTrue('db.js: saveBusinessFillHoles is a single-attempt atomic method (no retry loop)',
    /async\s+saveBusinessFillHoles\s*\(/.test(dbSrc) &&
    !/saveBusinessFillHoles[\s\S]*?MAX_SAVE_ATTEMPTS/.test(dbSrc));

console.log('\n━━━ STATIC: background/index.js routing ━━━');
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
checkTrue('index.js: imports enqueueDeadLetter', /enqueueDeadLetter/.test(idxSrc));
checkTrue('index.js: quota vs transient branch in batch catch', /\/quota\/i\.test|QuotaExceededError/.test(idxSrc));
checkTrue('index.js: quotaFailures counter', /quotaFailures/.test(idxSrc));
checkTrue('index.js: dlqDropped counter (enqueue-failure degrade)', /dlqDropped/.test(idxSrc));
// the enqueue must be inside its own try/catch within the per-business catch
{
    const batchFn = idxSrc.match(/async function handleBusinessBatch[\s\S]*?\n}/);
    checkTrue('index.js: handleBusinessBatch located', !!batchFn);
    if (batchFn) {
        const blk = batchFn[0];
        checkTrue('index.js: enqueueDeadLetter wrapped in try/catch (no escape)',
            /try\s*{[\s\S]*enqueueDeadLetter[\s\S]*}\s*catch/.test(blk),
            'unguarded enqueue could trip the outer whole-batch catch');
    }
}
checkTrue('index.js: drain_save_dead_letter handler', /drain_save_dead_letter/.test(idxSrc));

console.log('\n━━━ STATIC: background/area-search.js propagation ━━━');
const asSrc = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
checkTrue('area-search.js: imports DLQ helpers', /from '\.\.\/lib\/saveDeadLetter\.js'/.test(asSrc));
checkTrue('area-search.js: batchStats has errors field', /batchStats\s*=\s*{[^}]*errors:\s*0/.test(asSrc));
checkTrue('area-search.js: save sites accumulate saveResult.errors',
    /batchStats\.errors\s*\+=\s*saveResult\.errors/.test(asSrc));
checkTrue('area-search.js: _applyBatchStatsToTurbo threads failedSaveEvents',
    /failedSaveEvents.*batch\.errors|batch\.errors[\s\S]{0,40}failedSaveEvents/.test(asSrc));
checkTrue('area-search.js: finishTurbo drains DLQ', /drainDeadLetter\s*\(/.test(asSrc));
checkTrue('area-search.js: finishTurbo reads pendingInQueue', /getDeadLetterCount\s*\(/.test(asSrc));
checkTrue('area-search.js: quotaFailures preserved through finalize', /quotaFailures/.test(asSrc));

console.log('\n━━━ STATIC: ui/area-search-modal.js surfacing ━━━');
const uiSrc = readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8');
checkTrue('modal: surfaces failedSaveEvents', /failedSaveEvents/.test(uiSrc));
checkTrue('modal: surfaces pendingInQueue', /pendingInQueue/.test(uiSrc));
checkTrue('modal: surfaces quotaFailures (storage-full alert)', /quotaFailures/.test(uiSrc));
checkTrue('modal: surfaces recoveredFromQueue', /recoveredFromQueue/.test(uiSrc));

// ═══════════════════════════════════════════════════════════════════════════
// LAYER 3 — LOGIC: the exception-safety property (no escape)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ LOGIC: handleBusinessBatch catch never escapes ━━━');

// Replica of the FIXED per-business catch routing.
async function fixedCatch(business, saveErr, enqueueFn) {
    const results = { saved: 0, duplicates: 0, errors: 0 };
    try {
        if (saveErr) throw saveErr;
        results.saved++;
    } catch (error) {
        results.errors++;
        const isQuota = error?.name === 'QuotaExceededError' || /quota/i.test(error?.message || '');
        if (isQuota) {
            results.quotaFailures = (results.quotaFailures || 0) + 1; // NO enqueue on quota
        } else {
            try { await enqueueFn(business, error?.name); }
            catch { results.dlqDropped = (results.dlqDropped || 0) + 1; } // degrade, never escape
        }
    }
    return results;
}

// quota → not enqueued, counted as quotaFailures
{
    let enqueued = 0;
    const q = new Error('quota'); q.name = 'QuotaExceededError';
    const r = await fixedCatch({ googleMapsUrl: 'q' }, q, async () => { enqueued++; });
    check('quota: not enqueued', enqueued, 0);
    check('quota: quotaFailures = 1', r.quotaFailures, 1);
}

// transient → enqueued
{
    let enqueued = 0;
    const e = new Error('tx'); e.name = 'AbortError';
    const r = await fixedCatch({ googleMapsUrl: 't' }, e, async () => { enqueued++; });
    check('transient: enqueued once', enqueued, 1);
    check('transient: errors = 1', r.errors, 1);
}

// enqueue ITSELF throws (storage full) → degrades to dlqDropped, NEVER escapes
{
    const e = new Error('tx'); e.name = 'AbortError';
    let escaped = false, r;
    try {
        r = await fixedCatch({ googleMapsUrl: 't' }, e, async () => {
            const q = new Error('quota'); q.name = 'QuotaExceededError'; throw q;
        });
    } catch { escaped = true; }
    checkTrue('enqueue-throw does NOT escape handleBusinessBatch', !escaped,
        'the CRITICAL blocking issue from peer-review iteration 1');
    check('enqueue-throw → dlqDropped = 1', r && r.dlqDropped, 1);
}

// misclassified quota (non-standard name) slips to else branch but inner
// try/catch still prevents escape (safety holds regardless of classification)
{
    let escaped = false;
    const weird = new Error('weird quota-ish'); weird.name = 'DOMException';
    try {
        await fixedCatch({ googleMapsUrl: 'w' }, weird, async () => {
            const q = new Error('quota'); q.name = 'QuotaExceededError'; throw q;
        });
    } catch { escaped = true; }
    checkTrue('misclassified-quota enqueue-throw still cannot escape', !escaped);
}

// ─── Summary ───────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

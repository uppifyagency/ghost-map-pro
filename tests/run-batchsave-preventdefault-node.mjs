/**
 * B8-1 audit — _batchSaveInternal preventDefault propagation prevention.
 *
 * Run: node tests/run-batchsave-preventdefault-node.mjs
 *
 * Pre-fix: request.onerror handler did not call event.preventDefault().
 * In IndexedDB, an unprevented onerror propagates to the parent
 * transaction → transaction abort → ALL successful puts in the batch
 * are rolled back. A batch of 10 with 1 ConstraintError became
 * {success: 0, errors: 10} instead of {success: 9, errors: [{index:K}]}.
 *
 * Fix: one-line addition of event.preventDefault() in request.onerror.
 *
 * Scope:
 *   • Static: lib/db.js _batchSaveInternal request.onerror handler signature
 *     accepts (event) and calls event.preventDefault().
 *   • Pure logic: simulate IDB request error WITHOUT preventDefault →
 *     transaction abort → all rolled back.
 *   • Pure logic: simulate IDB request error WITH preventDefault →
 *     transaction commits → only failing entry in errors array.
 *   • Pure logic: multiple errors all preventDefault'd → transaction
 *     commits with all errors collected.
 *
 * NOT in scope:
 *   • Importing lib/db.js (depends on indexedDB browser API).
 *     We replicate the request/transaction event semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with lib/db.js _batchSaveInternal request.onerror
 *   block (~line 1110).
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

// ─── STATIC: lib/db.js ────────────────────────────────────────────────────
console.log('\n━━━ Static: lib/db.js ━━━');
const dbSrc = readFileSync(resolve(root, 'lib/db.js'), 'utf8');

// Find the _batchSaveInternal section by looking for the comment + put call
const batchSaveSection = dbSrc.match(
    /We don't resolve on individual success[\s\S]{0,200}/
);
const batchSaveContext = dbSrc.match(
    /\/\/ Set defaults[\s\S]*?We don't resolve on individual success/
);

checkTrue('_batchSaveInternal section located', !!batchSaveContext);
if (batchSaveContext) {
    const blk = batchSaveContext[0];
    checkTrue('request.onerror handler accepts event arg',
        /request\.onerror\s*=\s*\(event\)\s*=>/.test(blk),
        'pre-fix was () => without event arg');
    checkTrue('handler calls event.preventDefault()',
        /event\.preventDefault\(\)/.test(blk),
        'CRITICAL: prevents transaction abort cascade');
    checkTrue('errors.push still present',
        /errors\.push\(\{\s*index,\s*error:\s*request\.error\s*\}\)/.test(blk));
    checkTrue('logger.warn still present',
        /logger\.warn/.test(blk));
}

// ─── PURE LOGIC: simulated IDB request/transaction event semantics ────────
console.log('\n━━━ Pure logic: IDB event propagation ━━━');

// Replicate IndexedDB's request → transaction error propagation.
// In real IDB:
//   - IDBRequest.onerror fires first.
//   - If event.preventDefault() not called, error propagates to
//     IDBTransaction → transaction.onabort fires → transaction is
//     aborted → all writes rolled back.
//   - If preventDefault is called, propagation stops there.
function makeFakeIDBTransaction() {
    let aborted = false;
    let completed = false;
    let listeners = { complete: [], abort: [], error: [] };
    const tx = {
        get aborted() { return aborted; },
        get completed() { return completed; },
        committedPuts: [],
        addListener(type, fn) { listeners[type].push(fn); },
        // Simulate IDB-style error propagation
        propagateError(error) {
            // First fire transaction.onerror
            for (const fn of listeners.error) fn({ error });
            // Then if not prevented, abort
            if (!aborted) {
                aborted = true;
                for (const fn of listeners.abort) fn({ error });
            }
        },
        commit() {
            if (aborted) return;
            completed = true;
            for (const fn of listeners.complete) fn();
        }
    };
    return tx;
}

function makeFakeRequest(transaction) {
    let prevented = false;
    let onerror = null;
    return {
        get error() { return new Error('ConstraintError'); },
        set onerror(fn) { onerror = fn; },
        // Caller invokes this when the put fails
        triggerError() {
            const event = {
                preventDefault: () => { prevented = true; }
            };
            if (onerror) onerror(event);
            // If preventDefault was NOT called, propagate to transaction
            if (!prevented) {
                transaction.propagateError(new Error('ConstraintError'));
            }
        },
        get prevented() { return prevented; }
    };
}

// Replica of the FIXED _batchSaveInternal handler
function fixedBatchSave(businesses, putBehavior) {
    return new Promise((resolve, reject) => {
        const tx = makeFakeIDBTransaction();
        const errors = [];
        const successfulPuts = [];

        tx.addListener('complete', () => {
            const successCount = businesses.length - errors.length;
            resolve({ success: successCount, errors, committed: successfulPuts });
        });
        tx.addListener('abort', () => {
            reject(new Error('Transaction aborted'));
        });

        for (let index = 0; index < businesses.length; index++) {
            const fail = putBehavior(index, businesses[index]);
            if (fail) {
                const req = makeFakeRequest(tx);
                req.onerror = (event) => {
                    event.preventDefault();  // B8-1 fix
                    errors.push({ index, error: 'ConstraintError' });
                };
                req.triggerError();
            } else {
                successfulPuts.push(index);
            }
        }

        // Simulate transaction commit at end of microtask
        queueMicrotask(() => tx.commit());
    });
}

// Replica of the BROKEN _batchSaveInternal handler (pre-fix)
function brokenBatchSave(businesses, putBehavior) {
    return new Promise((resolve, reject) => {
        const tx = makeFakeIDBTransaction();
        const errors = [];
        const successfulPuts = [];

        tx.addListener('complete', () => {
            const successCount = businesses.length - errors.length;
            resolve({ success: successCount, errors, committed: successfulPuts });
        });
        tx.addListener('abort', () => {
            reject(new Error('Transaction aborted'));
        });

        for (let index = 0; index < businesses.length; index++) {
            const fail = putBehavior(index, businesses[index]);
            if (fail) {
                const req = makeFakeRequest(tx);
                req.onerror = () => {
                    // NO preventDefault — bug!
                    errors.push({ index, error: 'ConstraintError' });
                };
                req.triggerError();
            } else {
                successfulPuts.push(index);
            }
        }

        queueMicrotask(() => tx.commit());
    });
}

// Test 1: BROKEN — single error aborts entire transaction
{
    const failOnIndex2 = (i) => i === 2;
    let aborted = false;
    try {
        await brokenBatchSave([1, 2, 3, 4, 5], failOnIndex2);
    } catch (e) {
        aborted = e.message.includes('Transaction aborted');
    }
    checkTrue('BROKEN: single error aborted entire transaction', aborted,
        'pre-fix: 1 ConstraintError lost ALL puts');
}

// Test 2: FIXED — single error keeps other puts committed
{
    const failOnIndex2 = (i) => i === 2;
    const result = await fixedBatchSave([1, 2, 3, 4, 5], failOnIndex2);
    check('FIXED: success count = 4', result.success, 4);
    check('FIXED: 1 error in errors array', result.errors.length, 1);
    check('FIXED: error index = 2', result.errors[0].index, 2);
    check('FIXED: 4 successful puts committed', result.committed.length, 4);
    check('FIXED: indices 0,1,3,4 committed', result.committed, [0, 1, 3, 4]);
}

// Test 3: FIXED — multiple errors all collected, others committed
{
    const failOn1and3 = (i) => i === 1 || i === 3;
    const result = await fixedBatchSave([0, 1, 2, 3, 4, 5], failOn1and3);
    check('FIXED multi-err: success count = 4', result.success, 4);
    check('FIXED multi-err: 2 errors collected', result.errors.length, 2);
    check('FIXED multi-err: error indices = [1, 3]',
        result.errors.map(e => e.index), [1, 3]);
    check('FIXED multi-err: 4 successful puts',
        result.committed, [0, 2, 4, 5]);
}

// Test 4: FIXED — all succeed → no errors, all committed
{
    const failNone = () => false;
    const result = await fixedBatchSave([1, 2, 3], failNone);
    check('FIXED all-succeed: success count = 3', result.success, 3);
    check('FIXED all-succeed: 0 errors', result.errors.length, 0);
    check('FIXED all-succeed: 3 commits', result.committed.length, 3);
}

// Test 5: FIXED — all fail → 0 success, all errors collected, transaction commits
// (this is the unusual case where transaction commits with 0 puts but no abort)
{
    const failAll = () => true;
    const result = await fixedBatchSave([1, 2, 3], failAll);
    check('FIXED all-fail: success count = 0', result.success, 0);
    check('FIXED all-fail: 3 errors collected', result.errors.length, 3);
    check('FIXED all-fail: 0 commits', result.committed.length, 0);
    // CRITICAL: transaction did NOT abort (preventDefault stopped propagation)
}

// Test 6: BROKEN multi-err — first error already aborts
{
    const failOn1and3 = (i) => i === 1 || i === 3;
    let aborted = false;
    try {
        await brokenBatchSave([0, 1, 2, 3, 4], failOn1and3);
    } catch (e) {
        aborted = e.message.includes('Transaction aborted');
    }
    checkTrue('BROKEN multi-err: first error already aborts (cascades)',
        aborted);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

/**
 * B10-2 audit — confirmClearAll await + error surfacing.
 *
 * Run: node tests/run-confirm-clear-all-await-node.mjs
 *
 * Pre-fix: confirmClearAll did `chrome.runtime.sendMessage({action:'clear_data'})`
 * fire-and-forget then immediately closed the modal. If SW was in eviction
 * race or returned error, user saw "modal closed → assume success" but DB
 * was NOT cleared. Silent failure on the most destructive UI action.
 *
 * Fix: await sendMessage response, branch on success/failure, only close
 * modal on confirmed success. try/catch for runtime/IPC errors.
 *
 * Scope:
 *   • Static: confirmClearAll is async, awaits chrome.runtime.sendMessage,
 *     wraps in try/catch.
 *   • Static: branches on response shape (success/failure detection).
 *   • Static: alert() surfaces success and failure.
 *   • Static: closeStorageModal only called on success path.
 *   • Pure logic: success response → modal closes, success alert.
 *   • Pure logic: error response → modal stays open, error alert.
 *   • Pure logic: thrown exception → modal stays open, error alert.
 *
 * NOT in scope:
 *   • Importing ui/storage-modal.js (depends on DOM/window/chrome).
 *     We replicate confirmClearAll dispatch logic inline.
 *
 * LAST-SYNCED: 2026-05-10 with ui/storage-modal.js confirmClearAll
 *   (~line 285-340).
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

// ─── STATIC: ui/storage-modal.js ──────────────────────────────────────────
console.log('\n━━━ Static: ui/storage-modal.js ━━━');
const src = readFileSync(resolve(root, 'ui/storage-modal.js'), 'utf8');

const fnMatch = src.match(/(async\s+)?function\s+confirmClearAll\([\s\S]*?\n\}\n/);
checkTrue('confirmClearAll function extracted', !!fnMatch);
if (fnMatch) {
    const blk = fnMatch[0];
    checkTrue('confirmClearAll is async',
        /async\s+function\s+confirmClearAll/.test(blk),
        'must be async to await response');
    checkTrue('awaits the clear_data round-trip (via sendMessageWithTimeout)',
        /await\s+(?:window\.)?sendMessageWithTimeout\(\{[^}]*action:\s*['"]clear_data['"]/.test(blk),
        'UI-3 refactor: raw chrome.runtime.sendMessage replaced by the timeout-protected helper');
    checkTrue('wraps in try/catch',
        /try\s*\{[\s\S]*?catch\s*\(/.test(blk));
    checkTrue('branches on success/failure',
        /(status\s*===?\s*['"]success['"]|response\.ok\s*===?\s*true)/.test(blk));
    checkTrue('alert on success path',
        /alert\(['"`]✓/.test(blk) || /alert\([^)]*✓[^)]*\)/.test(blk));
    checkTrue('alert on failure path',
        /alert\(['"`]✗/.test(blk) || /alert\([^)]*✗[^)]*\)/.test(blk));
    checkTrue('closeStorageModal called',
        /closeStorageModal\(\)/.test(blk));
    checkTrue('closeStorageModal NOT called on failure (still in success branch)',
        // Verify closeStorageModal is inside the `if (ok)` branch by checking
        // it doesn't appear after the alert(`✗`) error case.
        !(/alert\(['"`]✗[\s\S]{0,200}closeStorageModal/.test(blk)));
}

// ─── PURE LOGIC: response branching ───────────────────────────────────────
console.log('\n━━━ Pure logic: confirmClearAll branching ━━━');

// Replicate the response-handling logic from confirmClearAll
async function fakeConfirmClearAll(sendMessageFn) {
    const events = { alerts: [], modalClosed: false };
    try {
        const response = await sendMessageFn({ action: 'clear_data' });
        const ok = response && (
            response.status === 'success' ||
            response.ok === true ||
            (response.error === undefined && response.status !== 'error')
        );
        if (ok) {
            const count = (typeof response.count === 'number') ? response.count : null;
            events.alerts.push(count !== null
                ? `✓ Deleted ${count} record${count === 1 ? '' : 's'}`
                : '✓ All data deleted'
            );
            events.modalClosed = true;
        } else {
            const errMsg = response?.error || response?.message || 'unknown error';
            events.alerts.push(`✗ Failed to clear data: ${errMsg}`);
        }
    } catch (err) {
        events.alerts.push(`✗ Failed to clear data: ${err?.message || err}`);
    }
    return events;
}

// Test 1: success with count → modal closes, success alert
{
    const result = await fakeConfirmClearAll(async () => ({ status: 'success', count: 42 }));
    check('success: 1 alert', result.alerts.length, 1);
    check('success: alert is success message',
        result.alerts[0], '✓ Deleted 42 records');
    check('success: modal closed', result.modalClosed, true);
}

// Test 2: success with count=1 (singular)
{
    const result = await fakeConfirmClearAll(async () => ({ status: 'success', count: 1 }));
    check('success singular: alert grammatically correct',
        result.alerts[0], '✓ Deleted 1 record');
}

// Test 3: success without count
{
    const result = await fakeConfirmClearAll(async () => ({ status: 'success' }));
    check('success no count: generic alert',
        result.alerts[0], '✓ All data deleted');
    check('success no count: modal closed', result.modalClosed, true);
}

// Test 4: explicit error response → modal stays open, error alert
{
    const result = await fakeConfirmClearAll(async () => ({
        status: 'error',
        error: 'IndexedDB locked'
    }));
    check('error: 1 alert', result.alerts.length, 1);
    check('error: alert is failure message',
        result.alerts[0], '✗ Failed to clear data: IndexedDB locked');
    check('error: modal stays open', result.modalClosed, false);
}

// Test 5: thrown exception (SW dead) → modal stays open, error alert
{
    const result = await fakeConfirmClearAll(async () => {
        throw new Error('Receiving end does not exist');
    });
    check('exception: 1 alert', result.alerts.length, 1);
    check('exception: alert contains exception message',
        result.alerts[0], '✗ Failed to clear data: Receiving end does not exist');
    check('exception: modal stays open', result.modalClosed, false);
}

// Test 6: forward-compat shape {ok:true}
{
    const result = await fakeConfirmClearAll(async () => ({ ok: true, count: 99 }));
    check('ok:true shape: success alert',
        result.alerts[0], '✓ Deleted 99 records');
    check('ok:true shape: modal closed', result.modalClosed, true);
}

// Test 7: forward-compat shape {} (empty success)
{
    const result = await fakeConfirmClearAll(async () => ({}));
    // Per the ok-detection logic: response.error === undefined AND status !== 'error'
    // → treated as success. Generic message since no count.
    check('empty success: alert is generic success', result.alerts[0], '✓ All data deleted');
    check('empty success: modal closed', result.modalClosed, true);
}

// Test 8: null response → treated as failure
{
    const result = await fakeConfirmClearAll(async () => null);
    // ok = null && (...) → false → failure path
    check('null response: failure alert',
        result.alerts[0], '✗ Failed to clear data: unknown error');
    check('null response: modal stays open', result.modalClosed, false);
}

// Test 9: sendMessage returns undefined → treated as failure
{
    const result = await fakeConfirmClearAll(async () => undefined);
    check('undefined response: failure path', result.modalClosed, false);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

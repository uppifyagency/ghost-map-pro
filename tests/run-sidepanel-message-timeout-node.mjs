/**
 * B9-2 audit — sidepanel sendMessage timeout enforcement.
 *
 * Run: node tests/run-sidepanel-message-timeout-node.mjs
 *
 * Pre-fix: ui/sidepanel.js defined `sendMessageWithTimeout` (line 200-215)
 * with 15s timeout but used it in only 0 of 14+ critical handlers. All
 * other calls used raw `await chrome.runtime.sendMessage(...)` which
 * hangs for Chrome's internal 5min default if SW is in eviction recovery
 * loop. Sidepanel UI freezes during the hang.
 *
 * Fix: replace all `await chrome.runtime.sendMessage(` with
 * `await sendMessageWithTimeout(` — the helper already exists, just
 * wasn't wired in.
 *
 * Scope:
 *   • Static: every `await chrome.runtime.sendMessage(` outside the
 *     helper definition is replaced with `await sendMessageWithTimeout(`.
 *   • Static: Promise.all calls inside loadStats also use the wrapper.
 *   • Static: helper definition itself is intact (line 200-215).
 *   • Pure logic: simulated hung SW → wrapper rejects after timeout.
 *   • Pure logic: simulated fast SW → wrapper resolves with response.
 *   • Pure logic: simulated reject → wrapper propagates without timeout
 *     wait.
 *
 * NOT in scope:
 *   • Importing ui/sidepanel.js (depends on DOM, chrome.* APIs).
 *     We replicate the wrapper semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with ui/sidepanel.js sendMessageWithTimeout
 *   (~line 208).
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

// ─── STATIC: ui/sidepanel.js (callers) + ui/messaging.js (helper) ─────────
console.log('\n━━━ Static: ui/sidepanel.js (callers) + ui/messaging.js (helper) ━━━');
const src = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');
// UI-3 refactor (2026-05-11): the timeout helper was hoisted out of
// sidepanel.js into the shared ui/messaging.js so storage-modal.js can reuse
// it. The helper-DEFINITION assertions therefore read messaging.js; the
// caller-migration assertions below still read sidepanel.js.
const msgSrc = readFileSync(resolve(root, 'ui/messaging.js'), 'utf8');

// Helper still intact (now in ui/messaging.js)
checkTrue('sendMessageWithTimeout defined as async function',
    /async\s+function\s+sendMessageWithTimeout\s*\(/.test(msgSrc));
checkTrue('helper uses Promise.race',
    /async\s+function\s+sendMessageWithTimeout[\s\S]*?Promise\.race/.test(msgSrc));
checkTrue('helper uses DEFAULT_TIMEOUT_MS = 15000',
    /DEFAULT_TIMEOUT_MS\s*=\s*15000/.test(msgSrc));
checkTrue('helper internal call uses chrome.runtime.sendMessage(message)',
    /Promise\.race\(\[\s*chrome\.runtime\.sendMessage\(message\)/.test(msgSrc));
checkTrue('helper rejects with MESSAGE_TIMEOUT message',
    /MESSAGE_TIMEOUT/.test(msgSrc));

// No raw `await chrome.runtime.sendMessage(` anywhere outside the helper
// (the only remaining `chrome.runtime.sendMessage(message)` should be
// inside the helper itself and inside a comment).
const rawAwaitMatches = [...src.matchAll(/await\s+chrome\.runtime\.sendMessage\s*\(/g)];
check('zero raw `await chrome.runtime.sendMessage(` callers (all replaced)',
    rawAwaitMatches.length, 0);

// Count sendMessageWithTimeout usage — should be at least 14 callers
const wrapperUses = [...src.matchAll(/sendMessageWithTimeout\s*\(/g)];
checkTrue(`sendMessageWithTimeout used >= 15 times (got ${wrapperUses.length})`,
    wrapperUses.length >= 15,
    'helper defined once + ~14 callers + 2 Promise.all calls');

// Specific call sites that the audit listed (line numbers from audit report)
// Verify each was migrated:
const expectedActionCalls = [
    'extract_missing_websites',
    'pause_website_extraction',
    'resume_website_extraction',
    'start_email_scraping',
    'stop_email_scraping',
    'retry_failed_businesses',
    'export_data',
    'export_emails_markdown',
    'factory_reset',
    'get_live_stats',
    'get_autoscaler_stats',
    'update_settings',
    'import_url_batch',
    'sync_to_opportuni',
    'get_stats',           // inside loadStats Promise.all
    'get_queue_status',    // inside loadStats Promise.all
];
for (const action of expectedActionCalls) {
    // Verify the action is dispatched via the wrapper, not the raw API
    const wrapperPattern = new RegExp(`sendMessageWithTimeout\\([\\s\\S]{0,100}action:\\s*['"]${action}['"]`);
    checkTrue(`'${action}' migrated to sendMessageWithTimeout`,
        wrapperPattern.test(src));
}

// loadStats Promise.all has B9-2 FIX comment
checkTrue('loadStats has B9-2 FIX comment',
    /B9-2 FIX[\s\S]*?Promise\.all/.test(src) ||
    /Promise\.all[\s\S]*?B9-2 FIX/.test(src));

// ─── PURE LOGIC: wrapper semantics ────────────────────────────────────────
console.log('\n━━━ Pure logic: wrapper Promise.race ━━━');

// Inline replica of sendMessageWithTimeout
async function fakeSendMessageWithTimeout(sendMessagePromise, timeoutMs = 15000) {
    return Promise.race([
        sendMessagePromise,
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error('MESSAGE_TIMEOUT: Background not responding')), timeoutMs)
        )
    ]);
}

// Test 1: hung SW → wrapper rejects after timeout
{
    const start = Date.now();
    const hung = new Promise(() => { /* never resolves */ });
    let caught = null;
    try {
        await fakeSendMessageWithTimeout(hung, 50);
    } catch (e) {
        caught = e.message;
    }
    const elapsed = Date.now() - start;
    checkTrue('hung SW: error contains MESSAGE_TIMEOUT',
        caught && caught.includes('MESSAGE_TIMEOUT'));
    checkTrue('hung SW: elapsed >= 50ms', elapsed >= 50);
    checkTrue('hung SW: elapsed < 200ms (no extra wait)', elapsed < 200);
}

// Test 2: fast SW → wrapper resolves with response
{
    const fast = Promise.resolve({ ok: true, data: 42 });
    const result = await fakeSendMessageWithTimeout(fast, 1000);
    check('fast SW: result passed through', result, { ok: true, data: 42 });
}

// Test 3: SW reject (not hang) → propagates without waiting
{
    const start = Date.now();
    const failed = Promise.reject(new Error('SW_INTERNAL_ERROR'));
    let caught = null;
    try {
        await fakeSendMessageWithTimeout(failed, 5000);
    } catch (e) {
        caught = e.message;
    }
    const elapsed = Date.now() - start;
    check('SW reject: error message preserved', caught, 'SW_INTERNAL_ERROR');
    checkTrue('SW reject: elapsed < 100ms (no timeout wait)', elapsed < 100);
}

// Test 4: timeout default = 15000ms (verified via constant in source)
{
    // Indirect: test that without explicit timeoutMs, it uses default
    const fast = Promise.resolve('ok');
    const result = await fakeSendMessageWithTimeout(fast); // no timeout arg
    check('default timeout still resolves fast call', result, 'ok');
}

// Test 5: multiple concurrent calls each get own timeout
{
    const start = Date.now();
    const responses = await Promise.all([
        fakeSendMessageWithTimeout(Promise.resolve('a'), 1000),
        fakeSendMessageWithTimeout(Promise.resolve('b'), 1000),
        fakeSendMessageWithTimeout(Promise.resolve('c'), 1000),
    ]);
    const elapsed = Date.now() - start;
    check('concurrent: all resolved', responses, ['a', 'b', 'c']);
    checkTrue('concurrent: elapsed < 100ms', elapsed < 100);
}

// Test 6: one of N concurrent hangs → that one rejects, others resolve
{
    const results = await Promise.allSettled([
        fakeSendMessageWithTimeout(Promise.resolve('a'), 1000),
        fakeSendMessageWithTimeout(new Promise(() => { }), 50),
        fakeSendMessageWithTimeout(Promise.resolve('c'), 1000),
    ]);
    check('concurrent[0]: fulfilled', results[0].status, 'fulfilled');
    check('concurrent[1]: rejected (timeout)', results[1].status, 'rejected');
    check('concurrent[2]: fulfilled', results[2].status, 'fulfilled');
    checkTrue('concurrent[1] error mentions MESSAGE_TIMEOUT',
        results[1].reason?.message?.includes('MESSAGE_TIMEOUT'));
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

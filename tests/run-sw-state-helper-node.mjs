/**
 * lib/swState.js — pure-logic test runner.
 *
 * Run: node tests/run-sw-state-helper-node.mjs
 *
 * Scope:
 *   • createSessionState API contract: get/set/patch/clear semantics
 *   • Default value handling (returned when key absent)
 *   • Patch behavior on object vs scalar current value
 *   • Eviction recovery: simulated SW eviction → next get() returns default
 *   • Input validation: reject empty key, missing defaultValue, non-object patch
 *   • Cross-key isolation: state for key A doesn't leak to key B
 *   • Mock storage chrome.storage.session.get supports string/array/null/undefined args
 *
 * NOT in scope:
 *   • Real chrome.storage.session.* behavior (browser-only)
 *   • Quota/serialization edge cases (Chrome's own concern)
 *
 * REFERENCES:
 *   - lib/swState.js (target module)
 *   - HANDOFF_ULTRAREVIEW_BLOCKS.md (audit findings driving this helper)
 */

import { createSessionState, installMockChromeStorage } from '../lib/swState.js';

let passed = 0, failed = 0;

function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

async function checkThrows(label, fn) {
    try {
        await fn();
        failed++;
        console.log(`  ❌ ${label}: expected to throw, did not`);
    } catch (_e) {
        passed++;
        console.log(`  ✅ ${label}`);
    }
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 lib/swState.js — eviction-safe state helper\n');

// Group 1: Default value handling
console.log('Group 1: Default value handling');
{
    installMockChromeStorage();
    const s = createSessionState('test_defaults', { count: 0, name: 'init' });
    check('get() returns defaultValue when unset', await s.get(), { count: 0, name: 'init' });
    await s.set({ count: 5, name: 'set' });
    check('get() returns set value', await s.get(), { count: 5, name: 'set' });
    await s.clear();
    check('get() returns defaultValue after clear', await s.get(), { count: 0, name: 'init' });
}

// Group 2: Set semantics (replace)
console.log('\nGroup 2: Set semantics (replace)');
{
    installMockChromeStorage();
    const s = createSessionState('test_set', { a: 1, b: 2 });
    await s.set({ c: 3 });
    check('set() replaces entire value', await s.get(), { c: 3 });
    await s.set({ d: 4, e: 5 });
    check('set() replaces again', await s.get(), { d: 4, e: 5 });
}

// Group 3: Patch semantics (shallow merge)
console.log('\nGroup 3: Patch semantics (shallow merge)');
{
    installMockChromeStorage();
    const s = createSessionState('test_patch', { a: 1, b: 2 });
    await s.patch({ b: 20 });
    check('patch() merges into default', await s.get(), { a: 1, b: 20 });
    await s.patch({ c: 3 });
    check('patch() adds new fields', await s.get(), { a: 1, b: 20, c: 3 });
    await s.patch({ a: 100 });
    check('patch() overwrites existing fields', await s.get(), { a: 100, b: 20, c: 3 });
}

// Group 4: Patch on scalar default (asymmetric fallback)
console.log('\nGroup 4: Patch on scalar default → set fallback');
{
    installMockChromeStorage();
    const sNum = createSessionState('test_patch_num', 0);
    await sNum.patch({ wrapped: true });
    check('patch on numeric default falls back to set', await sNum.get(), { wrapped: true });

    const sNull = createSessionState('test_patch_null', null);
    await sNull.patch({ key: 'val' });
    check('patch on null default falls back to set', await sNull.get(), { key: 'val' });
}

// Group 5: Clear semantics
console.log('\nGroup 5: Clear semantics');
{
    installMockChromeStorage();
    const s = createSessionState('test_clear', { x: 1 });
    await s.set({ x: 99 });
    check('set OK before clear', await s.get(), { x: 99 });
    await s.clear();
    check('clear() returns to default', await s.get(), { x: 1 });
    await s.clear();
    check('clear() is idempotent', await s.get(), { x: 1 });
}

// Group 6: SW EVICTION simulation (the core invariant this helper exists for)
console.log('\nGroup 6: SW EVICTION recovery (core invariant)');
{
    const { evict } = installMockChromeStorage();
    const s = createSessionState('test_eviction', { isRunning: false, batch: 0 });

    await s.patch({ isRunning: true, batch: 5 });
    check('pre-eviction: state mutated', await s.get(), { isRunning: true, batch: 5 });

    evict();  // simulate SW eviction
    check('post-eviction: state RESET to default', await s.get(), { isRunning: false, batch: 0 });

    // After eviction, new mutations work as before
    await s.patch({ batch: 10 });
    check('post-eviction: new mutations land', await s.get(), { isRunning: false, batch: 10 });
}

// Group 7: Cross-key isolation
console.log('\nGroup 7: Cross-key isolation');
{
    installMockChromeStorage();
    const sA = createSessionState('iso_a', { v: 'a-default' });
    const sB = createSessionState('iso_b', { v: 'b-default' });

    await sA.set({ v: 'a-mutated' });
    check('A mutated, A reads mutated', await sA.get(), { v: 'a-mutated' });
    check('B unchanged after A mutate', await sB.get(), { v: 'b-default' });

    await sB.set({ v: 'b-mutated' });
    check('A unchanged after B mutate', await sA.get(), { v: 'a-mutated' });
    check('B reads its own mutation', await sB.get(), { v: 'b-mutated' });

    await sA.clear();
    check('A clear() does not affect B', await sB.get(), { v: 'b-mutated' });
    check('A reverts to default', await sA.get(), { v: 'a-default' });
}

// Group 8: Input validation
console.log('\nGroup 8: Input validation');
{
    installMockChromeStorage();
    await checkThrows('createSessionState empty key throws', async () => createSessionState('', {}));
    await checkThrows('createSessionState non-string key throws', async () => createSessionState(123, {}));
    await checkThrows('createSessionState undefined defaultValue throws', async () => createSessionState('k', undefined));

    const s = createSessionState('valid', {});
    await checkThrows('patch with null throws', async () => s.patch(null));
    await checkThrows('patch with array throws', async () => s.patch([1, 2, 3]));
    await checkThrows('patch with primitive throws', async () => s.patch('string'));
}

// Group 9: defaultValue can be null (explicit absence)
console.log('\nGroup 9: defaultValue null is valid (explicit absence)');
{
    installMockChromeStorage();
    const s = createSessionState('null_default', null);
    check('get() returns null default', await s.get(), null);
    await s.set({ now: 'set' });
    check('after set, get returns object', await s.get(), { now: 'set' });
    await s.clear();
    check('after clear, returns null again', await s.get(), null);
}

// Group 10: Array storage (uncommon but supported)
console.log('\nGroup 10: Array storage');
{
    installMockChromeStorage();
    const s = createSessionState('arr', []);
    check('get() returns empty array default', await s.get(), []);
    await s.set([1, 2, 3]);
    check('array set/get round-trip', await s.get(), [1, 2, 3]);
    // patch on array → falls back to set
    await s.patch({ wrapped: true });
    check('patch on array falls back to set', await s.get(), { wrapped: true });
}

// Group 11: Mock chrome.storage.session.get arg variants
console.log('\nGroup 11: Mock chrome.storage.session.get arg variants');
{
    installMockChromeStorage();
    await chrome.storage.session.set({ foo: 1, bar: 2, baz: 3 });

    const single = await chrome.storage.session.get('foo');
    check('get(string) returns single key', single, { foo: 1 });

    const multi = await chrome.storage.session.get(['foo', 'bar']);
    check('get(array) returns multiple keys', multi, { foo: 1, bar: 2 });

    const all = await chrome.storage.session.get(null);
    checkTrue('get(null) returns all keys', all.foo === 1 && all.bar === 2 && all.baz === 3);

    const missing = await chrome.storage.session.get('nonexistent');
    check('get(missing) returns empty object', missing, {});
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) {
    process.exit(1);
}

/**
 * DEBT-3 (2026-05-27) — CircuitBreaker namespace/Map naming-collision close.
 *
 * Root Cause A of BUG-3 RCA: lib/CircuitBreaker.js exported `circuitBreaker`
 * as the internal Map symbol (state container), while the rest of the
 * codebase semantically expected `circuitBreaker` to be the API namespace
 * exposing functions like `stopCleanupTimer()`. background/index.js could
 * trivially pass the wrong symbol to shutdownInfrastructure and silently
 * skip the cleanup step. BUG-3 Step 1 added a defensive warn (preventive
 * but reactive). DEBT-3 closes Root Cause A STRUCTURALLY:
 *
 *   - Rename the Map: `circuitBreaker` → `_circuitBreakerStateMap`. The
 *     leading underscore + descriptive suffix removes any plausible
 *     ambiguity with the namespace.
 *   - Add a NEW frozen namespace export `circuitBreaker = Object.freeze({
 *     isCircuitOpen, recordSuccess, recordFailure, stopCleanupTimer, ... })`.
 *     Consumers that import `{ circuitBreaker }` now get the API surface;
 *     consumers that need raw state import `{ _circuitBreakerStateMap }`
 *     explicitly.
 *
 * Spec (this test):
 *   - `circuitBreaker` is an Object, NOT a Map.
 *   - `circuitBreaker` is Object.isFrozen === true.
 *   - `circuitBreaker.stopCleanupTimer` is a function (the BUG-3 contract).
 *   - `circuitBreaker.isCircuitOpen` is a function (sample API).
 *   - `_circuitBreakerStateMap` is a Map instance (preserved for tests).
 *   - `circuitBreaker !== _circuitBreakerStateMap` (distinct objects).
 *
 * Run: node tests/run-circuitbreaker-namespace-rename-node.mjs
 */

// Stub chrome before importing the module — createSessionState touches
// chrome.storage; module-load also calls startCleanupTimer().
globalThis.chrome = globalThis.chrome || {
    runtime: { getManifest: () => ({ version: 'test', update_url: 'https://test' }) },
    storage: {
        session: {
            get: async () => ({}),
            set: async () => {},
            onChanged: { addListener: () => {} }
        }
    }
};
// Suppress setInterval keeping the process alive after the test exits.
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => {
    const id = realSetInterval(fn, ms);
    if (typeof id?.unref === 'function') id.unref();
    return id;
};

const mod = await import('../lib/CircuitBreaker.js');

let passed = 0, failed = 0;
function check(label, ok, detail = '') {
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

console.log('\n🧪 DEBT-3: CircuitBreaker namespace/Map separation\n');

console.log('━━━ Named export `circuitBreaker` — frozen API namespace ━━━');

check('exports `circuitBreaker`', mod.circuitBreaker !== undefined);
check('`circuitBreaker` is NOT a Map (no .set / .clear method shape of Map)',
    !(mod.circuitBreaker instanceof Map),
    `was: ${Object.prototype.toString.call(mod.circuitBreaker)}`);
check('`circuitBreaker` is a plain Object',
    typeof mod.circuitBreaker === 'object' &&
    mod.circuitBreaker !== null &&
    !(mod.circuitBreaker instanceof Map) &&
    !Array.isArray(mod.circuitBreaker));
check('`circuitBreaker` is frozen (Object.isFrozen)',
    Object.isFrozen(mod.circuitBreaker));

console.log('\n━━━ Required API surface on the namespace ━━━');

const requiredApi = [
    'isCircuitOpen',
    'isGlobalCircuitOpen',
    'getRemainingCooldown',
    'recordSuccess',
    'recordFailure',
    'cleanup',
    'getStats',
    'reset',
    'startCleanupTimer',
    'stopCleanupTimer',
    'getCooldownForError'
];

for (const name of requiredApi) {
    check(`circuitBreaker.${name} is a function`,
        typeof mod.circuitBreaker?.[name] === 'function',
        `got: ${typeof mod.circuitBreaker?.[name]}`);
}

console.log('\n━━━ Named export `_circuitBreakerStateMap` — raw state Map ━━━');

check('exports `_circuitBreakerStateMap`',
    mod._circuitBreakerStateMap !== undefined);
check('`_circuitBreakerStateMap` IS a Map instance',
    mod._circuitBreakerStateMap instanceof Map);
check('namespace !== state map (distinct identities)',
    mod.circuitBreaker !== mod._circuitBreakerStateMap);

console.log('\n━━━ BUG-3 contract: namespace satisfies shutdownInfrastructure ━━━');

// shutdownInfrastructure (lib/infrastructure.js) duck-types on
// `typeof x.stopCleanupTimer === 'function'`. Passing `circuitBreaker`
// (the new namespace) MUST satisfy that contract — otherwise the BUG-3
// defensive warn would fire and the cleanup would silently no-op.
check('`circuitBreaker.stopCleanupTimer` is callable (shutdownInfrastructure contract)',
    typeof mod.circuitBreaker.stopCleanupTimer === 'function');

// Negative control: confirm the OLD trap (passing the Map by mistake)
// would still be caught by the BUG-3 defensive warn — i.e. the Map
// doesn't accidentally have a stopCleanupTimer method.
check('`_circuitBreakerStateMap` does NOT expose stopCleanupTimer (BUG-3 trap stays caught)',
    typeof mod._circuitBreakerStateMap.stopCleanupTimer !== 'function');

console.log('\n━━━ Belt-and-suspenders: defensive warn still triggers on Map ━━━');

// If a future regressor exported the Map as `circuitBreaker` again,
// shutdownInfrastructure's defensive warn would still fire. We can't
// invoke shutdownInfrastructure here without heavier mocking, but we
// CAN assert the structural precondition: the Map remains a structurally
// distinct object that, if mis-routed to a duck-typed `stopCleanupTimer`
// check, fails — that's the exact pre-fix trap shape, and the BUG-3
// regression test (tests/run-infrastructure-mis-wiring-defensive-warn-
// node.mjs) covers the behavioral side.

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
if (failed > 0) process.exit(1);

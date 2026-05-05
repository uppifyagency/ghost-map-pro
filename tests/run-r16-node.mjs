/**
 * Node smoke runner for R16 (Per-strategy circuit breaker)
 * Run: node tests/run-r16-node.mjs
 */

globalThis.chrome = { runtime: { getManifest: () => ({ version: '9.0.1' }), id: 'test' } };

const { SelectorEngine } = await import('../lib/SelectorEngine.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}
function checkTrue(label, cond) {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(label); console.log(`  ❌ ${label}`); }
}

// ─────────────────────────────────────────────────────────────────────────────
// Custom DOM stub: emptyContainer (querySelector always returns null,
// getAttribute null, textContent ''). Forces every strategy to miss.
// ─────────────────────────────────────────────────────────────────────────────
function emptyContainer() {
    return {
        querySelector: () => null,
        querySelectorAll: () => [],
        getAttribute: () => null,
        get textContent() { return ''; },
        get innerText() { return ''; }
    };
}

function ariaContainer(label) {
    const c = emptyContainer();
    c.getAttribute = (n) => (n === 'aria-label' ? label : null);
    return c;
}

console.log('\n=== R16: Circuit opens after threshold consecutive misses ===\n');

{
    // Threshold=5, skipCount=3 for fast tests
    const engine = new SelectorEngine({ breakerThreshold: 5, breakerSkipCount: 3 });
    // Pick the title strategy chain: [aria-label, h1.DUwDvf, .fontHeadlineLarge, ...]
    // Empty container → every strategy misses → consecutive miss count climbs.
    for (let i = 0; i < 5; i++) {
        engine.extractField(emptyContainer(), engine.strategies.title, 'title');
    }
    const state = engine.getCircuitState();
    const ariaState = state.find(s => s.signature === 'title|attribute:aria-label');
    checkTrue(`aria-label has 5 consecutive misses`, ariaState.consecutiveMisses === 5);
    checkTrue(`aria-label circuit OPEN after threshold`, ariaState.isOpen);
    check(`openSkipsLeft = 3 (skipCount)`, ariaState.openSkipsLeft, 3);
}

console.log('\n=== R16: Open circuit skips strategy execution ===\n');

{
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 2 });
    // Drive 3 misses to open the breaker
    for (let i = 0; i < 3; i++) engine.extractField(emptyContainer(), engine.strategies.title, 'title');

    let openBefore = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    checkTrue(`circuit open before next call`, openBefore.isOpen);

    // Now call once: aria-label is skipped (it's "open"), but other strategies execute
    engine.extractField(emptyContainer(), engine.strategies.title, 'title');

    let stateAfter = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    check('one skip consumed: openSkipsLeft = 1', stateAfter.openSkipsLeft, 1);

    engine.extractField(emptyContainer(), engine.strategies.title, 'title');
    let stateAfter2 = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    check('second skip consumed: openSkipsLeft = 0', stateAfter2.openSkipsLeft, 0);
    checkTrue('circuit auto-closes after skip budget', !stateAfter2.isOpen);
}

console.log('\n=== R16: Successful hit closes circuit immediately ===\n');

{
    const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 100 });
    // 3 misses → open
    for (let i = 0; i < 3; i++) engine.extractField(emptyContainer(), engine.strategies.title, 'title');
    checkTrue('circuit open after 3 misses',
        engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label').isOpen);

    // Now feed an aria-label hit. Note: while open, aria-label is SKIPPED for one
    // call. We need budgets to lapse OR success on a different strategy. Since the
    // breaker is per-strategy, hitting `selector:h1.DUwDvf` won't close aria-label's
    // breaker. We need aria-label itself to fire.
    //
    // To get there: wait until skip budget runs out (with skipCount=100 too far),
    // OR test by tweaking budget. We use breakerSkipCount=2 fresh:
    const e2 = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 2 });
    for (let i = 0; i < 3; i++) e2.extractField(emptyContainer(), e2.strategies.title, 'title');
    // 2 skip-consumers
    e2.extractField(emptyContainer(), e2.strategies.title, 'title');
    e2.extractField(emptyContainer(), e2.strategies.title, 'title');
    // Budget exhausted; next call lets aria-label try. Provide a winning aria-label
    // so the strategy succeeds and circuit fully closes.
    const result = e2.extractField(ariaContainer('Success'), e2.strategies.title, 'title');
    check('hit reached after skip budget exhausted', result.value, 'Success');
    const finalState = e2.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    check('hit zeros consecutiveMisses', finalState.consecutiveMisses, 0);
    checkTrue('circuit closed after hit', !finalState.isOpen);
}

console.log('\n=== R16: breakerEnabled=false disables the feature ===\n');

{
    const engine = new SelectorEngine({
        breakerThreshold: 2, breakerSkipCount: 5, breakerEnabled: false
    });
    for (let i = 0; i < 10; i++) engine.extractField(emptyContainer(), engine.strategies.title, 'title');
    const ariaState = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
    // State is recorded (consecutive misses climb) but isOpen is never read,
    // because breakerEnabled=false → _isCircuitOpen returns false unconditionally.
    // We assert: even with consecutiveMisses past threshold, calls didn't skip
    // — verified by extractField being called 10 times and all 10 attempts logged.
    const tel = engine.getTelemetry().find(t => t.signature === 'title|attribute:aria-label');
    check(`with breaker disabled: 10 attempts logged`, tel.attempts, 10);
}

console.log('\n=== R16: Per-strategy isolation (one open does not affect others) ===\n');

{
    const engine = new SelectorEngine({ breakerThreshold: 2, breakerSkipCount: 5 });
    // Drive aria-label misses to open it
    for (let i = 0; i < 2; i++) engine.extractField(emptyContainer(), engine.strategies.title, 'title');

    // After 2 misses + threshold=2, aria-label opens.
    // Now test with a container that hits .DUwDvf (h1 with class DUwDvf).
    // We can't easily build a real DOM here; use the same strategy chain
    // and verify: aria-label is skipped (state shows it open), other strategies
    // still get attempts.
    engine.extractField(emptyContainer(), engine.strategies.title, 'title');

    const allStates = engine.getCircuitState();
    const aria = allStates.find(s => s.signature === 'title|attribute:aria-label');
    const klass = allStates.find(s => s.signature === 'title|selector:h1.DUwDvf');
    checkTrue(`aria-label state present and open`, aria && aria.isOpen);
    checkTrue(`h1.DUwDvf state present (was attempted)`, !!klass);
    check(`h1.DUwDvf consecutiveMisses tracked independently`, klass.consecutiveMisses > 0, true);
}

console.log('\n=== R16: resetCircuits clears state ===\n');

{
    const engine = new SelectorEngine({ breakerThreshold: 1, breakerSkipCount: 5 });
    engine.extractField(emptyContainer(), engine.strategies.title, 'title');
    checkTrue(`state populated before reset`, engine.getCircuitState().length > 0);
    engine.resetCircuits();
    check(`state cleared after reset`, engine.getCircuitState().length, 0);
}

console.log('\n=== R16: Backward-compat (legacy 2-arg extractField untouched) ===\n');

{
    const engine = new SelectorEngine({ breakerThreshold: 1, breakerSkipCount: 100 });
    // Legacy form: no field arg. Even after many misses, never logs telemetry/circuit.
    for (let i = 0; i < 5; i++) engine.extractField(emptyContainer(), engine.strategies.title);
    check(`legacy 2-arg form: no circuit state`, engine.getCircuitState().length, 0);
    check(`legacy 2-arg form: no telemetry`, engine.getTelemetry().length, 0);
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

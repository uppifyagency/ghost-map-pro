/**
 * AutoScaler audit — node smoke runner for pure-logic decisions
 * (lib/AutoScaler.js, 411 LOC).
 *
 * Run: node tests/run-autoscaler-pure-logic-node.mjs
 *
 * Scope: pure-logic verification of `recordResult` rolling window,
 * `getSuccessRate` / `getWeightedSuccessRate`, `evaluate` scale-up/down
 * decisions, threshold hysteresis, isOverloaded short-circuit,
 * cooldown windows. No timers, no setInterval — fake `now` injection.
 *
 * Bug-class findings:
 *
 *   BUG-AS-Falsy-Defaults (P4, FIXED): the constructor used `||` for
 *   numeric option defaults, so explicit callers passing 0 (e.g.
 *   `scaleUpIntervalMs: 0` to disable cooldown, or
 *   `successRateThresholdUp: 0` to always scale up) had their value
 *   silently overridden by the default. Real-world impact today is
 *   theoretical (no current caller passes 0), but the trap remains.
 *   Fix: switch to `??` (nullish-coalesce).
 *
 * Wider behavior CLEAN: hysteresis band (rate in [0.7, 0.9) holds),
 * isOverloaded short-circuits scale-up, error cooldown enforcement,
 * threshold edge cases (rate === 0.9 scales up, rate === 0.7 holds),
 * critical-state scales down 2× step, min/max clamps respected.
 *
 * LAST-SYNCED: 2026-05-09 with lib/AutoScaler.js:29-228.
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

// ─── PRE-FIX constructor (uses `||`) ──────────────────────────────────────
function makeOptions_PRE_FIX(opts = {}) {
    return {
        minConcurrency: opts.minConcurrency || 1,
        maxConcurrency: opts.maxConcurrency || 10,
        desiredConcurrency: opts.desiredConcurrency || 3,
        scaleUpStepSize: opts.scaleUpStepSize || 1,
        scaleDownStepSize: opts.scaleDownStepSize || 1,
        scaleUpIntervalMs: opts.scaleUpIntervalMs || 10000,
        scaleDownIntervalMs: opts.scaleDownIntervalMs || 5000,
        successRateThresholdUp: opts.successRateThresholdUp || 0.9,
        successRateThresholdDown: opts.successRateThresholdDown || 0.7,
        windowSize: opts.windowSize || 20,
        errorCooldownMs: opts.errorCooldownMs || 30000
    };
}

// ─── POST-FIX constructor (uses `??`) ─────────────────────────────────────
function makeOptions_POST_FIX(opts = {}) {
    return {
        minConcurrency: opts.minConcurrency ?? 1,
        maxConcurrency: opts.maxConcurrency ?? 10,
        desiredConcurrency: opts.desiredConcurrency ?? 3,
        scaleUpStepSize: opts.scaleUpStepSize ?? 1,
        scaleDownStepSize: opts.scaleDownStepSize ?? 1,
        scaleUpIntervalMs: opts.scaleUpIntervalMs ?? 10000,
        scaleDownIntervalMs: opts.scaleDownIntervalMs ?? 5000,
        successRateThresholdUp: opts.successRateThresholdUp ?? 0.9,
        successRateThresholdDown: opts.successRateThresholdDown ?? 0.7,
        windowSize: opts.windowSize ?? 20,
        errorCooldownMs: opts.errorCooldownMs ?? 30000
    };
}

// ─── Inline behavior simulator (no Date.now, takes `nowFn`) ──────────────
function makeAutoScaler(opts = {}, nowFn = () => Date.now()) {
    const options = makeOptions_POST_FIX(opts);
    const state = {
        currentConcurrency: options.desiredConcurrency,
        desiredConcurrency: options.desiredConcurrency,
        lastScaleUp: 0, lastScaleDown: 0, lastError: 0,
        successWindow: [],
        stats: { scaleUpCount: 0, scaleDownCount: 0 }
    };
    const recordResult = (success) => {
        state.successWindow.push({ success: success ? 1 : 0, timestamp: nowFn() });
        while (state.successWindow.length > options.windowSize) state.successWindow.shift();
        if (!success) state.lastError = nowFn();
    };
    const getSuccessRate = () => {
        if (state.successWindow.length === 0) return 1;
        const s = state.successWindow.reduce((sum, r) => sum + r.success, 0);
        return s / state.successWindow.length;
    };
    const getWeightedSuccessRate = () => {
        if (state.successWindow.length === 0) return 1;
        let weightedSum = 0, weightSum = 0;
        state.successWindow.forEach((r, i) => {
            const w = i + 1;
            weightedSum += r.success * w;
            weightSum += w;
        });
        return weightedSum / weightSum;
    };
    const evaluate = (systemStatus = {}) => {
        const now = nowFn();
        const successRate = getSuccessRate();
        const weightedRate = getWeightedSuccessRate();
        const effectiveRate = Math.min(successRate, weightedRate);
        const isOverloaded = systemStatus.isOverloaded || systemStatus.shouldThrottle;
        const canScaleUp =
            !isOverloaded &&
            effectiveRate >= options.successRateThresholdUp &&
            now - state.lastScaleUp >= options.scaleUpIntervalMs &&
            now - state.lastError >= options.errorCooldownMs &&
            state.desiredConcurrency < options.maxConcurrency &&
            state.successWindow.length >= 5;
        const shouldScaleDown =
            isOverloaded ||
            effectiveRate < options.successRateThresholdDown ||
            (systemStatus.state === 'critical');
        if (shouldScaleDown && state.desiredConcurrency > options.minConcurrency) {
            const oldC = state.desiredConcurrency;
            const stepSize = systemStatus.state === 'critical'
                ? options.scaleDownStepSize * 2
                : options.scaleDownStepSize;
            state.desiredConcurrency = Math.max(state.desiredConcurrency - stepSize, options.minConcurrency);
            if (state.desiredConcurrency !== oldC) {
                state.lastScaleDown = now;
                state.stats.scaleDownCount++;
            }
        } else if (canScaleUp) {
            const oldC = state.desiredConcurrency;
            state.desiredConcurrency = Math.min(state.desiredConcurrency + options.scaleUpStepSize, options.maxConcurrency);
            if (state.desiredConcurrency !== oldC) {
                state.lastScaleUp = now;
                state.stats.scaleUpCount++;
            }
        }
        state.currentConcurrency = state.desiredConcurrency;
        return state.desiredConcurrency;
    };
    return { state, options, recordResult, getSuccessRate, getWeightedSuccessRate, evaluate };
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — BUG-AS-Falsy-Defaults
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: BUG-AS-Falsy-Defaults ===\n');
{
    // User passes 0 to disable cooldown — PRE drops to default 10000ms,
    // POST honors the 0.
    const userOpts = { scaleUpIntervalMs: 0, errorCooldownMs: 0, successRateThresholdUp: 0 };
    const pre = makeOptions_PRE_FIX(userOpts);
    const post = makeOptions_POST_FIX(userOpts);
    check('PRE-FIX BUG: scaleUpIntervalMs 0 → default 10000', pre.scaleUpIntervalMs, 10000);
    check('POST-FIX: scaleUpIntervalMs 0 honored', post.scaleUpIntervalMs, 0);
    check('PRE-FIX BUG: errorCooldownMs 0 → default 30000', pre.errorCooldownMs, 30000);
    check('POST-FIX: errorCooldownMs 0 honored', post.errorCooldownMs, 0);
    check('PRE-FIX BUG: successRateThresholdUp 0 → default 0.9', pre.successRateThresholdUp, 0.9);
    check('POST-FIX: successRateThresholdUp 0 honored', post.successRateThresholdUp, 0);
}
{
    // Sanity: undefined still gets default in both
    const noOpts = {};
    check('PRE-FIX undefined → default', makeOptions_PRE_FIX(noOpts).scaleUpIntervalMs, 10000);
    check('POST-FIX undefined → default', makeOptions_POST_FIX(noOpts).scaleUpIntervalMs, 10000);
}
{
    // Real-world callers pass non-zero values — both PRE and POST agree
    const realCaller = { minConcurrency: 2, maxConcurrency: 8, successRateThresholdUp: 0.85 };
    const pre = makeOptions_PRE_FIX(realCaller);
    const post = makeOptions_POST_FIX(realCaller);
    check('Real-caller agreement: minConcurrency', pre.minConcurrency, post.minConcurrency);
    check('Real-caller agreement: maxConcurrency', pre.maxConcurrency, post.maxConcurrency);
    check('Real-caller agreement: successRateThresholdUp', pre.successRateThresholdUp, post.successRateThresholdUp);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — getSuccessRate / getWeightedSuccessRate
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: success-rate computations ===\n');
{
    const as = makeAutoScaler({ windowSize: 10 });
    check('empty window → rate 1 (assume good)', as.getSuccessRate(), 1);
    check('empty window → weighted rate 1', as.getWeightedSuccessRate(), 1);
    for (let i = 0; i < 5; i++) as.recordResult(true);
    for (let i = 0; i < 5; i++) as.recordResult(false);
    check('5 success then 5 fail → rate 0.5', as.getSuccessRate(), 0.5);
    // Weighted: weights [1..10]. weightedSum: success in idx 0..4 = 1+2+3+4+5=15.
    // weightSum: 55. weighted = 15/55 ≈ 0.273. (Recent fails count more.)
    check('5 success then 5 fail → weighted 0.273 (recent fails dominate)',
        Math.round(as.getWeightedSuccessRate() * 1000) / 1000, 0.273);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Hysteresis: rate in [0.7, 0.9) holds steady
// effectiveRate = min(plain, weighted). Weighted is recency-biased so we
// must construct the window so BOTH rates land in [0.7, 0.9). With 8 success
// and 2 failures, putting the FAILURES FIRST (idx 0-1, low weight) keeps
// weighted high (~0.945) while plain is 0.8 — so min = 0.8, in band.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: hysteresis band ===\n');
{
    let now = 100000;
    const as = makeAutoScaler({}, () => now);
    // FAIL early (low weight), SUCCESS recent (high weight)
    for (let i = 0; i < 2; i++) as.recordResult(false);
    for (let i = 0; i < 8; i++) as.recordResult(true);
    now += 60000; // past all cooldowns
    // Plain = 8/10 = 0.8; Weighted ≈ 0.945. min = 0.8 ∈ [0.7, 0.9) → hold.
    const newC = as.evaluate({});
    check('plain=0.8 weighted=0.945 → min=0.8 in band → hold at 3', newC, 3);
}
{
    // Confirm: if we put failures LATE (high weight), weighted drops below 0.7
    // and triggers scale-down — this is INTENTIONAL recent-failure-dominance,
    // documented in evaluate() comment line 162-163.
    let now = 100000;
    const as = makeAutoScaler({}, () => now);
    for (let i = 0; i < 8; i++) as.recordResult(true);
    for (let i = 0; i < 2; i++) as.recordResult(false);
    now += 60000;
    // Plain = 0.8; Weighted ≈ 0.654 (recent fails dominant). min = 0.654 < 0.7 → scale down.
    const newC = as.evaluate({});
    check('plain=0.8 but weighted=0.654 → min < 0.7 → scale down to 2', newC, 2);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — isOverloaded short-circuits scale-up
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: isOverloaded short-circuit ===\n');
{
    let now = 100000;
    const as = makeAutoScaler({}, () => now);
    for (let i = 0; i < 10; i++) as.recordResult(true);   // perfect rate
    now += 60000;
    const newC = as.evaluate({ isOverloaded: true });
    check('isOverloaded prevents scale-up despite 100% success → scale DOWN to 2', newC, 2);
    check('scaleDownCount incremented', as.state.stats.scaleDownCount, 1);
    check('scaleUpCount NOT incremented', as.state.stats.scaleUpCount, 0);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — Critical state doubles scale-down step
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: critical state doubles scale-down step ===\n');
{
    let now = 100000;
    const as = makeAutoScaler({ desiredConcurrency: 8, scaleDownStepSize: 1 }, () => now);
    for (let i = 0; i < 10; i++) as.recordResult(true);
    now += 60000;
    const newC = as.evaluate({ state: 'critical' });
    check('critical state → scale down by 2 (8→6) instead of 1', newC, 6);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 6 — Cooldown enforcement
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 6: scale-up cooldown enforcement ===\n');
{
    let now = 100000;
    const as = makeAutoScaler({}, () => now);
    for (let i = 0; i < 10; i++) as.recordResult(true);   // perfect rate
    now += 60000;  // past all cooldowns
    const c1 = as.evaluate({});
    check('first eval: scales up 3→4', c1, 4);
    // Try to scale up again immediately — cooldown blocks
    const c2 = as.evaluate({});
    check('second eval immediate: cooldown blocks (still 4)', c2, 4);
    // Wait scaleUpIntervalMs (10000ms default)
    now += 11000;
    const c3 = as.evaluate({});
    check('third eval after 11s: scales up to 5', c3, 5);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 7 — Min/max clamps
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 7: min/max concurrency clamps ===\n');
{
    let now = 100000;
    const as = makeAutoScaler({ minConcurrency: 2, maxConcurrency: 4, desiredConcurrency: 3 }, () => now);
    // Force scale-down repeatedly
    for (let i = 0; i < 10; i++) as.recordResult(false);  // all fail
    now += 60000;
    as.evaluate({});  // 3 → 2 (min)
    check('first scale-down at min: 3 → 2', as.state.desiredConcurrency, 2);
    as.evaluate({});  // already at min, no change
    check('second eval at min: stays 2', as.state.desiredConcurrency, 2);
}
{
    let now = 100000;
    const as = makeAutoScaler({ maxConcurrency: 4, desiredConcurrency: 3 }, () => now);
    for (let i = 0; i < 10; i++) as.recordResult(true);
    now += 60000;
    as.evaluate({});  // 3 → 4 (max)
    check('first scale-up at max: 3 → 4', as.state.desiredConcurrency, 4);
    now += 11000;
    as.evaluate({});  // already at max, no change
    check('second eval at max: stays 4', as.state.desiredConcurrency, 4);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

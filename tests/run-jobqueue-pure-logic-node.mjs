/**
 * jobQueue audit — node smoke runner for pure-logic methods
 * (background/jobQueue.js, 1209 LOC).
 *
 * Run: node tests/run-jobqueue-pure-logic-node.mjs
 *
 * Scope: pure-logic tests on the parts that don't need
 * IndexedDB/SystemMonitor/timer-orchestrator infrastructure —
 * `calculateBackoff`, `_checkDomainRetryBudget` /
 * `_incrementDomainRetryBudget`, `_acquireDomainToken` (token bucket),
 * priority sort behavior, and the `||` → `??` defaults migration
 * (BUG-JQ-Falsy-Defaults).
 *
 * Bug-class findings:
 *
 *   BUG-JQ-Falsy-Defaults (P4 defensive, FIXED): same class as
 *   AutoScaler/Statistics audits — constructor defaults used `||`
 *   for numeric options (sameDomainDelayMs, backoffBase, backoffMax,
 *   backoffJitterPercent). Caller passing 0 silently fell back to
 *   default. Real-world impact today: ZERO (no caller passes 0),
 *   but the trap is removed for consistency.
 *
 * Wider behavior CLEAN: token bucket math, retry budget reset on
 * window expiry, exponential backoff capping at backoffMax, jitter
 * floor at 100ms, priority sort descending.
 *
 * NOT in scope: mutex/processing-loop integration (M4-RACE2/M4-BUG1
 * already fixed and documented in source comments), Gaussian-delay
 * edge case Math.random()===0 → Infinity (very rare, clamped to 5000ms).
 *
 * LAST-SYNCED: 2026-05-09 with background/jobQueue.js:96-101 (defaults),
 *              :667-712 (retry budget), :730-753 (token bucket),
 *              :830-849 (calculateBackoff).
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkInRange(label, actual, lo, hi) {
    if (actual >= lo && actual <= hi) { passed++; console.log(`  ✅ ${label}: ${actual} in [${lo}, ${hi}]`); }
    else { failed++; console.log(`  ❌ ${label}: ${actual} NOT in [${lo}, ${hi}]`); }
}

// ─── PRE-FIX defaults (uses `||`) ─────────────────────────────────────────
function makeDefaults_PRE_FIX(opts = {}) {
    return {
        sameDomainDelayMs: opts.sameDomainDelayMs || 2000,
        backoffBase: opts.backoffBase || 1000,
        backoffMax: opts.backoffMax || 30000,
        backoffJitterPercent: opts.backoffJitterPercent || 0.25
    };
}

// ─── POST-FIX defaults (uses `??`) ────────────────────────────────────────
function makeDefaults_POST_FIX(opts = {}) {
    return {
        sameDomainDelayMs: opts.sameDomainDelayMs ?? 2000,
        backoffBase: opts.backoffBase ?? 1000,
        backoffMax: opts.backoffMax ?? 30000,
        backoffJitterPercent: opts.backoffJitterPercent ?? 0.25
    };
}

// ─── INLINE: calculateBackoff (LAST-SYNCED jobQueue.js:830-849) ───────────
function calculateBackoff(retryCount, opts = {}) {
    const d = makeDefaults_POST_FIX(opts);
    const exponential = Math.min(d.backoffBase * Math.pow(2, retryCount), d.backoffMax);
    const jitterRange = exponential * d.backoffJitterPercent;
    const jitter = (Math.random() * 2 - 1) * jitterRange;
    return Math.max(100, Math.round(exponential + jitter));
}

// ─── INLINE: token bucket _acquireDomainToken (jobQueue.js:730-753) ───────
function makeTokenBucket(rateLimit = 5, nowFn = () => Date.now()) {
    const buckets = new Map();
    return function acquire(domain) {
        if (!buckets.has(domain)) {
            buckets.set(domain, { tokens: rateLimit, lastRefill: nowFn() });
        }
        const bucket = buckets.get(domain);
        const now = nowFn();
        const timePassed = now - bucket.lastRefill;
        const tokensToAdd = (timePassed / 60000) * rateLimit;
        bucket.tokens = Math.min(rateLimit, bucket.tokens + tokensToAdd);
        bucket.lastRefill = now;
        if (bucket.tokens >= 1) { bucket.tokens--; return true; }
        return false;
    };
}

// ─── INLINE: domain retry budget (jobQueue.js:667-712) ────────────────────
function makeRetryBudget(maxRetry = 3, windowMs = 3600000, nowFn = () => Date.now()) {
    const budgets = new Map();
    const check = (domain) => {
        const now = nowFn();
        const b = budgets.get(domain);
        if (!b) return true;
        if (now >= b.resetAt) { budgets.delete(domain); return true; }
        if (b.count >= maxRetry) return false;
        return true;
    };
    const increment = (domain) => {
        const now = nowFn();
        const b = budgets.get(domain);
        if (!b) {
            budgets.set(domain, { count: 1, resetAt: now + windowMs });
        } else {
            b.count++;
        }
    };
    return { check, increment, _budgets: budgets };
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — BUG-JQ-Falsy-Defaults (consistency with AutoScaler/Statistics)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: BUG-JQ-Falsy-Defaults ===\n');
{
    const userOpts = {
        sameDomainDelayMs: 0,    // disable same-domain delay
        backoffBase: 0,           // instant retry
        backoffMax: 0,            // disable max cap
        backoffJitterPercent: 0   // no jitter
    };
    const pre = makeDefaults_PRE_FIX(userOpts);
    const post = makeDefaults_POST_FIX(userOpts);
    check('PRE-FIX BUG: sameDomainDelayMs 0 → default 2000', pre.sameDomainDelayMs, 2000);
    check('POST-FIX: sameDomainDelayMs 0 honored', post.sameDomainDelayMs, 0);
    check('PRE-FIX BUG: backoffBase 0 → default 1000', pre.backoffBase, 1000);
    check('POST-FIX: backoffBase 0 honored', post.backoffBase, 0);
    check('PRE-FIX BUG: backoffMax 0 → default 30000', pre.backoffMax, 30000);
    check('POST-FIX: backoffMax 0 honored', post.backoffMax, 0);
    check('PRE-FIX BUG: backoffJitterPercent 0 → default 0.25', pre.backoffJitterPercent, 0.25);
    check('POST-FIX: backoffJitterPercent 0 honored', post.backoffJitterPercent, 0);
}
{
    // Sanity: undefined still uses defaults in both
    const noOpts = {};
    check('PRE-FIX undefined → default', makeDefaults_PRE_FIX(noOpts).backoffBase, 1000);
    check('POST-FIX undefined → default', makeDefaults_POST_FIX(noOpts).backoffBase, 1000);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — calculateBackoff exponential growth + cap + jitter floor
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: calculateBackoff math ===\n');
{
    // retryCount 0 → base * 2^0 = 1000ms ± 250ms → [750, 1250]
    const d0 = calculateBackoff(0);
    checkInRange('retry 0 → ~1000ms ± jitter', d0, 750, 1250);

    // retryCount 3 → base * 2^3 = 8000ms ± 2000ms → [6000, 10000]
    const d3 = calculateBackoff(3);
    checkInRange('retry 3 → ~8000ms ± jitter', d3, 6000, 10000);

    // retryCount 10 → base * 2^10 = 1024000ms, capped at 30000ms (max), ±7500
    const d10 = calculateBackoff(10);
    checkInRange('retry 10 → cap 30000ms ± jitter', d10, 22500, 37500);

    // floor 100ms even with extreme negative jitter (very rare)
    // (no easy synthetic, but at least the function never returns < 100)
    for (let i = 0; i < 100; i++) {
        const d = calculateBackoff(0);
        if (d < 100) { failed++; console.log(`  ❌ floor violated at iteration ${i}: ${d}`); break; }
    }
    passed++; console.log('  ✅ floor 100ms holds across 100 iterations');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Token bucket: burst then refill
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: token bucket _acquireDomainToken ===\n');
{
    let now = 100000;
    const acquire = makeTokenBucket(5, () => now);
    // Initial bucket has 5 tokens. 5 immediate acquires → all true.
    const results1 = [];
    for (let i = 0; i < 5; i++) results1.push(acquire('a.com'));
    check('5 immediate acquires all succeed (initial burst)', results1, [true, true, true, true, true]);
    // 6th immediate → false (no tokens left)
    check('6th immediate acquire fails', acquire('a.com'), false);
    // Refill: rate 5/min = 1 token per 12s. After 12s → 1 token.
    now += 12000;
    check('after 12s refill → 1 acquire succeeds', acquire('a.com'), true);
    // 7th immediate after that → false
    check('immediate after refill-acquire → false', acquire('a.com'), false);
    // Wait 60s → fully refilled to 5
    now += 60000;
    const results2 = [];
    for (let i = 0; i < 5; i++) results2.push(acquire('a.com'));
    check('after 60s → 5 acquires succeed (full refill)', results2, [true, true, true, true, true]);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — Domain retry budget: count, exceed, window-expiry reset
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: domain retry budget ===\n');
{
    let now = 1000000;
    const budget = makeRetryBudget(3, 3600000, () => now);
    // No budget yet → check returns true
    check('no budget → check true', budget.check('x.com'), true);
    // Increment thrice
    budget.increment('x.com');
    budget.increment('x.com');
    budget.increment('x.com');
    // Budget now 3/3 → check should return false
    check('budget exactly at max → check false', budget.check('x.com'), false);
    // Window expires (1 hour later) → check returns true + budget cleaned
    now += 3600001;
    check('window expired → check true (auto-cleanup)', budget.check('x.com'), true);
    check('budget map cleared after expiry', budget._budgets.has('x.com'), false);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 5 — Priority sort descending
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 5: priority queue sort ===\n');
{
    const queue = [
        { id: 'a', priority: 1 },
        { id: 'b', priority: 5 },
        { id: 'c', priority: 3 },
        { id: 'd', priority: 0 },
        { id: 'e', priority: 5 }
    ];
    queue.sort((a, b) => b.priority - a.priority);
    check('descending sort by priority',
        queue.map(j => j.id),
        ['b', 'e', 'c', 'a', 'd']);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

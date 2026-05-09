/**
 * SessionPool audit — node smoke runner for pure-logic methods
 * (lib/SessionPool.js, 906 LOC).
 *
 * Run: node tests/run-sessionpool-pure-logic-node.mjs
 *
 * Scope: pure-logic verification of `||` → `??` defaults migration
 * (BUG-SP-Falsy-Defaults), session-scoring math, fingerprint-reuse
 * invariant (Archetype 7 from handoff §3 — verified NOT PRESENT).
 *
 * Bug-class findings:
 *
 *   BUG-SP-Falsy-Defaults (P4 defensive, FIXED): 4th consolidation of
 *   the `||` vs `??` defaults pattern (after Statistics, AutoScaler,
 *   jobQueue audits). Constructor used `||` for 5 numeric option
 *   defaults: maxPoolSize, maxUsageCount, maxErrorScore, maxAgeSecs,
 *   maxMemoryBytes. Caller passing 0 had value silently overridden.
 *
 * CLEAN (Archetype 7 — fingerprint inconsistency):
 *   `_createSession` (lib/SessionPool.js:156-180) generates the
 *   fingerprint ONCE at session-create time and stores it in
 *   `session.fingerprint` / `session.headers`. `getSession` reuses
 *   the cached session WITHOUT regenerating fingerprint. So:
 *     • Same session across requests → same fingerprint ✅
 *     • Different session → new fingerprint ✅
 *     • Fingerprint is per-session-lifetime (immutable) ✅
 *   Hypothesis from handoff §3 Archetype 7 ("FingerprintGenerator
 *   produces fingerprint ad ogni call, ma SessionPool cachea sessioni
 *   con fingerprint vecchio") — NOT present in code as audited.
 *
 * LAST-SYNCED: 2026-05-09 with lib/SessionPool.js:54-66 (defaults),
 *              :100-149 (getSession), :156-180 (_createSession).
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

// ─── PRE-FIX defaults (uses `||`) ─────────────────────────────────────────
function makeDefaults_PRE_FIX(opts = {}) {
    return {
        maxPoolSize: opts.maxPoolSize || 20,
        maxUsageCount: opts.maxUsageCount || 30,
        maxErrorScore: opts.maxErrorScore || 3,
        maxAgeSecs: opts.maxAgeSecs || 3600,
        maxMemoryBytes: opts.maxMemoryBytes || 50 * 1024 * 1024
    };
}

// ─── POST-FIX defaults (uses `??`) ────────────────────────────────────────
function makeDefaults_POST_FIX(opts = {}) {
    return {
        maxPoolSize: opts.maxPoolSize ?? 20,
        maxUsageCount: opts.maxUsageCount ?? 30,
        maxErrorScore: opts.maxErrorScore ?? 3,
        maxAgeSecs: opts.maxAgeSecs ?? 3600,
        maxMemoryBytes: opts.maxMemoryBytes ?? 50 * 1024 * 1024
    };
}

// ─── Inline session scoring (lib/SessionPool.js:114-115) ──────────────────
function scoreSession(session, maxUsageCount) {
    return (maxUsageCount - session.usageCount) - (session.errorScore * 10);
}

// ─── Inline fingerprint-reuse invariant simulator ────────────────────────
function makeMockSessionPool(opts = {}) {
    const config = makeDefaults_POST_FIX(opts);
    const sessions = new Map();
    let counter = 0;
    let fingerprintGenCount = 0;
    const fingerprintGenerator = {
        generate: () => {
            fingerprintGenCount++;
            return { browser: 'chrome', locale: 'it', headers: { 'User-Agent': 'fake-' + fingerprintGenCount } };
        }
    };
    const _createSession = () => {
        const fp = fingerprintGenerator.generate();
        const session = {
            id: 'sess-' + (++counter),
            fingerprint: fp,
            headers: fp.headers,
            usageCount: 0,
            errorScore: 0
        };
        sessions.set(session.id, session);
        return session;
    };
    const getSession = () => {
        // Find best (lowest score)
        let best = null, bestScore = -Infinity;
        for (const s of sessions.values()) {
            if (s.errorScore >= config.maxErrorScore) continue;
            if (s.usageCount >= config.maxUsageCount) continue;
            const score = scoreSession(s, config.maxUsageCount);
            if (score > bestScore) { bestScore = score; best = s; }
        }
        if (!best && sessions.size < config.maxPoolSize) best = _createSession();
        if (!best) {
            // evict oldest, create new
            const oldest = [...sessions.keys()][0];
            sessions.delete(oldest);
            best = _createSession();
        }
        best.usageCount++;
        return best;
    };
    return { sessions, getSession, _createSession, getFpGenCount: () => fingerprintGenCount, config };
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — BUG-SP-Falsy-Defaults
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 1: BUG-SP-Falsy-Defaults ===\n');
{
    const userOpts = {
        maxPoolSize: 0, maxUsageCount: 0, maxErrorScore: 0,
        maxAgeSecs: 0, maxMemoryBytes: 0
    };
    const pre = makeDefaults_PRE_FIX(userOpts);
    const post = makeDefaults_POST_FIX(userOpts);
    check('PRE-FIX BUG: maxPoolSize 0 → default 20', pre.maxPoolSize, 20);
    check('POST-FIX: maxPoolSize 0 honored', post.maxPoolSize, 0);
    check('PRE-FIX BUG: maxUsageCount 0 → default 30', pre.maxUsageCount, 30);
    check('POST-FIX: maxUsageCount 0 honored', post.maxUsageCount, 0);
    check('PRE-FIX BUG: maxErrorScore 0 → default 3', pre.maxErrorScore, 3);
    check('POST-FIX: maxErrorScore 0 honored', post.maxErrorScore, 0);
    check('PRE-FIX BUG: maxAgeSecs 0 → default 3600', pre.maxAgeSecs, 3600);
    check('POST-FIX: maxAgeSecs 0 honored', post.maxAgeSecs, 0);
    check('PRE-FIX BUG: maxMemoryBytes 0 → default 52428800', pre.maxMemoryBytes, 50 * 1024 * 1024);
    check('POST-FIX: maxMemoryBytes 0 honored', post.maxMemoryBytes, 0);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — Session scoring (lower usage + lower errors = higher score)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 2: session scoring ===\n');
{
    const maxUsage = 30;
    // Fresh session: usage=0, errors=0 → score = 30 - 0 = 30 (best)
    check('fresh session score', scoreSession({ usageCount: 0, errorScore: 0 }, maxUsage), 30);
    // Used session: usage=10, errors=0 → 20
    check('used session score', scoreSession({ usageCount: 10, errorScore: 0 }, maxUsage), 20);
    // Bad session: usage=0, errors=2 → 30 - 20 = 10
    check('error-prone session score', scoreSession({ usageCount: 0, errorScore: 2 }, maxUsage), 10);
    // Bad+used session: usage=20, errors=2 → 10 - 20 = -10
    check('used+error session has negative score', scoreSession({ usageCount: 20, errorScore: 2 }, maxUsage), -10);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Archetype 7 invariant: fingerprint stable per session lifetime
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 3: Archetype 7 — fingerprint per-session-lifetime ===\n');
{
    const pool = makeMockSessionPool({ maxPoolSize: 3, maxUsageCount: 10, maxErrorScore: 5 });
    // First getSession — creates session #1
    const s1a = pool.getSession();
    check('1st getSession creates session, generates fingerprint', pool.getFpGenCount(), 1);
    const fp1 = s1a.fingerprint;
    // Subsequent getSession on same pool — reuses same session if possible
    // (only 1 session in pool, fully usable, so it gets reused)
    const s1b = pool.getSession();
    check('2nd getSession reuses session (no new fingerprint)', pool.getFpGenCount(), 1);
    check('reused session is same instance', s1a.id, s1b.id);
    check('reused session has SAME fingerprint object', s1b.fingerprint === fp1, true);
    check('reused session has SAME headers (per-session-lifetime invariant)',
        s1b.headers === fp1.headers, true);
}
{
    // Different session created → new fingerprint
    const pool = makeMockSessionPool({ maxPoolSize: 5, maxUsageCount: 1, maxErrorScore: 5 });
    const sa = pool.getSession();  // creates s1, usage=1
    // s1 now at maxUsageCount=1 → unusable
    const sb = pool.getSession();  // must create s2 → new fingerprint
    check('after maxUsage hit, new session created → 2 fingerprints generated', pool.getFpGenCount(), 2);
    check('different sessions have different fingerprint instances', sa.fingerprint !== sb.fingerprint, true);
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 4 — markBad / errorScore semantics: auto-retire at maxErrorScore
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== Test 4: errorScore semantics ===\n');
{
    const session = { errorScore: 0 };
    const maxErrorScore = 3;
    // Simulate markBad: errorScore++, retire if >= maxErrorScore
    const markBad = (s) => { s.errorScore++; return s.errorScore >= maxErrorScore; };
    check('1st markBad: errorScore=1, no retire', markBad(session), false);
    check('2nd markBad: errorScore=2, no retire', markBad(session), false);
    check('3rd markBad: errorScore=3, RETIRE (>=)', markBad(session), true);
}
{
    // markGood: errorScore decremented by 0.5, never below 0 (line 202)
    const session = { errorScore: 1.5 };
    const markGood = (s) => { s.errorScore = Math.max(0, s.errorScore - 0.5); };
    markGood(session); check('markGood: 1.5 → 1.0', session.errorScore, 1);
    markGood(session); check('markGood: 1.0 → 0.5', session.errorScore, 0.5);
    markGood(session); check('markGood: 0.5 → 0.0', session.errorScore, 0);
    markGood(session); check('markGood: 0.0 → 0.0 (floor at 0)', session.errorScore, 0);
}

// ─── SUMMARY ─────────────────────────────────────────────────────────────
console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

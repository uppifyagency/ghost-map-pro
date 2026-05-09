/**
 * D.1 audit — node smoke runner for message-router payload safety.
 *
 * Run: node tests/run-message-router-payload-safety-node.mjs
 *
 * The handleMessage switch in background/index.js had two cases that
 * accessed `payload.<field>` without a null check on payload itself:
 *
 *   case 'save_business_batch': return await handleBusinessBatch(payload.businesses);
 *   case 'import_url_batch':    return await handleUrlImport(payload.urls);
 *
 * If a caller sent `{ action: 'save_business_batch' }` (no payload), the
 * destructuring `const { action, payload } = message` made `payload`
 * undefined, then `payload.businesses` threw TypeError. The outer
 * try/catch wrap then returned a generic
 * "Cannot read properties of undefined (reading 'businesses')" error
 * — caller gets a confusing message instead of an actionable
 * "Missing businesses array" one.
 *
 * Fix: null-coalesce `const payload = message.payload || {}` at the
 * top of handleMessage so case-level `payload.X` evaluates to undefined
 * instead of throwing. Downstream handlers already validate via
 * `!arr || !Array.isArray()` guards (handleBusinessBatch:1175,
 * handleUrlImport:927) and emit clean error responses.
 *
 * No-regression rationale: zero `if (payload)` / `if (!payload)`
 * truthy checks exist in the file (grep verified), so the shift from
 * undefined to {} never flips a guard branch.
 *
 * This runner exercises the pattern at the call-site level: simulating
 * the destructuring + downstream call with PRE-fix and POST-fix code.
 *
 * LAST-SYNCED: 2026-05-09 with audit/D1-message-router-schema branch
 *              (background/index.js:447-456 + handler defs at :927, :1172).
 */

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

// ─── Mock downstream handlers (faithful to the validation guards) ─────────
async function handleBusinessBatch(businesses) {
    // FAITHFUL to background/index.js:1172-1198
    const results = { saved: 0, duplicates: 0, errors: 0 };
    if (!businesses || !Array.isArray(businesses)) return results;
    return { saved: businesses.length, duplicates: 0, errors: 0 };
}
async function handleUrlImport(urls) {
    // FAITHFUL to background/index.js:926-930
    if (!urls || !Array.isArray(urls) || urls.length === 0) {
        return { success: false, error: 'No URLs provided', saved: 0, duplicates: 0 };
    }
    return { success: true, saved: urls.length, duplicates: 0, errors: 0 };
}

// ─── PRE-FIX simulation: destructure payload directly ─────────────────────
async function dispatch_PRE_FIX(message) {
    const { action, payload } = message;
    try {
        switch (action) {
            case 'save_business_batch': return await handleBusinessBatch(payload.businesses);
            case 'import_url_batch':    return await handleUrlImport(payload.urls);
            default:                    return { error: 'Unknown action' };
        }
    } catch (error) {
        return { error: error.message, status: 'error', action };
    }
}

// ─── POST-FIX simulation: null-coalesce payload to {} ─────────────────────
async function dispatch_POST_FIX(message) {
    const { action } = message;
    const payload = message.payload || {};
    try {
        switch (action) {
            case 'save_business_batch': return await handleBusinessBatch(payload.businesses);
            case 'import_url_batch':    return await handleUrlImport(payload.urls);
            default:                    return { error: 'Unknown action' };
        }
    } catch (error) {
        return { error: error.message, status: 'error', action };
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST 1 — `save_business_batch` with malformed payload variants
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== save_business_batch payload-shape variants ===\n');

// (a) Missing payload entirely (caller forgot it)
const msgA = { action: 'save_business_batch' };
console.log('Input A: { action: "save_business_batch" } (no payload)');
check('PRE-FIX  errors out via outer try/catch with generic msg', await dispatch_PRE_FIX(msgA), {
    error: "Cannot read properties of undefined (reading 'businesses')",
    status: 'error',
    action: 'save_business_batch'
});
check('POST-FIX returns clean empty results (no throw)', await dispatch_POST_FIX(msgA), { saved: 0, duplicates: 0, errors: 0 });

// (b) payload is null
const msgB = { action: 'save_business_batch', payload: null };
console.log('\nInput B: { action: "save_business_batch", payload: null }');
check('PRE-FIX  same TypeError', await dispatch_PRE_FIX(msgB), {
    error: "Cannot read properties of null (reading 'businesses')",
    status: 'error',
    action: 'save_business_batch'
});
check('POST-FIX same clean empty results', await dispatch_POST_FIX(msgB), { saved: 0, duplicates: 0, errors: 0 });

// (c) payload present but businesses missing
const msgC = { action: 'save_business_batch', payload: { foo: 'bar' } };
console.log('\nInput C: { action: "save_business_batch", payload: { foo: "bar" } }');
check('PRE-FIX  graceful (handleBusinessBatch validates)', await dispatch_PRE_FIX(msgC), { saved: 0, duplicates: 0, errors: 0 });
check('POST-FIX same graceful', await dispatch_POST_FIX(msgC), { saved: 0, duplicates: 0, errors: 0 });

// (d) payload.businesses not an array
const msgD = { action: 'save_business_batch', payload: { businesses: 'not-an-array' } };
console.log('\nInput D: { action: "save_business_batch", payload: { businesses: "not-an-array" } }');
check('PRE-FIX  graceful via Array.isArray', await dispatch_PRE_FIX(msgD), { saved: 0, duplicates: 0, errors: 0 });
check('POST-FIX same graceful', await dispatch_POST_FIX(msgD), { saved: 0, duplicates: 0, errors: 0 });

// (e) Happy path — proper payload
const msgE = { action: 'save_business_batch', payload: { businesses: [{ id: 1 }, { id: 2 }] } };
console.log('\nInput E: { action: "save_business_batch", payload: { businesses: [...] } }');
check('PRE-FIX  saves correctly', await dispatch_PRE_FIX(msgE), { saved: 2, duplicates: 0, errors: 0 });
check('POST-FIX saves correctly (no behavior change)', await dispatch_POST_FIX(msgE), { saved: 2, duplicates: 0, errors: 0 });

// ═══════════════════════════════════════════════════════════════════════════
// TEST 2 — `import_url_batch` payload-shape variants
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== import_url_batch payload-shape variants ===\n');

// (a) Missing payload
const msgF = { action: 'import_url_batch' };
console.log('Input F: { action: "import_url_batch" } (no payload)');
check('PRE-FIX  TypeError caught', await dispatch_PRE_FIX(msgF), {
    error: "Cannot read properties of undefined (reading 'urls')",
    status: 'error',
    action: 'import_url_batch'
});
check('POST-FIX clean "No URLs provided" response', await dispatch_POST_FIX(msgF), {
    success: false, error: 'No URLs provided', saved: 0, duplicates: 0
});

// (b) Happy path
const msgG = { action: 'import_url_batch', payload: { urls: ['http://a.com', 'http://b.com'] } };
console.log('\nInput G: { action: "import_url_batch", payload: { urls: [...] } }');
check('PRE-FIX  imports correctly', await dispatch_PRE_FIX(msgG), { success: true, saved: 2, duplicates: 0, errors: 0 });
check('POST-FIX imports correctly (no behavior change)', await dispatch_POST_FIX(msgG), { success: true, saved: 2, duplicates: 0, errors: 0 });

// ═══════════════════════════════════════════════════════════════════════════
// TEST 3 — Sanity: meaningfulness (PRE/POST diverge for malformed input)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n=== meaningfulness sanity ===\n');
const preMissing = await dispatch_PRE_FIX(msgA);
const postMissing = await dispatch_POST_FIX(msgA);
const isPreError = preMissing.status === 'error';
const isPostClean = postMissing.saved === 0 && postMissing.duplicates === 0 && !postMissing.error;
check('PRE-FIX returns error response for malformed input', isPreError, true);
check('POST-FIX returns clean (non-error) response for malformed input', isPostClean, true);

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

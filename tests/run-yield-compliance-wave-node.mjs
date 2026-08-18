/**
 * Forensic #14-#19 (2026-06-11) — yield-loss / compliance wave.
 *
 * #14 Circuit breakers escalated a SINGLE transient failure to fully-open: a
 *     sub-threshold entry has openedAt=0, so `now - openedAt` was vacuously huge
 *     and always fired the half-open branch (consuming the trial budget on plain
 *     reads), then re-opened with failures=THRESHOLD. Fix: guard — half-open
 *     machinery applies ONLY to a circuit that actually opened.
 * #15 Cloudflare path double-counted (markBad ×2, recordCircuitFailure ×2 — the
 *     2nd with the DEFAULT band, degrading the 5min cooldown to 3min) and
 *     EMPTY_HTML double-markBad'd. Fix: single-accounting guard via a tagged
 *     error (`_fetchAccounted`).
 * #16 observer waited 12s but the detail-fetcher worst case is ~36.5s → slow-but-
 *     successful fetches dropped, URL stuck in _detailFetchAttempted forever. Fix:
 *     40s timeout + drop the attempted-marker on timeout so a retry can happen.
 * #17 R-STATE fallback injected only the watcher, not the detail-fetcher → no
 *     MAIN-world responder for gmp:detail:request. Fix: inject BOTH.
 * #18 area-search abandoned the un-tried batch tail silently while counting it
 *     completed. Fix: record the tail in failedSearches + a cellsNotSearched stat
 *     surfaced in the completion dialog.
 * #19 factoryReset returned 'success' while data could survive (clearAllBusinesses
 *     swallowed, deleteIndexedDB never reported failure). Fix: honest result +
 *     'partial' status + UI honors it.
 *
 * Run: node tests/run-yield-compliance-wave-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

// chrome stub (CircuitBreaker guards chrome usage; session set is debounced).
globalThis.chrome = globalThis.chrome || {
    storage: {
        session: { get: async () => ({}), set: async () => {} },
        onChanged: { addListener: () => {} }
    }
};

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
const codeOnly = s => s.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n');

// ─── #14 REAL: lib/CircuitBreaker.js — no escalation from sub-threshold ──────
console.log('\n━━━ #14 circuit breaker: a single transient failure must NOT open the circuit ━━━');
{
    const cb = await import('../lib/CircuitBreaker.js');
    const D = 'example-test-14.com';
    if (cb.reset) cb.reset();
    // 1 transient failure (threshold is 5).
    cb.recordFailure(D, 'DEFAULT');
    // Plain reads must return false AND must not consume/escalate.
    check('1 failure → isCircuitOpen false (read 1)', cb.isCircuitOpen(D), false);
    check('1 failure → isCircuitOpen false (read 2)', cb.isCircuitOpen(D), false);
    check('1 failure → isCircuitOpen false (read 3)', cb.isCircuitOpen(D), false);
    // Even at threshold-1 (4 failures) it must stay closed.
    cb.recordFailure(D, 'DEFAULT');
    cb.recordFailure(D, 'DEFAULT');
    cb.recordFailure(D, 'DEFAULT'); // now 4
    check('4 failures (threshold-1) → still closed', cb.isCircuitOpen(D), false);
    check('4 failures repeated reads → still closed (no escalation)', cb.isCircuitOpen(D), false);
    // Reaching threshold (5) genuinely opens it (within cooldown).
    cb.recordFailure(D, 'DEFAULT'); // now 5
    check('5 failures (threshold) → circuit OPEN', cb.isCircuitOpen(D), true);
    if (cb.reset) cb.reset();
}

// ─── #14 STATIC: both copies have the guard ──────────────────────────────────
console.log('\n━━━ #14 STATIC: guard present in both circuit-breaker copies ━━━');
const cbSrc = codeOnly(readFileSync(resolve(root, 'lib/CircuitBreaker.js'), 'utf8'));
const v2Src = readFileSync(resolve(root, 'background/email-scraper-v2.js'), 'utf8');
const v2Code = codeOnly(v2Src);
checkTrue('lib/CircuitBreaker guards sub-threshold/unopened before half-open logic',
    /!state\.openedAt\s*\|\|\s*\(state\.failures\s*\|\|\s*0\)\s*<\s*CIRCUIT_OPEN_THRESHOLD/.test(cbSrc));
checkTrue('email-scraper-v2 isCircuitOpen has the same guard',
    /!state\.openedAt\s*\|\|\s*\(state\.failures\s*\|\|\s*0\)\s*<\s*CIRCUIT_OPEN_THRESHOLD/.test(v2Code));

// ─── #15 STATIC: single-accounting guard ─────────────────────────────────────
console.log('\n━━━ #15 single-accounting: catch skips already-accounted errors ━━━');
checkTrue('_accountedFetchError helper exists (tags _fetchAccounted)',
    /_accountedFetchError\s*\(/.test(v2Code) && /_fetchAccounted\s*=\s*true/.test(v2Code));
checkTrue('catch guards the markBad/recordCircuitFailure/recordRequest triple on _fetchAccounted',
    /if\s*\(\s*!error\?\.\_fetchAccounted\s*\)/.test(v2Code));
checkTrue('Cloudflare path throws the accounted error (no raw throw)',
    /throw _accountedFetchError\('CLOUDFLARE_PROTECTED'\)/.test(v2Code));
checkTrue('hook-block path throws the accounted error',
    /throw _accountedFetchError\(postResult\.blockReason\)/.test(v2Code));
checkTrue('EMPTY_HTML path throws the accounted error',
    /throw _accountedFetchError\(`EMPTY_HTML/.test(v2Code));

// ─── #16 STATIC: timeout raised + retry on timeout ───────────────────────────
console.log('\n━━━ #16 detail-fetch timeout covers the fetcher worst case ━━━');
const obsSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');
const obsCode = codeOnly(obsSrc);
checkTrue('observer detail-fetch default timeout raised to 40000ms',
    /fetchDetailViaNetwork\(href,\s*\{\s*timeoutMs\s*=\s*40000/.test(obsCode));
checkTrue('observer no longer uses the old 12000ms detail-fetch default',
    !/fetchDetailViaNetwork\(href,\s*\{\s*timeoutMs\s*=\s*12000/.test(obsCode));
// M6 (2026-08-18) superseded the timeout-only marker drop with outcome
// classification + bounded retry: transient failures (timeout included) keep
// the card eligible; only a definitive outcome sets `marker.done`. The intent
// of #16 — "timeout ⇒ retry can happen" — is behaviorally covered by
// tests/run-m6-m7-m8-observer-enrichment-hardening-node.mjs (M6.3). Here we
// pin the superseding mechanism statically.
checkTrue('transient failures stay retryable via outcome classification (M6, supersedes the timeout-only drop)',
    /_isPermanentDetailFailure\s*\(/.test(obsCode)
    && /MAX_DETAIL_FETCH_ATTEMPTS/.test(obsCode));

// ─── #17 STATIC: fallback injects BOTH MAIN scripts ──────────────────────────
console.log('\n━━━ #17 R-STATE fallback injects watcher AND detail-fetcher ━━━');
checkTrue('shared _injectMainWorldScript helper exists',
    /_injectMainWorldScript\s*\(/.test(obsCode));
checkTrue('fallback injects the state watcher',
    /_injectMainWorldScript\('content\/gmb\/maps-state-watcher\.js'/.test(obsCode));
checkTrue('fallback ALSO injects the detail-fetcher (forensic #17)',
    /_injectMainWorldScript\('content\/gmb\/detail-fetcher\.js'/.test(obsCode));

// ─── #18 STATIC: abandoned batch tail recorded + surfaced ────────────────────
console.log('\n━━━ #18 area-search: never-visited cells are tracked & surfaced ━━━');
const asSrc = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
const asCode = codeOnly(asSrc);
checkTrue('CAPTCHA-abort break records the un-tried tail into failedSearches',
    /error:\s*'circuit_open_abandoned'/.test(asCode));
checkTrue('consecutive-failures break records the un-tried tail',
    /error:\s*'aborted_consecutive_failures'/.test(asCode));
checkTrue('failedSearches accumulate into a cellsNotSearched stat',
    /cellsNotSearched:\s*\(TURBO_STATE\.stats\.cellsNotSearched\s*\|\|\s*0\)\s*\+\s*failedSearches\.length/.test(asCode));
checkTrue('cellsNotSearched preserved through the DB-truth reconciliation',
    /cellsNotSearched:\s*TURBO_STATE\.stats\.cellsNotSearched\s*\|\|\s*0/.test(asCode));
const modalSrc = codeOnly(readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8'));
checkTrue('completion dialog surfaces cellsNotSearched',
    /cellsNotSearched\s*>\s*0/.test(modalSrc) && /celle non esplorate/.test(modalSrc));

// ─── #19 STATIC + LOGIC: honest factory reset ────────────────────────────────
console.log('\n━━━ #19 factoryReset reports honestly when data may survive ━━━');
const idxSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const idxCode = codeOnly(idxSrc);
checkTrue('deleteIndexedDB returns an honest result (ok/failed/blocked)',
    /resolve\(\{\s*ok,\s*deleted,\s*failed,\s*blocked,\s*timedOut/.test(idxCode));
checkTrue('onblocked now records a non-ok outcome (blocked.push)',
    /blocked\.push\(name\)/.test(idxCode));
checkTrue('factoryReset tracks clearedBusinesses outcome',
    /clearedBusinesses\s*=\s*true/.test(idxCode));
checkTrue('factoryReset computes dataCleared = clear OR delete',
    /dataCleared\s*=\s*clearedBusinesses\s*\|\|\s*dbDeleteResult\.ok/.test(idxCode));
checkTrue("factoryReset returns status 'partial' when data not confirmed cleared",
    /status:\s*'partial'/.test(idxCode));
const spSrc = codeOnly(readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8'));
checkTrue('UI captures the reset response (not ignored)',
    /const resetResponse\s*=\s*await sendMessageWithTimeout\(\{\s*action:\s*'factory_reset'/.test(spSrc));
checkTrue("UI honors the 'partial' status with a warning toast",
    /resetResponse\?\.status\s*===\s*'partial'/.test(spSrc));

// LOGIC: replicate deleteIndexedDB's finish() ok-semantics (pure).
console.log('\n━━━ #19 LOGIC: deleteIndexedDB ok-semantics ━━━');
function okOf({ failed = [], blocked = [], timedOut = false }) {
    return failed.length === 0 && blocked.length === 0 && !timedOut;
}
check('all deleted → ok', okOf({}), true);
check('one blocked → NOT ok (data may survive)', okOf({ blocked: ['GhostMapDB'] }), false);
check('one failed → NOT ok', okOf({ failed: ['GhostMapDB'] }), false);
check('timed out → NOT ok', okOf({ timedOut: true }), false);

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

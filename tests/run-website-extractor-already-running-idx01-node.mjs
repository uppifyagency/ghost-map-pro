/**
 * IDX-01 regression — extractMissingWebsites must be single-flight: a second
 * call while one is running (the UI retry after the 25s channel timeout)
 * returns {status:'already_running'} instead of spawning a second concurrent
 * worker pool over the same businesses.
 *
 * Exercises the REAL module (background/website-extractor.js) under a chrome
 * shim. call2 fires in the same tick as call1 — exactly the timeout-retry
 * race — so only a SYNCHRONOUS check-and-set can reject it. After call1
 * settles (it fails later on Node's missing IndexedDB, irrelevant to the
 * guard), call3 must NOT be rejected — proving the finally releases the lock.
 *
 * Run: node tests/run-website-extractor-already-running-idx01-node.mjs
 */
import { installMockChromeStorage } from '../lib/swState.js';

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

installMockChromeStorage();
globalThis.chrome.runtime = { id: 'test', sendMessage: async () => {} };
globalThis.chrome.tabs = { create: async () => ({ id: 1 }), remove: async () => {}, get: async () => ({}) };
globalThis.chrome.scripting = { executeScript: async () => [{ result: null }] };

const { extractMissingWebsites } = await import('../background/website-extractor.js');

console.log('\n=== IDX-01: same-tick double start (the timeout-retry race) ===');
const call1 = extractMissingWebsites();          // starts; sets the flag synchronously
const call2 = extractMissingWebsites();          // same tick — must be rejected

const res2 = await call2;
ok(`second call rejected with already_running (got ${JSON.stringify(res2?.status)})`,
    res2?.status === 'already_running');
ok('rejected call returns zeroed stats (additive shape)',
    res2?.processed === 0 && res2?.found === 0 && res2?.errors === 0);

// Let call1 settle (in Node it errors on missing IndexedDB — irrelevant here;
// what matters is that the finally released the lock either way).
const res1 = await call1.catch(e => ({ settled: 'rejected', message: e?.message }));
console.log(`  (call1 settled: ${JSON.stringify(res1?.status ?? res1?.settled ?? 'resolved')})`);

console.log('\n=== IDX-01: lock released after the run settles ===');
const call3 = extractMissingWebsites();
const sameTickStatus = await Promise.race([call3.then(r => r?.status), Promise.resolve('pending')]);
ok('third call is NOT rejected (finally released the single-flight lock)',
    sameTickStatus !== 'already_running');
await call3.catch(() => { /* same Node-environment failure as call1 — fine */ });

console.log('\n=== IDX-01 follow-through: sidepanel handles already_running (static) ===');
// Found by the adversarial double pass: the zeroed already_running stats fell
// into the success path and the user saw a false "Done! Found 0 websites".
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const spSrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ui/sidepanel.js'), 'utf8');
const alreadyIdx = spSrc.indexOf("response?.status === 'already_running'");
const successIdx = spSrc.indexOf('response && response.processed !== undefined');
ok('sidepanel branches on already_running', alreadyIdx !== -1);
ok('already_running checked BEFORE the success path (no false "Done! Found 0")',
    alreadyIdx !== -1 && successIdx !== -1 && alreadyIdx < successIdx);

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

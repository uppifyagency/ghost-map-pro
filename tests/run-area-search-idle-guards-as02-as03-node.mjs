/**
 * AS-02 + AS-03 regression — area-search idle-state hygiene.
 *
 * AS-02: pause/resume at idle must be rejected ({status:'idle'}) instead of
 *        mutating isPaused and firing a spurious progress broadcast whose
 *        percent was NaN ((current/0)*100 → serialized as null → "null%").
 * AS-03: the Nominatim fetch must not declare a custom User-Agent — it is a
 *        forbidden header that Chrome silently drops, so it only simulated
 *        Nominatim-policy compliance.
 *
 * Calls the REAL pauseTurbo/resumeTurbo/getTurboStatus exported from
 * background/area-search.js at genuine idle state (fresh import, nothing
 * running) — not a replica.
 *
 * Run: node tests/run-area-search-idle-guards-as02-as03-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { installMockChromeStorage } from '../lib/swState.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

// Chrome shim: mock storage + capture every runtime.sendMessage broadcast.
installMockChromeStorage();
const broadcasts = [];
globalThis.chrome.runtime = { id: 'test', sendMessage: async (msg) => { broadcasts.push(msg); } };
globalThis.chrome.tabs = { remove: async () => {} };
globalThis.chrome.windows = { remove: async () => {} };

const { pauseTurbo, resumeTurbo, getTurboStatus } = await import('../background/area-search.js');

console.log('\n=== AS-02: pause/resume rejected at idle (real functions) ===');
const st0 = getTurboStatus();
ok(`precondition: idle (isRunning=${st0.isRunning})`, st0.isRunning === false);

const pauseRes = pauseTurbo();
ok(`pauseTurbo() at idle → {status:'idle'} (got ${JSON.stringify(pauseRes)})`, pauseRes?.status === 'idle');
ok('pauseTurbo() at idle does NOT set isPaused', getTurboStatus().isPaused === false);

const resumeRes = resumeTurbo();
ok(`resumeTurbo() at idle → {status:'idle'}`, resumeRes?.status === 'idle');

const progressBroadcasts = broadcasts.filter(m => m?.action === 'area_search_progress');
ok('no spurious progress broadcast fired at idle', progressBroadcasts.length === 0);

console.log('\n=== AS-02: percent guard present in broadcastProgress (static) ===');
const src = readFileSync(join(ROOT, 'background/area-search.js'), 'utf8');
ok('percent guarded with total > 0', /percent = total > 0 \? Math\.round/.test(src));
ok('elapsed guarded with startTime null-check', /TURBO_STATE\.startTime \? Date\.now\(\) - TURBO_STATE\.startTime : 0/.test(src));

console.log('\n=== AS-03: no forbidden User-Agent header on the Nominatim fetch ===');
const nominatimIdx = src.indexOf('nominatim.openstreetmap.org');
ok('Nominatim call still present', nominatimIdx !== -1);
const fetchWindow = src.slice(nominatimIdx, nominatimIdx + 900);
ok("no 'User-Agent' header declared in the Nominatim fetch options", !fetchWindow.includes("'User-Agent'"));
ok('Accept-Language header retained', fetchWindow.includes("'Accept-Language'"));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

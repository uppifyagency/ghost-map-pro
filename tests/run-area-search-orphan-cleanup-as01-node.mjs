/**
 * AS-01 regression — orphan popup windows must be swept at EVERY lifecycle
 * boundary (eviction respawn, natural finish, user stop), not only on Stop.
 *
 * Pre-fix: after SW eviction mid-batch, the respawned loop redid the batch
 * creating NEW popups while the interrupted batch's windows lingered; and
 * finishTurbo() never closed leftovers before resetTurboState() wiped
 * openTabs — losing the window IDs forever (orphans unclosable even by Stop).
 *
 * This test exercises the REAL `_closeOrphanWindows` exported from
 * background/area-search.js (no inline replica — see the JQ-01 double-pass
 * lesson: replicas validate themselves, not the product). Chrome is shimmed
 * with the shared mock storage + windows/tabs recorders.
 *
 * Run: node tests/run-area-search-orphan-cleanup-as01-node.mjs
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

// ─── Chrome shim: shared mock session storage + window/tab recorders ─────────
installMockChromeStorage();
const removedWindows = [];
const removedTabs = [];
globalThis.chrome.windows = { remove: async (id) => { removedWindows.push(id); } };
globalThis.chrome.tabs = { remove: async (id) => { removedTabs.push(id); } };
globalThis.chrome.runtime = globalThis.chrome.runtime || { id: 'test', sendMessage: async () => {} };

// Seed the B3-3 ledger BEFORE import: two windows from THIS session, one from
// a stale session (must NOT be closed — cross-session filter).
const MARKER_KEY = 'area_search.session_marker';
const LEDGER_KEY = 'area_search.tracked_windows';
await globalThis.chrome.storage.session.set({
    [MARKER_KEY]: 'test-marker-as01',
    [LEDGER_KEY]: { '101': 'test-marker-as01', '202': 'test-marker-as01', '303': 'stale-other-session' },
});

const mod = await import('../background/area-search.js');

console.log('\n=== AS-01: real _closeOrphanWindows sweeps the marker ledger ===');
ok('_closeOrphanWindows is exported (testable real helper)', typeof mod._closeOrphanWindows === 'function');

await mod._closeOrphanWindows('AS01-TEST');

ok(`closes this-session window 101 (closed: ${JSON.stringify(removedWindows)})`, removedWindows.includes(101));
ok('closes this-session window 202', removedWindows.includes(202));
ok('does NOT close stale-session window 303 (cross-session filter)', !removedWindows.includes(303));

const after = await globalThis.chrome.storage.session.get(LEDGER_KEY);
ok('ledger wiped after sweep', !(LEDGER_KEY in after));

console.log('\n=== AS-01: idempotent — second sweep is a no-op ===');
const countAfterFirst = removedWindows.length;
await mod._closeOrphanWindows('AS01-TEST-2');
ok('no additional window closes on second sweep', removedWindows.length === countAfterFirst);

// ─── Static wiring: the sweep runs at ALL THREE lifecycle boundaries ─────────
console.log('\n=== AS-01: sweep wired at every lifecycle boundary ===');
const src = readFileSync(join(ROOT, 'background/area-search.js'), 'utf8');

// (1) eviction respawn: sweep BEFORE runTurboV3 relaunch
const respawnIdx = src.indexOf("_closeOrphanWindows('TURBO_STATE respawn')");
const respawnRunIdx = src.indexOf('runTurboV3()', respawnIdx);
ok('respawn path sweeps orphans', respawnIdx !== -1);
ok('respawn sweep happens BEFORE runTurboV3 relaunch', respawnIdx !== -1 && respawnRunIdx !== -1 && respawnRunIdx > respawnIdx);

// (2) natural finish: sweep BEFORE resetTurboState wipes openTabs
const finalizeIdx = src.indexOf("_closeOrphanWindows('TURBO finalize')");
const finalizeResetIdx = src.indexOf('resetTurboState()', finalizeIdx);
ok('finishTurbo sweeps orphans', finalizeIdx !== -1);
ok('finishTurbo sweep happens BEFORE resetTurboState', finalizeIdx !== -1 && finalizeResetIdx !== -1 && finalizeResetIdx > finalizeIdx);

// (3) user stop: refactored to the same shared helper (no divergent copy)
ok("stopTurbo uses the shared sweep helper", src.includes("_closeOrphanWindows('BGW-H3')"));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

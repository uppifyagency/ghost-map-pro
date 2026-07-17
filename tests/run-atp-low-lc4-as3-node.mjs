/**
 * ATP LOW cluster L-C4 — AS-3 (area-search tab/window tracking drift).
 * Run: node tests/run-atp-low-lc4-as3-node.mjs
 *
 * AS-3 — background/area-search.js cleanupTabs (~:1260-1274) has two tracker
 *   bugs:
 *     (1) on a REAL chrome.windows.remove FAILURE it still calls
 *         `_untrackWindow(windowId)` ("best-effort untrack even on close
 *         failure") — if the window is actually still open, removing it from
 *         the marker ledger means `_closeOrphanWindows` can no longer sweep it
 *         → permanent orphan popup.
 *     (2) it NEVER prunes `TURBO_STATE.openTabs` (tab ids added at creation,
 *         :1162, are never removed here) → the in-memory Set and the ledger
 *         drift apart.
 *   CONTRACT: a shared `_forgetWindow(windowId, tabId)` updates BOTH trackers,
 *   and is called ONLY on a CONFIRMED close (the .then branch). On failure
 *   neither tracker is touched, so the next lifecycle-boundary sweep retries
 *   and wipes the ledger.
 *
 * LAST-SYNCED: 2026-07-17 with background/area-search.js cleanupTabs
 *   (~:1252-1297), _untrackWindow (:607), openTabs add (:1162),
 *   _closeOrphanWindows (:3528).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { installMockChromeStorage } from '../lib/swState.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const failures = [];
const ok = (label, cond, detail = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; failures.push(label + (detail ? ` — ${detail}` : '')); console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
};

const LEDGER_KEY = 'area_search.tracked_windows';
const MARKER_KEY = 'area_search.session_marker';

// ─── Chrome shim: mock storage + controllable window/tab removers ───────────
installMockChromeStorage();
const failWindowIds = new Set();
const removedWindows = [];
globalThis.chrome.windows = {
    remove: async (id) => {
        if (failWindowIds.has(id)) throw new Error(`cannot close window ${id}`);
        removedWindows.push(id);
    },
};
globalThis.chrome.tabs = { remove: async () => { } };
globalThis.chrome.runtime = globalThis.chrome.runtime || { id: 'test', sendMessage: async () => { } };
globalThis.chrome.scripting = globalThis.chrome.scripting || { executeScript: async () => [] };

const mod = await import('../background/area-search.js');

console.log('\nAS-3 — cleanupTabs updates trackers only on confirmed close');

ok('as3-guard cleanupTabs exported (testable)', typeof mod.cleanupTabs === 'function');
ok('as3-guard _forgetWindow exported', typeof mod._forgetWindow === 'function');

const getLedger = async () => (await globalThis.chrome.storage.session.get(LEDGER_KEY))[LEDGER_KEY] || {};

if (typeof mod.cleanupTabs === 'function') {
    // Seed the ledger: window 501 (will close OK) + window 502 (close will FAIL).
    await globalThis.chrome.storage.session.set({
        [MARKER_KEY]: 'm-as3',
        [LEDGER_KEY]: { '501': 'm-as3', '502': 'm-as3' },
    });

    // Case A — CONFIRMED close: ledger entry 501 must be untracked.
    await mod.cleanupTabs([{ tab: { id: 9001 }, windowId: 501 }]);
    let led = await getLedger();
    ok('as3a confirmed close untracks the ledger entry', !('501' in led),
        `ledger=${JSON.stringify(led)}`);
    ok('as3-guard confirmed close actually removed the window', removedWindows.includes(501));

    // Case B — REAL close FAILURE: ledger entry 502 must be RETAINED so
    // _closeOrphanWindows can still sweep the orphan (pre-fix untracked it).
    failWindowIds.add(502);
    await mod.cleanupTabs([{ tab: { id: 9002 }, windowId: 502 }]);
    led = await getLedger();
    ok('as3b failed close KEEPS the ledger entry (orphan stays sweepable)', '502' in led,
        `ledger=${JSON.stringify(led)}`);
} else {
    for (const lbl of ['as3a', 'as3b']) ok(`${lbl} (blocked: cleanupTabs not exported)`, false);
}

// ─── Structural: the wiring the behavioural test can't fully observe ────────
{
    const src = readFileSync(join(ROOT, 'background/area-search.js'), 'utf8');

    // _forgetWindow updates BOTH trackers: openTabs Set + the ledger.
    const fwIdx = src.indexOf('function _forgetWindow');
    ok('as3c _forgetWindow defined', fwIdx !== -1);
    const fw = fwIdx === -1 ? '' : src.slice(fwIdx, fwIdx + 600);
    ok('as3d _forgetWindow prunes openTabs (the previously-unpruned tracker)',
        /openTabs\.delete\(/.test(fw), fw.replace(/\s+/g, ' ').slice(0, 200));
    ok('as3e _forgetWindow untracks the ledger', /_untrackWindow\(/.test(fw));

    // cleanupTabs: the window branch must forget on .then (confirmed close) and
    // must NOT untrack in the .catch (the AS-3 orphan bug).
    const ctIdx = src.indexOf('async function cleanupTabs');
    const ct = src.slice(ctIdx, src.indexOf('\n}', src.indexOf('cleanupPromises')) + 2);
    ok('as3f confirmed-close path forgets the window', /\.then\(\s*\(\)\s*=>\s*_forgetWindow\(/.test(ct),
        ct.replace(/\s+/g, ' ').slice(0, 400));
    // The window branch's catch must no longer untrack (pre-fix: _untrackWindow in catch).
    const winBranch = ct.slice(ct.indexOf('chrome.windows.remove('), ct.indexOf('} else {'));
    const catchBody = winBranch.slice(winBranch.indexOf('.catch('));
    ok('as3g close-failure catch does NOT untrack/forget the still-open window',
        !/_untrackWindow\(|_forgetWindow\(/.test(catchBody),
        catchBody.replace(/\s+/g, ' ').slice(0, 260));
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) { console.log('\nFailures:'); failures.forEach(f => console.log('  - ' + f)); }
process.exit(failed > 0 ? 1 : 0);

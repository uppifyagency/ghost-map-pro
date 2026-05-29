/**
 * B5-3 audit — pure-logic + static-source test runner for the popup
 * window pattern (TabScraperFallback.createTab + website-extractor
 * extractWebsiteFromGMB).
 *
 * Run: node tests/run-popup-window-pattern-node.mjs
 *
 * Scope:
 *   • Static source check (TabScraperFallback.js): createTab uses
 *     chrome.windows.create with type:'popup' + focused:false (NOT
 *     chrome.tabs.create). Pre-fix: tabs in user's main window.
 *   • Static source check (website-extractor.js): extractWebsiteFromGMB
 *     uses the same popup-window pattern.
 *
 *   2026-05-29 CORRECTION: this runner previously asserted state:'minimized'.
 *   That was OBSOLETE — 2026-05-15 FIX #3 deliberately removed state:'minimized'
 *   because Chrome throttles JS in minimized windows, so scripting.executeScript
 *   never resolves (broken scraper). The unobtrusive behavior is now achieved by
 *   focused:false on a small normal-state popup. Asserting state:'minimized' would
 *   pressure a regression that re-breaks extraction, so we assert focused:false.
 *   • Static source check (TabScraperFallback.js): activeTabWindows Map
 *     exists, populated in createTab, drained in cleanupTab.
 *   • Static source check: cleanupTab fast path uses chrome.windows.remove
 *     when windowId is known, fallback path uses chrome.tabs.get +
 *     chrome.windows.get type='popup' verification before windows.remove
 *     (CRITICAL safety: prevents accidentally closing user's main window).
 *   • Static source check: forceCleanupAllTabs clears activeTabWindows.
 *   • Pure logic: cleanupTab fast path closes window, NOT tab.
 *   • Pure logic: cleanupTab fallback rejects non-popup windows (safety).
 *   • Pure logic: forceCleanupAllTabs is idempotent across calls.
 *
 * NOT in scope:
 *   • Importing TabScraperFallback.js / website-extractor.js directly
 *     (they depend on chrome.* and shared singletons). We replicate the
 *     cleanup semantics inline so the test runs under bare Node.
 *
 * LAST-SYNCED: 2026-05-29 with background/TabScraperFallback.js (createTab
 *   line ~839, cleanupTab, forceCleanupAllTabs) and
 *   background/website-extractor.js (extractWebsiteFromGMB line ~404). The
 *   state:'minimized' assertions were replaced with focused:false (FIX #3).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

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
function checkFalse(label, condition, hint = '') {
    checkTrue(label, !condition, hint);
}

// ─── STATIC SOURCE CHECKS: TabScraperFallback.js ─────────────────────────
console.log('\n━━━ Static source: background/TabScraperFallback.js ━━━');
const tabScraperSrc = readFileSync(
    resolve(root, 'background/TabScraperFallback.js'),
    'utf8'
);

// Extract createTab function body for focused checks
const createTabMatch = tabScraperSrc.match(/async function createTab\([^)]*\)\s*\{([\s\S]*?)\n\}/);
const createTabBody = createTabMatch ? createTabMatch[1] : '';
checkTrue('createTab function exists', createTabBody.length > 0);

// (1) createTab uses chrome.windows.create not chrome.tabs.create
checkTrue('createTab uses chrome.windows.create',
    /chrome\.windows\.create\s*\(/.test(createTabBody));
checkFalse('createTab does NOT use chrome.tabs.create (legacy pattern removed)',
    /chrome\.tabs\.create\s*\(/.test(createTabBody),
    'pre-fix used chrome.tabs.create({active:false}) — must be removed');

// (2) Popup window options present.
// NOTE (2026-05-29): assert focused:false, NOT state:'minimized' — minimized
// throttles JS and breaks scripting.executeScript (2026-05-15 FIX #3).
checkTrue("createTab passes type: 'popup'",
    /type:\s*['"]popup['"]/.test(createTabBody));
checkTrue("createTab passes focused: false (unobtrusive, no JS throttling)",
    /focused:\s*false/.test(createTabBody));

// (3) Inner-tab extraction + windowId stash
checkTrue('createTab reads inner tab via popupWindow.tabs?.[0]',
    /popupWindow\.tabs\?\.\[0\]/.test(createTabBody));
checkTrue('createTab stashes _windowId on returned tab',
    /innerTab\._windowId\s*=\s*popupWindow\.id/.test(createTabBody));
checkTrue('createTab cleans up orphan popup if no inner tab id',
    /if\s*\(!innerTab\?\.id\)[\s\S]*?chrome\.windows\.remove\(popupWindow\.id\)/.test(createTabBody),
    'no-tab-id case must close orphan popup');

// (4) activeTabWindows Map exists
checkTrue('activeTabWindows Map declared at module level',
    /const\s+activeTabWindows\s*=\s*new\s+Map\(\)/.test(tabScraperSrc));
checkTrue('createTab populates activeTabWindows.set(tabId, windowId)',
    /activeTabWindows\.set\(\s*innerTab\.id\s*,\s*popupWindow\.id\s*\)/.test(createTabBody));

// (5) cleanupTab semantics
const cleanupTabMatch = tabScraperSrc.match(/async function cleanupTab\([^)]*\)\s*\{([\s\S]*?)\n\}\n/);
const cleanupTabBody = cleanupTabMatch ? cleanupTabMatch[1] : '';
checkTrue('cleanupTab function exists', cleanupTabBody.length > 0);

checkTrue('cleanupTab reads windowId from activeTabWindows.get(tabId)',
    /activeTabWindows\.get\(tabId\)/.test(cleanupTabBody));
checkTrue('cleanupTab drains the map entry (delete)',
    /activeTabWindows\.delete\(tabId\)/.test(cleanupTabBody));
checkTrue('cleanupTab fast path uses chrome.windows.remove(windowId)',
    /chrome\.windows\.remove\(windowId\)/.test(cleanupTabBody));

// (6) Fallback safety — windows.get type='popup' check before remove
checkTrue('cleanupTab fallback verifies window type before remove',
    /chrome\.windows\.get\(/.test(cleanupTabBody) &&
    /type\s*===\s*['"]popup['"]/.test(cleanupTabBody),
    'CRITICAL: must check type === "popup" before windows.remove to avoid closing user main window');

// (7) forceCleanupAllTabs clears the map
const forceCleanupMatch = tabScraperSrc.match(/export async function forceCleanupAllTabs\(\)[\s\S]*?\n\}\n/);
const forceCleanupBody = forceCleanupMatch ? forceCleanupMatch[0] : '';
checkTrue('forceCleanupAllTabs exists', forceCleanupBody.length > 0);
checkTrue('forceCleanupAllTabs calls activeTabWindows.clear()',
    /activeTabWindows\.clear\(\)/.test(forceCleanupBody));

// ─── STATIC SOURCE CHECKS: website-extractor.js ──────────────────────────
console.log('\n━━━ Static source: background/website-extractor.js ━━━');
const websiteSrc = readFileSync(
    resolve(root, 'background/website-extractor.js'),
    'utf8'
);

const extractMatch = websiteSrc.match(/async function extractWebsiteFromGMB\([^)]*\)\s*\{([\s\S]*?)\n\}\n/);
const extractBody = extractMatch ? extractMatch[1] : '';
checkTrue('extractWebsiteFromGMB function exists', extractBody.length > 0);

checkTrue('extractWebsiteFromGMB uses chrome.windows.create',
    /chrome\.windows\.create\s*\(/.test(extractBody));
checkFalse('extractWebsiteFromGMB does NOT use chrome.tabs.create',
    /chrome\.tabs\.create\s*\(/.test(extractBody));
checkTrue("extractWebsiteFromGMB passes type: 'popup'",
    /type:\s*['"]popup['"]/.test(extractBody));
checkTrue("extractWebsiteFromGMB passes focused: false (not minimized — FIX #3)",
    /focused:\s*false/.test(extractBody));
checkTrue('extractWebsiteFromGMB extracts tabId from popupWindow.tabs?.[0]?.id',
    /popupWindow\.tabs\?\.\[0\]\?\.id/.test(extractBody));
checkTrue('extractWebsiteFromGMB cleanup uses chrome.windows.remove(windowId)',
    /chrome\.windows\.remove\(windowId\)/.test(extractBody));

// ─── PURE LOGIC: simulated cleanupTab semantics ──────────────────────────
console.log('\n━━━ Pure logic: cleanupTab dispatch semantics ━━━');

function makeFakeChromeApi() {
    /** @type {{tabRemoves:number[], windowRemoves:number[], tabsGet:(id:number)=>any, windowsGet:(id:number)=>any}} */
    const calls = { tabRemoves: [], windowRemoves: [], tabsGet: () => null, windowsGet: () => null };
    const api = {
        tabs: {
            get: async (id) => calls.tabsGet(id),
            remove: async (id) => { calls.tabRemoves.push(id); }
        },
        windows: {
            get: async (id) => calls.windowsGet(id),
            remove: async (id) => { calls.windowRemoves.push(id); }
        }
    };
    return { api, calls };
}

// Mirror of cleanupTab from background/TabScraperFallback.js
async function fakeCleanupTab(tabId, activeTabs, activeTabWindows, chromeApi, logs = []) {
    activeTabs.delete(tabId);
    const windowId = activeTabWindows.get(tabId);
    activeTabWindows.delete(tabId);

    if (windowId !== undefined) {
        await chromeApi.windows.remove(windowId).catch(() => { });
        return;
    }

    logs.push(`warn:fallback:${tabId}`);
    const tab = await chromeApi.tabs.get(tabId).catch(() => null);
    if (!tab) return;

    if (typeof tab.windowId === 'number') {
        const win = await chromeApi.windows.get(tab.windowId).catch(() => null);
        if (win && win.type === 'popup') {
            await chromeApi.windows.remove(tab.windowId).catch(() => { });
            return;
        }
    }
    await chromeApi.tabs.remove(tabId).catch(() => { });
}

// Test 1: fast path — windowId in map → close window
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map([[42, 100]]);
    const { api, calls } = makeFakeChromeApi();
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api);
    check('fast path: window 100 removed', calls.windowRemoves, [100]);
    check('fast path: no tab-level remove', calls.tabRemoves, []);
    checkFalse('fast path: tab id removed from set', activeTabs.has(42));
    checkFalse('fast path: tab id removed from map', activeTabWindows.has(42));
}

// Test 2: fallback recovery — Map empty, tab.windowId is popup → close popup window
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map(); // empty: simulates SW eviction
    const { api, calls } = makeFakeChromeApi();
    calls.tabsGet = (id) => id === 42 ? { id: 42, windowId: 200 } : null;
    calls.windowsGet = (id) => id === 200 ? { id: 200, type: 'popup' } : null;
    const logs = [];
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api, logs);
    check('fallback recovery: window 200 removed (verified popup)', calls.windowRemoves, [200]);
    check('fallback recovery: no tab-level remove', calls.tabRemoves, []);
    checkTrue('fallback path warned',
        logs.some(l => l.startsWith('warn:fallback:')));
}

// Test 3: SAFETY — fallback path with NON-popup window does NOT close window
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map();
    const { api, calls } = makeFakeChromeApi();
    calls.tabsGet = () => ({ id: 42, windowId: 1 });
    calls.windowsGet = () => ({ id: 1, type: 'normal' }); // ⚠ user's main window!
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api);
    check('SAFETY: NON-popup window NOT removed', calls.windowRemoves, []);
    check('SAFETY: tab removed (only)', calls.tabRemoves, [42]);
}

// Test 4: fallback with already-closed tab → no-op
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map();
    const { api, calls } = makeFakeChromeApi();
    calls.tabsGet = () => null; // tab already gone
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api);
    check('already-closed tab: no window removes', calls.windowRemoves, []);
    check('already-closed tab: no tab removes', calls.tabRemoves, []);
}

// Test 5: fallback with un-resolvable window → tab-only fallback
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map();
    const { api, calls } = makeFakeChromeApi();
    calls.tabsGet = () => ({ id: 42, windowId: 999 });
    calls.windowsGet = () => null; // window gone (race)
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api);
    check('window unresolvable: no window removes', calls.windowRemoves, []);
    check('window unresolvable: tab removed', calls.tabRemoves, [42]);
}

// Test 6: idempotent double cleanup
{
    const activeTabs = new Set([42]);
    const activeTabWindows = new Map([[42, 100]]);
    const { api, calls } = makeFakeChromeApi();
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api);
    await fakeCleanupTab(42, activeTabs, activeTabWindows, api); // second call
    check('idempotent: window removed once', calls.windowRemoves, [100]);
    check('idempotent: no tab removes', calls.tabRemoves, []);
}

// ─── PURE LOGIC: forceCleanupAllTabs idempotency ──────────────────────────
console.log('\n━━━ Pure logic: forceCleanupAllTabs idempotency ━━━');

async function fakeForceCleanupAllTabs(activeTabs, activeTabWindows, chromeApi) {
    const tabIds = [...activeTabs];
    const promises = tabIds.map(tabId =>
        fakeCleanupTab(tabId, activeTabs, activeTabWindows, chromeApi));
    await Promise.allSettled(promises);
    activeTabs.clear();
    activeTabWindows.clear();
}

// Test 7: bulk cleanup
{
    const activeTabs = new Set([1, 2, 3]);
    const activeTabWindows = new Map([[1, 10], [2, 20], [3, 30]]);
    const { api, calls } = makeFakeChromeApi();
    await fakeForceCleanupAllTabs(activeTabs, activeTabWindows, api);
    check('bulk: all 3 windows removed', calls.windowRemoves.sort(), [10, 20, 30]);
    check('bulk: activeTabs empty', activeTabs.size, 0);
    check('bulk: activeTabWindows empty', activeTabWindows.size, 0);
}

// Test 8: idempotent force cleanup
{
    const activeTabs = new Set([1, 2]);
    const activeTabWindows = new Map([[1, 10], [2, 20]]);
    const { api, calls } = makeFakeChromeApi();
    await fakeForceCleanupAllTabs(activeTabs, activeTabWindows, api);
    await fakeForceCleanupAllTabs(activeTabs, activeTabWindows, api); // second call
    check('idempotent force: each window removed exactly once', calls.windowRemoves.sort(), [10, 20]);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

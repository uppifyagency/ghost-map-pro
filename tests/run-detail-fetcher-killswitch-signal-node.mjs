/**
 * B2-4 audit — detail-fetcher kill-switch end-to-end UI signal wiring.
 *
 * Run: node tests/run-detail-fetcher-killswitch-signal-node.mjs
 *
 * Pre-fix: detail-fetcher.js (MAIN world) trips kill switch silently after
 * 3 consecutive failures. Subsequent fetchPlaceDetail returns
 * `error: 'kill_switch_tripped'` immediately. Sidepanel shows "scraping in
 * progress" while ALL enrichment after the trip fails silently.
 *
 * Fix flow (3 hops):
 *   1. detail-fetcher.js (MAIN world): postMessage 'gmp:detail:kill-switch'
 *      with {tripped, consecutiveFails, timestamp} when trip OR reset.
 *   2. observer.js (ISOLATED world): receives postMessage, forwards via
 *      chrome.runtime.sendMessage({action:'detail_fetcher_kill_switch', payload}).
 *   3. sidepanel.js: case 'detail_fetcher_kill_switch' → toast + Activity
 *      Feed entry (red on tripped, green on reset).
 *      background/index.js: case 'detail_fetcher_kill_switch' → log + ok.
 *
 * Scope:
 *   • Static: detail-fetcher.js KILL_SWITCH_CHANNEL constant + postMessage
 *     on trip and reset.
 *   • Static: observer.js handles 'gmp:detail:kill-switch' BEFORE the
 *     'gmp:state-map' early-return (otherwise silently dropped).
 *   • Static: observer.js forwards via chrome.runtime.sendMessage with
 *     action 'detail_fetcher_kill_switch'.
 *   • Static: background/index.js has case 'detail_fetcher_kill_switch'
 *     (avoids "Unknown action" warn).
 *   • Static: sidepanel.js has case 'detail_fetcher_kill_switch' calling
 *     showToast + addActivity, branched on tripped.
 *   • Pure logic: simulated 3-fail trip cycle emits postMessage.
 *   • Pure logic: simulated reset emits postMessage with tripped:false.
 *   • Pure logic: observer-side dispatch translates postMessage → runtime
 *     message with correct payload shape.
 *
 * NOT in scope:
 *   • Importing detail-fetcher.js / observer.js / sidepanel.js (depend on
 *     window/DOM/chrome.* APIs). We replicate the trip semantics inline.
 *
 * LAST-SYNCED: 2026-05-10 with content/gmb/detail-fetcher.js (KILL_SWITCH_CHANNEL
 *   ~line 73, trip ~line 363, reset ~line 481), content/gmb/observer.js
 *   (kill-switch forward ~line 197), background/index.js (case ~line 898),
 *   ui/sidepanel.js (case ~line 1726).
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

// ─── STATIC: content/gmb/detail-fetcher.js ────────────────────────────────
console.log('\n━━━ Static: content/gmb/detail-fetcher.js ━━━');
const detailSrc = readFileSync(resolve(root, 'content/gmb/detail-fetcher.js'), 'utf8');

checkTrue('KILL_SWITCH_CHANNEL constant defined',
    /const\s+KILL_SWITCH_CHANNEL\s*=\s*['"]gmp:detail:kill-switch['"]/.test(detailSrc));

// Trip path: postMessage with tripped:true after killSwitchTripped = true
const tripSection = detailSrc.match(
    /killSwitchTripped\s*=\s*true[\s\S]*?\n        \}/
);
checkTrue('trip section extracted', !!tripSection);
if (tripSection) {
    const sec = tripSection[0];
    checkTrue('trip emits window.postMessage', /window\.postMessage\(/.test(sec));
    checkTrue('trip uses KILL_SWITCH_CHANNEL', /KILL_SWITCH_CHANNEL/.test(sec));
    checkTrue('trip postMessage has tripped: true', /tripped:\s*true/.test(sec));
    checkTrue('trip postMessage includes consecutiveFails', /consecutiveFails/.test(sec));
}

// Reset path: postMessage with tripped:false in __ghostMapDetailFetcherReset
const resetSection = detailSrc.match(
    /__ghostMapDetailFetcherReset[\s\S]*?\}\;/
);
checkTrue('reset function extracted', !!resetSection);
if (resetSection) {
    const sec = resetSection[0];
    checkTrue('reset emits window.postMessage', /window\.postMessage\(/.test(sec));
    checkTrue('reset uses KILL_SWITCH_CHANNEL', /KILL_SWITCH_CHANNEL/.test(sec));
    checkTrue('reset postMessage has tripped: false', /tripped:\s*false/.test(sec));
}

// ─── STATIC: content/gmb/observer.js ──────────────────────────────────────
console.log('\n━━━ Static: content/gmb/observer.js ━━━');
const obsSrc = readFileSync(resolve(root, 'content/gmb/observer.js'), 'utf8');

// CRITICAL: kill-switch case must be BEFORE the gmp:state-map early-return
const killSwitchIdx = obsSrc.indexOf("data.type === 'gmp:detail:kill-switch'");
const stateMapEarlyReturnIdx = obsSrc.indexOf("data.type !== 'gmp:state-map'");
checkTrue('kill-switch handler exists', killSwitchIdx > 0);
checkTrue('state-map early-return exists', stateMapEarlyReturnIdx > 0);
checkTrue('kill-switch handler is BEFORE state-map early-return',
    killSwitchIdx > 0 && killSwitchIdx < stateMapEarlyReturnIdx,
    'CRITICAL: otherwise silently dropped by early return');

// Forwards via chrome.runtime.sendMessage with correct action
const obsKillSwitchBlock = obsSrc.match(
    /data\.type === 'gmp:detail:kill-switch'[\s\S]*?return;\s*\n            \}/
);
checkTrue('observer kill-switch block extracted', !!obsKillSwitchBlock);
if (obsKillSwitchBlock) {
    const blk = obsKillSwitchBlock[0];
    checkTrue('forwards via chrome.runtime.sendMessage',
        /chrome\.runtime\.sendMessage\(/.test(blk));
    checkTrue("action: 'detail_fetcher_kill_switch'",
        /action:\s*['"]detail_fetcher_kill_switch['"]/.test(blk));
    checkTrue('payload includes tripped',
        /tripped:\s*!!data\.tripped/.test(blk));
    checkTrue('payload includes consecutiveFails',
        /consecutiveFails/.test(blk));
    checkTrue('catches sendMessage rejection (sidepanel/SW closed)',
        /\.catch\(\(\)\s*=>\s*\{/.test(blk));
}

// ─── STATIC: background/index.js ──────────────────────────────────────────
console.log('\n━━━ Static: background/index.js ━━━');
const bgSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');

checkTrue('SW handleMessage has case detail_fetcher_kill_switch',
    /case\s+['"]detail_fetcher_kill_switch['"]/.test(bgSrc));

const bgKillSwitchCase = bgSrc.match(
    /case\s+['"]detail_fetcher_kill_switch['"][\s\S]*?return\s+\{[^}]*\};/
);
checkTrue('SW case body extracted', !!bgKillSwitchCase);
if (bgKillSwitchCase) {
    const blk = bgKillSwitchCase[0];
    checkTrue('SW logs warn on tripped',
        /logger\.warn/.test(blk));
    checkTrue('SW logs info on reset',
        /logger\.info/.test(blk));
    checkTrue('SW returns ok status (avoids "Unknown action" warn)',
        /ok:\s*true/.test(blk));
}

// ─── STATIC: ui/sidepanel.js ──────────────────────────────────────────────
console.log('\n━━━ Static: ui/sidepanel.js ━━━');
const sidepanelSrc = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');

checkTrue('sidepanel handler has case detail_fetcher_kill_switch',
    /case\s+['"]detail_fetcher_kill_switch['"]/.test(sidepanelSrc));

const sidepanelCase = sidepanelSrc.match(
    /case\s+['"]detail_fetcher_kill_switch['"][\s\S]*?break;/
);
checkTrue('sidepanel case body extracted', !!sidepanelCase);
if (sidepanelCase) {
    const blk = sidepanelCase[0];
    checkTrue('sidepanel calls showToast', /showToast\(/.test(blk));
    checkTrue('sidepanel calls addActivity', /addActivity\(/.test(blk));
    checkTrue('sidepanel branches on payload.tripped',
        /tripped/.test(blk));
    checkTrue("sidepanel uses status:'error' on tripped",
        /status:\s*['"]error['"]/.test(blk));
    checkTrue("sidepanel uses status:'success' on reset",
        /status:\s*['"]success['"]/.test(blk));
}

// ─── PURE LOGIC: simulated trip cycle emits postMessage ───────────────────
console.log('\n━━━ Pure logic: trip cycle ━━━');

// Replicate detail-fetcher fail-counting + trip semantics
function makeFakeDetailFetcher(killSwitchAfterFails = 3) {
    const posted = [];
    const state = {
        consecutiveFails: 0,
        killSwitchTripped: false,
    };
    const fakePostMessage = (payload, _origin) => posted.push(payload);

    function recordFail() {
        state.consecutiveFails++;
        if (state.consecutiveFails >= killSwitchAfterFails && !state.killSwitchTripped) {
            state.killSwitchTripped = true;
            fakePostMessage({
                type: 'gmp:detail:kill-switch',
                tripped: true,
                consecutiveFails: state.consecutiveFails,
                timestamp: Date.now()
            }, 'https://www.google.com');
        }
    }
    function reset() {
        state.killSwitchTripped = false;
        state.consecutiveFails = 0;
        fakePostMessage({
            type: 'gmp:detail:kill-switch',
            tripped: false,
            consecutiveFails: 0,
            timestamp: Date.now()
        }, 'https://www.google.com');
    }
    return { recordFail, reset, state, posted };
}

// Test 1: 3 consecutive fails → trip → postMessage
{
    const f = makeFakeDetailFetcher(3);
    f.recordFail();
    f.recordFail();
    check('after 2 fails: not tripped', f.state.killSwitchTripped, false);
    check('after 2 fails: no postMessage', f.posted.length, 0);
    f.recordFail();
    check('after 3 fails: tripped', f.state.killSwitchTripped, true);
    check('after 3 fails: 1 postMessage', f.posted.length, 1);
    check('postMessage tripped=true', f.posted[0].tripped, true);
    check('postMessage consecutiveFails=3', f.posted[0].consecutiveFails, 3);
    check('postMessage type=gmp:detail:kill-switch', f.posted[0].type, 'gmp:detail:kill-switch');
}

// Test 2: trip is one-shot (subsequent fails don't re-emit)
{
    const f = makeFakeDetailFetcher(3);
    for (let i = 0; i < 5; i++) f.recordFail();
    check('5 fails: only 1 trip postMessage', f.posted.length, 1);
}

// Test 3: reset emits postMessage with tripped:false
{
    const f = makeFakeDetailFetcher(3);
    f.recordFail(); f.recordFail(); f.recordFail();
    f.reset();
    check('reset: 2 postMessages total', f.posted.length, 2);
    check('reset postMessage tripped=false', f.posted[1].tripped, false);
    check('reset postMessage consecutiveFails=0', f.posted[1].consecutiveFails, 0);
    check('reset state.killSwitchTripped=false', f.state.killSwitchTripped, false);
}

// ─── PURE LOGIC: observer-side dispatch shape ─────────────────────────────
console.log('\n━━━ Pure logic: observer-side dispatch ━━━');

// Replicate observer's _stateMessageListener kill-switch branch
function fakeObserverDispatch(eventData, sentMessages) {
    if (eventData?.type === 'gmp:detail:flag-state') {
        return; // existing flag handler
    }
    if (eventData?.type === 'gmp:detail:kill-switch') {
        sentMessages.push({
            action: 'detail_fetcher_kill_switch',
            payload: {
                tripped: !!eventData.tripped,
                consecutiveFails: typeof eventData.consecutiveFails === 'number' ? eventData.consecutiveFails : 0,
                timestamp: typeof eventData.timestamp === 'number' ? eventData.timestamp : Date.now()
            }
        });
        return;
    }
    if (!eventData || eventData.type !== 'gmp:state-map') return;
    // ... ignored for this test
}

// Test 4: trip postMessage → runtime.sendMessage shape
{
    const sent = [];
    fakeObserverDispatch({
        type: 'gmp:detail:kill-switch',
        tripped: true,
        consecutiveFails: 3,
        timestamp: 1700000000000
    }, sent);
    check('1 runtime message sent', sent.length, 1);
    check('action correct', sent[0].action, 'detail_fetcher_kill_switch');
    check('payload.tripped', sent[0].payload.tripped, true);
    check('payload.consecutiveFails', sent[0].payload.consecutiveFails, 3);
    check('payload.timestamp preserved', sent[0].payload.timestamp, 1700000000000);
}

// Test 5: malformed payload gets safe defaults
{
    const sent = [];
    fakeObserverDispatch({
        type: 'gmp:detail:kill-switch'
        // missing tripped, consecutiveFails, timestamp
    }, sent);
    check('payload.tripped defaults to false (!! coercion)', sent[0].payload.tripped, false);
    check('payload.consecutiveFails defaults to 0', sent[0].payload.consecutiveFails, 0);
    checkTrue('payload.timestamp present (Date.now fallback)',
        typeof sent[0].payload.timestamp === 'number');
}

// Test 6: non-kill-switch postMessage ignored
{
    const sent = [];
    fakeObserverDispatch({ type: 'gmp:state-map', payload: { map: {} } }, sent);
    check('state-map message: no runtime forward', sent.length, 0);
}

// Test 7: flag-state message ignored (existing handler)
{
    const sent = [];
    fakeObserverDispatch({ type: 'gmp:detail:flag-state', enabled: true }, sent);
    check('flag-state message: no runtime forward', sent.length, 0);
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

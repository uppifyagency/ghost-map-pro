/**
 * M16 (2026-08-18, ATOMIC_DATAFLOW_MAP §4) — sidepanel run-state resync.
 *
 * Pre-fix: reopening the sidepanel during an ACTIVE email-scraping run shows
 * "Idle" with the Start button enabled — initialize() (ui/sidepanel.js ~:213)
 * loads stats/settings but never resyncs run state from the SW. The
 * area-search modal already resyncs (get_area_search_status, UI-5); email
 * scraping had no equivalent. Post-S6 a duplicate Start gets
 * `already_running`, but the UI stays incoherent (Idle while jobs run).
 *
 * CONTRACT (post-fix):
 *   1. initialize() queries the EXISTING pure-query action `get_queue_status`
 *      (background/index.js case 'get_queue_status' → jobQueue.getStatus())
 *      through the shared B10-3 wrapper window.sendMessageWithTimeout with an
 *      explicit bounded timeout (< the 15s default, so a hung SW cannot
 *      stall listener registration).
 *   2. active run = (pending + active + backoff) > 0 AND isPaused !== true:
 *        • backoff counts as live work (R2-F1: retry-backoff jobs are
 *          neither pending nor active);
 *        • a user "Stop" is jobQueue.pause() with jobs left in the queue
 *          (SW stopEmailScraping) — pending>0 + isPaused=true must stay Idle.
 *   3. On active run: state.isExtractingEmails=true + updateEmailExtractionUI(true)
 *      (Start disabled, Stop enabled, statusText 'Extracting', shimmer on).
 *   4. Race vs push: the resync is awaited BEFORE
 *      chrome.runtime.onMessage.addListener(handleBackgroundMessage), so a
 *      fresher push (email_scraping_finished) always lands after the resync
 *      and can never be overwritten by a stale resync response.
 *   5. SW unreachable / MESSAGE_TIMEOUT ⇒ default Idle, initialize() resolves
 *      (no hang, no error-boundary body wipe) — pre-fix behavior preserved.
 *
 * Loads the REAL ui/sidepanel.js headless (s11 stub-DOM convention: classic
 * script imported as ESM; document/chrome/window stubbed; DOMContentLoaded
 * handlers captured and fired manually per scenario).
 *
 * Run: node tests/run-m16-sidepanel-run-resync-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const eq = (label, actual, expected) => {
    const same = JSON.stringify(actual) === JSON.stringify(expected);
    if (same) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};

// ═══════════════════════════════════════════════════════════════════════════
// Stub DOM — the module captures element references ONCE at import, so the
// registry must return a persistent stub per id and we reset PROPERTIES (not
// identities) between scenarios.
// ═══════════════════════════════════════════════════════════════════════════
function makeClassList() {
    const set = new Set();
    return {
        add: (...c) => c.forEach(x => set.add(x)),
        remove: (...c) => c.forEach(x => set.delete(x)),
        toggle: (c, force) => {
            const on = force !== undefined ? force : !set.has(c);
            on ? set.add(c) : set.delete(c);
            return on;
        },
        contains: (c) => set.has(c),
        _set: set,
    };
}

function makeElement(id) {
    const el = {
        id,
        innerHTML: '',
        textContent: '',
        value: '',
        disabled: false,
        checked: false,
        style: {},
        dataset: {},
        classList: makeClassList(),
        addEventListener() { },
        removeEventListener() { },
        appendChild() { },
        removeChild() { },
        insertAdjacentHTML() { },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        click() { },
        remove() { },
        focus() { },
    };
    el.parentElement = {
        classList: makeClassList(),
        style: {},
    };
    return el;
}

const elements = new Map();
const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
};
const resetElementProps = () => {
    for (const el of elements.values()) {
        el.innerHTML = '';
        el.textContent = '';
        el.disabled = false;
        el.style = {};
        el.classList = makeClassList();
        el.parentElement.classList = makeClassList();
        el.parentElement.style = {};
    }
};

const domReadyHandlers = [];
let bodyWiped = false; // error-boundary detector (initialize() catch wipes body)

globalThis.document = {
    addEventListener(evt, handler) {
        if (evt === 'DOMContentLoaded') domReadyHandlers.push(handler);
    },
    getElementById: (id) => getEl(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    head: { insertAdjacentHTML() { } },
    body: {
        appendChild() { },
        removeChild() { },
        insertAdjacentHTML() { },
        set innerHTML(v) { if (v === '') bodyWiped = true; },
        get innerHTML() { return ''; },
    },
    createElement: () => {
        // escapeHtml()'s textContent→innerHTML entity-encode trick + showToast
        const el = makeElement('_created');
        let raw = '';
        Object.defineProperty(el, 'textContent', {
            set(v) { raw = v; },
            get() { return raw; },
        });
        Object.defineProperty(el, 'innerHTML', {
            get() {
                return String(raw)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            },
        });
        return el;
    },
};

// ── Spies ────────────────────────────────────────────────────────────────────
const events = [];        // ordered log: send / resolve / listener-added
const wrapperCalls = [];  // {msg, timeoutMs}
const rawCalls = [];      // raw chrome.runtime.sendMessage — must stay empty
let backgroundListeners = []; // handleBackgroundMessage instances

// Per-action response table; values are functions () => response | throw
let responses = {};
const defaultResponses = () => ({
    get_stats: () => undefined,        // keeps updateStats() out of the way
    get_queue_status: () => ({ pending: 0, queued: 0, active: 0, backoff: 0, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, stats: {} }),
});

globalThis.window = {
    sendMessageWithTimeout: async (msg, timeoutMs) => {
        wrapperCalls.push({ msg, timeoutMs });
        events.push({ type: 'send', action: msg?.action, timeoutMs });
        const impl = responses[msg?.action];
        try {
            const out = impl ? await impl() : {};
            events.push({ type: 'resolve', action: msg?.action, timeoutMs });
            return out;
        } catch (e) {
            events.push({ type: 'reject', action: msg?.action, timeoutMs });
            throw e;
        }
    },
    addEventListener() { },
    GhostMapAnimations: undefined,
};

globalThis.chrome = {
    runtime: {
        onMessage: {
            addListener: (fn) => {
                backgroundListeners.push(fn);
                events.push({ type: 'listener-added' });
            },
        },
        sendMessage: async (msg) => { rawCalls.push(msg); return {}; },
    },
    storage: {
        local: {
            get: async () => ({}),
            set: async () => { },
            remove: async () => { },
        },
    },
    tabs: {
        query: async () => [],
        sendMessage: async () => ({}),
    },
};

const resetScenario = () => {
    resetElementProps();
    events.length = 0;
    wrapperCalls.length = 0;
    rawCalls.length = 0;
    backgroundListeners = [];
    responses = defaultResponses();
    bodyWiped = false;
};

const tick = () => new Promise(r => setTimeout(r, 0));

// ═══════════════════════════════════════════════════════════════════════════
// Import the REAL sidepanel controller
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Load: ui/sidepanel.js headless ━━━');
try {
    await import(new URL('file://' + resolve(root, 'ui/sidepanel.js')).href);
    ok('m16a ui/sidepanel.js imports headless', domReadyHandlers.length >= 1,
        'expected at least the initialize() DOMContentLoaded registration');
} catch (e) {
    ok('m16a ui/sidepanel.js imports headless', false, e.message);
    console.log(`\nPassed: ${passed}  Failed: ${failed + 1} (aborted)`);
    process.exit(1);
}

async function fireInit() {
    for (const h of domReadyHandlers) await h();
}

const statusText = getEl('statusText');
const emailBtn = getEl('emailBtn');
const stopEmailBtn = getEl('stopEmailBtn');
const emailShimmer = getEl('emailShimmer');
const emailProgressLabel = getEl('emailProgressLabel');

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 1 — SW idle (empty queue) ⇒ UI stays Idle (non-regression)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 1: SW idle ⇒ UI Idle ━━━');
resetScenario();
await fireInit();
ok('m16b statusText NOT flipped to Extracting', statusText.textContent !== 'Extracting');
eq('m16c Start Extraction button stays enabled', emailBtn.disabled, false);
ok('m16d no error boundary triggered', !bodyWiped);
eq('m16e zero raw chrome.runtime.sendMessage calls (B10-3)', rawCalls.length, 0);

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 2 — SW unreachable (every message times out) ⇒ UI Idle, no hang
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 2: MESSAGE_TIMEOUT ⇒ UI Idle, init resolves ━━━');
resetScenario();
responses = {
    get_stats: () => { throw new Error('MESSAGE_TIMEOUT: Background not responding'); },
    get_queue_status: () => { throw new Error('MESSAGE_TIMEOUT: Background not responding'); },
};
const t0 = Date.now();
await fireInit(); // must resolve — a rejection here would hit the error boundary
const elapsed = Date.now() - t0;
ok('m16f initialize() resolved despite timeout (no hang)', elapsed < 5000, `took ${elapsed}ms`);
ok('m16g UI stays Idle on timeout', statusText.textContent !== 'Extracting');
eq('m16h Start button still enabled on timeout', emailBtn.disabled, false);
ok('m16i error boundary NOT triggered by resync timeout', !bodyWiped);
ok('m16j message listener still registered (init completed past the resync)',
    backgroundListeners.length >= 1);

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 3 — user-paused run (pending>0, isPaused=true) ⇒ stays Idle.
// SW stopEmailScraping() is jobQueue.pause(): jobs stay queued. Resyncing
// this to "running" would silently undo the user's Stop.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 3: paused queue (user Stop) ⇒ UI Idle ━━━');
resetScenario();
responses.get_queue_status = () => ({ pending: 5, queued: 5, active: 0, backoff: 0, failed: 0, isProcessing: false, isPaused: true, circuitOpen: false, stats: {} });
await fireInit();
ok('m16k paused run NOT resynced as active', statusText.textContent !== 'Extracting');
eq('m16l Start button stays enabled while paused', emailBtn.disabled, false);

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 4 — ACTIVE run (pending+active>0) ⇒ UI restored to running.
// THE M16 CORE: pre-fix this stays Idle with Start enabled.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 4: ACTIVE run ⇒ UI shows Extracting (M16 core) ━━━');
resetScenario();
responses.get_queue_status = () => ({ pending: 3, queued: 3, active: 2, backoff: 0, failed: 0, isProcessing: true, isPaused: false, circuitOpen: false, stats: {} });
await fireInit();
eq('m16m statusText resynced to Extracting', statusText.textContent, 'Extracting');
eq('m16n Start Extraction button disabled (no duplicate start)', emailBtn.disabled, true);
eq('m16o Stop button enabled', stopEmailBtn.disabled, false);
eq('m16p progress label shows the run', emailProgressLabel.textContent, 'Extracting emails...');
ok('m16q shimmer active', emailShimmer.parentElement.classList.contains('active'));

// Race ordering (contract #4): the resync get_queue_status must SETTLE before
// handleBackgroundMessage is registered — otherwise a push arriving in the
// window could be overwritten by the stale resync response.
{
    const firstListener = events.findIndex(e => e.type === 'listener-added');
    const resyncSettles = events
        .map((e, i) => ({ ...e, i }))
        .filter(e => (e.type === 'resolve' || e.type === 'reject')
            && e.action === 'get_queue_status'
            && e.timeoutMs !== undefined); // explicit bounded timeout marks the resync call
    ok('m16r resync call uses an explicit bounded timeout (< 15s wrapper default)',
        resyncSettles.length >= 1 && resyncSettles.every(e => e.timeoutMs < 15000));
    ok('m16s resync settles BEFORE handleBackgroundMessage registration (no stale-overwrite window)',
        firstListener !== -1 && resyncSettles.length >= 1
        && resyncSettles[0].i < firstListener);
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 5 — push after resync wins: email_scraping_finished flips the
// restored running UI back to Idle and nothing overwrites it afterwards.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 5: fresher push wins over resync ━━━');
{
    const listener = backgroundListeners[backgroundListeners.length - 1];
    ok('m16t background listener captured', typeof listener === 'function');
    if (typeof listener === 'function') {
        listener({ type: 'email_scraping_finished', payload: { found: 7 } }, {}, () => { });
        await tick();
        eq('m16u push flipped UI back to Idle', statusText.textContent, 'Idle');
        eq('m16v Start button re-enabled by push', emailBtn.disabled, false);
        await new Promise(r => setTimeout(r, 20)); // any stale async resync write would land here
        eq('m16w Idle state NOT overwritten by stale resync afterwards',
            statusText.textContent, 'Idle');
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENARIO 6 — backoff-only queue counts as active (R2-F1)
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Scenario 6: backoff-only ⇒ active (R2) ━━━');
resetScenario();
responses.get_queue_status = () => ({ pending: 0, queued: 0, active: 0, backoff: 2, failed: 0, isProcessing: false, isPaused: false, circuitOpen: false, stats: {} });
await fireInit();
eq('m16x backoff-only run resynced as Extracting', statusText.textContent, 'Extracting');
eq('m16y Start button disabled during backoff window', emailBtn.disabled, true);

// ═══════════════════════════════════════════════════════════════════════════
// STATIC pins — resync wired in source, before the listener registration
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Static pins: ui/sidepanel.js + SW routing ━━━');
const src = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');
const bgSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');

ok('m16z SW routes get_queue_status as a pure query (getEmailQueueStatus())',
    /case\s*['"]get_queue_status['"]\s*:\s*\n?\s*return\s+getEmailQueueStatus\(\)/.test(bgSrc));
ok('m16aa sidepanel resync considers backoff (R2-F1)',
    /resyncEmailRunState[\s\S]{0,800}backoff/.test(src));
ok('m16ab sidepanel resync respects isPaused (user Stop must stay Idle)',
    /resyncEmailRunState[\s\S]{0,800}isPaused/.test(src));
{
    const initBody = src.slice(src.indexOf('async function initialize()'));
    const resyncIdx = initBody.indexOf('resyncEmailRunState');
    const listenerIdx = initBody.indexOf('chrome.runtime.onMessage.addListener(handleBackgroundMessage)');
    ok('m16ac initialize() awaits the resync BEFORE registering handleBackgroundMessage',
        resyncIdx !== -1 && listenerIdx !== -1 && resyncIdx < listenerIdx);
}
ok('m16ad zero raw `await chrome.runtime.sendMessage(` introduced (B10-3 intact)',
    [...src.matchAll(/await\s+chrome\.runtime\.sendMessage\s*\(/g)].length === 0);

// ═══════════════════════════════════════════════════════════════════════════
console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed > 0 ? 1 : 0);

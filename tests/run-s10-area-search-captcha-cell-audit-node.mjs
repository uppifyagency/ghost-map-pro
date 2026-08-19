/**
 * S10 (ATOMIC_DATAFLOW_MAP §3/§6, 2026-08-18): cable the dormant
 * CaptchaDetector.checkForCaptcha into the area-search extraction loop.
 *
 * FINDING: CaptchaDetector is instantiated in background/area-search.js and
 * its checkForCaptcha(tabId) — a real, SW-usable DOM probe via
 * chrome.scripting.executeScript (markers: "unusual traffic", "not a robot",
 * recaptcha iframe, #captcha, title) — was NEVER invoked by anyone. The
 * CAPTCHA breaker only fed on window-CREATION failures, so a Google
 * "unusual traffic"/CAPTCHA interstitial served INSIDE a successfully
 * created window yielded 0 extracted businesses and the run kept grinding
 * empty cells with zero signal: no breaker, no user warning, cells counted
 * as legitimately empty.
 *
 * FIX (S10): when a cell completes extraction with 0 businesses, audit the
 * still-open tab via _auditZeroResultCell(tabId) BEFORE cleanupTabs closes
 * it. A confirmed CAPTCHA hit:
 *   - feeds the EXISTING breaker path (CaptchaDetector.reportFailure →
 *     unified CircuitBreaker, threshold 3 → area_search_captcha_detected
 *     broadcast; next batch pauses in createTabsWithRecovery.canProceed)
 *   - marks the cell NOT searched via the existing Forensic #18
 *     cellsNotSearched counter (surfaced by finishTurbo)
 *   - warns the UI once per batch on the existing area_search_warning
 *     channel ({message} payload shape handled by sidepanel + modal)
 * Adversarial guards covered below: no check when results > 0 (zero cost on
 * the happy path); a legitimately empty cell (no markers) must NOT feed the
 * breaker (rural false-positive guard); a dead/closed tab during the check
 * must not break the flow (checkForCaptcha's internal try/catch → false).
 *
 * RED (pre-fix): checks 1-4 fail — zero call sites of checkForCaptcha,
 * no 0-result guard, no cellsNotSearched captcha accumulation, no export.
 * GREEN (post-fix): all pass.
 *
 * Run: node tests/run-s10-area-search-captcha-cell-audit-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { installMockChromeStorage } from '../lib/swState.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

const srcRaw = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
// Strip comment lines so prose can't satisfy a code assertion (same helper
// convention as run-s9-area-search-session-theater-node.mjs).
const src = srcRaw.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');

console.log('━━━ S10 static: checkForCaptcha is actually cabled ━━━');

// 1. THE FINDING: checkForCaptcha must have at least one real CALL SITE
//    beyond its own definition. Pre-fix: only `async checkForCaptcha(tabId)`
//    (the definition) exists → 0 call sites → RED.
const callSites = (src.match(/CaptchaDetector\.checkForCaptcha\(/g) || []).length;
ok(`CaptchaDetector.checkForCaptcha( has >= 1 call site (got ${callSites})`, callSites >= 1);

// 2. The audit is guarded by the 0-results condition — check runs ONLY on
//    suspicious cells, never on the happy path (results > 0).
ok('audit call is guarded by businesses.length === 0',
    /businesses\.length === 0[\s\S]{0,400}_auditZeroResultCell\(/.test(src));

// 3. Captcha-confirmed cells feed the EXISTING cellsNotSearched counter
//    (Forensic #18 replacement-pattern write, surfaced by finishTurbo).
ok('captcha cells accumulate into cellsNotSearched (existing mechanism)',
    /cellsNotSearched: \(TURBO_STATE\.stats\.cellsNotSearched \|\| 0\) \+ captchaCells/.test(src));

// 4. Breaker fed through the same unified CircuitBreaker at the same
//    threshold. S10-bis (2026-08-19) moved the evidence off reportFailure()'s
//    counter — reportSuccess() zeroed it once per batch, so the threshold was
//    unreachable — onto the CAPTCHA-specific reportCaptchaHit(). The breaker
//    and its broadcast are unchanged; see
//    tests/run-s10bis-captcha-evidence-sticky-node.mjs.
ok('_auditZeroResultCell feeds CaptchaDetector.reportCaptchaHit()',
    /_auditZeroResultCell[\s\S]{0,600}?CaptchaDetector\.reportCaptchaHit\(\)/.test(src));

// 5. UI warned on the existing area_search_warning channel with a {message}
//    payload (the shape both sidepanel.js and area-search-modal.js compose).
ok('captcha cells emit area_search_warning with message payload',
    /captchaCells > 0[\s\S]{0,700}area_search_warning/.test(src));

console.log('━━━ S10 behavioral: real _auditZeroResultCell + real breaker path ━━━');

// Chrome shim: mock storage + capture broadcasts + scripted executeScript
// that EXECUTES the real injected marker probe against a fake document.
installMockChromeStorage();
const broadcasts = [];
globalThis.chrome.runtime = { id: 'test', sendMessage: async (msg) => { broadcasts.push(msg); } };
globalThis.chrome.tabs = { remove: async () => {} };
globalThis.chrome.windows = { remove: async () => {} };

// Fake-DOM registry keyed by tabId. func runs with globalThis.document set,
// so the REAL marker logic inside checkForCaptcha is exercised, not a stub.
const fakePages = new Map();
globalThis.chrome.scripting = {
    executeScript: async ({ target, func }) => {
        const page = fakePages.get(target.tabId);
        if (!page) throw new Error(`No tab with id ${target.tabId}`); // dead tab
        globalThis.document = page;
        try {
            return [{ result: func() }];
        } finally {
            delete globalThis.document;
        }
    }
};

const mod = await import('../background/area-search.js');
const audit = mod._auditZeroResultCell;
ok('_auditZeroResultCell is exported for tests', typeof audit === 'function');

if (typeof audit === 'function') {
    const mkPage = (title, bodyHtml) => ({
        title,
        body: { innerHTML: bodyHtml },
        querySelector: () => null
    });

    // ── B first (A opens the global circuit): legitimately EMPTY cell —
    //    rural zone, no CAPTCHA markers → must NOT feed the breaker.
    fakePages.set(201, mkPage('Google Maps', 'Nessun risultato trovato in questa zona.'));
    const legit = await audit(201);
    ok('legit empty cell (no markers) → false (no false positive)', legit === false);

    // ── C: tab already closed/crashed during the check → flow not broken.
    let threw = false;
    let deadResult;
    try { deadResult = await audit(999); } catch { threw = true; }
    ok('dead tab → no throw (flow preserved)', threw === false);
    ok('dead tab → false (not a captcha claim)', deadResult === false);

    ok('no captcha broadcast after legit/dead cases',
        broadcasts.filter(m => m?.action === 'area_search_captcha_detected').length === 0);

    // ── A: CAPTCHA interstitial page → true, and 3 consecutive hits open
    //    the REAL unified breaker (same threshold/path as window-creation
    //    failures) → area_search_captcha_detected broadcast.
    fakePages.set(301, mkPage(
        'Sorry... unusual traffic',
        'Our systems have detected unusual traffic from your computer network.'
    ));
    const hit1 = await audit(301);
    ok('captcha page → true (marker probe executed for real)', hit1 === true);
    await audit(301);
    await audit(301);
    const captchaBroadcasts = broadcasts.filter(m => m?.action === 'area_search_captcha_detected');
    ok('3 consecutive captcha cells open the existing breaker (area_search_captcha_detected broadcast)',
        captchaBroadcasts.length >= 1);
    ok('breaker broadcast carries cooldownMs (existing payload shape)',
        typeof captchaBroadcasts[0]?.payload?.cooldownMs === 'number');
} else {
    // Export missing pre-fix: behavioral coverage cannot run — count it.
    failed += 6;
    console.log('  ❌ behavioral checks skipped: _auditZeroResultCell not exported (RED)');
}

console.log(`\n=== S10 SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

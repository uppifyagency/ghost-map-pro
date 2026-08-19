/**
 * S10-bis (peer adversarial review 2026-08-19): the CAPTCHA breaker fed by the
 * S10 zero-result audit is practically unreachable.
 *
 * Run: node tests/run-s10bis-captcha-evidence-sticky-node.mjs
 *
 * FINDING. S10 cabled `_auditZeroResultCell` into the extraction loop and fed
 * the EXISTING breaker via `CaptchaDetector.reportFailure()`, which increments
 * the single `consecutiveFailures` counter shared with window-CREATION
 * failures. But `_createTabsWithHumanization` calls
 * `CaptchaDetector.reportSuccess()` — which zeroes that counter — at the end of
 * every batch in which at least one window was created, and that runs BEFORE
 * the next batch's audit loop. So CAPTCHA evidence never survives a batch
 * boundary: with `parallelTabs <= 2` at most 2 hits can accumulate per batch
 * and the threshold of 3 is unreachable even when 100% of cells are blocked.
 * The run keeps hammering Google behind an interstitial.
 *
 * ROOT CAUSE (connascence of meaning): one counter carries two different
 * signals. "Chrome managed to open a window" is not evidence that Google is
 * not serving a CAPTCHA — the two facts are independent, so letting the first
 * clear the second destroys the second.
 *
 * FIX CONTRACT (asserted here):
 *   - CAPTCHA-blocked cells accumulate on their own counter, so window-creation
 *     success no longer erases them.
 *   - Evidence stays CONSECUTIVE over cell outcomes: a cell that actually
 *     returned businesses is real counter-evidence and resets it.
 *   - A legitimately empty cell (no markers) neither counts nor resets — it is
 *     ambiguous, and S10's rural-false-positive guard must survive.
 *   - Threshold and downstream semantics are unchanged: 3 consecutive blocked
 *     cells open the same unified CircuitBreaker and emit the same
 *     `area_search_captcha_detected` broadcast.
 *
 * RED (pre-fix): check D fails — after two hits and a window-creation success
 * the third hit starts from zero, so the breaker never opens.
 *
 * Harness: same as run-s10-area-search-captcha-cell-audit-node.mjs — the real
 * `background/area-search.js` under a mock chrome whose `executeScript` runs
 * the REAL injected marker probe against a fake document. Note the unified
 * breaker is module-global and has no test reset, so the scenario that opens it
 * runs last.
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
const src = srcRaw.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');

console.log('━━━ S10-bis static: the two signals are separated ━━━');

// A. The zero-result audit must feed a CAPTCHA-specific reporter, not the
//    shared window-creation counter.
ok('_auditZeroResultCell feeds a captcha-specific reporter',
    /_auditZeroResultCell[\s\S]{0,600}?CaptchaDetector\.reportCaptchaHit\(\)/.test(src),
    'still calls reportFailure(), whose counter window creation resets');

// B. reportSuccess (window creation) must not touch the captcha counter.
const reportSuccessBody = (src.match(/reportSuccess\(\)\s*\{[\s\S]*?\n {4}\}/) || [''])[0];
ok('reportSuccess() does not clear consecutiveCaptchaHits',
    reportSuccessBody.length > 0 && !/consecutiveCaptchaHits/.test(reportSuccessBody));

// C. A cell that returned businesses is the reset signal.
ok('cells with results reset the captcha evidence',
    /businesses\.length > 0[\s\S]{0,200}?CaptchaDetector\.reportCleanCell\(\)/.test(src)
    || /reportCleanCell\(\)[\s\S]{0,200}?businesses\.length > 0/.test(src));

console.log('━━━ S10-bis behavioral: evidence survives a batch boundary ━━━');

installMockChromeStorage();
const broadcasts = [];
globalThis.chrome.runtime = { id: 'test', sendMessage: async (msg) => { broadcasts.push(msg); } };
globalThis.chrome.tabs = { remove: async () => { } };
globalThis.chrome.windows = { remove: async () => { } };

const fakePages = new Map();
globalThis.chrome.scripting = {
    executeScript: async ({ target, func }) => {
        const page = fakePages.get(target.tabId);
        if (!page) throw new Error(`No tab with id ${target.tabId}`);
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
const detector = mod.CaptchaDetector;

ok('CaptchaDetector is exported for tests', detector && typeof detector === 'object');

if (!audit || !detector) {
    failed += 5;
    console.log('  ❌ behavioral checks skipped: missing export (RED)');
} else {
    const mkPage = (title, bodyHtml) => ({
        title,
        body: { innerHTML: bodyHtml },
        querySelector: () => null
    });
    fakePages.set(401, mkPage('Sorry... unusual traffic',
        'Our systems have detected unusual traffic from your computer network.'));
    fakePages.set(402, mkPage('Google Maps', 'Nessun risultato trovato in questa zona.'));

    const hits = () => detector.consecutiveCaptchaHits;

    // E. reportCleanCell is the reset: real counter-evidence from a cell that
    //    actually produced businesses.
    await audit(401);
    ok('a blocked cell increments the captcha counter', hits() === 1, `got ${hits()}`);
    detector.reportCleanCell();
    ok('reportCleanCell() resets the captcha counter', hits() === 0, `got ${hits()}`);

    // F. Ambiguous cell: no markers → neither counts nor resets (S10 guard).
    await audit(401);
    const beforeLegit = hits();
    const legit = await audit(402);
    ok('legit empty cell → false (S10 rural guard preserved)', legit === false);
    ok('legit empty cell leaves the counter untouched', hits() === beforeLegit,
        `expected ${beforeLegit}, got ${hits()}`);

    // D. THE FINDING: window-creation success must not erase the evidence.
    //    Two blocked cells, then the next batch opens its windows fine, then a
    //    third blocked cell → the breaker must open.
    detector.reportCleanCell();
    await audit(401);
    await audit(401);
    detector.reportSuccess();          // what _createTabsWithHumanization does
    ok('captcha evidence survives a window-creation success', hits() === 2, `got ${hits()}`);
    await audit(401);
    const opened = broadcasts.filter(m => m?.action === 'area_search_captcha_detected');
    ok('3 blocked cells across a batch boundary open the breaker', opened.length >= 1,
        'reportSuccess() erased the evidence, so the threshold was never reached');
    ok('breaker broadcast keeps its payload shape (cooldownMs)',
        typeof opened[0]?.payload?.cooldownMs === 'number');
}

console.log(`\n=== S10-bis SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

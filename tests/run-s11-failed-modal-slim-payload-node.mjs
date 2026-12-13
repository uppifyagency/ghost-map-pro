/**
 * S11 (2026-08-18) — the Failed-Businesses modal must NOT pull the entire DB
 * through the sendMessage channel, and must never use raw (timeout-less)
 * chrome.runtime.sendMessage.
 *
 * Pre-fix (ATOMIC_DATAFLOW_MAP §3):
 *   • ui/failed-modal.js loaded the WHOLE DB via `get_all_businesses` from TWO
 *     load points (loadFailedBusinesses ~:201, exportFailedBusinesses ~:474) —
 *     a multi-MB serialized payload for what is always a small failed subset.
 *   • All its messaging used RAW `chrome.runtime.sendMessage` (inside
 *     sendMessageWithRetry ~:277 and retryFailedFromModal ~:427) — the exact
 *     hang-forever anti-pattern UI-3/B10-3 eliminated everywhere else via the
 *     shared `window.sendMessageWithTimeout` (ui/messaging.js).
 *
 * CONTRACT (post-fix):
 *   1. Opening the modal sends exactly ONE message, action
 *      `get_failed_businesses` (failed-only subset + `total` DB count), via
 *      window.sendMessageWithTimeout. Zero raw chrome.runtime.sendMessage
 *      anywhere in ui/failed-modal.js. `get_all_businesses` stays in the SW
 *      (compat) but the modal never calls it.
 *   2. The SW action and the modal share ONE predicate —
 *      lib/failedCategories.js `categorizeFailure` (moved verbatim from the
 *      modal, keeps the E6 cleaned-email SSOT) — no second algorithm.
 *   3. Definition coherence with the SW retry-set (lib/db.js
 *      getFailedBusinesses, the set `retry_failed_businesses` acts on):
 *        - every no-usable-email retry-set member is displayed (incl. the S8
 *          scrapeError:'circuit_open' rows — categorized 'error');
 *        - modal-only EXTRA categories are deliberate + documented:
 *          noWebsite (nothing to retry), skipped_invalid_url (BUG-7: retrying
 *          would destroy the honest label), blacklisted-only email (E6);
 *        - retry-only divergence (documented, pre-existing): usable email +
 *          scrapeError is retried but not displayed.
 *   4. Timeout behavior: if every attempt rejects (MESSAGE_TIMEOUT), the modal
 *      renders its error state with the CSP-safe Retry button (UI-4
 *      convention) instead of hanging.
 *
 * Run: node tests/run-s11-failed-modal-slim-payload-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { resolveObjectURL } from 'node:buffer';
import { parseCsv } from '../scripts/icp-geo-enrich.mjs';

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
// Fixtures — one row per (modal-category × retry-set-membership) class.
// ═══════════════════════════════════════════════════════════════════════════
const fixtures = {
    // S8: retries exhausted while the domain breaker stayed open.
    circuitOpen: { title: 'CircuitOpen Srl', googleMapsUrl: 'gm://1', website: 'https://a.example.it', emailScraped: true, scrapeError: 'circuit_open' },
    // plain "scraped, found nothing"
    noEmail: { title: 'NoEmail Srl', googleMapsUrl: 'gm://2', website: 'https://b.example.it', emailScraped: true },
    // cloudflare-gated
    cloudflare: { title: 'Cloudflare Srl', googleMapsUrl: 'gm://3', website: 'https://c.example.it', emailScraped: true, scrapeError: 'cloudflare_protected' },
    // BUG-7: structurally un-scrapable URL — honest skip, NOT retryable
    skipped: { title: 'Skipped Srl', googleMapsUrl: 'gm://4', website: 'https://facebook.com/x', emailScraped: true, scrapedFrom: 'skipped_invalid_url' },
    // no website at all — displayable, not retryable
    noWebsite: { title: 'NoWebsite Srl', googleMapsUrl: 'gm://5' },
    // E6: raw email truthy but fully blacklisted → cleaned value is empty
    blacklistOnly: { title: 'Blacklist Srl', googleMapsUrl: 'gm://6', website: 'https://e.example.it', emailScraped: true, email: 'info@sentry.io' },
    // healthy — usable email
    healthy: { title: 'Healthy Srl', googleMapsUrl: 'gm://7', website: 'https://f.example.it', emailScraped: true, email: 'info@realbiz.it' },
    // pending — has website, not yet scraped
    pending: { title: 'Pending Srl', googleMapsUrl: 'gm://8', website: 'https://g.example.it' },
    // retry-only divergence: usable email BUT a scrapeError
    emailPlusError: { title: 'EmailPlusError Srl', googleMapsUrl: 'gm://9', website: 'https://h.example.it', emailScraped: true, email: 'ok@realbiz.it', scrapeError: 'timeout' },
};

// Replica of the SW retry-set predicate — lib/db.js getFailedBusinesses
// (`hasWebsite && !isSkippedInvalidUrl && (hasScrapeError || scrapedButNoEmail)`).
// A static pin below fails loudly if that source drifts from this replica.
const inRetrySet = (b) => {
    const hasWebsite = !!(b.website && b.website.trim() !== '');
    const isSkipped = b.scrapedFrom === 'skipped_invalid_url';
    return hasWebsite && !isSkipped && (!!b.scrapeError || (!!b.emailScraped && !b.email));
};

// ═══════════════════════════════════════════════════════════════════════════
// Minimal DOM / chrome / window stubs so ui/failed-modal.js imports and its
// exported handlers run headless.
// ═══════════════════════════════════════════════════════════════════════════
function makeElement(id) {
    return {
        id,
        innerHTML: '',
        textContent: '',
        style: {},
        disabled: false,
        addEventListener() { },
        querySelector() { return { addEventListener() { } }; },
        insertAdjacentHTML() { },
    };
}

const elementIds = [
    'failedModal', 'failedBusinessesList', 'failedTotalCount', 'noEmailCount',
    'cloudflareCount', 'errorCount', 'noWebsiteCount',
    'retryFailedFromModalBtn', 'exportFailedBtn',
];
const elements = {};
const resetElements = () => { for (const id of elementIds) elements[id] = makeElement(id); };
resetElements();

const downloads = [];
globalThis.document = {
    addEventListener() { }, // DOMContentLoaded never fired — handlers called directly
    getElementById: (id) => elements[id] || null,
    head: { insertAdjacentHTML() { } },
    body: { insertAdjacentHTML() { }, appendChild() { }, removeChild() { } },
    createElement: tag => {
        if (tag === 'a') return { click() { downloads.push(resolveObjectURL(this.href)); } };
        // escapeHtml()'s div textContent→innerHTML entity-encode trick
        const el = { _t: '' };
        Object.defineProperty(el, 'textContent', { set(v) { el._t = v; } });
        Object.defineProperty(el, 'innerHTML', {
            get() {
                return String(el._t)
                    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            }
        });
        return el;
    },
};

// Spies
const rawCalls = [];      // raw chrome.runtime.sendMessage — must stay EMPTY post-fix
const wrapperCalls = [];  // window.sendMessageWithTimeout
let wrapperImpl = async () => ({});

globalThis.chrome = {
    runtime: {
        sendMessage: async (msg) => {
            rawCalls.push(msg);
            // Answer like the real SW so pre-fix code runs to completion.
            if (msg?.action === 'get_all_businesses') {
                return { status: 'success', businesses: [], count: 0 };
            }
            return {};
        },
    },
};

globalThis.window = {
    sendMessageWithTimeout: async (msg, timeoutMs) => {
        wrapperCalls.push({ msg, timeoutMs });
        return wrapperImpl(msg, timeoutMs);
    },
};
globalThis.alert = () => { };

const resetSpies = () => { rawCalls.length = 0; wrapperCalls.length = 0; };

// ═══════════════════════════════════════════════════════════════════════════
// STATIC pins
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Static: no raw sendMessage, no whole-DB action, shared predicate ━━━');
const modalSrc = readFileSync(resolve(root, 'ui/failed-modal.js'), 'utf8');
const bgSrc = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const dbSrc = readFileSync(resolve(root, 'lib/db.js'), 'utf8');

ok('s11a ui/failed-modal.js has ZERO raw chrome.runtime.sendMessage calls',
    !modalSrc.includes('chrome.runtime.sendMessage('));
ok('s11b ui/failed-modal.js never requests the whole DB (get_all_businesses absent)',
    !modalSrc.includes('get_all_businesses'));
ok('s11c modal routes messages through the shared UI-3/B10-3 wrapper (window.sendMessageWithTimeout)',
    modalSrc.includes('window.sendMessageWithTimeout('));
ok('s11d modal imports the shared predicate from lib/failedCategories.js',
    /import\s*\{[^}]*categorizeFailure[^}]*\}\s*from\s*['"]\.\.\/lib\/failedCategories\.js['"]/.test(modalSrc));
ok('s11e background/index.js handles get_failed_businesses',
    /case\s*['"]get_failed_businesses['"]/.test(bgSrc));
ok('s11f background/index.js filters with the SAME shared predicate (imports lib/failedCategories.js)',
    /from\s*['"]\.\.\/lib\/failedCategories\.js['"]/.test(bgSrc) && bgSrc.includes('categorizeFailure'));
ok('s11g compat: get_all_businesses action is NOT removed from the SW',
    /case\s*['"]get_all_businesses['"]/.test(bgSrc));
// Pin the retry-set predicate replica used below to the real lib/db.js source.
ok('s11h lib/db.js retry-set predicate unchanged (replica in this test still valid)',
    dbSrc.includes('hasWebsite && !isSkippedInvalidUrl && (hasScrapeError || scrapedButNoEmail)'));

// ═══════════════════════════════════════════════════════════════════════════
// PREDICATE coherence — shared categorizeFailure vs SW retry-set
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Predicate: lib/failedCategories.categorizeFailure vs SW retry-set ━━━');
let categorizeFailure = null;
try {
    ({ categorizeFailure } = await import(new URL('file://' + resolve(root, 'lib/failedCategories.js')).href));
} catch (e) {
    ok('s11i lib/failedCategories.js exists and exports categorizeFailure', false, e.message);
}
if (categorizeFailure) {
    ok('s11i lib/failedCategories.js exists and exports categorizeFailure', typeof categorizeFailure === 'function');

    // In BOTH sets (displayed + retried) — including the new S8 marker:
    eq('s11j S8 circuit_open row is displayed as "error"', categorizeFailure(fixtures.circuitOpen), 'error');
    ok('s11j2 …and IS in the SW retry-set', inRetrySet(fixtures.circuitOpen));
    eq('s11k scraped-no-email row displayed as "noEmail"', categorizeFailure(fixtures.noEmail), 'noEmail');
    ok('s11k2 …and IS in the SW retry-set', inRetrySet(fixtures.noEmail));
    eq('s11l cloudflare row displayed as "cloudflare"', categorizeFailure(fixtures.cloudflare), 'cloudflare');
    ok('s11l2 …and IS in the SW retry-set', inRetrySet(fixtures.cloudflare));

    // Modal-only EXTRA categories (deliberate — documented in lib/failedCategories.js):
    eq('s11m EXTRA: no-website row displayed as "noWebsite" (not retryable — nothing to fetch)',
        categorizeFailure(fixtures.noWebsite), 'noWebsite');
    ok('s11m2 …and is NOT in the SW retry-set', !inRetrySet(fixtures.noWebsite));
    eq('s11n EXTRA: skipped_invalid_url row displayed (BUG-7 keeps it OUT of the retry-set)',
        categorizeFailure(fixtures.skipped), 'noEmail');
    ok('s11n2 …and is NOT in the SW retry-set', !inRetrySet(fixtures.skipped));
    eq('s11o EXTRA (E6): blacklisted-only email row displayed as "noEmail"',
        categorizeFailure(fixtures.blacklistOnly), 'noEmail');
    ok('s11o2 …and is NOT in the SW retry-set (raw-email check — pre-existing, documented)',
        !inRetrySet(fixtures.blacklistOnly));

    // In NEITHER set:
    eq('s11p healthy row is not a failure', categorizeFailure(fixtures.healthy), null);
    eq('s11q pending row is not a failure', categorizeFailure(fixtures.pending), null);

    // Documented retry-only divergence (pre-existing behavior, pinned):
    eq('s11r usable-email+scrapeError row is NOT displayed', categorizeFailure(fixtures.emailPlusError), null);
    ok('s11r2 …but IS retried by the SW (documented divergence)', inRetrySet(fixtures.emailPlusError));

    // Every retry-set member WITHOUT a usable email must be visible in the modal:
    const retryables = Object.values(fixtures).filter(inRetrySet);
    ok('s11s every no-usable-email retry-set member is displayed by the modal',
        retryables.filter(b => b !== fixtures.emailPlusError).every(b => categorizeFailure(b) !== null));
}

// ═══════════════════════════════════════════════════════════════════════════
// BEHAVIORAL — one slim request per open, rendering, empty-vs-no-failures,
// timeout error path. Imports the real ui/failed-modal.js module.
// ═══════════════════════════════════════════════════════════════════════════
console.log('\n━━━ Behavioral: ui/failed-modal.js loaded headless ━━━');
let moduleLoaded = false;
try {
    await import(new URL('file://' + resolve(root, 'ui/failed-modal.js')).href);
    moduleLoaded = typeof globalThis.window.loadFailedBusinesses === 'function';
} catch (e) {
    ok('s11t ui/failed-modal.js imports headless', false, e.message);
}

if (moduleLoaded) {
    ok('s11t ui/failed-modal.js imports headless', true);

    // ── One failed-only request per open ────────────────────────────────────
    resetSpies(); resetElements();
    wrapperImpl = async () => ({
        status: 'success',
        businesses: [fixtures.circuitOpen, fixtures.noWebsite],
        count: 2,
        total: 1000, // big DB — but only the failed subset crosses the channel
    });
    await globalThis.window.loadFailedBusinesses();

    eq('s11u exactly ONE message sent per modal load', wrapperCalls.length, 1);
    eq('s11v …with the failed-only action', wrapperCalls[0]?.msg?.action, 'get_failed_businesses');
    eq('s11w NO raw chrome.runtime.sendMessage call happened', rawCalls.length, 0);
    eq('s11x total failed count rendered', elements.failedTotalCount.textContent, 2);
    eq('s11x2 S8 circuit_open row counted under Errors', elements.errorCount.textContent, 1);
    eq('s11x3 noWebsite row counted', elements.noWebsiteCount.textContent, 1);
    ok('s11x4 circuit_open business rendered in the list',
        elements.failedBusinessesList.innerHTML.includes('CircuitOpen Srl'));

    // ── Empty DB vs no-failures (total disambiguates) ───────────────────────
    resetSpies(); resetElements();
    wrapperImpl = async () => ({ status: 'success', businesses: [], count: 0, total: 0 });
    await globalThis.window.loadFailedBusinesses();
    ok('s11y empty DB (total=0) keeps the "No businesses in database yet" message',
        elements.failedBusinessesList.innerHTML.includes('No businesses in database yet'));

    resetSpies(); resetElements();
    wrapperImpl = async () => ({ status: 'success', businesses: [], count: 0, total: 42 });
    await globalThis.window.loadFailedBusinesses();
    ok('s11z non-empty DB with zero failures reports no failures',
        elements.failedBusinessesList.innerHTML.includes('No failed businesses'));
    ok('BH28 pending work is not reported as successful',
        !/successful|✅/i.test(elements.failedBusinessesList.innerHTML));

    const alerts = [];
    globalThis.alert = message => alerts.push(message);
    await window.exportFailedBusinesses();
    eq('BH31 successful empty read', alerts.pop(), 'No failed businesses to export');
    wrapperImpl = async () => ({ status: 'error', error: 'read unavailable', businesses: [], total: 0 });
    await window.exportFailedBusinesses();
    ok('BH31 export reports the read error', alerts.pop()?.includes('read unavailable'));
    eq('BH31 no downloads for empty or failed reads', downloads.length, 0);

    const imported = { ...fixtures.noEmail, googleMapsUrl: 'import://b.example.it/2' };
    const maps = 'https://www.google.com/maps/place/Skipped?cid=0x5%3A0x6';
    const skipped = { ...fixtures.skipped, title: 'Skipped, "test"', googleMapsUrl: maps };
    wrapperImpl = async () => ({ status: 'success', businesses: [imported, skipped], total: 2 });
    await window.loadFailedBusinesses();
    const html = elements.failedBusinessesList.innerHTML;
    ok('BH29 imported website remains clickable', html.includes(`href="${imported.website}"`));
    ok('BH29 synthetic key is not a Maps link', !html.includes(imported.googleMapsUrl));
    ok('BH29 real Maps link retains its CID', html.includes(`href="${maps}"`));
    await window.exportFailedBusinesses();
    eq('BH31 one download on success', downloads.length, 1);
    const { header, rows } = parseCsv(await downloads[0].text());
    const reasons = new Map(rows.map(row => [row[0], row[header.indexOf('Error Reason')]]));
    eq('BH30 skipped URL with quoted title', reasons.get(skipped.title), 'skipped_invalid_url');
    eq('BH30 attempted site without email', reasons.get(imported.title), 'Scraped but no email found');

    // ── Timeout path: wrapper rejects every attempt → error state, no hang ──
    resetSpies(); resetElements();
    wrapperImpl = async () => { throw new Error('MESSAGE_TIMEOUT: Background not responding'); };
    const t0 = Date.now();
    await globalThis.window.loadFailedBusinesses(); // must resolve (never hang)
    const elapsed = Date.now() - t0;
    ok('s11aa timeout renders the error state (modal not hung)',
        elements.failedBusinessesList.innerHTML.includes('error-state'));
    ok('s11ab error state carries the CSP-safe Retry button (UI-4 convention)',
        elements.failedBusinessesList.innerHTML.includes('failedModalRetryBtn'));
    ok('s11ac error message surfaced to the user',
        elements.failedBusinessesList.innerHTML.includes('MESSAGE_TIMEOUT'));
    ok(`s11ad load settled in bounded time (${elapsed}ms < 20s)`, elapsed < 20000);
    eq('s11ae zero failure counts rendered on error', elements.failedTotalCount.textContent, 0);
}

// ═══════════════════════════════════════════════════════════════════════════
console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
process.exit(failed > 0 ? 1 : 0);

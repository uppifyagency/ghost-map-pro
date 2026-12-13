/**
 * N05 (2026-12-14): a Google block is recognised from the tab URL, in any
 * language, not only from English text on the page.
 *
 * Part 1: the pure predicate isGoogleBlockUrl (lib/googleBlock.js).
 * Part 2: the area-search zero-result audit reads the tab's final URL, so a
 * cell whose tab ended on google.it/sorry with an Italian page (no English
 * marker) is classified as blocked and feeds the breaker, which trips at 3.
 *
 * Run: node tests/run-n05-google-block-url-node.mjs
 */

import { installMockChromeStorage } from '../lib/swState.js';
import { isGoogleBlockUrl } from '../lib/googleBlock.js';

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

console.log('━━━ N05: isGoogleBlockUrl ━━━');
const blocked = [
    'https://www.google.com/sorry/index?continue=https://www.google.com/maps/search/ristorante/%4044.6,10.9,14z&q=EgQ',
    'https://www.google.it/sorry/index?continue=https://www.google.it/maps/search/pizzeria&hl=it&q=EgQ',
    'https://www.google.co.uk/sorry/index?continue=x',
    'https://www.google.com.br/sorry/index',
    'https://ipv4.google.com/sorry/index?continue=https://www.google.com/maps',
    'https://www.google.com/sorry',
    'https://www.google.com/recaptcha/api2/anchor?k=abc&hl=it',
    'https://www.google.it/recaptcha/enterprise/bframe?k=abc',
    'https://www.recaptcha.net/recaptcha/api2/anchor?k=abc',
    'HTTPS://WWW.GOOGLE.IT/sorry/index',
];
for (const url of blocked) ok(`blocked: ${url.slice(0, 70)}`, isGoogleBlockUrl(url) === true);

const notBlocked = [
    'https://www.google.com/maps/search/ristorante/@44.6,10.9,14z',
    'https://www.google.it/maps/place/Pizzeria+Da+Mario/@44.1,12.5,17z',
    'https://www.google.com/maps/search/sorry/@44.6,10.9,14z',
    'https://www.google.com/maps/search/recaptcha',
    'https://www.google.com/search?q=/sorry/index',
    'https://www.google.com/sorryabout',
    'https://example.com/sorry/index?continue=https://www.google.com',
    'https://shop.example.it/sorry/',
    'https://notgoogle.com/sorry/index',
    'https://google.com.evil.example/sorry/index',
    'https://www.google.com.evil.example/recaptcha/api2/anchor',
    'https://example.com/recaptcha/api2/anchor',
    'about:blank',
    '',
    'not a url',
    undefined,
    null,
];
for (const url of notBlocked) ok(`not blocked: ${String(url).slice(0, 70)}`, isGoogleBlockUrl(url) === false);

console.log('━━━ N05: zero-result audit reads the tab URL ━━━');
installMockChromeStorage();
const broadcasts = [];
globalThis.chrome.runtime = { id: 'test', sendMessage: async (msg) => { broadcasts.push(msg); } };
globalThis.chrome.windows = { remove: async () => {} };

const tabUrls = new Map();
globalThis.chrome.tabs = {
    remove: async () => {},
    get: async (tabId) => {
        if (!tabUrls.has(tabId)) throw new Error(`No tab with id: ${tabId}.`);
        return { id: tabId, url: tabUrls.get(tabId) };
    },
};
// Italian /sorry page: none of the English text markers, no recaptcha
// iframe, no #captcha node. Only the URL tells it apart.
const italianSorryBody = '<div>Il nostro sistema ha rilevato traffico insolito proveniente dalla tua rete di computer.</div>';
const pages = new Map();
globalThis.chrome.scripting = {
    executeScript: async ({ target, func }) => {
        const page = pages.get(target.tabId);
        if (!page) throw new Error(`No tab with id ${target.tabId}`);
        globalThis.document = page;
        try { return [{ result: func() }]; } finally { delete globalThis.document; }
    },
};
const mkPage = (title, html) => ({ title, body: { innerHTML: html }, querySelector: () => null });

const quiet = { log: console.log, warn: console.warn, error: console.error };
console.log = () => {}; console.warn = () => {}; console.error = () => {};
const mod = await import('../background/area-search.js');
console.log = quiet.log;
const { _auditZeroResultCell: audit, CaptchaDetector } = mod;

// Empty Maps cell: legitimately empty, must not count.
tabUrls.set(10, 'https://www.google.it/maps/search/ristorante/@42.35,13.39,14z');
pages.set(10, mkPage('Google Maps', 'Nessun risultato'));
ok('empty Maps cell is not blocked', await audit(10) === false);
ok('empty Maps cell does not feed the breaker', CaptchaDetector.consecutiveCaptchaHits === 0);

// Three Italian /sorry cells in a row, different Google domains.
const sorryUrls = [
    'https://www.google.it/sorry/index?continue=https://www.google.it/maps/search/ristorante&hl=it&q=EgQ',
    'https://www.google.com/sorry/index?continue=https://www.google.com/maps/search/bar&hl=it',
    'https://www.google.it/sorry/index?continue=https://www.google.it/maps/search/hotel&hl=it',
];
sorryUrls.forEach((url, i) => {
    tabUrls.set(20 + i, url);
    pages.set(20 + i, mkPage('https://www.google.it/sorry/index', italianSorryBody));
});
for (let i = 0; i < 3; i++) {
    ok(`Italian /sorry cell ${i + 1} is blocked`, await audit(20 + i) === true);
}
ok('breaker counter reached 3', CaptchaDetector.consecutiveCaptchaHits === 3, String(CaptchaDetector.consecutiveCaptchaHits));
ok('breaker is open after 3 blocked cells', CaptchaDetector.isCircuitOpen === true);
ok('captcha broadcast sent once', broadcasts.filter(m => m.action === 'area_search_captcha_detected').length === 1);

// Text markers stay as fallback when the URL is clean (or unreadable).
CaptchaDetector.consecutiveCaptchaHits = 0;
tabUrls.set(30, 'https://www.google.com/maps/search/x');
pages.set(30, mkPage('Google Maps', 'Our systems have detected unusual traffic from your computer network.'));
ok('English text marker still detected on a Maps URL', await audit(30) === true);
pages.set(31, mkPage('Google Maps', 'Our systems have detected unusual traffic'));
ok('text marker still detected when tabs.get fails', await audit(31) === true);

// A dead tab stays not-blocked (no throw).
ok('dead tab is not blocked and does not throw', await audit(999) === false);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

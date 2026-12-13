/**
 * N05 (2026-12-14): area search must accept Italian place names with
 * accents and apostrophes (Forlì, L'Aquila, Reggio nell'Emilia, Città di
 * Castello) and hand them unaltered, URL-encoded, to the geocoding request.
 * Control characters and markup stay rejected.
 *
 * Drives the real AreaSearch.start entry point with a mocked fetch: the
 * Nominatim URL it builds is captured and decoded back. Nominatim answers
 * with no results so the run never starts (status 'error', not
 * 'validation_failed').
 *
 * The Maps search URLs carry only keyword + coordinates, never the city
 * name, so the geocoding request is the one place the name has to survive.
 *
 * Run: node tests/run-n05-area-city-names-node.mjs
 */

import { installMockChromeStorage } from '../lib/swState.js';

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

installMockChromeStorage();
globalThis.chrome.runtime = { id: 'test', sendMessage: async () => {} };
globalThis.chrome.tabs = { remove: async () => {} };
globalThis.chrome.windows = { remove: async () => {} };

const fetched = [];
globalThis.fetch = async (url) => {
    fetched.push(String(url));
    return { ok: true, json: async () => [] };
};

// Silence the module's verbose logging; keep test output readable.
const quiet = { log: console.log, warn: console.warn, error: console.error };
console.warn = () => {}; console.error = () => {};
const { default: AreaSearch } = await import('../background/area-search.js');

async function start(city) {
    fetched.length = 0;
    console.log = () => {};
    try {
        return await AreaSearch.start({ city, radiusKm: 5, keywords: ['ristorante'], spacingKm: 10, parallelTabs: 1 });
    } finally {
        console.log = quiet.log;
    }
}

console.log('━━━ N05: accented and apostrophised city names reach geocoding intact ━━━');
const accepted = ['Forlì', "L'Aquila", "Reggio nell'Emilia", 'Città di Castello', 'L\u2019Aquila', 'Forli\u0300'];
for (const city of accepted) {
    const res = await start(city);
    ok(`${JSON.stringify(city)} passes validation`, res?.status === 'error' && res?.errorType !== 'validation_failed', res?.message);
    const url = fetched[0];
    ok(`${JSON.stringify(city)} is sent to Nominatim`, typeof url === 'string' && url.startsWith('https://nominatim.openstreetmap.org/search?'), url);
    if (url) {
        const parsed = new URL(url);
        ok(`${JSON.stringify(city)} decodes back unchanged from the request URL`, parsed.searchParams.get('q') === city, parsed.searchParams.get('q'));
        ok(`${JSON.stringify(city)} has no raw space or non-ASCII byte in the URL`, !/[^\x21-\x7E]/.test(url), url);
    }
}

console.log('━━━ N05: control characters and markup stay rejected ━━━');
const rejected = ['Forlì\n', 'Roma\tNord', 'Bari\u0000', 'Milano\u200B', '<script>alert(1)</script>', 'Roma"><img src=x>', 'Parma;DROP', 'a/b', 'Lecce\u202E', 'Pescara\u007F'];
for (const city of rejected) {
    const res = await start(city);
    ok(`${JSON.stringify(city)} is rejected by validation`, res?.errorType === 'validation_failed', JSON.stringify(res));
    ok(`${JSON.stringify(city)} never reaches the network`, fetched.length === 0);
}

console.log('━━━ N05: existing inputs still accepted ━━━');
// Names outside the hardcoded CITIES table, so every start stops at the
// mocked geocoder and the next start is not answered 'already_running'.
for (const city of ['Sassuolo', 'San Giovanni in Persiceto', 'Rimini, Italy', 'Saint-Vincent']) {
    const res = await start(city);
    ok(`${JSON.stringify(city)} passes validation and reaches geocoding`, res?.status === 'error' && fetched.length === 1, JSON.stringify(res));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

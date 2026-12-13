/**
 * N07: a discovered card carries placeId and place coordinates from its own
 * href when the Maps state map does not cover it, without extra requests.
 * Run: node tests/run-n07-card-href-ids-node.mjs
 *
 * Drives the real DOMObserver.extractBusinessData. Only the DOM seam is
 * stubbed (element/container and selectorEngine.extractAll), the state map
 * is filled through the real `gmp:state-map` message listener.
 * Hrefs are real in shape, synthetic in content.
 */

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { getMapsCid } from '../lib/urlNormalizer.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
function check(name, cond, detail = '') {
    if (cond) { passed++; console.log(`  ✓ ${name}`); }
    else { failed++; console.log(`  ✗ ${name}${detail ? ` :: ${detail}` : ''}`); }
}

globalThis.chrome = {
    runtime: {
        id: 'test-extension-id',
        lastError: undefined,
        sendMessage: (msg, cb) => { if (typeof cb === 'function') cb({ ok: true }); },
        getManifest: () => ({ version: '9.99.0' }),
        getURL: (p) => `chrome-extension://test/${p}`,
        onMessage: { addListener: () => {} },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
};
const lsStore = new Map();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
        getItem: (k) => lsStore.has(k) ? lsStore.get(k) : null,
        setItem: (k, v) => { lsStore.set(k, String(v)); },
        removeItem: (k) => { lsStore.delete(k); },
        clear: () => lsStore.clear(),
    },
});
globalThis.document = { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} };
globalThis.location = { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/uffici+comunali' };
const winListeners = new Set();
globalThis.window = {
    addEventListener: (type, fn) => { if (type === 'message') winListeners.add(fn); },
    removeEventListener: (type, fn) => { winListeners.delete(fn); },
    postMessage: (data) => { outgoingPosts.push(data); },
};
const outgoingPosts = [];
globalThis.window.location = globalThis.location;

const { DOMObserver } = await import(pathToFileURL(join(ROOT, 'content/gmb/observer.js')).href);
globalThis.window.__gmpEnableDetailFetch = true;   // detail fetch armed, as in production

// Card with the phone already in the DOM: the detail fetch is never fired for it.
function makeObserver(stateBusinesses = null) {
    const obs = new DOMObserver({}, () => {});
    obs.selectorEngine = {
        extractAll: () => ({ title: 'Comune di Prova', phone: '02 1234 5678', address: 'Via Roma 1', category: 'Municipio' }),
    };
    if (stateBusinesses) {
        obs._setupStateMapListener();
        [...winListeners].forEach(fn => fn({
            origin: globalThis.location.origin,
            data: { type: 'gmp:state-map', payload: { map: {}, businesses: stateBusinesses, size: 0, phoneSize: 0, ts: 1 } },
        }));
    }
    return obs;
}
const container = { innerText: 'Comune di Prova\nMunicipio · Via Roma 1\n02 1234 5678' };
const element = { closest: () => container };

const CID = '0x4786c1a5b2c3d4e5:0x9f8e7d6c5b4a3210';
const longHref = (lat, lng) =>
    `https://www.google.com/maps/place/Comune+di+Prova/data=!4m7!3m6!1s${CID}!8m2!3d${lat}!4d${lng}!16s%2Fg%2F11abc123!19sChIJAbCdEfGhIjKlMnOpQrStUv`;

console.log('\n━━━ N07: ids and place coordinates from the card href ━━━');

{
    const url = longHref('45.4642035', '9.189982');
    const obs = makeObserver();
    const b = await obs.extractBusinessData(element, url);
    check('long href, no state: latitude from !3d', b?.latitude === 45.4642035, `got ${b?.latitude}`);
    check('long href, no state: longitude from !4d', b?.longitude === 9.189982, `got ${b?.longitude}`);
    check('long href, no state: placeId from !19s', b?.placeId === 'ChIJAbCdEfGhIjKlMnOpQrStUv', `got ${b?.placeId}`);
    check('long href, no state: record URL keeps the hex CID (db derives mapsCid from it)',
        getMapsCid(b?.googleMapsUrl)?.toLowerCase() === CID, `got ${b?.googleMapsUrl}`);
    obs._maybeFireDetailFetch(b, undefined);
    check('long href, no state: phone from DOM, so no detail request posted', !!b?.phone && outgoingPosts.length === 0,
        `phone=${b?.phone} posts=${JSON.stringify(outgoingPosts)}`);
}

{
    // Viewport-only href: `@lat,lng,zoom` is the map centre, never the business position.
    const url = `https://www.google.com/maps/place/Comune+di+Prova/@45.0703,7.6869,15z/data=!4m5!3m4!1s${CID}!16s%2Fg%2F11abc123`;
    const b = await makeObserver().extractBusinessData(element, url);
    check('@lat,lng only: no latitude assigned', b?.latitude === undefined, `got ${b?.latitude}`);
    check('@lat,lng only: no longitude assigned', b?.longitude === undefined, `got ${b?.longitude}`);
}

{
    // Both segments: the place pin wins, the viewport centre is ignored.
    const url = `https://www.google.com/maps/place/Comune+di+Prova/@45.0703,7.6869,15z/data=!4m7!3m6!1s${CID}!8m2!3d45.4642!4d9.19!16s%2Fg%2F11abc123!19sChIJAbCdEfGhIjKlMnOpQrStUv`;
    const b = await makeObserver().extractBusinessData(element, url);
    check('@ and !3d!4d: latitude is the place pin', b?.latitude === 45.4642, `got ${b?.latitude}`);
    check('@ and !3d!4d: longitude is the place pin', b?.longitude === 9.19, `got ${b?.longitude}`);
}

{
    const url = 'https://www.google.com/maps/place/Comune+di+Prova';
    const b = await makeObserver().extractBusinessData(element, url);
    check('href without ids: record still produced', b?.title === 'Comune di Prova');
    check('href without ids: no placeId/latitude/longitude',
        b?.placeId === undefined && b?.latitude === undefined && b?.longitude === undefined,
        JSON.stringify({ p: b?.placeId, la: b?.latitude, lo: b?.longitude }));
}

{
    const b = await makeObserver().extractBusinessData(element, longHref('95.1', '9.19'));
    check('out-of-range latitude in href: pair discarded',
        b?.latitude === undefined && b?.longitude === undefined, JSON.stringify({ la: b?.latitude, lo: b?.longitude }));
    const b2 = await makeObserver().extractBusinessData(element, longHref('45.1', '-181.5'));
    check('out-of-range longitude in href: pair discarded',
        b2?.latitude === undefined && b2?.longitude === undefined, JSON.stringify({ la: b2?.latitude, lo: b2?.longitude }));
}

{
    const obs = makeObserver({ [CID]: { placeId: 'ChIJStateWins', latitude: 41.9028, longitude: 12.4964 } });
    const b = await obs.extractBusinessData(element, longHref('45.4642', '9.19'));
    check('state present: state latitude wins over href', b?.latitude === 41.9028, `got ${b?.latitude}`);
    check('state present: state longitude wins over href', b?.longitude === 12.4964, `got ${b?.longitude}`);
    check('state present: state placeId wins over href', b?.placeId === 'ChIJStateWins', `got ${b?.placeId}`);
}

{
    // State covers the card but its coordinates are implausible (forged/drifted): href fills them.
    const obs = makeObserver({ [CID]: { latitude: 9999, longitude: 9999 } });
    const b = await obs.extractBusinessData(element, longHref('45.4642', '9.19'));
    check('state coords implausible: href fills latitude', b?.latitude === 45.4642, `got ${b?.latitude}`);
    check('state coords implausible: href fills longitude', b?.longitude === 9.19, `got ${b?.longitude}`);
    check('state without placeId: href fills placeId', b?.placeId === 'ChIJAbCdEfGhIjKlMnOpQrStUv', `got ${b?.placeId}`);
}

{
    // _idsFromUrl (detail-fetch contract) is unchanged: still null unless every id is present.
    const obs = makeObserver();
    const full = obs._idsFromUrl(longHref('45.4642', '9.19'));
    check('_idsFromUrl full href: all ids', full && full.cid === CID && full.fid === '/g/11abc123'
        && full.placeId === 'ChIJAbCdEfGhIjKlMnOpQrStUv' && full.lat === 45.4642 && full.lng === 9.19, JSON.stringify(full));
    check('_idsFromUrl without !3d!4d: null',
        obs._idsFromUrl(`https://www.google.com/maps/place/X/@45.07,7.68,15z/data=!4m5!3m4!1s${CID}!16s%2Fg%2F11abc123!19sChIJx`) === null);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

/**
 * SEC-01 regression — the MAIN-world detail-fetcher must reject forged
 * postMessage payloads before driving an authenticated /maps/preview/place
 * fetch. placeId, lat and lng are interpolated RAW into the URL, so a hostile
 * same-page script could otherwise inject arbitrary query state.
 *
 * This loads the REAL detail-fetcher.js IIFE (no replica) with shimmed
 * MAIN-world globals and exercises the validator it exposes on
 * window.__ghostMapValidateDetailPayload. Inputs use the EXACT shape that
 * content/gmb/observer.js:_idsFromUrl emits, so a too-strict validator (which
 * would silently kill coordinate enrichment) fails this test.
 *
 * Run: node tests/run-detail-fetcher-payload-validation-sec01-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'content/gmb/detail-fetcher.js'), 'utf8');

// Shim the globals the IIFE touches at load time; built-ins (console,
// performance, setTimeout, AbortController, ...) resolve to Node's.
const win = { addEventListener() {}, removeEventListener() {}, postMessage() {} };
const loc = { origin: 'https://www.google.com', href: 'https://www.google.com/maps' };
const chromeShim = { runtime: { id: 'test', getURL: (p) => p } };
const fetchShim = () => Promise.resolve({ ok: true, text: () => Promise.resolve('') });

new Function('window', 'location', 'chrome', 'fetch', src)(win, loc, chromeShim, fetchShim);

const isValid = win.__ghostMapValidateDetailPayload;

let pass = 0, fail = 0;
const ok = (label, cond) => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}`); }
};

console.log('\n=== SEC-01: validator was exposed by the REAL IIFE ===');
ok('window.__ghostMapValidateDetailPayload is a function', typeof isValid === 'function');

// The exact shape observer.js:_idsFromUrl emits.
const legit = {
    cid: '0x477fe3c677068569:0xb8581f2aed4fc63',
    fid: '/g/11abc_def',
    placeId: 'ChIJrTLr-GyuEmsRBfy61i59si0',
    lat: 41.9028, lng: 12.4964, query: 'place',
};

console.log('\n=== SEC-01: legitimate observer payloads are accepted (no false-reject) ===');
ok('accepts legit payload (KG-mid fid /g/…)', isValid(legit) === true);
ok('accepts legit payload (hex fid /0x..:0x..)', isValid({ ...legit, fid: '/0x477fe3c677068569:0xb8581f2aed4fc63' }) === true);
ok('accepts boundary coordinates (-90, 180)', isValid({ ...legit, lat: -90, lng: 180 }) === true);
ok('accepts negative coordinates', isValid({ ...legit, lat: -33.8688, lng: -151.2093 }) === true);

console.log('\n=== SEC-01: forged / malformed payloads are rejected ===');
ok('rejects null', isValid(null) === false);
ok('rejects non-object', isValid('x') === false);
ok('rejects lat as string', isValid({ ...legit, lat: '41.9' }) === false);
ok('rejects lat out of range', isValid({ ...legit, lat: 999 }) === false);
ok('rejects lng out of range', isValid({ ...legit, lng: -1000 }) === false);
ok('rejects NaN lat', isValid({ ...legit, lat: NaN }) === false);
ok('rejects placeId with & (raw-interpolated injection)', isValid({ ...legit, placeId: 'ChIJ&q=evil' }) === false);
ok('rejects placeId with ! (pb delimiter injection)', isValid({ ...legit, placeId: 'ChIJ!1sevil' }) === false);
ok('rejects oversized placeId', isValid({ ...legit, placeId: 'A'.repeat(300) }) === false);
ok('rejects cid object', isValid({ ...legit, cid: {} }) === false);
ok('rejects malformed cid', isValid({ ...legit, cid: 'evil' }) === false);
ok('rejects fid with & injection', isValid({ ...legit, fid: '/g&inject=1' }) === false);
ok('rejects fid with newline (log/parse injection)', isValid({ ...legit, fid: '/g/abc\n' }) === false);
ok('rejects missing lng (presence still enforced)', isValid({ cid: legit.cid, fid: legit.fid, placeId: legit.placeId, lat: 41.9 }) === false);

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

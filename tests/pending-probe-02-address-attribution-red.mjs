#!/usr/bin/env node
/**
 * PROBE-02 RED TEST — document-wide address match can cross a place boundary.
 *
 * PARKED, AND DELIBERATELY NOT NAMED `run-*.mjs`. tests/run-all-node.mjs
 * discovers runners by the /^run-.*\.mjs$/ filename pattern (line 41), by
 * filesystem walk rather than by git, so a `run-` prefix here would turn
 * `npm test` red on every machine and in every workflow. Run it by hand:
 *   node tests/pending-probe-02-address-attribution-red.mjs
 * Rename it back to `run-…` only once it passes, which happens when the
 * parser moves to the service worker and anchors extraction on json[6]
 * where json[6][10] === the requested CID.
 *
 * This is intentionally RED against today's content/gmb/detail-fetcher.js.
 * The body is pinned in this file so the test is offline and adds no production
 * behavior. It is a minimized, valid XSSI/JSON-shaped fixture that models the
 * multi-place payload class seen in PROBE-02, with an adversarial foreign ZIP
 * tuple before the requested place. It is a regression probe for the latent
 * first-match hazard, not a claim that the 20 live bodies all misattributed.
 * Requested CID: 0x4786c1da59e3399d:0x34f327a0f46646c8 (Via Pasteria - Arco
 * Delle Pace). Rendered Maps ground truth was
 * "Piazza Sempione, 6, 20154 Milano MI"; this parser's address value is the
 * street line, so the assertion uses "Piazza Sempione, 6".
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FETCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'detail-fetcher.js');
const REQUEST_ID = 'probe-02-red-address';
const TARGET = {
    cid: '0x4786c1da59e3399d:0x34f327a0f46646c8',
    fid: '/g/11vrzklfph',
    placeId: 'ChIJnTnjWdrBhkcRyEZm9KAn8zQ',
    lat: 45.476509,
    lng: 9.172266,
};
const GROUND_TRUTH_STREET = 'Piazza Sempione, 6';

// Pinned offline fixture. The first ZIP tuple is deliberately foreign; the
// requested target tuple follows it and carries the target CID.
const FIXTURE_BODY = String.raw`)]}'
[null,[
  ["0x4786c1b7ec647dcb:0x1eaa8119c2b12645","Neighbour Fixture",["Via Sempione, 99","20154 Milano MI"]],
  ["0x4786c1da59e3399d:0x34f327a0f46646c8","Via Pasteria - Arco Delle Pace",["Via Pasteria - Arco Delle Pace","Piazza Sempione, 6","20154 Milano MI"]]
]]`;

function runRealFetcher() {
    return new Promise((resolve, reject) => {
        const listeners = {};
        const sandbox = {};
        let sourceWindow = sandbox;
        const mockFetch = () => Promise.resolve({
            status: 200,
            headers: { get: (header) => /^content-type$/i.test(header) ? 'application/json; charset=UTF-8' : null },
            text: () => Promise.resolve(FIXTURE_BODY),
        });

        Object.assign(sandbox, {
            window: sandbox,
            globalThis: sandbox,
            self: sandbox,
            console,
            Date,
            JSON,
            Object,
            Array,
            Set,
            Map,
            WeakSet,
            Math,
            parseInt,
            parseFloat,
            Number,
            String,
            Boolean,
            RegExp,
            Error,
            Promise,
            Symbol,
            setTimeout: (fn, ms) => setTimeout(fn, ms),
            clearTimeout: (timer) => clearTimeout(timer),
            performance: { now: () => Date.now() },
            AbortController,
            DOMException,
            fetch: mockFetch,
            location: { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/probe-02' },
            localStorage: { getItem: (key) => key === 'gmp.detailFetchEnabled' ? '1' : null, setItem() {} },
        });
        sandbox.addEventListener = (type, fn) => {
            (listeners[type] ||= []).push(fn);
        };
        sandbox.removeEventListener = (type, fn) => {
            listeners[type] = (listeners[type] || []).filter((item) => item !== fn);
        };
        sandbox.postMessage = (data, origin) => {
            const event = { source: sourceWindow, data, origin };
            for (const listener of listeners.message || []) {
                try { listener(event); } catch { /* The production listener owns its errors. */ }
            }
        };

        const hardTimeout = setTimeout(
            () => reject(new Error('no gmp:detail:response within 8s')),
            8000,
        );
        sandbox.addEventListener('message', (event) => {
            if (event.data?.type === 'gmp:detail:response' && event.data.id === REQUEST_ID) {
                clearTimeout(hardTimeout);
                resolve(event.data);
            }
        });

        try {
            vm.createContext(sandbox);
            sourceWindow = vm.runInContext('globalThis', sandbox);
            vm.runInContext(readFileSync(FETCHER_SRC, 'utf8'), sandbox, { filename: 'detail-fetcher.js' });
            sandbox.postMessage({
                type: 'gmp:detail:request',
                id: REQUEST_ID,
                payload: TARGET,
            }, sandbox.location.origin);
        } catch (error) {
            clearTimeout(hardTimeout);
            reject(error);
        }
    });
}

let response;
try {
    response = await runRealFetcher();
} catch (error) {
    console.log(`  ❌ response path: ${error.message}`);
    process.exit(1);
}

const actual = response.fields?.address;
const passed = response.ok === true && actual === GROUND_TRUTH_STREET;
if (passed) {
    console.log(`  ✅ known CID address matches ground truth: ${JSON.stringify(actual)}`);
} else {
    console.log(`  ❌ known CID address matches ground truth: expected ${JSON.stringify(GROUND_TRUTH_STREET)}, got ${JSON.stringify(actual)}`);
}
console.log(`\nRESULT: ${passed ? 1 : 0} passed, ${passed ? 0 : 1} failed`);
process.exit(passed ? 0 : 1);

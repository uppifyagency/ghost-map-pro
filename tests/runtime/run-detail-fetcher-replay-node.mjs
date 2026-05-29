/**
 * RUNTIME VERIFICATION — Seam #2: DETAIL-FETCHER REPLAY (frozen /preview/place body).
 *
 *   Run:    node tests/runtime/run-detail-fetcher-replay-node.mjs
 *   Update baseline:  GMP_UPDATE_BASELINE=1 node tests/runtime/run-detail-fetcher-replay-node.mjs
 *
 * SAME PHILOSOPHY AS run-watcher-replay-node.mjs, NEXT SEAM.
 * ─────────────────────────────────────────────────────────
 * The detail-fetcher (content/gmb/detail-fetcher.js) enriches list-cards by GET-ing
 * the reverse-engineered `/maps/preview/place` endpoint and regex-parsing the body
 * for phone/address/website/rating/hours. The legacy `run-detail-fields-parser-node.mjs`
 * tests a COPY of that regex parser against isolated slices (the LAST-SYNCED problem).
 *
 * This runner loads the REAL detail-fetcher.js verbatim into a Node `vm`, then mocks
 * the ONLY thing that can't run offline — the network `fetch` — to return a FROZEN
 * /preview/place body captured live from Maps. Everything else is real:
 *   - the public message contract (`gmp:detail:request` → `gmp:detail:response`),
 *   - the concurrency dispatcher + jitter,
 *   - `buildDetailUrl`, and crucially the real `extractFieldsFromBody` regex parser.
 *
 * The assertions are GOLDEN ANCHORS taken from an INDEPENDENT oracle: the same
 * business's fields as parsed by the JSPB list-card parser (captured into the fixture's
 * `groundTruth`). So this cross-checks the fragile regex parser against the structural
 * JSPB parser — if a regex anchor regresses or Google moves the field, the value
 * diverges from ground truth and this goes red. No copy; if detail-fetcher.js changes
 * how it extracts a field, THIS exercises the change.
 *
 * Fixture: tests/runtime/fixtures/preview-place-san-giorgio-2026-05-29.json
 * Baseline: tests/runtime/detail-fetcher-baseline.json
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FETCHER_SRC = join(__dirname, '..', '..', 'content', 'gmb', 'detail-fetcher.js');
const FIXTURE = join(__dirname, 'fixtures', 'preview-place-san-giorgio-2026-05-29.json');
const BASELINE = join(__dirname, 'detail-fetcher-baseline.json');

let passed = 0, failed = 0;
const check = (label, cond) => {
  if (cond) { passed++; console.log(`  ✅ ${label}`); }
  else { failed++; console.log(`  ❌ ${label}`); }
};
const checkEq = (label, actual, expected) => {
  const eq = JSON.stringify(actual) === JSON.stringify(expected);
  if (eq) { passed++; console.log(`  ✅ ${label}`); }
  else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};

const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const body = fixture.body;
const gt = fixture.groundTruth;
const ids = fixture.identifiers;

/**
 * Run the REAL detail-fetcher source in a vm with the network mocked. Returns a
 * Promise of the captured gmp:detail:response payload, or rejects on hard timeout
 * (so a regression that breaks the response path fails LOUD, never hangs CI).
 */
function runFetcherAgainstBody(responseBody) {
  return new Promise((resolve, reject) => {
    const listeners = {};
    const sandbox = {};
    // The detail-fetcher's message handlers guard on `event.source !== window`.
    // Under vm.createContext the contextified global is NOT identical to the host
    // `sandbox` object, so passing `sandbox` as source fails that guard and the
    // handler silently returns. We capture the REAL context global (below) and use
    // it as the message source so the guard passes — faithfully, not by patching it.
    let srcRef = sandbox;

    // The only mock: the network. Returns a Response-like object carrying the
    // frozen body. fetchWithTimeout() does `.finally(clearTimeout)` so the 10s
    // abort timer is cleared as soon as this resolves.
    let lastFetchUrl = null;
    const mockFetch = (url) => {
      lastFetchUrl = url;
      return Promise.resolve({
        status: 200,
        headers: { get: (h) => (/^content-type$/i.test(h) ? 'application/json; charset=UTF-8' : null) },
        text: () => Promise.resolve(responseBody),
      });
    };

    Object.assign(sandbox, {
      window: sandbox, globalThis: sandbox, self: sandbox,
      console, Date, JSON, Object, Array, Set, Map, WeakSet, Math,
      parseInt, parseFloat, Number, String, Boolean, RegExp, Error, Promise, Symbol,
      // Real timers — jitter()/backoff await setTimeout; no-op would deadlock the await.
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (t) => clearTimeout(t),
      performance: { now: () => Date.now() },
      AbortController, DOMException,
      fetch: mockFetch,
      location: { origin: 'https://www.google.com', href: 'https://www.google.com/maps/search/pizzerie+milano' },
      localStorage: { getItem: () => null, setItem() {} },
    });
    sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
    sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
    sandbox.postMessage = (data, origin) => {
      const evt = { source: srcRef, data, origin };
      (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch (e) { /* ignore */ } });
    };

    // Hard guard: a regression in the response path must fail LOUD, never hang CI.
    const REQ_ID = 'replay-1';
    const hardTimeout = setTimeout(
      () => reject(new Error('no gmp:detail:response within 8s — response path broke')), 8000);

    // Capture the response BEFORE running the source / sending the request.
    sandbox.addEventListener('message', (e) => {
      if (e && e.data && e.data.type === 'gmp:detail:response' && e.data.id === REQ_ID) {
        clearTimeout(hardTimeout);
        resolve({ resp: e.data, lastFetchUrl });
      }
    });

    vm.createContext(sandbox);
    srcRef = vm.runInContext('globalThis', sandbox); // the real context global (=== window inside)
    vm.runInContext(readFileSync(FETCHER_SRC, 'utf8'), sandbox, { filename: 'detail-fetcher.js' });

    // Drive the real public API: observer (ISOLATED) → detail-fetcher (MAIN).
    sandbox.postMessage({
      type: 'gmp:detail:request',
      id: REQ_ID,
      payload: { cid: ids.cid, fid: ids.fid, placeId: ids.placeId, lat: ids.lat, lng: ids.lng },
    }, sandbox.location.origin);
  });
}

console.log(`\n[replay] real source: content/gmb/detail-fetcher.js`);
console.log(`[replay] frozen fixture: ${fixture.business} /preview/place @ ${fixture.capturedAt} (${fixture.bodyLen} chars)\n`);

let result;
try {
  result = await runFetcherAgainstBody(body);
} catch (e) {
  console.log(`  ❌ ${e.message}`);
  console.log(`\nRESULT: ${passed} passed, ${failed + 1} failed`);
  process.exit(1);
}

const { resp, lastFetchUrl } = result;
const fields = resp.fields || {};

console.log('── Message contract + request path ──');
check('gmp:detail:response received', !!resp);
check('response.ok === true (200 + XSSI body parsed)', resp.ok === true);
check('buildDetailUrl hit /maps/preview/place with the CID', !!lastFetchUrl && lastFetchUrl.includes('/maps/preview/place') && lastFetchUrl.includes(encodeURIComponent(ids.cid)));

console.log('\n── Golden anchors: regex parser vs independent JSPB oracle ──');
// Phone: extractFieldsFromBody prefers the E.164 "+CC ..." form → equals groundTruth.phoneE164.
checkEq('  phone (E.164 wins)', fields.phone, gt.phoneE164);
// Website: first non-google https URL → exact business site.
checkEq('  website', fields.website, gt.website);
// Address: regex captures the STREET portion; ground-truth addressFormatted starts with it.
check(`  address is the street prefix of "${gt.addressFormatted}"`,
  typeof fields.address === 'string' && fields.address.length > 3 && gt.addressFormatted.startsWith(fields.address));
// Hours: cluster-detection finds all 7 day-keys for an open business.
check('  hours: 7 day-keys clustered (hoursDaysFound === 7)', fields.hoursDaysFound === 7);
check('  hours: raw block captured', typeof fields.hoursRaw === 'string' && fields.hoursRaw.length > 20);

// KNOWN GAP surfaced by this seam test (NOT asserted as must-pass; tracked via the
// presence-baseline below). The rating extractor anchors on `null,null,null,<r>,<n>`
// (3 nulls). San Giorgio's body serializes the rating as `"€€€",null,null,4.8,3910`
// (price-range + 2 nulls), so the regex misses it. The independent JSPB oracle has
// rating=4.8 / reviewCount=3910 → the regex parser DIVERGES from ground truth here.
// Reported as a finding; fixing detail-fetcher.js is a separate, reviewed change.
if (fields.rating == null && gt.rating != null) {
  console.log(`  ⚠ KNOWN GAP: rating not extracted (oracle=${gt.rating}); regex needs 3 nulls, body has price+2 nulls`);
}
if (fields.reviewCount == null && gt.reviewCount != null) {
  console.log(`  ⚠ KNOWN GAP: reviewCount not extracted (oracle=${gt.reviewCount})`);
}

// ── Field-presence map (canary) ──
const presence = {
  phone: fields.phone != null, address: fields.address != null, website: fields.website != null,
  rating: fields.rating != null, reviewCount: fields.reviewCount != null, hoursRaw: fields.hoursRaw != null,
};

if (process.env.GMP_UPDATE_BASELINE === '1') {
  writeFileSync(BASELINE, JSON.stringify({
    note: 'Baseline for detail-fetcher replay. presence = which fields the REAL regex parser extracts from the frozen /preview/place body. A field flipping true→false means a regex anchor regressed or Google moved the field. Anchors = exact values from the independent JSPB oracle. Regenerate with GMP_UPDATE_BASELINE=1.',
    business: fixture.business, capturedAt: fixture.capturedAt,
    presence,
    anchors: { phone: gt.phoneE164, website: gt.website, rating: gt.rating, reviewCount: gt.reviewCount, addressFormatted: gt.addressFormatted },
  }, null, 2) + '\n');
  console.log(`\n[replay] baseline written to ${BASELINE}`);
  console.log(`RESULT: baseline updated — re-run without GMP_UPDATE_BASELINE to assert.`);
  process.exit(0);
}

if (!existsSync(BASELINE)) {
  console.log(`\n[replay] FATAL: ${BASELINE} missing — seed it with GMP_UPDATE_BASELINE=1 first.`);
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));
console.log('\n── Field-presence drift vs baseline (canary) ──');
for (const k of Object.keys(baseline.presence)) {
  const was = baseline.presence[k];
  const now = !!presence[k];
  // A field that the baseline says is present must stay present (frozen input).
  check(`presence[${k}] === ${was}`, now === was);
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * RUNTIME VERIFICATION — Leg 2 of 3: DETERMINISTIC REPLAY (frozen fixture).
 *
 *   Run:    node tests/runtime/run-watcher-replay-node.mjs
 *   Update baseline:  GMP_UPDATE_BASELINE=1 node tests/runtime/run-watcher-replay-node.mjs
 *
 * WHAT MAKES THIS DIFFERENT FROM THE OTHER 79 NODE RUNNERS
 * ────────────────────────────────────────────────────────
 * The legacy `run-*-node.mjs` runners test a *copy* of production logic
 * (the `LAST-SYNCED` marker) — 55 of 80 do. A copy can silently drift from
 * the real file. This runner instead loads the REAL production source
 *   content/gmb/maps-state-watcher.js
 * verbatim from disk, executes it inside a Node `vm` with a minimal browser
 * (`window`) shim, feeds it a FROZEN JSPB payload captured live from Google
 * Maps, and asserts the businesses the real parser emits. No copy. If a
 * future edit breaks an `extract*` function or moves a JSPB index, THIS
 * goes red — because it ran the actual code.
 *
 * The frozen fixture makes it deterministic & CI-able (no browser, no
 * network). Its companion — `build-live-probe.mjs` / the Chrome-MCP live
 * probe — guards the OTHER failure mode (Google changing the schema so the
 * frozen fixture goes stale). Together: replay catches OUR regressions,
 * the live probe + canary catches THEIR schema drift.
 *
 * Fixture: tests/runtime/fixtures/maps-jspb-pizzerie-milano-2026-05-29.json
 * Baseline: tests/runtime/watcher-fieldmap-baseline.json (shared with live probe)
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WATCHER_SRC = join(__dirname, '..', '..', 'content', 'gmb', 'maps-state-watcher.js');
const FIXTURE = join(__dirname, 'fixtures', 'maps-jspb-pizzerie-milano-2026-05-29.json');

// The fixture is a private Maps capture, gitignored (real businesses). Without
// it this runner has nothing to replay: report SKIP (exit 77), not ENOENT.
if (!existsSync(FIXTURE)) {
  console.log(`SKIP: private fixture absent (${FIXTURE})`);
  process.exit(77);
}
const BASELINE = join(__dirname, 'watcher-fieldmap-baseline.json');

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

// ── Build a minimal browser shim. window === globalThis (as in a real page),
//    so the source's bare globals (location, history, setInterval, …) and its
//    `window.*` accesses resolve to the same object.
function runWatcherAgainstState(state) {
  const listeners = {};
  const sandbox = {};
  Object.assign(sandbox, {
    window: sandbox, globalThis: sandbox, self: sandbox,
    console, Date, JSON, Object, Array, WeakSet, Set, Map, Math, parseInt, parseFloat, Number, String, Boolean, RegExp, Error,
    // Timers are no-ops: we drive `tick()` explicitly via a request message and
    // do NOT want the 4s poll / 5s integrity interval / 1.5s auto-reload defer
    // to keep the Node process alive or attempt navigation.
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    Event: class { constructor(type) { this.type = type; } },
    location: {
      origin: 'https://www.google.com',
      href: 'https://www.google.com/maps/search/pizzerie+milano',
      pathname: '/maps/search/pizzerie+milano', hash: '',
      replace() {}, reload() {}
    },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    APP_INITIALIZATION_STATE: state
  });
  sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
  sandbox.dispatchEvent = (evt) => { (listeners[evt.type] || []).forEach(fn => { try { fn(evt); } catch {} }); return true; };
  sandbox.postMessage = (data, origin) => {
    const evt = { source: sandbox, data, origin };
    (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch {} });
  };

  // Register the capture BEFORE running the source. The watcher registers its
  // own message handler (line 589) and then calls tick() at bootstrap (line
  // 858), which posts gmp:state-map synchronously. Our listener must already be
  // in place to catch that bootstrap post.
  const captured = [];
  sandbox.addEventListener('message', (e) => {
    if (e && e.data && e.data.type === 'gmp:state-map') captured.push(e.data.payload);
  });

  vm.createContext(sandbox);
  const src = readFileSync(WATCHER_SRC, 'utf8');
  vm.runInContext(src, sandbox, { filename: 'maps-state-watcher.js' });

  // Belt-and-suspenders: also exercise the request→tick→post path explicitly.
  sandbox.postMessage({ type: 'gmp:state-map-request' }, sandbox.location.origin);
  return { payload: captured[0] || null, installed: !!sandbox.__gmpMapsStateWatcherInstalled };
}

// ── Load fixture, reconstruct the state shape the watcher expects.
const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
// findJspbPayload walks `state` for a long XSSI-prefixed string; wrapping the
// raw payload in an array reproduces APP_INITIALIZATION_STATE faithfully enough
// for the parser (it only cares that the blob is reachable).
const state = [fixture.jspb];

console.log(`\n[replay] real source: content/gmb/maps-state-watcher.js`);
console.log(`[replay] frozen fixture: ${fixture.query} @ ${fixture.capturedAt} (${fixture.jspbLength} chars)\n`);

const { payload, installed } = runWatcherAgainstState(state);

check('watcher source installed (window guard set)', installed);
check('a gmp:state-map payload was emitted', !!payload);

if (!payload) {
  console.log(`\n[replay] FATAL: real source produced no payload from the frozen fixture.`);
  console.log(`         Either the source no longer extracts from this shape, or the shim is incomplete.`);
  console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
  process.exit(1);
}

const biz = Object.values(payload.businesses);
const n = biz.length;
const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;

// ── Per-field coverage as fractions (the canary baseline).
const fieldKeys = Object.keys(biz[0] || {});
const fieldCoverage = {};
for (const k of fieldKeys) {
  const cnt = biz.filter(b => b[k] != null && !(Array.isArray(b[k]) && b[k].length === 0)).length;
  fieldCoverage[k] = +(cnt / n).toFixed(3);
}

// ── Golden anchors: businesses hand-verified from the live capture (2026-05-29).
//    These pin EXACT parser output for known inputs — exact because the fixture
//    is frozen. (Live drift is handled by the invariant probe, not here.)
const byCid = Object.fromEntries(biz.map(b => [b.cid, b]));
const anchors = {
  'San Giorgio': {
    cid: '0x4786c6c6f9e3a64f:0x2e966149ca6c426b',
    placeId: 'ChIJT6bj-cbGhkcRa0Jsyklhli4',
    phoneE164: '+39 02 9194 7840', rating: 4.8, city: 'Milano MI', cat: 'Pizzeria'
  },
  "Nàpiz' Pizzeria Milano": {
    cid: '0x4786c7ed1e1d3a9f:0xa52b4a98a2bd17c7',
    placeId: 'ChIJnzodHu3HhkcRxxe9ophKK6U',
    phoneE164: '+39 02 3943 5143'
  },
  'Mani in Pasta': {
    cid: '0x4786c19359126e15:0x2797dfe4c7ad7f12',
    placeId: 'ChIJFW4SWZPBhkcREn-tx-Tflyc',
    phoneE164: '+39 334 288 7151'
  }
};

if (process.env.GMP_UPDATE_BASELINE === '1') {
  const baseline = {
    note: 'Baseline for runtime watcher verification (replay + live canary). Coverage = fraction of businesses with a non-null value for that field in the frozen fixture. Regenerate with GMP_UPDATE_BASELINE=1.',
    generatedFrom: fixture.query,
    capturedAt: fixture.capturedAt,
    expectedSize: n,
    expectedPhoneSize: payload.phoneSize,
    fieldCoverage,
    anchors
  };
  writeFileSync(BASELINE, JSON.stringify(baseline, null, 2) + '\n');
  console.log(`\n[replay] baseline written to ${BASELINE} (size=${n}, phoneSize=${payload.phoneSize})`);
  console.log(`RESULT: baseline updated — re-run without GMP_UPDATE_BASELINE to assert.`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE, 'utf8'));

console.log('\n── Structural invariants ──');
check(`size === ${baseline.expectedSize} (frozen)`, n === baseline.expectedSize);
check(`phoneSize === ${baseline.expectedPhoneSize} (frozen)`, payload.phoneSize === baseline.expectedPhoneSize);
check('every CID matches canonical CID_RE', biz.every(b => CID_RE.test(b.cid)));
check('every placeId (when present) starts with ChIJ', biz.filter(b => b.placeId).every(b => /^ChIJ/.test(b.placeId)));

console.log('\n── Golden anchors (exact parser output) ──');
for (const [title, a] of Object.entries(anchors)) {
  const b = byCid[a.cid];
  check(`"${title}" present by CID`, !!b);
  if (!b) continue;
  checkEq(`  ${title}.title`, b.title, title);
  checkEq(`  ${title}.placeId`, b.placeId, a.placeId);
  checkEq(`  ${title}.phone.e164`, b.phone && b.phone.e164, a.phoneE164);
  if (a.rating != null) checkEq(`  ${title}.ratingDecimal`, b.ratingDecimal, a.rating);
  if (a.city) checkEq(`  ${title}.city`, b.city, a.city);
  if (a.cat) checkEq(`  ${title}.primaryCategory`, b.primaryCategory, a.cat);
}

console.log('\n── Field-coverage drift vs baseline (canary, replay-side) ──');
for (const k of Object.keys(baseline.fieldCoverage)) {
  const base = baseline.fieldCoverage[k];
  const now = fieldCoverage[k] ?? 0;
  // Frozen input → coverage must be byte-stable. Any change means the source
  // changed how it extracts this field.
  check(`coverage[${k}] === ${base}`, now === base);
}
// A field present in output but missing from baseline = new field added without baseline refresh.
for (const k of Object.keys(fieldCoverage)) {
  if (!(k in baseline.fieldCoverage)) check(`NEW field "${k}" not in baseline (refresh baseline)`, false);
}

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

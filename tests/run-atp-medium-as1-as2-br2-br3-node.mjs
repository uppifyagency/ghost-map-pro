/**
 * ATP MEDIUM cluster ③ — AS-1 + AS-2 + BR-2 + BR-3 (lifecycle/bridge).
 * Run: node tests/run-atp-medium-as1-as2-br2-br3-node.mjs
 *
 * CONTRACT (architect-authored — implementers follow this, not vice versa):
 *
 * AS-1 — background/index.js `case 'start_area_search'` arms
 *   startKeepAlive('area-search') BEFORE awaiting AreaSearch.start; the three
 *   startTurboV3 early-returns (already_running :936, validation_failed
 *   :948-952, Location-not-found :966) never reach finishTurbo→stopKeepAlive
 *   → 30s keepalive alarm leaks forever (defeats MV3 eviction), sticky.
 *   EXPECTED DIFF (background/index.js:1170-1173):
 *     case 'start_area_search': {
 *         const res = await AreaSearch.start(payload);
 *         if (res?.status === 'started') startKeepAlive('area-search');
 *         return res;
 *     }
 *   Criteria (structural, substance-anchored): inside the case block,
 *   startKeepAlive must not precede the AreaSearch.start await, and must be
 *   gated on status === 'started'.
 *
 * AS-2 — background/area-search.js createTabsWithRecovery races
 *   chrome.windows.create against a timeout; when the timeout wins, the
 *   create can STILL resolve later, opening a popup that is never tracked
 *   (openTabs/ledger are populated only on the race-win branch) → survives
 *   _closeOrphanWindows forever.
 *   EXPECTED DIFF (background/area-search.js ~:1107-1152):
 *     - hoist `let windowPromise = null;` above the per-search try block;
 *     - in the catch, on WINDOW_CREATE_TIMEOUT call the new exported helper
 *       `_bindOrphanWindowCleanup(windowPromise)`;
 *     - helper (exported for this test): attaches
 *       windowPromise.then(w => { if (w?.id) chrome.windows.remove(w.id).catch(noop) })
 *                    .catch(noop)
 *       so the late-resolving window closes itself; rejections are swallowed.
 *
 * BR-2 — content/gmb/maps-state-watcher.js extractBusiness reads ~34 fields
 *   by hardcoded JSPB position; a PARTIAL index shift (CID still matches)
 *   ships type-correct-but-wrong values into 27 CSV columns with ZERO signal.
 *   EXPECTED DIFF (content/gmb/maps-state-watcher.js):
 *     - plausibility canaries applied to each extracted record:
 *         countryCode  → /^[A-Z]{2}$/           (universal ISO)
 *         ratingDecimal→ finite number in [0,5]  (universal)
 *         postcode     → /^\d{5}$/ ONLY when countryCode === 'IT'
 *                        (foreign postcodes must NOT be dropped)
 *       an implausible canary value is COUNTED as drift and NULLED (not
 *       shipped); other fields are left as-is (the warn is the signal).
 *     - module-level drift counters `{ canaryFailures: {field: n}, recordsChecked: n }`
 *       attached to the posted payload as `payload.drift`;
 *     - a rate-limited (≥30s) console.warn naming the failing canary field(s)
 *       the first time drift is seen.
 *
 * BR-3 — the enrichment bridge clamps rating 0-5 / lat / lng
 *   (lib/enrichmentMerge.js:74-97) but the state-map bridge writing the SAME
 *   fields does not (content/gmb/observer.js:1132-1133 stateRating/
 *   stateReviews, :1165-1166 latitude/longitude) → a forged/drifted
 *   latitude 9999 silently drops the row via isOutOfRadius.
 *   EXPECTED DIFF:
 *     - NEW lib/rangeGuards.js exporting the four pure predicates
 *         isPlausibleRating(v)      → typeof number, finite, 0 ≤ v ≤ 5
 *         isPlausibleReviewCount(v) → typeof number, finite, v ≥ 0
 *         isPlausibleLatitude(v)    → typeof number, finite, |v| ≤ 90
 *         isPlausibleLongitude(v)   → typeof number, finite, |v| ≤ 180
 *     - lib/enrichmentMerge.js refactored to call them (behaviour unchanged);
 *     - content/gmb/observer.js imports them from '../../lib/rangeGuards.js'
 *       and guards the four state-map copy sites (stateRating, stateReviews,
 *       business.latitude, business.longitude).
 *
 * LAST-SYNCED: 2026-07-17 with background/index.js:1170, background/
 *   area-search.js:1107-1152, content/gmb/maps-state-watcher.js:368-431,
 *   content/gmb/observer.js:1132-1166, lib/enrichmentMerge.js:74-103.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const failures = [];
function check(label, cond, detail = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        failures.push(label + (detail ? ` — ${detail}` : ''));
        console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

// ═══ AS-1 — keepalive armed only on confirmed start (structural) ═══════════
console.log('\nAS-1 — start_area_search keepalive gating');
{
    const src = readFileSync(join(ROOT, 'background/index.js'), 'utf8');
    const caseIdx = src.indexOf("case 'start_area_search'");
    check('as1-guard case block found', caseIdx !== -1);
    const nextCase = src.indexOf("case '", caseIdx + 10);
    const block = src.slice(caseIdx, nextCase === -1 ? caseIdx + 800 : nextCase);
    const kaIdx = block.indexOf('startKeepAlive(');
    const startIdx = block.search(/await\s+AreaSearch\.start\(/);
    check('as1a keepalive does NOT precede AreaSearch.start',
        kaIdx === -1 || (startIdx !== -1 && kaIdx > startIdx),
        `startKeepAlive @${kaIdx}, await start @${startIdx}`);
    check('as1b keepalive gated on status === \'started\'',
        /status\s*===\s*'started'/.test(block));
    check('as1c the start result is still returned to the UI',
        /return\s+res\b/.test(block) || /return\s+await\s+AreaSearch\.start/.test(block));
}

// ═══ AS-2 — late-resolving popup bound to its own cleanup ══════════════════
console.log('\nAS-2 — orphan popup on WINDOW_CREATE_TIMEOUT race');
{
    // Behavioural: the REAL exported helper, chrome.windows shimmed.
    const { installMockChromeStorage } = await import('../lib/swState.js');
    installMockChromeStorage();
    const removedWindows = [];
    globalThis.chrome.windows = { remove: async (id) => { removedWindows.push(id); } };
    globalThis.chrome.tabs = { remove: async () => { } };
    globalThis.chrome.runtime = globalThis.chrome.runtime || { id: 'test', sendMessage: async () => { } };
    globalThis.chrome.scripting = globalThis.chrome.scripting || { executeScript: async () => [] };

    const mod = await import('../background/area-search.js');
    check('as2a _bindOrphanWindowCleanup exported', typeof mod._bindOrphanWindowCleanup === 'function');

    if (typeof mod._bindOrphanWindowCleanup === 'function') {
        // Late create resolves AFTER the race already threw → must self-close.
        let resolveLate;
        const late = new Promise(res => { resolveLate = res; });
        mod._bindOrphanWindowCleanup(late);
        resolveLate({ id: 777, tabs: [{ id: 1 }] });
        await new Promise(r => setTimeout(r, 20));
        check('as2b late-resolved window 777 is closed', removedWindows.includes(777));

        // Create resolves with no id → nothing to close, no throw.
        const before = removedWindows.length;
        mod._bindOrphanWindowCleanup(Promise.resolve(undefined));
        await new Promise(r => setTimeout(r, 20));
        check('as2c undefined window → no close, no throw', removedWindows.length === before);

        // Create REJECTS after the timeout won → swallowed (no unhandled rejection).
        let unhandled = null;
        const onUnhandled = (err) => { unhandled = err; };
        process.on('unhandledRejection', onUnhandled);
        mod._bindOrphanWindowCleanup(Promise.reject(new Error('create failed late')));
        await new Promise(r => setTimeout(r, 30));
        process.off('unhandledRejection', onUnhandled);
        check('as2d late rejection swallowed (no unhandled rejection)', unhandled === null);

        // chrome.windows.remove itself failing must be swallowed too.
        globalThis.chrome.windows.remove = async () => { throw new Error('window already gone'); };
        let threw = false;
        try {
            mod._bindOrphanWindowCleanup(Promise.resolve({ id: 888 }));
            await new Promise(r => setTimeout(r, 20));
        } catch { threw = true; }
        check('as2e remove() failure swallowed', threw === false);
        globalThis.chrome.windows.remove = async (id) => { removedWindows.push(id); };
    } else {
        for (const lbl of ['as2b', 'as2c', 'as2d', 'as2e']) check(`${lbl} (blocked: helper not exported)`, false);
    }

    // Structural: the catch path actually binds the hoisted windowPromise.
    const src = readFileSync(join(ROOT, 'background/area-search.js'), 'utf8');
    const fnIdx = src.indexOf('async function createTabsWithRecovery');
    const fnEnd = src.indexOf('\nasync function', fnIdx + 10);
    const fn = src.slice(fnIdx, fnEnd === -1 ? fnIdx + 9000 : fnEnd);
    check('as2f windowPromise hoisted out of the try (let … = null)',
        /let\s+windowPromise\s*=\s*null/.test(fn));
    check('as2g catch binds the late create to cleanup',
        /_bindOrphanWindowCleanup\(\s*windowPromise/.test(fn));
}

// ═══ BR-2 — partial JSPB index drift must be loud, canaries nulled ═════════
console.log('\nBR-2 — state-watcher drift canaries (REAL source in vm)');
{
    const WATCHER_SRC = join(ROOT, 'content', 'gmb', 'maps-state-watcher.js');

    function makeInner({ cid, title, postcode, province, country, rating, reviews, city, lat, lng }) {
        const inner = new Array(244).fill(null);
        inner[10] = cid; inner[11] = title;
        inner[4] = new Array(9).fill(null);
        inner[4][7] = rating; inner[4][8] = reviews;
        inner[9] = [null, null, lat, lng];
        inner[166] = city;
        inner[183] = [null, [null, null, null, null, postcode, province]];
        inner[243] = country;
        return inner;
    }

    function runWatcher(inners) {
        const tree = inners.map(inner => [null, inner]);
        const state = [")]}'\n" + JSON.stringify(tree) + ' '.repeat(1200)];
        const listeners = {};
        const warns = [];
        const sandbox = {};
        const fakeConsole = {
            ...console,
            warn: (...a) => { warns.push(a.join(' ')); },
            info: () => { }, debug: () => { }, log: () => { }
        };
        Object.assign(sandbox, {
            window: sandbox, globalThis: sandbox, self: sandbox,
            console: fakeConsole, Date, JSON, Object, Array, WeakSet, Set, Map, Math,
            parseInt, parseFloat, Number, String, Boolean, RegExp, Error,
            setInterval: () => 0, clearInterval: () => { }, setTimeout: () => 0, clearTimeout: () => { },
            Event: class { constructor(type) { this.type = type; } },
            location: {
                origin: 'https://www.google.com',
                href: 'https://www.google.com/maps/search/test',
                pathname: '/maps/search/test', hash: '', replace() { }, reload() { }
            },
            history: { pushState() { }, replaceState() { } },
            localStorage: { getItem: () => null, setItem() { } },
            sessionStorage: { getItem: () => null, setItem() { } },
            APP_INITIALIZATION_STATE: state
        });
        sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
        sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
        sandbox.dispatchEvent = () => true;
        sandbox.postMessage = (data, origin) => {
            const evt = { source: sandbox, data, origin };
            (listeners['message'] || []).forEach(fn => { try { fn(evt); } catch { } });
        };
        const captured = [];
        sandbox.addEventListener('message', (e) => {
            if (e && e.data && e.data.type === 'gmp:state-map') captured.push(e.data.payload);
        });
        vm.createContext(sandbox);
        vm.runInContext(readFileSync(WATCHER_SRC, 'utf8'), sandbox, { filename: 'maps-state-watcher.js' });
        sandbox.postMessage({ type: 'gmp:state-map-request' }, sandbox.location.origin);
        return { payload: captured[captured.length - 1] || null, warns };
    }

    const CID_OK = '0x1234567890abcdef:0x1111111111111111';
    const CID_D1 = '0x1234567890abcdef:0x2222222222222222';
    const CID_D2 = '0x1234567890abcdef:0x3333333333333333';

    // Clean record: everything plausible → shipped intact, silent.
    const clean = runWatcher([makeInner({
        cid: CID_OK, title: 'Pizzeria Buona', postcode: '20100', province: 'MI',
        country: 'IT', rating: 4.5, reviews: 128, city: 'Milano', lat: 45.46, lng: 9.19
    })]);
    check('br2-guard clean payload emitted', !!clean.payload);
    const cleanBiz = clean.payload?.businesses?.[CID_OK];
    check('br2a clean postcode shipped intact', cleanBiz?.postcode === '20100');
    check('br2b clean countryCode shipped intact', cleanBiz?.countryCode === 'IT');
    check('br2c clean rating shipped intact', cleanBiz?.ratingDecimal === 4.5);
    check('br2d clean run: NO drift warn', !clean.warns.some(w => /drift|canary/i.test(w)),
        JSON.stringify(clean.warns));

    // Drifted records (CID gate still passes — this is EXACTLY the mute case):
    //   D1: countryCode correct 'IT', postcode holds a street (shifted slot),
    //       rating holds 47 (count shifted into the rating slot).
    //   D2: countryCode holds a city name (shifted slot).
    const drifted = runWatcher([
        makeInner({
            cid: CID_D1, title: 'Drifted Uno', postcode: 'Via Roma 1', province: 'MI',
            country: 'IT', rating: 47, reviews: 128, city: 'Milano', lat: 45.46, lng: 9.19
        }),
        makeInner({
            cid: CID_D2, title: 'Drifted Due', postcode: '20100', province: 'MI',
            country: 'Milano', rating: 4.5, reviews: 12, city: 'Milano', lat: 45.46, lng: 9.19
        })
    ]);
    check('br2-guard drifted payload emitted (CID gate passes)', !!drifted.payload);
    const d1 = drifted.payload?.businesses?.[CID_D1];
    const d2 = drifted.payload?.businesses?.[CID_D2];
    check('br2-guard drifted records extracted', !!d1 && !!d2);
    check('br2e implausible IT postcode NOT shipped (nulled)', d1?.postcode == null,
        `got ${JSON.stringify(d1?.postcode)}`);
    check('br2f out-of-range rating NOT shipped (nulled)', d1?.ratingDecimal == null,
        `got ${JSON.stringify(d1?.ratingDecimal)}`);
    check('br2g implausible countryCode NOT shipped (nulled)', d2?.countryCode == null,
        `got ${JSON.stringify(d2?.countryCode)}`);
    check('br2h plausible fields of a drifted record survive', d1?.city === 'Milano' && d1?.countryCode === 'IT');
    check('br2i drift counters attached to the payload',
        drifted.payload?.drift != null && typeof drifted.payload.drift === 'object'
        && drifted.payload.drift.canaryFailures != null,
        `payload.drift = ${JSON.stringify(drifted.payload?.drift)}`);
    const cf = drifted.payload?.drift?.canaryFailures || {};
    check('br2j per-field canary failure counts (postcode/rating/countryCode ≥ 1)',
        (cf.postcode || 0) >= 1 && (cf.ratingDecimal || 0) >= 1 && (cf.countryCode || 0) >= 1,
        JSON.stringify(cf));
    check('br2k a console.warn names the drift', drifted.warns.some(w => /drift|canary/i.test(w)),
        JSON.stringify(drifted.warns));
    // Foreign postcodes must survive (canary is IT-gated).
    const foreign = runWatcher([makeInner({
        cid: CID_OK, title: 'London Shop', postcode: 'SW1A 1AA', province: null,
        country: 'GB', rating: 4.0, reviews: 10, city: 'London', lat: 51.5, lng: -0.12
    })]);
    check('br2l foreign (GB) postcode NOT dropped', foreign.payload?.businesses?.[CID_OK]?.postcode === 'SW1A 1AA');
}

// ═══ BR-3 — shared range guards used by BOTH bridge seams ═══════════════════
console.log('\nBR-3 — lib/rangeGuards.js + observer state-map clamps');
{
    let guards = null;
    try { guards = await import('../lib/rangeGuards.js'); } catch { /* RED until created */ }
    check('br3a lib/rangeGuards.js exists and exports the four predicates',
        !!guards && ['isPlausibleRating', 'isPlausibleReviewCount', 'isPlausibleLatitude', 'isPlausibleLongitude']
            .every(k => typeof guards[k] === 'function'));

    if (guards && typeof guards.isPlausibleRating === 'function') {
        const t = [];
        t.push(guards.isPlausibleRating(4.5) === true);
        t.push(guards.isPlausibleRating(0) === true && guards.isPlausibleRating(5) === true);
        t.push(guards.isPlausibleRating(5.1) === false && guards.isPlausibleRating(-1) === false);
        t.push(guards.isPlausibleRating('4,4') === false && guards.isPlausibleRating(NaN) === false && guards.isPlausibleRating(Infinity) === false);
        check('br3b isPlausibleRating matrix', t.every(Boolean), JSON.stringify(t));
        const u = [];
        u.push(guards.isPlausibleReviewCount(0) === true && guards.isPlausibleReviewCount(128) === true);
        u.push(guards.isPlausibleReviewCount(-1) === false && guards.isPlausibleReviewCount('12') === false && guards.isPlausibleReviewCount(NaN) === false);
        check('br3c isPlausibleReviewCount matrix', u.every(Boolean), JSON.stringify(u));
        const v = [];
        v.push(guards.isPlausibleLatitude(45.46) === true && guards.isPlausibleLatitude(-90) === true);
        v.push(guards.isPlausibleLatitude(90.0001) === false && guards.isPlausibleLatitude(9999) === false && guards.isPlausibleLatitude('45') === false);
        v.push(guards.isPlausibleLongitude(180) === true && guards.isPlausibleLongitude(-180.1) === false && guards.isPlausibleLongitude(NaN) === false);
        check('br3d isPlausibleLat/Lng matrix', v.every(Boolean), JSON.stringify(v));
    } else {
        for (const lbl of ['br3b', 'br3c', 'br3d']) check(`${lbl} (blocked: rangeGuards missing)`, false);
    }

    // enrichmentMerge behaviour unchanged AND routed through the shared guards.
    const { computeEnrichmentPatch } = await import('../lib/enrichmentMerge.js');
    const cur = {};
    const good = computeEnrichmentPatch(cur, { rating: 4.4, reviewCount: 12, latitude: 45.4, longitude: 9.1 });
    check('br3e enrichmentMerge still accepts plausible values',
        good.rating === 4.4 && good.reviewCount === 12 && good.latitude === 45.4 && good.longitude === 9.1);
    const bad = computeEnrichmentPatch(cur, { rating: '4,4', reviewCount: -3, latitude: 9999, longitude: 999 });
    check('br3f enrichmentMerge still rejects implausible values',
        !('rating' in bad) && !('reviewCount' in bad) && !('latitude' in bad) && !('longitude' in bad));
    const emSrc = readFileSync(join(ROOT, 'lib/enrichmentMerge.js'), 'utf8');
    check('br3g enrichmentMerge imports the shared guards (SSOT, no drift-prone copy)',
        /from\s+'\.\/rangeGuards\.js'/.test(emSrc) && /isPlausibleLatitude\(/.test(emSrc));

    // observer.js state-map copy sites guarded (structural, substance-anchored).
    const obSrc = readFileSync(join(ROOT, 'content/gmb/observer.js'), 'utf8');
    check('br3h observer imports the shared guards',
        /from\s+'\.\.\/\.\.\/lib\/rangeGuards\.js'/.test(obSrc));
    check('br3i stateRating routed through isPlausibleRating',
        /isPlausibleRating\(\s*stateBiz\.ratingDecimal\s*\)/.test(obSrc));
    check('br3j stateReviews routed through isPlausibleReviewCount',
        /isPlausibleReviewCount\(\s*stateBiz\.reviewsCount\s*\)/.test(obSrc));
    check('br3k state-map latitude copy routed through isPlausibleLatitude',
        /isPlausibleLatitude\(\s*stateBiz\.latitude\s*\)/.test(obSrc));
    check('br3l state-map longitude copy routed through isPlausibleLongitude',
        /isPlausibleLongitude\(\s*stateBiz\.longitude\s*\)/.test(obSrc));
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
}
// Real area-search import leaves live handles (AutoScaler/JobQueue) — exit explicitly.
process.exit(failed > 0 ? 1 : 0);

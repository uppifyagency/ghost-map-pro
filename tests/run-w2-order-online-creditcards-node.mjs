/**
 * W2 (gosom-hardening 2026-07-22) — orderOnline [75] + creditCards [100] relabel.
 *
 *   Run: node tests/run-w2-order-online-creditcards-node.mjs
 *
 * Two new export-visible fields extracted from the SEARCH-LIST state `inner`:
 *
 *  1. orderOnlineUrl / orderOnlineSource — from inner[75]. The list-state
 *     sub-shape DIFFERS from gosom's single-place payload (gosom reads
 *     [75][0][1][2] / [75][0][0][2] — both NULL in list-state, verified). Real
 *     list-state shape (probed on the frozen fixture, n=18, 2026-07-22):
 *       inner[75][0] = array of ACTION entries. Each entry E:
 *         E[0]          = numeric type (4 = "Ordina online" order-online,
 *                         1 = "Prenota un tavolo" reservation — already at [46])
 *         E[5][1][2][0] = the action URL
 *         E[5][0]       = display label ("Ordina online")
 *         E[2][0][0][0] = provider host (reservation aggregators only; absent
 *                         for order-online, which routes via Google searchviewer)
 *     The extractor selects the type===4 entry (locale-independent discriminator)
 *     and takes its URL, validator-gated by /^https?:\/\//. Order-online is
 *     populated in 16/18 fixture businesses (the 2 misses are reservation-only:
 *     "Mani in Pasta", "Fratelli Coppola - Milano").
 *
 *  2. creditCards — RELABEL of the [100][1] amenity tree (already flows into
 *     serviceOptions). The payments category carries a STABLE code
 *     (cat[0] === 'payments'); options carry stable codes
 *     (pay_credit_card, pay_debit_card, pay_mobile_nfc, …) plus locale display
 *     names ("Carte di credito"). We match the CATEGORY on the stable code
 *     (locale-independent) and collect the display names of options with
 *     present === 1. Populated 18/18 in the fixture.
 *
 * CSV (background/data-exporter.js generateCSV) is APPEND-ONLY: three new
 * columns 'Order Online URL', 'Order Online Source', 'Credit Cards' at the END
 * after 'Partita IVA (Raw/Unvalidated)'. All pre-existing header indices stay
 * fixed; header count === row cell count. escapeCsv neutralizes formula
 * injection in the new cells.
 *
 * Reuses the real-source vm technique from tests/runtime/run-watcher-replay-node.mjs
 * and the W1 test hook (window.__gmpStateWatcherExposeInternals →
 * window.__gmpStateWatcherTestHooks.extractBusiness).
 *
 * LAST-SYNCED: 2026-07-22 with content/gmb/maps-state-watcher.js extractBusiness
 *   (extractOrderOnline / extractCreditCards) + background/data-exporter.js
 *   generateCSV new columns.
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WATCHER_SRC = join(__dirname, '..', 'content', 'gmb', 'maps-state-watcher.js');
const FIXTURE = join(__dirname, 'runtime', 'fixtures', 'maps-jspb-pizzerie-milano-2026-05-29.json');

// The fixture is a private Maps capture, gitignored (real businesses). Without
// it this runner has nothing to replay: report SKIP (exit 77), not ENOENT.
if (!existsSync(FIXTURE)) {
    console.log(`SKIP: private fixture absent (${FIXTURE})`);
    process.exit(77);
}

let passed = 0, failed = 0;
function check(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ── Load the REAL watcher source in a vm with the W1 internals hook set.
function loadWatcherHooks() {
    const sandbox = {};
    Object.assign(sandbox, {
        window: sandbox, globalThis: sandbox, self: sandbox,
        console, Date, JSON, Object, Array, WeakSet, Set, Map, Math,
        parseInt, parseFloat, Number, String, Boolean, RegExp, Error,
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
        // W1 gate: expose the IIFE internals for testing.
        __gmpStateWatcherExposeInternals: true
    });
    sandbox.addEventListener = () => {};
    sandbox.removeEventListener = () => {};
    sandbox.dispatchEvent = () => true;
    sandbox.postMessage = () => {};
    vm.createContext(sandbox);
    vm.runInContext(readFileSync(WATCHER_SRC, 'utf8'), sandbox, { filename: 'maps-state-watcher.js' });
    return sandbox.__gmpStateWatcherTestHooks;
}

// ── Reconstruct the list of `inner` arrays from the frozen fixture.
function fixtureInners(get) {
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    const raw = fixture.jspb;
    const parsed = JSON.parse(raw.slice(raw.indexOf('\n') + 1));
    const CID_RE = /^0x[0-9a-f]{16}:0x[0-9a-f]{16}$/i;
    const inners = [];
    (function walk(node) {
        if (!Array.isArray(node)) return;
        const inner = node[1];
        if (Array.isArray(inner) && inner.length > 10 && typeof inner[10] === 'string' && CID_RE.test(inner[10])) inners.push(inner);
        for (const c of node) walk(c);
    })(parsed);
    const seen = new Set();
    const uniq = [];
    for (const i of inners) { if (!seen.has(i[10])) { seen.add(i[10]); uniq.push(i); } }
    return uniq;
}

const URL_RE = /^https?:\/\//;

console.log('\n=== W2 · extraction (real source, frozen fixture) ===');
const hooks = loadWatcherHooks();
check('W1 test hook exposes extractBusiness', !!(hooks && typeof hooks.extractBusiness === 'function'));
check('W1 test hook exposes get()', !!(hooks && typeof hooks.get === 'function'));

if (hooks && hooks.extractBusiness) {
    const inners = fixtureInners(hooks.get);
    const bizzes = inners.map(hooks.extractBusiness).filter(Boolean);
    check(`extracted all ${inners.length} fixture businesses`, bizzes.length === inners.length,
        `got ${bizzes.length}`);

    // ── orderOnline
    const withOO = bizzes.filter(b => b.orderOnlineUrl != null);
    check('orderOnlineUrl populated in 16/18 businesses (probed)', withOO.length === 16,
        `got ${withOO.length}`);
    check('every populated orderOnlineUrl matches /^https?:\\/\\//',
        withOO.every(b => typeof b.orderOnlineUrl === 'string' && URL_RE.test(b.orderOnlineUrl)));
    check('every populated orderOnlineSource is a non-empty string',
        withOO.every(b => typeof b.orderOnlineSource === 'string' && b.orderOnlineSource.length > 0));
    // never a type-wrong value: null or a valid http(s) string, never object/number/''
    check('orderOnlineUrl is never a type-wrong value (null | http(s) string only)',
        bizzes.every(b => b.orderOnlineUrl == null || (typeof b.orderOnlineUrl === 'string' && URL_RE.test(b.orderOnlineUrl))));
    // the two reservation-only businesses must be null (no order-online action)
    const byTitle = Object.fromEntries(bizzes.map(b => [b.title, b]));
    check('"Mani in Pasta" orderOnlineUrl === null (reservation-only)',
        byTitle['Mani in Pasta'] && byTitle['Mani in Pasta'].orderOnlineUrl === null);
    check('"Fratelli Coppola - Milano" orderOnlineUrl === null (reservation-only)',
        byTitle['Fratelli Coppola - Milano'] && byTitle['Fratelli Coppola - Milano'].orderOnlineUrl === null);

    // ── creditCards
    const withCC = bizzes.filter(b => Array.isArray(b.creditCards) && b.creditCards.length > 0);
    check('creditCards populated in 18/18 businesses (probed)', withCC.length === 18,
        `got ${withCC.length}`);
    check('creditCards is always null or a non-empty string[]',
        bizzes.every(b => b.creditCards == null || (Array.isArray(b.creditCards) && b.creditCards.length > 0 && b.creditCards.every(x => typeof x === 'string' && x.length > 0))));
    const sg = byTitle['San Giorgio'];
    check('"San Giorgio".creditCards includes "Carte di credito"',
        sg && Array.isArray(sg.creditCards) && sg.creditCards.includes('Carte di credito'));

    // ── creditCards null-case: a synthetic inner with a valid CID but no [100] tree
    const bareInner = [];
    bareInner[10] = '0x0000000000000001:0x0000000000000002';
    bareInner[11] = 'No-Amenities Test';
    const bare = hooks.extractBusiness(bareInner);
    check('business with no [100] payments tree → creditCards === null',
        bare && bare.creditCards === null);
    check('business with no [75] tree → orderOnlineUrl === null && orderOnlineSource === null',
        bare && bare.orderOnlineUrl === null && bare.orderOnlineSource === null);
}

// ── CSV: append-only, alignment, round-trip, formula injection
console.log('\n=== W2 · CSV export (append-only) ===');
const { generateCSV } = await import('../background/data-exporter.js');

function splitCsvRow(row) {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < row.length; i++) {
        const c = row[i];
        if (inQ) {
            if (c === '"') { if (row[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
            else cur += c;
        } else {
            if (c === '"') inQ = true;
            else if (c === ',') { out.push(cur); cur = ''; }
            else cur += c;
        }
    }
    out.push(cur);
    return out;
}

const csv = generateCSV([{
    googleMapsUrl: 'https://maps.google.com/?cid=1',
    title: 'RoundTrip Pizza',
    orderOnlineUrl: 'https://www.google.com/searchviewer/42?x=1',
    orderOnlineSource: 'Ordina online',
    creditCards: ['Carte di credito', 'Carte di debito', 'PagamentI mobile NFC']
}]);
const lines = csv.split('\n');
const headerCells = splitCsvRow(lines[0]);
const rowCells = splitCsvRow(lines[1]);

// APPEND-ONLY: the three new columns are the LAST three, in this exact order,
// immediately after 'Partita IVA (Raw/Unvalidated)'.
const tail4 = headerCells.slice(-4);
check("header tail === ['Partita IVA (Raw/Unvalidated)','Order Online URL','Order Online Source','Credit Cards']",
    JSON.stringify(tail4) === JSON.stringify(['Partita IVA (Raw/Unvalidated)', 'Order Online URL', 'Order Online Source', 'Credit Cards']),
    JSON.stringify(tail4));

// Pre-existing indices unchanged: snapshot the first 12 CORE headers.
const CORE_SNAPSHOT = ['Title', 'Category', 'Phone', 'Website', 'Email', 'Scrape Status',
    'Partita IVA', 'Codice Fiscale', 'Opening Hours', 'Rating', 'Reviews', 'Address'];
check('first 12 CORE headers unchanged (no reorder)',
    JSON.stringify(headerCells.slice(0, 12)) === JSON.stringify(CORE_SNAPSHOT),
    JSON.stringify(headerCells.slice(0, 12)));

// Alignment invariant.
check('header cell count === row cell count', headerCells.length === rowCells.length,
    `${headerCells.length} vs ${rowCells.length}`);

// Round-trip values into the right cells.
const ooUrlIdx = headerCells.indexOf('Order Online URL');
const ooSrcIdx = headerCells.indexOf('Order Online Source');
const ccIdx = headerCells.indexOf('Credit Cards');
check('Order Online URL cell round-trips', rowCells[ooUrlIdx] === 'https://www.google.com/searchviewer/42?x=1',
    rowCells[ooUrlIdx]);
check('Order Online Source cell round-trips', rowCells[ooSrcIdx] === 'Ordina online', rowCells[ooSrcIdx]);
check('Credit Cards cell joins with "; "', rowCells[ccIdx] === 'Carte di credito; Carte di debito; PagamentI mobile NFC',
    rowCells[ccIdx]);

// Empty → empty cells.
const csvEmpty = generateCSV([{ googleMapsUrl: 'https://maps.google.com/?cid=2', title: 'Empty' }]);
const emptyCells = splitCsvRow(csvEmpty.split('\n')[1]);
check('null orderOnlineUrl → empty cell', emptyCells[ooUrlIdx] === '');
check('null orderOnlineSource → empty cell', emptyCells[ooSrcIdx] === '');
check('null creditCards → empty cell', emptyCells[ccIdx] === '');

// Formula-injection: malicious values must be neutralized (no column shift; leading quote).
console.log('\n=== W2 · formula-injection neutralization ===');
const csvEvil = generateCSV([{
    googleMapsUrl: 'https://maps.google.com/?cid=3',
    title: 'Evil',
    orderOnlineUrl: '=HYPERLINK("http://evil","x")',
    orderOnlineSource: 'a,b"c',
    creditCards: ['=cmd|calc', 'has,comma', 'has"quote']
}]);
const evilLines = csvEvil.split('\n');
const evilCells = splitCsvRow(evilLines[1]);
check('malicious row keeps exact column count (no shift)', evilCells.length === headerCells.length,
    `${evilCells.length} vs ${headerCells.length}`);
check('=HYPERLINK orderOnlineUrl is de-fanged (leading quote)', (evilCells[ooUrlIdx] || '').startsWith("'="),
    evilCells[ooUrlIdx]);
check('orderOnlineSource comma+quote preserved as single cell', evilCells[ooSrcIdx] === 'a,b"c',
    evilCells[ooSrcIdx]);
check('creditCards =cmd de-fanged + commas/quotes contained in one cell',
    (evilCells[ccIdx] || '').startsWith("'=cmd|calc; ") && (evilCells[ccIdx] || '').includes('has,comma') && (evilCells[ccIdx] || '').includes('has"quote'),
    evilCells[ccIdx]);

// End-to-end: the record survives the importable background ingest/merge layers.
console.log('\n=== W2 · end-to-end merge (sanitize + fillHoles) ===');
const { sanitizeBusinessData, fillHolesMerge } = await import('../lib/sanitize.js');
const incoming = {
    googleMapsUrl: 'https://maps.google.com/?cid=4',
    title: 'Merge Pizza',
    orderOnlineUrl: 'https://www.google.com/searchviewer/42?y=1',
    orderOnlineSource: 'Ordina online',
    creditCards: ['Carte di credito']
};
const sanitized = sanitizeBusinessData(incoming);
check('sanitizeBusinessData keeps orderOnlineUrl', sanitized.orderOnlineUrl === incoming.orderOnlineUrl);
check('sanitizeBusinessData keeps orderOnlineSource', sanitized.orderOnlineSource === incoming.orderOnlineSource);
check('sanitizeBusinessData keeps creditCards array',
    Array.isArray(sanitized.creditCards) && sanitized.creditCards[0] === 'Carte di credito');
const { merged } = fillHolesMerge({ googleMapsUrl: incoming.googleMapsUrl, title: 'Merge Pizza' }, sanitized);
check('fillHolesMerge back-fills orderOnlineUrl into a lean record', merged.orderOnlineUrl === incoming.orderOnlineUrl);
check('fillHolesMerge back-fills creditCards into a lean record',
    Array.isArray(merged.creditCards) && merged.creditCards[0] === 'Carte di credito');

console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

/**
 * S12 — one CSV truth: the API export must DELEGATE to the UI export module.
 *
 * Run: node tests/run-s12-export-api-csv-parity-node.mjs
 *
 * Finding (ATOMIC_DATAFLOW_MAP §3): two truths over the same DB.
 *   • UI path  — background/data-exporter.js exportData→generateCSV: 57 columns,
 *     out-of-radius discard (selectExportRows), sanitization; the UI prepends a
 *     UTF-8 BOM at download time (ui/sidepanel.js downloadFile, EXP-03).
 *   • API path — lib/ExportAPI.js exportAsCSV: 13 hand-rolled columns, NO
 *     out-of-radius discard, NO BOM. Same DB, divergent artifact.
 *
 * Contract pinned here (the fix): exportAsCSV keeps its OWN query features
 * (filters/sort via queryBusinesses — an API capability the UI doesn't have)
 * but the CSV generation is the SAME function the UI uses:
 *     data === '﻿' + generateCSV(filteredBusinesses)
 * so columns (57), out-of-radius discard, escaping and email sanitization can
 * never diverge again. count = POST-filter rows (BUG-6 honesty), additive
 * `discarded`. Non-CSV formats (JSON full-fidelity BY DESIGN incl.
 * out-of-radius rows — X3; Markdown) are UNCHANGED and stay BOM-free.
 *
 * Harness: self-contained fake IndexedDB (same as
 * run-exportdata-count-bug6-node.mjs) so BOTH real paths run against the SAME
 * seeded lib/db.js instance.
 *
 * LAST-SYNCED: 2026-08-18 with lib/ExportAPI.js exportAsCSV and
 *   background/data-exporter.js exportData/generateCSV/selectExportRows.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { parseCsv } from '../scripts/icp-geo-enrich.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ─── Self-contained fake IndexedDB (subset used by lib/db.js) ────────────────
function clone(v) { return v === undefined ? undefined : structuredClone(v); }
class FakeRequest { constructor() { this.onsuccess = null; this.onerror = null; this.result = undefined; this.error = null; } }
function nameSet() { const s = new Set(); return { contains: (n) => s.has(n), add: (n) => s.add(n) }; }
class FakeObjectStore {
    constructor(name, dataMap, keyPath, tx, indexNames) { this.name = name; this._data = dataMap; this.keyPath = keyPath; this._tx = tx; this.indexNames = indexNames || nameSet(); }
    createIndex(name) { this.indexNames.add(name); return {}; }
    get(key) { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = clone(this._data.get(key)); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    put(value) { const req = new FakeRequest(); this._tx._enqueue(() => { const k = value[this.keyPath]; this._data.set(k, clone(value)); req.result = k; if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    getAll() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = [...this._data.values()].map(clone); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    delete(key) { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.delete(key); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    clear() { const req = new FakeRequest(); this._tx._enqueue(() => { this._data.clear(); if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
    openCursor() { const req = new FakeRequest(); this._tx._enqueue(() => { req.result = null; if (req.onsuccess) req.onsuccess({ target: req }); }); return req; }
}
class FakeTransaction {
    constructor(db, mode) { this.db = db; this.mode = mode; this.error = null; this.oncomplete = null; this.onerror = null; this.onabort = null; this._queue = []; this._finished = false; }
    objectStore(name) { return new FakeObjectStore(name, this.db._stores.get(name), this.db._keyPaths.get(name), this, this.db._indexNames.get(name)); }
    _enqueue(task) { this._queue.push(task); }
    _run() {
        const step = () => {
            if (this._finished) return;
            if (this._queue.length === 0) { this._finished = true; if (this.oncomplete) this.oncomplete({ target: this }); this.db._releaseLock(); return; }
            const task = this._queue.shift();
            try { task(); } catch (e) { this._finished = true; this.error = e; if (this.onabort) this.onabort({ target: this }); this.db._releaseLock(); return; }
            queueMicrotask(step);
        };
        queueMicrotask(step);
    }
}
class FakeDB {
    constructor(name) { this.name = name; this._stores = new Map(); this._keyPaths = new Map(); this._indexNames = new Map(); this.objectStoreNames = nameSet(); this._txQueue = []; this._lockHeld = false; }
    createObjectStore(name, { keyPath } = {}) { this._stores.set(name, new Map()); this._keyPaths.set(name, keyPath); this._indexNames.set(name, nameSet()); this.objectStoreNames.add(name); const upgradeTx = { _enqueue: (t) => queueMicrotask(t) }; return new FakeObjectStore(name, this._stores.get(name), keyPath, upgradeTx, this._indexNames.get(name)); }
    _storeForUpgrade(name) { const upgradeTx = { _enqueue: (t) => queueMicrotask(t) }; return new FakeObjectStore(name, this._stores.get(name), this._keyPaths.get(name), upgradeTx, this._indexNames.get(name)); }
    transaction(_names, mode = 'readonly') { const tx = new FakeTransaction(this, mode); this._txQueue.push(tx); this._pump(); return tx; }
    _pump() { if (this._lockHeld) return; const tx = this._txQueue.shift(); if (!tx) return; this._lockHeld = true; tx._run(); }
    _releaseLock() { this._lockHeld = false; queueMicrotask(() => this._pump()); }
}
const fakeIndexedDB = {
    _dbs: new Map(),
    open(name, version) {
        const req = new FakeRequest();
        let db = this._dbs.get(name);
        const isNew = !db;
        if (isNew) { db = new FakeDB(name); this._dbs.set(name, db); }
        queueMicrotask(() => {
            if (isNew && req.onupgradeneeded) { const upgradeTx = { objectStore: (n) => db._storeForUpgrade(n) }; req.onupgradeneeded({ target: { result: db, transaction: upgradeTx }, oldVersion: 0, newVersion: version }); }
            queueMicrotask(() => { req.result = db; if (req.onsuccess) req.onsuccess({ target: req }); });
        });
        return req;
    }
};

// ─── globals installed BEFORE importing db.js / data-exporter / ExportAPI ────
const _chromeStore = {};
globalThis.indexedDB = fakeIndexedDB;
globalThis.chrome = {
    storage: {
        local: { get: async (k) => (typeof k === 'string' ? { [k]: _chromeStore[k] } : { ..._chromeStore }), set: async (obj) => { Object.assign(_chromeStore, obj); } },
        session: { get: async () => ({}), set: async () => {} },
    },
    runtime: { sendMessage: () => {}, lastError: null, getManifest: () => ({ version: '9.0.1' }), id: 'test' },
};

// All three modules MUST resolve the same db.js instance → same fake store.
const db = await import('../lib/db.js');
const { exportData } = await import('../background/data-exporter.js');
const { queryBusinesses, exportAsCSV, exportAsJSON, exportAsMarkdown } = await import('../lib/ExportAPI.js');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const eq = (label, actual, expected) => ok(label, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

const BOM = '﻿';

console.log('\n━━━ S12 — API CSV export delegates to the UI CSV generator ━━━\n');

// ─── Fixtures ────────────────────────────────────────────────────────────────
// Shared area-search context: Salerno, 10 km radius (same as sibling tests).
// googleMapsUrl key order (a < b < c) === timestamp DESC order (3000 > 2000 >
// 1000): getBusinesses() (key order) and queryBusinesses default sort
// (timestamp desc) return the SAME sequence → byte-parity is assertable.
const CENTER = { searchCenterLat: 40.68, searchCenterLon: 14.77, searchRadiusKm: 10 };
await db.saveBusiness({
    googleMapsUrl: 'https://www.google.com/maps/place/a-in-radius',
    title: 'IN_RICH', latitude: 40.69, longitude: 14.78, ...CENTER,     // ~1.4 km → KEPT
    timestamp: 3000, scrapedAt: 3000, emailScraped: true,
    email: 'office@yourcompany.com, info@realbar.it',                    // blacklisted + real → sanitization proof
    phone: '+39 089 123456', partitaIva: '01234567890',
    rating: 4.5, reviews: 10, address: 'Via Roma 1 Salerno',
});
await db.saveBusiness({
    googleMapsUrl: 'https://www.google.com/maps/place/b-out-radius',
    title: 'OUT_FAR', latitude: 40.44, longitude: 15.23, ...CENTER,      // ~54 km → DISCARDED
    timestamp: 2000, scrapedAt: 2000,
});
await db.saveBusiness({
    googleMapsUrl: 'https://www.google.com/maps/place/c-no-coords',
    title: 'NC_KEEP', ...CENTER,                                          // no coords → KEPT (CF4)
    timestamp: 1000, scrapedAt: 1000, emailScraped: true,
    email: 'info@ecotest.com',
});

// ─── Act: both REAL paths over the SAME DB ───────────────────────────────────
const ui = await exportData();                 // UI path (SW handler 'export_data')
const api = await exportAsCSV({});             // API path (api_export_csv), no filters

ok('UI path succeeded', ui.status === 'success', `status=${ui.status}`);
ok('API path succeeded', api.success === true, JSON.stringify(api.error || api.message || ''));

const apiCsv = api.data ?? '';

// ─── Core parity: SAME artifact, byte for byte ───────────────────────────────
// The UI's final downloaded file is BOM + exportData().csv (downloadFile,
// ui/sidepanel.js EXP-03). The API must hand back that exact artifact.
ok('[RED] API CSV starts with the UTF-8 BOM (Excel parity with the UI download)',
    apiCsv.startsWith(BOM), 'no BOM — Excel garbles accents on double-click');
const apiCsvNoBom = apiCsv.startsWith(BOM) ? apiCsv.slice(1) : apiCsv;
ok('[RED] API CSV (BOM-stripped) is BYTE-IDENTICAL to the UI CSV on the same dataset',
    apiCsvNoBom === ui.csv,
    `lengths api=${apiCsvNoBom.length} ui=${ui.csv?.length}`);

// ─── Columns: the single 57-column schema ────────────────────────────────────
const apiHeader = apiCsvNoBom.split('\n')[0] || '';
const uiHeader = (ui.csv || '').split('\n')[0] || '';
eq('[RED] API header has the full 57 columns (was 13 hand-rolled)',
    apiHeader.split(',').length, 57);
ok('[RED] API header equals the UI header exactly', apiHeader === uiHeader);
ok('[RED] API header carries the radius columns', /Out Of Radius/.test(apiHeader) && /Distance From Center \(km\)/.test(apiHeader));

// ─── Out-of-radius discard applied on BOTH paths ─────────────────────────────
const apiRows = apiCsvNoBom.split('\n').slice(1).filter(l => l.length > 0);
const uiRows = (ui.csv || '').split('\n').slice(1).filter(l => l.length > 0);
ok('[RED] provably out-of-radius row is DISCARDED by the API too', !apiRows.some(l => l.startsWith('OUT_FAR,')),
    'API leaked a row the UI export drops');
ok('out-of-radius row is discarded by the UI (baseline)', !uiRows.some(l => l.startsWith('OUT_FAR,')));
ok('in-radius row present on both paths', apiRows.some(l => l.startsWith('IN_RICH,')) && uiRows.some(l => l.startsWith('IN_RICH,')));
ok('coord-less row KEPT on both paths (CF4 guard)', apiRows.some(l => l.startsWith('NC_KEEP,')) && uiRows.some(l => l.startsWith('NC_KEEP,')));
ok('same row multiset on both paths', JSON.stringify([...apiRows].sort()) === JSON.stringify([...uiRows].sort()));

// ─── Honest count (BUG-6 semantics on the API path too) ──────────────────────
eq('[RED] API count is the POST-filter row count (2), not the pre-filter total (3)', api.count, 2);
eq('API reports the discarded out-of-radius rows', api.discarded, 1);

// ─── Sanitization parity (invariant — held pre-fix, must keep holding) ───────
const inRichRow = apiRows.find(l => l.startsWith('IN_RICH,')) || '';
ok('blacklisted email filtered out of the API CSV, real one kept',
    inRichRow.includes('info@realbar.it') && !inRichRow.includes('yourcompany.com'));

// ─── API query features PRESERVED (filters compose BEFORE generateCSV) ───────
const filtered = await exportAsCSV({ hasEmail: true });
const filteredRows = (filtered.data ?? '').replace(BOM, '').split('\n').slice(1).filter(l => l.length > 0);
eq('hasEmail filter still works on the API path (IN_RICH + NC_KEEP)', filteredRows.length, 2);
ok('filtered export keeps only rows with email',
    filteredRows.some(l => l.startsWith('IN_RICH,')) && filteredRows.some(l => l.startsWith('NC_KEEP,')));

// ─── Non-CSV formats UNCHANGED ───────────────────────────────────────────────
const json = await exportAsJSON({});
ok('JSON export unchanged: full-fidelity BY DESIGN (X3) — out-of-radius row still present',
    json.success === true && JSON.parse(json.data).businesses.some(b => b.title === 'OUT_FAR'));
eq('JSON export count stays the full set (3)', json.count, 3);
ok('JSON export data has NO BOM', !json.data.startsWith(BOM));
const md = await exportAsMarkdown({});
ok('Markdown export unchanged: table shape intact, NO BOM',
    md.success === true && md.data.includes('| Title | Category |') && !md.data.startsWith(BOM));

// BH34: a rejected address sorts first and must not consume a page slot.
const fixtures = [
    { title: 'A', email: 'a@two.example' },
    { title: 'B', email: 'team@one.example' },
    { title: 'C' },
    { title: 'D', email: 'office@yourcompany.com; hello@four.example' },
];
for (const row of fixtures) {
    await db.saveBusiness({ ...row, googleMapsUrl: `import://fixture.example/${row.title}`, category: 'BH34' });
}
const params = { category: 'BH34', sortBy: 'title', sortOrder: 'asc' };
const stored = (await db.getBusinesses()).filter(b => b.category === 'BH34').sort((a, b) => a.title.localeCompare(b.title));
eq('omitting hasEmail keeps every row', (await queryBusinesses(params)).data, stored);
const first = await queryBusinesses({ ...params, hasEmail: true, limit: 1 });
eq('first page skips the rejected address', first.data.map(b => b.title), ['B']);
eq('pagination counts only exportable matches', first.pagination,
    { total: 2, limit: 1, offset: 0, count: 1, hasMore: true, nextOffset: 1 });
const second = await queryBusinesses({ ...params, hasEmail: true, limit: 1, offset: first.pagination.nextOffset });
eq('second page preserves the stored mixed address list', second.data.map(b => b.email), [fixtures[3].email]);
eq('second page is the last', second.pagination.nextOffset, null);

for (const hasEmail of [true, false]) {
    const filter = { ...params, hasEmail };
    const expected = hasEmail ? [['B', 'team@one.example'], ['D', 'hello@four.example']] : [['A', ''], ['C', '']];
    const query = await queryBusinesses(filter);
    eq(`query hasEmail=${hasEmail} returns original records`, query.data,
        stored.filter(b => expected.some(([title]) => title === b.title)));
    const jsonRows = JSON.parse((await exportAsJSON(filter)).data).businesses;
    eq(`JSON hasEmail=${hasEmail}`, jsonRows.map(b => [b.title, b.email]), expected);
    const { header, rows } = parseCsv((await exportAsCSV(filter)).data);
    eq(`CSV hasEmail=${hasEmail}`, rows.map(r => [r[0], r[header.indexOf('Email')]]), expected);
    const table = await exportAsMarkdown(filter);
    const cells = table.data.split('\n').filter(line => line.startsWith('| ')).slice(1)
        .map(line => line.split('|').map(cell => cell.trim()));
    eq(`Markdown hasEmail=${hasEmail}`, cells.map(r => [r[1], r[3]]),
        expected.map(([title, email]) => [title, email || '-']));
}
const emails = await exportAsMarkdown({ ...params, hasEmail: true, emailsOnly: true, limit: 1 });
eq('first Markdown page contains the first exportable email', emails.data.split('\n').at(-1), 'team@one.example');

// ─── Source-pin: delegation, not a copy ──────────────────────────────────────
const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');
ok('[RED] ExportAPI imports generateCSV from background/data-exporter.js (single CSV truth)',
    /import\s*\{[^}]*generateCSV[^}]*\}\s*from\s*['"]\.\.\/background\/data-exporter\.js['"]/.test(src));
ok('[RED] the hand-rolled 13-column header literal is GONE',
    !/'Title',\s*'Category',\s*'Phone',\s*'Website',\s*'Email',\s*'Status',/.test(src),
    'exportAsCSV must not keep its own divergent header list');

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

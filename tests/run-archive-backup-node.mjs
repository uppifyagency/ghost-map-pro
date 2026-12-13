/**
 * Archive backup and restore: file format, boundary validation, and the real
 * lib/db.js restore path against a small in-file IndexedDB fake.
 *
 * Run: node tests/run-archive-backup-node.mjs
 */
import assert from 'node:assert/strict';
import { fullRecord } from './fixtures/archive-backup-records.mjs';

// ── Minimal IndexedDB: one store, the mapsCid index, add/put/get/count/getAll,
// rollback on abort. Requests fire in microtasks; a transaction completes when
// no request is pending after its last handler ran.
class Req { constructor() { this.onsuccess = null; this.onerror = null; this.result = undefined; this.error = null; } }
const clone = v => structuredClone(v);
const rows = new Map();
const sortedKeys = () => [...rows.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

class Tx {
    constructor() { this.pending = 0; this.done = false; this.snapshot = new Map(rows); this.oncomplete = this.onabort = this.onerror = null; this.error = null; }
    objectStore() { return new Store(this); }
    request(run) {
        const req = new Req();
        this.pending++;
        queueMicrotask(() => {
            if (this.done) return;
            try { req.result = run(); } catch (e) { req.error = e; }
            this.pending--;
            if (req.error) {
                let prevented = false;
                req.onerror?.({ target: req, preventDefault: () => { prevented = true; } });
                if (!prevented) return this.abort(req.error);
            } else {
                req.onsuccess?.({ target: req });
            }
            queueMicrotask(() => {
                if (!this.done && this.pending === 0) { this.done = true; this.oncomplete?.(); }
            });
        });
        return req;
    }
    abort(error = new DOMException('Aborted', 'AbortError')) {
        if (this.done) return;
        this.done = true;
        this.error = error;
        rows.clear();
        for (const [k, v] of this.snapshot) rows.set(k, v);
        this.onabort?.();
    }
}
class Store {
    constructor(tx) { this.tx = tx; this.indexNames = { contains: () => true }; }
    createIndex() {}
    openCursor() { return this.tx.request(() => null); }
    get(key) { return this.tx.request(() => (rows.has(key) ? clone(rows.get(key)) : undefined)); }
    count() { return this.tx.request(() => rows.size); }
    put(value) { return this.tx.request(() => { rows.set(value.googleMapsUrl, clone(value)); return value.googleMapsUrl; }); }
    add(value) {
        return this.tx.request(() => {
            if (rows.has(value.googleMapsUrl)) throw new DOMException('Key exists', 'ConstraintError');
            rows.set(value.googleMapsUrl, clone(value));
            return value.googleMapsUrl;
        });
    }
    getAll(range, limit = Infinity) {
        return this.tx.request(() => sortedKeys()
            .filter(k => !range || (range.lowerOpen ? k > range.lower : k >= range.lower))
            .slice(0, limit).map(k => clone(rows.get(k))));
    }
    index() {
        return { getAll: (cid, limit = Infinity) => this.tx.request(() =>
            [...rows.values()].filter(r => r.mapsCid === cid).slice(0, limit).map(clone)) };
    }
}
const fakeDb = { version: 6, objectStoreNames: { contains: () => false }, createObjectStore: () => new Store(new Tx()), transaction: () => new Tx(), close() {} };
globalThis.IDBKeyRange = { lowerBound: (lower, lowerOpen) => ({ lower, lowerOpen }) };
globalThis.indexedDB = {
    open() {
        const req = new Req();
        req.result = fakeDb;
        queueMicrotask(() => {
            req.onupgradeneeded?.({ target: { result: fakeDb, transaction: { objectStore: () => new Store(new Tx()) } }, oldVersion: 0, newVersion: 6 });
            req.onsuccess?.();
        });
        return req;
    }
};
globalThis.chrome = { storage: { local: { get: async () => ({ dbId: 'test' }), set: async () => {} } } };

const backup = await import('../lib/archiveBackup.js');
const db = await import('../lib/db.js');

// The real `lib/db.js` page reader plus the pure serializer, as the modal runs them.
async function writeBackup() {
    const parts = [];
    let rowCount = 0;
    let after;
    for (;;) {
        const page = await db.readBusinessPage(after, 2);
        if (page.length === 0) break;
        parts.push(backup.serializeRecords(page));
        rowCount += page.length;
        after = page.at(-1).googleMapsUrl;
    }
    const header = backup.buildHeader({ extensionVersion: '9.13.0', dbSchemaVersion: await db.getArchiveSchemaVersion(), rowCount });
    return backup.serializeHeader(header) + parts.join('');
}

// Mirrors the modal: header first, then batches through restoreBusinessBatch.
async function restoreFile(text, chunkSize = 37) {
    const chunks = (async function* () { for (let i = 0; i < text.length; i += chunkSize) yield text.slice(i, i + chunkSize); })();
    const lines = backup.readLines(chunks);
    const parsed = backup.parseHeader((await lines.next()).value, { dbSchemaVersion: 6 });
    if (!parsed.ok) return parsed;
    const mode = backup.pickRestoreMode(rows.size);
    const outcome = backup.emptyOutcome();
    let requireEmpty = mode === 'replace';
    let batch = [];
    const flush = async () => {
        backup.addOutcome(outcome, await db.restoreBusinessBatch(batch, { mode, requireEmpty }));
        requireEmpty = false;
        batch = [];
    };
    for await (const line of lines) {
        if (!line.trim()) continue;
        const r = backup.parseRecordLine(line);
        if (!r.ok) { outcome.skipped++; continue; }
        batch.push(r.record);
        if (batch.length === 2) await flush();
    }
    if (batch.length) await flush();
    return { ok: true, mode, outcome };
}

const records = [fullRecord(1), fullRecord(2), fullRecord(3)];
// A historical non-canonical key must survive verbatim in replace mode.
records.push({ ...fullRecord(4), googleMapsUrl: 'import://legacy.example/0badf00d', mapsCid: undefined, website: '' });
delete records[3].mapsCid;
records[3].hasWebsite = 0;
for (const r of records) rows.set(r.googleMapsUrl, clone(r));
const original = new Map([...rows].map(([k, v]) => [k, clone(v)]));

let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

const file = await writeBackup();

await test('header names format, versions, date and row count', async () => {
    const header = JSON.parse(file.split('\n')[0]);
    assert.equal(header.format, 'ghost-map-pro-archive');
    assert.equal(header.formatVersion, 1);
    assert.equal(header.extensionVersion, '9.13.0');
    assert.equal(header.dbSchemaVersion, 6);
    assert.equal(header.rowCount, 4);
    assert.ok(!Number.isNaN(Date.parse(header.createdAt)));
    assert.equal(file.trimEnd().split('\n').length, 5);
});

await test('backup, clear, restore gives every row back field for field', async () => {
    rows.clear();
    const result = await restoreFile(file);
    assert.equal(result.mode, 'replace');
    assert.deepEqual(result.outcome, { imported: 4, merged: 0, unchanged: 0, skipped: 0, failed: 0 });
    assert.deepEqual([...rows.keys()].sort(), [...original.keys()].sort());
    for (const [key, row] of original) assert.deepEqual(rows.get(key), row, key);
});

await test('restoring the same file twice adds no duplicates', async () => {
    const result = await restoreFile(file);
    assert.equal(result.mode, 'merge');
    assert.deepEqual(result.outcome, { imported: 0, merged: 0, unchanged: 4, skipped: 0, failed: 0 });
    assert.equal(rows.size, 4);
    for (const [key, row] of original) assert.deepEqual(rows.get(key), row, key);
});

await test('merge fills holes and never overwrites populated fields', async () => {
    const key = records[0].googleMapsUrl;
    rows.set(key, { ...clone(original.get(key)), email: '', title: 'Renamed locally' });
    const result = await restoreFile(file);
    assert.deepEqual(result.outcome, { imported: 0, merged: 1, unchanged: 3, skipped: 0, failed: 0 });
    assert.equal(rows.get(key).email, original.get(key).email);
    assert.equal(rows.get(key).title, 'Renamed locally');
    rows.set(key, clone(original.get(key)));
});

await test('an invalid record is counted and skipped, the others are restored', async () => {
    rows.clear();
    const lines = file.trimEnd().split('\n');
    const damaged = [lines[0], lines[1], '{"title":"no key"}', '{not json', lines[2], '["array"]', lines[3], lines[4]].join('\n');
    const result = await restoreFile(damaged);
    assert.deepEqual(result.outcome, { imported: 4, merged: 0, unchanged: 0, skipped: 3, failed: 0 });
    assert.equal(rows.size, 4);
});

await test('replace refuses a non-empty archive and writes nothing', async () => {
    const before = rows.size;
    await assert.rejects(db.restoreBusinessBatch([fullRecord(9)], { mode: 'replace', requireEmpty: true }), /ARCHIVE_NOT_EMPTY/);
    assert.equal(rows.size, before);
});

await test('replace never overwrites an existing key', async () => {
    const key = records[1].googleMapsUrl;
    const outcome = await db.restoreBusinessBatch([{ ...records[1], title: 'clobber' }, fullRecord(10)], { mode: 'replace' });
    assert.deepEqual(outcome, { imported: 1, merged: 0, unchanged: 0, skipped: 0, failed: 1 });
    assert.equal(rows.get(key).title, original.get(key).title);
    rows.delete(fullRecord(10).googleMapsUrl);
});

await test('a backup from a newer format or schema is refused with a clear message', async () => {
    const future = backup.parseHeader(JSON.stringify({ ...JSON.parse(file.split('\n')[0]), formatVersion: 2, extensionVersion: '10.0.0' }), { dbSchemaVersion: 6 });
    assert.equal(future.ok, false);
    assert.match(future.error, /format v2 comes from a newer Ghost Map Pro \(10\.0\.0\).*Update the extension/);
    const schema = backup.parseHeader(JSON.stringify({ ...JSON.parse(file.split('\n')[0]), dbSchemaVersion: 7 }), { dbSchemaVersion: 6 });
    assert.match(schema.error, /schema v7 is newer than this build's v6/);
    assert.match(backup.parseHeader('{"format":"other"}', { dbSchemaVersion: 6 }).error, /unknown file format/);
    assert.match(backup.parseHeader('%PDF', { dbSchemaVersion: 6 }).error, /not JSON/);
});

await test('readLines handles CRLF, a missing final newline and chunk splits', async () => {
    const out = [];
    for await (const l of backup.readLines((async function* () { yield 'a\r'; yield '\nb'; yield 'c\nd'; })())) out.push(l);
    assert.deepEqual(out, ['a', 'bc', 'd']);
});

console.log(`\n${passed} passed`);

// E2E_CHROME=/path/to/chrome node tests/e2e/discovery-cid-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture, key } from './archive-fixture.mjs';

function countAccess() {
    globalThis.calls = { scans: 0, puts: 0 };
    for (const method of ['openCursor', 'getAll', 'getAllKeys', 'put']) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...args) {
            if (this.name === 'businesses') calls[method === 'put' ? 'puts' : 'scans']++;
            return original.apply(this, args);
        };
    }
}

test('BH32: concurrent discoveries commit one complete row and acknowledge one insert', async t => {
    const { save, rows, worker } = await fixture(t);
    await worker.evaluate(countAccess);
    const plus = key('Studio+Alpha', 'cd');
    const space = key('Studio%20Alpha', 'cd');
    const results = await Promise.all([
        save({ googleMapsUrl: plus, title: 'Studio', phone: '123' }),
        save({ googleMapsUrl: space, title: 'Studio', website: 'https://studio.example' })
    ]);
    console.log('discovery', results);
    assert.deepEqual(results.map(r => r.status).sort(), ['duplicate', 'saved']);
    const id = results.find(r => r.status === 'saved').id;
    assert.ok([plus, space].includes(id));
    assert.deepEqual(results.find(r => r.status === 'duplicate'), { status: 'duplicate', merged: true, id });
    assert.deepEqual(await save({ googleMapsUrl: 'https://www.google.com/maps/place/New/data=!1s0xAB:0xCD!3d44', phone: '999' }),
        { status: 'duplicate', id });
    assert.deepEqual(await worker.evaluate(() => calls), { scans: 0, puts: 2 });
    const data = await rows();
    assert.equal(data.length, 1);
    assert.equal(data[0].googleMapsUrl, id);
    assert.equal(data[0].phone, '123');
    assert.equal(data[0].website, 'https://studio.example');
    const same = await Promise.all(['address', 'email'].map(field => save({ googleMapsUrl: key('Same', 9), [field]: 'value' })));
    assert.deepEqual(same.map(r => r.status).sort(), ['duplicate', 'saved']);
});

test('different, absent, malformed and synthetic CIDs do not share contacts', async t => {
    const { save, rows } = await fixture(t);
    const urls = [key('A', 1), key('A', 2), key('B', 1) + 'xyz', key('C', 1) + 'xyz',
        'https://www.google.com/maps/place/One', 'https://www.google.com/maps/place/Two',
        'import://a.example?cid=0xab:0x1', 'import://b.example?cid=0xab:0x1'];
    for (const googleMapsUrl of urls) assert.equal((await save({ googleMapsUrl, title: googleMapsUrl })).status, 'saved');
    assert.equal((await rows()).length, urls.length);
});

test('early detail and dead-letter recovery use the physical key chosen by discovery', async t => {
    const { page, save, send, rows } = await fixture(t);
    const id = key('First', 1);
    const alias = key('Second', 1);
    await save({ googleMapsUrl: id, title: 'First', phone: '123' });
    const early = await send({ action: 'business_enrichment', payload: { googleMapsUrl: alias, fields: { address: 'Via Uno' } } });
    assert.equal(early.status, 'queued');
    assert.deepEqual(await save({ googleMapsUrl: alias, title: 'Second' }), { status: 'duplicate', id });
    assert.equal((await rows())[0].address, 'Via Uno');
    const detail = await send({ action: 'business_enrichment', payload: { googleMapsUrl: alias, fields: { rating: 4 } } });
    assert.deepEqual(detail, { status: 'enriched', id });
    assert.equal((await rows())[0].rating, 4);
    await page.evaluate(async googleMapsUrl => {
        const { enqueueDeadLetter } = await import(chrome.runtime.getURL('lib/saveDeadLetter.js'));
        await enqueueDeadLetter({ googleMapsUrl, phone: '999', website: 'https://recovered.example' }, 'AbortError');
    }, key('Third', 1));
    const drain = await send({ action: 'drain_save_dead_letter' });
    assert.equal(drain.drained, 1);
    assert.equal(drain.remaining, 0);
    await page.reload();
    const data = await rows();
    assert.equal(data.length, 1);
    assert.equal(data[0].googleMapsUrl, id);
    assert.equal(data[0].phone, '123');
    assert.equal(data[0].website, 'https://recovered.example');
});

test('detail after discovery follows the selected legacy key and stops when it disappears', async t => {
    const { seed, save, send, rows } = await fixture(t);
    const canonical = key('Legacy', 1);
    const legacy = canonical.replace('%3A', ':');
    await seed({ googleMapsUrl: legacy, title: 'Legacy' });
    await seed({ googleMapsUrl: canonical, title: 'Other' });
    const exact = await save({ googleMapsUrl: legacy, phone: '123' });
    assert.equal(exact.id, legacy);
    const enrich = googleMapsUrl => send({ action: 'business_enrichment', payload: { googleMapsUrl, fields: { address: 'Via Uno' } } });
    assert.equal((await enrich(legacy)).id, legacy);
    const data = await rows();
    const other = data.find(row => row.googleMapsUrl === canonical);
    assert.equal(other.address, undefined);
    assert.equal(other.phone, undefined);
    assert.equal(data.find(row => row.googleMapsUrl === legacy).address, 'Via Uno');
    await send({ action: 'delete_business_batch', urls: [legacy] });
    await enrich(legacy);
    assert.deepEqual(await rows(), [other]);
});

test('a later conflict invalidates the discovery target and stays in the dead-letter queue', async t => {
    const { save, page, rows, send } = await fixture(t);
    const alias = key('Alias', 3);
    await save({ googleMapsUrl: key('First', 3), title: 'First' });
    assert.equal((await save({ googleMapsUrl: alias })).status, 'duplicate');
    await page.evaluate(async googleMapsUrl => {
        const { saveBusiness } = await import(chrome.runtime.getURL('lib/db.js'));
        await saveBusiness({ googleMapsUrl, title: 'Second' });
    }, key('Second', 3));
    const before = await rows();
    assert.equal(before.length, 2);
    const conflict = await save({ googleMapsUrl: alias, address: 'Wrong' });
    assert.equal(conflict.status, 'error');
    assert.match(conflict.error, /conflict/i);
    const batch = await send({ action: 'save_business_batch', payload: { businesses: [{ googleMapsUrl: alias, phone: 'Wrong' }] } });
    assert.equal(batch.errors, 1);
    const drain = await send({ action: 'drain_save_dead_letter' });
    assert.equal(drain.drained, 0);
    assert.equal(drain.remaining, 1);
    await send({ action: 'business_enrichment', payload: { googleMapsUrl: alias, fields: { address: 'Wrong' } } });
    assert.deepEqual(await rows(), before);
});

test('v5 copy preserves physical keys, prefers exact matches and rejects ambiguous aliases', async t => {
    const { page } = await fixture(t);
    await page.evaluate(countAccess);
    const first = key('First', 1);
    const second = key('Second', 1);
    const legacy = key('Legacy', 2).replace('%3A', ':');
    const source = [first, second, legacy].map((googleMapsUrl, i) => ({ googleMapsUrl, phone: String(i), hasWebsite: 0 }));
    const result = await page.evaluate(async (source, ambiguous, unique) => {
        const { default: singleton } = await import(chrome.runtime.getURL('lib/db.js'));
        const { CONFIG } = await import(chrome.runtime.getURL('lib/config.js'));
        const db = new singleton.constructor();
        db.dbName = 'discovery-v5-copy';
        const version = CONFIG.db.version;
        CONFIG.db.version = 5;
        const copy = await db._openDatabase();
        CONFIG.db.version = version;
        const tx = copy.transaction('businesses', 'readwrite');
        for (const row of source) tx.objectStore('businesses').add(row);
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
        copy.close();
        const before = (await indexedDB.databases()).find(d => d.name === db.dbName).version;
        calls.scans = 0;
        db.db = await db._openDatabase();
        const migrationScans = calls.scans;
        calls.scans = 0;
        const exact = await db.saveBusinessFillHoles({ googleMapsUrl: source[1].googleMapsUrl, address: 'Exact' });
        const resolved = await db.saveBusinessFillHoles({ googleMapsUrl: unique, address: 'Unique' });
        let conflict;
        try { await db.saveBusinessFillHoles({ googleMapsUrl: ambiguous, address: 'Wrong' }); }
        catch (error) { conflict = error.message; }
        const scans = calls.scans;
        const data = await db.getAllBusinesses();
        await db.deleteBusiness(source[0].googleMapsUrl);
        const late = await db.updateBusinessMerge(source[0].googleMapsUrl, { phone: 'Wrong' });
        await db.saveBusiness({ googleMapsUrl: ambiguous, title: 'Independent full put' });
        const survivor = await db.getBusiness(source[1].googleMapsUrl);
        const full = await db.getBusiness(ambiguous);
        db.db.close();
        return { before, after: db.db.version, migrationScans, scans, data, exact, resolved, conflict, late, survivor, full };
    }, source, key('Ambiguous', 1), key('Unique', 2));
    console.log('migration', result.before, result.after, result.migrationScans, result.scans, result.conflict);
    assert.equal(result.before, 5);
    assert.equal(result.after, 6);
    assert.equal(result.migrationScans, 1);
    assert.equal(result.scans, 0);
    assert.equal(result.exact, second);
    assert.equal(result.resolved, legacy);
    assert.match(result.conflict, /conflict/i);
    assert.deepEqual(result.data.map(r => [r.googleMapsUrl, r.phone, r.address]).sort(),
        [[first, '0', undefined], [second, '1', 'Exact'], [legacy, '2', 'Unique']].sort());
    assert.equal(result.late, null);
    assert.deepEqual(result.survivor, result.data.find(r => r.googleMapsUrl === second));
    assert.equal(result.full.title, 'Independent full put');
});

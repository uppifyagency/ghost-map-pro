// E2E_CHROME=/path/to/chrome node tests/e2e/discovery-detail-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fixture, key } from './archive-fixture.mjs';

async function restart({ page, worker, send }) {
    await worker.evaluate(() => { self.beforeRestart = true; });
    await worker.close();
    assert.equal((await send({ action: 'ping' })).status, 'alive');
    const target = await page.browser().waitForTarget(t => t.type() === 'service_worker' && t.url() === worker.url());
    const replacement = await target.worker();
    assert.equal(await replacement.evaluate(() => self.beforeRestart), undefined);
}

test('31s detail: keep the alias decision and never normalize a deleted physical key into its survivor', { timeout: 60_000 }, async t => {
    const ctx = await fixture(t);
    const { save, send, rows, seed } = ctx;
    const id = key('Original', 9);
    const alias = key('Alias', 9);
    const survivor = key('Legacy', 1);
    const deleted = survivor.replace('%3A', ':');
    await save({ googleMapsUrl: id, title: 'Original' });
    assert.equal((await save({ googleMapsUrl: alias })).id, id);
    await seed({ googleMapsUrl: survivor, title: 'Survivor', mapsCid: '0xab:0x1' });
    await seed({ googleMapsUrl: deleted, title: 'Former', mapsCid: '0xab:0x1' });
    assert.equal((await save({ googleMapsUrl: deleted })).id, deleted);
    assert.equal((await send({ action: 'delete_business_batch', urls: [deleted] })).deleted, 1);
    const before = (await rows()).find(r => r.googleMapsUrl === survivor);
    const enrich = (googleMapsUrl, fields) => send({ action: 'business_enrichment', payload: { googleMapsUrl, fields } });
    assert.equal((await enrich(deleted, { rating: 4 })).status, 'not_found');
    await wait(31_000);
    const late = await enrich(alias, { address: 'Via Uno' });
    const removed = await enrich(deleted, { address: 'Wrong' });
    await wait(2300);
    const after = await rows();
    await restart(ctx);
    const resumed = await enrich(alias, { rating: 4 });
    const stale = await enrich(deleted, { website: 'https://wrong.example' });
    const pinned = await send({ action: 'business_enrichment', payload: {
        id: deleted, googleMapsUrl: survivor, fields: { phone: '+390612345678' }
    } });
    assert.deepEqual(pinned, { status: 'not_found', id: deleted });
    const final = await rows();
    console.log('31s', late.status, removed.status, 'restart', resumed.status, stale.status);
    assert.deepEqual(after.find(r => r.googleMapsUrl === survivor), before);
    assert.deepEqual(final.find(r => r.googleMapsUrl === survivor), before);
    assert.equal(after.find(r => r.googleMapsUrl === id).address, 'Via Uno');
    assert.equal(final.find(r => r.googleMapsUrl === id).rating, 4);
    assert.deepEqual([late.id, resumed.id, removed.id, stale.id], [id, id, deleted, deleted]);
});

test('observer retains the discovery key across worker restart and a later same-URL insertion', { timeout: 25_000 }, async t => {
    const ctx = await fixture(t);
    const { page, save, rows } = ctx;
    const original = key('Original', 8);
    await save({ googleMapsUrl: original, title: 'Original' });
    const href = 'https://www.google.com/maps/place/Card/data=!1s0xab:0x8!8m2!3d45!4d9!16s%2Fg%2F11x!19sChIJtest';
    const decision = await page.evaluate(async url => {
        const { DOMObserver } = await import(chrome.runtime.getURL('content/gmb/observer.js'));
        const ready = Promise.withResolvers();
        Object.defineProperty(DOMObserver.prototype, 'onNewBusiness', {
            set(fn) { this.onCard = fn; ready.resolve(this); },
            get() { return this.onCard; }
        });
        await import(chrome.runtime.getURL('content/gmb/index.js'));
        const observer = await ready.promise;
        window.__gmpEnableDetailFetch = true;
        observer.extractBusinessData = async () => ({ googleMapsUrl: url, title: 'Card' });
        const saved = Promise.withResolvers();
        const sent = Promise.withResolvers();
        globalThis.enriched = sent.promise;
        const send = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (message, ...args) => {
            const response = send(message, ...args);
            if (message.action === 'business_found') saved.resolve(response);
            if (message.action === 'business_enrichment') sent.resolve(response);
            return response;
        };
        window.addEventListener('message', e => {
            if (e.data?.type === 'gmp:detail:request') globalThis.pendingId = e.data.id;
        });
        observer.processingQueue.push({ url, element: {} });
        await observer.processQueue();
        return saved.promise;
    }, href);
    assert.equal(decision.id, original);
    await page.waitForFunction(() => !!globalThis.pendingId);
    await page.evaluate(() => chrome.storage.session.clear());
    await restart(ctx);
    const reply = await page.evaluate(async url => {
        const { saveBusiness } = await import(chrome.runtime.getURL('lib/db.js'));
        await saveBusiness({ googleMapsUrl: url, title: 'New arrival' });
        window.postMessage({ type: 'gmp:detail:response', id: pendingId, ok: true, fields: { address: 'Via Due' } }, location.origin);
        return enriched;
    }, href);
    const data = await rows();
    console.log('observer', decision.id, reply.id);
    assert.equal(reply.id, original);
    assert.equal(data.find(r => r.title === 'Original').address, 'Via Due');
    assert.equal(data.find(r => r.title === 'New arrival').address, undefined);
});

test('unbound detail uses the exact discovery decision for raw and long Maps URLs', async t => {
    const { save, send, rows } = await fixture(t);
    for (const googleMapsUrl of [
        key('Short', 1).replace('%3A', ':'),
        'https://www.google.com/maps/place/Long/data=!1s0xab:0x2!3d44'
    ]) {
        const { id } = await save({ googleMapsUrl, title: 'Card' });
        assert.notEqual(id, googleMapsUrl);
        const payload = { googleMapsUrl, fields: { address: 'Via Tre' } };
        assert.deepEqual(await send({ action: 'business_enrichment', payload }), { status: 'enriched', id });
        assert.equal((await rows()).find(r => r.googleMapsUrl === id).address, 'Via Tre');
    }
});

test('clear without getKeys preserves a new decision for the same source URL', { timeout: 25_000 }, async t => {
    const { page, worker, save, send } = await fixture(t);
    const id = key('Shared', 7);
    const raw = id.replace('%3A', ':');
    await save({ googleMapsUrl: raw, title: 'Before' });
    await page.evaluate(async () => {
        if (!await chrome.offscreen.hasDocument()) {
            await chrome.offscreen.createDocument({
                url: 'offscreen/index.html', reasons: ['DOM_PARSER'], justification: 'Offline archive test'
            });
        }
    });
    const target = await page.browser().waitForTarget(t => t.url().endsWith('offscreen/index.html'));
    const client = await target.createCDPSession();
    await worker.evaluate(() => {
        const session = chrome.storage.session;
        const read = session.get.bind(session);
        self.listing = Promise.withResolvers();
        self.resume = Promise.withResolvers();
        session.getKeys = undefined;
        session.get = async keys => {
            const result = await read(keys);
            if (keys === null) {
                listing.resolve();
                await resume.promise;
            }
            return result;
        };
    });
    const clear = client.send('Runtime.evaluate', {
        expression: "chrome.runtime.sendMessage({action: 'clear_data'})", awaitPromise: true, returnByValue: true
    });
    await worker.evaluate(() => listing.promise);
    const saving = save({ googleMapsUrl: raw, title: 'After' });
    await page.waitForFunction(async id => {
        const { getBusiness } = await import(chrome.runtime.getURL('lib/db.js'));
        return (await getBusiness(id))?.title === 'After';
    }, {}, id);
    await worker.evaluate(() => resume.resolve());
    assert.equal((await clear).result.value.status, 'cleared');
    assert.equal((await saving).status, 'saved');
    const payload = { googleMapsUrl: raw, fields: { address: 'Via Quattro' } };
    assert.deepEqual(await send({ action: 'business_enrichment', payload }), { status: 'enriched', id });
});

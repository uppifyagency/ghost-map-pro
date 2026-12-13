// E2E_CHROME=/path/to/chrome node tests/e2e/late-writes-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const key = (slug, id) => `https://www.google.com/maps/place/${slug}?cid=0xab%3A0x${id}`;

function countPuts() {
    globalThis.puts = [];
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (row, ...args) {
        if (this.name === 'businesses') puts.push(row.title);
        return put.call(this, row, ...args);
    };
}

async function fixture(t) {
    assert.ok(process.env.E2E_CHROME);
    const browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, pipe: true, headless: true,
        enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
        args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const target = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const page = await browser.newPage();
    await page.goto(target.url().replace('background/sw.js', 'ui/sidepanel.html'));
    const send = message => page.evaluate(m => chrome.runtime.sendMessage(m), message);
    const rows = async () => (await send({ action: 'get_all_businesses' })).businesses;
    const save = payload => send({ action: 'business_found', payload: { timestamp: Date.now(), ...payload } });
    assert.deepEqual(await rows(), []);
    // Seed historical keys directly so discovery cannot collapse the aliases.
    const seed = row => page.evaluate(async row => {
        const { initDB } = await import(chrome.runtime.getURL('lib/db.js'));
        const db = await initDB();
        const tx = db.transaction('businesses', 'readwrite');
        tx.objectStore('businesses').add({ timestamp: Date.now(), hasWebsite: row.website ? 1 : 0, ...row });
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
    }, row);
    return { page, send, rows, save, seed, worker: await target.worker() };
}

for (const sharedCid of [false, true]) {
    test(`late website after cleanup, shared CID = ${sharedCid}`, async t => {
        const { page, send, save, seed, rows } = await fixture(t);
        const deleted = key('Delete', 1);
        const updated = key('Update', sharedCid ? 1 : 2);
        const control = sharedCid ? key('Control', 3).replace('%3A', ':') : key('Control', 3);
        const insert = sharedCid ? seed : save;
        await insert({ googleMapsUrl: deleted, title: 'Delete', timestamp: Date.now() - 35 * 86400000 });
        await insert({ googleMapsUrl: updated, title: 'Update' });
        await insert({ googleMapsUrl: control, title: 'Control' });
        assert.equal((await rows()).length, 3);
        await page.evaluate(countPuts);
        await page.evaluate(async () => {
            const { extractMissingWebsites } = await import(chrome.runtime.getURL('background/website-extractor.js'));
            globalThis.pending = new Map();
            globalThis.run = extractMissingWebsites({
                extractWebsiteFromGMB: url => new Promise(resolve => pending.set(url, resolve))
            });
        });
        await page.waitForFunction(() => pending.size === 3);
        const { urls } = await send({ action: 'get_old_business_ids', payload: { daysAgo: 30 } });
        assert.deepEqual(urls, [deleted]);
        assert.equal((await send({ action: 'delete_business_batch', urls })).deleted, 1);
        await save({ googleMapsUrl: updated, title: 'Update', website: 'https://new.example', phone: '123' });
        const current = (await rows()).find(r => r.googleMapsUrl === updated);
        assert.equal(current.website, 'https://new.example');
        assert.equal(current.phone, '123');
        const result = await page.evaluate(async control => {
            for (const [url, resolve] of pending) resolve(url === control ? 'https://control.example' : 'https://old.example');
            return { stats: await run, puts };
        }, control);
        await page.reload();
        const after = await rows();
        console.log('website', result, after.map(r => [r.title, r.website, r.phone]));
        assert.deepEqual(result.puts, ['Control']);
        assert.deepEqual(result.stats, { processed: 3, found: 1, errors: 0, blocked: 0 });
        assert.equal(after.length, 2);
        assert.deepEqual(after.find(r => r.googleMapsUrl === updated), current);
        assert.equal(after.find(r => r.googleMapsUrl === control)?.website, 'https://control.example');
    });
}

test('R1: deleting one physical key never redirects a late merge to a surviving alias', async t => {
    const { page, seed } = await fixture(t);
    await seed({ googleMapsUrl: key('Former', 1), website: 'https://old.example' });
    await seed({ googleMapsUrl: key('Survivor', 1), website: 'https://kept.example', email: 'keep@kept.example' });
    const [before, committed, after] = await page.evaluate(async (former, survivor) => {
        const db = await import(chrome.runtime.getURL('lib/db.js'));
        const before = await db.getBusiness(survivor);
        await db.deleteBusiness(former);
        const committed = await db.updateBusinessMerge(former, { email: 'late@old.example', emailScraped: true });
        return [before, committed, await db.getBusiness(survivor)];
    }, key('Former', 1), key('Survivor', 1));
    assert.equal(before.email, 'keep@kept.example');
    assert.equal(committed, null);
    assert.deepEqual(after, before);
});

test('email queue announces and stores only results for a surviving, unchanged site', { timeout: 30000 }, async t => {
    const { page, worker, send, rows, seed } = await fixture(t);
    const jobs = ['delete', 'update', 'control'];
    const keys = [key('Delete', 1), key('Update', 1), key('Control', 3)];
    for (const [i, title] of jobs.entries()) {
        await seed({ googleMapsUrl: keys[i], title, website: `https://${title}.example.it` });
    }
    await page.evaluate(() => {
        globalThis.found = [];
        chrome.runtime.onMessage.addListener(({ action, payload }) => {
            if (action === 'email_found') found.push([payload.id, payload.email]);
        });
    });
    await worker.evaluate(countPuts);
    await worker.evaluate(jobs => {
        globalThis.gates = new Map(jobs.map(name => [name, {
            start: Promise.withResolvers(), release: Promise.withResolvers()
        }]));
        globalThis.fetch = async url => {
            const { hostname, pathname } = new URL(url);
            const gate = gates.get(hostname.split('.')[0]);
            if (!gate || pathname !== '/') return new Response('', { status: 404 });
            gate.start.resolve();
            await gate.release.promise;
            return new Response(`<html><body>${'contact '.repeat(50)}<a href="mailto:info@${hostname}">info@${hostname}</a></body></html>`);
        };
    }, jobs);
    const start = await send({ action: 'start_email_scraping' });
    assert.equal(start.count, 3);
    await Promise.all(jobs.map(async (name, i) => {
        await worker.evaluate(name => gates.get(name).start.promise, name);
        await page.evaluate(async (name, key) => {
            const db = await import(chrome.runtime.getURL('lib/db.js'));
            if (name === 'delete') await db.deleteBusiness(key);
            else if (name === 'update') await db.updateBusinessMerge(key, {
                website: 'https://new.example.it', email: 'keep@new.example.it'
            });
        }, name, keys[i]);
        await worker.evaluate(name => gates.get(name).release.resolve(), name);
    }));
    await page.waitForFunction(async () => {
        const { active, pending } = await chrome.runtime.sendMessage({ action: 'get_queue_status' });
        return active === 0 && pending === 0;
    });
    const found = await page.evaluate(() => found);
    const puts = await worker.evaluate(() => puts);
    await page.reload();
    const after = await rows();
    console.log('email', { puts, found }, after.map(r => [r.title, r.website, r.email]));
    assert.deepEqual(puts, ['control']);
    assert.deepEqual(found, [[keys[2], 'info@control.example.it']]);
    assert.equal(after.length, 2);
    const updated = after.find(r => r.googleMapsUrl === keys[1]);
    assert.equal(updated.email, 'keep@new.example.it');
    assert.ok(!updated.emailScraped);
    assert.equal(after.find(r => r.googleMapsUrl === keys[2])?.email, 'info@control.example.it');
});

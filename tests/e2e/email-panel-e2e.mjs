// E2E_CHROME=/path/to/chrome node tests/e2e/email-panel-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

async function fixture(t) {
    const browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, pipe: true, headless: true,
        enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
        args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const sw = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await sw.worker();
    await worker.evaluate(() => {
        globalThis.roots = [];
        globalThis.hold = Promise.withResolvers();
        globalThis.fetch = async input => {
            const u = new URL(input.url || input);
            if (!u.hostname.endsWith('.example') || u.pathname !== '/') return new Response('', { status: 404 });
            roots.push(u.hostname);
            await hold.promise;
            return new Response('<html><body> info@' + u.hostname + ' <p>' + 'Lorem ipsum '.repeat(160) + '</p></body></html>',
                { headers: { 'Content-Type': 'text/html' } });
        };
    });
    const url = sw.url().replace('background/sw.js', 'ui/sidepanel.html');
    const page = await browser.newPage();
    await page.goto(url);
    await page.evaluate(() => {
        globalThis.ends = [];
        chrome.runtime.onMessage.addListener(m => {
            if (m.action === 'email_scraping_finished') ends.push(m.payload);
        });
    });
    const send = (action, payload) => page.evaluate(m => chrome.runtime.sendMessage(m), { action, payload });
    const until = fn => page.waitForFunction(fn, { timeout: 10000, polling: 50 });
    const release = () => worker.evaluate(() => hold.resolve());
    return { browser, page, url, send, worker, until, release };
}

test('reopen after the last active job drained under Stop, then explicitly Resume once', async t => {
    const { browser, page, url, send, worker, until, release } = await fixture(t);
    await send('import_url_batch', { urls: ['https://one.example'] });
    const { batchId } = await send('start_email_scraping');
    await worker.evaluate(async () => {
        for (let i = 0; !roots.length && i < 250; i++) await new Promise(resolve => setTimeout(resolve, 20));
        if (!roots.length) throw Error('First request did not reach the worker');
    });
    assert.ok(batchId);
    const stale = await send('stop_email_scraping', { batchId: 'earlier-run' });
    assert.equal(stale.status, 'batch_mismatch');
    const running = await send('get_queue_status');
    assert.deepEqual([running.batchId, running.isPaused, running.active], [batchId, false, 1]);
    assert.equal((await send('stop_email_scraping')).status, 'paused');
    await release();
    await until(async () => !(await chrome.runtime.sendMessage({ action: 'get_queue_status' })).active);
    const reopened = await browser.newPage();
    await reopened.goto(url);
    await reopened.waitForFunction(() => !!statsRefreshInterval, { timeout: 6000 });
    assert.equal((await send('get_queue_status')).pauseReason, 'user');
    assert.equal(await page.evaluate(() => ends.length), 0);
    assert.match(await reopened.$eval('#emailBtn', e => e.textContent), /Resume/);
    await reopened.$eval('#emailBtn', e => e.click());
    await until(() => ends.length);
    await reopened.waitForFunction(() => document.querySelector('#statusText').textContent === 'Idle'
        && !document.querySelector('#emailBtn').disabled, { timeout: 6000 });
    assert.deepEqual(await worker.evaluate(() => roots), ['one.example']);
    assert.deepEqual(await page.evaluate(() => ends.map(e => [e.processed, e.total])), [[1, 1]]);
    assert.equal((await send('get_queue_status')).status, 'completed');
    assert.equal(typeof (await send('get_stats')).queue, 'number');
});

test('second IndexedDB get fails during Retry, one job runs and only the other row remains retryable', async t => {
    const { page, send, worker, until, release } = await fixture(t);
    for (const id of ['one', 'two']) {
        await send('business_found', { title: id, website: 'https://' + id + '.example',
            googleMapsUrl: 'import://' + id + '.example/1', timestamp: Date.now(),
            emailScraped: true, scrapeError: 'failure', email: '' });
    }
    await worker.evaluate(() => {
        const get = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
            if (this.name === 'businesses' && key.includes('two.example')) {
                throw new DOMException('fixture failure', 'QuotaExceededError');
            }
            return get.call(this, key);
        };
    });
    const result = await send('retry_failed_businesses');
    assert.deepEqual([result.success, result.count, result.failed, result.partial], [true, 1, 1, true]);
    assert.equal((await send('retry_failed_businesses')).success, false);
    await release();
    await until(() => ends.length);
    assert.deepEqual(await worker.evaluate(() => roots), ['one.example']);
    assert.deepEqual(await page.evaluate(() => ends.map(e => [e.processed, e.total, e.found])), [[1, 1, 1]]);
    assert.deepEqual((await send('get_failed_businesses')).businesses.map(b => b.title), ['two']);
});

for (const action of ['clear_data', 'factory_reset']) {
    test(action + ' invalidates an older Retry before reimport of the same failed site', async t => {
        const { browser, page, url, send, worker, until, release } = await fixture(t);
        await page.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
        const panel = await (await browser.waitForTarget(t => t !== page.target() && t.url() === url)).asPage();
        assert.equal(await panel.evaluate(async () => (await chrome.tabs.getCurrent())?.id ?? null), null);
        const seed = title => send('business_found', {
            googleMapsUrl: 'import://one.example/1', website: 'https://one.example',
            title, emailScraped: true, scrapeError: 'failure', timestamp: Date.now()
        });
        assert.equal((await seed('old')).status, 'saved');
        await worker.evaluate(() => {
            // Let the readonly transaction close, but hold delivery of its last result.
            globalThis.readDone = Promise.withResolvers();
            const open = IDBObjectStore.prototype.openCursor;
            IDBObjectStore.prototype.openCursor = function (...args) {
                const request = open.apply(this, args);
                if (this.name !== 'businesses' || !new Error().stack.includes('getFailedBusinesses')) return request;
                IDBObjectStore.prototype.openCursor = open;
                request.addEventListener('success', event => {
                    if (request.result) return;
                    event.stopImmediatePropagation();
                    globalThis.finishRead = () => request.onsuccess(event);
                    readDone.resolve();
                });
                return request;
            };
        });
        const retry = send('retry_failed_businesses');
        await worker.evaluate(() => Promise.race([
            readDone.promise,
            new Promise((_, reject) => setTimeout(() => reject(Error('Retry cursor did not drain')), 5000))
        ]));
        const cleared = await panel.evaluate(action => chrome.runtime.sendMessage({ action }), action);
        assert.equal(cleared.status, action === 'clear_data' ? 'cleared' : 'success');
        assert.equal((await seed('new')).status, 'saved');
        await worker.evaluate(() => finishRead());
        const stale = await retry;
        const rows = (await send('get_all_businesses')).businesses;
        assert.deepEqual(rows.map(b => [b.title, b.emailScraped, b.scrapeError]), [['new', true, 'failure']]);
        assert.equal(stale.success, false);
        assert.equal((await send('get_queue_status')).batchId, undefined);
        assert.deepEqual(await worker.evaluate(() => roots), []);
        assert.equal(await page.evaluate(() => ends.length), 0);

        await release();
        assert.equal((await send('retry_failed_businesses')).count, 1);
        await until(() => ends.length);
        assert.deepEqual(await worker.evaluate(() => roots), ['one.example']);
        assert.deepEqual(await page.evaluate(() => ends.map(e => e.found)), [1]);
    });
}

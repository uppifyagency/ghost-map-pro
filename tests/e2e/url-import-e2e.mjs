// E2E_CHROME=/path/to/chrome node tests/e2e/url-import-e2e.mjs
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { parseCsv } from '../../scripts/icp-geo-enrich.mjs';

const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME,
    enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
    pipe: true,
    args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
});
try {
    const sw = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await sw.worker();
    const tab = await browser.newPage();
    const url = sw.url().replace('background/sw.js', 'ui/sidepanel.html');
    await tab.goto(url);
    await tab.bringToFront();
    await tab.evaluate(async () => {
        const { id: windowId } = await chrome.windows.getCurrent();
        document.addEventListener('click', () => chrome.sidePanel.open({ windowId }), { once: true });
    });
    await tab.mouse.click(1, 1);
    const target = await browser.waitForTarget(t => t !== tab.target() && t.url() === url, { timeout: 10000 });
    const panel = await target.asPage();
    panel.setDefaultTimeout(10000);
    await panel.waitForSelector('#startBtn');
    assert.equal(await panel.evaluate(async () => (await chrome.tabs.getCurrent())?.id), undefined);
    assert.equal(await panel.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length), 1);
    console.log(process.version, await browser.version(), 'SIDE_PANEL');

    await worker.evaluate(() => {
        globalThis.writes = [];
        globalThis.quota = true;
        const { get } = IDBObjectStore.prototype;
        IDBObjectStore.prototype.get = function (key) {
            if (globalThis.quota && String(key).includes('full.example')) {
                throw new DOMException('Fixture quota', 'QuotaExceededError');
            }
            return get.call(this, key);
        };
        for (const method of ['put', 'add']) {
            const original = IDBObjectStore.prototype[method];
            IDBObjectStore.prototype[method] = function (value, ...args) {
                const request = original.call(this, value, ...args);
                if (this.name === 'businesses') {
                    this.transaction.addEventListener('complete', () => globalThis.writes.push(value.website));
                }
                return request;
            };
        }
    });
    const writes = () => worker.evaluate(() => globalThis.writes.slice().sort());
    const click = selector => panel.$eval(selector, el => el.click());
    const upload = async content => {
        await panel.$eval('#importFileInput', (input, content) => {
            const data = new DataTransfer();
            data.items.add(new File([content], 'sites.csv'));
            input.files = data.files;
            input.dispatchEvent(new Event('change'));
        }, content);
        await panel.waitForSelector('#importPreview', { visible: true });
    };
    const confirm = async () => {
        await click('#btnConfirmImport');
        await panel.waitForSelector('#btnConfirmImport:enabled');
        return panel.evaluate(() => ({
            retry: !!document.querySelector('#importPreview').getClientRects().length,
            toast: document.querySelector('.toast:last-child').textContent,
            status: document.querySelector('.toast:last-child').classList[1],
            activity: [...document.querySelectorAll('.activity-item')].find(el =>
                el.querySelector('.activity-name').textContent === 'URL Import')?.querySelector('.activity-detail').classList[1]
        }));
    };
    const sites = 'website\nwebsite-lab.example\ncurl.example\nplain.example\ngoogle.com.example\nmaps.google.com\ngoogle.com';
    await upload(sites);
    await click('#btnClearImport');
    assert.deepEqual(await writes(), []);

    await upload('full.example');
    const full = await confirm();
    console.log('full', full, await writes());
    assert.deepEqual(await writes(), []);
    assert.ok(full.retry);
    assert.equal(full.status, 'error');
    assert.equal(full.activity, 'error');
    assert.match(full.toast, /1 failed/i);
    assert.match(full.toast, /storage full/i);
    await click('#btnClearImport');

    await upload(sites + '\nfull.example');
    const partial = await confirm();
    console.log('partial', partial, await writes());
    assert.ok(partial.retry);
    assert.equal(partial.status, 'warning');
    assert.equal(partial.activity, 'warning');
    assert.match(partial.toast, /4 added.*1 failed/i);
    const expected = ['curl', 'google.com', 'plain', 'website-lab'].map(site => 'https://' + site + '.example');
    assert.deepEqual(await writes(), expected);
    await panel.waitForFunction(() => document.querySelector('#heroNumber').textContent.trim() === '4');
    await worker.evaluate(() => { globalThis.quota = false; });
    const retry = await confirm();
    console.log('retry', retry, await writes());
    assert.equal(retry.retry, false);
    assert.equal(retry.status, 'success');
    assert.match(retry.toast, /4 duplicates/i);
    expected.push('https://full.example');
    expected.sort();
    assert.deepEqual(await writes(), expected);

    await panel.reload();
    await panel.waitForFunction(() => document.querySelector('#heroNumber').textContent.trim() === '5');
    const csv = await panel.evaluate(async () => (await chrome.runtime.sendMessage({ action: 'export_data' })).csv);
    const { header, rows } = parseCsv(csv);
    assert.deepEqual(rows.map(row => row[header.indexOf('Website')]).sort(), expected);
    const result = await tab.evaluate(() => chrome.runtime.sendMessage({
        action: 'business_found',
        payload: { title: 'Signal', website: 'https://signal.example', googleMapsUrl: 'https://fixture.invalid/maps/place/Signal' }
    }));
    assert.equal(result.status, 'saved');
    await panel.waitForSelector('.activity-item');
    assert.ok(await panel.$$eval('.activity-item', items => items.some(item =>
        item.querySelector('.activity-name').textContent === 'Signal' &&
        item.querySelector('.activity-detail').textContent === '+website')));
    console.log('Reload, CSV and Signal +website passed');
} finally {
    await browser.close();
}

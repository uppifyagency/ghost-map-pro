// E2E_CHROME=<Chrome for Testing> node --test tests/e2e/reset-cleanup-e2e.mjs
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const click = (page, selector) => page.$eval(selector, el => el.click());
const send = (page, action, payload) => page.evaluate(msg => chrome.runtime.sendMessage(msg), { action, payload });
const hero = (page, n) => page.waitForFunction(value => document.querySelector('#heroNumber').textContent === value,
    { polling: 30 }, String(n));

async function openFixture(t) {
    assert.ok(process.env.E2E_CHROME, 'Set E2E_CHROME to Chrome for Testing');
    const browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, enableExtensions: [resolve('.')], pipe: true,
        args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const sw = await browser.waitForTarget(target => target.type() === 'service_worker' && target.url().endsWith('/background/sw.js'));
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(sw.url().replace('background/sw.js', 'ui/sidepanel.html'));
    await page.bringToFront();
    await page.waitForSelector('#startBtn');
    return { page, worker: await sw.worker(), browser };
}

async function nativePanel({ page, browser }) {
    await page.evaluate(async () => {
        const { id: windowId } = await chrome.windows.getCurrent();
        const button = document.createElement('button');
        button.id = 'openPanel';
        button.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
        button.onclick = () => chrome.sidePanel.open({ windowId });
        document.body.append(button);
    });
    await page.click('#openPanel');
    const target = await browser.waitForTarget(t => t !== page.target() && t.url() === page.url());
    const panel = await target.asPage();
    panel.setDefaultTimeout(10000);
    await panel.waitForSelector('#startBtn');
    assert.equal(await panel.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length), 1);
    assert.equal(await panel.evaluate(async () => (await chrome.tabs.getCurrent())?.id), undefined);
    return panel;
}

async function save(page, name, days = 1, email = '') {
    const result = await send(page, 'business_found', {
        title: name, googleMapsUrl: `import://${name}.example/1`, website: `https://${name}.example`,
        timestamp: Date.now() - days * 86400000, email
    });
    assert.equal(result.status, 'saved');
}

async function watchReset(page, simulated = false, response = null) {
    page.on('dialog', dialog => dialog.accept());
    await page.evaluate((simulate, reply) => {
        const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
        window.requests = [];
        chrome.runtime.sendMessage = async (msg, ...args) => {
            if (msg.action !== 'factory_reset') return sendMessage(msg, ...args);
            const result = simulate ? reply ?? undefined : await sendMessage(msg, ...args);
            window.requests.push(result?.status ?? 'absent');
            return result;
        };
    }, simulated, response);
}

async function screen(page) {
    return page.evaluate(() => ({
        hero: document.querySelector('#heroNumber').textContent,
        phase: document.querySelector('#phaseCount1').textContent,
        email: document.querySelector('#activityList').textContent.includes('old@single.example'),
        empty: !!document.querySelector('#activityList #activityEmpty')?.getClientRects().length,
        notices: [...document.querySelectorAll('.toast')].filter(el => /reset/i.test(el.textContent))
            .map(el => el.classList.contains('success') ? 'success' : el.classList.contains('error') ? 'error' : 'other')
    }));
}

test('tab rejects reset and retains both records after reload', async t => {
    const { page } = await openFixture(t);
    await save(page, 'first');
    await save(page, 'second');
    await page.reload();
    await hero(page, 2);
    await wait(600);
    await watchReset(page);
    await click(page, '#globalResetBtn');
    await page.waitForSelector('.toast');
    assert.deepEqual(await page.evaluate(() => window.requests), ['rejected']);
    const immediate = await screen(page);
    await wait(750);
    const settled = await screen(page);
    await page.reload();
    await hero(page, 2);
    assert.equal((await send(page, 'get_stats')).total, 2);
    assert.deepEqual([immediate.hero, settled.hero, immediate.notices], ['2', '2', ['error']]);
});

for (const reply of [null, { status: 'error' }, { status: 'unknown' }]) {
    test(`reset with ${reply?.status ?? 'absent'} reply keeps the screen`, async t => {
        const { page } = await openFixture(t);
        await save(page, 'keep');
        await page.reload();
        await hero(page, 1);
        await wait(600);
        await watchReset(page, true, reply);
        await click(page, '#resetBtn');
        await page.waitForSelector('.toast');
        const result = await screen(page);
        assert.deepEqual([result.hero, result.notices], ['1', ['error']]);
    });
}

for (const partial of [false, true]) {
    test(`native reset ${partial ? 'partial' : 'success'} after import, with a second panel`, async t => {
        const fixture = await openFixture(t);
        const { page, worker } = fixture;
        const panel = await nativePanel(fixture);
        await watchReset(panel);
        if (partial) {
            await worker.evaluate(() => {
                IDBObjectStore.prototype.clear = () => { throw Error('fixture clear failed'); };
                indexedDB.deleteDatabase = () => { throw Error('fixture delete failed'); };
            });
        }
        await panel.evaluate(() => {
            const input = document.querySelector('#importFileInput');
            const data = new DataTransfer();
            data.items.add(new File(['website\nsingle.example\n'], 'fixture.csv', { type: 'text/csv' }));
            input.files = data.files;
            input.dispatchEvent(new Event('change'));
        });
        await panel.waitForFunction(() => document.querySelector('#importCountBadge').textContent.includes('URL'), { polling: 30 });
        // Hold the import frame until the reset reply, independent of Chrome's frame rate.
        await panel.evaluate(() => {
            const { requestAnimationFrame, cancelAnimationFrame } = window;
            const frames = new Map();
            let id = 0;
            window.requestAnimationFrame = callback => {
                frames.set(++id, callback);
                return id;
            };
            window.cancelAnimationFrame = key => frames.delete(key);
            window.releaseFrames = () => {
                Object.assign(window, { requestAnimationFrame, cancelAnimationFrame });
                for (const callback of frames.values()) callback(performance.now());
            };
        });
        await click(panel, '#btnConfirmImport');
        await panel.waitForFunction(() => document.querySelector('#phaseCount1').textContent === '1', { polling: 30 });
        assert.equal((await screen(panel)).hero, '0');
        assert.equal((await send(panel, 'get_stats')).total, 1);
        if (!partial) {
            // Release the observer's pre-reset stats only after reset has completed.
            await page.evaluate(() => {
                const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
                chrome.runtime.sendMessage = async (msg, ...args) => {
                    if (msg.action !== 'get_stats') return sendMessage(msg, ...args);
                    chrome.runtime.sendMessage = sendMessage;
                    const stats = await sendMessage(msg);
                    return new Promise(resolve => { window.releaseStats = () => resolve(stats); });
                };
            });
        }
        await worker.evaluate(() => chrome.runtime.sendMessage({ action: 'email_found', payload: { email: 'old@single.example' } }).catch(() => null));
        for (const p of [panel, page]) assert.equal((await screen(p)).email, true);
        if (!partial) await page.waitForFunction(() => window.releaseStats, { polling: 30 });
        await click(panel, '#globalResetBtn');
        await panel.waitForFunction(() => window.requests.length, { polling: 30 });
        assert.deepEqual(await panel.evaluate(() => window.requests), [partial ? 'partial' : 'success']);
        if (!partial) {
            await page.waitForSelector('.toast');
            await page.evaluate(() => window.releaseStats());
        }
        await wait(750); // Beyond the stats debounce and the 500 ms hero animation.
        await panel.evaluate(() => window.releaseFrames());
        assert.equal((await screen(panel)).hero, partial ? '1' : '0', 'import frame after reset reply');
        for (const p of [panel, page]) await click(p, '#toggleActivityBtn');
        const screens = await Promise.all([screen(panel), screen(page)]);
        t.diagnostic(JSON.stringify(screens));
        if (partial) {
            for (const result of screens) {
                assert.deepEqual(result.notices, ['error']);
                assert.equal(result.email, true);
            }
            assert.equal(screens[0].hero, '1');
        } else {
            await panel.reload();
            assert.equal((await send(panel, 'get_stats')).total, 0);
            await hero(panel, 0);
            for (const result of screens) {
                assert.deepEqual(result, { hero: '0', phase: '0', email: false, empty: true, notices: ['success'] });
            }
        }
    });
}

for (const days of [7, 30]) {
    test(`cleanup at ${days} days reports one deletion and one failure`, async t => {
        const { page, worker } = await openFixture(t);
        for (const name of ['eligible', 'fail']) await save(page, name, days + 1, days === 7 ? 'fixture@single.example' : '');
        await save(page, 'recent', 1, 'recent@single.example');
        await worker.evaluate(() => {
            const remove = IDBObjectStore.prototype.delete;
            self.attempts = [];
            IDBObjectStore.prototype.delete = function (key) {
                self.attempts.push(key);
                if (key.includes('fail.example') && self.attempts.length <= 2) throw Error('fixture delete failed');
                return remove.call(this, key);
            };
        });
        await page.evaluate(() => {
            const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
            window.batches = 0;
            chrome.runtime.sendMessage = (msg, ...args) => {
                if (msg.action === 'delete_business_batch') window.batches++;
                return sendMessage(msg, ...args);
            };
        });
        const dialogs = [];
        page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
        await click(page, '#storageDetailsBtn');
        const selector = days === 7 ? '#clearOldEmailedBtn' : '#clearOldBusinessesBtn';
        await page.waitForSelector(selector, { visible: true });
        await click(page, selector);
        for (let i = 0; i < 100 && dialogs.length < 2; i++) await wait(50);
        assert.deepEqual(await worker.evaluate(() => self.attempts.sort()), ['import://eligible.example/1', 'import://fail.example/1']);
        assert.equal((await send(page, 'get_stats')).total, 2);
        assert.equal(await page.evaluate(() => window.batches), 1);
        assert.equal(dialogs.length, 2);
        assert.match(dialogs[1], /deleted 1/i);
        await click(page, selector);
        for (let i = 0; i < 100 && dialogs.length < 4; i++) await wait(50);
        assert.equal(await page.evaluate(() => window.batches), 2);
        assert.equal((await send(page, 'get_stats')).total, 1);
        assert.equal(dialogs.length, 4);
        assert.match(dialogs[3], /deleted 1/i);
        assert.doesNotMatch(dialogs[3], /failed/i);
        assert.match(dialogs[1], /1 failed/i);
    });
}

test('native reset accepts a late broadcast after the 15 s reply timeout', async t => {
    const fixture = await openFixture(t);
    const { worker, page } = fixture;
    const panel = await nativePanel(fixture);
    await worker.evaluate(() => {
        const storage = chrome.storage.local;
        const clear = storage.clear.bind(storage);
        self.gate = Promise.withResolvers();
        storage.clear = async () => {
            self.waiting = true;
            await self.gate.promise;
            return clear();
        };
    });
    await save(page, 'slow');
    await hero(panel, 1);
    await watchReset(panel);
    await panel.evaluate(() => {
        window.events = [];
        chrome.runtime.onMessage.addListener(msg => {
            if (msg.action === 'reset_complete') window.events.push(msg.payload);
        });
    });
    await click(panel, '#globalResetBtn');
    await panel.waitForFunction(() => document.querySelector('#loadingOverlay').style.display === 'none',
        { polling: 100, timeout: 22000 });
    assert.equal(await worker.evaluate(() => self.waiting), true);
    const pending = await screen(panel);
    await worker.evaluate(() => self.gate.resolve());
    await panel.waitForFunction(() => window.events.length && window.requests.length, { polling: 50 });
    await wait(300);
    const result = await screen(panel);
    t.diagnostic(JSON.stringify({ pending, result }));
    assert.equal((await send(page, 'get_stats')).total, 0);
    assert.deepEqual(await panel.evaluate(() => window.requests), ['success']);
    assert.deepEqual(pending.notices, ['other']);
    assert.deepEqual(result.notices.filter(type => type !== 'other'), ['success']);
    assert.equal(result.empty, true);
    assert.deepEqual((await screen(page)).notices, ['success']);
});

test('each reset completes once, in either channel order, even after another reset', async t => {
    const { page, worker } = await openFixture(t);
    page.on('dialog', dialog => dialog.accept());
    await page.evaluate(() => {
        const sendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
        window.pending = [];
        chrome.runtime.sendMessage = (msg, ...args) => {
            if (msg.action !== 'factory_reset') return sendMessage(msg, ...args);
            return new Promise(resolve => window.pending.push({ source: msg.payload.resetSource, resolve }));
        };
    });
    const broadcast = (resetSource, partial) => worker.evaluate(payload =>
        chrome.runtime.sendMessage({ action: 'reset_complete', payload }).catch(() => null), { resetSource, partial });
    await click(page, '#globalResetBtn');
    await page.evaluate(() => window.pending[0].resolve({ status: 'success' }));
    await page.waitForSelector('.toast.success');
    await click(page, '#resetBtn');
    const [first, second] = await page.evaluate(() => window.pending.map(request => request.source));
    assert.ok(first && second);
    assert.notEqual(first, second);
    await broadcast(second, true);
    await page.waitForSelector('.toast.error');
    assert.equal(await page.$eval('#loadingOverlay', el => el.style.display), 'none');
    await page.evaluate(() => window.pending[1].resolve({ status: 'partial' }));
    await worker.evaluate(() => chrome.runtime.sendMessage({ action: 'email_found', payload: { email: 'old@single.example' } }).catch(() => null));
    await broadcast(first, false);
    await broadcast(second, true);
    const result = await screen(page);
    assert.deepEqual(result.notices, ['success', 'error']);
    assert.equal(result.email, true);
});

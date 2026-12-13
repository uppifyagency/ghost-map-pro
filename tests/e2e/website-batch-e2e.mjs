// E2E_CHROME=/path/to/chrome node tests/e2e/website-batch-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

async function fixture(t, n) {
    const browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, pipe: true, headless: true, protocolTimeout: 26000,
        enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
        args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const sw = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await sw.worker();
    const url = sw.url().replace('background/sw.js', 'ui/sidepanel.html');
    const page = await browser.newPage();
    await page.goto(url);
    const send = (action, payload) => page.evaluate(m => chrome.runtime.sendMessage(m), { action, payload });
    for (let i = 1; i <= n; i++) {
        const saved = await send('business_found', {
            title: 'Row ' + i, timestamp: Date.now(), googleMapsUrl: 'https://fixture.invalid/maps/place/Row' + i + '?cid=0x1%3A0x' + i
        });
        assert.equal(saved.status, 'saved');
    }
    await page.evaluate(async () => {
        const { id: windowId } = await chrome.windows.getCurrent();
        const button = document.createElement('button');
        button.id = 'open-panel';
        button.style.cssText = 'position:fixed;left:2px;top:2px;width:50px;height:50px;z-index:2147483647';
        button.onclick = () => chrome.sidePanel.open({ windowId });
        document.body.append(button);
    });
    await page.bringToFront();
    await page.click('#open-panel');
    const target = await browser.waitForTarget(t => t !== page.target() && t.url() === url);
    const panel = await target.asPage();
    panel.setDefaultTimeout(6000);
    const ready = () => panel.waitForFunction(() => !!statsRefreshInterval, { polling: 100 });
    await ready();
    assert.equal(await panel.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length), 1);
    await worker.evaluate(() => {
        globalThis.attempts = 0;
        globalThis.hold = Promise.withResolvers();
        chrome.windows.create = async () => { attempts++; await hold.promise; throw Error('offline'); };
    });
    const click = id => panel.$eval('#' + id, el => el.click());
    const status = () => send('get_website_extraction_status');
    const screen = () => panel.evaluate(() => ({
        progress: document.querySelector('#websiteProgressStats').textContent,
        pause: document.querySelector('#pauseWebsiteBtn').textContent,
        busy: document.querySelector('#extractWebsitesBtn').disabled,
        toasts: [...document.querySelectorAll('.toast')].map(e => e.textContent).filter(text => /website extraction/i.test(text)),
        activities: [...document.querySelectorAll('.activity-item')].filter(e => e.textContent.includes('Website extraction')).length
    }));
    return { worker, panel, click, send, status, screen, ready, sw, page };
}

test('native panel: pause, reopen and resume one active batch', async t => {
    const { worker, panel, click, send, status, screen, ready } = await fixture(t, 3);
    await click('extractWebsitesBtn');
    await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent.endsWith('/ 3'));
    assert.equal((await send('extract_missing_websites')).status, 'already_running');
    const held = await screen();
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume');
    await panel.reload();
    await ready();
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume', { timeout: 5000 });
    const reopened = await screen();
    const windows = await worker.evaluate(() => attempts);
    console.log({ held, reopened, windows });
    assert.equal(windows, 3);
    assert.equal(held.progress, '0 / 3');
    assert.equal(reopened.pause, 'Resume');
    assert.equal(reopened.busy, true);
    assert.equal((await status()).isPaused, true);
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Pause');
    await worker.evaluate(() => hold.resolve());
    await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);
    assert.equal((await screen()).activities, 1);
    assert.equal((await status()).outcome, 'partial');
});

for (const timeout of [false, true]) {
    test('native panel: 25 candidates, one partial summary, timeout = ' + timeout, async t => {
        const { worker, panel, click, screen, status } = await fixture(t, 25);
        await panel.evaluate(() => {
            const send = chrome.runtime.sendMessage.bind(chrome.runtime);
            chrome.runtime.sendMessage = async (m, ...args) => {
                if (m.action === 'extract_missing_websites') globalThis.sent = Date.now();
                if (globalThis.sent && m.action === 'get_website_extraction_status') {
                    globalThis.statusAfter = Date.now() - globalThis.sent;
                }
                const result = await send(m, ...args);
                if (m.action === 'extract_missing_websites') globalThis.responded = true;
                return result;
            };
        });
        await click('extractWebsitesBtn');
        await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent.endsWith('/ 25'));
        if (timeout) {
            // Let the real messaging helper time out while all three lookups are held.
            await panel.waitForFunction(() => globalThis.statusAfter >= 14900, { polling: 100, timeout: 22000 });
            const held = await screen();
            assert.equal(held.busy, true);
            assert.deepEqual(held.toasts, []);
        }
        await worker.evaluate(() => hold.resolve());
        await panel.waitForFunction(timeout => (timeout || globalThis.responded)
            && document.querySelector('.activity-item') && !document.querySelector('#extractWebsitesBtn').disabled, {}, timeout);
        const end = await status();
        const ui = await screen();
        const windows = await worker.evaluate(() => attempts);
        console.log({ end, ui, windows });
        assert.equal(windows, 15);
        assert.equal(ui.activities, 1);
        assert.equal(ui.toasts.length, 1);
        assert.match(ui.toasts[0], /15 failed.*10 remaining/);
        assert.deepEqual([end.outcome, end.remaining], ['partial', 10]);
    });
}

test('native panel: first write rejected, then zero candidates on the next click', async t => {
    const { worker, panel, click, status, screen, send } = await fixture(t, 0);
    await send('extract_missing_websites', { runId: 'earlier' });
    assert.equal((await status()).runId, 'earlier');
    await worker.evaluate(() => {
        const session = chrome.storage.session;
        const set = session.set.bind(session);
        session.set = async record => {
            if (record['website_extraction.state']?.isRunning) {
                session.set = set;
                throw Error('unavailable');
            }
            return set(record);
        };
    });
    const once = async outcome => {
        await click('extractWebsitesBtn');
        await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);
        const result = await status();
        assert.equal(result.outcome, outcome);
        return result.runId;
    };
    const failed = await once('error');
    const empty = await once('empty');
    assert.notEqual(failed, 'earlier');
    assert.notEqual(empty, failed);
    const ui = await screen();
    console.log(ui);
    assert.equal(ui.activities, 3);
    assert.equal(ui.toasts.filter(t => t.includes('failed:')).length, 1);
    assert.equal(ui.toasts.filter(t => t.includes('No missing websites')).length, 2);
    assert.equal(await worker.evaluate(() => attempts), 0);
});

test('native panel: eviction while paused cannot open a popup until Resume', { timeout: 18000 }, async t => {
    const { panel, click, status, ready, sw, page } = await fixture(t, 3);
    await click('extractWebsitesBtn');
    await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent.endsWith('/ 3'));
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume');
    const paused = await status();
    await page.evaluate(() => {
        globalThis.popups = 0;
        chrome.windows.onCreated.addListener(w => { if (w.type === 'popup') popups++; });
    });
    const cdp = await page.createCDPSession();
    const version = Promise.withResolvers();
    const stopped = Promise.withResolvers();
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
        for (const v of versions.filter(v => v.scriptURL === sw.url())) {
            if (v.runningStatus === 'running') version.resolve(v.versionId);
            if (v.runningStatus === 'stopped') stopped.resolve();
        }
    });
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopWorker', { versionId: await version.promise });
    await stopped.promise;
    await panel.reload();
    await ready();
    const next = await sw.createCDPSession();
    const evaluate = async expression => {
        const { result, exceptionDetails } = await next.send('Runtime.evaluate', { expression });
        assert.equal(exceptionDetails, undefined);
        return result.value;
    };
    assert.equal(await evaluate('typeof globalThis.hold'), 'undefined');
    await evaluate(`
        globalThis.attempts = 0;
        chrome.windows.create = async () => { attempts++; throw Error('offline'); };
    `);
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume');
    assert.equal((await status()).runId, paused.runId);
    assert.equal(await page.evaluate(() => popups), 0);
    assert.equal(await evaluate('attempts'), 0);
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);
    const end = await status();
    assert.equal(await evaluate('attempts'), 3);
    assert.deepEqual([end.runId, end.outcome, end.current], [paused.runId, 'partial', 3]);
    console.log('eviction', end);
});

async function pausedWithOneLeft(t) {
    const f = await fixture(t, 4);
    await f.click('extractWebsitesBtn');
    await f.panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent === '0 / 4');
    await f.click('pauseWebsiteBtn');
    await f.panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume');
    await f.worker.evaluate(() => hold.resolve());
    await f.panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent === '3 / 4');
    assert.equal(await f.worker.evaluate(() => attempts), 3);
    return f;
}

test('native panel: reset releases a paused batch without dispatching row four', async t => {
    const { click, panel, screen, status, worker, send } = await pausedWithOneLeft(t);
    panel.on('dialog', d => d.accept());
    await click('globalResetBtn');
    await panel.waitForFunction(() => document.querySelector('#toastContainer').innerText.includes('All data has been reset'));
    const ui = await screen();
    assert.equal((await send('get_stats')).total, 0);
    assert.equal((await status()).isRunning, false);
    assert.equal(await worker.evaluate(() => attempts), 3);
    assert.equal((await send('business_found', {
        title: 'Fresh', timestamp: Date.now(), googleMapsUrl: 'https://fixture.invalid/maps/place/Fresh?cid=0x1%3A0x5'
    })).status, 'saved');
    const next = await send('extract_missing_websites', { runId: 'fresh' });
    console.log('after reset', { ui, next });
    assert.equal(ui.busy, false);
    assert.equal(ui.pause, 'Pause');
    assert.deepEqual(ui.toasts, []);
    assert.equal((await status()).runId, 'fresh');
    assert.equal(await worker.evaluate(() => attempts), 4);
});

test('native panel: rejected Resume keeps the last row paused until a successful retry', async t => {
    const { worker, panel, send, status, screen, click } = await pausedWithOneLeft(t);
    const before = await status();
    await worker.evaluate(() => {
        const session = chrome.storage.session;
        const set = session.set.bind(session);
        session.set = async record => {
            if (record['website_extraction.state']?.isPaused === false) {
                session.set = set;
                throw Error('resume unavailable');
            }
            return set(record);
        };
    });
    assert.equal((await send('resume_website_extraction')).status, 'error');
    const after = await status();
    console.log('after rejected Resume', { after, attempts: await worker.evaluate(() => attempts) });
    assert.equal(await worker.evaluate(() => attempts), 3);
    assert.deepEqual(after, before);
    assert.equal((await screen()).pause, 'Resume');
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);
    const end = await status();
    assert.equal(await worker.evaluate(() => attempts), 4);
    assert.deepEqual([end.runId, end.current, end.remaining], [before.runId, 4, 0]);
});

for (const action of ['clear_data', 'factory_reset']) {
    test(action + ': a late result cannot fill a replacement row or revive the old run', async t => {
        const { worker, panel, send, status, screen } = await fixture(t, 1);
        await worker.evaluate(() => {
            chrome.windows.create = async () => ({ id: 901, tabs: [{ id: 902 }] });
            const get = chrome.tabs.get.bind(chrome.tabs);
            chrome.tabs.get = async id => id === 902 ? { status: 'complete', url: 'https://fixture.invalid' } : get(id);
            chrome.scripting.executeScript = async () => {
                globalThis.waiting = true;
                await hold.promise;
                return [{ result: 'https://stale.example' }];
            };
        });
        const old = send('extract_missing_websites', { runId: 'old' });
        await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent === '0 / 1');
        await worker.evaluate(async () => {
            while (!globalThis.waiting) await new Promise(resolve => setTimeout(resolve, 20));
        });
        const reset = await panel.evaluate(action => chrome.runtime.sendMessage({ action }), action);
        assert.equal(reset.status, action === 'clear_data' ? 'cleared' : 'success');
        assert.equal((await send('business_found', {
            title: 'Replacement', timestamp: Date.now(), googleMapsUrl: 'https://fixture.invalid/maps/place/Row1?cid=0x1%3A0x1'
        })).status, 'saved');
        await worker.evaluate(() => hold.resolve());
        await old;
        const { businesses } = await send('get_all_businesses');
        const end = await status();
        const ui = await screen();
        console.log(action, { website: businesses[0]?.website, end, ui });
        assert.equal(businesses.length, 1);
        assert.equal(businesses[0].title, 'Replacement');
        assert.ok(!businesses[0].website);
        assert.equal(end.runId, null);
        assert.equal(ui.busy, false);
        assert.equal(ui.activities, 0);
        assert.deepEqual(ui.toasts, []);
    });
}

test('native panel: a late CLI pause cannot pause the next manual batch', async t => {
    const { worker, panel, send, status, click, screen } = await fixture(t, 1);
    const first = send('extract_missing_websites', { runId: 'cli' });
    await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent === '0 / 1');
    const observed = await status();
    assert.equal(observed.isRunning, true);
    await worker.evaluate(() => hold.resolve());
    await first;
    await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);

    // Between the driver's final read and its time cap command, the user starts B.
    await worker.evaluate(() => { globalThis.hold = Promise.withResolvers(); });
    await click('extractWebsitesBtn');
    await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent === '0 / 1');
    const manual = await status();
    assert.notEqual(manual.runId, observed.runId);
    assert.equal(manual.isRunning, true);
    const stale = await send('pause_website_extraction', { runId: observed.runId });
    const after = await status();
    console.log('late pause', { stale, after });
    assert.equal(stale.status, 'run_mismatch');
    assert.deepEqual(after, manual);
    assert.equal((await screen()).pause, 'Pause');

    assert.equal((await send('pause_website_extraction', { runId: manual.runId })).status, 'paused');
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume');
    assert.equal((await status()).isPaused, true);
    await click('pauseWebsiteBtn');
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Pause');
    await worker.evaluate(() => hold.resolve());
    await panel.waitForFunction(() => !document.querySelector('#extractWebsitesBtn').disabled);
    assert.equal((await status()).runId, manual.runId);
    assert.equal(await worker.evaluate(() => attempts), 2);
});

// E2E_CHROME=/path/to/chrome node tests/e2e/website-batch-e2e.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

async function fixture(t, n) {
    const browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, pipe: true, headless: true,
        enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
        args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    t.after(() => browser.close());
    const sw = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await sw.worker();
    const url = sw.url().replace('background/sw.js', 'ui/sidepanel.html');
    const page = await browser.newPage();
    await page.goto(url); await page.bringToFront();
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
        toasts: [...document.querySelectorAll('.toast')].map(e => e.textContent),
        activities: [...document.querySelectorAll('.activity-item')].filter(e => e.textContent.includes('Website extraction')).length
    }));
    return { worker, panel, click, send, status, screen, ready };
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
    await panel.waitForFunction(() => document.querySelector('#pauseWebsiteBtn').textContent === 'Resume', { timeout: 1500 }).catch(() => {});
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
        await panel.evaluate(timeout => {
            const send = chrome.runtime.sendMessage.bind(chrome.runtime);
            chrome.runtime.sendMessage = async (m, ...args) => {
                const reply = send(m, ...args);
                if (m.action !== 'extract_missing_websites') return reply;
                if (timeout) {
                    await new Promise(resolve => {
                        chrome.runtime.onMessage.addListener(m => {
                            if (m.action === 'website_extraction_progress') resolve();
                        });
                    });
                    globalThis.timedOut = true;
                    throw Error('MESSAGE_TIMEOUT: Background not responding');
                }
                const result = await reply;
                globalThis.responded = true;
                return result;
            };
        }, timeout);
        await click('extractWebsitesBtn');
        await panel.waitForFunction(() => document.querySelector('#websiteProgressStats').textContent.endsWith('/ 25'));
        if (timeout) await panel.waitForFunction(() => globalThis.timedOut);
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

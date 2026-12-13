// E2E_CHROME=... node tests/e2e/email-recovery-e2e.mjs
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const dir = await mkdtemp(join(tmpdir(), 'gmp-email-'));
const ext = join(dir, 'extension');
let browser;
async function boot() {
    await browser?.close();
    browser = await puppeteer.launch({
        executablePath: process.env.E2E_CHROME, headless: true, pipe: true,
        enableExtensions: true, userDataDir: join(dir, 'profile'),
        args: ['--load-extension=' + ext, '--disable-background-networking', '--proxy-server=127.0.0.1:1',
            '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
    });
    const page = await browser.newPage();
    const target = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'), { timeout: 10000 });
    const worker = await target.worker();
    const url = target.url().replace('background/sw.js', 'ui/sidepanel.html');
    console.log(process.version, await browser.version());
    for (let i = 0; i < 200; i++) {
        if (await worker.evaluate(() => !!globalThis.queue?.())) break;
        await wait(50);
    }
    assert.ok(await worker.evaluate(() => !!globalThis.queue?.()), 'Worker initialization failed');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => chrome.sidePanel.open({ windowId: (await chrome.windows.getCurrent()).id }));
    const panel = await (await browser.waitForTarget(t => t !== page.target() && t.url() === url)).asPage();
    assert.equal(await panel.evaluate(async () => (await chrome.tabs.getCurrent())?.id ?? null), null);
    const send = (action, payload) => panel.evaluate(m => chrome.runtime.sendMessage(m), { action, payload });
    const status = () => send('get_queue_status');
    const initial = await status();
    await worker.evaluate(() => globalThis.release());
    const trace = () => worker.evaluate(() => globalThis.trace);
    return { worker, send, status, trace, initial };
}

try {
    for (const name of ['background', 'lib', 'ui', 'offscreen', 'icons', 'content', 'manifest.json']) {
        await cp(name, join(ext, name), { recursive: true });
    }
    // Install the offline transport before the very first auto-resumed request.
    await writeFile(join(ext, 'background/sw.js'), `
        import { container } from '../lib/ServiceContainer.js';
        import './index.js';
        globalThis.queue = () => container.has('jobQueue') && container.get('jobQueue');
        globalThis.trace = { calls: 0, ends: [] };
        const send = chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage = (m, ...args) => {
            if (m.action === 'email_scraping_finished') trace.ends.push(m.payload);
            return send(m, ...args);
        };
        const held = new Promise(resolve => { globalThis.release = resolve; });
        globalThis.fetch = async input => {
            const u = new URL(input.url || input);
            if (u.hostname !== 'acme.example') throw Error('offline');
            if (u.pathname !== '/') return new Response('', { status: 404 });
            trace.calls++;
            await held;
            return new Response('<html><body> info@acmerecovery.it <p>' + 'Lorem ipsum '.repeat(160) +
                '</p></body></html>', { headers: { 'Content-Type': 'text/html' } });
        };
    `);
    const urls = ['https://acme.example'];
    async function park(b) {
        assert.equal((await b.send('import_url_batch', { urls })).saved, 1);
        // Keep dispatch behind the user's Stop without stubbing the producer.
        await b.worker.evaluate(() => { queue()._nextDispatchAt = Date.now() + 60000; });
        const start = await b.send('start_email_scraping');
        assert.equal(start.status, 'started');
        assert.equal((await b.send('stop_email_scraping')).status, 'paused');
        assert.equal((await b.status()).pending, 1);
        const bytes = await b.worker.evaluate(async () => {
            await queue().saveQueue();
            const { ghost_map_job_queue: saved } = await chrome.storage.local.get('ghost_map_job_queue');
            return new TextEncoder().encode(JSON.stringify(saved)).length;
        });
        console.log('parked', { bytes, calls: (await b.trace()).calls });
        return start.batchId;
    }
    let b = await boot();
    const batch = await park(b);
    b = await boot();
    for (let i = 0; i < 100 && !(await b.trace()).ends.length; i++) await wait(100);
    const { calls, ends } = await b.trace();
    const initial = b.initial;
    console.log('before result', initial.processed, initial.total, initial.remaining, initial.batchId);
    const status = await b.status();
    const [row] = (await b.send('get_all_businesses')).businesses;
    console.log('restart', { calls, ends: ends.length, processed: status.processed, total: status.total, email: row.email });
    assert.deepEqual(ends.map(e => [e.processed, e.total, e.found]), [[1, 1, 1]]);
    assert.equal(calls, 1);
    assert.equal(row.email, 'info@acmerecovery.it');
    assert.equal(status.batchId, ends[0].batchId);
    assert.notEqual(batch, status.batchId);
    assert.equal((await b.send('clear_data')).status, 'cleared');
    await park(b);
    assert.equal((await b.send('clear_data')).status, 'cleared');
    assert.equal((await b.send('import_url_batch', { urls })).saved, 1);
    b = await boot();
    await wait(1200);
    const after = await b.trace();
    console.log('clear, reimport, restart', after);
    assert.deepEqual(after, { calls: 0, ends: [] });
    assert.deepEqual([initial.processed, initial.total, initial.remaining, initial.batchId], [0, 1, 1, status.batchId]);
    assert.equal((await b.status()).pending, 0);
    assert.equal((await b.send('get_all_businesses')).businesses[0].emailScraped, false);
} finally {
    await browser?.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}

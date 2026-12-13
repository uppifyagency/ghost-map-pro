// E2E_CHROME=/path/to/chrome node tests/e2e/sidepanel-extract-cta-area-modal-e2e.mjs
// Covers the side panel Extract CTA, the area-search modal opening state, and the welcome page header.
// Offline: proxy to a dead port, DNS mapped to NOTFOUND, geocoding and the
// area-search popup stubbed inside the service worker.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { generateCSV } from '../../background/data-exporter.js';

const extension = fileURLToPath(new URL('../../', import.meta.url));
assert(process.env.E2E_CHROME, 'Set E2E_CHROME to Chrome for Testing');
const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME, enableExtensions: [extension], pipe: true,
    userDataDir: join(await mkdtemp(join(tmpdir(), 'gmp-n08-')), 'profile'),
    args: ['--disable-background-networking', '--no-first-run', '--proxy-server=127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
});
const observed = {};
try {
    const target = await browser.waitForTarget(t =>
        t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await target.worker();
    const page = await browser.newPage();
    page.on('dialog', dialog => dialog.accept());
    const panelUrl = new URL('../ui/sidepanel.html', target.url()).href;
    const send = (action, payload) => page.evaluate((action, payload) =>
        chrome.runtime.sendMessage({ action, payload }), action, payload);
    const open = async () => {
        await page.goto(panelUrl);
        await page.waitForSelector('#startBtn', { visible: true });
    };
    const visible = sel => page.$eval(sel, e => !!e.getClientRects().length);
    const cta = async withWebsite => {
        // Stats landed once the website counter shows the stored count; the CTA renders in the same pass.
        await page.waitForFunction(n => document.querySelector('#websiteCount').textContent === n,
            { timeout: 10000, polling: 100 }, withWebsite).catch(async error => {
            observed.stuck = await page.$eval('#websiteCount', e => e.textContent);
            throw error;
        });
        await new Promise(r => setTimeout(r, 1500));
        return { count: await page.$eval('#queueCount', e => e.textContent), shown: await visible('#extractTransition') };
    };

    // 1. Extract CTA: 0 businesses waiting, then 10 with a website and an empty job queue.
    await open();
    observed.empty = await cta('0');
    await send('import_url_batch', { urls: Array.from({ length: 10 }, (_, i) => `https://site${i}.example`) });
    const stats = await send('get_stats');
    const queue = await send('get_queue_status');
    observed.seeded = { pending: stats.pending, withWebsite: stats.withWebsite, jobQueuePending: queue.pending };
    await open();
    observed.ready = await cta('10');

    // 2. Area modal: no search running shows the form.
    const modal = async () => {
        await page.$eval('#areaSearchBtn', e => e.click());
        await page.waitForSelector('#areaSearchModal', { visible: true });
        await new Promise(r => setTimeout(r, 500));
        const view = { config: await visible('#areaSearchConfig'), progress: await visible('#areaSearchProgress'),
            start: await visible('#startAreaSearchBtn') };
        await page.$eval('#closeAreaSearchBtn', e => e.click());
        return view;
    };
    observed.idle = await modal();

    // A search held inside the SW: geocode answered locally, popup creation never returns.
    await worker.evaluate(() => {
        self.fetch = async url => {
            if (!String(url).startsWith('https://nominatim.openstreetmap.org/')) throw Error('Offline');
            return Response.json([{ lat: '45', lon: '12', addresstype: 'city', class: 'place' }]);
        };
        self.hold = Promise.withResolvers();
        chrome.windows.create = async () => { await self.hold.promise; throw Error('Offline popup failure'); };
    });
    const started = await send('start_area_search',
        { city: 'Fixture', radiusKm: 5, spacingKm: 8, keywords: ['fixture'], parallelTabs: 1 });
    observed.started = started.status;
    await open();
    observed.running = await modal();
    observed.swRunning = (await send('get_area_search_status')).isRunning;
    await send('stop_area_search', { runId: started.runId });
    await worker.evaluate(() => self.hold.resolve());

    // 3. Welcome page: version from the manifest, column count from the real CSV header.
    await page.goto(new URL('../ui/welcome.html', target.url()).href);
    await page.waitForSelector('#welcomeVersion');
    observed.welcome = await page.evaluate(() => ({ manifest: chrome.runtime.getManifest().version,
        version: document.querySelector('.version').textContent,
        columns: [...document.querySelectorAll('.feature-title')].map(e => e.textContent).find(t => t.includes('CSV')) }));
    observed.csvColumns = generateCSV([]).split(',').length;
    console.log(JSON.stringify({ chrome: await browser.version(), ...observed }));

    assert.deepEqual(observed.empty, { count: '0', shown: false });
    assert.deepEqual(observed.seeded, { pending: 10, withWebsite: 10, jobQueuePending: 0 });
    assert.deepEqual(observed.ready, { count: '10', shown: true });
    assert.deepEqual(observed.idle, { config: true, progress: false, start: true });
    assert.equal(observed.started, 'started');
    assert.equal(observed.swRunning, true);
    assert.deepEqual(observed.running, { config: false, progress: true, start: false });
    assert.equal(observed.welcome.version, `Version ${observed.welcome.manifest} — Deep State Extraction`);
    assert.equal(observed.welcome.columns, `${observed.csvColumns}-Column CSV Export`);
    console.log('PASS sidepanel extract CTA + area modal state + welcome version');
} catch (error) {
    console.log(JSON.stringify(observed));
    throw error;
} finally {
    await browser.close();
}

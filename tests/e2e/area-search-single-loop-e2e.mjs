// E2E_CHROME=/path/to/chrome node tests/e2e/area-search-single-loop-e2e.mjs
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const extension = fileURLToPath(new URL('../../', import.meta.url));
assert(process.env.E2E_CHROME, 'Set E2E_CHROME to Chrome for Testing');
const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME, enableExtensions: [extension], pipe: true,
    args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
});
try {
    const target = await browser.waitForTarget(t =>
        t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    const worker = await target.worker();
    const [a, b] = await Promise.all([browser.newPage(), browser.newPage()]);
    for (const page of [a, b]) {
        page.on('dialog', dialog => dialog.accept());
        await page.goto(new URL('../ui/sidepanel.html', target.url()).href);
    }
    const start = (page, city, keywords = ['fixture']) => page.evaluate((city, keywords) => chrome.runtime.sendMessage({
        action: 'start_area_search',
        payload: { city, radiusKm: 5, spacingKm: 8, keywords, parallelTabs: 1 }
    }), city, keywords);
    const stop = runId => b.evaluate(runId => chrome.runtime.sendMessage({
        action: 'stop_area_search', payload: runId === undefined ? undefined : { runId }
    }), runId);
    const probe = async cancel => {
        await worker.evaluate(() => {
            self.counts = { geocodes: 0, popups: 0 };
            self.popup = Promise.withResolvers();
            self.pending = Promise.withResolvers();
            self.release = Promise.withResolvers();
            self.fetch = async url => {
                if (!String(url).startsWith('https://nominatim.openstreetmap.org/')) throw Error('Offline');
                if (++counts.geocodes === 1) {
                    pending.resolve();
                    await release.promise;
                }
                return Response.json([{ lat: '45', lon: '12', addresstype: 'city', class: 'place' }]);
            };
            chrome.windows.create = () => {
                counts.popups++;
                popup.resolve();
                throw Error('Offline popup failure');
            };
        });
        const first = start(a, cancel ? 'Stop fixture' : 'Fixture A');
        await worker.evaluate(() => pending.promise);
        const second = cancel ? await stop() : await start(b, 'Fixture B');
        await worker.evaluate(() => release.resolve());
        const result = await first;
        if (result.status === 'started') {
            await worker.evaluate(() => popup.promise);
            await stop();
        }
        return { runId: result.runId, first: result.status, second: second.status, ...await worker.evaluate(() => counts) };
    };
    const { runId: cancelledId, ...late } = await probe(true);
    const { runId: previous, ...overlap } = await probe(false);
    console.log(JSON.stringify({ chrome: await browser.version(), late, overlap }));
    assert.equal(cancelledId, undefined);
    assert.deepEqual(late, { first: 'stopped', second: 'stopped', geocodes: 1, popups: 0 });
    assert.deepEqual(overlap, { first: 'started', second: 'already_running', geocodes: 1, popups: 1 });

    // Pause B before its second batch so a late Stop for A has a stable target.
    await worker.evaluate(() => {
        self.release = Promise.withResolvers();
        chrome.windows.create = async () => { await release.promise; throw Error('Offline popup failure'); };
    });
    const current = await start(b, '45,12', ['first', 'second']);
    assert.ok(previous && current.runId && previous !== current.runId);
    const pause = await b.evaluate(() => chrome.runtime.sendMessage({ action: 'pause_area_search' }));
    assert.equal(pause.status, 'paused');
    await worker.evaluate(() => release.resolve());
    const alarm = () => worker.evaluate(async () => !!await chrome.alarms.get('keepalive'));
    assert.equal(await alarm(), true);
    const stale = await stop(previous);
    const status = await a.evaluate(() => chrome.runtime.sendMessage({ action: 'get_area_search_status' }));
    const observed = { reply: stale.status, running: status.isRunning, paused: status.isPaused,
        sameRun: status.outcome.runId === current.runId, keepalive: await alarm() };
    console.log(JSON.stringify(observed));
    assert.deepEqual(observed, { reply: 'run_mismatch', running: true, paused: true, sameRun: true, keepalive: true });
    assert.equal((await stop(current.runId)).status, 'stopped');
    assert.equal(await alarm(), false);
} finally {
    await browser.close();
}

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

export const key = (slug, id) => `https://www.google.com/maps/place/${slug}?cid=0xab%3A0x${id}`;

export async function fixture(t) {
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

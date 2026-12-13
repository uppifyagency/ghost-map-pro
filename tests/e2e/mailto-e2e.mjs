// E2E_CHROME=/path/to/chrome node --test tests/e2e/mailto-e2e.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { parseCsv } from '../../scripts/icp-geo-enrich.mjs';

const extension = fileURLToPath(new URL('../../', import.meta.url));
const contacts = {
    'box.example': 'contatti@box.com.example',
    'alpha-studio.example': 'contatti@alpha-studio.example',
};

for (const mode of ['offscreen', 'direct']) {
    test(mode + ' preserves mailto boundaries in exported contacts', async t => {
        const browser = await puppeteer.launch({
            executablePath: process.env.E2E_CHROME,
            enableExtensions: [extension],
            pipe: true,
            args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
                '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND'],
        });
        t.after(() => browser.close());
        const sw = await browser.waitForTarget(target => target.url().endsWith('/background/sw.js'));
        const worker = await sw.worker();
        const page = await browser.newPage();
        await page.goto(new URL('/ui/sidepanel.html', sw.url()).href);
        await page.bringToFront();
        await page.waitForSelector('#startBtn', { visible: true });
        await worker.evaluate((contacts, mode) => {
            globalThis.fetch = async input => {
                const url = new URL(input.url || input);
                const email = contacts[url.hostname];
                if (!email || url.pathname !== '/') return new Response('', { status: 404 });
                const html = '<html><body>' +
                    '<a href="mailto:' + email + '?subject=Hello">' + email + '</a>' +
                    '<p>' + 'Lorem ipsum '.repeat(160) + '</p>' +
                    '<a href="mailto:blocked@sub.example.com">blocked@sub.example.com</a>' +
                    '<p>Lorem</p></body></html>';
                return new Response(html, { headers: { 'Content-Type': 'text/html' } });
            };
            const send = chrome.runtime.sendMessage.bind(chrome.runtime);
            globalThis.routes = [];
            chrome.runtime.sendMessage = async (message, ...args) => {
                if (message.action !== 'parse_html') return send(message, ...args);
                if (mode === 'direct') {
                    routes.push('direct');
                    return { success: false };
                }
                const result = await send(message, ...args);
                routes.push(result.success && result.source);
                return result;
            };
        }, contacts, mode);

        const urls = Object.keys(contacts).map(host => 'https://' + host);
        const send = (action, payload) => page.evaluate(m => chrome.runtime.sendMessage(m), { action, payload });
        await send('import_url_batch', { urls });
        await send('start_email_scraping');
        await page.waitForFunction(async () => {
            const stats = await chrome.runtime.sendMessage({ action: 'get_stats' });
            return stats.scraped === 2;
        }, { polling: 150 });
        assert.deepEqual(await worker.evaluate(() => routes), [mode, mode]);
        const { header, rows } = parseCsv((await send('export_data')).csv);
        const actual = rows.map(row => [row[header.indexOf('Website')], row[header.indexOf('Email')]]);
        assert.deepEqual(actual.sort(), urls.map(url => [url, contacts[new URL(url).hostname]]).sort());
    });
}

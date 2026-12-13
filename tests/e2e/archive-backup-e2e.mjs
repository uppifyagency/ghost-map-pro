// E2E_CHROME=/path/to/chrome node tests/e2e/archive-backup-e2e.mjs
// Backup, clear, restore through the storage modal; rows reread from
// IndexedDB after a reload must equal the originals field for field. Then the
// same file restored onto the full archive (merge) must not change the count.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { fullRecord } from '../fixtures/archive-backup-records.mjs';

const downloads = mkdtempSync(join(tmpdir(), 'gmp-backup-'));
const browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME, pipe: true, headless: true, protocolTimeout: 30000,
    enableExtensions: [fileURLToPath(new URL('../../', import.meta.url))],
    args: ['--disable-background-networking', '--proxy-server=127.0.0.1:1',
        '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND']
});
try {
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    const sw = await browser.waitForTarget(t => t.type() === 'service_worker' && t.url().endsWith('/background/sw.js'));
    // Open the real side panel: destructive actions are refused from a tab.
    const url = sw.url().replace('background/sw.js', 'ui/sidepanel.html');
    const tab = await browser.newPage();
    await tab.goto(url);
    await tab.bringToFront();
    await tab.evaluate(async () => {
        const { id: windowId } = await chrome.windows.getCurrent();
        document.addEventListener('click', () => chrome.sidePanel.open({ windowId }), { once: true });
    });
    await tab.mouse.click(1, 1);
    const target = await browser.waitForTarget(t => t !== tab.target() && t.url() === url, { timeout: 10000 });
    const panel = await target.asPage();
    panel.setDefaultTimeout(20000);
    panel.on('dialog', dialog => {
        console.log('dialog:', dialog.type(), dialog.message().split('\n')[0]);
        dialog.accept(dialog.type() === 'prompt' ? 'DELETE ALL' : undefined);
    });
    await panel.waitForSelector('#storageDetailsBtn');
    assert.equal(await panel.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length), 1);
    console.log(process.version, await browser.version());

    const idb = (op, arg) => panel.evaluate(async (op, arg) => {
        const { initDB } = await import(chrome.runtime.getURL('lib/db.js'));
        const db = await initDB();
        const tx = db.transaction('businesses', op === 'all' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('businesses');
        const req = op === 'all' ? store.getAll() : store.add(arg);
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
        return req.result;
    }, op, arg);

    // Three synthetic businesses with different shapes: full schema, sparse,
    // and a historical import:// key without CID.
    const sparse = {
        googleMapsUrl: 'https://www.google.com/maps/place/Sparse?cid=0xab%3A0x2222', mapsCid: '0xab:0x2222',
        title: 'Sparse', hasWebsite: 0, timestamp: 1765700000000, emailScraped: false, phone: '', rating: null
    };
    const imported = {
        googleMapsUrl: 'import://legacy.example/0badf00d', title: 'legacy.example', category: 'Imported',
        website: 'https://legacy.example', hasWebsite: 1, source: 'url_import', reviews: null, timestamp: 1765700000001
    };
    for (const row of [fullRecord(1), sparse, imported]) await idb('add', row);
    const original = await idb('all');
    assert.equal(original.length, 3);
    console.log('seeded', original.length);

    await panel.$eval('#storageDetailsBtn', el => el.click());
    await panel.waitForSelector('#storageModal', { visible: true });
    const result = () => panel.$eval('#backupResult', el => el.textContent);

    await panel.$eval('#exportBackupBtn', el => el.click());
    await panel.waitForFunction(() => /Backup file created/.test(document.querySelector('#backupResult').textContent));
    console.log('export:', await result());
    let file;
    for (let i = 0; i < 50 && !file; i++) {
        file = readdirSync(downloads).find(f => f.endsWith('.jsonl'));
        if (!file) await new Promise(r => setTimeout(r, 100));
    }
    assert.ok(file, 'backup file downloaded');
    const text = readFileSync(join(downloads, file), 'utf8');
    const header = JSON.parse(text.split('\n')[0]);
    console.log('header:', header);
    assert.equal(header.rowCount, 3);
    assert.equal(header.dbSchemaVersion, 6);

    // Empty the archive through the modal's own Clear ALL button.
    await panel.$eval('#confirmClearAllBtn', el => el.click());
    await panel.waitForSelector('#storageModal', { hidden: true });
    assert.deepEqual(await idb('all'), []);

    const restore = async () => {
        await panel.$eval('#restoreBackupInput', (input, text, name) => {
            const data = new DataTransfer();
            data.items.add(new File([text], name));
            input.files = data.files;
            input.dispatchEvent(new Event('change'));
        }, text, file);
        await panel.waitForFunction(() => /Restore (complete|refused|stopped)/.test(document.querySelector('#backupResult').textContent));
        return result();
    };
    const first = await restore();
    console.log('restore 1:', first);
    assert.match(first, /Restore complete \(replace\)\. Imported 3, merged 0, already present 0, skipped \(invalid\) 0, failed 0\./);

    await panel.reload();
    await panel.waitForSelector('#storageDetailsBtn');
    const reread = await idb('all');
    const byKey = rows => new Map(rows.map(r => [r.googleMapsUrl, r]));
    assert.deepEqual([...byKey(reread).keys()].sort(), [...byKey(original).keys()].sort());
    let fields = 0;
    for (const [key, row] of byKey(original)) {
        const back = byKey(reread).get(key);
        assert.deepEqual(Object.keys(back).sort(), Object.keys(row).sort(), key);
        for (const field of Object.keys(row)) { assert.deepEqual(back[field], row[field], `${key} ${field}`); fields++; }
    }
    console.log(`after reload: ${reread.length} rows, ${fields} fields identical`);

    await panel.$eval('#storageDetailsBtn', el => el.click());
    await panel.waitForSelector('#storageModal', { visible: true });
    const second = await restore();
    console.log('restore 2:', second);
    assert.match(second, /Restore complete \(merge\)\. Imported 0, merged 0, already present 3, skipped \(invalid\) 0, failed 0\./);
    const after = await idb('all');
    assert.equal(after.length, 3);
    assert.deepEqual(byKey(after), byKey(original));
    console.log('merge restore on full archive: count unchanged at', after.length);
} finally {
    await browser.close();
}

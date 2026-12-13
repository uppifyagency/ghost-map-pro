import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const out = await mkdtemp(join(resolve(process.env.TMPDIR || tmpdir()), 'ghost-evidence-'));
console.log('Evidence', out);
const profile = await mkdtemp(join(tmpdir(), 'ghost-profile-'));
let browser;
const checks = [];
const log = (step, result) => { checks.push({ step, result }); console.log(step, result); };
try {
  assert(process.env.E2E_CHROME, 'Set E2E_CHROME to Chrome for Testing');
  browser = await puppeteer.launch({
    executablePath: process.env.E2E_CHROME, userDataDir: profile,
    protocolTimeout: 15000, headless: true, pipe: true, enableExtensions: [root],
    args: ['--disable-background-networking', '--no-first-run', '--no-default-browser-check',
      '--proxy-server=127.0.0.1:1', '--proxy-bypass-list=<-loopback>']
  });
  const sw = await browser.waitForTarget(t => t.type() === 'service_worker' &&
    t.url().endsWith('/background/sw.js'), {timeout: 15000});
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.setViewport({width: 430, height: 980});
  const cdp = await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior', {behavior:'allow', downloadPath:out});
  const visible = s => page.waitForSelector(s, { visible:true });
  const click = async s => { console.log('click',s); await page.bringToFront(); await visible(s); await page.click(s); };
  const snap = name => page.screenshot({path:join(out, name + '.png'),fullPage:true});
  await page.goto(sw.url().replace('background/sw.js','ui/sidepanel.html'));
  await page.bringToFront();
  await visible('#startBtn');
  const identity = await page.evaluate(() => {
    const {name,version} = chrome.runtime.getManifest(); return {name,version};
  });
  assert.equal(identity.name,'Ghost Map Pro');
  assert.equal(identity.version, JSON.parse(await readFile(join(root,'manifest.json'))).version);
  log('doctor', {...identity,chrome:await browser.version()});
  await click('[data-phase="3"]');
  await visible('#phase1Content');
  await click('#settingsBtn');
  await visible('#settingRateLimit');
  await click('[data-tab="opportuni"]');
  await visible('#opportuniSyncNowBtn');
  await click('#cancelSettingsBtn');
  await click('#areaSearchBtn');
  await visible('#areaSearchCity');
  await page.type('#areaSearchCity','Trieste');
  await page.type('#areaSearchKeywords','fixture');
  await visible('#areaSearchEstimate');
  await snap('area');
  log('estimate', await page.$eval('#estTotalSearches', e=>e.textContent));
  await click('#closeAreaSearchBtn');
  const input = join(out,'sample.txt');
  await writeFile(input,'https://alpha.example/a\nhttps://alpha.example/b\nhttps://beta.example\n');
  const [chooser] = await Promise.all([page.waitForFileChooser(),click('#btnImportFile')]);
  await chooser.accept([input]);
  await visible('#importPreview');
  const preview = await page.$eval('#importCountBadge',e=>e.textContent);
  assert.match(preview,/^2\b/); log('preview',preview);
  await snap('preview');
  await click('#btnConfirmImport');
  await page.waitForFunction(()=>document.querySelector('#heroNumber').textContent.trim()==='2');
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#heroNumber').textContent.trim()==='2');
  const readSites = () => page.evaluate(async () => {
    const { dbId } = await chrome.storage.local.get('dbId');
    const name = 'AppDataStore_' + dbId;
    if (!(await indexedDB.databases()).some(db=>db.name===name)) throw Error('DB missing');
    return new Promise((ok,fail)=>{
      const req = indexedDB.open(name);
      req.onerror=()=>fail(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        const rows=db.transaction('businesses','readonly').objectStore('businesses').getAll();
        rows.onsuccess=()=>ok(rows.result.map(b=>b.website).sort());
        rows.onerror=()=>fail(rows.error);
        db.close();
      };
    });
  });
  const sites = await readSites();
  assert.deepEqual(sites,['https://alpha.example','https://beta.example']); log('IDB after reload',sites);
  await click('[data-phase="2"]');
  await click('#liveStatsToggle'); await visible('#liveStatsBoard'); await click('#liveStatsToggle');
  await click('[data-phase="3"]');
  await page.waitForFunction(()=>document.querySelector('#previewTotal').textContent==='2');
  const score = await page.$eval('#qualityValue',e=>e.textContent);
  assert.equal(score,'30%'); log('quality',score);
  await snap('export');
  await click('#exportCsvBtn');
  let file;
  for(let i=0;i<80 && !file;i++){await delay(100); file=(await readdir(out)).find(x=>x.endsWith('.csv'));}
  assert(file,'CSV not downloaded');
  const csv=await readFile(join(out,file),'utf8');
  assert.equal(csv.trim().split(/\r?\n/).length,3);
  for(const url of sites) assert(csv.includes(url));
  log('CSV', '2 rows, both sites');
  await click('#exportMdBtn');
  await page.waitForFunction(()=>document.body.innerText.includes('No emails to export'));
  log('Markdown','No emails to export');
  await click('#viewFailedBtn'); await visible('#failedModal'); await click('#closeFailedModalBtn');
  await click('#storageDetailsBtn'); await visible('#storageModal'); await click('#closeStorageModalBtn');
  log('dialogs','failed + storage open/close');
  log('smokeBase','PASS');
  if (process.argv.includes('--sync-replay')) {
    await click('#settingsBtn');
    await click('[data-tab="opportuni"]');
    await click('#opportuniEnabled');
    await page.type('#opportuniToken','fixture-only');
    await click('#opportuniSyncNowBtn');
    await page.waitForFunction(()=>/Skipped|Sync OK|❌/.test(document.querySelector('#opportuniSyncStatus').textContent));
    const sync = await page.evaluate(async () => ({
      enabled:(await chrome.storage.local.get('opportuni_settings')).opportuni_settings.enabled,
      hasToken:!!(await chrome.storage.local.get('opportuni_auth')).opportuni_auth?.token,
      status:document.querySelector('#opportuniSyncStatus').textContent
    }));
    log('Opportuni',sync);
    await snap('sync');
    assert(sync.enabled && sync.hasToken);
    assert(!sync.status.includes('opportuni_disabled'), 'EnabledButSkipped');
    if (!sync.status.includes('Sync OK')) throw Error('InconclusiveSync: ' + sync.status);
  }
  if (process.argv.includes('--reset-replay')) {
    page.once('dialog', d=>d.accept());
    await click('#globalResetBtn');
    await page.waitForFunction(()=>document.body.innerText.includes('All data has been reset') ||
      document.body.innerText.includes('Reset failed'));
    const announced = await page.evaluate(()=>document.body.innerText.includes('All data has been reset'));
    await snap('reset');
    await page.reload();
    await visible('#startBtn');
    const survivors = await readSites();
    log('reset in tab',{announced,survivors});
    assert(!(announced && survivors.length), 'ResetAnnouncedWithSurvivors');
  }
  log('verdict','PASS');
} catch (error) {
  log('verdict',{result:'FAIL',reason:error.message});
  throw error;
} finally {
  try { await browser?.close(); } finally {
    await rm(profile,{recursive:true,force:true,maxRetries:3});
    await writeFile(join(out,'checks.json'),JSON.stringify(checks,null,2)+'\n');
  }
}

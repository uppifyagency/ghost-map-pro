import {fixture,log} from './chrome.mjs';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {parseCsv} from '../../../scripts/icp-geo-enrich.mjs';
const selected=process.argv[2]||'all';
assert(['settings','failed','quality','all'].includes(selected));
if(['settings','all'].includes(selected))await fixture('preferences',async({page,click,send})=>{
    const values=()=>page.evaluate(async()=>{
        const controls=['#settingRateLimit','#settingMaxConcurrent','#settingTimeout'].map(id=>document.querySelector(id));
        const {ghostMapSettings}=await chrome.storage.local.get('ghostMapSettings');
        return {display:controls.map(e=>e.valueAsNumber),valid:controls.map(e=>e.checkValidity()),saved:ghostMapSettings};
    });
    const set=(selector,n)=>page.$eval(selector,(el,n)=>{el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))},n);
    const save=async()=>{
        await click('#saveSettingsBtn');
        await page.waitForSelector('#settingsModal',{hidden:true});
    };
    await click('#settingsBtn');
    await set('#settingRateLimit',12);await set('#settingMaxConcurrent',1);await set('#settingTimeout',30);
    await save();
    const before=await values();
    log('initial',before);assert.equal(before.saved.maxConcurrent,1);
    await click('#settingsBtn');await set('#settingMaxConcurrent',4);await click('#cancelSettingsBtn');
    await click('#settingsBtn');
    log('reopened',await values());
    await set('#settingTimeout',45);await save();
    const after=await values(),as=(await send('get_autoscaler_stats')).autoscaler;
    log('save-timeout-only',{...after,live:as.desiredConcurrency,ceiling:as.maxConcurrency});
    assert.equal(after.saved.maxConcurrent,4);assert.equal(as.desiredConcurrency,4);
    await click('#settingsBtn');
    await set('#settingMaxConcurrent',8);
    await save();
    await page.reload();await click('#settingsBtn');
    const invalid=await values(),live=(await send('get_autoscaler_stats')).autoscaler;
    log('invalid-after-reload',{...invalid,live:live.desiredConcurrency});
    assert.equal(invalid.saved.maxConcurrent,8);assert.equal(invalid.valid[1],false);assert.equal(live.desiredConcurrency,5);
});
if(['quality','all'].includes(selected))await fixture('quality',async({page,send,save,read,click,hero})=>{
    const row={title:'One',googleMapsUrl:'https://fixture.invalid/maps/place/One?cid=0x1%3A0x2',website:'https://one.example'};
    await save(row);
    await hero(1);await click('[data-phase="3"]');
    const get=async()=>({score:await read('#qualityValue'),label:await read('#qualityLabel'),email:await read('#previewEmails'),
        phone:await read('#previewPhones'),total:await read('#previewTotal'),website:await read('#previewWebsites')});
    const before=await get();
    await click('#viewFailedBtn');
    await page.waitForSelector('#failedBusinessesList .success-state');
    const pending=await send('get_stats');
    assert.equal(pending.pending,1);assert.equal(pending.scraped,0);
    assert.match(await read('#failedBusinessesList'),/all scraping successful/);
    log('no-attempt',{pending:pending.pending,scraped:pending.scraped,text:await read('#failedBusinessesList')});
    await click('#closeFailedModalBtn');
    const result=await save({title:'Two',website:'https://two.example',phone:'00000000',email:'team@two.example',emailScraped:true,googleMapsUrl:'import://two.example/2'});
    assert.equal(result,'saved');
    await page.waitForFunction(()=>document.querySelector('#previewTotal').textContent==='2');
    await wait(3400);
    const live=await get();
    await click('[data-phase="1"]');await click('[data-phase="3"]');
    const reopened=await get();
    log('quality',{before,live,reopened});
    assert.equal(live.score,'30%');assert.equal(reopened.score,'65%');
    assert.equal(live.email,'1');assert.equal(live.phone,'1');
});
if(['failed','all'].includes(selected))await fixture('failed export',async({page,sw,click,read,dialogs,send,save,rows,csv,hero})=>{
    const imported=await send('import_url_batch',{urls:['https://one.example']});
    assert.equal(imported.saved,1);
    const [one]=await rows();
    // Model a completed attempt for that row with no email. No scraper is started.
    await page.evaluate(async key=>{
        const db=await import(chrome.runtime.getURL('lib/db.js'));
        await db.updateBusinessMerge(key,{emailScraped:true,scrapedAt:Date.now(),scrapedFrom:'home'});
    },one.googleMapsUrl);
    const {buildInvalidUrlSkipUpdate}=await import('../../../lib/businessUpdates.js');
    await save({title:'Skipped',website:'https://box.com.example',googleMapsUrl:'https://fixture.invalid/maps/place/Skipped?cid=0x5%3A0x6',...buildInvalidUrlSkipUpdate()});
    await hero(2);
    await click('[data-phase="3"]');await click('#viewFailedBtn');
    await page.waitForSelector('.failed-business-item');
    const links=await page.$$eval('.failed-business-item',items=>items.map(el=>({
        title:el.querySelector('strong').innerText,site:el.querySelector('.detail-row a')?.getAttribute('href'),
        maps:el.querySelector('.maps-link')?.getAttribute('href'),target:el.querySelector('.maps-link')?.hostname
    })));
    log('failed-links',{links});assert.equal(links.find(x=>x.title==='one.example').target,'import');
    await click('#exportFailedBtn');
    const f=await csv('ghost_map_failed_');
    const main=parseCsv((await send('export_data')).csv);
    const skipMain=main.rows.find(r=>r[0]==='Skipped')[main.header.indexOf('Scrape Status')];
    const reason=f.rows.find(r=>r[0]==='Skipped')[f.header.indexOf('Error Reason')];
    log('skipped-reason',{main:skipMain,failed:reason});
    assert.equal(skipMain,'skipped_invalid_url');assert.equal(reason,'Scraped but no email found');
    // Simulate an IndexedDB read failure only for the fresh export.
    const worker=await sw.worker();
    await worker.evaluate(()=>{
        const proto=IDBDatabase.prototype,base=proto.transaction;
        proto.transaction=function(s,mode,...rest){
            if(String(s)==='businesses'&&(!mode||mode==='readonly'))throw Error('fixture read unavailable');
            return base.call(this,s,mode,...rest);
        };
    });
    const response=await send('get_failed_businesses');
    const n=dialogs.length;
    await click('#exportFailedBtn');
    for(let i=0;i<80&&dialogs.length===n;i++)await wait(100);
    log('read-failure',{loaded:await read('#failedTotalCount'),status:response.status,error:response.error,dialog:dialogs.at(-1)});
    assert.equal(response.status,'error');assert.equal(dialogs.at(-1),'No failed businesses to export');
});

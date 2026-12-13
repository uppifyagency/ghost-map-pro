import {fixture,log} from './chrome.mjs';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
await fixture('website race',async({browser,page,url,save,rows,hero,send,dialogs,click,read})=>{
    const row=(name,id)=>({googleMapsUrl:'https://fixture.invalid/maps/place/'+name+'?cid=0x1%3A0x'+id,
        title:name,timestamp:Date.now()-(name==='Delete'?35:1)*86400000});
    for(const [name,id] of [['Delete',1],['Update',2],['Control',3]])await save(row(name,id));
    await hero(3);
    const producer=await browser.newPage();await producer.goto(url);await page.bringToFront();
    // Load the real module in another extension document with the same DB.
    // Replace only the asynchronous lookup. No tab is opened by the extractor.
    await producer.evaluate(async()=>{
        globalThis.wx=await import(chrome.runtime.getURL('background/website-extractor.js'));
        globalThis.pending=[];
    });
    await wait(200);
    await producer.evaluate(()=>{
        globalThis.run=wx.extractMissingWebsites({extractWebsiteFromGMB:key=>new Promise(done=>pending.push({key,done}))});
    });
    await producer.waitForFunction(()=>pending.length===3,{timeout:6000});
    await page.waitForFunction(()=>document.querySelector('#websiteProgressPercent').textContent==='100%');
    const before=await rows();
    assert.equal(before.filter(b=>b.website).length,0);
    const status=await send('get_website_extraction_status');
    assert.equal(status.isRunning,true);
    log('before-results',{progress:await read('#websiteProgressStats'),percent:await read('#websiteProgressPercent'),
        running:status.isRunning,withSite:before.filter(r=>r.website).length,unresolved:await producer.evaluate(()=>pending.length)});
    const ids=(await send('get_old_business_ids',{daysAgo:30})).urls;
    assert.equal(ids.length,1);assert(ids[0].includes('/Delete'));
    await click('#storageDetailsBtn');await click('#clearOldBusinessesBtn');
    for(let i=0;i<50&&dialogs.length<2;i++)await wait(100);
    const afterDelete=await rows();
    assert.equal(afterDelete.length,2);
    const update=await save({...row('Update',2),website:'https://new.example',phone:'fixture-2'});
    const interim=(await rows()).find(r=>r.title==='Update');
    log('while-waiting',{alert:dialogs.at(-1),titles:afterDelete.map(r=>r.title),update,website:interim.website});
    assert.equal(interim.website,'https://new.example');
    const stats=await producer.evaluate(async()=>{
        for(const {key,done} of pending)done('https://'+(key.includes('/Update')?'old':key.includes('/Delete')?'returned':'control')+'.example');
        return await run;
    });
    await page.reload();await hero(3);
    const after=await rows();
    log('after-reload',{stats,rows:after.map(r=>({name:r.title,website:r.website,phone:r.phone}))});
    assert.equal(after.find(r=>r.title==='Delete').website,'https://returned.example');
    assert.equal(after.find(r=>r.title==='Update').website,'https://old.example');
    assert.equal(after.find(r=>r.title==='Update').phone,'fixture-2');
    assert.equal(after.find(r=>r.title==='Control').website,'https://control.example');
});
await fixture('website abort',async({browser,page,url})=>{
    const producer=await browser.newPage();await producer.goto(url);await page.bringToFront();
    await producer.evaluate(async()=>{globalThis.wx=await import(chrome.runtime.getURL('background/website-extractor.js'))});
    await wait(200);
    await page.evaluate(()=>{
        globalThis.messages=[];
        chrome.runtime.onMessage.addListener(m=>{if(m.action?.startsWith('website_extraction_'))messages.push(m)});
    });
    const attempted=await producer.evaluate(async()=>{
        let calls=0;
        const stats=await wx.extractMissingWebsites({
            getBusinessesWithoutWebsite:async()=>Array.from({length:25},(_,i)=>({title:'Row'+i,googleMapsUrl:'import://test.example/'+i})),
            extractWebsiteFromGMB:async()=>{calls++;throw Error('fixture lookup failed')}
        });
        return {stats,calls};
    });
    await page.waitForFunction(()=>messages.some(m=>m.action==='website_extraction_finished'));
    const ui=await page.evaluate(()=>({
        abortNotice:messages.some(m=>m.payload.currentItem?.includes('Aborted')),
        finished:messages.find(m=>m.action==='website_extraction_finished').payload,
        toasts:[...document.querySelectorAll('.toast')].map(e=>[e.className,e.textContent]),
        activities:[...document.querySelectorAll('.activity-item')].map(e=>e.innerText.replace(/\s+/g,' '))
    }));
    log('aborted',{input:25,...attempted,...ui});
    assert(attempted.calls<25&&ui.abortNotice);
    assert.equal(attempted.stats.errors,attempted.calls);
    assert(ui.toasts.some(([cls,t])=>cls.includes('success')&&t.includes('extraction complete')));
});

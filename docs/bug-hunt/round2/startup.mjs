import {fixture,log} from './chrome.mjs';
import assert from 'node:assert/strict';
await fixture('website startup',async({page,sw,click,send,read})=>{
    const candidates=await send('get_businesses_without_website');
    assert.equal(candidates.count,0);
    const control=await send('extract_missing_websites');
    assert.equal(control.processed,0);
    const worker=await sw.worker();
    await worker.evaluate(()=>{
        const session=chrome.storage.session;
        const set=session.set.bind(session);
        globalThis.faults=0;
        session.set=async record=>{
            if(record['website_extraction.state']?.isRunning && !globalThis.faults++){
                session.set=set;
                throw Error('fixture: one unavailable session write');
            }
            return set(record);
        };
    });
    const first=await send('extract_missing_websites');
    const faults=await worker.evaluate(()=>globalThis.faults);
    const next=await send('extract_missing_websites');
    const status=await send('get_website_extraction_status');
    log('restart',{control,firstStatus:first?.status,hasError:!!first?.error,faults,next,status});
    assert.equal(faults,1);assert.equal(next.status,'already_running');assert.equal(status.isRunning,false);
    await click('#extractWebsitesBtn');
    await page.waitForFunction(()=>document.querySelector('#toastContainer').innerText.includes('already in progress'));
    const disabled=await page.$eval('#extractWebsitesBtn',el=>el.disabled);
    log('ui',{disabled,text:await read('#extractWebsitesBtn'),toast:await read('#toastContainer')});
    assert(disabled);
});

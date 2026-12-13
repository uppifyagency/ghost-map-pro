import {fixture,log} from '../round2/chrome.mjs';
await fixture('IDB existing aliases and delayed updates',async({page})=>{
const cases=await page.evaluate(async()=>{
    const { default: db } = await import(chrome.runtime.getURL('lib/db.js'));
    const fixture = new db.constructor(); fixture.dbName = 'review-v5';
    const url = slug => 'https://www.google.com/maps/place/'+slug+'?cid=0xab%3A0xcd';
    await new Promise((ok,no)=>{
        const req=indexedDB.open(fixture.dbName,5);
        req.onupgradeneeded=()=>{
            const store=req.result.createObjectStore('businesses',{keyPath:'googleMapsUrl'});
            for(const slug of ['Former','Current'])store.put({googleMapsUrl:url(slug),title:slug,website:'https://'+slug.toLowerCase()+'.example',email:slug+'@'+slug.toLowerCase()+'.example',phone:'123'});
        };
        req.onerror=()=>no(req.error); req.onsuccess=()=>{req.result.close();ok()};
    });
    fixture.db=await fixture._openDatabase();
    const version=fixture.db.version;
    const former=await fixture.getBusiness(url('Former'));
    await fixture.deleteBusiness(former.googleMapsUrl);
    const lookup=(await fixture.getBusiness(former.googleMapsUrl))?.title ?? null;
    const late=await fixture.updateBusinessMerge(former.googleMapsUrl, {email:'old-result@former.example',emailScraped:true},null);
    const survivor=await fixture.getBusiness(url('Current'));
    await fixture.saveBusiness({googleMapsUrl:url('Variant'), title:'Variant'});
    const final=await fixture.getAllBusinesses();
    fixture.db.close(); return {version,lookup,late,survivor,afterFullPut:final};
});log('legacy',cases)});

import { fixture, log } from '../../bug-hunt/round2/chrome.mjs';
import assert from 'node:assert/strict';
await fixture('legacy alias queue', async ({page,send,sw,rows})=>{
  const site='https://legacy.example.it';
  const raw='https://www.google.com/maps/place/Legacy?cid=0xab:0x1';
  await page.evaluate(async (website, googleMapsUrl)=>{
     const {initDB}=await import(chrome.runtime.getURL('lib/db.js'));
     const db=await initDB(), tx=db.transaction('businesses','readwrite');
     tx.objectStore('businesses').add({title:'Legacy',googleMapsUrl,website,emailScraped:false,hasWebsite:1,timestamp:Date.now()});
     await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error)});
  },site,raw);
  const worker=await sw.worker();
  await worker.evaluate(()=>{globalThis.calls=[];globalThis.fetch=async input=>{
      const u=new URL(input.url||input);
      if(u.hostname!=='legacy.example.it') return new Response('',{status:404});
      calls.push(u.pathname);
      if(u.pathname!=='/')return new Response('',{status:404});
      return new Response('<html><body>'+'contact '.repeat(60)+'<a href="mailto:info@legacy.example.it">Write</a></body></html>',{headers:{'Content-Type':'text/html'}});
  }});
  const header=await send('start_email_scraping');
  await page.waitForFunction(async()=>{const q=await chrome.runtime.sendMessage({action:'get_queue_status'});return !q.isProcessing && !q.pending && !q.active;});
  log('end',{header,stored:await rows(),calls:await worker.evaluate(()=>globalThis.calls),queue:await send('get_queue_status'),pending:(await send('get_stats')).pending})
  const stored = await rows();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].googleMapsUrl, raw);
  assert.equal(stored[0].email, 'info@legacy.example.it');
  assert.equal((await send('get_stats')).pending, 0);
});

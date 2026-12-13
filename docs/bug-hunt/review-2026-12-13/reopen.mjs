import {fixture,log} from '../round2/chrome.mjs';
import {setTimeout as wait} from 'node:timers/promises';
await fixture('reopen overlapping real queue completion',async({browser,page,sw,url,send,read})=>{
  const worker=await sw.worker();
  await worker.evaluate(()=>{
    let release;
    const hold=new Promise(r=>release=r);
    globalThis.release=release;
    globalThis.fetch=async input=>{
      const u=new URL(input.url||input);
      if(!u.hostname.endsWith('.example'))throw Error('offline');
      if(u.pathname!=='/')return new Response('',{status:404});
      await hold;
      return new Response('<html><body><a href="mailto:info@acme.example">Write</a> <p>'+'Lorem ipsum '.repeat(160)+'</p></body></html>',{headers:{'Content-Type':'text/html'}});
    };
  });
  await send('import_url_batch',{urls:['https://acme.example']});
  await send('start_email_scraping');
  await page.waitForFunction(async()=> (await chrome.runtime.sendMessage({action:'get_queue_status'})).active===1);
  const reopened=await browser.newPage(); await reopened.setViewport({width:430,height:980});
  await reopened.evaluateOnNewDocument(()=>{
    document.addEventListener('DOMContentLoaded',()=>{
      const original=chrome.runtime.sendMessage.bind(chrome.runtime);
      globalThis.received=[];chrome.runtime.onMessage.addListener(m=>{if(m.action==='email_scraping_finished')received.push(m.payload)});
      chrome.runtime.sendMessage=async (m,...args)=>{
        const result=await original(m,...args);
        if(m.action==='get_website_extraction_status')await new Promise(r=>{globalThis.unblock=r});
        return result;
      };
    },{once:true,capture:true});
  });
  await reopened.goto(url);await reopened.bringToFront();
  await reopened.waitForFunction(()=>document.querySelector('#statusText').textContent==='Extracting');
  await worker.evaluate(()=>globalThis.release());
  await reopened.waitForFunction(async()=> (await chrome.runtime.sendMessage({action:'get_stats'})).scraped===1);
  await wait(400);
  const before=await reopened.evaluate(()=>({numEvents:received.length,blocked:!!globalThis.unblock}));
  await reopened.evaluate(()=>globalThis.unblock?.());
  await wait(3800);
  log('result',{before,queue:await send('get_queue_status'),panel:await reopened.evaluate(()=>({state:document.querySelector('#statusText').textContent,startDisabled:document.querySelector('#emailBtn').disabled,events:received.length,emails:document.querySelector('#emailCount').textContent}))});
});

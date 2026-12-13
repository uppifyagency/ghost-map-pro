import {fixture,log} from '../round2/chrome.mjs';
import {setTimeout as wait} from 'node:timers/promises';
await fixture('retry interrupted during second write',async({page,save,sw,rows,send})=>{
  for (const id of ['one','two']) await save({title:id,website:'https://'+id+'.example',googleMapsUrl:'import://'+id+'.example/1',emailScraped:true,scrapeError:'failure',email:''});
  const worker=await sw.worker();
  await worker.evaluate(()=>{
    globalThis.calls=[];
    globalThis.fetch=async input=>{
      const u=new URL(input.url||input);
      calls.push(u.hostname);
      if(!u.hostname.endsWith('.example'))throw Error('offline');
      if(u.pathname!=='/')return new Response('',{status:404});
      return new Response('<html><body><a href="mailto:info@'+u.hostname+'">Write</a> <p>'+'Lorem ipsum '.repeat(160)+'</p></body></html>',{headers:{'Content-Type':'text/html'}});
    };
    const get=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get=function(k){
      if(this.name==='businesses'&&String(k).includes('two.example'))throw new DOMException('fixture failure','QuotaExceededError');
      return get.call(this,k);
    };
  });
  const reply=await send('retry_failed_businesses');
  await wait(2400);
  log('result',{reply,requests:await worker.evaluate(()=>globalThis.calls),state:(await rows()).map(r=>[r.title,r.emailScraped,r.scrapeError,r.email]),retryable:(await send('get_failed_businesses')).businesses.map(b=>b.title),queue:await send('get_queue_status')});
});

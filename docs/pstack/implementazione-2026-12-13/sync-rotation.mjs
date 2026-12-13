import {fixture,log} from '../../bug-hunt/round2/chrome.mjs';
import assert from 'node:assert/strict';
const observe = process.argv.includes('--observe');
const endpoint = 'https://a.example/api/sync';
const other = 'https://b.example/api/sync';
await fixture('P22',async({page,sw,browser,url,save,rows})=>{
  const worker=await sw.worker();
  await worker.evaluate(()=>{
    globalThis.calls=[];
    globalThis.fetch=async (url,init)=>{
      if(init?.method!=='POST' || !init?.headers?.Authorization) throw new Error('offline');
      calls.push({url,init});
      if(globalThis.offline) throw new TypeError('simulated outage');
      return Response.json({accepted:1});
    };
  });
  const calls=()=>worker.evaluate(()=>calls);
  await save({title:'Synthetic',googleMapsUrl:'https://www.google.com/maps/place/Synthetic/data=!1s0xa:0xb',email:'private@example.invalid',emails:['private@example.invalid'],phone:'private-phone',social:{fb:'private-social'}});
  await save({title:'Second',googleMapsUrl:'https://www.google.com/maps/place/Synthetic/data=!1s0xa:0xc'});
  log('saved', {rows:(await rows()).map(r=>r.googleMapsUrl)});
  const open=async p=>{
    await p.bringToFront();
    await p.evaluate(async()=>{
      const {id:windowId}=await chrome.windows.getCurrent();
      const b=document.createElement('button');
      b.id='openPanel';
      b.style.cssText='position:fixed;left:2px;top:2px;width:50px;height:50px;z-index:2147483647';
      b.onclick=()=>chrome.sidePanel.open({windowId});
      document.body.append(b);
    });
    const before=browser.targets();
    await p.click('#openPanel');
    const t=await browser.waitForTarget(t=>!before.includes(t)&&t.url()===url,{timeout:8000});
    const panel=await t.asPage();
    panel.setDefaultTimeout(5500);
    await panel.waitForSelector('#settingsBtn');
    await panel.$eval('#settingsBtn',b=>b.click());
    await panel.waitForSelector('[data-tab="opportuni"]',{visible:true});
    await panel.$eval('[data-tab="opportuni"]',b=>b.click());
    await panel.waitForSelector('#opportuniSyncNowBtn',{visible:true});
    assert.equal(await panel.evaluate(async()=>(await chrome.tabs.getCurrent())?.id??null),null);
    return panel;
  };
  const refresh=async p=>{
    await p.reload();
    await p.waitForSelector('#settingsBtn');
    await p.$eval('#settingsBtn',b=>b.click());
    await p.waitForSelector('[data-tab="opportuni"]',{visible:true});
    await p.$eval('[data-tab="opportuni"]',b=>b.click());
    await p.waitForFunction(()=>document.querySelector('#opportuniEnabled').checked && document.querySelector('#opportuniToken').value==='fake-only');
  };
  const state=()=>page.evaluate(()=>chrome.storage.local.get(['opportuni_settings','opportuni_auth']));
  const change=async(p,id,value)=>{
    await p.$eval('#opportuni'+id,(e,v)=>{
      if(typeof v==='boolean'){if(e.checked!==v)e.click()}
      else{e.value=v;e.dispatchEvent(new Event('change'))}
    },value);
    await p.waitForFunction(async(id,v)=>{
      const s=await chrome.storage.local.get(['opportuni_settings','opportuni_auth']);
      return (id==='Token'?s.opportuni_auth?.token||'':s.opportuni_settings?.[id.toLowerCase()])===v;
    },{polling:40},id,value);
  };
  const first=await open(page);
  let approve=true;
  const dialogs=[];
  first.on('dialog',async d=>{dialogs.push(d.message());if(approve)await d.accept();else await d.dismiss()});
  const run=async(label,expected,match)=>{
    const start=(await calls()).length;
    await first.evaluate(()=>{
      document.querySelector('#opportuniSyncStatus').textContent='';
      document.querySelector('#opportuniSyncNowBtn').click();
    });
    await first.waitForFunction(()=>{const t=document.querySelector('#opportuniSyncStatus').textContent;return t&&!t.includes('in corso')},{polling:30});
    const status=await first.$eval('#opportuniSyncStatus',s=>s.textContent);
    const diff=(await calls()).length-start;
    const s=await state();
    log(label,{status,attempts:diff,enabled:s.opportuni_settings?.enabled,hasToken:!!s.opportuni_auth?.token,destination:s.opportuni_settings?.endpoint});
    if(!observe){assert.equal(diff,expected,label);assert.match(status,match);if(!expected)assert.doesNotMatch(status,/Sync OK/)}
  };
  await change(first,'Endpoint',endpoint);
  await run('off',0,/disabled|disattiv/i);
  await change(first,'Enabled',true);
  await run('missing',0,/not_authenticated|token/i);
  await change(first,'Token','fake-only');
  assert.equal((await calls()).length,0);
  approve=false;
  await run('cancel',0,/annull/i);
  approve=true;
  await run('valid',1,/Sync OK/);
  const [{init}]=await calls();
  const businesses = JSON.parse(init.body).businesses;
  log('payload', {ids:businesses.map(b=>b.place_id),urls:businesses.map(b=>b.google_url)});
  const keys=(await rows()).map(r=>r.googleMapsUrl).sort();
  assert.deepEqual(businesses.map(b=>b.google_url).sort(),keys);
  assert.doesNotMatch(init.body,/private/);
  assert.deepEqual(businesses.map(b=>b.place_id).sort(),observe?['Synthetic','Synthetic']:['0xa:0xb','0xa:0xc']);
  await first.evaluate(()=>{
    const original=chrome.storage.local.set.bind(chrome.storage.local);
    chrome.storage.local.set=async record=>{
      if(record.opportuni_auth && !globalThis.allowSave)throw Error('fake write error');
      return original(record);
    };
  });
  await first.$eval('#opportuniToken',el=>{el.value='new-token';el.dispatchEvent(new Event('change'))});
  await first.waitForFunction(()=>document.querySelector('#opportuniSyncStatus').textContent.match(/fake write error|Salvataggio non riuscito/));
  await change(first,'Endpoint',other);
  await run('token save failure then endpoint edit',0,/Salvataggio non riuscito|token/i);
  assert.equal((await calls()).length,observe?2:1);
  if(!observe)await run('second click still blocked',0,/Salvataggio non riuscito|token/i);
  await first.evaluate(()=>{globalThis.allowSave=true});
  await change(first,'Token','second-fixture');
  await run('retry after successful save',1,/Sync OK/);
  const post=(await calls()).at(-1);
  assert.ok(post.url===other && post.init.headers.Authorization==='Bearer second-fixture');
  await page.evaluate(()=>chrome.storage.local.set({opportuni_auth:{token:'third-fixture'}}));
  await run('rotation before click',0,/token/i);
  await change(first,'Token','second-fixture');
  await worker.evaluate(()=>{
    const getAll=IDBObjectStore.prototype.getAll;
    globalThis.changedAtBatch=false;
    IDBObjectStore.prototype.getAll=function(...args){
      const req=getAll.apply(this,args);
      if(this.name==='businesses'){
        IDBObjectStore.prototype.getAll=getAll;
        globalThis.changedAtBatch=true;
        chrome.storage.local.set({opportuni_auth:{token:'third-fixture'}});
      }
      return req;
    };
  });
  await run('rotation during IndexedDB read',0,/token/i);
  assert.ok(await worker.evaluate(()=>globalThis.changedAtBatch));
  assert.equal((await calls()).length,observe?5:2);
  assert.deepEqual((await rows()).map(r=>r.googleMapsUrl).sort(),keys);
  assert.deepEqual(await page.evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).filter(k=>k.startsWith('opportuni_sync_'))),[]);
  log('end',{originalKeysIntact:true,totalCalls:(await calls()).length});
});

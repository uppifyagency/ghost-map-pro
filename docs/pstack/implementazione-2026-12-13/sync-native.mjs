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
  assert.equal((await rows()).length,1);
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
  if(!observe){
    assert.ok(dialogs.at(-1).includes(endpoint));
    const [{url,init}]=await calls();
    assert.equal(url,endpoint);
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer fake-only');
    assert.doesNotMatch(init.body,/private|fake-only/);
    assert.equal(JSON.parse(init.body).businesses[0].name,'Synthetic');
  }
  await worker.evaluate(()=>globalThis.offline=true);
  await run('network',1,/❌/);
  await worker.evaluate(()=>globalThis.offline=false);
  const win=await page.evaluate(url=>chrome.windows.create({url}),url);
  const otherPage=await (await browser.waitForTarget(t=>t.url()===url&&t!==first.target()&&t!==page.target()&&t.type()==='page',{timeout:6000})).asPage();
  const second=await open(otherPage);
  const panels=await worker.evaluate(async()=> (await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).length);
  assert.equal(panels,2);
  log('native',{panels});
  await change(second,'Enabled',false);
  await run('revoked',0,/disabled|disattiv|revoc/i);
  if(!observe)assert.equal((await state()).opportuni_settings.enabled,false);
  await change(second,'Enabled',true);
  await refresh(first);
  await change(second,'Token','');
  await run('token removed',0,/not_authenticated|token/i);
  if(!observe)assert.ok(!(await state()).opportuni_auth?.token);
  await change(second,'Token','fake-only');
  await refresh(first);
  await change(second,'Endpoint',other);
  await run('changed before click',0,/destinazione|endpoint/i);
  if(!observe)assert.equal((await state()).opportuni_settings.endpoint,other);
  await change(second,'Endpoint',endpoint);
  await change(second,'Enabled',true);
  await refresh(first);
  for(const [mode,pattern] of [['destination',/endpoint|destinazione/i],['revocation',/disabled|disattiv/i],['token',/token|not_authenticated/i]]){
    await page.evaluate(endpoint=>chrome.storage.local.set({opportuni_settings:{enabled:true,endpoint},opportuni_auth:{token:'fake-only'}}),endpoint);
    await refresh(first);
    const before=dialogs.length;
    await worker.evaluate(mode=>{
      const getAll=IDBObjectStore.prototype.getAll;
      globalThis.changedAtBatch=false;
      IDBObjectStore.prototype.getAll=function(...args){
        const req=getAll.apply(this,args);
        if(this.name==='businesses'){
          IDBObjectStore.prototype.getAll=getAll;
          globalThis.changedAtBatch=true;
          if(mode==='token')chrome.storage.local.remove('opportuni_auth');
          else chrome.storage.local.set({opportuni_settings:{enabled:mode!=='revocation',endpoint:mode==='destination'?'https://b.example/api/sync':'https://a.example/api/sync'}});
        }
        return req;
      };
    },mode);
    await run(mode+' at IndexedDB read',0,pattern);
    assert.ok(await worker.evaluate(()=>globalThis.changedAtBatch));
    if(!observe)assert.equal(dialogs.length,before+1);
  }
  assert.deepEqual(await page.evaluate(async()=>Object.keys(await chrome.storage.session.get(null)).filter(k=>k.startsWith('opportuni_sync_'))),[]);
  log('totals',{attempts:(await calls()).length,dialogs:dialogs.length});
});

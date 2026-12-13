import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parseCsv} from '../../scripts/icp-geo-enrich.mjs';
const mode = process.argv[2] || 'flow';
assert(['flow','partial','quota','cleanup','skip','finished'].includes(mode));
assert(process.env.E2E_CHROME);
const dir=await mkdtemp(join(tmpdir(),'gmp-hunt-'));
const log=(event,data)=>console.log(JSON.stringify({event,...data}));
let browser;
try {
  browser=await puppeteer.launch({executablePath:process.env.E2E_CHROME,headless:true,
    enableExtensions:[resolve('.')],userDataDir:join(dir,'profile'),pipe:true,
    args:['--disable-background-networking','--no-first-run','--no-default-browser-check',
      '--proxy-server=127.0.0.1:1','--proxy-bypass-list=<-loopback>','--host-resolver-rules=MAP * ~NOTFOUND']});
  const target=await browser.waitForTarget(t=>t.type()==='service_worker' && t.url().endsWith('/background/sw.js'),{timeout:15000});
  const sw=await target.worker();
  const page=await browser.newPage();
  const dialogs=[];
  page.on('dialog',async d=>{dialogs.push(d.message()); await d.accept(d.type()==='prompt'?'DELETE ALL':undefined)});
  page.setDefaultTimeout(9000);
  await page.setViewport({width:430,height:980});
  const cdp=await page.createCDPSession();
  await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
  await page.goto(target.url().replace('background/sw.js','ui/sidepanel.html'));
  await page.bringToFront();
  await page.waitForSelector('#startBtn',{visible:true});
  log('runtime',{mode,node:process.version,chrome:await browser.version(),extension:await page.evaluate(()=>chrome.runtime.getManifest().version)});
  const click=async sel=>{await page.waitForSelector(sel,{visible:true});await page.$eval(sel,e=>e.click())};
  const read=sel=>page.$eval(sel,e=>e.textContent.trim());
  const feed=()=>page.evaluate(()=>({items:[...document.querySelectorAll('.activity-item')].map(e=>e.innerText.replace(/\s+/g,' ')),empty:!!document.querySelector('#activityEmpty')?.getClientRects().length}));
  const toasts=()=>page.$$eval('.toast',es=>es.map(e=>[e.className,e.textContent]));
  const sites=()=>page.evaluate(async()=>{
    const name='AppDataStore_'+(await chrome.storage.local.get('dbId')).dbId;
    if(!(await indexedDB.databases()).some(x=>x.name===name)) throw Error('missing current DB');
    return new Promise((ok,no)=>{
      const req=indexedDB.open(name); req.onerror=()=>no(req.error);
      req.onsuccess=()=>{const db=req.result;
        const rows=db.transaction('businesses').objectStore('businesses').getAll();
        rows.onsuccess=()=>ok(rows.result.map(b=>b.website).sort());rows.onerror=()=>no(rows.error);db.close()};
    });
  });
  const send=(action,payload)=>page.evaluate((action,payload)=>chrome.runtime.sendMessage({action,payload}),action,payload);
  const upload=async(file,content,confirm=true)=>{
    const path=join(dir,file); await writeFile(path,content);
    await (await page.$('#importFileInput')).uploadFile(path);await page.waitForSelector('#importPreview',{visible:true});
    const badge=await read('#importCountBadge');
    await click(confirm?'#btnConfirmImport':'#btnClearImport');
    await page.waitForSelector('#importPreview',{hidden:true});
    log(file,{badge,sites:await sites(),activity:await feed(),toasts:await toasts()});
    return badge;
  };
  if(mode==='flow'){
    await upload('cancel.txt','https://cancel.example',false);
    assert.deepEqual(await sites(),[]);
    const txt='https://alpha.example/a\nhttps://alpha.example/b\nhttps://beta.example';
    assert.equal(await upload('first.txt',txt),'2 URLs');
    await upload('repeat.txt',txt);
    assert.deepEqual(await sites(),['https://alpha.example','https://beta.example']);
    assert.equal(await upload('bare.csv','website\nwebsite-lab.example\ncurl.example\nplain.example'),'1 URLs');
    assert.equal(await upload('links.md','[fixture](https://google.com.example/f)\n[reference](https://plain.example/b)'),'1 URLs');
    await page.reload();await page.waitForSelector('#startBtn',{visible:true});
    const current=await sites();
    const stats=await send('get_stats');
    await page.waitForFunction(n=>document.querySelector('#heroNumber').textContent===String(n),{},stats.total);
    await click('[data-phase="3"]');await click('#exportCsvBtn');
    let file;
    for(let i=0;i<80 && !file;i++){await wait(100);file=(await readdir(dir)).find(f=>f.startsWith('ghost_map_export_') && f.endsWith('.csv'))}
    assert(file);
    const {header,rows}=parseCsv(await readFile(join(dir,file),'utf8'));
    const csv=rows.map(r=>r[header.indexOf('Website')]).sort();
    log('reload-export',{stats:stats.total,withWebsite:stats.withWebsite,hero:await read('#heroNumber'),preview:await read('#previewTotal'),current,csv,columns:header.length,widths:rows.map(r=>r.length)});
    assert.deepEqual(csv,current);assert.equal(current.length,3);assert.equal(stats.total,3);
    assert.equal(header.length,57);assert(rows.every(r=>r.length===57));
    const msg={action:'business_found',payload:{googleMapsUrl:'https://fixture.invalid/maps/place/Signal?cid=0x1%3A0x2',title:'Signal',website:'https://signal.example',timestamp:Date.now()}};
    const ack=await sw.evaluate(m=>chrome.runtime.sendMessage(m).catch(()=>null),msg);
    await page.waitForSelector('.activity-item');
    const before=await feed();
    const save=await send(msg.action,msg.payload);
    log('discovery',{ack:ack?.status,save:save?.status,sites:await sites(),before});
    assert(before.items.some(t=>t.includes('New business no website')));assert.equal(save.status,'saved');
    await wait(750);
    log('reset reply in tab',await send('factory_reset'));
    await click('#globalResetBtn');
    await page.waitForFunction(()=>document.querySelector('#toastContainer').innerText.includes('All data has been reset'));
    await click('#toggleActivityBtn');
    log('after reset',{sites:await sites(),hero:await read('#heroNumber'),feed:await feed(),toasts:await toasts()});
    assert.equal((await sites()).length,current.length+1);
  }
  if(mode==='skip'){
    const url='https://box.com.example';
    // Guard the offline test: never start a queue with a usable target.
    const src=await readFile('background/email-scraper-v2.js','utf8');
    const validator=src.match(/function isValidScrapableUrl\(url\) \{[\s\S]*?\n\}/)[0];
    assert.equal(Function('return '+validator)()(url),false);
    await upload('skip.txt',url);
    assert.deepEqual(await sites(),[url]);
    await page.waitForFunction(()=>document.querySelector('#heroNumber').textContent.trim()==='1');
    await click('[data-phase="2"]');
    await click('#emailBtn');
    await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Extracting');
    const check=async event=>{
      const {pending,active,backoff,isPaused,isProcessing}=await send('get_queue_status');
      const {failed,scraped}=await send('get_stats');
      const {header,rows}=parseCsv((await send('export_data')).csv);
      const status=await read('#statusText');
      log(event,{status,progress:await read('#emailProgressStats'),start:await read('#emailBtn'),pending,active,backoff,isPaused,isProcessing,failed,scraped,csv:rows[0][header.indexOf('Scrape Status')],toasts:await toasts()});
      return status;
    };
    await wait(4500); assert.equal(await check('after two heartbeats'),'Extracting');
    assert.equal((await send('get_stats')).failed,1);assert.equal((await send('get_queue_status')).isProcessing,false);
    await click('#stopEmailBtn');
    await page.waitForFunction(()=>document.querySelector('#statusText').textContent==='Idle');
    await click('#emailBtn');
    await page.waitForFunction(()=>document.querySelector('#toastContainer').innerText.includes('Email extraction is paused'));
    await check('stop then start');
  }
  if(mode==='finished'){
    const src=await readFile('background/index.js','utf8');
    const callback=src.match(/function setupQueueCallbacks\(\) \{[\s\S]*?\n\}/)[0];
    const jobQueue={getStatus:()=>({pending:0,active:0,backoff:0,stats:{completed:1}})};
    let completion;
    const noop=()=>{};
    Function('jobQueue','logger','stopKeepAlive','_stopPhase2Heartbeat','broadcastMessage',callback+';setupQueueCallbacks()')(jobQueue,{info:noop},noop,noop,m=>{completion=m});
    jobQueue.onQueueEmpty();
    const email='box@one.example';
    const ack=await send('business_found',{title:'One',website:'https://one.example',googleMapsUrl:'import://one.example/1',email,emailScraped:true,scrapedAt:Date.now(),timestamp:Date.now()});
    assert.equal(ack.status,'saved');
    const handle=src.match(/async function _scrapeEmailForBusinessHandleResult[\s\S]*?\n\}/)[0];
    let found;
    await Function('broadcastMessage',handle+';return _scrapeEmailForBusinessHandleResult')(m=>{found=m})({emails:[email]},{googleMapsUrl:'import://one.example/1'});
    for(const m of [found,{action:'scraping_progress',payload:{current:1,total:1}},completion]){
      await sw.evaluate(m=>chrome.runtime.sendMessage(m).catch(()=>null),m);
      await wait(150);
      log(m.action,{payload:m.payload,progress:await read('#emailProgressStats'),feed:await feed(),toasts:await toasts()});
    }
    const md=await send('export_emails_markdown');
    const stats=await send('get_stats');
    log('independent-check',{heroEmail:await read('#emailCount'),withEmail:stats.withEmail,md:md.count,body:md.markdown});
    assert.equal(md.count,1);assert.equal(await read('#emailProgressStats'),'0 / 0');
    assert((await toasts()).some(([,t])=>t.includes('0 emails found')));
    const count=await page.evaluate(()=>{state.activities=[];renderActivities();return state.activities.length});
    await click('#toggleActivityBtn');
    const stale=await feed();
    log('empty render only',{count,stale});
    assert.equal(count,0);assert(stale.items.some(t=>t.includes(email)));
  }
  if(mode==='quota'){
    await sw.evaluate(()=>{
      const get=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get=function(...args){
        if(String(args[0]).includes('full.example')) throw new DOMException('fixture quota','QuotaExceededError');
        return get.apply(this,args);
      };
    });
    const direct=await send('import_url_batch',{urls:['https://full.example']});
    log('quota reply',direct);assert.equal(direct.success,true);assert.equal(direct.errors,1);
    await upload('partial.txt','https://full.example\nhttps://ok.example');
    await upload('full.txt','https://full.example');
    assert.deepEqual(await sites(),['https://ok.example']);
    assert((await toasts()).some(([c,t])=>c.includes('success')&&t.includes('Added 0 businesses')));
  }
  if(mode==='partial'){
    await upload('before.txt','https://before.example');
    await sw.evaluate(()=>chrome.runtime.sendMessage({action:'reset_complete',payload:{partial:true}}).catch(()=>null));
    await page.waitForFunction(()=>document.querySelector('#toastContainer').innerText.includes('Factory reset complete'));
    log('partial broadcast only',{toasts:await toasts(),sites:await sites(),stats:(await send('get_stats')).total});
  }
  if(mode==='cleanup'){
    for(const [name,days,email] of [['old',31,false],['keep',6,true],['eligible',8,true],['fail',9,true],['recent',8,false]]){
      const res=await send('business_found',{title:name,googleMapsUrl:'import://'+name+'.example/1',website:'https://'+name+'.example',timestamp:Date.now()-days*86400000,email:email?'box@'+name+'.example':''});
      assert.equal(res.status,'saved');
    }
    log('candidates',{email:(await send('get_old_emailed_business_ids')).urls,all:(await send('get_old_business_ids')).urls});
    await sw.evaluate(()=>{
      const del=IDBObjectStore.prototype.delete;
      IDBObjectStore.prototype.delete=function(k){if(k.includes('fail.example'))throw Error('fixture delete failed');return del.call(this,k)};
    });
    await click('#storageDetailsBtn');
    for(const sel of ['#clearOldEmailedBtn','#clearOldBusinessesBtn','#confirmClearAllBtn']){
      dialogs.length=0;await click(sel);
      for(let i=0;i<60 && dialogs.length<(sel==='#confirmClearAllBtn'?3:2);i++)await wait(100);
      await wait(300);log(sel,{dialogs,sites:await sites()});
      if(sel==='#clearOldEmailedBtn'){
        assert.equal(dialogs.at(-1),'Deleted 1 old businesses with emails.');
        assert((await sites()).includes('https://fail.example'));assert.equal((await sites()).length,4);
      }
      if(sel==='#clearOldBusinessesBtn')assert.equal((await sites()).length,3);
    }
    assert(dialogs.at(-1).includes('Rejected'));
  }
}finally{try{await browser?.close()}finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}}

import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parseCsv} from '../../../scripts/icp-geo-enrich.mjs';
export const log=(event,data)=>console.log(JSON.stringify({event,...data}));
export async function fixture(scenario,fn){
    assert(process.env.E2E_CHROME);
    const dir=await mkdtemp(join(tmpdir(),'gmp-second-'));
    let browser;
    try{
        browser=await puppeteer.launch({executablePath:process.env.E2E_CHROME,headless:true,
            enableExtensions:[resolve('.')],userDataDir:join(dir,'profile'),pipe:true,
            args:['--disable-background-networking','--no-first-run','--no-default-browser-check',
                '--proxy-server=127.0.0.1:1','--proxy-bypass-list=<-loopback>','--host-resolver-rules=MAP * ~NOTFOUND']});
        const sw=await browser.waitForTarget(t=>t.type()==='service_worker' && t.url().endsWith('/background/sw.js'),{timeout:15000});
        const url=sw.url().replace('background/sw.js','ui/sidepanel.html');
        const page=await browser.newPage(),dialogs=[];
        page.on('dialog',async d=>{dialogs.push(d.message());await d.accept()});
        page.setDefaultTimeout(10000);
        await page.setViewport({width:430,height:980});
        const cdp=await page.createCDPSession();
        await cdp.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
        await page.goto(url);await page.bringToFront();
        await page.waitForSelector('#startBtn',{visible:true});
        const extension=await page.evaluate(()=>chrome.runtime.getManifest().version);
        assert.equal(extension,'9.13.0');
        log('runtime',{scenario,node:process.version,chrome:await browser.version(),extension});
        const click=async selector=>{await page.waitForSelector(selector,{visible:true});await page.$eval(selector,e=>e.click())};
        const read=selector=>page.$eval(selector,e=>e.textContent.trim());
        const send=(action,payload,extra={})=>page.evaluate(message=>chrome.runtime.sendMessage(message),{action,payload,...extra});
        const save=async row=>{
            const r=await send('business_found',{timestamp:Date.now(),emailScraped:false,...row});
            assert(['saved','duplicate'].includes(r.status),r.status);
            return r.status;
        };
        const csv=async prefix=>{
            for(let i=0;i<80;i++){
                const path=(await readdir(dir)).find(f=>f.startsWith(prefix)&&f.endsWith('.csv'));
                if(path)return parseCsv(await readFile(join(dir,path),'utf8'));
                await wait(100);
            }
            throw Error('missing CSV');
        };
        const rows=()=>page.evaluate(async()=>{
            const name='AppDataStore_'+(await chrome.storage.local.get('dbId')).dbId;
            if(!(await indexedDB.databases()).some(x=>x.name===name)) throw Error('missing DB');
            return new Promise((ok,no)=>{
                const req=indexedDB.open(name);req.onerror=()=>no(req.error);
                req.onsuccess=()=>{const db=req.result;
                    const all=db.transaction('businesses').objectStore('businesses').getAll();
                    all.onsuccess=()=>ok(all.result);all.onerror=()=>no(all.error);db.close()};
            });
        });
        const hero=n=>page.waitForFunction(n=>document.querySelector('#heroNumber').textContent.trim()===String(n),{},n);
        await fn({browser,page,sw,url,dialogs,click,read,send,save,csv,rows,hero});
    }finally{try{await browser?.close()}finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}}
}

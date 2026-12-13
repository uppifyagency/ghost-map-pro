import {fixture, log} from '../../bug-hunt/round2/chrome.mjs';
import assert from 'node:assert/strict';
await fixture('P21 native stale reply',async({page,browser,sw,url,send})=>{
    const worker=await sw.worker();
    await worker.evaluate(()=>globalThis.fetch=async()=>{throw new Error('offline')});
    const open=async tab=>{
        await tab.bringToFront();
        await tab.evaluate(async()=>{
            const {id:windowId}=await chrome.windows.getCurrent();
            const btn=document.createElement('button');btn.id='fixture';btn.style.cssText='position:fixed;left:2px;top:2px;width:50px;height:50px;z-index:2147483647';
            btn.onclick=()=>chrome.sidePanel.open({windowId});document.body.append(btn);
        });
        const before=browser.targets();
        await tab.click('#fixture');
        const panel=await (await browser.waitForTarget(t=>!before.includes(t)&&t.url()===url,{timeout:8000})).asPage();
        panel.setDefaultTimeout(6000);await panel.waitForSelector('#settingsBtn');
        await panel.$eval('#settingsBtn',b=>b.click());await panel.waitForSelector('#settingMaxConcurrent',{visible:true});
        return panel;
    };
    const first=await open(page);
    const before=browser.targets();
    await page.evaluate(url=>chrome.windows.create({url}),url);
    const second=await open(await (await browser.waitForTarget(t=>!before.includes(t)&&t.url()===url,{timeout:8000})).asPage());
    const setMax=async(p,x)=>p.evaluate(x=>{
        document.querySelector('#settingMaxConcurrent').value=String(x);
        document.querySelector('#saveSettingsBtn').click();
    },x);
    const close=async p=>p.waitForFunction(()=>getComputedStyle(document.querySelector('#settingsModal')).display==='none',{polling:50});
    const observe=async label=>{const values={active:(await send('get_autoscaler_stats')).autoscaler.desiredConcurrency,stored:await page.evaluate(async()=>(await chrome.storage.local.get('ghostMapSettings')).ghostMapSettings?.maxConcurrent),
      first:await first.$eval('#toastContainer',e=>e.innerText),second:await second.$eval('#toastContainer',e=>e.innerText)};
      log(label,values);
      assert.equal(values.active,4);
      assert.equal(values.stored,4);
    };
    await first.evaluate(()=>{
        const original=chrome.runtime.sendMessage.bind(chrome.runtime);
        chrome.runtime.sendMessage=async(msg,...args)=>{
            const reply=await original(msg,...args);
            if(msg.action==='update_settings') await new Promise(r=>globalThis.release=r);
            return reply;
        };
    });
    await setMax(first,1);
    await first.waitForFunction(()=>!!globalThis.release,{polling:50});
    await setMax(second,4); await close(second);
    await observe('second saved');
    await first.evaluate(()=>globalThis.release());await close(first);
    await observe('both saved');
    await first.$eval('#settingsBtn',b=>b.click());await first.waitForSelector('#settingMaxConcurrent',{visible:true});
    log('reopened',{display:await first.$eval('#settingMaxConcurrent',e=>e.value)});
    assert.equal(await first.$eval('#settingMaxConcurrent',e=>e.value),'4');
    await worker.evaluate(()=>{
      const old=chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set=async record=>{if(record.ghostMapSettings)throw Error('fake storage fault');return old(record)};
      globalThis.release=null;
    });
    await setMax(first,2);await new Promise(r=>setTimeout(r,200));await first.evaluate(()=>globalThis.release?.());await new Promise(r=>setTimeout(r,200));
    await observe('failed storage');
});

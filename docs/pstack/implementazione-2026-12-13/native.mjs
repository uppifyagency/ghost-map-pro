import {openNative} from './open-native.mjs';
import { fixture, log } from '../../bug-hunt/round2/chrome.mjs';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
await fixture('side panel',async ({page,browser,url})=>{
  const panel=await openNative(page,browser,url);
  const click=selector=>panel.$eval(selector,el=>el.click());
  const text=selector=>panel.$eval(selector,el=>el.textContent.trim());
  const hero=n=>panel.waitForFunction(n=>document.querySelector('#heroNumber').textContent.trim()===String(n),{polling:100},n);
  const send=(action,payload)=>panel.evaluate(msg=>chrome.runtime.sendMessage(msg),{action,payload});
  const dialog=[];
  panel.on('dialog',async d=>{dialog.push(d.type());await d.accept()});
  await panel.evaluate(()=>{
    const input=document.querySelector('#importFileInput');
    const data=new DataTransfer();
    data.items.add(new File(['website\nwebsite-lab.example\ncurl.example\nplain.example\n'], 'fixture.csv',{type:'text/csv'}));
    input.files=data.files;
    input.dispatchEvent(new Event('change'));
  });
  await panel.waitForFunction(()=>document.querySelector('#importCountBadge').textContent.includes('URL'),{polling:100});
  const badge=await text('#importCountBadge');
  const expected=Number.parseInt(badge,10);
  assert.ok(expected>0);
  await click('#btnConfirmImport');
  await hero(expected);
  const stats=await send('get_stats');
  log('import',{badge,rows:stats.total,withWebsite:stats.withWebsite});
  await click('#settingsBtn');
  await panel.waitForSelector('#settingMaxConcurrent',{visible:true});
  await panel.$eval('#settingMaxConcurrent',el=>{el.value='2'});
  await click('#cancelSettingsBtn');
  await click('#settingsBtn');
  await panel.waitForSelector('#settingMaxConcurrent',{visible:true});
  const max=await panel.$eval('#settingMaxConcurrent',el=>el.value);
  log('cancel',{max});
  await click('#cancelSettingsBtn');
  await panel.evaluate(()=>{
    const send=chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage=async (m,...args)=>{
      const result=await send(m,...args);
      if(m.action==='factory_reset')globalThis.resetReply=result;
      return result;
    };
  });
  await click('#globalResetBtn');
  await panel.waitForFunction(()=>document.querySelector('#toastContainer').innerText.toLowerCase().includes('reset'),{polling:100});
  await panel.waitForFunction(()=>globalThis.resetReply,{polling:100});
  log('resetReply',{dialog,result:await panel.evaluate(()=>globalThis.resetReply),screen:await text('#heroNumber')});
  await wait(900);
  const settled=await text('#heroNumber');
  await panel.reload();
  await panel.waitForSelector('#startBtn');
  const after=(await send('get_stats')).total;
  log('reset',{dialogs:dialog,after,settled});
  assert.equal(after,0);
  if(!process.argv.includes('--observe')){
    assert.equal(settled,'0');
    assert.equal(stats.total,3);
    assert.equal(max,'5');
  }
});

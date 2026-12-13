import assert from 'node:assert/strict';
import { log } from '../../bug-hunt/round2/chrome.mjs';

export async function openNative(page, browser, url) {
  await page.evaluate(async () => {
    const {id:windowId} = await chrome.windows.getCurrent();
    const button=document.createElement('button');
    button.id='review-open';
    button.style.cssText='position:fixed;left:2px;top:2px;width:50px;height:50px;z-index:2147483647';
    button.onclick=()=>chrome.sidePanel.open({windowId}).then(()=>globalThis.opened=true).catch(e=>globalThis.opened=e.message);
    document.body.append(button);
  });
  await page.click('#review-open');
  await page.waitForFunction(()=>globalThis.opened);
  assert.equal(await page.evaluate(()=>globalThis.opened),true);
  const target=await browser.waitForTarget(t=>t!==page.target() && t.url()===url,{timeout:10000});
  const panel=await target.asPage();
  panel.setDefaultTimeout(11000);
  await panel.waitForSelector('#startBtn');
  const native=await panel.evaluate(async()=>({tab:(await chrome.tabs.getCurrent())?.id??null,
      panels:(await chrome.runtime.getContexts({contextTypes:['SIDE_PANEL']})).length}));
  assert.deepEqual(native,{tab:null,panels:1});
  log('native',native);
  return panel;
}

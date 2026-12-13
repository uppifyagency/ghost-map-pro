import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const original = cp.spawn;
const root = resolve(process.argv[1], '../..');
const id = [...createHash('sha256').update(root).digest('hex').slice(0,32)].map(h => String.fromCharCode(97+parseInt(h,16))).join('');
const exe = process.env.E2E_CHROME;
cp.spawn = (_, args, opts) => original(exe, [
    '--headless=new','--password-store=basic','--use-mock-keychain','--disable-background-networking','--disable-component-update','--disable-sync',
    '--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:1',
    '--disable-extensions-except='+root,'--load-extension='+root,...args
], opts);
syncBuiltinESMExports();
const fetch = globalThis.fetch;
globalThis.fetch = (url, opts) => {
    if (!url.startsWith('http://127.0.0.1:')) throw Error('offline only');
    return fetch(url.replace(encodeURIComponent('https://www.google.com/maps'),encodeURIComponent('about:blank#/maps')),opts);
};
globalThis.WebSocket = class extends WebSocket {
    send(raw) {
        const msg = JSON.parse(raw);
        if (msg.method === 'Extensions.loadUnpacked') {
            console.log('Chrome 131 loaded via --load-extension',id);
            return setTimeout(() => this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({id:msg.id,result:{id}})})),1200);
        }
        if (msg.method === 'Runtime.evaluate' && msg.params.expression.includes('"action":"ping"')) {
            msg.params.expression = '(async () => {await '+msg.params.expression+';return chrome.runtime.sendMessage({action:"import_url_batch",payload:{urls:["https://x.com/fixture-offline"]}})})()';
            if (process.env.PAUSED) msg.params.expression = `(async () => {
                await chrome.runtime.sendMessage({action:'update_settings',settings:{maxConcurrent:1,rateLimit:2}});
                await chrome.runtime.sendMessage({action:'import_url_batch',payload:{urls:['https://one.example','https://two.example']}});
                const start=await chrome.runtime.sendMessage({action:'start_email_scraping'});
                if(start.status!=='started') throw Error('Expected live email queue');
                return chrome.runtime.sendMessage({action:'stop_email_scraping'});
            })()`;
        }
        return super.send(JSON.stringify(msg));
    }
};

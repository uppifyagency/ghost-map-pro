// Node >=22.15. Reload only the worker module, hold storage.session constant.
// Inject the database and Chrome APIs. Never launch a browser or touch a site.
import {registerHooks} from "node:module";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import assert from "node:assert/strict";
setTimeout(()=>{ console.error("Replay timeout"); process.exit(2) },10000).unref();
const moduleUrl = pathToFileURL(resolve("background/website-extractor.js")).href;
const stub = "data:text/javascript," + encodeURIComponent(
  'export async function getBusinessesWithoutWebsite(){return [{title:"fixture",googleMapsUrl:"https://fixture.invalid/place"}]} export function updateBusinessMerge(){throw Error("unexpected merge")}');
registerHooks({
  resolve(spec,ctx,next) {
    if(ctx.parentURL?.startsWith(moduleUrl) && spec==="../lib/db.js") return {url:stub,shortCircuit:true};
    return next(spec,ctx);
  }
});
const key="website_extraction.state", data={}, popups=[];
const session = {
  async set(obj){ Object.assign(data,structuredClone(obj)) },
  async get(k){ return {[k]:structuredClone(data[k])} },
  async remove(k){ delete data[k] }
};
globalThis.chrome = {
  storage:{ session, local:session },
  runtime:{id:"test",getManifest:()=>({version:"test"}),sendMessage:async()=>{}},
  windows:{async create({url}) { popups.push(url); return new Promise(()=>{}) }}
};
async function until(fn){
  for(let i=0;i<200;i++){ if(fn()) return; await wait(5) }
  throw Error("timeout");
}
const initial = await import(moduleUrl+"?initial");
await wait(0);
// Pause while the first asynchronous read is outstanding. Discard its continuation.
void initial.extractMissingWebsites({getBusinessesWithoutWebsite:()=>new Promise(()=>{})});
await until(()=>data[key]?.isRunning);
await initial.pauseWebsiteExtraction();
assert.equal(data[key].isPaused,true);
console.log("1. Pause",JSON.stringify(data[key]));
assert.equal(popups.length,0);
console.log("2. Evict (new worker module, same session)");
await import(moduleUrl+"?afterEviction");
await until(()=>popups.length>0);
console.log("3. Wake",JSON.stringify(data[key]));
assert.equal(data[key].isPaused,false);
console.log("4. Popup",JSON.stringify(popups));
assert.deepEqual(popups,["https://fixture.invalid/place"]);
process.exit(0);

// Node 22. Read product handlers verbatim and inject only their dependencies.
import assert from "node:assert/strict";
setTimeout(()=>{ console.error("Replay timeout"); process.exit(2) },10000).unref();
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
const root = process.cwd();
const stopFirst = process.argv.includes('--stop-first');
const failNow = Promise.withResolvers();
const storage = {}, gate = Promise.withResolvers(), storing = Promise.withResolvers();
const area = {
  async get(k) { return { [k]: structuredClone(storage[k]) }; },
  async set(obj) {
    if (Object.values(obj["ghost_map_job_queue.active_jobs"]?.entries || {}).some(j=>j.retries===1)) {
      storing.resolve();
      await gate.promise;
    }
    Object.assign(storage,structuredClone(obj));
  },
  async remove(k) { delete storage[k] }
};
globalThis.chrome = {
  storage:{ session:area, local:area },
  runtime:{ id:"test", getManifest:()=>({version:"test"}), sendMessage:async()=>{} },
  alarms:{ create(){},clear(){},onAlarm:{addListener(){}} }
};
function handler(file,name,env) {
  const src = readFileSync(resolve(root,file),"utf8");
  const start = src.indexOf("function "+name+"(");
  const end = src.indexOf("\n}",start);
  assert.ok(start>=0 && end>start);
  return Function(...Object.keys(env),"return "+src.slice(start,end+2))(...Object.values(env));
}
async function until(fn){
  for(let i=0;i<500;i++){ if(fn()) return; await wait(5) }
  throw Error("timeout");
}
const noop = ()=>{}, events=[], toasts=[];
const ui = handler("ui/sidepanel.js","handleBackgroundMessage",{
  state:{},elements:{},updateEmailExtractionUI:noop,stopLiveStatsPolling:noop,
  updateEmailProgress:noop,loadStats:noop,showToast:(message,type)=>toasts.push({message,type})
});
const {JobQueue} = await import(pathToFileURL(resolve(root,"background/jobQueue.js")));
const q = new JobQueue({testMode:true});
const deps = {jobQueue:q,logger:{info:noop},stopKeepAlive:noop,_stopPhase2Heartbeat:noop,
  broadcastMessage(msg){ events.push(msg); ui(msg,{},noop) }};
const bg = "background/index.js";
handler(bg,"setupQueueCallbacks",deps)();
const stop = handler(bg,"stopEmailScraping",deps);
q.registerJobType("email_scrape",()=>async()=>{
  console.log("1. Dispatch");
  if(stopFirst) await failNow.promise;
  throw Object.assign(new Error("transient"),{retryAfterMs:500});
});
try {
  q.addTypedJob("email_scrape",{canonicalUrl:"fixture"},{maxRetries:1});
  await until(()=>q.activeJobs.size===1);
  if(!stopFirst) {
    await storing.promise;
    console.log("2. Fail / storage pending");
  }
  assert.equal(stop().status,"paused");
  console.log(stopFirst?"2. Pause":"3. Pause");
  await until(()=>!q.isProcessing);
  console.log(stopFirst?"3. LoopExit":"4. LoopExit");
  if(stopFirst) {
    failNow.resolve();
    await storing.promise;
    console.log("4. Fail / storage pending");
  }
  gate.resolve();
  await until(()=>!q.activeJobs.size);
  assert.equal(events[0]?.action,"email_scraping_finished");
  const {pending,active,backoff,isPaused}=events[0].payload.stats;
  console.log("5. Arm",JSON.stringify({pending,active,backoff,isPaused,toasts}));
  assert.deepEqual([pending,active,backoff,isPaused],[0,0,1,true]);
  assert.equal(toasts[0]?.type,"success");
  await until(()=>q.queue.length===1);
  console.log("After timer, pending =",q.queue.length);
} finally {
  gate.resolve();
  await q.stop();
  q.clear();
}
process.exit(0); // Standalone fixture process owns the module-level monitors.

import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
const emit=(event,data)=>process.stdout.write(JSON.stringify({event,...data})+'\n');
const noop=()=>{},logger={debug:noop,info:noop,warn:noop,error:noop};
Object.assign(console,logger,{log:noop});
const area=()=>{
  const data={};
  return {async set(obj){Object.assign(data,structuredClone(obj))},async get(k){return {[k]:structuredClone(data[k])}},async remove(k){delete data[k]}};
};
globalThis.chrome={storage:{local:area(),session:area()},runtime:{id:'fixture',getManifest:()=>({version:'test'}),sendMessage:async()=>{}},alarms:{create:noop,clear:noop,onAlarm:{addListener:noop}}};
globalThis.fetch=()=>{throw Error('offline')};
const {JobQueue}=await import('../../background/jobQueue.js');
const src=readFileSync('background/index.js','utf8');
const cut=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j)};
const key='import://one.example/1';
const register=cut("jobQueue.registerJobType('email_scrape'",'// Census');
const boot=cut('const _restoredJobCount = await jobQueue.initialize(', "logger.info('JobQueue persistence enabled')");
const stop=cut('function stopEmailScraping()', '/**');
const clear=cut('async function clearAllData()', '/**');
async function replay(mode){
  chrome.storage.local=area();chrome.storage.session=area();
  const calls=[],alarms=[];
  let row={googleMapsUrl:key,website:'https://one.example',emailScraped:false};
  const create=()=>{
    const jobQueue=new JobQueue({testMode:true});
    const env={jobQueue,logger,stopKeepAlive:noop,_stopPhase2Heartbeat:noop,startKeepAlive:x=>alarms.push(x),
      getBusiness:async k=>k===key?row:null,clearAllBusinesses:async()=>{row=null},
      scrapeEmailForBusiness:async b=>{calls.push(b.website);return null}};
    const handlers=Function(...Object.keys(env),register+'\n'+stop+'\n'+clear+
      '\nreturn {stopEmailScraping,clearAllData,boot:async()=>{'+boot+';return _restoredJobCount}}')(...Object.values(env));
    return {q:jobQueue,...handlers};
  };
  const old=create();
  old.q.addTypedJob('email_scrape',{canonicalUrl:key});
  assert.equal(old.stopEmailScraping().status,'paused');
  await wait(25);
  assert.equal(old.q.queue.length,1);
  assert.equal(await old.q.saveQueue(),1);
  const paused=old.q.getStatus().isPaused;
  let reply;
  if(mode!=='pause'){
    reply=(await old.clearAllData()).status;
    assert.equal(old.q.queue.length,0);
    if(mode==='reimport')row={googleMapsUrl:key,website:'https://one.example',emailScraped:false};
    if(mode==='resaved')await old.q.saveQueue();
  }
  assert.equal(calls.length,0);
  const next=create();
  const loaded=await next.boot();
  for(let i=0;i<200 && (next.q.isProcessing||next.q.activeJobs.size);i++)await wait(5);
  emit(mode,{paused,reply,beforeBoot:old.q.queue.length,row:!!row,loaded,afterBootPaused:next.q.isPaused,alarms,calls});
  assert.equal(loaded,mode==='resaved'?0:1);
  assert.equal(calls.length,['pause','reimport'].includes(mode)?1:0);
  next.q.stopAutoSave();
  await next.q.stop();
}
for(const mode of ['pause','clear','reimport','resaved'])await replay(mode);
process.exit(0);

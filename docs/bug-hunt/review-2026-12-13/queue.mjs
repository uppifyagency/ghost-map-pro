import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const load = name => import(pathToFileURL(resolve(name)));
const fill = {async get(){return {}},async set(){},async remove(){}};
globalThis.chrome = {storage:{session:fill,local:fill},runtime:{sendMessage:async()=>{},getManifest:()=>({version:'test'}),id:'test'}, alarms:{onAlarm:{addListener(){}},create(){},clear(){}}};
const {JobQueue} = await load('background/jobQueue.js');
const {decideStartAction}=await load('background/emailStartDecision.js');
const {buildInvalidUrlSkipUpdate}=await load('lib/businessUpdates.js');
const extract=(name,file='index.js')=>readFileSync('background/'+file,'utf8').match(new RegExp('(?:async )?function '+name+'\\([\\s\\S]*?\\n}'))[0];
const noop=()=>{}, logger={debug:noop,info:noop,warn:noop,error:noop};
const until=async fn=>{for(let i=0;i<500;i++){if(fn())return;await wait(5)}throw Error('timeout')};
const queue=new JobQueue({testMode:true});
const events=[],targets=[],ran=[],skipped=[];
const pausePoint=Promise.withResolvers(),running=Promise.withResolvers(),release=Promise.withResolvers();
const env={jobQueue:queue,logger,decideStartAction,buildInvalidUrlSkipUpdate,
getBusinessesForEmailScraping:async()=>targets,getCanonicalDbKey:k=>k,setupOffscreenDocument:noop,
startKeepAlive:noop,stopKeepAlive:noop,_startPhase2Heartbeat:noop,_stopPhase2Heartbeat:noop,
_schedulePersistEmailProgress:noop,_currentBusinessNamesDisplay:()=>'',performanceMonitor:{recordJob:noop,recordError:noop},
getStatistics:()=>({recordRetrySuccess:noop}),broadcastMessage:m=>events.push(m),
yieldToMainThread:()=>pausePoint.promise, updateBusinessMerge:async key=>{await release.promise;skipped.push(key);return key}};
const funcs=['setupQueueCallbacks','startEmailScraping','stopEmailScraping','addJobsInBatches','addEmailJob'];
const api=Function(...Object.keys(env),`
let _emailStartInFlight=false,totalEmailJobs=0,completedEmailJobs=0,foundEmailCount=0,failedEmailJobs=0,currentBusinessName;
${extract('isValidScrapableUrl','email-scraper-v2.js')}
${funcs.map(n=>extract(n)).join('\n')}
setupQueueCallbacks();return {startEmailScraping,stopEmailScraping};`)(...Object.values(env));
const finish=()=>events.filter(m=>m.action==='email_scraping_finished').map(({payload:p})=>({total:p.total,processed:p.processed,found:p.found,failed:p.failed}));
queue.maxConcurrent=1;
queue.registerJobType('email_scrape',({canonicalUrl})=>async()=>{if(canonicalUrl==='row0')await running.promise;ran.push(canonicalUrl);return {emails:[]}});
for(let i=0;i<11;i++)targets.push({googleMapsUrl:'row'+i,website:'https://site'+i+'.example'});
await api.startEmailScraping();await until(()=>queue.activeJobs.size===1);
api.stopEmailScraping();pausePoint.resolve();running.resolve();await until(()=>!queue.isProcessing && !queue.activeJobs.size);
await queue.resume();await until(()=>ran.length===10&&!queue.isProcessing);
console.log('RESULT stop after enqueueing 10',JSON.stringify({input:11,ran,finish:finish(),pending:queue.getStatus().pending}));
events.length=0;targets.splice(0,11,{googleMapsUrl:'ok',website:'https://ok.example'},{googleMapsUrl:'skip',website:'https://x.com'});
await api.startEmailScraping();await until(()=>ran.length>10&&!queue.isProcessing);
console.log('RESULT mixed before skip commit',JSON.stringify({input:2,ran:ran.slice(10),skipped,finish:finish(),queue:queue.getStatus().pending}));
release.resolve();await until(()=>skipped.length===1);
console.log('RESULT mixed after skip commit',JSON.stringify({skipped,finish:finish()}));
// Simulate a browser restart: storage.local survives, storage.session does not.
const disk={};
chrome.storage.local={get:async k=>({[k]:disk[k]}), set:async o=>Object.assign(disk,structuredClone(o)), remove:async k=>delete disk[k]};
const old=new JobQueue({testMode:true});
old.registerJobType('email_scrape',()=>async()=>({emails:[]}));
old.pause();
old.addTypedJob('email_scrape',{canonicalUrl:'remaining',url:'https://remaining.example'});
const saved=await old.saveQueue();
const fresh=new JobQueue({testMode:true});
fresh.registerJobType('email_scrape',()=>async()=>({emails:['info@remaining.example']}));
const loaded=await fresh.loadQueue();
events.length=0;
Function(...Object.keys(env),`
let _emailProgressRestored=false, totalEmailJobs=0, completedEmailJobs=0, foundEmailCount=0, failedEmailJobs=0;
const _emailProgressState={get:async()=>({total:0,completed:0})};
${extract('_restoreEmailProgressOnce')}
${extract('setupQueueCallbacks')}
setupQueueCallbacks(); return _restoreEmailProgressOnce();`)(...Object.values({...env,jobQueue:fresh}));
await wait(5);
fresh.start();await until(()=>!fresh.isProcessing);
console.log('RESULT restart',JSON.stringify({saved,loaded,finish:finish(),succeeded:fresh.stats.succeeded}));
process.exit();

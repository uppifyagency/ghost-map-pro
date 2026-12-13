import {readFileSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
const emit=(event,values)=>process.stdout.write(JSON.stringify({event,...values})+'\n');
const noop=()=>{}, logger={debug:noop,info:noop,warn:noop,error:noop};
Object.assign(console,logger,{log:noop});
const area=()=>{
    const mem={};
    return {async set(v){Object.assign(mem,structuredClone(v))},async get(k){return {[k]:structuredClone(mem[k])}},async remove(k){delete mem[k]}};
};
globalThis.chrome={storage:{local:area(),session:area()},runtime:{id:'fixture',getManifest:()=>({version:'test'}),sendMessage:async()=>{}},alarms:{create:noop,clear:noop,onAlarm:{addListener:noop}}};
globalThis.fetch=()=>{throw Error('offline')};
const {JobQueue}=await import('../../../background/jobQueue.js');
const {getAutoScaler,configureAutoScaler,resetAutoScalerForTest}=await import('../../../lib/AutoScaler.js');
const {CONFIG}=await import('../../../lib/config.js');
const src=readFileSync('background/index.js','utf8');
const cut=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j)};
const make=(env,code)=>Function(...Object.keys(env),code)(...Object.values(env));
const settings=cut('const SETTINGS_LIMITS =','async function loadSettings');
const apply=cut("case 'update_settings':","case 'clear_data':");
function configure(q,values){
    const env={message:{settings:values},jobQueue:q,logger,CONFIG,getAutoScaler};
    const result=make(env,settings+"\nswitch('update_settings'){"+apply+"}");
    assert.equal(result.status,'updated');
}
async function until(test,ms=20000){
    const end=Date.now()+ms;
    while(!test()){if(Date.now()>end)throw Error('timeout');await wait(20)}
}
function fresh(){
    resetAutoScalerForTest();
    const q=new JobQueue();
    configureAutoScaler({minConcurrency:1,maxConcurrency:5,desiredConcurrency:3,successRateThresholdUp:0.85,successRateThresholdDown:0.6});
    assert.equal(q.autoScaler,getAutoScaler());
    return q;
}
async function natural(){
    const q=fresh(),events=[],releases=[];
    const setup=cut('function setupQueueCallbacks()', '/**\n * Listen for installation');
    const heartbeat=cut('let _phase2HeartbeatId =','/**\n * Broadcast message to all extension contexts');
    const host=make({jobQueue:q,logger,stopKeepAlive:k=>releases.push(k),broadcastMessage:m=>events.push(m),
        performanceMonitor:{recordJob:noop,recordError:noop},getStatistics:()=>({recordRetrySuccess:noop}),
        _currentBusinessNamesDisplay:()=>'',_schedulePersistEmailProgress:noop},
        'let totalEmailJobs=1,completedEmailJobs=0;\n'+heartbeat+setup+
        '\nsetupQueueCallbacks();_startPhase2Heartbeat();return {stop:_stopPhase2Heartbeat,live:()=>_phase2HeartbeatId!==null}');
    q.registerJobType('email_scrape',()=>async()=>({duration:1}));
    q.addTypedJob('email_scrape',{canonicalUrl:'fixture'});
    await until(()=>q.stats.succeeded===1&&!q.isProcessing);
    const before=events.length;
    await wait(2150);
    const result={completed:q.stats.succeeded,active:q.activeJobs.size,pending:q.queue.length,backoff:q.getStatus().backoff,isProcessing:q.isProcessing,
        progress:events.filter(m=>m.action==='scraping_progress').map(m=>m.payload.current),
        finishEvents:events.filter(m=>m.action==='email_scraping_finished').length,
        releases,heartbeatLive:host.live(),afterIdle:events.slice(before).map(m=>m.action)};
    emit('natural',result);
    assert.deepEqual(result.progress,[1]);
    assert.equal(result.finishEvents,0);assert(result.afterIdle.includes('phase2_heartbeat'));
    host.stop();await q.shutdown();
}
async function concurrency(){
    const q=fresh();
    configure(q,{maxConcurrent:1,rateLimit:60});
    const initial=q.autoScaler.getConcurrency(),gate=Promise.withResolvers();
    let peak=0;
    q.registerJobType('fixture',({i})=>async()=>{
        peak=Math.max(peak,q.activeJobs.size);
        if(i>=5)await gate.promise;
    });
    for(let i=0;i<7;i++)q.addTypedJob('fixture',{i,canonicalUrl:'fixture-'+i});
    await until(()=>q.activeJobs.size===2 && peak===2);
    emit('maxConcurrent',{configured:q.maxConcurrent,initial,afterSuccesses:q.stats.succeeded,
        desired:q.autoScaler.getConcurrency(),ceiling:q.autoScaler.options.maxConcurrency,parallel:peak});
    assert.equal(initial,1);assert.equal(q.stats.succeeded,5);
    gate.resolve();await until(()=>!q.isProcessing);await q.shutdown();
}
async function rate(){
    const q=fresh(),ts=[];
    const defaultMean=q.meanDelayMs;
    configure(q,{rateLimit:2,maxConcurrent:1});
    q.registerJobType('fixture',()=>async()=>ts.push(Date.now()));
    for(let i=0;i<3;i++)q.addTypedJob('fixture',{canonicalUrl:'fixture-'+i});
    await until(()=>ts.length===3);
    emit('rate',{defaultMean,requestedPerMinute:2,configuredMeanMs:q.meanDelayMs,dispatchMs:ts.map(t=>t-ts[0])});
    assert.equal(q.meanDelayMs,30000);assert(ts[2]-ts[0]<20000);
    await q.shutdown();
}
const watchdog=setTimeout(()=>process.exit(2),50000);watchdog.unref();
try{await natural();await concurrency();await rate();process.exit(0)}
catch(err){process.stderr.write(err.stack+'\n');process.exit(1)}

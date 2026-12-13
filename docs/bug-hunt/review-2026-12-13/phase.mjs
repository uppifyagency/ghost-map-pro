import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const src = readFileSync('scripts/icp-area-run.mjs','utf8');
const read = name=>src.match(new RegExp('async function '+name+'\\([\\s\\S]*?\\n}'))[0];
const tmp = mkdtempSync(join(tmpdir(),'review-phase-'));
const {runPhases}=await import(pathToFileURL(resolve('scripts/icp-area-run.mjs')));
const original=globalThis.setTimeout;
const sendMessage=o=>JSON.stringify(o);
const oldPhase=Function('sendMessage','log','DRAIN_STALL_POLLS',read('runEmailScraping')+';return runEmailScraping')(sendMessage,()=>{},60);
let clock=0; Date.now=()=>clock;globalThis.setTimeout=(cb,ms)=>{clock+=ms;cb()};
const calls=[];let mode;
const cdp={async eval(expr){
if(expr.includes('get_area_search_status'))return {st:{isRunning:false,reason:'completed',stats:{cellsNotSearched:2}},turbo:{completedSearches:5,totalSearches:5}};
const {action}=JSON.parse(expr.startsWith('{')?expr:expr.slice(expr.indexOf('(')+1,-1));
calls.push(action);
switch(action){
case 'get_queue_status':return mode==='circuit' && clock<62000? {pending:2,active:0,backoff:0,isPaused:true,circuitOpen:true}:{pending:0,active:0,isPaused:false};
case 'get_stats':return {pending:mode==='circuit'&&clock<62000?2:0};
case 'start_area_search':return {status:'started'};
case 'extract_missing_websites':return {status:'error',error:'cannot write'};
case 'get_website_extraction_status':return {isRunning:false,isPaused:false};
case 'export_data':return {status:'success',csv:'TEST\n',count:1};
default:throw Error(action);
}
}};
try{
mode='circuit';await oldPhase(cdp,5);console.log('RESULT reference cooldown',clock,calls.filter(x=>x==='get_queue_status').length);
if(runPhases)for(mode of ['circuit','missing-cells','website-refusal']){
clock=0;calls.length=0;process.exitCode=0;
await runPhases({skipSourcing:mode!=='missing-cells',maxMinutes:5,websiteMinutes:5,scrapeMinutes:5,scrapeSites:mode==='circuit',extractWebsites:mode==='website-refusal',out:join(tmp,'out.csv')},cdp,{attach:async()=>{}},{});
console.log('RESULT',mode,clock,process.exitCode,calls);process.exitCode=0;
}
}finally{globalThis.setTimeout=original;rmSync(tmp,{recursive:true,force:true})}

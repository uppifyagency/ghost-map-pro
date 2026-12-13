import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'icp-hunt-'));
const read=p=>readFileSync(p,'utf8');
const put=(name,data)=>writeFileSync(join(dir,name),data);
try{
  // The actual campaign executable and matrix run in scratch. The area driver
  // keeps the production polling, export and exit paths, without Chrome setup.
  for(const name of ['icp-campaign-run.mjs','icp-province-matrix.mjs'])put(name,read('scripts/'+name));
  const src=read('scripts/icp-area-run.mjs');
  const cut=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j)};
  const driver=[
    "import {writeFileSync} from 'node:fs'; import path from 'node:path'; import {pathToFileURL} from 'node:url'; const REPO=process.cwd();",
    cut('function parseArgs(argv)','function unpackedExtensionId'),
    cut('const sendMessage =','const PROGRESS_EXPR'),
    cut('const DRAIN_STALL_POLLS','async function main()'),
    `const log=(...args)=>console.log(...args);
    async function main(){
      const cfg=parseArgs(process.argv.slice(2)),profile=cfg.profile,chromeExited=false;
      const chrome={kill(){}},browser={close(){}},swLog={lines:0,close(){},async attach(){}};
      const PROGRESS_EXPR='progress';
      let now=0;
      Date.now=()=>now;
      const setTimeout=fn=>{now+=61000;fn()};
      const cdp={close(){},async eval(expr){
        if(expr===PROGRESS_EXPR)return {st:{isRunning:true},turbo:{completedSearches:1,totalSearches:2}};
        const {action}=JSON.parse(expr.slice(expr.indexOf('(')+1,-1));
        if(action==='start_area_search')return {status:'started'};
        if(action==='stop_area_search')return {status:'stopped'};
        if(action==='get_queue_status')return {pending:0,active:0};
        if(action==='get_stats')return {total:1,pending:1};
        if(action==='start_email_scraping')return {status:'circuit_open'};
        if(action==='export_data')return {status:'success',csv:'Title,Website\\nFixture,https://one.example\\n',count:1};
        throw Error(action);
      }};`,
    cut('    if (cfg.skipSourcing) {','export { parseArgs')
  ].join('\n');
  assert(!/\bspawn\(|\bfetch\(|new WebSocket/.test(driver));
  put('icp-area-run.mjs',driver);
  const args=['icp-campaign-run.mjs','--profile',dir,'--out',join(dir,'end.csv'),'--only','Rimini','--tier','T1','--keywordsPerRun','9','--maxMinutes','1'];
  const run=extra=>{
    const p=spawnSync(process.execPath,[...args,...extra],{cwd:dir,encoding:'utf8',timeout:10000});
    assert.equal(p.status,0,p.stderr);
    return p.stdout.replaceAll(dir,'<scratch>').split('\n').filter(l=>/work units|progress |cap reached|csv written|queue not started|phase2 stats|done in|campaign export written/.test(l));
  };
  const events=run([]);
  const state=JSON.parse(read(join(dir,'campaign-state.json')));
  const retry=run(['--dryRun','1']);
  console.log(JSON.stringify({exit:0,events,done:state.done.length,unitExit:Object.values(state.provinces)[0]?.exitCode,finalExit:state.finalExport.exitCode,retry}));
  assert(events.some(l=>l.includes('PARTIAL')));
  assert(events.some(l=>l.includes('circuit_open')));
  assert(events.some(l=>l.includes('(complete)')));
  assert.equal(state.done.length,1);
  assert(retry.some(l=>l.includes('0 to run of 1')));
}finally{rmSync(dir,{recursive:true,force:true})}

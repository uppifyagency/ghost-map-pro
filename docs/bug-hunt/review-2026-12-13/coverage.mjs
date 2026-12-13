import {mkdtempSync,readFileSync,writeFileSync,copyFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const cwd=mkdtempSync(join(tmpdir(),'review-coverage-'));
try{
for(const f of ['icp-campaign-run.mjs','icp-province-matrix.mjs'])copyFileSync('scripts/'+f,join(cwd,f));
const child=async()=>{
  const {pathToFileURL}=await import('node:url');
  const load=f=>import(pathToFileURL(process.env.CHECK_ROOT+'/'+f));
  const {runPhases,parseArgs}=await load('scripts/icp-area-run.mjs');
  const cfg=parseArgs(process.argv.slice(2));
  const store={};
  const storage={get:async k=>({[k]:store[k]}),set:async o=>Object.assign(store,structuredClone(o)),remove:async k=>delete store[k]};
  let attempts=0,end;
  globalThis.fetch=async()=>{throw Error('offline')};
  globalThis.chrome={storage:{local:storage,session:storage},runtime:{sendMessage:async m=>{if(m.action==='area_search_complete')end=m.payload;}},windows:{create:async()=>{attempts++;throw Error('synthetic popup failure')}}};
  const db=(await load('lib/db.js')).default;
  db.countBusinesses=async()=>0;db.getAllBusinesses=async()=>[];
  const area=await load('background/area-search.js');
  const finished=Promise.withResolvers();area.setOnRunFinished(finished.resolve);
  const cdp={async eval(expr){
    if(expr.includes('get_area_search_status')){
        await finished.promise;
        const st=area.getTurboStatus();
        console.log('RESULT COVERAGE',JSON.stringify({attempts,reason:end?.reason,missed:end?.stats?.cellsNotSearched,poll:st}));
        return {st,turbo:store['area_search.turbo_state']};
    }
    const {action,payload}=JSON.parse(expr.slice(expr.indexOf('(')+1,-1));
    if(action==='start_area_search')return area.startTurboV3({...payload,city:'Modena',radiusKm:5,spacingKm:8,parallelTabs:1,keywords:['fixture']});
    if(action==='get_queue_status')return {pending:0,active:0};
    if(action==='get_stats')return {pending:0,total:0};
    if(action==='export_data')return {status:'success',csv:'Title\n',count:0};
    throw Error(action);
  }};
  await runPhases(cfg,cdp,{attach:async()=>{}},{});
  process.exit(process.exitCode??0);
};
writeFileSync(join(cwd,'icp-area-run.mjs'),'await ('+child.toString()+')();');
const args=['icp-campaign-run.mjs','--profile',cwd,'--out','out.csv','--only','Rimini','--tier','T1','--keywordsPerRun','9'];
for(const extra of [[],['--dryRun','1']]){
 const result=spawnSync(process.execPath,[...args,...extra],{cwd,encoding:'utf8',env:{...process.env,CHECK_ROOT:resolve('.')},timeout:25000});
 console.log(result.stdout,result.stderr);console.log('RESULT CAMPAIGN',result.status,readFileSync(join(cwd,'campaign-state.json'),'utf8'));
}
}finally{rmSync(cwd,{recursive:true,force:true})}

import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {parseCsv,toCsv} from '../../scripts/icp-geo-enrich.mjs';
const dir=mkdtempSync(join(tmpdir(),'icp-data-'));
const read=name=>readFileSync(join(dir,name),'utf8');
const put=(name,data)=>writeFileSync(join(dir,name),data);
const log=(event,data)=>console.log(JSON.stringify({event,...data}));
const records=file=>{
  const {header,rows}=parseCsv(read(file));
  return rows.map(row=>Object.fromEntries(header.map((h,i)=>[h,row[i]])));
};
const run=(name,args,exit=0)=>{
  const p=spawnSync(process.execPath,['--import',join(dir,'offline.mjs'),resolve('scripts/icp-'+name+'.mjs'),...args],{cwd:dir,encoding:'utf8',timeout:10000});
  assert.equal(p.status,exit,p.stderr);
  return p.stdout;
};
try{
  put('offline.mjs',`
    globalThis.fetch=async input=>{
      const u=new URL(input);
      if(u.hostname==='busy.example')return new Response('busy',{status:429});
      if(u.hostname==='deny.example')return new Response('denied',{status:403});
      if(u.hostname==='retry.example')return new Response('busy',{status:503});
      if(u.hostname==='blocked.example')return new Response('Just a moment...');
      if(u.hostname==='one.example')return new Response("fbq('init') Richiedi un preventivo "+'x'.repeat(3000));
      if(u.pathname.endsWith('/00000000000'))return Response.json({userError:'INVALID',isValid:false});
      const a=[];a[6]=[];a[6][166]='Fixture BO';a[6][9]=[0,0,44,11];
      return Response.json(a);
    };
  `);
  const head=['Title','Website','Partita IVA','Google Maps URL','Comune','Address','Postcode','Province'];
  const row=['One','https://one.example','00000000000','https://fixture.invalid/?cid=0x1%3A0x2','','Via Prova 1','40024','BO'];
  put('one.csv',toCsv([...head,'Latitude'],[[...row.map((v,i)=>i===4?'Fixture':v),'']]));
  const args=['--in','one.csv','--delayMs','0','--cache','cache','--out','result.csv'];
  for(const [name,col] of [['site-signals','Page Class'],['geo-enrich','Latitude'],['vies-identity','VIES Verdict']]){
    put('cache','{"torn":');
    run(name,args);
    const first=records('result.csv')[0][col];
    const valid=read('cache').trim().split('\n').filter(l=>{try{JSON.parse(l);return true}catch{return false}}).length;
    const second=run(name,args);
    const count=second.match(/(?:to fetch|to check)\s+(\d+)/)?.[1];
    const third=run(name,args);
    const clean=third.match(/(?:to fetch|to check)\s+(\d+)/)?.[1];
    log('torn-'+name,{exit:0,first,validAfterFirst:valid,nextFetch:count,afterRepairByRepeat:clean});
    assert(first);assert.deepEqual([valid,count,clean],[0,'1','0']);
  }
  const score=()=>{run('cert-funnel',['--in','one.csv','--sites','sites','--vies','vies','--out','rank.csv']);
    const r=records('rank.csv')[0];run('mail-list',['--in','rank.csv','--out','letters.csv']);
    return {stage:r.Stage,identity:r['Identity Verdict'],tier:r.Tier,letters:records('letters.csv').length}};
  run('site-signals',[...args,'--cache','sites']);
  put('vies','{"torn":');
  run('vies-identity',[...args,'--cache','vies']);
  const producer=records('result.csv')[0]['VIES Verdict'];
  const lost=score();
  run('vies-identity',[...args,'--cache','vies']);
  const intact=score();
  log('identity-to-letters',{exit:0,producer,lost,intact});
  assert.deepEqual([producer,lost.letters,intact.letters],['reject_identity',1,0]);
  put('status.csv',toCsv(['Title','Website'],['busy','deny','retry','blocked'].map(n=>[n,'https://'+n+'.example'])));
  run('site-signals',['--in','status.csv','--delayMs','0','--out','signals.csv']);
  run('cert-funnel',['--in','status.csv','--out','rank.csv']);
  const ranking=records('rank.csv').map(r=>({name:r.Title,page:r['Page Class'],stage:r.Stage,tier:r.Tier,reason:r['Stage Reason']}));
  log('http-status',{exit:0,ranking});
  assert.equal(ranking.filter(r=>r.stage==='REJECTED').length,3);
  assert.equal(ranking.find(r=>r.name==='blocked').tier,'R');
  const addresses=[['A','Via Prova 1','Alpha'],['B','Piazza Prova 1','Alpha'],['C','Via Prova 1','Beta'],['D','via prova, 1','Alpha']];
  put('mail.csv',toCsv(['Title','Tier','Rank','Address','Comune','Postcode'],addresses.map(([n,s,c],i)=>[n,'B',i+1,s,c,'40024'])));
  for(const dedupe of ['1','0']){
    run('mail-list',['--in','mail.csv','--out','letters.csv','--dedupe',dedupe]);
    const kept=records('letters.csv').map(r=>r.Intestatario);
    log('mail-key',{exit:0,dedupe,kept});assert.equal(kept.length,dedupe==='1'?1:4);
  }
  const geo=['Place ID','Latitude','Longitude','Comune','Province','Postcode','Category Names'];
  const cols=['Google Maps URL',...geo,'Email'];
  const part=[row[3],'fixture','44','11','Alpha BO','BO','40024','demo',''];
  put('a.csv',toCsv(cols,[part,['https://fixture.invalid/?cid=0x3%3A0x4',...Array(8).fill('')]]));
  put('b.csv',toCsv(['Google Maps URL','Email'],[['https://fixture.invalid/!1s0x1:0x2','box@one.example']]));
  run('merge-exports',['--out','merged.csv','a.csv','b.csv']);
  run('region-filter',['--in','merged.csv','--out','region.csv']);
  const audit=(file,rc)=>JSON.parse(run('gate-audit',[file,'--min-geo','90','--json'],rc));
  const before=audit('merged.csv',1),after=audit('region.csv',0);
  log('geo-control',{merged:before.rows,mergedGate:before.gate.pass,mergedExit:1,filtered:after.rows,filteredGate:after.gate.pass,filteredExit:0,emailFilled:!!records('region.csv')[0].Email});
  assert.equal(records('region.csv')[0].Email,'box@one.example');
  // Same region, using the bare Excel empty-cell wrapper documented in isEmptyCell.
  put('blank.csv',toCsv(['Title','Province','Comune','Postcode','Country Code'],[['empty','','Alpha BO','40024','IT'],['guard','=""','Alpha BO','40024','IT']]));
  run('region-filter',['--in','blank.csv','--out','blank-out.csv']);
  const kept=records('blank-out.csv').map(r=>r.Title);
  const excluded=parseCsv(read('blank-out.csv.excluded.csv')).rows;
  log('region-empty',{exit:0,kept,excluded});assert.deepEqual(kept,['empty']);
}finally{rmSync(dir,{recursive:true,force:true})}

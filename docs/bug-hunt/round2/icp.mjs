import {mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {parseCsv,toCsv,parseCid} from '../../../scripts/icp-geo-enrich.mjs';
import {cidKey} from '../../../scripts/icp-merge-exports.mjs';
const dir=mkdtempSync(join(tmpdir(),'gmp-icp-second-'));
const read=name=>readFileSync(join(dir,name),'utf8');
const put=(name,data)=>writeFileSync(join(dir,name),data);
const write=(name,head,rows)=>put(name,toCsv(head,rows));
const log=(event,data)=>console.log(JSON.stringify({event,...data}));
const records=file=>{
    const {header,rows}=parseCsv(read(file));
    return rows.map(row=>Object.fromEntries(header.map((h,i)=>[h,row[i]])));
};
const run=(name,args,answer='none')=>{
    const p=spawnSync(process.execPath,['--import',join(dir,'offline.mjs'),resolve('scripts/icp-'+name+'.mjs'),...args],{cwd:dir,env:{...process.env,ANSWER:answer},encoding:'utf8',timeout:12000});
    assert.equal(p.status,0,p.stderr);
    return p.stdout;
};
try{
    put('offline.mjs',`
        import {appendFileSync} from 'node:fs';
        globalThis.fetch=async()=>{
            appendFileSync('calls','x');
            if(process.env.ANSWER==='down')return Response.json({userError:'MS_UNAVAILABLE',isValid:false});
            if(process.env.ANSWER==='invalid')return Response.json({userError:'INVALID',isValid:false});
            throw Error('unexpected fixture call');
        };`);
    put('calls','');
    const key='https://fixture.invalid/?cid=0x1%3A0x2';
    const bad=key+'xyz';
    const cols=['Title','Google Maps URL','Email','Comune'];
    write('a.csv',cols,[['Alpha',key,'','Local BO']]);
    write('b.csv',cols,[['Beta',bad,'box@beta.example','']]);
    const merge=run('merge-exports',['--out','merged.csv','a.csv','b.csv']);
    const merged=records('merged.csv');
    put('geo',JSON.stringify({cid:'0x1:0x2',ok:true,geo:{Comune:'Local BO'}})+'\n');
    run('geo-enrich',['--in','b.csv','--out','geo.csv','--cache','geo']);
    log('broken-cid',{exit:0,key:cidKey(key),badKey:cidKey(bad),geoKey:parseCid(bad),merged:merged.length,
        contestedTitle:/Title\s+1/.test(merge),name:merged[0].Title,mail:merged[0].Email,geoAssigned:records('geo.csv')[0].Comune});
    assert.equal(merged.length,1);assert.equal(merged[0].Email,'box@beta.example');assert.equal(records('geo.csv')[0].Comune,'Local BO');
    assert.equal(read('calls'),'');
    const filter=()=>run('region-filter',['--in','src.csv','--out','filtered.csv','--split-dir','split']);
    write('src.csv',['Title','Province'],[['A','BO'],['B','RN']]);filter();
    write('src.csv',['Title','Province'],[['A','BO'],['B','MI']]);filter();
    const inMain=records('filtered.csv').map(r=>r.Title);
    const removed=records('filtered.csv.excluded.csv').map(r=>r.Title);
    const files=readdirSync(join(dir,'split')).sort();
    const split=files.flatMap(f=>records('split/'+f).map(r=>r.Title));
    log('old-province',{exit:0,inMain,removed,files,split});assert.deepEqual(removed,['B']);assert.deepEqual(split,['A','B']);
    const input=['Title','Website','Partita IVA','Address','Comune','Province','Postcode'];
    const dummy='00000000000';
    write('one.csv',input,[['Demo','https://unit.example',dummy,'Via Esempio 1','Local','BO','40024']]);
    const site=signals=>put('sites',JSON.stringify({host:'unit.example',pageClass:'measured',signals})+'\n');
    const rank=cache=>{
        run('cert-funnel',['--in','one.csv','--sites','sites','--vies',cache,'--out','rank.csv']);
        run('mail-list',['--in','rank.csv','--out','mail.csv']);
        const r=records('rank.csv')[0];
        return {verdict:r['Identity Verdict'],form:r['Legal Form'],stage:r.Stage,score:r['Observed Score'],tier:r.Tier,letters:records('mail.csv').length};
    };
    site({pixel_meta:true,quote_cta:true});
    const attempt=(cache,answer)=>{
        const start=read('calls').length;
        const out=run('vies-identity',['--in','one.csv','--cache',cache,'--out','identity.csv','--delayMs','0'],answer);
        return {calls:read('calls').length-start,queued:Number(out.match(/to check (\d+)/)[1]),...rank(cache)};
    };
    const first=attempt('vies','down'),again=attempt('vies','invalid'),control=attempt('clean','invalid');
    log('cached-outage',{exit:0,first,again,control});
    assert.deepEqual([first.calls,again.calls,control.calls],[3,0,1]);
    assert.deepEqual([again.letters,control.letters],[1,0]);
    site({pixel_meta:true,careers_page:true});
    const form=name=>{
        put('identity',JSON.stringify({piva:dummy,isValid:true,userError:'VALID',legalName:name})+'\n');
        return rank('identity');
    };
    const suffix=form('ASSOCIAZIONE PROVA VESPA'),other=form('ASSOCIAZIONE PROVA VENTO');
    log('form-suffix',{exit:0,suffix,other});
    assert.deepEqual([suffix.form,suffix.letters,other.form,other.letters],['SPA',1,'ASSOC',0]);
}finally{rmSync(dir,{recursive:true,force:true})}

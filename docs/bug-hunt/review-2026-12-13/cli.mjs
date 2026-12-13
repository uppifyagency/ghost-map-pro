import {linkSync,mkdtempSync,writeFileSync,readFileSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const cwd = mkdtempSync(join(tmpdir(),'review-icp-'));
const put=(name,data)=>writeFileSync(join(cwd,name),data);
const read=name=>readFileSync(join(cwd,name),'utf8');
const run=(name,args,pre=[])=>{const r=spawnSync(process.execPath,[...pre,resolve('scripts/icp-'+name+'.mjs'),...args],{cwd,encoding:'utf8'});if(r.status)console.log(r.stderr);return r.status};
try {
put('in.csv','Title,Website,Partita IVA,Address,Comune,Province,Postcode\nA,https://first.example,00000000001,Via Prova 1,Test,BO,40024\nB,https://second.example,00000000002,Via Prova 2,Test,BO,40024\n');
put('sites',JSON.stringify({host:'second.example',pageClass:'measured',signals:{pixel_meta:true,quote_cta:true}})+'\n');
put('offline.mjs',`import {appendFileSync} from 'node:fs'; globalThis.fetch=async input=>{const p=String(input).slice(-11); appendFileSync('called',p+'\\n');return Response.json(p.endsWith('1')?{userError:'MS_UNAVAILABLE'}:{userError:'INVALID',isValid:false})}`);
for(let i=0;i<3;i++)run('vies-identity',['--in','in.csv','--out','result.csv','--limit','1','--retries','0','--delayMs','0'],['--import','./offline.mjs']);
console.log('VIES',read('called').trim().split('\n'),read('result.csv'));
run('cert-funnel',['--in','in.csv','--sites','sites','--vies','in.csv.viescache.jsonl','--out','rank.csv']);
run('mail-list',['--in','rank.csv','--out','letters.csv']);
console.log('Mail',read('letters.csv'));
mkdirSync(join(cwd,'split'));
put('source.csv','Title,Province\nA,BO\n');
put('split/RN-Rimini.csv','\uFEFFTitle,Province\r\nIndependent,RN\r\n');
const csv=(await import('file://'+resolve('scripts/icp-geo-enrich.mjs'))).toCsv;
put('split/RN-Rimini.csv',csv(['Title','Province'],[['Independent','RN']]));
run('region-filter',['--in','source.csv','--out','all.csv','--split-dir','split']);
console.log('Independent file after region-filter',JSON.stringify(read('split/RN-Rimini.csv')));
put('other.csv',csv(['Title','Province'],[['From other export','MI']]));
linkSync(join(cwd,'other.csv'),join(cwd,'split/FC-Forl_-Cesena.csv'));
run('region-filter',['--in','other.csv','--out','all.csv','--split-dir','split']);
console.log('Same inode as input after split',JSON.stringify(read('other.csv')));
}finally{rmSync(cwd,{recursive:true,force:true})}

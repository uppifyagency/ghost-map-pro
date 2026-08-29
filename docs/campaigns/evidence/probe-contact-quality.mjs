import { readFileSync } from 'node:fs';
function parseCsv(t){const rows=[];let row=[],cell='',q=false;for(let i=0;i<t.length;i+=1){const c=t[i];
 if(q){if(c==='"'){if(t[i+1]==='"'){cell+='"';i+=1;}else q=false;}else cell+=c;continue;}
 if(c==='"'){q=true;continue;} if(c===','){row.push(cell);cell='';continue;}
 if(c==='\n'){row.push(cell);rows.push(row);row=[];cell='';continue;} if(c==='\r')continue; cell+=c;}
 if(cell.length||row.length){row.push(cell);rows.push(row);} return rows;}
const rows=parseCsv(readFileSync(process.argv[2],'utf8'));const header=rows[0];
const recs=rows.slice(1).filter(r=>r.length>10).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]??''])));
const u=v=>(v||'').replace(/^="?|"?$/g,'').trim();

const tab = new Map();
for (const r of recs) {
    const k = `${u(r['Scrape Status'])||'(none)'} | site=${u(r['Website'])?'yes':'no'}`;
    tab.set(k,(tab.get(k)||0)+1);
}
console.log('--- scrape status x has website ---');
for (const [k,n] of [...tab].sort((a,b)=>b[1]-a[1])) console.log(String(n).padStart(5), k);

const emailCounts = new Map();
let pecOnly = 0, withPec = 0;
for (const r of recs) { const e=u(r['Email']); if(!e) continue;
  const parts = e.split(/[,;\s]+/).filter(Boolean);
  emailCounts.set(parts.length,(emailCounts.get(parts.length)||0)+1);
  const pec = parts.filter(p=>/pec|registerpec|gigapec|legalmail/i.test(p));
  if (pec.length) withPec += 1;
  if (pec.length === parts.length) pecOnly += 1;
}
console.log('\n--- emails per row ---');
for (const [k,n] of [...emailCounts].sort((a,b)=>a[0]-b[0])) console.log(String(n).padStart(5), k+' address(es)');
console.log('rows containing a PEC', withPec, 'rows where ONLY pec', pecOnly);

const generic = /^(info|contatti|amministrazione|segreteria|commerciale|preventivi|vendite|ufficio|posta|mail|contact|hello|assistenza)@/i;
let anyPersonal = 0;
for (const r of recs) { const e=u(r['Email']); if(!e) continue;
  const parts=e.split(/[,;\s]+/).filter(Boolean).filter(p=>!/pec|legalmail/i.test(p));
  if (parts.some(p=>!generic.test(p))) anyPersonal += 1; }
console.log('rows with at least one non-generic, non-PEC address', anyPersonal);

const free = recs.filter(r=>{const e=u(r['Email']);return /@(gmail|hotmail|libero|yahoo|outlook|alice|tiscali|virgilio|icloud)\./i.test(e);}).length;
console.log('rows whose email is on a free provider', free);

const noSiteNoPhone = recs.filter(r=>!u(r['Website']) && !u(r['Phone'])).length;
console.log('\nno website AND no phone', noSiteNoPhone);
const siteNoEmail = recs.filter(r=>u(r['Website']) && !u(r['Email'])).length;
console.log('has website but no email', siteNoEmail);

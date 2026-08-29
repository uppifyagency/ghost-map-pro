import { readFileSync } from 'node:fs';
function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i += 1) { const c = text[i];
        if (q) { if (c === '"') { if (text[i+1] === '"') { cell += '"'; i += 1; } else q = false; } else cell += c; continue; }
        if (c === '"') { q = true; continue; }
        if (c === ',') { row.push(cell); cell = ''; continue; }
        if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
        if (c === '\r') continue; cell += c; }
    if (cell.length || row.length) { row.push(cell); rows.push(row); } return rows;
}
const rows = parseCsv(readFileSync(process.argv[2], 'utf8'));
const header = rows[0];
const recs = rows.slice(1).filter(r => r.length > 10).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
const unwrap = v => (v || '').replace(/^="?|"?$/g, '').trim();
const dom = r => { const w = unwrap(r['Website']); if (!w) return ''; try { return new URL(w.startsWith('http')?w:'https://'+w).hostname.replace(/^www\./,'').toLowerCase(); } catch { return ''; } };

const pivaGroups = new Map();
for (const r of recs) { const v = unwrap(r['Partita IVA']); if (!v) continue; if (!pivaGroups.has(v)) pivaGroups.set(v, []); pivaGroups.get(v).push(r); }
let sameDom = 0, crossDom = 0; const crossExamples = [];
for (const [v, g] of pivaGroups) { if (g.length < 2) continue;
    const ds = new Set(g.map(dom).filter(Boolean));
    if (ds.size > 1) { crossDom += 1; if (crossExamples.length < 8) crossExamples.push([v, [...ds].join(' | '), g.map(r=>r['Title']).join(' / ')]); }
    else sameDom += 1; }
console.log('P.IVA groups >1:', [...pivaGroups.values()].filter(g=>g.length>1).length, 'same-domain', sameDom, 'cross-domain', crossDom);
for (const e of crossExamples) console.log('  CROSS', e[0], '::', e[1], '::', e[2].slice(0,110));

const emailGroups = new Map();
for (const r of recs) { const e = unwrap(r['Email']).toLowerCase(); if (!e) continue; if (!emailGroups.has(e)) emailGroups.set(e, []); emailGroups.get(e).push(r); }
const emailDup = [...emailGroups.entries()].filter(([,g])=>g.length>1).sort((a,b)=>b[1].length-a[1].length);
console.log('\nemails distinct', emailGroups.size, 'shared emails', emailDup.length, 'rows above one', emailDup.reduce((s,[,g])=>s+g.length-1,0));
for (const [e,g] of emailDup.slice(0,10)) console.log('  ', g.length, e);

const st = new Map(); for (const r of recs) { const k = unwrap(r['Scrape Status'])||'(none)'; st.set(k,(st.get(k)||0)+1); }
console.log('\nScrape Status:', [...st].map(([k,n])=>`${k}=${n}`).join('  '));

const core = recs.filter(r => unwrap(r['Website']) && unwrap(r['Email']));
const corePiva = core.filter(r => unwrap(r['Partita IVA']));
console.log('\nwebsite+email', core.length, ' +piva', corePiva.length);

const noSite = recs.filter(r => !unwrap(r['Website'])).length;
console.log('no website at all', noSite);

const revLow = recs.filter(r => { const n = parseInt(unwrap(r['Reviews'])||'0',10); return n < 5; }).length;
console.log('reviews < 5 (incl missing)', revLow);

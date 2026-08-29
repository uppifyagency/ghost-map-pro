import { readFileSync } from 'node:fs';

function parseCsv(text) {
    const rows = [];
    let row = [], cell = '', inQuotes = false;
    for (let i = 0; i < text.length; i += 1) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"') {
                if (text[i + 1] === '"') { cell += '"'; i += 1; }
                else inQuotes = false;
            } else cell += c;
            continue;
        }
        if (c === '"') { inQuotes = true; continue; }
        if (c === ',') { row.push(cell); cell = ''; continue; }
        if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
        if (c === '\r') continue;
        cell += c;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows;
}

const rows = parseCsv(readFileSync(process.argv[2], 'utf8'));
const header = rows[0];
const idx = name => header.indexOf(name);
const recs = rows.slice(1).filter(r => r.length > 10).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
console.log('records', recs.length);

const unwrap = v => (v || '').replace(/^="?|"?$/g, '').trim();
const has = v => unwrap(v).length > 0;

const cats = new Map();
for (const r of recs) {
    const k = (r['Category'] || '(none)').toLowerCase();
    cats.set(k, (cats.get(k) || 0) + 1);
}
const top = [...cats].sort((a, b) => b[1] - a[1]).slice(0, 35);
console.log('\n--- top categories ---');
for (const [k, n] of top) console.log(String(n).padStart(5), k);
console.log('distinct categories', cats.size);

const domain = r => {
    const w = unwrap(r['Website']);
    if (!w) return '';
    try { return new URL(w.startsWith('http') ? w : 'https://' + w).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
};
const byDom = new Map(), byPhone = new Map(), byPiva = new Map();
for (const r of recs) {
    const d = domain(r); if (d) byDom.set(d, (byDom.get(d) || 0) + 1);
    const p = unwrap(r['Phone']).replace(/\D/g, ''); if (p) byPhone.set(p, (byPhone.get(p) || 0) + 1);
    const v = unwrap(r['Partita IVA']); if (v) byPiva.set(v, (byPiva.get(v) || 0) + 1);
}
const dupGroups = m => [...m.values()].filter(n => n > 1);
const extra = m => dupGroups(m).reduce((s, n) => s + n - 1, 0);
console.log('\n--- duplicate pressure ---');
console.log('domains distinct', byDom.size, 'multi-row domains', dupGroups(byDom).length, 'rows above one', extra(byDom));
console.log('phones distinct', byPhone.size, 'multi-row phones', dupGroups(byPhone).length, 'rows above one', extra(byPhone));
console.log('piva distinct', byPiva.size, 'multi-row piva', dupGroups(byPiva).length, 'rows above one', extra(byPiva));

const fields = ['Phone','Website','Email','Partita IVA','Latitude','Province','Comune','Rating','Reviews','LinkedIn','Facebook','Instagram','Owner Name','Description','Country Code','Category Names','Place ID'];
console.log('\n--- fill rate ---');
for (const f of fields) {
    const n = recs.filter(r => has(r[f])).length;
    console.log(String(n).padStart(5), (100 * n / recs.length).toFixed(1).padStart(5) + '%', f);
}

const provs = new Map();
for (const r of recs) { const k = unwrap(r['Province']) || '(none)'; provs.set(k, (provs.get(k)||0)+1); }
console.log('\n--- province ---');
for (const [k,n] of [...provs].sort((a,b)=>b[1]-a[1])) console.log(String(n).padStart(5), k);

const sm = recs.filter(r => unwrap(r['Country Code']) === 'SM').length;
console.log('\nSan Marino rows', sm);
const oor = recs.filter(r => unwrap(r['Out Of Radius']) === 'Yes').length;
console.log('Out of radius rows', oor);

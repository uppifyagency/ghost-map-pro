/**
 * P.IVA miss diagnosis on REAL data — categorizes every "website present but no P.IVA"
 * row by ROOT CAUSE, by replaying the scraper's exact extraction on a fresh static fetch.
 *
 * Categories:
 *   REGEX_OK    — P.IVA is in the static HTML AND the production regex matches it
 *                 → extraction should have worked → runtime fetch/reliability miss (Capo-type)
 *   REGEX_GAP   — an 11-digit number sits next to a P.IVA/C.F. label but the regex misses it
 *                 → regex bug (e.g. "P.IVA/C.F. 0123…", "P.IVA e C.F.: 0123…") (Coa-type)
 *   NO_STATIC   — no 11-digit in the static homepage at all
 *                 → P.IVA on another page (crawl depth) or JS-rendered or genuinely absent
 *   UNREACHABLE — fetch failed/blocked (403/404/timeout/TLS)
 *
 * Run: node docs/runtime-verification/diagnose-piva-misses.mjs <csv>
 */
import { readFileSync } from 'node:fs';

const Q = String.fromCharCode(34);
function parseCsv(t){const rows=[];let row=[],f="",q=false;for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c===Q){if(t[i+1]===Q){f+=Q;i++;}else q=false;}else f+=c;}else{if(c===Q)q=true;else if(c===","){row.push(f);f="";}else if(c==="\n"){row.push(f);rows.push(row);row=[];f="";}else if(c==="\r"){}else f+=c;}}if(f.length||row.length){row.push(f);rows.push(row);}return rows;}

// EXACT production regex (offscreen/parser.js:566-571, dup in index.js / TabScraperFallback.js)
const PARTITA_IVA_PATTERNS = [
    /(?:P\.?\s*IVA|Partita\s*IVA|VAT(?:\s*(?:IT|Number))?)[:\s]*(?:IT)?\s*(\d{11})\b/gi,
    /\bIT\s*(\d{11})\b/g,
    /(?:Numero\s*IVA|N\.?\s*IVA)[:\s]*(\d{11})\b/gi,
    /\bPI[:\s]+(\d{11})\b/gi
];
const runRegex = (text) => { for (const p of PARTITA_IVA_PATTERNS){p.lastIndex=0;const m=p.exec(text);if(m&&m[1]&&/^\d{11}$/.test(m[1].trim()))return m[1].trim();} return null; };
const stripToText = (html) => html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/\s+/g," ");
// loose: an 11-digit within 40 chars after a P.IVA/C.F./VAT label
const LOOSE_LABEL = /(?:partita\s*iva|p\.?\s*iva|vat|c\.?\s*f\.?|cod\.?\s*fisc|n\.?\s*iva|numero\s*iva)[^\d]{0,40}(\d{11})\b/i;

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

async function diagnose(name, url) {
    try {
        const ctrl = new AbortController(); const t = setTimeout(()=>ctrl.abort(), 12000);
        const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "it-IT,it;q=0.9" }, redirect: "follow", signal: ctrl.signal });
        clearTimeout(t);
        if (!r.ok) return { name, url, cat: 'UNREACHABLE', detail: `HTTP ${r.status}` };
        const text = stripToText(await r.text());
        const strict = runRegex(text);
        if (strict) return { name, url, cat: 'REGEX_OK', detail: strict };
        const loose = LOOSE_LABEL.exec(text);
        if (loose) { const i = loose.index; return { name, url, cat: 'REGEX_GAP', detail: text.slice(i, i+45).replace(/\s+/g,' ') }; }
        return { name, url, cat: 'NO_STATIC', detail: '' };
    } catch (e) { return { name, url, cat: 'UNREACHABLE', detail: String(e.name||e.message).slice(0,30) }; }
}

// ── pool with concurrency limit ──
async function pool(items, n, fn) {
    const out = []; let i = 0;
    const workers = Array.from({length:n}, async () => { while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); } });
    await Promise.all(workers); return out;
}

const csv = process.argv[2];
const rows = parseCsv(readFileSync(csv,"utf8").replace(/^﻿/,""));
const h = rows[0]; const data = rows.slice(1).filter(r=>r.length>1);
const ci = n => h.indexOf(n);
const iWeb = ci("Website"), iIva = ci("Partita IVA");
const targets = data
    .filter(r => /^https?:\/\//i.test((r[iWeb]||"").trim()) && !(r[iIva]||"").trim())
    .map(r => ({ name: (r[0]||"").slice(0,26), url: (r[iWeb]||"").trim() }));

console.log(`Diagnosi P.IVA mancanti: ${targets.length} siti http senza P.IVA estratta\n(fetch statico + regex di produzione — replica esatta dello scraper)\n`);
const results = await pool(targets, 8, t => diagnose(t.name, t.url));

const by = {}; for (const r of results) (by[r.cat] ||= []).push(r);
const order = ['REGEX_OK','REGEX_GAP','NO_STATIC','UNREACHABLE'];
const label = {
    REGEX_OK:'🟠 REGEX_OK — P.IVA nell\'HTML statico, regex la prende → MISS a runtime (fetch/affidabilità)',
    REGEX_GAP:'🔴 REGEX_GAP — P.IVA presente ma formato label non catturato → BUG REGEX',
    NO_STATIC:'⚪ NO_STATIC — niente P.IVA nella homepage statica → altra pagina (crawl) / JS / assente',
    UNREACHABLE:'❌ UNREACHABLE — fetch fallito/bloccato',
};
for (const cat of order) {
    const arr = by[cat] || [];
    console.log(`\n${label[cat]}`);
    console.log(`   conteggio: ${arr.length}/${targets.length} (${(100*arr.length/targets.length).toFixed(0)}%)`);
    arr.slice(0, cat==='NO_STATIC'?6:99).forEach(r => console.log(`     - ${r.name.padEnd(26)} ${r.url}  ${r.detail?'['+r.detail+']':''}`));
    if (cat==='NO_STATIC' && arr.length>6) console.log(`     … e altri ${arr.length-6}`);
}
console.log(`\n═══ RIEPILOGO CAUSE ═══`);
for (const cat of order) console.log(`  ${cat.padEnd(12)} ${(by[cat]||[]).length}`);
console.log(`\nNota: REGEX_OK+REGEX_GAP = P.IVA recuperabili (erano sul sito). NO_STATIC richiede crawl più profondo o rendering JS.`);

/**
 * Visualizza i business geolocalizzati di un export GhostMap rispetto al centro
 * di Salerno, con anelli di raggio, per giudicare a vista (e con statistiche) se
 * c'è ancora la "formazione a grappolo" (cluster lontano dal centro = bug vecchio)
 * o se sono distribuiti correttamente intorno alla città entro il raggio.
 *
 * Run: node docs/runtime-verification/build-salerno-radius-map.mjs <export.csv>
 * Output: docs/runtime-verification/salerno-radius-map.html
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Centro città di Salerno (nodo "city" di Nominatim — RCA E8, ciò che il fix geocoding ora produce)
const CENTER = { lat: 40.6803, lon: 14.7594, name: 'Salerno (centro città)' };
const RINGS_KM = [2, 4, 6, 8, 10];

const Q = String.fromCharCode(34);
function parseCsv(t){const rows=[];let row=[],f="",q=false;for(let i=0;i<t.length;i++){const c=t[i];if(q){if(c===Q){if(t[i+1]===Q){f+=Q;i++;}else q=false;}else f+=c;}else{if(c===Q)q=true;else if(c===","){row.push(f);f="";}else if(c==="\n"){row.push(f);rows.push(row);row=[];f="";}else if(c==="\r"){}else f+=c;}}if(f.length||row.length){row.push(f);rows.push(row);}return rows;}

function haversine(aLat, aLon, bLat, bLon){
    const R=6371, toRad=d=>d*Math.PI/180;
    const dLat=toRad(bLat-aLat), dLon=toRad(bLon-aLon);
    const s=Math.sin(dLat/2)**2 + Math.cos(toRad(aLat))*Math.cos(toRad(bLat))*Math.sin(dLon/2)**2;
    return 2*R*Math.asin(Math.sqrt(s));
}
function bearing(aLat,aLon,bLat,bLon){
    const toRad=d=>d*Math.PI/180, toDeg=r=>r*180/Math.PI;
    const y=Math.sin(toRad(bLon-aLon))*Math.cos(toRad(bLat));
    const x=Math.cos(toRad(aLat))*Math.sin(toRad(bLat))-Math.sin(toRad(aLat))*Math.cos(toRad(bLat))*Math.cos(toRad(bLon-aLon));
    return (toDeg(Math.atan2(y,x))+360)%360;
}

const csvPath = process.argv[2];
const rows = parseCsv(readFileSync(csvPath,'utf8').replace(/^﻿/,''));
const h = rows[0]; const data = rows.slice(1).filter(r=>r.length>1);
const ci = n => h.indexOf(n);
const iLat=ci('Latitude'), iLon=ci('Longitude'), iTitle=0, iPiva=ci('Partita IVA'), iEmail=ci('Email'), iPhone=ci('Phone'), iDistCsv=ci('Distance From Center (km)');

const pts = [];
let coordless = 0;
for (const r of data) {
    const lat = parseFloat(r[iLat]), lon = parseFloat(r[iLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { coordless++; continue; }
    const dist = haversine(CENTER.lat, CENTER.lon, lat, lon);
    pts.push({
        title: (r[iTitle]||'').slice(0,60), lat, lon,
        dist, bear: bearing(CENTER.lat, CENTER.lon, lat, lon),
        distCsv: parseFloat(r[iDistCsv]) || null,
        piva: (r[iPiva]||'').replace(/[^0-9]/g,''), email: !!(r[iEmail]||'').trim(), phone: !!(r[iPhone]||'').trim(),
    });
}

// ── statistiche di distribuzione ──
const dists = pts.map(p=>p.dist).sort((a,b)=>a-b);
const median = dists.length ? dists[Math.floor(dists.length/2)] : 0;
const ringHist = {}; RINGS_KM.forEach((r,i)=>{const lo=i===0?0:RINGS_KM[i-1]; ringHist[`${lo}-${r}km`]=pts.filter(p=>p.dist>lo&&p.dist<=r).length;});
ringHist[`>10km`] = pts.filter(p=>p.dist>10).length;
const SECTORS=['N','NE','E','SE','S','SO','O','NO'];
const sectorHist={}; SECTORS.forEach(s=>sectorHist[s]=0);
pts.forEach(p=>{ sectorHist[SECTORS[Math.round(p.bear/45)%8]]++; });
// centroide dei punti e suo offset dal centro di ricerca
const cLat = pts.reduce((a,p)=>a+p.lat,0)/(pts.length||1);
const cLon = pts.reduce((a,p)=>a+p.lon,0)/(pts.length||1);
const centroidOffset = pts.length ? haversine(CENTER.lat,CENTER.lon,cLat,cLon) : 0;
const sectorsUsed = SECTORS.filter(s=>sectorHist[s]>0).length;
const maxDist = dists.length ? dists[dists.length-1] : 0;
// validazione centro: media |haversine - colonnaCSV|
const diffs = pts.filter(p=>p.distCsv!=null).map(p=>Math.abs(p.dist-p.distCsv));
const avgDiff = diffs.length ? diffs.reduce((a,b)=>a+b,0)/diffs.length : null;

// verdetto grappolo: cluster lontano dal centro = offset alto + tutto in 1-2 settori
const verdict = (centroidOffset > 12 || maxDist > 15)
    ? '🔴 GRAPPOLO LONTANO — i punti sono spostati lontano dal centro (bug vecchio?)'
    : (sectorsUsed <= 2 && centroidOffset > 4)
        ? '🟠 ADDENSAMENTO settoriale (verificare se è geografia costiera o bias)'
        : '🟢 DISTRIBUITI intorno al centro entro il raggio — nessun grappolo anomalo';

console.log(`\n━━━ Distribuzione business attorno a ${CENTER.name} ━━━`);
console.log(`  Punti geolocalizzati: ${pts.length}   (senza coord, non mappabili: ${coordless})`);
console.log(`  Distanza dal centro: min ${dists[0]?.toFixed(1)}  mediana ${median.toFixed(1)}  max ${maxDist.toFixed(1)} km`);
console.log(`  Centroide dei punti distante dal centro: ${centroidOffset.toFixed(1)} km`);
console.log(`  Settori angolari occupati: ${sectorsUsed}/8`);
console.log(`  Per anello:`, Object.entries(ringHist).map(([k,v])=>`${k}:${v}`).join('  '));
console.log(`  Per settore:`, Object.entries(sectorHist).map(([k,v])=>`${k}:${v}`).join(' '));
if (avgDiff!=null) console.log(`  Validazione centro (|haversine − colonna CSV|): media ${avgDiff.toFixed(2)} km ${avgDiff<1?'✓ centro coerente':'⚠️ centro forse diverso'}`);
console.log(`\n  VERDETTO: ${verdict}\n`);

// ── HTML Leaflet ──
const color = d => d<=3?'#16a34a' : d<=6?'#ca8a04' : d<=10?'#ea580c' : '#dc2626';
const ptsJson = JSON.stringify(pts.map(p=>({t:p.title,la:p.lat,lo:p.lon,d:+p.dist.toFixed(2),pv:p.piva,e:p.email,ph:p.phone})));
const html = `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Salerno — distribuzione business</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body{margin:0;height:100%}#map{height:100%}
.panel{position:absolute;top:10px;right:10px;z-index:1000;background:#fff;padding:12px 14px;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.25);font:13px/1.5 system-ui;max-width:280px}
.panel h3{margin:0 0 6px;font-size:14px}.panel .v{font-weight:600}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:middle}</style>
</head><body><div id="map"></div>
<div class="panel">
<h3>${CENTER.name}</h3>
<div>Business mappati: <span class="v">${pts.length}</span> <span style="color:#888">(+${coordless} senza coord)</span></div>
<div>Distanza: min <span class="v">${dists[0]?.toFixed(1)}</span> · mediana <span class="v">${median.toFixed(1)}</span> · max <span class="v">${maxDist.toFixed(1)}</span> km</div>
<div>Centroide dal centro: <span class="v">${centroidOffset.toFixed(1)} km</span> · settori <span class="v">${sectorsUsed}/8</span></div>
<div style="margin-top:8px;padding-top:8px;border-top:1px solid #eee">${verdict}</div>
<div style="margin-top:8px;font-size:12px">
<span class="dot" style="background:#16a34a"></span>≤3km
<span class="dot" style="background:#ca8a04"></span>3–6
<span class="dot" style="background:#ea580c"></span>6–10
<span class="dot" style="background:#dc2626"></span>&gt;10km</div>
</div>
<script>
const CENTER=[${CENTER.lat},${CENTER.lon}], RINGS=[${RINGS_KM.join(',')}], PTS=${ptsJson};
const map=L.map('map').setView(CENTER,12);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
RINGS.forEach(km=>{L.circle(CENTER,{radius:km*1000,fill:false,color:'#2563eb',weight:1,dashArray:'4 4'}).addTo(map)
  .bindTooltip(km+' km',{permanent:false});});
L.marker(CENTER).addTo(map).bindPopup('<b>Centro Salerno</b>');
const col=d=>d<=3?'#16a34a':d<=6?'#ca8a04':d<=10?'#ea580c':'#dc2626';
PTS.forEach(p=>{L.circleMarker([p.la,p.lo],{radius:6,color:'#000',weight:1,fillColor:col(p.d),fillOpacity:.85}).addTo(map)
  .bindPopup('<b>'+p.t+'</b><br>'+p.d+' km dal centro'+(p.pv?'<br>P.IVA '+p.pv:'')+(p.e?'<br>✉ email':'')+(p.ph?'<br>☎ phone':''));});
</script></body></html>`;

const outDir = dirname(fileURLToPath(import.meta.url));
const out = join(outDir, 'salerno-radius-map.html');
writeFileSync(out, html);
console.log(`  Mappa scritta: ${out}\n`);

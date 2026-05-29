/**
 * Empirical data-integrity measurement on REAL user exports.
 *
 * Reads the actual ghost_map_export_*.csv files the user produced and quantifies,
 * from ground-truth data (not theory), how hard each suspected delivery bug bites:
 *
 *   B-1  count mismatch  — rows the discard would remove vs the "Exported N" toast
 *   B-2  missing BOM      — are accented Italian chars present (→ Excel mojibake)?
 *   CF4  coord coverage   — what fraction of rows can even be judged for radius
 *   integrity            — does any row's parsed field count != header (column shift)?
 *
 * Run: node docs/runtime-verification/measure-export-integrity.mjs <csv...>
 */
import { readFileSync } from 'node:fs';

// ─── Minimal RFC-4180 CSV parser (handles quotes, embedded commas/newlines) ───
function parseCsv(text) {
    const rows = [];
    let row = [], field = '', inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQuotes) {
            if (c === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; }
                else inQuotes = false;
            } else field += c;
        } else {
            if (c === '"') inQuotes = true;
            else if (c === ',') { row.push(field); field = ''; }
            else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
            else if (c === '\r') { /* skip */ }
            else field += c;
        }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
}

const ACCENTED = /[àèéìòùÀÈÉÌÒÙâêîôûäëïöüçãõñ]/;

function analyze(path) {
    const buf = readFileSync(path);
    const hasBOM = buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
    const text = buf.toString('utf8').replace(/^﻿/, '');
    const rows = parseCsv(text);
    const header = rows[0] || [];
    const data = rows.slice(1).filter(r => r.length > 1 || (r.length === 1 && r[0] !== ''));

    const col = (name) => header.indexOf(name);
    const iLat = col('Latitude'), iLon = col('Longitude');
    const iOOR = col('Out Of Radius'), iDist = col('Distance From Center (km)');
    const iTitle = 0, iAddr = col('Address');

    let withCoords = 0, oorYes = 0, oorNo = 0, oorBlank = 0, withDist = 0;
    let accentedRows = 0, colMismatch = 0;
    const oorYesExamples = [];

    for (const r of data) {
        if (r.length !== header.length) colMismatch++;
        const lat = iLat >= 0 ? r[iLat] : '', lon = iLon >= 0 ? r[iLon] : '';
        if (lat && lon && lat.trim() && lon.trim()) withCoords++;
        if (iOOR >= 0) {
            const v = (r[iOOR] || '').trim();
            if (v === 'Yes') { oorYes++; if (oorYesExamples.length < 3) oorYesExamples.push(`${(r[iTitle]||'').slice(0,30)} @${r[iDist]||'?'}km`); }
            else if (v === 'No') oorNo++;
            else oorBlank++;
        }
        if (iDist >= 0 && (r[iDist] || '').trim()) withDist++;
        const blob = `${r[iTitle] || ''} ${iAddr >= 0 ? r[iAddr] || '' : ''}`;
        if (ACCENTED.test(blob)) accentedRows++;
    }

    const total = data.length;
    const pct = (n) => total ? ((100 * n) / total).toFixed(1) + '%' : '—';
    // Discard removes the oorYes rows. Toast claims `total`. File has `total - oorYes`.
    const emitted = total - oorYes;

    console.log(`\n━━━ ${path.split('/').pop()} ━━━`);
    console.log(`  columns:              ${header.length}`);
    console.log(`  data rows (stored):   ${total}`);
    console.log(`  UTF-8 BOM present:    ${hasBOM ? 'YES' : 'NO ❌'}`);
    console.log(`  rows w/ accented IT:  ${accentedRows} (${pct(accentedRows)})  ${!hasBOM && accentedRows ? '← these garble in Excel/Win' : ''}`);
    console.log(`  rows w/ coordinates:  ${withCoords} (${pct(withCoords)})   [CF4: coordless cannot be radius-judged]`);
    console.log(`  Out Of Radius = Yes:  ${oorYes} (${pct(oorYes)})   ← discard WOULD remove these`);
    console.log(`  Out Of Radius = No:   ${oorNo}`);
    console.log(`  Out Of Radius = '':   ${oorBlank}  (coordless / non-area-search)`);
    console.log(`  column-count mismatch rows (shift risk): ${colMismatch}`);
    if (oorYes) {
        console.log(`  → COUNT MISMATCH: toast would say "Exported ${total}", file would contain ${emitted} rows (${oorYes} silently dropped, ${pct(oorYes)})`);
        console.log(`    examples dropped: ${oorYesExamples.join(' | ')}`);
    } else {
        console.log(`  → no Out-Of-Radius=Yes rows present (either not an area-search export, or exported with discard already ON)`);
    }
    return { path, total, emitted, oorYes, withCoords, accentedRows, hasBOM, colMismatch };
}

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node measure-export-integrity.mjs <csv...>'); process.exit(2); }
const results = files.map(analyze);

console.log(`\n═══ AGGREGATE ═══`);
const sum = (k) => results.reduce((a, r) => a + r[k], 0);
console.log(`  files analyzed:        ${results.length}`);
console.log(`  total stored rows:     ${sum('total')}`);
console.log(`  total would-be-dropped (Out Of Radius=Yes): ${sum('oorYes')} (${(100*sum('oorYes')/Math.max(1,sum('total'))).toFixed(1)}% of all rows)`);
console.log(`  files missing BOM:     ${results.filter(r => !r.hasBOM).length}/${results.length}`);
console.log(`  total accented rows:   ${sum('accentedRows')}  ← mojibake in Excel/Win without BOM`);
console.log(`  total column-shift rows: ${sum('colMismatch')}`);

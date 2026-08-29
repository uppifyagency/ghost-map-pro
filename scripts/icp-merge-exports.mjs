#!/usr/bin/env node
/**
 * Merge several Ghost Map Pro exports into one, deduped by CID, cell by cell.
 *
 * ─── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * A regional campaign does not produce one file. It produces one per probe,
 * per province, per interrupted attempt, and then somebody has to decide what
 * the campaign actually holds. This repo had twelve of them, and the file
 * everything downstream was measured on turned out to be missing an entire
 * province:
 *
 *   icp-rimini-geo.csv        432 rows, sourced and geo-enriched 2026-08-27
 *   of those, in the regional file   62
 *   of those, in its excluded file    1
 *   in neither                      369
 *
 * So the queue said Rimini and Forlì-Cesena were at zero, and the honest
 * reading was that nobody had merged them. Two file names are not a merge.
 *
 * ─── WHY CELL BY CELL, AND NOT ROW BY ROW ─────────────────────────────────
 * The same company appears in several files at different stages of the
 * pipeline. `icp-rimini-full.csv` has emails and no geographic columns;
 * `icp-rimini-geo.csv` is the same 432 rows after the offline geo pass, so it
 * has the geography. Picking a winning ROW throws away whatever the loser
 * knew. Picking a winning CELL keeps both, and the fill rate of the merge is
 * never worse than the best input for any column.
 *
 * ─── WHY THE CID IS THE KEY ───────────────────────────────────────────────
 * It is already the dedup key of the extension's IndexedDB, so two files that
 * came out of the same database agree on it by construction. Title and
 * address do not: the same company is `Crovetti Claudio` in one row and
 * `CROVETTI S.R.L.` in another. A row with no CID cannot be deduped and is
 * kept as its own record, counted separately, and reported.
 *
 * ─── PRECEDENCE ───────────────────────────────────────────────────────────
 * Earlier files win a contested cell. So put the file you trust first, which
 * is normally the one furthest along the pipeline. Contested cells are
 * counted per column, because a high count means the two files disagree about
 * something real and the order was a decision, not a formality.
 *
 * Usage:
 *   node scripts/icp-merge-exports.mjs --out merged.csv a.csv b.csv c.csv
 *   node scripts/icp-merge-exports.mjs --report-only 1 a.csv b.csv
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { isEmptyCell, parseCsv, toCsv } from './icp-geo-enrich.mjs';

const USAGE = `Usage: node scripts/icp-merge-exports.mjs [--out <csv>] <in.csv> [<in.csv> …]

  --out <path>         merged CSV                                    [optional]
  --report-only <0|1>  1 = report what would merge, write nothing    [default 0]

Earlier input files win a contested cell, so list the most complete first.`;

export function parseArgs(argv) {
    const options = { out: null, reportOnly: false, inputs: [] };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--out') { options.out = argv[++i]; continue; }
        if (arg === '--report-only') { options.reportOnly = argv[++i] === '1'; continue; }
        if (arg.startsWith('--')) throw new Error(`unknown argument ${arg}\n${USAGE}`);
        options.inputs.push(arg);
    }
    if (options.inputs.length < 2) throw new Error(`give at least two input files\n${USAGE}`);
    if (!options.out) options.reportOnly = true;
    return options;
}

/**
 * The canonical short form the extension stores is
 * `…/maps/place/<slug>?cid=0x…%3A0x…`. Manual mode can also store the long
 * `!1s0x…` form, so both are accepted and normalised to the same key.
 */
export function cidKey(url) {
    const value = String(url ?? '');
    const short = value.match(/[?&]cid=(0x[0-9a-f]+)(?:%3A|:)(0x[0-9a-f]+)/i);
    if (short) return `${short[1].toLowerCase()}:${short[2].toLowerCase()}`;
    const long = value.match(/!1s(0x[0-9a-f]+):(0x[0-9a-f]+)/i);
    if (long) return `${long[1].toLowerCase()}:${long[2].toLowerCase()}`;
    return '';
}

/**
 * The union of every input's columns, in first-seen order, so a file with an
 * extra column does not silently lose it and a file missing one does not
 * shift every later cell of its own rows.
 */
export function unionHeader(headers) {
    const out = [];
    for (const header of headers) {
        for (const column of header) {
            if (!out.includes(column)) out.push(column);
        }
    }
    return out;
}

/**
 * Fill empty cells from `incoming`, never overwrite a filled one, and report
 * the columns where the two disagreed. A contest is not an error; it is the
 * thing a reviewer needs to see before trusting the file order.
 */
export function mergeRecord(base, incoming) {
    const contested = [];
    for (const [column, value] of Object.entries(incoming)) {
        if (isEmptyCell(value)) continue;
        if (isEmptyCell(base[column])) { base[column] = value; continue; }
        if (String(base[column]).trim() !== String(value).trim()) contested.push(column);
    }
    return contested;
}

export function mergeExports(files) {
    const header = unionHeader(files.map(f => f.header));
    const byCid = new Map();
    const keyless = [];
    const contests = new Map();
    const stats = [];

    for (const file of files) {
        const urlAt = file.header.indexOf('Google Maps URL');
        let added = 0;
        let filled = 0;
        let keylessHere = 0;

        for (const row of file.rows) {
            if (row.every(cell => isEmptyCell(cell))) continue;
            const record = Object.fromEntries(header.map(column => {
                const at = file.header.indexOf(column);
                return [column, at >= 0 ? (row[at] ?? '') : ''];
            }));
            const key = urlAt >= 0 ? cidKey(row[urlAt]) : '';

            if (!key) { keyless.push(record); keylessHere += 1; continue; }
            const existing = byCid.get(key);
            if (!existing) { byCid.set(key, record); added += 1; continue; }
            const contested = mergeRecord(existing, record);
            for (const column of contested) contests.set(column, (contests.get(column) ?? 0) + 1);
            filled += 1;
        }

        stats.push({ name: file.name, rows: file.rows.length, added, filled, keyless: keylessHere });
    }

    return { header, records: [...byCid.values(), ...keyless], stats, contests, keyless: keyless.length };
}

export function fillRates(header, records) {
    const out = new Map();
    for (const column of header) {
        out.set(column, records.filter(r => !isEmptyCell(r[column])).length);
    }
    return out;
}

async function main() {
    const options = parseArgs(process.argv.slice(2));
    const files = options.inputs.map(name => {
        const { header, rows } = parseCsv(readFileSync(name, 'utf8'));
        return { name, header, rows };
    });

    const merged = mergeExports(files);

    console.log('--- what each file contributed ---');
    for (const s of merged.stats) {
        console.log(`  ${s.name}`);
        console.log(`      rows ${String(s.rows).padStart(5)}   new companies ${String(s.added).padStart(5)}   merged into an existing one ${String(s.filled).padStart(5)}   no CID ${s.keyless}`);
    }
    console.log(`\nmerged total ${merged.records.length} (${merged.keyless} of them without a CID, kept as their own record)`);

    if (merged.contests.size) {
        console.log('--- columns where two files disagreed on a filled cell, earlier file kept ---');
        for (const [column, n] of [...merged.contests].sort((a, b) => b[1] - a[1]).slice(0, 15)) {
            console.log(`  ${String(n).padStart(5)}  ${column}`);
        }
    }

    const watched = ['Phone', 'Website', 'Email', 'Partita IVA', 'Latitude', 'Province', 'Comune', 'Place ID'];
    const rates = fillRates(merged.header, merged.records);
    console.log('--- fill rate of the merge ---');
    for (const column of watched) {
        const n = rates.get(column) ?? 0;
        console.log(`  ${String(n).padStart(5)} ${(100 * n / merged.records.length).toFixed(1).padStart(5)}%  ${column}`);
    }

    if (options.reportOnly) return;
    writeFileSync(options.out, toCsv(merged.header, merged.records.map(r => merged.header.map(c => r[c] ?? ''))));
    console.log(`\nwrote ${options.out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => { console.error(error.message); process.exit(1); });
}

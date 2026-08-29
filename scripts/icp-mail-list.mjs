#!/usr/bin/env node
/**
 * One file to write letters from, out of the ranked queue.
 *
 * ─── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * The campaign left twelve CSVs on disk and the answer to "which one do I
 * post from" was none of them. The queue is the right source but it carries
 * 69 columns, a third of which are pipeline bookkeeping, and it contains
 * companies that cannot receive a letter at all. Somebody writing envelopes
 * by hand needs the six fields that go on an envelope and nothing else.
 *
 * ─── WHY `Owner Name` IS NOT THE ADDRESSEE ────────────────────────────────
 * It looks like a person and it is not. On the A+B queue, 209 of 209 rows
 * with that column filled hold the business name with `(Proprietario)`
 * appended by Google:
 *
 *   Gruppo Aura (Proprietario)
 *   Morini Legno srl (Proprietario)
 *
 * Addressing letters from it would produce "Gentile Morini Legno srl
 * (Proprietario)". There is no person's name in this dataset, so the
 * addressee is the legal name from VIES, and the commercial name only when
 * VIES has nothing. A letter to a legal name is always deliverable; an
 * invented first name is not recoverable once 300 envelopes are written.
 *
 * ─── WHY MAILABILITY IS CHECKED ON COMPONENTS ─────────────────────────────
 * `Address (Formatted)` is one string and it is easy to print, but a missing
 * CAP inside it is invisible until the letters come back. Street, CAP and
 * comune are checked separately, and a row missing any of them goes to the
 * excluded file with the field named. The formatted line is still emitted,
 * because that is what actually gets copied onto the envelope.
 *
 * ─── WHY DEDUPE BY ADDRESS AND NOT BY CID ─────────────────────────────────
 * The queue is already deduped by CID, which is the right key for a database
 * and the wrong one for postage. Two branches of the same company at one
 * street number are two CIDs and one letterbox, and two handwritten letters
 * arriving together read as a mailmerge, which is the exact opposite of the
 * point. Duplicates are collapsed onto the best-ranked row and reported.
 *
 * Usage:
 *   node scripts/icp-mail-list.mjs --in icp-er-coda-chiamata.csv --out lettere.csv
 *   node scripts/icp-mail-list.mjs --in icp-er-coda-chiamata.csv --tiers A
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { isEmptyCell, parseCsv, toCsv } from './icp-geo-enrich.mjs';
import { ER_PROVINCES } from './icp-region-filter.mjs';
import { unwrapCell } from './icp-site-signals.mjs';

const USAGE = `Usage: node scripts/icp-mail-list.mjs --in <queue.csv> [--out <csv>]

  --in <path>     ranked queue from icp-cert-funnel.mjs               [required]
  --out <path>    letter list; omit to only report                    [optional]
  --tiers <list>  tiers to include, comma separated                   [default A,B]
  --dedupe <0|1>  1 = one letter per address                          [default 1]`;

export const MAIL_COLUMNS = [
    'Intestatario', 'Nome Commerciale', 'Indirizzo', 'CAP', 'Comune', 'Provincia',
    'Indirizzo Completo', 'Tier', 'Punteggio', 'Telefono', 'Sito', 'Intestatario Da', 'Rank'
];

export function parseArgs(argv) {
    const options = { in: null, out: null, tiers: ['A', 'B'], dedupe: true };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--in') { options.in = argv[++i]; continue; }
        if (arg === '--out') { options.out = argv[++i]; continue; }
        if (arg === '--tiers') {
            options.tiers = String(argv[++i] ?? '').split(',').map(t => t.trim().toUpperCase()).filter(Boolean);
            continue;
        }
        if (arg === '--dedupe') { options.dedupe = argv[++i] !== '0'; continue; }
        throw new Error(`unknown argument ${arg}\n${USAGE}`);
    }
    if (!options.in) throw new Error(`--in is required\n${USAGE}`);
    if (!options.tiers.length) throw new Error(`--tiers cannot be empty\n${USAGE}`);
    return options;
}

/**
 * Google appends a location qualifier to the business name with a pipe:
 * `Falegnameria Rocca | Showroom`. On an envelope that reads like a typo.
 */
export function commercialName(title) {
    return unwrapCell(title).split('|')[0].trim();
}

/**
 * VIES first, commercial name second, and never `Owner Name`. The source is
 * emitted alongside the name so a reviewer can see which rows are addressed
 * to a legal entity and which to a shop sign.
 */
export function envelopeName(row) {
    const legal = unwrapCell(row['Legal Name']);
    if (legal) return { name: legal, source: 'VIES' };
    const commercial = commercialName(row.Title);
    if (commercial) return { name: commercial, source: 'insegna' };
    return { name: '', source: 'nessuno' };
}

/**
 * The `Province` column holds whatever its source called the place, and the
 * two sources disagree: the export writes `PC`, the offline geo pass writes
 * `Provincia di Piacenza`, and Bologna comes through as `Città Metropolitana
 * di Bologna`. None of the three belongs on an envelope, where the province
 * is two letters or nothing. The CAP decides when the string does not, which
 * is also the only tie-break that works for Forlì-Cesena against Rimini.
 */
export function provinceCode(province, postcode) {
    const value = String(province ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    for (const p of ER_PROVINCES) {
        const name = p.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (value === p.code.toLowerCase() || value.includes(name)) return p.code;
    }
    const cap = Number.parseInt(String(postcode ?? '').trim(), 10);
    if (Number.isInteger(cap)) {
        for (const p of ER_PROVINCES) {
            if (p.caps.some(([lo, hi]) => cap >= lo && cap <= hi)) return p.code;
        }
    }
    return '';
}

/**
 * The geo pass writes the comune with the province code welded on, on every
 * single row: `Osteria Grande BO`. Printed under a line that already ends in
 * the province, the envelope reads `40024 Osteria Grande BO BO`.
 */
export function cleanComune(comune) {
    return String(comune ?? '').trim().replace(/\s+[A-Z]{2}$/, '').trim();
}

/**
 * On 17 of 365 rows the `Address` cell is not a street, it is the whole
 * address: `Str. Val Nure, 16, 29122 Piacenza PC`. Copied onto an envelope
 * above the CAP line it prints the town twice. Everything from the CAP
 * onwards is the tail of a formatted address, so it is cut — and if nothing
 * is left, the row never had a street and is not mailable, which is the
 * honest answer for `43024 Neviano degli Arduini PR`.
 */
export function streetOnly(address) {
    return String(address ?? '').replace(/[,\s]*\b\d{5}\b.*$/, '').replace(/[,\s]+$/, '').trim();
}

const REQUIRED = [['Address', 'via'], ['Postcode', 'CAP'], ['Comune', 'comune']];

/**
 * Returns the address, or the list of missing fields. Both, never neither:
 * "we cannot post to this" has to be as legible as the address itself.
 */
export function postalAddress(row) {
    const missing = REQUIRED.filter(([column]) => isEmptyCell(row[column])).map(([, label]) => label);
    const street = streetOnly(unwrapCell(row.Address));
    const comune = cleanComune(unwrapCell(row.Comune));
    // The cut can empty a cell that was not empty, so the check runs after it.
    if (street === '' && !missing.includes('via')) missing.push('via');
    if (comune === '' && !missing.includes('comune')) missing.push('comune');
    return {
        street,
        postcode: unwrapCell(row.Postcode),
        comune,
        province: provinceCode(unwrapCell(row.Province), unwrapCell(row.Postcode)),
        formatted: unwrapCell(row['Address (Formatted)']),
        missing
    };
}

/**
 * One letterbox, one letter. The CAP is in the key because the same street
 * name exists in every comune in the region.
 */
export function mailKey(street, postcode) {
    const normal = String(street ?? '')
        .toLowerCase()
        .replace(/[.,'"]/g, ' ')
        .replace(/\b(via|viale|piazza|piazzale|corso|strada|localita|loc|vicolo)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    return `${normal}|${String(postcode ?? '').trim()}`;
}

export function buildMailList(rows, { tiers = ['A', 'B'], dedupe = true } = {}) {
    const wanted = new Set(tiers);
    const mailable = [];
    const skipped = [];
    const collapsed = [];
    const seen = new Map();

    for (const row of rows) {
        if (!wanted.has(unwrapCell(row.Tier).toUpperCase())) continue;
        const addressee = envelopeName(row);
        const address = postalAddress(row);
        const missing = [...address.missing];
        if (!addressee.name) missing.push('intestatario');

        if (missing.length) {
            skipped.push({ row, addressee, address, missing });
            continue;
        }

        const key = mailKey(address.street, address.postcode);
        if (dedupe && seen.has(key)) {
            collapsed.push({ row, addressee, keptFor: seen.get(key) });
            continue;
        }
        seen.set(key, addressee.name);
        mailable.push({ row, addressee, address });
    }

    return { mailable, skipped, collapsed };
}

export function toMailRow({ row, addressee, address }) {
    return [
        addressee.name,
        commercialName(row.Title),
        address.street,
        address.postcode,
        address.comune,
        address.province,
        address.formatted,
        unwrapCell(row.Tier),
        unwrapCell(row['Observed Score']),
        unwrapCell(row.Phone),
        unwrapCell(row.Website),
        addressee.source,
        unwrapCell(row.Rank)
    ];
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const { header, rows } = parseCsv(readFileSync(options.in, 'utf8'));
    const records = rows.map(row => Object.fromEntries(header.map((column, i) => [column, row[i] ?? ''])));
    const { mailable, skipped, collapsed } = buildMailList(records, options);

    const inTiers = records.filter(r => options.tiers.includes(unwrapCell(r.Tier).toUpperCase())).length;
    console.log(`--- ${options.in}, tier ${options.tiers.join('+')} ---`);
    console.log(`  in coda                 ${String(inTiers).padStart(5)}`);
    console.log(`  spedibili               ${String(mailable.length).padStart(5)}`);
    console.log(`  senza indirizzo         ${String(skipped.length).padStart(5)}`);
    console.log(`  stesso indirizzo        ${String(collapsed.length).padStart(5)}`);

    if (skipped.length) {
        const why = new Map();
        for (const s of skipped) {
            const label = s.missing.join(' + ');
            why.set(label, (why.get(label) ?? 0) + 1);
        }
        console.log('--- cosa manca a chi non e spedibile ---');
        for (const [label, n] of [...why].sort((a, b) => b[1] - a[1])) {
            console.log(`  ${String(n).padStart(5)}  ${label}`);
        }
    }

    const bySource = new Map();
    for (const m of mailable) bySource.set(m.addressee.source, (bySource.get(m.addressee.source) ?? 0) + 1);
    console.log('--- da dove viene il nome sulla busta ---');
    for (const [source, n] of [...bySource].sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(n).padStart(5)}  ${source}`);
    }

    const byProvince = new Map();
    for (const m of mailable) byProvince.set(m.address.province || '—', (byProvince.get(m.address.province || '—') ?? 0) + 1);
    console.log('--- spedibili per provincia ---');
    for (const [province, n] of [...byProvince].sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(n).padStart(5)}  ${province}`);
    }

    if (collapsed.length) {
        console.log('--- primi indirizzi collassati, una lettera invece di due ---');
        for (const c of collapsed.slice(0, 8)) {
            console.log(`  ${c.addressee.name} → tenuto ${c.keptFor}`);
        }
    }

    if (!options.out) { console.log('\nsolo report, niente scritto (usa --out)'); return; }
    writeFileSync(options.out, toCsv(MAIL_COLUMNS, mailable.map(toMailRow)));
    console.log(`\nscritto ${options.out} — ${mailable.length} lettere`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try { main(); } catch (error) { console.error(error.message); process.exit(1); }
}

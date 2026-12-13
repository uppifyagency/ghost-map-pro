#!/usr/bin/env node
/**
 * Segment a Ghost Map Pro export by Emilia-Romagna province, and separate out
 * what the search radius pulled in from outside the region.
 *
 * ─── WHY ──────────────────────────────────────────────────────────────────
 * Area Search sweeps a hex grid over a bounding CIRCLE, so a provincial run
 * reaches past the administrative border. Measured on Rimini: 29 of 432 rows
 * (6.7%) were in San Marino — a different country — and the radius also
 * reached into Forlì-Cesena. The export's own `Out Of Radius` column is about
 * distance, not borders, so it cannot tell you this.
 *
 * ─── TWO FORMATS IN ONE COLUMN ────────────────────────────────────────────
 * The `Province` column is not uniform. The JSPB capture writes the long form
 * ("Città Metropolitana di Bologna", "Provincia di Forlì-Cesena") but some
 * rows carry the bare two-letter code ("BO", "RN"). Both are real data; a
 * filter that only understands one silently drops the other. So province is
 * resolved through a chain and then normalized:
 *
 *   1. `Province`            long form or 2-letter code
 *   2. `Comune`              "Bologna BO" — the trailing code
 *   3. `Address (Formatted)` "…, 40133 Bologna BO" — the trailing code
 *   4. `Postcode`            CAP ranges are province-specific in Italy
 *
 * ─── NOTHING IS SILENTLY DROPPED ──────────────────────────────────────────
 * Excluded rows go to their own CSV with a `Exclusion Reason` column. A row
 * whose province cannot be resolved at all is NOT treated as out-of-region —
 * it is reported as unresolved, because "we don't know" and "it's foreign"
 * are different answers and only one of them is safe to delete.
 *
 * Usage:
 *   node scripts/icp-region-filter.mjs --in export.csv --out in-region.csv
 *   node scripts/icp-region-filter.mjs --in export.csv --out in-region.csv --split-dir ./per-provincia
 */

import { createHash } from 'node:crypto';
import {
    accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
    realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { escapeField, isEmptyCell, parseCsv, toCsv } from './icp-geo-enrich.mjs';

const USAGE = `Usage: node scripts/icp-region-filter.mjs --in <csv> --out <csv> [options]

  --in <path>          source CSV                                    [required]
  --out <path>         in-region rows                                [required]
  --excluded <path>    out-of-region + unresolved rows, with a reason
                                                  [default <out>.excluded.csv]
  --split-dir <dir>    also write one CSV per province into this dir
                       Keep .icp-region-filter.json with the generated files.
                       Exit 3 means stale files remain. Use only the listed
                       splits. Exit 2 indicates an error.
  --keep-unresolved <0|1>  1 = keep rows whose province cannot be resolved
                           in the main output rather than excluding them  [default 0]`;

/** The nine, with their codes and the CAP ranges that identify them. */
export const ER_PROVINCES = [
    { code: 'PC', name: 'Piacenza', long: 'Provincia di Piacenza', caps: [[29000, 29999]] },
    { code: 'PR', name: 'Parma', long: 'Provincia di Parma', caps: [[43000, 43999]] },
    { code: 'RE', name: 'Reggio Emilia', long: 'Provincia di Reggio Emilia', caps: [[42000, 42999]] },
    { code: 'MO', name: 'Modena', long: 'Provincia di Modena', caps: [[41000, 41999]] },
    { code: 'BO', name: 'Bologna', long: 'Città Metropolitana di Bologna', caps: [[40000, 40999]] },
    { code: 'FE', name: 'Ferrara', long: 'Provincia di Ferrara', caps: [[44000, 44999]] },
    { code: 'RA', name: 'Ravenna', long: 'Provincia di Ravenna', caps: [[48000, 48999]] },
    { code: 'FC', name: 'Forlì-Cesena', long: 'Provincia di Forlì-Cesena', caps: [[47000, 47799]] },
    { code: 'RN', name: 'Rimini', long: 'Provincia di Rimini', caps: [[47800, 47999]] }
];

const BY_CODE = new Map(ER_PROVINCES.map(p => [p.code, p]));

/** Strip accents and case so "Forlì-Cesena" matches "forli-cesena". */
function fold(s) {
    return String(s || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const NAME_INDEX = new Map();
for (const p of ER_PROVINCES) {
    NAME_INDEX.set(fold(p.name), p);
    NAME_INDEX.set(fold(p.long), p);
    // "Reggio nell'Emilia" is the comune's official name; the province is
    // "Reggio Emilia". Both appear in Google's strings.
    if (p.code === 'RE') NAME_INDEX.set(fold("Reggio nell'Emilia"), p);
}

/** Trailing two-letter province code, as in "Bologna BO" or "…, 40133 Bologna BO". */
function trailingCode(text) {
    const m = String(text || '').trim().match(/\b([A-Z]{2})$/);
    return m ? m[1] : null;
}

function provinceFromCap(postcode) {
    const n = Number(String(postcode || '').trim());
    if (!Number.isFinite(n) || n < 1000) return null;
    // San Marino's CAPs (4789x) fall inside the Rimini band, so CAP is the
    // LAST fallback and is only ever consulted after the Country Code check
    // has already removed foreign rows. Resolving from a CAP alone would hand
    // San Marino a Rimini label.
    for (const p of ER_PROVINCES) {
        for (const [lo, hi] of p.caps) if (n >= lo && n <= hi) return p;
    }
    return null;
}

/**
 * Resolve a row's Emilia-Romagna province.
 * @returns {{province: object|null, via: string}} `via` names the source that
 *   answered, so the report can show how much each fallback carried.
 */
export function resolveProvince(row, header) {
    const get = (col) => {
        const i = header.indexOf(col);
        return i === -1 ? '' : (row[i] ?? '');
    };

    const raw = String(get('Province')).trim();
    if (!isEmptyCell(raw)) {
        const byName = NAME_INDEX.get(fold(raw));
        if (byName) return { province: byName, via: 'Province' };
        const upper = raw.toUpperCase();
        if (BY_CODE.has(upper)) return { province: BY_CODE.get(upper), via: 'Province (code)' };
        // A non-empty province that is not one of the nine is a real answer:
        // the row is outside the region. Signalled with an explicit marker.
        return { province: null, via: 'Province (foreign)' };
    }

    for (const [col, label] of [['Comune', 'Comune'], ['Address (Formatted)', 'Address'], ['Address', 'Address']]) {
        const code = trailingCode(get(col));
        if (code && BY_CODE.has(code)) return { province: BY_CODE.get(code), via: label };
        if (code && !BY_CODE.has(code)) return { province: null, via: `${label} (foreign)` };
    }

    const byCap = provinceFromCap(get('Postcode'));
    if (byCap) return { province: byCap, via: 'Postcode' };

    return { province: null, via: 'unresolved' };
}

export function parseArgs(argv) {
    const out = { in: '', out: '', excluded: '', splitDir: '', keepUnresolved: 0 };
    const strings = new Set(['in', 'out', 'excluded', 'splitDir']);
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i].replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const val = argv[i + 1];
        if (val === undefined) throw new Error(`missing value for --${argv[i].replace(/^--/, '')}\n\n${USAGE}`);
        if (!(key in out)) throw new Error(`unknown flag --${argv[i].replace(/^--/, '')}\n\n${USAGE}`);
        out[key] = strings.has(key) ? val : Number(val);
    }
    if (!out.in || !out.out) throw new Error(`--in and --out are required\n\n${USAGE}`);
    if (!out.excluded) out.excluded = `${out.out}.excluded.csv`;
    return out;
}

/**
 * Split rows into in-region and excluded.
 * @returns {{header, kept, excluded, byProvince, reasons, via}}
 */
export function partition(header, rows, { keepUnresolved = false } = {}) {
    const ccIdx = header.indexOf('Country Code');
    const kept = [];
    const excluded = [];
    const byProvince = new Map();
    const reasons = {};
    const via = {};

    for (const row of rows) {
        const cc = ccIdx === -1 ? '' : String(row[ccIdx] || '').trim().toUpperCase();

        // A country code that says "not Italy" is the strongest signal there
        // is, and the cheapest: San Marino answered 'SM' on all 29 rows.
        if (cc && cc !== 'IT') {
            excluded.push([...row, `foreign country: ${cc}`]);
            reasons[`country ${cc}`] = (reasons[`country ${cc}`] || 0) + 1;
            continue;
        }

        const { province, via: source } = resolveProvince(row, header);
        via[source] = (via[source] || 0) + 1;

        if (province) {
            kept.push(row);
            const bucket = byProvince.get(province.code) || { province, rows: [] };
            bucket.rows.push(row);
            byProvince.set(province.code, bucket);
            continue;
        }

        if (source === 'unresolved') {
            // "We don't know" is not "it's foreign". Only one of those is safe
            // to delete, so this is reported separately either way.
            if (keepUnresolved) { kept.push(row); }
            else { excluded.push([...row, 'province unresolved']); }
            reasons['unresolved'] = (reasons['unresolved'] || 0) + 1;
            continue;
        }

        excluded.push([...row, `outside Emilia-Romagna (${source})`]);
        reasons['outside region'] = (reasons['outside region'] || 0) + 1;
    }

    return { kept, excluded, byProvince, reasons, via };
}

function fingerprint(stat, data) {
    return `${stat.dev}:${stat.ino}:${createHash('sha256').update(data).digest('hex')}`;
}

function claimOutput(file, claims) {
    const dir = realpathSync.native(path.dirname(file));
    const name = path.basename(file).normalize().toLowerCase();
    const prefix = `.icp-writer-${createHash('sha256').update(name).digest('hex')}-`;
    // Announce before looking for peers. Overlapping writers cannot both
    // pass this check, and a killed writer leaves no live owner to wait for.
    claims.push(mkdtempSync(path.join(dir, `${prefix}${process.pid}-`)));
    for (const entry of readdirSync(dir)) {
        if (!entry.startsWith(prefix)) continue;
        const pid = Number(entry.slice(prefix.length).match(/^(\d+)-.{6}$/)?.[1]);
        if (!pid || pid === process.pid) continue;
        try {
            process.kill(pid, 0);
        } catch (error) {
            if (error.code === 'ESRCH') continue;
            throw error;
        }
        throw new Error(`another export is writing ${file}`);
    }
}

function planOutputs(cfg, byProvince, claims) {
    const source = statSync(cfg.in, { bigint: true });
    const paths = new Map([[`${source.dev}:${source.ino}`, cfg.in]]);
    function check(file, writable = true) {
        const directory = path.dirname(file);
        const parent = statSync(directory, { bigint: true });
        const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
        // A missing file has no inode yet. Its parent may have several names.
        const key = stat ? `${stat.dev}:${stat.ino}`
            : `${parent.dev}:${parent.ino}:${path.basename(file).normalize().toLowerCase()}`;
        if (paths.has(key)) throw new Error(`conflicting paths: ${file} and ${paths.get(key)}`);
        paths.set(key, file);
        if (!parent.isDirectory() || file.endsWith(path.sep) || (stat && (!stat.isFile() || stat.nlink > 1n))) {
            throw new Error(`unsafe destination: ${file}`);
        }
        if (writable) accessSync(stat ? file : directory, constants.W_OK);
        return stat;
    }

    claimOutput(cfg.out, claims);
    claimOutput(cfg.excluded, claims);
    check(cfg.out);
    check(cfg.excluded);
    const active = [];
    const stale = [];
    if (!cfg.splitDir) return { active, stale };

    const dir = path.join(cfg.splitDir, '.');
    const dirStat = statSync(dir, { throwIfNoEntry: false });
    if (!dirStat) {
        // Reserve the first directory mkdir would create against both aggregates.
        let first = dir;
        while (!statSync(path.dirname(first), { throwIfNoEntry: false })) first = path.dirname(first);
        check(first);
        mkdirSync(dir, { recursive: true });
    } else if (!dirStat.isDirectory()) {
        throw new Error(`not a split directory: ${dir}`);
    }

    const registry = path.join(dir, '.icp-region-filter.json');
    claimOutput(registry, claims);
    const registryStat = check(registry, byProvince.size > 0);
    let owned = {};
    let registryId;
    if (registryStat) {
        const data = readFileSync(registry);
        registryId = fingerprint(registryStat, data);
        const record = JSON.parse(data.toString('utf8'));
        owned = record?.icpRegionFilter;
        if (!owned || typeof owned !== 'object' || Array.isArray(owned) || Object.keys(record).length !== 1 ||
            !Object.keys(owned).every(code => BY_CODE.has(code))) {
            throw new Error(`invalid split registry: ${registry}`);
        }
    }
    for (const { code, name } of ER_PROVINCES) {
        const file = path.join(dir, `${code}-${name.replace(/[^\w-]/g, '_')}.csv`);
        const bucket = byProvince.get(code);
        if (bucket) claimOutput(file, claims);
        const stat = check(file, !!bucket);
        if (!bucket) {
            if (stat) stale.push(file);
            continue;
        }
        const previous = stat && fingerprint(stat, readFileSync(file));
        const accepted = Array.isArray(owned[code]) ? owned[code] : [owned[code]];
        if (stat && !accepted.includes(previous)) {
            throw new Error(`unrecognized or edited split: ${file}. Use a new --split-dir.`);
        }
        active.push({ code, file, rows: bucket.rows, previous });
    }
    return { active, stale, registry, registryId, owned };
}

function publish(temp, file, previous) {
    const stat = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1n)) throw new Error(`unsafe destination: ${file}`);
    const current = stat && fingerprint(stat, readFileSync(file));
    if (current !== previous) {
        throw new Error(`destination changed during export: ${file}`);
    }
    if (stat) chmodSync(temp, Number(stat.mode & 0o777n));
    renameSync(temp, file);
}

function writeOutputs(cfg, header, kept, excluded, { registry, registryId, owned, active }) {
    const dir = active.length ? mkdtempSync(path.join(path.dirname(registry), '.icp-stage-')) : null;
    try {
        const pending = { ...owned };
        for (const { code, file, rows, previous } of active) {
            const temp = path.join(dir, path.basename(file));
            const csv = toCsv(header, rows);
            writeFileSync(temp, csv, { flag: 'wx' });
            owned[code] = fingerprint(statSync(temp, { bigint: true }), csv);
            pending[code] = previous ? [previous, owned[code]] : owned[code];
        }
        writeFileSync(cfg.out, toCsv(header, kept), 'utf8');
        writeFileSync(cfg.excluded, toCsv([...header, 'Exclusion Reason'], excluded), 'utf8');
        if (!active.length) return;

        function saveRegistry(entries) {
            const temp = path.join(dir, path.basename(registry));
            const data = JSON.stringify({ icpRegionFilter: entries }) + '\n';
            writeFileSync(temp, data, { flag: 'wx' });
            const nextId = fingerprint(statSync(temp, { bigint: true }), data);
            publish(temp, registry, registryId);
            registryId = nextId;
        }

        // A crash between renames leaves some old files and some new ones.
        // Record both exact identities before replacing the first split.
        saveRegistry(pending);
        for (const { file, previous } of active) {
            publish(path.join(dir, path.basename(file)), file, previous);
        }
        if (active.some(split => split.previous)) saveRegistry(owned);
    } finally {
        if (dir) rmSync(dir, { recursive: true, force: true });
    }
}

async function main() {
    const cfg = parseArgs(process.argv.slice(2));
    const { header, rows } = parseCsv(readFileSync(cfg.in, 'utf8'));
    console.log(`source      ${cfg.in}  (${rows.length} rows)`);

    const { kept, excluded, byProvince, reasons, via } = partition(header, rows, {
        keepUnresolved: !!cfg.keepUnresolved
    });

    const claims = [];
    let plan;
    try {
        plan = planOutputs(cfg, byProvince, claims);
        writeOutputs(cfg, header, kept, excluded, plan);
    } finally {
        for (const claim of claims) rmdirSync(claim);
    }

    console.log(`\nin region   ${kept.length}  →  ${cfg.out}`);
    console.log(`excluded    ${excluded.length}  →  ${cfg.excluded}`);
    if (Object.keys(reasons).length) {
        for (const [r, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) {
            console.log(`   ${String(n).padStart(5)}  ${r}`);
        }
    }

    console.log('\nby province');
    for (const p of ER_PROVINCES) {
        const bucket = byProvince.get(p.code);
        const n = bucket ? bucket.rows.length : 0;
        console.log(`   ${String(n).padStart(5)}  ${p.code}  ${p.long}`);
    }

    console.log('\nprovince resolved via');
    for (const [source, n] of Object.entries(via).sort((a, b) => b[1] - a[1])) {
        console.log(`   ${String(n).padStart(5)}  ${source}`);
    }

    for (const { file, rows } of plan.active) {
        console.log(`   wrote ${String(rows.length).padStart(5)}  ${file}`);
    }
    for (const file of plan.stale) console.error(`WARNING: stale split, left untouched. Do not use ${file}`);
    return plan.stale.length ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().then(c => process.exit(c)).catch(err => {
        console.error(`FAILED: ${err.message}`);
        process.exit(2);
    });
}

// Re-exported so the tests can round-trip without importing two modules.
export { escapeField, isEmptyCell, parseCsv, toCsv };

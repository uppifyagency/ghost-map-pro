#!/usr/bin/env node
/**
 * Fill the geographic columns of a Ghost Map Pro export offline, from the CID.
 *
 * ─── WHY THIS EXISTS ──────────────────────────────────────────────────────
 * The geo columns (Place ID, lat/lon, Comune, Province, Postcode, Country
 * Code, Category Names) come from `window.APP_INITIALIZATION_STATE`, which
 * `content/gmb/maps-state-watcher.js:170-177` documents as being populated
 * ONCE at document-load with the initial ~17-19 list cards. It is the only
 * source feeding that accumulator; cards scrolled in afterwards are enriched
 * by `content/gmb/detail-fetcher.js`, which extracts phone/address/website/
 * rating/reviews/hours and NO geo fields at all.
 *
 * So geo coverage is structurally `first-page cards / total cards`. Measured
 * on real exports: 24%, 44-49%, 37% — not an intermittent bug, just that
 * ratio moving with keyword and area density. No amount of extra scraping
 * phases changes it, and the `if (business.phone)` gate in the observer is
 * unrelated (it guards a fetch that returns no geo fields anyway).
 *
 * ─── WHAT THIS DOES INSTEAD ───────────────────────────────────────────────
 * `/maps/preview/place` answers 200 from the CID ALONE, unauthenticated, and
 * its response carries the whole geo subtree. Every exported row has a CID
 * (it is the dedup key), so a pass over the CSV takes geo coverage to ~100%
 * — deterministically, outside the browser, resumable, at a concurrency we
 * choose, and retroactively on exports already produced.
 *
 * Verified empirically before this script was written (three CIDs, three
 * provinces, all HTTP 200 ~13KB). The `pb` parameter must keep its FULL
 * shape; abbreviated forms return 400. fid/placeId/lat/lng inside it may be
 * blank, which is what lets the CID alone suffice.
 *
 * ─── PATHS, RELATIVE TO response[6] ───────────────────────────────────────
 *   city         [166]        "Cesenatico FC"    → Comune
 *   postcode     [183][1][4]  "47042"            → Postcode
 *   province     [183][1][5]  "Provincia di …"   → Province
 *   countryCode  [183][1][6]  "IT"               → Country Code
 *   latitude     [9][2]                          → Latitude
 *   longitude    [9][3]                          → Longitude
 *   placeId      [78]         "ChIJ…"            → Place ID
 *   kgId         [89]         "/g/1tg09z92"      → Knowledge Graph ID
 *   addressFmt   [39]                            → Address (Formatted)
 *   timezone     [30]         "Europe/Rome"      → Timezone
 *   categoryNames[13]         ["Architetto", …]  → Category Names
 *
 * These match `maps-state-watcher.js` EXCEPT countryCode: the watcher reads
 * it at [243], which this response leaves absent on some places and present
 * on others (measured: absent on two Forlì-Cesena CIDs, present on a Bologna
 * one). [183][1][6] was present on all three, so it leads a fallback chain —
 * the same shape as the watcher's own `getFirstValid`.
 *
 * `adminRegions` ([245]) is absent from this response, so the Admin Regions
 * column is deliberately never written. Fabricating it from province+country
 * would put invented data in a column whose other rows are real.
 *
 * Usage:
 *   node scripts/icp-geo-enrich.mjs --in export.csv --out enriched.csv
 *   node scripts/icp-geo-enrich.mjs --in export.csv --out enriched.csv --limit 20 --report-only 1
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const USAGE = `Usage: node scripts/icp-geo-enrich.mjs --in <csv> --out <csv> [options]

  --in <path>          source CSV (a Ghost Map Pro export)          [required]
  --out <path>         destination CSV                              [required]
  --cache <path>       resumable response cache, JSONL     [default <in>.geocache.jsonl]
  --concurrency <n>    parallel requests                            [default 4]
  --delayMs <n>        pause after each request, per worker         [default 250]
  --timeoutMs <n>      per-request timeout                          [default 15000]
  --retries <n>        retries per CID on transient failure         [default 2]
  --overwrite <0|1>    1 = also replace non-empty cells             [default 0]
  --limit <n>          stop after n rows needing enrichment (0=all) [default 0]
  --report-only <0|1>  1 = measure and report, write nothing        [default 0]`;

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

/** The seven columns the ICP gate audit scores, plus the four that ride along. */
export const GEO_COLUMNS = [
    'Place ID', 'Latitude', 'Longitude', 'Comune', 'Province', 'Postcode',
    'Category Names', 'Country Code', 'Address (Formatted)', 'Timezone',
    'Knowledge Graph ID'
];

// ─── argument parsing ─────────────────────────────────────────────────────

export function parseArgs(argv) {
    const out = {
        in: '', out: '', cache: '', concurrency: 4, delayMs: 250, timeoutMs: 15000,
        retries: 2, overwrite: 0, limit: 0, reportOnly: 0
    };
    const strings = new Set(['in', 'out', 'cache']);
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i].replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const val = argv[i + 1];
        if (val === undefined) throw new Error(`missing value for --${argv[i].replace(/^--/, '')}\n\n${USAGE}`);
        if (!(key in out)) throw new Error(`unknown flag --${argv[i].replace(/^--/, '')}\n\n${USAGE}`);
        if (strings.has(key)) out[key] = val;
        else {
            const n = Number(val);
            if (!Number.isFinite(n)) throw new Error(`--${key} expects a number, got ${JSON.stringify(val)}`);
            out[key] = n;
        }
    }
    if (!out.in || !out.out) throw new Error(`--in and --out are required\n\n${USAGE}`);
    if (out.concurrency < 1) throw new Error('--concurrency must be at least 1');
    if (!out.cache) out.cache = `${out.in}.geocache.jsonl`;
    return out;
}

// ─── CSV, round-tripping ──────────────────────────────────────────────────

/**
 * RFC4180-ish parse. Handles quoted fields containing commas, newlines and
 * doubled quotes, which the export produces for `="…"` Excel guards on
 * Phone / Partita IVA / Codice Fiscale.
 */
export function parseCsv(text) {
    const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let i = 0;
    let sawAny = false;

    while (i < src.length) {
        const c = src[i];
        if (quoted) {
            if (c === '"') {
                if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
                quoted = false; i++; continue;
            }
            field += c; i++; continue;
        }
        if (c === '"') { quoted = true; sawAny = true; i++; continue; }
        if (c === ',') { row.push(field); field = ''; sawAny = true; i++; continue; }
        if (c === '\r') { i++; continue; }
        if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; sawAny = false; i++; continue; }
        field += c; sawAny = true; i++;
    }
    if (field !== '' || sawAny || row.length) { row.push(field); rows.push(row); }

    const header = rows.shift() || [];
    return { header, rows };
}

/** Quote only when required; doubling internal quotes round-trips `="…"`. */
export function escapeField(value) {
    const s = value == null ? '' : String(value);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header, rows) {
    const lines = [header.map(escapeField).join(',')];
    for (const r of rows) lines.push(r.map(escapeField).join(','));
    return `${lines.join('\n')}\n`;
}

// ─── the CID, and the request it builds ───────────────────────────────────

/**
 * Area Search stores the canonicalized short form
 * `https://www.google.com/maps/place/<slug>?cid=0x…%3A0x…`. Manual mode can
 * store the long `!1s0x…` form too, so both are accepted.
 */
export function parseCid(url) {
    if (!url || typeof url !== 'string') return null;
    const short = url.match(/[?&]cid=(0x[0-9a-f]+)(?:%3A|:)(0x[0-9a-f]+)/i);
    if (short) return `${short[1].toLowerCase()}:${short[2].toLowerCase()}`;
    const long = url.match(/!1s(0x[0-9a-f]+):(0x[0-9a-f]+)/i);
    if (long) return `${long[1].toLowerCase()}:${long[2].toLowerCase()}`;
    return null;
}

/**
 * The `pb` shape is copied from `content/gmb/detail-fetcher.js#buildDetailUrl`
 * with fid/placeId/lat/lng blank. Blanking the VALUES is fine; shortening the
 * SHAPE is not — abbreviated pb strings return HTTP 400 (measured).
 */
export function buildPreviewUrl(cid, { locale = 'it', country = 'it' } = {}) {
    const enc = encodeURIComponent(cid);
    const pb = `!1m21!1s${enc}`
        + '!3m9!1m3!1d11022!2d0!3d0!2m0!3m2!1i624!2i744!4f13.1'
        + '!4m2!3d0!4d0'
        + `!15m6!1m5!1s${enc}!4s!5s!6s0!7s0`
        + '!6splace';
    return `https://www.google.com/maps/preview/place?authuser=0&hl=${locale}&gl=${country}&pb=${pb}&q=place`;
}

// ─── extraction ───────────────────────────────────────────────────────────

const at = (node, path) => path.reduce((a, k) => (a == null ? a : a[k]), node);
const firstValid = (node, paths, validate) => {
    for (const p of paths) {
        const v = at(node, p);
        if (validate(v)) return v;
    }
    return null;
};

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isCoord = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 180;
const COUNTRY_RE = /^[A-Z]{2}$/;
const PLACE_ID_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Pull the geo fields out of a parsed `/maps/preview/place` body. Every field
 * is independently validated: a drifted index yields null rather than shipping
 * a type-correct-but-wrong value into the CSV, which is the same posture as
 * the drift canaries in `maps-state-watcher.js`.
 *
 * @returns {Record<string, string>} CSV-column-keyed strings, already in the
 *   exporter's serialization. Absent fields are omitted, not empty-stringed,
 *   so `mergeRow` can tell "no data" from "data that is empty".
 */
export function extractGeo(parsed) {
    const inner = parsed?.[6];
    if (inner == null || typeof inner !== 'object') return {};
    const out = {};

    const city = at(inner, [166]);
    if (isStr(city)) out['Comune'] = city;

    const postcode = at(inner, [183, 1, 4]);
    if (isStr(postcode)) out['Postcode'] = postcode;

    const province = at(inner, [183, 1, 5]);
    if (isStr(province)) out['Province'] = province;

    // [243] is the watcher's path but is absent on some places in THIS
    // response shape, so the chain leads with the one measured on all samples.
    const cc = firstValid(inner, [[183, 1, 6], [243], [184, 244]],
        (v) => typeof v === 'string' && COUNTRY_RE.test(v));
    if (cc) out['Country Code'] = cc;

    const lat = at(inner, [9, 2]);
    const lon = at(inner, [9, 3]);
    if (isCoord(lat) && isCoord(lon)) {
        // Matches background/data-exporter.js#serializeCoordinate.
        out['Latitude'] = lat.toFixed(7);
        out['Longitude'] = lon.toFixed(7);
    }

    const placeId = at(inner, [78]);
    if (isStr(placeId) && PLACE_ID_RE.test(placeId)) out['Place ID'] = placeId;

    const kgId = at(inner, [89]);
    if (isStr(kgId)) out['Knowledge Graph ID'] = kgId;

    const addr = at(inner, [39]);
    if (isStr(addr)) out['Address (Formatted)'] = addr;

    const tz = at(inner, [30]);
    if (isStr(tz)) out['Timezone'] = tz;

    const cats = at(inner, [13]);
    if (Array.isArray(cats)) {
        // Matches background/data-exporter.js#serializeCategoryNames.
        const joined = cats.filter(s => typeof s === 'string').map(s => s.replace(/[|]/g, '/')).join(' | ');
        if (joined) out['Category Names'] = joined;
    }

    return out;
}

// ─── merging ──────────────────────────────────────────────────────────────

/** A cell counts as empty when blank, whitespace, or the bare Excel guard. */
export function isEmptyCell(value) {
    if (value == null) return true;
    const s = String(value).trim();
    return s === '' || s === '=""';
}

/**
 * Write extracted values into one row. Default posture is fill-only: a cell
 * that already carries data is never touched, because the in-browser capture
 * saw the live place page and this response is a reconstruction. `--overwrite`
 * exists for repairing a known-bad column, not for routine runs.
 *
 * @returns {{filled: string[], conflicts: string[]}} conflicts are cells that
 *   held a DIFFERENT value and were left alone — the signal that one of the two
 *   sources has drifted, worth reporting rather than swallowing.
 */
export function mergeRow(row, header, geo, { overwrite = false } = {}) {
    const filled = [];
    const conflicts = [];
    for (const [column, value] of Object.entries(geo)) {
        const idx = header.indexOf(column);
        if (idx === -1) continue;
        const current = row[idx];
        if (isEmptyCell(current)) {
            row[idx] = value;
            filled.push(column);
        } else if (String(current).trim() !== String(value).trim()) {
            conflicts.push(column);
            if (overwrite) { row[idx] = value; filled.push(column); }
        }
    }
    return { filled, conflicts };
}

// ─── fetching ─────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * One CID → geo, with bounded retries. A 4xx other than 429 is definitive:
 * retrying repeats the same miss. Anything else (429, 5xx, timeout, network)
 * is transient and gets exponential backoff.
 */
export async function fetchGeo(cid, { timeoutMs, retries, fetchImpl = fetch } = {}) {
    const url = buildPreviewUrl(cid);
    let lastError = 'unknown';
    for (let attempt = 0; attempt <= retries; attempt++) {
        if (attempt > 0) await sleep(500 * 2 ** (attempt - 1));
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), timeoutMs);
        try {
            const res = await fetchImpl(url, {
                signal: ac.signal,
                headers: { 'user-agent': UA, 'accept-language': 'it-IT,it;q=0.9' }
            });
            const text = await res.text();
            if (!res.ok) {
                lastError = `http_${res.status}`;
                const transient = res.status === 429 || res.status >= 500;
                if (!transient) return { ok: false, error: lastError, permanent: true };
                continue;
            }
            let parsed 
            try {
                parsed = JSON.parse(text.replace(/^\)\]\}'\n?/, ''));
            } catch {
                lastError = 'unparseable_body';
                return { ok: false, error: lastError, permanent: true };
            }
            const geo = extractGeo(parsed);
            if (Object.keys(geo).length === 0) {
                return { ok: false, error: 'no_geo_in_response', permanent: true };
            }
            return { ok: true, geo };
        } catch (err) {
            lastError = err?.name === 'AbortError' ? 'timeout' : `network:${err?.message || err}`;
        } finally {
            clearTimeout(timer);
        }
    }
    return { ok: false, error: lastError, permanent: false };
}

// ─── reporting ────────────────────────────────────────────────────────────

export function fillRates(header, rows, columns = GEO_COLUMNS) {
    const out = {};
    for (const col of columns) {
        const idx = header.indexOf(col);
        if (idx === -1) continue;
        const filled = rows.reduce((n, r) => n + (isEmptyCell(r[idx]) ? 0 : 1), 0);
        out[col] = { filled, total: rows.length, pct: rows.length ? (100 * filled / rows.length) : 0 };
    }
    return out;
}

function printRates(label, before, after) {
    console.log(`\n${label}`);
    const width = Math.max(...Object.keys(before).map(k => k.length));
    for (const col of Object.keys(before)) {
        const b = before[col];
        const a = after ? after[col] : null;
        const line = `  ${col.padEnd(width)}  ${b.pct.toFixed(1).padStart(5)}%  (${b.filled}/${b.total})`;
        console.log(a ? `${line}  →  ${a.pct.toFixed(1).padStart(5)}%  (${a.filled}/${a.total})` : line);
    }
}

// ─── main ─────────────────────────────────────────────────────────────────

function loadCache(cachePath) {
    const cache = new Map();
    if (!existsSync(cachePath)) return cache;
    for (const line of readFileSync(cachePath, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
            const rec = JSON.parse(line);
            // A transient failure is NOT cached as final — it should be retried
            // on the next run, otherwise one network blip poisons a CID forever.
            if (rec.cid && (rec.ok || rec.permanent)) cache.set(rec.cid, rec);
        } catch { /* a torn last line from a killed run: ignore it */ }
    }
    return cache;
}

async function main() {
    const cfg = parseArgs(process.argv.slice(2));
    const t0 = Date.now();

    const { header, rows } = parseCsv(readFileSync(cfg.in, 'utf8'));
    const urlIdx = header.indexOf('Google Maps URL');
    if (urlIdx === -1) throw new Error(`no "Google Maps URL" column in ${cfg.in}`);

    const before = fillRates(header, rows);
    console.log(`source      ${cfg.in}  (${rows.length} rows, ${header.length} columns)`);
    printRates('fill rate, before', before, null);

    // Which rows actually need work, and which distinct CIDs that implies.
    const geoIdx = GEO_COLUMNS.map(c => header.indexOf(c)).filter(i => i !== -1);
    const needy = [];
    let noCid = 0;
    for (const row of rows) {
        const cid = parseCid(row[urlIdx]);
        if (!cid) { noCid++; continue; }
        const incomplete = cfg.overwrite || geoIdx.some(i => isEmptyCell(row[i]));
        if (incomplete) needy.push({ row, cid });
    }
    const targets = cfg.limit > 0 ? needy.slice(0, cfg.limit) : needy;
    const cache = loadCache(cfg.cache);
    const wanted = [...new Set(targets.map(t => t.cid))].filter(c => !cache.has(c));

    console.log(`\nrows needing enrichment  ${needy.length}${cfg.limit > 0 ? ` (capped at ${targets.length} by --limit)` : ''}`);
    console.log(`rows with no parseable CID  ${noCid}`);
    console.log(`distinct CIDs to fetch   ${wanted.length}  (${cache.size} already in ${cfg.cache})`);

    if (cfg.reportOnly) {
        console.log('\n--report-only 1: nothing fetched, nothing written.');
        return 0;
    }

    // Worker pool over the CID list. The browser is not involved, so the only
    // limit that matters is how hard we lean on the endpoint.
    let cursor = 0;
    let ok = 0;
    let failed = 0;
    const failureKinds = {};
    const workers = Array.from({ length: Math.min(cfg.concurrency, Math.max(1, wanted.length)) }, async () => {
        for (;;) {
            const idx = cursor++;
            if (idx >= wanted.length) return;
            const cid = wanted[idx];
            const res = await fetchGeo(cid, { timeoutMs: cfg.timeoutMs, retries: cfg.retries });
            const rec = { cid, ...res, at: new Date().toISOString() };
            cache.set(cid, rec);
            appendFileSync(cfg.cache, `${JSON.stringify(rec)}\n`);
            if (res.ok) ok++;
            else { failed++; failureKinds[res.error] = (failureKinds[res.error] || 0) + 1; }
            const done = ok + failed;
            if (done % 25 === 0 || done === wanted.length) {
                const rate = done / Math.max(1, (Date.now() - t0) / 1000);
                console.log(`  fetched ${done}/${wanted.length}  ok=${ok} failed=${failed}  ${rate.toFixed(1)}/s`);
            }
            if (cfg.delayMs > 0) await sleep(cfg.delayMs);
        }
    });
    await Promise.all(workers);

    // Merge. Done after all fetching so a killed run still leaves a usable
    // cache and the CSV is written once, whole, rather than half-updated.
    let rowsTouched = 0;
    const filledByColumn = {};
    const conflictsByColumn = {};
    for (const { row, cid } of targets) {
        const rec = cache.get(cid);
        if (!rec?.ok) continue;
        const { filled, conflicts } = mergeRow(row, header, rec.geo, { overwrite: !!cfg.overwrite });
        if (filled.length) rowsTouched++;
        for (const c of filled) filledByColumn[c] = (filledByColumn[c] || 0) + 1;
        for (const c of conflicts) conflictsByColumn[c] = (conflictsByColumn[c] || 0) + 1;
    }

    writeFileSync(cfg.out, toCsv(header, rows), 'utf8');

    const after = fillRates(header, rows);
    printRates('fill rate, before → after', before, after);
    console.log(`\nfetched      ok=${ok} failed=${failed}${Object.keys(failureKinds).length ? `  ${JSON.stringify(failureKinds)}` : ''}`);
    console.log(`rows touched ${rowsTouched}`);
    console.log(`cells filled ${JSON.stringify(filledByColumn)}`);
    if (Object.keys(conflictsByColumn).length) {
        console.log(`conflicts    ${JSON.stringify(conflictsByColumn)}`);
        console.log('             (cell already held a DIFFERENT value and was left alone —');
        console.log('              one of the two sources has drifted; --overwrite 1 to prefer this one)');
    }
    console.log(`written      ${cfg.out}`);
    console.log(`elapsed      ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return 0;
}

// Only run when invoked directly, so the tests can import the helpers.
// pathToFileURL, not string concatenation: this repo's path contains spaces,
// which import.meta.url percent-encodes and a template literal does not — the
// comparison silently failed and main() never ran.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().then(code => process.exit(code)).catch(err => {
        console.error(`FAILED: ${err.message}`);
        process.exit(2);
    });
}

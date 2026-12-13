#!/usr/bin/env node
/**
 * Run the whole Emilia-Romagna ICP campaign: nine province sourcing runs into
 * ONE IndexedDB, then a single website-scraping phase, then one export.
 *
 * ─── WHY ONE DATABASE AND NOT NINE EXPORTS ────────────────────────────────
 * The province radii overlap: 25 km from Rimini already reaches into
 * Forlì-Cesena (measured — Gatteo, Sant'Angelo). IndexedDB dedups by keyPath,
 * but only within one database, so nine separate profiles would produce nine
 * CSVs with the border businesses duplicated across them and no way to tell.
 * One persistent profile, one DB, one export; the `Province` column does the
 * segmentation afterwards.
 *
 * ─── WHY PHASE 2 RUNS ONCE, AT THE END ────────────────────────────────────
 * Website scraping is per-business, and a business found by two provinces is
 * one row. Running phase 2 per province would re-queue the border rows every
 * time. Once at the end, over the whole deduped DB, is both correct and
 * cheaper.
 *
 * ─── WHY ONE KEYWORD PER RUN, NOT ONE PROVINCE PER RUN ────────────────────
 * A single long run degrades badly, measured on the Piacenza run of 2026-08-27:
 * batches held ~200 s for the first 11, then collapsed to 837, 1234, 905, 979,
 * 1446 s. It is not throttling and not cards-per-search — the service worker
 * falls into a backlog it never recovers from. 32,886 `business_found` messages
 * arrived for 3,941 distinct businesses (each card reprocessed 8.3x, 76% of the
 * passes ending in `Already exists, nothing to merge`), and the message channel
 * timed out 8,400 times: zero timeouts in the first fifth of the run, then
 * ~1,400 per decile, steady. A fresh browser is fast again, every time.
 *
 * So each run has to stay inside the fast regime, which ended around 132
 * searches / 37 minutes. Splitting by TIME would be wrong: the grid has no
 * resume, so a second run would re-search the same points from the start.
 * Splitting by KEYWORD overlaps not at all — one keyword over one province's
 * grid is ~130-165 searches, right at the edge of the fast regime, and the nine
 * provinces still land in one deduped IndexedDB.
 *
 * ─── RESUMABILITY ─────────────────────────────────────────────────────────
 * Twenty-plus hours of sourcing will be interrupted. A JSON state file records
 * which provinces are done; a re-run skips them and picks up where it stopped.
 * The IndexedDB lives in the Chrome profile, so nothing sourced is ever lost
 * to a restart.
 *
 * Usage:
 *   node scripts/icp-campaign-run.mjs --profile ~/.gmp-icp-campaign-er
 *   node scripts/icp-campaign-run.mjs --profile … --tier T1 --only Bologna,Modena
 *   node scripts/icp-campaign-run.mjs --profile … --skipSourcing 1   (phase 2 + export only)
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const DRIVER = path.join(HERE, 'icp-area-run.mjs');
const MATRIX = path.join(HERE, 'icp-province-matrix.mjs');

const USAGE = `Usage: node scripts/icp-campaign-run.mjs --profile <dir> [options]

  --profile <dir>       persistent Chrome profile = the campaign's one DB  [required]
  --tier T1|T2|all      which ICP keyword tiers to source          [default all]
  --only <a,b,…>        restrict to these provinces (by name)       [default all nine]
  --state <path>        resume state file            [default <profile>/campaign-state.json]
  --out <path>          final CSV                    [default <repo>/icp-emilia-romagna.csv]
  --maxMinutes <n>      sourcing cap PER PROVINCE                   [default 180]
  --scrapeMinutes <n>   cap for the single phase-2 pass             [default 600]
  --parallelTabs <n>    tabs per batch                              [default 6]
  --keywordsPerRun <n>  keywords per driver run; keeps each run inside the
                        fast regime (see the header)                  [default 1]
  --skipSourcing <0|1>  1 = go straight to phase 2 + export         [default 0]
  --dryRun <0|1>        1 = print the plan and stop                 [default 0]`;

function parseArgs(argv) {
    const out = {
        profile: '', tier: 'all', only: '', state: '', out: path.join(REPO, 'icp-emilia-romagna.csv'),
        maxMinutes: 180, scrapeMinutes: 600, parallelTabs: 6, keywordsPerRun: 1,
        skipSourcing: 0, dryRun: 0
    };
    const strings = new Set(['profile', 'tier', 'only', 'state', 'out']);
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i].replace(/^--/, '');
        const val = argv[i + 1];
        if (val === undefined) throw new Error(`missing value for --${key}\n\n${USAGE}`);
        if (!(key in out)) throw new Error(`unknown flag --${key}\n\n${USAGE}`);
        if (strings.has(key)) out[key] = val;
        else {
            const n = Number(val);
            if (!Number.isFinite(n)) throw new Error(`--${key} expects a number`);
            out[key] = n;
        }
    }
    if (!out.profile) throw new Error(`--profile is required\n\n${USAGE}`);
    out.profile = path.resolve(out.profile.replace(/^~/, process.env.HOME || '~'));
    if (!out.state) out.state = path.join(out.profile, 'campaign-state.json');
    if (!['T1', 'T2', 'all'].includes(out.tier)) throw new Error('--tier must be T1, T2 or all');
    if (!Number.isInteger(out.keywordsPerRun) || out.keywordsPerRun < 1) {
        throw new Error('--keywordsPerRun must be a positive integer');
    }
    return out;
}

/** Split keywords into groups of `size`, preserving order. */
function chunk(items, size) {
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
}

/**
 * One work unit = one province x one keyword group. The key is what the state
 * file records as done, so an interrupted campaign resumes at the exact unit it
 * stopped on rather than re-running a whole province.
 */
function workUnits(provinces, keywords, keywordsPerRun) {
    const groups = chunk(keywords, keywordsPerRun);
    const units = [];
    for (const province of provinces) {
        for (const [index, group] of groups.entries()) {
            units.push({
                province,
                keywords: group,
                index,
                total: groups.length,
                key: `${province.province}::${group.join('+')}`
            });
        }
    }
    return units;
}

const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const log = (...a) => console.log(`[campaign ${stamp()}]`, ...a);

function loadState(p) {
    if (!existsSync(p)) return { done: [], startedAt: new Date().toISOString(), provinces: {} };
    try { return JSON.parse(readFileSync(p, 'utf8')); }
    catch { return { done: [], startedAt: new Date().toISOString(), provinces: {} }; }
}
function saveState(p, state) {
    const temp = `${p}.${process.pid}.tmp`;
    try {
        writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
        renameSync(temp, p);
    } finally {
        rmSync(temp, { force: true });
    }
}

/** Run the single-province driver as a child, streaming its output through. */
function runDriver(args) {
    return new Promise((resolve) => {
        const child = spawn(process.execPath, [DRIVER, ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
        child.on('exit', (code) => resolve(code ?? 1));
    });
}

async function main() {
    const cfg = parseArgs(process.argv.slice(2));
    mkdirSync(cfg.profile, { recursive: true });

    // The matrix owns the province list, the radii and the tier keywords, and
    // it validates each config against the real SECURITY_LIMITS in the source.
    const { PROVINCES, TIER_KEYWORDS } = await import(pathToFileURL(MATRIX).href);
    const keywords = cfg.tier === 'all'
        ? [...TIER_KEYWORDS.T1, ...TIER_KEYWORDS.T2]
        : [...TIER_KEYWORDS[cfg.tier]];

    const wanted = cfg.only
        ? cfg.only.split(',').map(s => s.trim()).filter(Boolean)
        : null;
    if (wanted) {
        const known = PROVINCES.map(p => p.province);
        const unknown = wanted.filter(w => !known.includes(w));
        if (unknown.length) throw new Error(`unknown province(s): ${unknown.join(', ')}\nknown: ${known.join(', ')}`);
    }

    const state = loadState(cfg.state);
    const provinces = PROVINCES.filter(p => !wanted || wanted.includes(p.province));
    const allUnits = workUnits(provinces, keywords, cfg.keywordsPerRun);
    const queue = allUnits.filter(u => !state.done.includes(u.key));

    log(`profile      ${cfg.profile}`);
    log(`state        ${cfg.state}`);
    log(`tier         ${cfg.tier}  (${keywords.length} keywords, ${cfg.keywordsPerRun} per run)`);
    log(`work units   ${queue.length} to run of ${allUnits.length}${state.done.length ? `, ${state.done.length} already done` : ''}`);
    log(`sourcing cap ${cfg.maxMinutes} min per unit`);

    if (cfg.dryRun) {
        for (const u of queue) {
            log(`  would source ${u.province.province} (radius ${u.province.radiusKm} km) x [${u.keywords.join(', ')}]`);
        }
        log(`  would then run phase 2 once (cap ${cfg.scrapeMinutes} min) and export to ${cfg.out}`);
        return 0;
    }

    // ─── sourcing, one province x keyword group at a time ─────────────────
    if (!cfg.skipSourcing) {
        if (queue.length) {
            delete state.finishedAt;
            delete state.finalExport;
        }
        let n = 0;
        for (const u of queue) {
            n += 1;
            log(`── sourcing ${u.province.province} (radius ${u.province.radiusKm} km) x [${u.keywords.join(', ')}] — unit ${n}/${queue.length} ──`);
            const t0 = Date.now();
            const code = await runDriver([
                '--profile', cfg.profile,
                '--city', u.province.province,
                '--radiusKm', String(u.province.radiusKm),
                '--spacingKm', '6.9',
                '--keywords', u.keywords.join(','),
                '--parallelTabs', String(cfg.parallelTabs),
                '--maxMinutes', String(cfg.maxMinutes),
                // Phase 2 is deferred to a single pass over the deduped DB.
                '--scrapeSites', '0',
                // Per-province checkpoint export, so a crash still leaves an
                // artifact. Later units of the same province overwrite it, which
                // is fine: every export is of the whole DB anyway.
                '--out', path.join(cfg.profile, `checkpoint-${u.province.province.replace(/[^\w-]/g, '_')}.csv`),
                '--swLog', path.join(cfg.profile, 'campaign-sw.log')
            ]);
            const mins = ((Date.now() - t0) / 60000).toFixed(1);

            state.provinces[u.key] = { exitCode: code, minutes: Number(mins), at: new Date().toISOString() };
            if (code === 0) {
                state.done.push(u.key);
                log(`✓ ${u.key} done in ${mins} min`);
            } else {
                // NOT marked done: a re-run retries this unit only. The rest of
                // the campaign is still worth sourcing, so it continues.
                log(`✗ ${u.key} exited ${code} after ${mins} min — left un-done, will retry on the next run`);
            }
            saveState(cfg.state, state);
        }
    } else {
        log('sourcing skipped by --skipSourcing 1');
    }

    // ─── one phase-2 pass + one export over the whole deduped DB ──────────
    log(`── phase 2 + export over the whole DB (cap ${cfg.scrapeMinutes} min) ──`);
    const code = await runDriver([
        '--profile', cfg.profile,
        '--skipSourcing', '1',
        '--scrapeSites', '1', '--scrapeMinutes', String(cfg.scrapeMinutes),
        '--out', cfg.out,
        '--swLog', path.join(cfg.profile, 'campaign-sw.log')
    ]);

    const incomplete = queue.filter(u => state.provinces[u.key]?.exitCode);
    const exitCode = code || (incomplete.length ? 3 : 0);
    state.finishedAt = new Date().toISOString();
    state.finalExport = { path: cfg.out, exitCode, partial: exitCode !== 0 };
    saveState(cfg.state, state);

    if (exitCode === 3) {
        log(`PARTIAL CSV written to ${cfg.out}.`);
        if (code === 3) log('Phase 2 incomplete. Run the campaign again to retry.');
        if (incomplete.length) log(`Retry ${incomplete.length} incomplete sourcing unit(s).`);
        return exitCode;
    }
    if (code !== 0) { log(`✗ phase 2 / export exited ${code}`); return code; }

    log(`✓ campaign export written to ${cfg.out}`);
    log('next: node scripts/icp-geo-enrich.mjs --in <that csv> --out <enriched csv>');
    log('then: node scripts/icp-gate-audit.mjs --in <enriched csv> --min-geo 90');
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().then(code => process.exit(code)).catch(err => {
        console.error(`FAILED: ${err.message}`);
        process.exit(2);
    });
}

export { chunk, parseArgs, workUnits };

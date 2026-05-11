#!/usr/bin/env node
/**
 * R1 (TIER B): Refresh `lib/data/browser-versions.js` from authoritative
 * upstream sources.
 *
 * Sources:
 *   - Chrome:  https://chromiumdash.appspot.com/fetch_releases?platform=Win64&channel=Stable
 *   - Firefox: https://product-details.mozilla.org/1.0/firefox_versions.json
 *   - Edge:    tracks Chromium → reuses Chrome majors
 *   - Safari:  no public release feed; left to manual edits (warned)
 *
 * Usage:
 *   node scripts/update-fingerprint-versions.mjs
 *   node scripts/update-fingerprint-versions.mjs --dry-run
 *   node scripts/update-fingerprint-versions.mjs --check    # exit 1 if stale
 *
 * Run frequency: monthly OR on every Chrome major release.
 *
 * Safety:
 *   - Writes a backup of the current file as
 *     `lib/data/browser-versions.js.bak.<timestamp>` before overwriting.
 *   - --dry-run prints the proposed file to stdout without touching disk.
 *   - --check returns non-zero if `lastUpdated` is more than 120 days old.
 *
 * Auth: none. The endpoints are public.
 *
 * Failure modes:
 *   - Network error → script exits 1, file unchanged
 *   - Upstream returns no releases → script exits 1
 *   - Major version detected as ≤ current → no-op (version moved backwards
 *     would only happen on upstream bug; refuse to "downgrade")
 */

import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TARGET = resolve(__dirname, '..', 'lib', 'data', 'browser-versions.js');

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const CHECK_ONLY = args.has('--check');
const VERBOSE = args.has('--verbose');

function log(...a) { console.log(...a); }
function warn(...a) { console.warn('[update-fingerprint-versions]', ...a); }
function fail(msg) { console.error('[update-fingerprint-versions] ERROR:', msg); process.exit(1); }

async function fetchJson(url) {
    if (VERBOSE) log(`  GET ${url}`);
    const r = await fetch(url, {
        headers: { 'User-Agent': 'ghost-map-pro/update-fingerprint-versions' }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${url}`);
    return r.json();
}

async function getChromeMajors() {
    // Returns last ~10 stable releases on Win64. We keep the 4 most-recent
    // distinct major numbers.
    const releases = await fetchJson(
        'https://chromiumdash.appspot.com/fetch_releases?platform=Win64&channel=Stable&num=20'
    );
    if (!Array.isArray(releases) || releases.length === 0) {
        throw new Error('chromiumdash returned no releases');
    }
    const majors = new Set();
    for (const r of releases) {
        const v = (r.version || '').split('.')[0];
        const m = parseInt(v, 10);
        if (!isNaN(m)) majors.add(m);
    }
    return [...majors].sort((a, b) => b - a).slice(0, 4);
}

async function getFirefoxMajors() {
    // product-details exposes LATEST_FIREFOX_VERSION + FIREFOX_ESR.
    const data = await fetchJson('https://product-details.mozilla.org/1.0/firefox_versions.json');
    const stable = parseInt(String(data.LATEST_FIREFOX_VERSION || '').split('.')[0], 10);
    const esr = parseInt(String(data.FIREFOX_ESR || '').split('.')[0], 10);
    if (isNaN(stable)) throw new Error('Mozilla product-details: missing LATEST_FIREFOX_VERSION');
    const majors = new Set([stable, stable - 1, stable - 2, isNaN(esr) ? stable - 3 : esr]);
    return [...majors].sort((a, b) => b - a).slice(0, 4);
}

function readCurrent() {
    try {
        const src = readFileSync(TARGET, 'utf8');
        // Lazy parse via a single regex, no need to actually `import`.
        const lastUpdated = (src.match(/lastUpdated:\s*'([^']+)'/) || [])[1];
        const chromeMajors = JSON.parse(
            (src.match(/chrome:\s*{\s*majors:\s*(\[[^\]]+\])/) || [])[1] || '[]'
        );
        const firefoxMajors = JSON.parse(
            (src.match(/firefox:\s*{\s*majors:\s*(\[[^\]]+\])/) || [])[1] || '[]'
        );
        return { lastUpdated, chromeMajors, firefoxMajors };
    } catch (e) {
        warn('Could not parse current file:', e.message);
        return { lastUpdated: null, chromeMajors: [], firefoxMajors: [] };
    }
}

function ageDays(isoDate) {
    if (!isoDate) return Infinity;
    const ms = Date.now() - new Date(isoDate).getTime();
    return ms / (1000 * 60 * 60 * 24);
}

function renderFile({ chromeMajors, firefoxMajors, edgeMajors }) {
    const today = new Date().toISOString().slice(0, 10);
    return `/**
 * R1 (TIER B): Browser version table.
 *
 * Source of truth for fingerprint generation. Refreshed by
 * \`scripts/update-fingerprint-versions.mjs\` against:
 *   - https://chromiumdash.appspot.com/fetch_releases?platform=Win64
 *   - https://product-details.mozilla.org/1.0/firefox_versions.json
 *   - Manual: Edge tracks Chromium; Safari tracks Apple stable
 *
 * Hand-edits between automated runs are fine — keep entries chronological
 * (newest at top within each browser block).
 */

export const BROWSER_VERSIONS = {
    lastUpdated: '${today}',
    chrome: {
        majors: ${JSON.stringify(chromeMajors)},
    },
    firefox: {
        majors: ${JSON.stringify(firefoxMajors)},
    },
    edge: {
        majors: ${JSON.stringify(edgeMajors)},
    },
    safari: {
        // Safari has no public release feed — manual update required.
        // Apple stable as of last manual edit:
        versions: [
            { major: 18, minor: 0, webkit: '618.1.15' },
            { major: 17, minor: 6, webkit: '605.1.15' },
            { major: 17, minor: 5, webkit: '605.1.15' }
        ]
    }
};

export default BROWSER_VERSIONS;
`;
}

// ─────────────────────────────────────────────────────────────────────────────

if (CHECK_ONLY) {
    const cur = readCurrent();
    const age = ageDays(cur.lastUpdated);
    if (age > 120) {
        console.error(`STALE: lib/data/browser-versions.js last updated ${Math.round(age)} days ago (> 120).`);
        process.exit(1);
    }
    log(`OK: browser-versions.js updated ${Math.round(age)} days ago.`);
    process.exit(0);
}

log('Fetching latest browser versions from upstream…');

let chromeMajors, firefoxMajors;
try {
    [chromeMajors, firefoxMajors] = await Promise.all([
        getChromeMajors(),
        getFirefoxMajors()
    ]);
} catch (e) {
    fail(`Upstream fetch failed: ${e.message}`);
}

const edgeMajors = [...chromeMajors]; // Edge tracks Chromium

const cur = readCurrent();
log('  Chrome  majors:', cur.chromeMajors,  '→', chromeMajors);
log('  Firefox majors:', cur.firefoxMajors, '→', firefoxMajors);
log('  Edge    majors:', cur.chromeMajors,  '→', edgeMajors);

// Sanity: refuse to "downgrade" the top major.
// SEC-12 FIX (2026-05-11): pre-fix called `Math.max(...chromeMajors)`
// without guarding empty / NaN-containing arrays. Two silent-failure
// modes were possible:
//   - `Math.max(...[])` = -Infinity → `-Inf < cur` is true → fail
//     correctly (this case was already safe by accident).
//   - `Math.max(...[NaN, ...])` = NaN → `NaN < cur` is FALSE → guard
//     skipped silently → script writes a fingerprint file containing
//     NaN majors. This is the actual bypass.
// Now: compute top explicitly, require finite numbers on BOTH sides
// before comparing, and bail with a specific error if the new fetch
// returned a non-finite top (parse failure upstream).
const newChromeTop = chromeMajors.length > 0 ? Math.max(...chromeMajors) : NaN;
const curChromeTop = cur.chromeMajors.length > 0 ? Math.max(...cur.chromeMajors) : NaN;
if (!Number.isFinite(newChromeTop)) {
    fail(`Chrome majors fetch returned no finite values (got ${JSON.stringify(chromeMajors)}). Refusing to write.`);
}
if (Number.isFinite(curChromeTop) && newChromeTop < curChromeTop) {
    fail(`Chrome top major moved backwards (${curChromeTop} → ${newChromeTop}). Refusing to write.`);
}

const next = renderFile({ chromeMajors, firefoxMajors, edgeMajors });

if (DRY_RUN) {
    log('\n--- DRY-RUN: proposed new file ---');
    log(next);
    log('--- END DRY-RUN (no files written) ---');
    process.exit(0);
}

// Backup current file
const backup = `${TARGET}.bak.${Date.now()}`;
copyFileSync(TARGET, backup);
log(`Backed up current to ${backup}`);

writeFileSync(TARGET, next, 'utf8');
log(`✅ Wrote ${TARGET}`);
log('Reminder: run `node tests/run-r1-node.mjs` to verify the pool is still coherent.');

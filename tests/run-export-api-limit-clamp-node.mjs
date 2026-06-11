/**
 * Forensic #4 (2026-06-11) — api_* exports silently truncated at 1000 records.
 *
 * Bug: exportAsCSV/Markdown/JSON asked queryBusinesses for limit:10000, but
 * normalizeQueryParams clamped EVERY limit to PAGINATION_DEFAULTS.maxLimit
 * (1000). No pagination loop existed, and the response still said
 * success:true — any api_* consumer lost everything past record 1000 with no
 * signal. (The user-facing data-exporter path was never affected.)
 *
 * Fix: normalizeQueryParams/queryBusinesses accept an internal { maxLimit }
 * override; the three exportAs* bulk paths pass Number.MAX_SAFE_INTEGER and
 * default to the FULL filtered set unless the caller passed an explicit limit.
 * The external api_query endpoint stays capped at 1000 (anti-flood).
 *
 * Layers (idiom of run-export-api-ssrf-ipv6-node.mjs):
 *   • REAL — normalizeQueryParams + applyPagination imported from production.
 *   • STATIC — the three exportAs* call sites actually use the override.
 *
 * Run: node tests/run-export-api-limit-clamp-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

// Stub chrome before importing ExportAPI.js (config.js init IIFE).
globalThis.chrome = globalThis.chrome || {
    runtime: {
        getManifest: () => ({ version: '1.0.0-test', update_url: 'https://test' })
    }
};

const { normalizeQueryParams, applyPagination } = await import('../lib/ExportAPI.js');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

console.log('\n━━━ REAL: normalizeQueryParams clamp semantics ━━━');
// External query endpoint behavior UNCHANGED: still clamped at 1000.
check('default path still clamps 10000 → 1000 (api_query stays capped)',
    normalizeQueryParams({ limit: 10000 }).limit, 1000);
check('default path: small limits untouched',
    normalizeQueryParams({ limit: 50 }).limit, 50);
// Bulk-export override: no clamp.
check('maxLimit override lets 10000 through',
    normalizeQueryParams({ limit: 10000 }, { maxLimit: Number.MAX_SAFE_INTEGER }).limit, 10000);
check('maxLimit override lets MAX_SAFE_INTEGER through (full-set export)',
    normalizeQueryParams({ limit: Number.MAX_SAFE_INTEGER }, { maxLimit: Number.MAX_SAFE_INTEGER }).limit,
    Number.MAX_SAFE_INTEGER);
check('explicit undefined opts behaves like default (defensive)',
    normalizeQueryParams({ limit: 10000 }, undefined).limit, 1000);

console.log('\n━━━ REAL: applyPagination beyond 1000 records ━━━');
const big = Array.from({ length: 4321 }, (_, i) => ({ id: i }));
const fullSet = applyPagination(big, Number.MAX_SAFE_INTEGER, 0);
check('full-set pagination returns ALL 4321 records', fullSet.data.length, 4321);
check('full-set pagination reports hasMore:false', fullSet.pagination.hasMore, false);
check('full-set pagination total is honest', fullSet.pagination.total, 4321);
const capped = applyPagination(big, 1000, 0);
check('capped pagination returns 1000 and signals hasMore (query endpoint honesty)',
    [capped.data.length, capped.pagination.hasMore], [1000, true]);

console.log('\n━━━ STATIC: the three exportAs* call sites use the override ━━━');
const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');
const overrideSites = (src.match(/\{\s*maxLimit:\s*Number\.MAX_SAFE_INTEGER\s*\}/g) || []).length;
checkTrue('3 call sites pass { maxLimit: Number.MAX_SAFE_INTEGER }',
    overrideSites === 3, `found ${overrideSites}, expected 3 (CSV, Markdown, JSON)`);
checkTrue('the silently-clamped call shape `{ ...params, limit: 10000 }` is gone',
    !/queryBusinesses\(\{\s*\.\.\.params,\s*limit:\s*10000\s*\}\)/.test(src));
checkTrue('exports honor an explicit caller limit (params.limit ?? full set)',
    (src.match(/limit:\s*params\.limit\s*\?\?\s*Number\.MAX_SAFE_INTEGER/g) || []).length === 3);

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

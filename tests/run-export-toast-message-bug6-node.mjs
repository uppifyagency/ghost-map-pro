/**
 * BUG-6 #6.3 (2026-07-07) — regression-gate the export toast message logic.
 *
 * rimanenze.md #6.3: ui/sidepanel.js exportCSV builds the "Exported N records
 * (M discarded out of radius)" toast from the POST-filter `count` and `discarded`
 * returned by data-exporter.exportData(). That UI logic was not regression-gated,
 * so a regression (e.g. dropping the discarded clause, or replacing `count ??`
 * with `count ||` — which would hide a truthful 0) would go unnoticed.
 *
 * sidepanel.js is a classic (non-module) script with no exports, so we extract the
 * PURE `buildExportToastMessage` function from source and eval it in isolation
 * (real behavioral coverage), plus a source-pin on the nullish-coalescing invariant.
 *
 * Run: node tests/run-export-toast-message-bug6-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    if (actual === expected) { pass++; console.log(`  ✅ ${label}`); }
    else { fail++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const ok = (label, cond, hint = '') => {
    if (cond) { pass++; console.log(`  ✅ ${label}`); }
    else { fail++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

const src = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');

// Extract the pure buildExportToastMessage(...) function body via brace matching.
const start = src.indexOf('function buildExportToastMessage');
if (start === -1) { console.log('  ❌ buildExportToastMessage not found in sidepanel.js'); process.exit(1); }
let depth = 0, i = src.indexOf('{', start), end = -1;
for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
}
const fnSrc = src.slice(start, end + 1);
// eslint-disable-next-line no-new-func
const buildExportToastMessage = new Function(`${fnSrc}; return buildExportToastMessage;`)();

console.log('\n=== BUG-6 #6.3: export toast message logic ===\n');

console.log('Behavioral (extracted pure function):');
eq('no discards → plain count', buildExportToastMessage(56, 0), '📤 Exported 56 records');
eq('with discards → surfaces the dropped count + reason',
    buildExportToastMessage(50, 6), '📤 Exported 50 records (6 discarded out of radius)');
eq('truthful zero written (all dropped) is shown, not hidden',
    buildExportToastMessage(0, 12), '📤 Exported 0 records (12 discarded out of radius)');
eq('zero written, zero discarded', buildExportToastMessage(0, 0), '📤 Exported 0 records');

console.log('\nSource-pin: the count fallback must be nullish-coalescing (?? not ||):');
{
    // `||` would replace a truthful 0 (every row dropped) with the pre-filter
    // stats.total — the exact lie BUG-6 closes. Pin `?? state.stats.total`.
    ok('exportCSV uses `response.count ?? state.stats.total` (not ||)',
        /response\.count\s*\?\?\s*state\.stats\.total/.test(src),
        'must be nullish-coalescing so 0 is not silently replaced');
    ok('discarded read from response.discarded', /response\.discarded\s*\|\|\s*0/.test(src));
    ok('exportCSV delegates to buildExportToastMessage',
        /showToast\(\s*buildExportToastMessage\(/.test(src));
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

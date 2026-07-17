/**
 * E1 🟠 + E3 🟡 + E5 🟡 — CSV/Markdown cell safety on the API-key export path
 * (lib/ExportAPI.js). Same records, same class as F8/BR-1, but the API surface
 * diverged from the UI surface (background/data-exporter.js):
 *
 *   E1: exportAsCSV emitted `b.rating || ''` / `b.reviews || ''` RAW — the only
 *       two data cells bypassing escapeCsvValue (data-exporter.js:392-393 escape
 *       them). Reopens the F8 column-shift/formula-injection on the API path.
 *   E3: Phone/P.IVA/C.F. used escapeCsvValue instead of the Excel formatters
 *       (data-exporter.js:362,366,367 use formatPhoneForCsv/formatPartitaIvaForCsv)
 *       → `01234567890` opens as `1234567890` in Excel via the API. Same record,
 *       different cell.
 *   E5: exportAsMarkdown escaped `|` on title/category ONLY — website/phone were
 *       raw → a `|` in a URL/phone shifts the Markdown table columns.
 *
 * exportAsCSV / exportAsMarkdown need IndexedDB, so — matching
 * run-export-api-status-filter-bug5-node.mjs — the ExportAPI wiring is source-
 * pinned; the new Markdown SSOT helper escapeMarkdownCell is executed directly.
 *
 * Run: node tests/run-export-api-cell-safety-e1-e3-e5-node.mjs
 * LAST-SYNCED: 2026-07-17 with lib/ExportAPI.js exportAsCSV/exportAsMarkdown and
 *   lib/exportSanitize.js.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

globalThis.chrome = globalThis.chrome || { runtime: { getManifest: () => ({ version: '1.0.0-test', name: 'test' }) } };

const exportSanitize = await import('../lib/exportSanitize.js');
const { escapeMarkdownCell } = exportSanitize;

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};
const eq = (label, actual, expected) => ok(label, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');

console.log('\n━━━ E5 root: escapeMarkdownCell SSOT (executable) ━━━\n');
ok('escapeMarkdownCell is exported from exportSanitize.js', typeof escapeMarkdownCell === 'function');
const md = typeof escapeMarkdownCell === 'function' ? escapeMarkdownCell : () => '__MISSING__';
eq('pipe `|` neutralised (column-shift killed)', md('a|b'), 'a/b');
eq('newline collapsed to space (row-break killed)', md('a\nb'), 'a b');
eq('null → empty string', md(null), '');
eq('undefined → empty string', md(undefined), '');

console.log('\n━━━ E1: exportAsCSV Rating/Reviews escaped (source-pin) ━━━\n');
ok('Rating cell routed through escapeCsvValue', /escapeCsvValue\(\s*b\.rating\s*\|\|\s*''\s*\)/.test(src),
    "expected escapeCsvValue(b.rating || '')");
ok('Reviews cell routed through escapeCsvValue', /escapeCsvValue\(\s*b\.reviews\s*\|\|\s*''\s*\)/.test(src),
    "expected escapeCsvValue(b.reviews || '')");

console.log('\n━━━ E3: Phone/P.IVA/C.F. use the Excel formatters (source-pin) ━━━\n');
ok('ExportAPI imports the phone-normalizer formatters',
    /import\s*\{[^}]*formatPhoneForCsv[^}]*formatPartitaIvaForCsv[^}]*\}\s*from\s*['\"]\.\/phone-normalizer\.js['\"]/.test(src)
    || (/formatPhoneForCsv/.test(src) && /import\s*\{[^}]*formatPartitaIvaForCsv[^}]*\}\s*from\s*['\"]\.\/phone-normalizer\.js['\"]/.test(src)));
ok('Phone cell uses formatPhoneForCsv(b.phone)', /formatPhoneForCsv\(\s*b\.phone\s*\)/.test(src));
ok('P.IVA cell uses formatPartitaIvaForCsv(b.partitaIva ...)', /formatPartitaIvaForCsv\(\s*b\.partitaIva/.test(src));
ok('C.F. cell uses formatPartitaIvaForCsv(b.codiceFiscale ...)', /formatPartitaIvaForCsv\(\s*b\.codiceFiscale/.test(src));

console.log('\n━━━ E5: exportAsMarkdown escapes ALL cells via the SSOT (source-pin) ━━━\n');
ok('ExportAPI imports escapeMarkdownCell from exportSanitize',
    /import\s*\{[^}]*escapeMarkdownCell[^}]*\}\s*from\s*['\"]\.\/exportSanitize\.js['\"]/.test(src));
ok('Markdown website cell escaped (was raw → column-shift)', /website\s*=\s*escapeMarkdownCell\(/.test(src));
ok('Markdown phone cell escaped (was raw → column-shift)', /phone\s*=\s*escapeMarkdownCell\(/.test(src));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

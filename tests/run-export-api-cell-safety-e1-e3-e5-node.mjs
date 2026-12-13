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
 * S12 UPDATE (2026-08-18): exportAsCSV no longer builds its own rows — it
 * delegates to background/data-exporter.js generateCSV (single CSV truth, see
 * tests/run-s12-export-api-csv-parity-node.mjs). E1 checks the exported cells.
 * E3 checks the generator's use of the Excel formatters.
 *
 * Run: node tests/run-export-api-cell-safety-e1-e3-e5-node.mjs
 * LAST-SYNCED: 2026-08-18 with lib/ExportAPI.js exportAsCSV/exportAsMarkdown,
 *   background/data-exporter.js generateCSV, and lib/exportSanitize.js.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { generateCSV } from '../background/data-exporter.js';
import { parseCsv } from '../scripts/icp-geo-enrich.mjs';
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

console.log('\n━━━ E1+E3 (post-S12): exportAsCSV delegates to the UI generator ━━━\n');
ok('exportAsCSV delegates: ExportAPI imports generateCSV from background/data-exporter.js',
    /import\s*\{[^}]*generateCSV[^}]*\}\s*from\s*['"]\.\.\/background\/data-exporter\.js['"]/.test(src),
    'the single-CSV-truth delegation (S12) must not be rolled back');
ok('the hand-rolled 13-column API header is gone',
    !/'Title',\s*'Category',\s*'Phone',\s*'Website',\s*'Email',\s*'Status',/.test(src));

console.log('\n━━━ E1: delegated generator escapes Rating/Reviews ━━━\n');
const { header, rows } = parseCsv(generateCSV([
    { title: 'Formula', rating: '=1+1', reviews: '@SUM(A1)' },
    { title: 'Comma', rating: '4,4', reviews: '1,234' },
    { title: 'Zero', reviews: 0 },
]));
ok('commas stay within cells', rows.every(row => row.length === header.length));
eq('Rating neutralises formulas and preserves commas',
    rows.map(row => row[header.indexOf('Rating')]), ["'=1+1", '4,4', '']);
eq('Reviews neutralises formulas and preserves commas and zero',
    rows.map(row => row[header.indexOf('Reviews')]), ["'@SUM(A1)", '1,234', '0']);

console.log('\n━━━ E3: delegated generator uses the Excel formatters (source-pin) ━━━\n');
const genSrc = readFileSync(resolve(root, 'background/data-exporter.js'), 'utf8');
ok('generator imports the phone-normalizer formatters',
    /import\s*\{[^}]*formatPhoneForCsv[^}]*formatPartitaIvaForCsv[^}]*\}\s*from\s*['\"]\.\.\/lib\/phone-normalizer\.js['\"]/.test(genSrc));
ok('Phone cell uses formatPhoneForCsv(b.phone)', /formatPhoneForCsv\(\s*b\.phone\s*\)/.test(genSrc));
ok('P.IVA cell uses formatPartitaIvaForCsv(b.partitaIva ...)', /formatPartitaIvaForCsv\(\s*b\.partitaIva/.test(genSrc));
ok('C.F. cell uses formatPartitaIvaForCsv(b.codiceFiscale ...)', /formatPartitaIvaForCsv\(\s*b\.codiceFiscale/.test(genSrc));

console.log('\n━━━ E5: exportAsMarkdown escapes ALL cells via the SSOT (source-pin) ━━━\n');
ok('ExportAPI imports escapeMarkdownCell from exportSanitize',
    /import\s*\{[^}]*escapeMarkdownCell[^}]*\}\s*from\s*['\"]\.\/exportSanitize\.js['\"]/.test(src));
ok('Markdown website cell escaped (was raw → column-shift)', /website\s*=\s*escapeMarkdownCell\(/.test(src));
ok('Markdown phone cell escaped (was raw → column-shift)', /phone\s*=\s*escapeMarkdownCell\(/.test(src));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

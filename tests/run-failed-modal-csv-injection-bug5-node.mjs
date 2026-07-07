/**
 * BUG-5 #5.4 (2026-07-07) — the failed-list CSV export must neutralize formula
 * injection, like every other export path.
 *
 * ui/failed-modal.js builds a client-side CSV (Business Name / Website / Phone /
 * Category / Error Reason / Maps URL). Business Name / Website / Error Reason are
 * site-controlled free text. escapeCsvField previously only doubled quotes and
 * flattened newlines — a value starting with = + - @ was written verbatim inside
 * the manual "…" wrapper, so a spreadsheet would EXECUTE it as a formula on open.
 *
 * failed-modal.js is a classic (non-module) script, so we extract the pure
 * escapeCsvField from source and eval it for real behavioral coverage.
 *
 * Run: node tests/run-failed-modal-csv-injection-bug5-node.mjs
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

const src = readFileSync(resolve(root, 'ui/failed-modal.js'), 'utf8');
const start = src.indexOf('function escapeCsvField');
if (start === -1) { console.log('  ❌ escapeCsvField not found'); process.exit(1); }
let depth = 0, i = src.indexOf('{', start), end = -1;
for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
}
// eslint-disable-next-line no-new-func
const escapeCsvField = new Function(`${src.slice(start, end + 1)}; return escapeCsvField;`)();

console.log('\n=== BUG-5 #5.4: failed-modal CSV formula-injection guard ===\n');

console.log('Formula triggers are neutralized with a leading apostrophe:');
for (const payload of ['=cmd|\'/c calc\'!A1', '+1+2', '-2+3', '@SUM(A1)', '=HYPERLINK("http://evil","x")']) {
    const out = escapeCsvField(payload);
    ok(`"${payload.slice(0, 18)}…" → apostrophe-guarded`, out.startsWith("'" + payload[0]),
        `got ${JSON.stringify(out)}`);
    ok(`  …and no longer starts a live formula`, !/^[=+\-@]/.test(out));
}

console.log('\nNormal values and CSV mechanics preserved:');
eq('plain text unchanged', escapeCsvField('Trattoria da Mario'), 'Trattoria da Mario');
eq('internal quotes doubled', escapeCsvField('the "best" bar'), 'the ""best"" bar');
eq('newlines flattened to space', escapeCsvField('line1\nline2'), 'line1 line2');
eq('empty → empty', escapeCsvField(''), '');
eq('a value that merely CONTAINS = (not leading) is untouched', escapeCsvField('a=b'), 'a=b');

console.log('\nEnd-to-end: the wrapped cell decodes to a formula-neutral value (no column shift):');
{
    // Mirror the caller: csv += `"${escapeCsvField(x)}",`
    const cell = `"${escapeCsvField('=1+1')}"`;
    eq('wrapped cell is a single quoted field', cell, `"'=1+1"`);
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

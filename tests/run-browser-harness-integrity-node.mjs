/**
 * Forensic #6 (2026-06-11) — browser test harness integrity.
 *
 * Bug: tests/email-scraper.test.js imported background/email-scraper.js and
 * tests/sidepanel.test.js imported ui/sidepanel-debounce.js — both files
 * DELETED at HEAD. In a browser `type="module"` graph a single failed import
 * rejects the ENTIRE graph, so all 23 suites in tests/index.html silently
 * could not run. The Node runner masked it because it excludes *.test.js.
 *
 * This net is GENERIC, not a regression lock on those two imports: it walks
 * every static relative import reachable from tests/index.html (the suites
 * and, one level deep, what the suites import) and fails if any referenced
 * file does not exist. Any future module deletion that orphans a browser test
 * import turns this red in `npm test`.
 *
 * Run: node tests/run-browser-harness-integrity-node.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');
const testsDir = __dirname;

let passed = 0, failed = 0;
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// Static import specifiers: import ... from 'X'; import 'X'; export ... from 'X'.
// Only relative specifiers are checkable on disk (bare specifiers don't occur
// in this repo's browser graph).
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s+(?:[\s\S]*?from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g;

function extractImports(src) {
    const specs = [];
    let m;
    IMPORT_RE.lastIndex = 0;
    while ((m = IMPORT_RE.exec(src)) !== null) specs.push(m[1]);
    return specs;
}

// 1. Collect suite files imported by tests/index.html's module script.
const indexHtml = readFileSync(resolve(testsDir, 'index.html'), 'utf8');
const htmlImports = [...indexHtml.matchAll(/import\s+(?:\{[^}]*\}\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g)]
    .map(m => m[1]);
checkTrue(`tests/index.html declares browser suites (found ${htmlImports.length})`, htmlImports.length >= 20);

console.log('\n━━━ every file imported by tests/index.html exists ━━━');
const suiteFiles = [];
for (const spec of htmlImports) {
    const full = resolve(testsDir, spec);
    const ok = existsSync(full);
    checkTrue(`index.html → ${spec}`, ok, 'missing file rejects the WHOLE browser module graph');
    if (ok && spec.endsWith('.js')) suiteFiles.push(full);
}

console.log('\n━━━ every static import inside each suite exists ━━━');
for (const file of suiteFiles) {
    const src = readFileSync(file, 'utf8');
    const relName = file.slice(root.length + 1);
    for (const spec of extractImports(src)) {
        const full = resolve(dirname(file), spec);
        checkTrue(`${relName} → ${spec}`, existsSync(full),
            'stale import of a deleted module — re-point or remove the test');
    }
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

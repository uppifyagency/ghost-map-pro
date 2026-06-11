/**
 * Bulk Falsy-Defaults codemod — meta-test runner / lint policy
 *
 * Run: node tests/run-bulk-falsy-defaults-lint-node.mjs
 *
 * After 4 individual audits (Statistics, AutoScaler, jobQueue, SessionPool)
 * each found the SAME `options.X || default` defaults bug class, this
 * runner enforces a CODEBASE-WIDE policy: no `this.X = options.X || default`
 * for known bug-class files. The policy is a lint check that scans the
 * source files and asserts ZERO `||` defaults survive.
 *
 * Files in scope (audited in this session):
 *   • lib/Statistics.js          (Statistics audit, 9.12.9)
 *   • lib/AutoScaler.js          (AutoScaler audit, 9.12.10)
 *   • background/jobQueue.js     (jobQueue audit, 9.12.11)
 *   • lib/SessionPool.js         (SessionPool audit, 9.12.12)
 *   • lib/SystemMonitor.js       (this codemod, 9.12.13)
 *   • lib/RequestContext.js      (this codemod, 9.12.13)
 *   • ui/animations.js           (this codemod, 9.12.13)
 *
 * Out-of-scope: defaults that DON'T match `this.X = options.X || lit`
 * (e.g. CONFIG fallback chains, function arg defaults, Object spread
 * with defaults).
 *
 * If a future commit re-introduces the pattern in any of these files,
 * this lint catches it.
 *
 * LAST-SYNCED: 2026-05-09 with all 7 files above (post-codemod state).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}

const FILES_IN_SCOPE = [
    'lib/Statistics.js',
    'lib/AutoScaler.js',
    'background/jobQueue.js',
    'lib/SessionPool.js',
    'lib/SystemMonitor.js',
    // lib/RequestContext.js removed 2026-06-11 (FASE-1 PURGE: zero importers)
    'ui/animations.js'
];

// Lint regex: matches `this.<ident> = options.<ident> || <something>`
// where <something> is NOT a function call or method chain (those usually
// indicate intentional fallback chains, not defaults).
const LINT_PATTERN = /this\.\w+\s*=\s*options\.\w+\s*\|\|\s*[^;\n]+;/g;

console.log('\n=== Bulk Falsy-Defaults lint policy enforcement ===\n');
console.log(`Files in scope: ${FILES_IN_SCOPE.length}\n`);

for (const relPath of FILES_IN_SCOPE) {
    const filePath = join(repoRoot, relPath);
    let source;
    try { source = readFileSync(filePath, 'utf8'); }
    catch (e) {
        failed++;
        console.log(`  ❌ ${relPath}: file not readable`);
        continue;
    }

    // Find all matches
    const matches = [...source.matchAll(LINT_PATTERN)];
    if (matches.length === 0) {
        passed++;
        console.log(`  ✅ ${relPath}: 0 occurrences of \`this.X = options.X || ...\``);
    } else {
        failed++;
        console.log(`  ❌ ${relPath}: ${matches.length} occurrences found:`);
        matches.forEach(m => {
            const lineNum = source.slice(0, m.index).split('\n').length;
            console.log(`     line ${lineNum}: ${m[0].trim()}`);
        });
    }
}

// Cross-check: verify `??` is now used in target files (positive assertion)
console.log('\n=== Verify `??` adoption (sanity) ===\n');
for (const relPath of FILES_IN_SCOPE) {
    const filePath = join(repoRoot, relPath);
    const source = readFileSync(filePath, 'utf8');
    const nullishCount = (source.match(/this\.\w+\s*=\s*options\.\w+\s*\?\?\s*[^;\n]+;/g) || []).length;
    if (nullishCount > 0) {
        passed++;
        console.log(`  ✅ ${relPath}: ${nullishCount} occurrences of \`this.X = options.X ?? ...\` (post-fix)`);
    } else {
        // Only flag if the file SHOULD have any options.X defaults at all
        const totalOptDefaults = (source.match(/this\.\w+\s*=\s*options\.\w+/g) || []).length;
        if (totalOptDefaults > 0) {
            failed++;
            console.log(`  ❌ ${relPath}: 0 \`??\` adoption but ${totalOptDefaults} options.X assignments — incomplete`);
        } else {
            passed++;
            console.log(`  ✅ ${relPath}: no options.X defaults at all (vacuously OK)`);
        }
    }
}

console.log(`\n${passed}/${passed + failed} passed`);
process.exit(failed === 0 ? 0 : 1);

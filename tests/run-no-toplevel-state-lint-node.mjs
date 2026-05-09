/**
 * tests/run-no-toplevel-state-lint-node.mjs
 *
 * Detector for MV3 SW eviction-class bugs: top-level mutable state in
 * `background/*.js` files that survives module load but is LOST when
 * the service worker is evicted (Chrome MV3 contract: SW dies after ~30s
 * idle, all module-scope `let`/`var`/mutable `const` re-init to defaults
 * on next wake event).
 *
 * Run: node tests/run-no-toplevel-state-lint-node.mjs
 *
 * MODES:
 *   - INFORMATIONAL (default): list offenders + count, exit 0. Use during
 *     migration to chrome.storage.session via lib/swState.js.
 *   - ENFORCING (set GMP_LINT_NO_TOPLEVEL_STATE=1): exit 1 if any
 *     unmarked offender found. Use as CI gate AFTER all known offenders
 *     have been fixed or marked with `// SW-EVICTION-SAFE: <reason>`.
 *
 * MARKER: a line directly above the declaration containing
 *         `// SW-EVICTION-SAFE: <reason>` (or `/* SW-EVICTION-SAFE ... *​/`)
 *         exempts that declaration. The reason should explain why this
 *         particular state is safe (e.g. "constant config object", "lazy
 *         singleton restored from storage on init").
 *
 * SCOPE:
 *   - Only inspects `background/*.js` files (these run in the SW context).
 *   - Skips `tests/`, `lib/`, `ui/`, `content/`, `offscreen/` (different
 *     lifecycle: tests run once, lib is imported by SW + UI, ui/content/
 *     offscreen run in their own contexts where eviction semantics differ).
 *   - Skips `import` / `export` / `from` lines.
 *
 * CO-LOCATED docs:
 *   - lib/swState.js (the canonical fix pattern)
 *   - HANDOFF_ULTRAREVIEW_BLOCKS.md (28+ findings of this bug class)
 *   - HANDOFF_MV3_SW_STATE_AUDIT.md §4 (cross-cutting recipe)
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');
const targetDir = join(repoRoot, 'background');

const ENFORCING = process.env.GMP_LINT_NO_TOPLEVEL_STATE === '1';

// Files in background/ that are inspected.
async function listBackgroundFiles() {
    const entries = await readdir(targetDir, { withFileTypes: true });
    return entries
        .filter(e => e.isFile() && e.name.endsWith('.js'))
        .map(e => join(targetDir, e.name));
}

// Per-file source-line iterator with awareness of strings/comments.
// We do NOT do full JS parsing; instead a heuristic scan for top-level
// `let|var|const` declarations at column 0. This catches the bug class
// without depending on a parser. False positives are acceptable in
// informational mode and can be marked SW-EVICTION-SAFE.
//
// Rules:
//   - Match line starting with `let `, `var `, or `const ` at column 0.
//   - Exempt if previous non-empty line contains `SW-EVICTION-SAFE`.
//   - Exempt `import {...}` / `export ...` (handled before regex).
//   - Exempt frozen primitives if RHS is a literal `Number|String|Boolean`
//     wrapped in quotes/digits (constant config), e.g. `const X = 5;`,
//     `const Y = 'foo';`. A configurable but conservative literal-only
//     RHS check passes through these as benign.
const TOPLEVEL_RE = /^(let|var|const)\s+([A-Z_a-z][\w$]*)\s*=\s*(.+?);?\s*(?:\/\/.*)?$/;

const LITERAL_PRIMITIVE_RE = /^(?:-?\d+(?:\.\d+)?|true|false|null|'[^']*'|"[^"]*"|`[^`$]*`)$/;

function isPrimitiveLiteral(rhs) {
    return LITERAL_PRIMITIVE_RE.test(rhs.trim());
}

function isFunctionExpression(rhs) {
    // const fn = () => {...}, const fn = function {...}, const fn = async (...) => {}
    const trimmed = rhs.trim();
    return /^(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|\w+\s*=>)/.test(trimmed);
}

function isImportLine(line) {
    return /^(?:import|export|from)\b/.test(line.trim());
}

async function lintFile(filepath) {
    const content = await readFile(filepath, 'utf-8');
    const lines = content.split('\n');
    const offenders = [];
    const exempted = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // Skip imports/exports
        if (isImportLine(line)) continue;

        // Match top-level `let|var|const` (column 0, no indentation)
        const m = TOPLEVEL_RE.exec(line);
        if (!m) continue;

        const [, kind, name, rhs] = m;

        // Exempt: function expressions (callable, not state)
        if (isFunctionExpression(rhs)) continue;

        // Exempt: primitive literal constant (truly immutable)
        if (kind === 'const' && isPrimitiveLiteral(rhs)) continue;

        // Check for SW-EVICTION-SAFE marker on the previous non-empty
        // comment line (within 5 lines back).
        let exemptedReason = null;
        for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
            const prev = lines[j].trim();
            if (prev === '') continue;
            if (prev.includes('SW-EVICTION-SAFE')) {
                exemptedReason = prev;
                break;
            }
            // Stop at first non-comment, non-empty line
            if (!prev.startsWith('//') && !prev.startsWith('*') && !prev.startsWith('/*')) {
                break;
            }
        }

        const entry = {
            file: filepath.replace(repoRoot + '/', ''),
            line: i + 1,
            kind,
            name,
            rhs: rhs.length > 60 ? rhs.slice(0, 57) + '...' : rhs
        };

        if (exemptedReason) {
            exempted.push({ ...entry, reason: exemptedReason });
        } else {
            offenders.push(entry);
        }
    }

    return { offenders, exempted };
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

console.log(`\n📋 MV3 SW eviction-class state detector — ${ENFORCING ? 'ENFORCING' : 'INFORMATIONAL'}\n`);
console.log(`Scanning: ${targetDir.replace(repoRoot + '/', '')}/`);
console.log(`Exemption marker: // SW-EVICTION-SAFE: <reason>\n`);

const files = await listBackgroundFiles();
console.log(`Files: ${files.length}\n`);

const allOffenders = [];
const allExempted = [];

for (const f of files) {
    const { offenders, exempted } = await lintFile(f);
    if (offenders.length > 0) {
        console.log(`📂 ${f.replace(repoRoot + '/', '')}`);
        for (const o of offenders) {
            console.log(`   L${o.line}  ${o.kind} ${o.name} = ${o.rhs}`);
        }
        console.log('');
    }
    allOffenders.push(...offenders);
    allExempted.push(...exempted);
}

console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Total offenders: ${allOffenders.length}`);
console.log(`Marked SW-EVICTION-SAFE: ${allExempted.length}`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);

if (allOffenders.length === 0) {
    console.log('✅ All top-level state in background/ is either:');
    console.log('   - a primitive literal constant (immutable)');
    console.log('   - a function expression (callable)');
    console.log('   - or marked // SW-EVICTION-SAFE: <reason>\n');
    process.exit(0);
}

if (ENFORCING) {
    console.log('\n❌ FAIL: top-level mutable state found without SW-EVICTION-SAFE marker.');
    console.log('   Each of these can be lost when the SW is evicted by Chrome.');
    console.log('   Either wrap with createSessionState (lib/swState.js)');
    console.log('   or add `// SW-EVICTION-SAFE: <reason>` comment on the line above.');
    console.log('   See HANDOFF_ULTRAREVIEW_BLOCKS.md for migration guide.\n');
    process.exit(1);
}

console.log('\n⚠️  INFORMATIONAL ONLY (set GMP_LINT_NO_TOPLEVEL_STATE=1 to enforce).');
console.log('   Migration target: 0 unmarked offenders.');
console.log('   See HANDOFF_ULTRAREVIEW_BLOCKS.md merge train for fix plan.\n');
process.exit(0);

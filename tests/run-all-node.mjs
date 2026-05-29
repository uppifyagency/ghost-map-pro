/**
 * Node test-suite orchestrator.
 *
 *   node tests/run-all-node.mjs              # run every run-*.mjs runner in the tests tree
 *   node tests/run-all-node.mjs tests/runtime  # scope to a subdirectory
 *
 * The project historically had NO single entry point — the suite was a manual
 * `for f in tests/run-*.mjs; do node "$f"; done` loop, which (a) wasn't committed
 * and (b) missed runners in subdirectories like tests/runtime/. This orchestrator
 * formalizes it: recursive discovery, per-runner timeout (no hang can wedge CI),
 * sequential execution (runners touch shared fixtures — parallel would be flaky),
 * honest exit code (nonzero if ANY runner fails). Wired as `npm test`.
 *
 * It runs *.mjs runners only (the deterministic, headless ones). The browser
 * `*.test.js` files need an HTML runner and are out of scope here.
 */

import { readdirSync, statSync } from 'node:fs';
import { join, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TESTS_DIR = __dirname;
const REPO_ROOT = join(__dirname, '..');
const SELF = basename(fileURLToPath(import.meta.url));
const PER_RUNNER_TIMEOUT_MS = 60_000;

const scopeArg = process.argv[2]; // optional: limit to a subdir, e.g. "tests/runtime"
const scopeDir = scopeArg ? join(REPO_ROOT, scopeArg) : TESTS_DIR;

function discover(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.generated' || entry === 'fixtures') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) { out.push(...discover(full)); continue; }
    if (entry === SELF) continue;
    if (/^run-.*\.mjs$/.test(entry)) out.push(full);
  }
  return out;
}

const runners = discover(scopeDir).sort();
if (runners.length === 0) {
  console.error(`No run-*.mjs runners found under ${relative(REPO_ROOT, scopeDir) || '.'}`);
  process.exit(2);
}

console.log(`\nRunning ${runners.length} runner(s) under ${relative(REPO_ROOT, scopeDir) || 'tests'} …\n`);

const failures = [];
let passed = 0;
for (const file of runners) {
  const rel = relative(REPO_ROOT, file);
  const res = spawnSync(process.execPath, [file], {
    cwd: REPO_ROOT, encoding: 'utf8', timeout: PER_RUNNER_TIMEOUT_MS,
  });
  const timedOut = res.error && res.error.code === 'ETIMEDOUT';
  const ok = !timedOut && res.status === 0;
  if (ok) {
    passed++;
    console.log(`  ✅ ${rel}`);
  } else {
    const why = timedOut
      ? `timeout >${PER_RUNNER_TIMEOUT_MS / 1000}s`
      : `exit ${res.status}`;
    // last non-empty line of output, for a one-line reason
    const tail = ((res.stdout || '') + (res.stderr || ''))
      .split('\n').map(s => s.trim()).filter(Boolean).slice(-1)[0] || '';
    console.log(`  ❌ ${rel}  (${why})  ${tail.slice(0, 120)}`);
    failures.push({ rel, why });
  }
}

console.log(`\n────────────────────────────────────────`);
console.log(`SUITE: ${passed}/${runners.length} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`Failing runners:`);
  for (const f of failures) console.log(`  - ${f.rel} (${f.why})`);
}
process.exit(failures.length === 0 ? 0 : 1);

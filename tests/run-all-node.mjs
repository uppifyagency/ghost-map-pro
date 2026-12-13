/**
 * Node test-suite orchestrator.
 *
 *   node tests/run-all-node.mjs                  # every run-*.mjs runner in the tests tree
 *   node tests/run-all-node.mjs tests/runtime    # scope to a subdirectory
 *   node tests/run-all-node.mjs --jobs=1         # force sequential (default: one per CPU)
 *
 * Recursive discovery, per-runner timeout (no hang can wedge CI), a process
 * pool, and an honest exit code: nonzero if ANY runner fails. Wired as
 * `npm test`.
 *
 * Runners are separate processes and share no writable path: the ones that
 * write use mkdtemp, and the replay baselines are only rewritten under
 * GMP_UPDATE_BASELINE=1. That is what makes the pool safe.
 *
 * Runner exit codes: 0 pass, 77 skip (a precondition such as a private
 * fixture is absent; the runner prints `SKIP: <reason>`), anything else fail.
 *
 * It runs *.mjs runners only (the deterministic, headless ones). The browser
 * `*.test.js` files need an HTML runner and are out of scope here.
 */

import { readdirSync, statSync } from 'node:fs';
import { join, relative, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TESTS_DIR = __dirname;
const REPO_ROOT = join(__dirname, '..');
const SELF = basename(fileURLToPath(import.meta.url));
const PER_RUNNER_TIMEOUT_MS = 60_000;
const SKIP_EXIT_CODE = 77;

const args = process.argv.slice(2);
const jobsArg = args.find(a => a.startsWith('--jobs='));
const jobs = jobsArg ? Number(jobsArg.slice('--jobs='.length)) : availableParallelism();
if (!Number.isInteger(jobs) || jobs < 1) {
  console.error(`--jobs must be a positive integer, got ${jobsArg}`);
  process.exit(2);
}
const scopeArg = args.find(a => !a.startsWith('--')); // optional subdir, e.g. "tests/runtime"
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

const lastLine = (text) => text.split('\n').map(s => s.trim()).filter(Boolean).slice(-1)[0] || '';

/** @returns {Promise<{rel: string, outcome: 'pass'|'skip'|'fail', why: string}>} */
function runOne(file) {
  const rel = relative(REPO_ROOT, file);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [file], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', d => { out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { out += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, PER_RUNNER_TIMEOUT_MS);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) return resolve({ rel, outcome: 'fail', why: `timeout >${PER_RUNNER_TIMEOUT_MS / 1000}s` });
      if (code === 0) return resolve({ rel, outcome: 'pass', why: '' });
      if (code === SKIP_EXIT_CODE) {
        const skipLine = out.split('\n').find(l => l.startsWith('SKIP:'));
        return resolve({ rel, outcome: 'skip', why: (skipLine || 'SKIP: no reason printed').slice(0, 160) });
      }
      // last non-empty line of output, for a one-line reason
      resolve({ rel, outcome: 'fail', why: `${signal ? `signal ${signal}` : `exit ${code}`}  ${lastLine(out).slice(0, 120)}` });
    });
  });
}

const runners = discover(scopeDir).sort();
if (runners.length === 0) {
  console.error(`No run-*.mjs runners found under ${relative(REPO_ROOT, scopeDir) || '.'}`);
  process.exit(2);
}

console.log(`\nRunning ${runners.length} runner(s) under ${relative(REPO_ROOT, scopeDir) || 'tests'}, ${jobs} at a time …\n`);

const results = new Array(runners.length);
let next = 0;
await Promise.all(Array.from({ length: Math.min(jobs, runners.length) }, async () => {
  while (next < runners.length) {
    const i = next++;
    results[i] = await runOne(runners[i]);
  }
}));

const ICON = { pass: '✅', skip: '⏭️ ', fail: '❌' };
for (const r of results) console.log(`  ${ICON[r.outcome]} ${r.rel}${r.why ? `  (${r.why})` : ''}`);

const by = (o) => results.filter(r => r.outcome === o);
const [passed, skipped, failed] = [by('pass'), by('skip'), by('fail')];
console.log(`\n────────────────────────────────────────`);
console.log(`SUITE: ${passed.length}/${runners.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
if (skipped.length) {
  console.log(`Skipped runners:`);
  for (const r of skipped) console.log(`  - ${r.rel}`);
}
if (failed.length) {
  console.log(`Failing runners:`);
  for (const r of failed) console.log(`  - ${r.rel} (${r.why})`);
}
process.exit(failed.length === 0 ? 0 : 1);

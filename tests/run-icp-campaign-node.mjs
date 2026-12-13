/**
 * Gate wrapper for the ICP campaign tooling tests.
 * Run: node tests/run-icp-campaign-node.mjs
 *
 * WHY THIS FILE EXISTS
 * `tests/run-all-node.mjs` discovers only `run-*.mjs`, so the campaign suites,
 * written as `node:test` files, would pass on demand while sitting OUTSIDE the
 * gate. This wrapper pulls every `tests/icp-*.test.mjs` in without renaming or
 * rewriting them.
 *
 * The verdict is the child's exit code. The TAP reporter is forced only for the
 * per-suite counts: Node's default reporter changed in v24 and no longer prints
 * `# pass N`, so parsing it made every suite look failed.
 */

import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SUITES = readdirSync(TESTS_DIR).filter(f => /^icp-.*\.test\.mjs$/.test(f)).sort();

let passed = 0;
let failed = 0;
const failures = [];

console.log(`\nICP campaign tooling (${SUITES.length} suites)\n`);

if (SUITES.length === 0) {
    console.log('  FAIL no tests/icp-*.test.mjs found');
    process.exit(1);
}

for (const suite of SUITES) {
    const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap', path.join(TESTS_DIR, suite)], { encoding: 'utf8' });
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    const count = (name) => out.match(new RegExp(`^# ${name} (\\d+)$`, 'm'))?.[1] ?? '?';
    const summary = `exit=${res.status} pass=${count('pass')} fail=${count('fail')}`;

    // A suite that registers no tests exits 0 too, and guards nothing.
    if (res.status === 0 && count('tests') !== '0') {
        passed++;
        console.log(`  ok   ${suite}  (${count('pass')} tests)`);
        continue;
    }
    failed++;
    failures.push(`${suite}: ${summary}`);
    console.log(`  FAIL ${suite}: ${summary}`);
    // Surface the failing assertions so the gate output is enough to debug.
    for (const line of out.split('\n')) {
        if (/^\s*not ok |^\s+(expected|actual|operator):|Error/.test(line)) console.log(`         ${line.trim()}`);
    }
}

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
for (const f of failures) console.log(`  - ${f}`);
process.exit(failed === 0 ? 0 : 1);

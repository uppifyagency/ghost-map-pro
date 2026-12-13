/**
 * Gate wrapper for the ICP campaign tooling tests.
 * Run: node tests/run-icp-campaign-node.mjs
 *
 * WHY THIS FILE EXISTS
 * `tests/run-all-node.mjs` discovers only `run-*.mjs`, so the three campaign
 * suites — written as `node:test` files — were passing on demand while sitting
 * OUTSIDE the gate. A test nobody runs is documentation, not a regression
 * guard. This wrapper pulls them in without renaming them or rewriting them
 * into the bespoke `check()` style.
 */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));

const SUITES = [
    'icp-geo-enrich.test.mjs',      // offline geo enrichment from the CID
    'icp-cache-resume.test.mjs',    // JSONL recovery across producer restarts
    'icp-region-filter.test.mjs',   // provincial segmentation + border exclusion
    'icp-gate-audit.test.mjs',      // per-column fill rate + gate predicate
    'icp-province-matrix.test.mjs', // the nine Emilia-Romagna province configs
    'icp-area-run.test.mjs',       // the SW script-cache purge and its blast radius
    'icp-campaign-run.test.mjs',   // province x keyword work units and resume
    'icp-site-signals.test.mjs',   // deterministic ICP funnel signals off a site
    'icp-vies-identity.test.mjs',  // legal identity, form and HQ from the VAT number
    'icp-cert-funnel.test.mjs',    // deterministic gates, observed score, call queue
    'icp-merge-exports.test.mjs',  // merging partial exports by CID, cell by cell
    'icp-mail-list.test.mjs'       // the one file letters get written from
];

let passed = 0;
let failed = 0;
const failures = [];

console.log('\nICP campaign tooling\n');

for (const suite of SUITES) {
    const full = path.join(TESTS_DIR, suite);
    if (!existsSync(full)) {
        failed++;
        failures.push(`${suite}: MISSING — the wrapper lists a suite that is not on disk`);
        console.log(`  FAIL ${suite}: missing`);
        continue;
    }
    const res = spawnSync(process.execPath, ['--test', full], { encoding: 'utf8' });
    const out = `${res.stdout || ''}${res.stderr || ''}`;
    const pass = Number((out.match(/^# pass (\d+)$/m) || [])[1] ?? 0);
    const fail = Number((out.match(/^# fail (\d+)$/m) || [])[1] ?? -1);

    if (res.status === 0 && fail === 0 && pass > 0) {
        passed++;
        console.log(`  ok   ${suite}  (${pass} assertions)`);
        continue;
    }
    failed++;
    failures.push(`${suite}: exit=${res.status} pass=${pass} fail=${fail}`);
    console.log(`  FAIL ${suite}: exit=${res.status} pass=${pass} fail=${fail}`);
    // Surface the actual failing assertions — a wrapper that hides them just
    // moves the debugging one level further away.
    for (const line of out.split('\n')) {
        if (/^not ok |^\s+(expected|actual|operator):|Error/.test(line)) console.log(`         ${line.trim()}`);
    }
}

console.log(`\n=== RESULT ===  passed=${passed}  failed=${failed}`);
if (failures.length) { for (const f of failures) console.log(`  - ${f}`); }
process.exit(failed === 0 ? 0 : 1);

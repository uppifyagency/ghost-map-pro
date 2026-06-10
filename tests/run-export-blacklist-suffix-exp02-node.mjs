/**
 * EXP-02 regression — export email blacklist must use SUFFIX-match, not
 * substring. With the old `domain.includes(d)` check, legitimate addresses
 * whose domain merely CONTAINS a blacklist entry (e.g. negoziowix.com vs the
 * `wix.co` entry) were silently dropped from CSV/MD exports.
 *
 * Tested against the REAL CONFIG blacklist (lib/config.js), which contains
 * `wix.com` / `wix.co` / `test.co` / `example.com` — so this pins the actual
 * production behavior, not a fixture.
 *
 * Run: node tests/run-export-blacklist-suffix-exp02-node.mjs
 */
import { cleanEmailsForCsv } from '../background/data-exporter.js';

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    if (actual === expected) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`); }
};

console.log('\n=== EXP-02: legitimate domains that merely CONTAIN a blacklist entry survive ===');
// `wix.co` and `wix.com` are blacklisted; these domains only contain that text.
eq("negoziowix.com survives (contains 'wix.co')", cleanEmailsForCsv('info@negoziowix.com'), 'info@negoziowix.com');
eq("ecotest.com survives (contains 'test.co')", cleanEmailsForCsv('buono@ecotest.com'), 'buono@ecotest.com');
eq('plain legit address survives', cleanEmailsForCsv('ok@realbar.it'), 'ok@realbar.it');

console.log('\n=== EXP-02: true blacklist hits are still dropped ===');
eq('exact blacklist domain dropped', cleanEmailsForCsv('spam@wix.com'), '');
eq('subdomain of blacklist domain dropped', cleanEmailsForCsv('noreply@sub.wix.com'), '');
eq('example.com placeholder dropped', cleanEmailsForCsv('hello@example.com'), '');

console.log('\n=== EXP-02: mixed list keeps the legit, drops the blacklisted ===');
eq('mixed list filtered correctly',
    cleanEmailsForCsv('info@negoziowix.com, spam@wix.com, ok@realbar.it, hello@example.com'),
    'info@negoziowix.com, ok@realbar.it');

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

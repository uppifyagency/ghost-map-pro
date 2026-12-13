/**
 * UI ↔ SW message-shape contract tests (EXP-03, UI-01, UI-02, UI-03).
 *
 * These four bugs share one root cause: the UI and the service worker drifted
 * on the SHAPE of a message/response, with no test pinning the contract on
 * BOTH ends. This runner reads the real source of the producer (SW) and the
 * consumer (UI) and asserts they agree on the field names — so renaming one
 * side without the other fails CI.
 *
 * Run: node tests/run-ui-sw-message-contracts-node.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const indexJs = read('background/index.js');
const failedModal = read('ui/failed-modal.js');
const sidepanel = read('ui/sidepanel.js');
const storageModal = read('ui/storage-modal.js');

let pass = 0, fail = 0;
const ok = (label, cond) => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}`); }
};

// Helper: does a window of `src` around the first `anchor` contain `needle`?
const near = (src, anchor, needle, span = 400) => {
    const i = src.indexOf(anchor);
    return i !== -1 && src.slice(i, i + span).includes(needle);
};

console.log('\n=== UI-01: retry_failed_businesses { success, count } / { noFailed } ===');
// Producer (SW) emits success/count and noFailed.
// The real producer runs in run-email-batch-node and email-panel-e2e.
for (const ui of [failedModal, sidepanel]) {
    ok('Retry reports both counts on partial success', ['partial', 'count', 'failed'].every(key => ui.includes('response.' + key)));
}
ok('SW returns { noFailed: true }', indexJs.includes('noFailed: true'));
// Consumer (failed-modal) reads the SAME shape.
ok('failed-modal reads response?.success', failedModal.includes('response?.success'));
ok('failed-modal reads response?.noFailed', failedModal.includes('response?.noFailed'));
ok("failed-modal no longer matches the dead 'retrying' shape", !failedModal.includes("=== 'retrying'"));
ok("failed-modal no longer matches the dead 'no_targets' shape", !failedModal.includes("=== 'no_targets'"));

console.log('\n=== UI-02: get_stats returns the flat getStatsWithQueue() object ===');
ok('storage-modal reads the flat response (statsResponse || {})', storageModal.includes('statsResponse || {}'));
ok('storage-modal no longer reads the non-existent .stats wrapper', !storageModal.includes('const stats = statsResponse?.stats'));
ok('SW get_stats returns getStatsWithQueue() (flat, with total)', near(indexJs, "case 'get_stats'", 'getStatsWithQueue()', 120));

console.log('\n=== UI-03: email_found broadcasts payload.email ===');
ok('SW broadcasts email under payload.email', near(indexJs, "action: 'email_found'", 'payload', 200) && near(indexJs, "action: 'email_found'", 'email:', 200));
ok('sidepanel feed reads message.payload?.email first', sidepanel.includes('message.payload?.email'));

console.log('\n=== EXP-03: main CSV export carries a UTF-8 BOM (Markdown does not) ===');
ok('downloadFile detects CSV by mime type', sidepanel.includes('/csv/i.test'));
ok('downloadFile prepends a BOM (\\uFEFF)', near(sidepanel, 'function downloadFile', '﻿', 600));

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

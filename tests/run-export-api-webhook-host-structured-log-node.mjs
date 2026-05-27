/**
 * DEBT-5 (2026-05-27) — webhook delivery structured logging.
 *
 * Audit on BUG-1 (CRITICAL CVE-918 SSRF) flagged that triggerWebhooks fired
 * `fetch(webhook.url)` without emitting any structured signal that could
 * help a SOC dev scan for malicious destinations retroactively. The
 * cleanupInvalidWebhooks() one-shot from NEW-2 removes pre-fix webhooks at
 * SW init, but a defender investigating "did this malicious webhook fire
 * before cleanup ran?" had no signal — only `logger.debug` aggregate
 * counters.
 *
 * Spec: each delivery (success / HTTP-failure / network-error) emits a
 * token-stable structured log line with these fields:
 *   - host=<webhook.url hostname>
 *   - event=<event type>
 *   - id=<webhook.id>
 *   - status=<HTTP status>   (success + HTTP-failure paths)
 *   - reason=<error name>    (network-error path, replaces status=)
 *   - ms=<delivery latency>
 *
 * Levels:
 *   - logger.info  on response.ok
 *   - logger.warn  on response.ok === false
 *   - logger.warn  on fetch throw / abort
 *
 * Privacy: only hostname is emitted — webhook URL path/query may contain
 * tokens / secrets (matches OBS-1 abort-reason precedent at line 1530).
 *
 * Run: node tests/run-export-api-webhook-host-structured-log-node.mjs
 */

// ─── Stub global env BEFORE importing ExportAPI.js ──────────────────────
const storage = { 'ghost_map_webhooks': [] };
globalThis.chrome = {
    runtime: { getManifest: () => ({ version: 'test', update_url: 'https://test' }) },
    storage: {
        local: {
            get: async (key) => ({ [key]: storage[key] }),
            set: async (obj) => { Object.assign(storage, obj); }
        }
    }
};

// Spy on console.log (logger.info forwarder) + console.warn (logger.warn).
const logged = { info: [], warn: [] };
const realLog = console.log;
const realWarn = console.warn;
console.log = (...args) => { logged.info.push(args.join(' ')); /* uncomment to debug: realLog(...args); */ };
console.warn = (...args) => { logged.warn.push(args.join(' ')); };

// Stub fetch — controllable per-call response sequence.
let fetchSequence = [];
globalThis.fetch = async (url, opts) => {
    const next = fetchSequence.shift();
    if (!next) throw new Error('TEST-FATAL: fetch called without queued response');
    if (next.throw) throw next.throw;
    return { ok: next.status >= 200 && next.status < 300, status: next.status };
};

const { triggerWebhooks, registerWebhook } = await import('../lib/ExportAPI.js');

let passed = 0, failed = 0;
function check(label, ok, detail = '') {
    if (ok) { passed++; realLog(`  ✅ ${label}`); }
    else { failed++; realLog(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

console.log = realLog;  // restore briefly for setup messages
realLog('\n🧪 DEBT-5: structured webhook delivery logging\n');

// ─── Seed storage with three test webhooks ──────────────────────────────
storage['ghost_map_webhooks'] = [
    { id: 'wh-success', url: 'https://hooks.slack.com/services/AAA', name: 'slack',
      events: ['business.added'], enabled: true,
      successCount: 0, failureCount: 0, lastTriggered: null, createdAt: Date.now() },
    { id: 'wh-fail-500', url: 'https://hooks.example.com/srv', name: 'example',
      events: ['business.added'], enabled: true,
      successCount: 0, failureCount: 0, lastTriggered: null, createdAt: Date.now() },
    { id: 'wh-net-err', url: 'https://broken.example.com/x', name: 'broken',
      events: ['business.added'], enabled: true,
      successCount: 0, failureCount: 0, lastTriggered: null, createdAt: Date.now() }
];

// ─── Case 1: SUCCESS path → logger.info with structured fields ──────────
realLog('━━━ Case 1: success (HTTP 200) → logger.info structured ━━━');
fetchSequence = [{ status: 200 }, { status: 500 }, { throw: new TypeError('ECONNREFUSED') }];
logged.info.length = 0; logged.warn.length = 0;
console.log = (...args) => { logged.info.push(args.join(' ')); };
console.warn = (...args) => { logged.warn.push(args.join(' ')); };

await triggerWebhooks('business.added', { id: 'biz-1' });

console.log = realLog; console.warn = realWarn;

const successLine = logged.info.find(l => /webhook delivered/.test(l));
check('logger.info fired exactly once for the success delivery',
    logged.info.filter(l => /webhook delivered/.test(l)).length === 1);
check('success log contains `host=hooks.slack.com`',
    /host=hooks\.slack\.com\b/.test(successLine || ''),
    `line=${successLine}`);
check('success log contains `event=business.added`',
    /event=business\.added\b/.test(successLine || ''));
check('success log contains `id=wh-success`',
    /id=wh-success\b/.test(successLine || ''));
check('success log contains `status=200`',
    /status=200\b/.test(successLine || ''));
check('success log contains `ms=<integer>`',
    /ms=\d+\b/.test(successLine || ''));
check('success log uses INFO level (NOT warn)',
    !logged.warn.some(l => /id=wh-success/.test(l)));

// ─── Case 2: HTTP-FAILURE path → logger.warn with status ────────────────
realLog('\n━━━ Case 2: HTTP 500 → logger.warn structured ━━━');
const failLine = logged.warn.find(l => /id=wh-fail-500/.test(l));
check('logger.warn fired once for HTTP-500 delivery',
    logged.warn.filter(l => /id=wh-fail-500/.test(l)).length === 1);
check('HTTP-fail log contains `webhook delivery FAILED`',
    /webhook delivery FAILED/.test(failLine || ''));
check('HTTP-fail log contains `host=hooks.example.com`',
    /host=hooks\.example\.com\b/.test(failLine || ''));
check('HTTP-fail log contains `status=500`',
    /status=500\b/.test(failLine || ''));
check('HTTP-fail log NOT logged as info (level discipline)',
    !logged.info.some(l => /id=wh-fail-500/.test(l)));

// ─── Case 3: NETWORK ERROR path → logger.warn with reason= ──────────────
realLog('\n━━━ Case 3: network throw → logger.warn with reason= ━━━');
const errLine = logged.warn.find(l => /id=wh-net-err/.test(l));
check('logger.warn fired once for network-error delivery',
    logged.warn.filter(l => /id=wh-net-err/.test(l)).length === 1);
check('error log contains `webhook delivery ERROR`',
    /webhook delivery ERROR/.test(errLine || ''));
check('error log contains `host=broken.example.com`',
    /host=broken\.example\.com\b/.test(errLine || ''));
check('error log uses `reason=` (not `status=`)',
    /reason=/.test(errLine || '') && !/status=/.test(errLine || ''),
    `line=${errLine}`);
check('error log reason includes ECONNREFUSED text',
    /reason=.*ECONNREFUSED/.test(errLine || ''));
check('error log contains `ms=<integer>`',
    /ms=\d+\b/.test(errLine || ''));

// ─── Case 4: privacy — URL path/query NOT in any log line ───────────────
realLog('\n━━━ Case 4: privacy — only hostname in logs, no path/query ━━━');
// All test URLs have paths (`/services/AAA`, `/srv`, `/x`); none should appear.
const allLines = [...logged.info, ...logged.warn].join('\n');
check('no log line contains `/services/AAA` (Slack path)',
    !/\/services\/AAA/.test(allLines));
check('no log line contains `/srv` (example path) — privacy',
    !/hooks\.example\.com\/srv\b/.test(allLines));

// ─── Case 5: token-stable shape — fields appear in declared order ───────
realLog('\n━━━ Case 5: token-stable field ordering (log parsers depend on it) ━━━');
const successOrder = /host=\S+\s+event=\S+\s+id=\S+\s+status=\d+\s+ms=\d+/;
check('success line field order: host event id status ms',
    successOrder.test(successLine || ''),
    `line=${successLine}`);
const httpFailOrder = /host=\S+\s+event=\S+\s+id=\S+\s+status=\d+\s+ms=\d+/;
check('HTTP-fail line field order: host event id status ms',
    httpFailOrder.test(failLine || ''));
const errOrder = /host=\S+\s+event=\S+\s+id=\S+\s+reason=\S+\s+ms=\d+/;
check('error line field order: host event id reason ms',
    errOrder.test(errLine || ''));

realLog(`\n━━━ Summary ━━━`);
realLog(`  ✅ Passed: ${passed}`);
realLog(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
if (failed > 0) process.exit(1);

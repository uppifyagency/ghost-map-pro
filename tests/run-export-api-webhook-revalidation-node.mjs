/**
 * NEW-2 (BUG-1 post-audit, 2026-05-27) — webhook validation re-application.
 *
 * Red Hat senior audit on the BUG-1 fix identified a gap: isValidWebhookUrl
 * runs only at REGISTRATION time (line 1165 registerWebhook). triggerWebhooks
 * (line 1450) fetch()-es webhook.url directly, with no re-check. Webhooks
 * registered under the old weaker IPv6 guard (pre-c34c93c) remain armed in
 * chrome.storage.local even after the fix deploys.
 *
 * Two-layer defense (this commit):
 *   1. cleanupInvalidWebhooks() — exported orchestration, called at SW init.
 *      Filters stored webhooks through current isValidWebhookUrl, persists
 *      cleaned set, logs each removal at WARN level for observability.
 *   2. triggerWebhooks fire-time guard — defensive re-check before fetch().
 *      Costs ~1µs per webhook (URL parse + 4 string ops). Skips invalid
 *      with structured log, never writes to storage (separation of concerns).
 *
 * Spec — _filterValidWebhooks(webhooks): pure function over an Array,
 * returns { valid: Array, removed: Array<{id, url}> }. The hot path uses it
 * with no side-effects; cleanupInvalidWebhooks composes with saveWebhooks.
 *
 * Run: node tests/run-export-api-webhook-revalidation-node.mjs
 */

// Stub chrome before importing ExportAPI.js. Minimal storage mock for the
// orchestration test below.
const storage = { 'ghost_map_webhooks': [] };
globalThis.chrome = {
    runtime: { getManifest: () => ({ version: '1.0.0-test', update_url: 'https://test' }) },
    storage: {
        local: {
            get: async (key) => ({ [key]: storage[key] }),
            set: async (obj) => { Object.assign(storage, obj); }
        }
    }
};

const m = await import('../lib/ExportAPI.js');
const _filterValidWebhooks = m._filterValidWebhooks_for_tests;
const cleanupInvalidWebhooks = m.cleanupInvalidWebhooks;

if (typeof _filterValidWebhooks !== 'function') {
    console.error('❌ FATAL: _filterValidWebhooks_for_tests export missing from lib/ExportAPI.js');
    process.exit(2);
}
if (typeof cleanupInvalidWebhooks !== 'function') {
    console.error('❌ FATAL: cleanupInvalidWebhooks export missing from lib/ExportAPI.js');
    process.exit(2);
}

let passed = 0, failed = 0;
function check(label, ok, detail = '') {
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); }
}

console.log('\n🧪 NEW-2: webhook re-validation (pure filter + orchestrated cleanup)\n');

// ═══════════════════════════════════════════════════════════════════════
// LAYER 1: _filterValidWebhooks(arr) — pure partition
// ═══════════════════════════════════════════════════════════════════════
console.log('━━━ _filterValidWebhooks pure partition ━━━');

const wh = (id, url) => ({ id, url, name: id, events: ['business.added'], enabled: true });

// Empty + all-valid baselines
{
    const r = _filterValidWebhooks([]);
    check('empty array → {valid:[], removed:[]}',
        Array.isArray(r.valid) && r.valid.length === 0 && Array.isArray(r.removed) && r.removed.length === 0);
}
{
    const input = [wh('w1', 'https://hooks.slack.com/services/X'), wh('w2', 'https://discord.com/api/webhooks/Y')];
    const r = _filterValidWebhooks(input);
    check('all-valid batch → all preserved, 0 removed',
        r.valid.length === 2 && r.removed.length === 0);
}

// LIB-2 regression: IPv4 banned URLs
{
    const input = [wh('w1', 'https://10.0.0.1/admin')];
    const r = _filterValidWebhooks(input);
    check('RFC1918 IPv4 → removed', r.valid.length === 0 && r.removed.length === 1 && r.removed[0].id === 'w1');
}
{
    const input = [wh('w1', 'https://127.0.0.1/x')];
    const r = _filterValidWebhooks(input);
    check('loopback IPv4 → removed', r.valid.length === 0 && r.removed.length === 1);
}
{
    const input = [wh('w1', 'https://169.254.169.254/latest/meta-data/')];
    const r = _filterValidWebhooks(input);
    check('AWS metadata IPv4 → removed', r.valid.length === 0 && r.removed.length === 1);
}

// BUG-1 ORIGINAL vectors: IPv6 mapped/NAT64
{
    const input = [wh('w1', 'https://[::ffff:127.0.0.1]/admin')];
    const r = _filterValidWebhooks(input);
    check('::ffff:127.0.0.1 (v4-mapped loopback) → removed',
        r.valid.length === 0 && r.removed.length === 1);
}
{
    const input = [wh('w1', 'https://[64:ff9b::a9fe:a9fe]/x')];
    const r = _filterValidWebhooks(input);
    check('NAT64 → AWS metadata → removed', r.valid.length === 0 && r.removed.length === 1);
}

// NEW-1 vectors: 6to4 / Teredo / fec0 / 2001:2
{
    const input = [wh('w1', 'https://[2002:a9fe:a9fe::1]/x')];
    const r = _filterValidWebhooks(input);
    check('6to4 → AWS metadata payload → removed',
        r.valid.length === 0 && r.removed.length === 1);
}
{
    const input = [wh('w1', 'https://[2001:0:53aa:64c:1c70:7e7:a9fe:a9fe]/x')];
    const r = _filterValidWebhooks(input);
    check('Teredo → removed', r.valid.length === 0 && r.removed.length === 1);
}
{
    const input = [wh('w1', 'https://[fec0::1]/x')];
    const r = _filterValidWebhooks(input);
    check('site-local fec0::/10 → removed', r.valid.length === 0 && r.removed.length === 1);
}

// HTTP (non-HTTPS) rejected
{
    const input = [wh('w1', 'http://hooks.slack.com/x')];
    const r = _filterValidWebhooks(input);
    check('HTTP non-HTTPS → removed', r.valid.length === 0 && r.removed.length === 1);
}

// Malformed URL → fail-closed remove
{
    const input = [wh('w1', 'not-a-url'), wh('w2', '')];
    const r = _filterValidWebhooks(input);
    check('malformed URL → removed (fail-closed)', r.valid.length === 0 && r.removed.length === 2);
}

// Mixed batch — correct partition
{
    const input = [
        wh('a', 'https://hooks.slack.com/services/X'),
        wh('b', 'https://10.0.0.1/admin'),
        wh('c', 'https://discord.com/api/webhooks/Y'),
        wh('d', 'https://[::ffff:169.254.169.254]/'),
        wh('e', 'https://[2002:7f00:1::1]/'),
    ];
    const r = _filterValidWebhooks(input);
    const validIds = r.valid.map(w => w.id).sort().join(',');
    const removedIds = r.removed.map(w => w.id).sort().join(',');
    check('mixed batch → correct partition (valid=a,c removed=b,d,e)',
        validIds === 'a,c' && removedIds === 'b,d,e',
        `valid=[${validIds}] removed=[${removedIds}]`);
}

// Defensive: non-array input → empty result
{
    const r1 = _filterValidWebhooks(null);
    const r2 = _filterValidWebhooks(undefined);
    const r3 = _filterValidWebhooks('not array');
    check('non-array inputs → safe empty result',
        r1.valid.length === 0 && r2.valid.length === 0 && r3.valid.length === 0);
}

// ═══════════════════════════════════════════════════════════════════════
// LAYER 2: cleanupInvalidWebhooks() — orchestration over chrome.storage
// ═══════════════════════════════════════════════════════════════════════
console.log('\n━━━ cleanupInvalidWebhooks orchestration ━━━');

// Reset storage with a malicious + benign mix
storage['ghost_map_webhooks'] = [
    wh('keep1', 'https://hooks.slack.com/services/X'),
    wh('drop1', 'https://[::ffff:169.254.169.254]/'),
    wh('keep2', 'https://discord.com/api/webhooks/Y'),
    wh('drop2', 'https://[2002:a9fe:a9fe::1]/'),
];

const r = await cleanupInvalidWebhooks();
check('orchestration returns shape {removed: Array, kept: number}',
    r && Array.isArray(r.removed) && typeof r.kept === 'number');
check('orchestration removed=2 kept=2', r.removed.length === 2 && r.kept === 2,
    `removed=${r.removed} kept=${r.kept}`);
check('storage now contains only valid entries',
    storage['ghost_map_webhooks'].length === 2 &&
    storage['ghost_map_webhooks'].every(w => w.id.startsWith('keep')));

// Idempotency: second call → no-op (already clean)
const r2 = await cleanupInvalidWebhooks();
check('second call → removed.length=0 kept=2 (idempotent)',
    r2.removed.length === 0 && r2.kept === 2);

// Empty storage → safe
storage['ghost_map_webhooks'] = [];
const r3 = await cleanupInvalidWebhooks();
check('empty storage → removed.length=0 kept=0',
    r3.removed.length === 0 && r3.kept === 0);

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);
if (failed > 0) process.exit(1);

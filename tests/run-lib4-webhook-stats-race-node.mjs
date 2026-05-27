/**
 * LIB-4 — ExportAPI.triggerWebhooks lost-update race on webhook.stats.
 *
 * Run: node tests/run-lib4-webhook-stats-race-node.mjs
 *
 * Bug (pre-fix): inside the Promise.allSettled batch, each per-webhook
 * callback mutates webhook.successCount / failureCount directly on the
 * snapshot returned by getWebhooks(). After allSettled, the function
 * calls saveWebhooks(webhooks) with the mutated snapshot. If two
 * triggerWebhooks() calls execute concurrently (two events firing in
 * the same tick), the second writer's saveWebhooks overwrites the
 * first writer's increments — a textbook lost-update.
 *
 * The pre-fix comment at lib/ExportAPI.js:849-854 explicitly acknowledges
 * this as deferred ("left for a follow-up scoped fix"). This IS that fix.
 *
 * Approach: aggregate deltas in a local Map during the parallel HTTP
 * batch (read-only on the snapshot). After Promise.allSettled, take
 * the same _webhookMutex used by register/unregister and apply the
 * deltas to a freshly-read array under the lock. The HTTP fetches
 * remain unserialised — only the counter merge is critical-region.
 *
 * Coverage:
 *   T1 — STATIC: inside the per-webhook map callback, no direct
 *        mutation of webhook.successCount++ / webhook.failureCount++.
 *   T2 — STATIC: triggerWebhooks invokes _webhookMutex.runExclusive
 *        (the merge happens under the mutex).
 *   T3 — STATIC: the post-batch merge re-reads webhooks via getWebhooks
 *        (cannot apply deltas to a stale snapshot).
 *   T4 — PURE LOGIC: simulate two concurrent batches; assert that the
 *        final successCount equals the sum of both batches' successes
 *        (pre-fix: equals only the LAST batch's contribution).
 *
 * LAST-SYNCED: 2026-05-27 with lib/ExportAPI.js (triggerWebhooks
 *   ~line 1473, deferred-fix note ~line 849, _webhookMutex ~line 855).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function checkEq(label, a, b) {
    const ok = JSON.stringify(a) === JSON.stringify(b);
    if (ok) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
}

console.log('\n━━━ LIB-4 STATIC: triggerWebhooks merges under mutex ━━━');
const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');

// Slice triggerWebhooks function body.
const triggerFn = src.match(/export async function triggerWebhooks\([\s\S]*?\n\}\n/);
checkTrue('triggerWebhooks extracted', !!triggerFn);
if (triggerFn) {
    const body = triggerFn[0];
    // Slice the per-webhook map callback (from `.map(async (webhook)` to the
    // closing `});` of that .map call).
    const mapCb = body.match(/\.map\(async \(webhook\) => \{[\s\S]*?^\s{8}\}\);/m)
              ?? body.match(/safeWebhooks\.map\(async[\s\S]*?\}\);/);

    checkTrue('per-webhook callback extracted', !!mapCb);
    if (mapCb) {
        const cb = mapCb[0];
        // T1: no direct mutation of webhook.successCount / failureCount in the loop
        checkTrue('no `webhook.successCount++` direct mutation in callback',
            !/webhook\.successCount\+\+/.test(cb),
            'LIB-4: lost-update race — defer stat mutation to post-batch merge');
        checkTrue('no `webhook.failureCount++` direct mutation in callback',
            !/webhook\.failureCount\+\+/.test(cb),
            'LIB-4: lost-update race — defer stat mutation to post-batch merge');
    }

    // T2: triggerWebhooks uses _webhookMutex.runExclusive somewhere (the merge)
    checkTrue('triggerWebhooks invokes _webhookMutex.runExclusive',
        /_webhookMutex\.runExclusive\(/.test(body),
        'LIB-4: merge must be serialised against register/unregister and concurrent triggers');

    // T3: post-batch merge re-reads webhooks via getWebhooks() inside the
    // mutex (so deltas don't apply to a stale snapshot).
    // Heuristic: getWebhooks is called more than once in the body (initial
    // snapshot + merge re-read).
    const getWebhooksCount = (body.match(/getWebhooks\(\)/g) || []).length;
    checkTrue('triggerWebhooks calls getWebhooks at least twice (snapshot + merge re-read)',
        getWebhooksCount >= 2,
        `LIB-4: merge must read latest persisted state, got ${getWebhooksCount} call(s)`);
}

// ── T4 PURE: simulate two concurrent batches, no lost update ──────────
console.log('\n━━━ T4 PURE: two concurrent batches, success counts summed ━━━');

class Mutex {
    constructor() { this._busy = Promise.resolve(); }
    runExclusive(fn) {
        const next = this._busy.then(() => fn());
        this._busy = next.catch(() => { });
        return next;
    }
}

function makeStore(initial) {
    let state = initial;
    return {
        get: async () => JSON.parse(JSON.stringify(state)),
        set: async (v) => {
            // Simulate a small async write window so the race can manifest if
            // the merge is not under the mutex.
            await new Promise(r => setTimeout(r, 5));
            state = JSON.parse(JSON.stringify(v));
        },
        peek: () => state,
    };
}

// Post-fix triggerWebhooks (counter merge under mutex).
async function triggerWebhooksPostFix(store, mutex, webhookIds, successCount) {
    // Read snapshot only for "which webhooks exist" — we never mutate it.
    const snapshot = await store.get();
    const relevant = snapshot.filter(w => webhookIds.includes(w.id));

    // Aggregate deltas in a local map during the (simulated) HTTP batch.
    const deltas = new Map(); // id → { succ, fail, lastTriggered }
    await Promise.allSettled(relevant.map(async (w) => {
        await new Promise(r => setTimeout(r, 2)); // simulated HTTP latency
        for (let i = 0; i < successCount; i++) {
            const cur = deltas.get(w.id) ?? { succ: 0, fail: 0, lastTriggered: 0 };
            cur.succ++;
            cur.lastTriggered = Date.now();
            deltas.set(w.id, cur);
        }
    }));

    // Merge under mutex.
    await mutex.runExclusive(async () => {
        const fresh = await store.get();
        let dirty = false;
        for (const [id, d] of deltas) {
            const w = fresh.find(x => x.id === id);
            if (!w) continue;
            w.successCount = (w.successCount || 0) + d.succ;
            w.failureCount = (w.failureCount || 0) + d.fail;
            if (d.lastTriggered) w.lastTriggered = d.lastTriggered;
            dirty = true;
        }
        if (dirty) await store.set(fresh);
    });
}

// Pre-fix triggerWebhooks (mutate snapshot, save outside mutex — the bug).
async function triggerWebhooksPreFix(store, _mutex, webhookIds, successCount) {
    const webhooks = await store.get();
    const relevant = webhooks.filter(w => webhookIds.includes(w.id));
    await Promise.allSettled(relevant.map(async (w) => {
        await new Promise(r => setTimeout(r, 2));
        for (let i = 0; i < successCount; i++) {
            w.successCount = (w.successCount || 0) + 1;
        }
    }));
    await store.set(webhooks);
}

// Pre-fix scenario: two concurrent calls, expect lost update.
{
    const store = makeStore([{ id: 'a', successCount: 0, failureCount: 0 }]);
    const mutex = new Mutex();
    await Promise.all([
        triggerWebhooksPreFix(store, mutex, ['a'], 5),
        triggerWebhooksPreFix(store, mutex, ['a'], 7),
    ]);
    // Both batches did 5+7=12 increments. Pre-fix loses some.
    const finalCount = store.peek()[0].successCount;
    checkTrue(`pre-fix exhibits lost update (got ${finalCount}, want 12)`,
        finalCount < 12,
        `LIB-4 pre-fix should lose at least one update; got ${finalCount}/12`);
}

// Post-fix scenario: same concurrency, no lost update.
{
    const store = makeStore([{ id: 'a', successCount: 0, failureCount: 0 }]);
    const mutex = new Mutex();
    await Promise.all([
        triggerWebhooksPostFix(store, mutex, ['a'], 5),
        triggerWebhooksPostFix(store, mutex, ['a'], 7),
    ]);
    const finalCount = store.peek()[0].successCount;
    checkEq('post-fix preserves all 12 increments (5+7)', finalCount, 12);
}

// Post-fix scenario: three batches, different counts, all preserved.
{
    const store = makeStore([{ id: 'b', successCount: 0, failureCount: 0 }]);
    const mutex = new Mutex();
    await Promise.all([
        triggerWebhooksPostFix(store, mutex, ['b'], 3),
        triggerWebhooksPostFix(store, mutex, ['b'], 4),
        triggerWebhooksPostFix(store, mutex, ['b'], 5),
    ]);
    const finalCount = store.peek()[0].successCount;
    checkEq('post-fix 3-batch concurrency (3+4+5)', finalCount, 12);
}

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

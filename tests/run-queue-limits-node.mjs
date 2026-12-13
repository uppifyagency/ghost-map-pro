/** BH18/BH19 — run with node tests/run-queue-limits-node.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

const noop = () => {};
const area = () => {
    const store = {};
    return {
        async get(key) { return { [key]: store[key] }; },
        async set(data) { Object.assign(store, data); },
        async remove(key) { delete store[key]; }
    };
};
globalThis.chrome = {
    storage: { local: area(), session: area() },
    runtime: { id: 'fixture', getManifest: () => ({ version: 'test' }), sendMessage: async () => {} },
    alarms: { create: noop, clear: noop, onAlarm: { addListener: noop } }
};
const { JobQueue } = await import('../background/jobQueue.js');
const { getAutoScaler, configureAutoScaler, resetAutoScalerForTest } = await import('../lib/AutoScaler.js');

// Exercise the same settings handler as the side panel, with the live singleton.
const src = readFileSync(new URL('../background/index.js', import.meta.url), 'utf8');
const settings = src.slice(src.indexOf('const SETTINGS_LIMITS ='), src.indexOf('async function loadSettings'));
const update = src.slice(src.indexOf("case 'update_settings':"), src.indexOf("case 'clear_data':"));
const apply = new Function('jobQueue', 'getAutoScaler', 'message', 'logger',
    `${settings}\nswitch ('update_settings') { ${update} }`);

function fixture(t, rateLimit = 2) {
    const epoch = 1700000000000;
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch });
    resetAutoScalerForTest();
    const q = new JobQueue();
    configureAutoScaler({ minConcurrency: 1, maxConcurrency: 5, desiredConcurrency: 3 });
    t.after(() => q.shutdown());
    function save(maxConcurrent) {
        const result = apply(q, getAutoScaler, { settings: { maxConcurrent, rateLimit } },
            { info: noop, warn: noop, error: noop });
        assert.equal(result.status, 'updated');
        q.jitterStdDev = 0;
    }
    save(1);
    const starts = [];
    let peak = 0;
    function add(i, wait) {
        q.add(async () => {
            peak = Math.max(peak, q.getStatus().active);
            starts.push(Date.now() - epoch);
            await wait;
        }, { url: `https://site-${i}.example` });
    }
    async function advance(ms) {
        await flush();
        for (let elapsed = 0; elapsed < ms; elapsed += 100) {
            t.mock.timers.tick(Math.min(100, ms - elapsed));
            await flush();
        }
    }
    t.after(() => t.diagnostic(JSON.stringify({ starts, peak, ...q.getStatus().stats })));
    return { q, save, starts, add, advance };
}

test('five successes cannot raise the saved maximum', async t => {
    const { q, add, starts, advance } = fixture(t, 60);
    const sixth = Promise.withResolvers();
    for (let i = 1; i <= 7; i++) add(i, i === 6 ? sixth.promise : undefined);
    await advance(6500);
    const before = starts.length;
    const succeeded = q.getStatus().stats.succeeded;
    sixth.resolve();
    await advance(2000);
    assert.equal(q.getStatus().stats.succeeded, 7);
    assert.equal(before, 6);
    assert.equal(succeeded, 5);
});

test('raising the saved maximum from one to two permits overlap', async t => {
    const { q, save, starts, add, advance } = fixture(t, 60);
    save(2);
    const first = Promise.withResolvers();
    add(1, first.promise);
    add(2);
    await advance(2000);
    const after = starts.length;
    first.resolve();
    await advance(200);
    assert.equal(after, 2);
    assert.equal(q.getStatus().stats.succeeded, 2);
});

test('two per minute spaces three independent starts by 30 seconds', async t => {
    const { q, starts, add, advance } = fixture(t);
    for (let i = 1; i <= 3; i++) add(i);
    await advance(60200);
    assert.deepEqual(starts, [0, 30000, 60000]);
    assert.equal(q.getStatus().stats.succeeded, 3);
    assert.equal(q.getStatus().isProcessing, false);
});

test('a single job releases the queue without a final rate delay', async t => {
    const { q, add, advance } = fixture(t);
    add(1);
    await advance(200);
    assert.equal(q.getStatus().stats.succeeded, 1);
    assert.equal(q.getStatus().isProcessing, false);
});

test('panel Stop interrupts the wait and leaves the next job for resume', async t => {
    const { q, starts, add, advance } = fixture(t);
    add(1);
    add(2);
    await advance(1000);
    q.pause();
    await advance(200);
    assert.equal(q.getStatus().isProcessing, false);
    await advance(30000);
    assert.deepEqual(starts, [0]);
    assert.equal(q.getStatus().pending, 1);
    q.resume();
    await advance(200);
    assert.equal(q.getStatus().stats.succeeded, 2);
});

// BH08/09/17, R8. Real producer, queue and worker callbacks, controlled I/O.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { decideStartAction } from '../background/emailStartDecision.js';
import { getCanonicalDbKey } from '../lib/urlNormalizer.js';
import { buildInvalidUrlSkipUpdate, CIRCUIT_OPEN_ERROR } from '../lib/businessUpdates.js';

const noop = () => {};
const store = { get: async () => ({}), set: noop, remove: noop };
globalThis.chrome = {
    storage: { local: store, session: store },
    runtime: { id: 'fixture', getManifest: () => ({ version: 'test' }), sendMessage: async () => {} },
    alarms: { create: noop, clear: noop, onAlarm: { addListener: noop } }
};
const { JobQueue } = await import('../background/jobQueue.js');
const read = file => readFileSync(new URL('../background/' + file, import.meta.url), 'utf8');
const src = read('index.js');
const producer = src.slice(src.indexOf('let _emailStartInFlight'), src.indexOf('async function scrapeEmailForBusiness('));
const legacyCase = src.slice(src.indexOf("case 'retry_failed_jobs':"), src.indexOf("case 'get_failed_businesses_count':"));
const retryCase = src.slice(src.indexOf("case 'retry_failed_businesses':"), src.indexOf("case 'export_data':"));
const clearQueue = src.match(/async function clearEmailQueue\(\)[\s\S]*?\n}/)[0];
const clearData = src.match(/async function clearAllData\(\)[\s\S]*?\n}/)[0];
const limiter = src.match(/const BROADCAST_LIMITER = \{[\s\S]*?\n};/)[0];
const broadcast = src.match(/function broadcastMessage\(message\)[\s\S]*?\n}/)[0];
const callbacks = src.match(/function setupQueueCallbacks\(\)[\s\S]*?\n}/)[0];
const filter = read('email-scraper-v2.js').match(/function isValidScrapableUrl\(url\)[\s\S]*?\n}/)[0];
const row = i => ({ googleMapsUrl: 'import://' + i, website: 'https://site' + i + '.example' });
const skip = { ...row('skip'), website: 'https://sub.x.com' };

function fixture(t, rows, { run = () => ({ emails: [] }), save = noop, readFailed = async () => rows } = {}) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
    const q = new JobQueue({ testMode: true });
    t.after(() => q.shutdown());
    const events = [], calls = [];
    q.registerJobType('email_scrape', ({ canonicalUrl }) => async () => {
        calls.push(canonicalUrl);
        return run(canonicalUrl);
    });
    let heartbeat = false;
    const deps = {
        jobQueue: q, decideStartAction, getCanonicalDbKey, buildInvalidUrlSkipUpdate, CIRCUIT_OPEN_ERROR,
        logger: { debug: noop, info: noop, warn: noop, error: noop },
        getFailedBusinesses: readFailed, SKIPPED_INVALID_URL: 'skipped_invalid_url',
        clearAllBusinesses: noop, clearDetailTargets: async () => {}, _emailProgressState: { clear: noop }, _emailProgressPersistTimer: null,
        getBusinessesForEmailScraping: async () => rows,
        updateBusinessMerge: save, updateExistingBusiness: save, setupOffscreenDocument: noop,
        startKeepAlive: noop, stopKeepAlive: noop, _schedulePersistEmailProgress: noop,
        _startPhase2Heartbeat: () => { heartbeat = true; }, _stopPhase2Heartbeat: () => { heartbeat = false; },
        performanceMonitor: { recordJob: noop, recordError: noop },
        getStatistics: () => ({ recordRetrySuccess: noop }), _currentBusinessNamesDisplay: () => '',
        chrome: { runtime: { sendMessage: async m => { events.push(m); } } }
    };
    const api = Function(...Object.keys(deps), `
        let emailBatch = null, resumeAdmission = null, currentBusinessName;
        ${limiter}
        ${broadcast}
        ${filter}
        ${callbacks}
        ${producer}
        ${clearQueue}
        ${clearData}
        setupQueueCallbacks();
        async function retry() { switch ('retry_failed_businesses') { ${retryCase} } }
        function retryJobs() { switch ('retry_failed_jobs') { ${legacyCase} } }
        return { start: startEmailScraping, stop: stopEmailScraping, retry, retryJobs, clear: clearAllData, status: getEmailQueueStatus };
    `)(...Object.values(deps));
    async function advance(ms = 500) {
        await flush();
        for (let elapsed = 0; elapsed < ms; elapsed += 100) {
            t.mock.timers.tick(100);
            await flush();
        }
    }
    const ends = () => events.filter(m => m.action === 'email_scraping_finished').map(m => m.payload);
    return { ...api, q, calls, advance, ends, heartbeat: () => heartbeat };
}

test('count addresses separately from completed jobs and retain the physical key', async t => {
    const key = 'https://www.google.com/maps/place/Legacy?cid=0xab:0x1';
    const f = fixture(t, [{ googleMapsUrl: key, website: 'https://box.com.example' }], {
        run: () => ({ emails: ['one@site.it', 'two@site.it'] })
    });
    const start = await f.start();
    await f.advance();
    assert.deepEqual(f.calls, [key]);
    assert.equal(f.ends().length, 1);
    const [end] = f.ends();
    assert.ok(start.batchId && start.batchId === end.batchId);
    assert.deepEqual([end.processed, end.total, end.found, end.failed], [1, 1, 2, 0]);
    assert.equal(f.heartbeat(), false);
});

test('Stop between blocks parks admission, Resume executes the eleventh job once', async t => {
    const rows = Array.from({ length: 11 }, (_, i) => row(i));
    const f = fixture(t, rows);
    await f.start();
    // The timer for yieldToMainThread has not fired yet.
    await flush();
    assert.equal(f.q.getStatus().pending + f.calls.length, 10);
    f.stop();
    await f.advance();
    assert.equal(f.ends().length, 0);
    assert.equal(f.q.getStatus().pending + f.calls.length, 10);
    await f.q.resume();
    await f.advance(1500);
    assert.deepEqual(f.calls.sort(), rows.map(r => r.googleMapsUrl).sort());
    assert.deepEqual(f.ends().map(p => [p.processed, p.total, p.remaining]), [[11, 11, 0]]);
});

test('the last skip commit owns completion even after the queue drains', async t => {
    const gate = Promise.withResolvers();
    const f = fixture(t, [row(1), skip], { save: () => gate.promise });
    await f.start();
    await f.advance();
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.equal(f.ends().length, 0);
    const second = await f.start();
    gate.resolve(skip.googleMapsUrl);
    await f.advance();
    assert.equal(second.status, 'already_running');
    assert.deepEqual(f.ends().map(p => [p.processed, p.total]), [[1, 1]]);
    assert.equal(f.heartbeat(), false);
});

test('only exclusions produce no_targets after recording skips without a fallback', async t => {
    const writes = [];
    const f = fixture(t, [skip, { ...row(2), website: 'https://x.com' }], {
        save: async (key, patch, fallback) => {
            writes.push([key, typeof patch === 'function' ? patch({ website: key === skip.googleMapsUrl ? skip.website : 'https://x.com' }) : patch, fallback]);
            return key;
        }
    });
    const start = await f.start();
    await f.advance();
    assert.equal(start.status, 'no_targets');
    assert.equal(writes.length, 2);
    assert.ok(writes.every(([, patch, fallback]) => patch.emailScraped && !fallback));
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.ends().map(p => [p.status, p.total]), [['no_targets', 0]]);
    assert.equal(f.heartbeat(), false);
});

test('a live retry blocks another Start and cannot finish while paused', async t => {
    let n = 0;
    const f = fixture(t, [row(1)], { run() {
        if (!n++) throw Object.assign(new Error('transient'), { retryAfterMs: 1000 });
        return { emails: [] };
    } });
    await f.start();
    await f.advance(200);
    assert.equal(f.q.getStatus().backoff, 1);
    assert.equal(f.ends().length, 0);
    const second = await f.start();
    f.stop();
    await f.advance(1200);
    assert.equal(second.status, 'already_running');
    assert.equal(f.q.getStatus().pending, 1);
    assert.equal(f.ends().length, 0);
    await f.q.resume();
    await f.advance();
    assert.equal(n, 2);
    assert.deepEqual(f.ends().map(p => [p.processed, p.failed]), [[1, 0]]);
});

test('the last active attempt settles while paused, then Resume closes an empty queue', async t => {
    const gate = Promise.withResolvers();
    const f = fixture(t, [row(1)], { run: () => gate.promise });
    await f.start();
    await flush();
    f.stop();
    await f.advance();
    gate.resolve({ emails: [] });
    await f.advance();
    assert.equal(f.ends().length, 0);
    await f.q.resume();
    await f.advance();
    assert.equal(f.ends().length, 1);
});

test('permanent failures count once and do not leak into the next batch', async t => {
    const rows = [row(1)];
    const f = fixture(t, rows, { run(key) {
        if (key === row(1).googleMapsUrl) throw new Error('permanent');
        return { emails: [] };
    } });
    await f.start();
    await f.advance(1500);
    assert.equal(f.q.getStatus().stats.failed, 1);
    rows[0] = row(2);
    await f.start();
    await f.advance();
    assert.deepEqual(f.ends().map(p => [p.processed, p.total, p.failed]), [[1, 1, 1], [1, 1, 0]]);
    assert.notEqual(f.ends()[0].batchId, f.ends()[1].batchId);
});

test('Stop while the retry is being saved never publishes a success in backoff', async t => {
    const gate = Promise.withResolvers();
    const save = store.set;
    t.after(() => { store.set = save; });
    store.set = async data => {
        const ledger = data['ghost_map_job_queue.active_jobs'];
        if (Object.values(ledger?.entries || {}).some(job => job.retries === 1)) await gate.promise;
    };
    let n = 0;
    const f = fixture(t, [row(3)], { run() {
        if (!n++) throw Object.assign(new Error('transient'), { retryAfterMs: 1000 });
        return { emails: [] };
    } });
    await f.start();
    await flush();
    f.stop();
    await f.advance();
    const before = f.q.getStatus();
    gate.resolve();
    await flush();
    assert.equal(before.active, 1);
    assert.equal(f.q.getStatus().backoff, 1);
    assert.equal(f.ends().length, 0);
    await f.q.resume();
    await f.advance(500);
    assert.equal(f.ends().length, 0);
    await f.advance(1000);
    assert.deepEqual(f.ends().map(p => [p.processed, p.failed]), [[1, 0]]);
});

test('Stop overrides the scheduled circuit restart and preserves the retry', async t => {
    let n = 0;
    const f = fixture(t, [row(1)], { run() {
        if (!n++) throw Object.assign(new Error('transient'), { retryAfterMs: 1000 });
        return { emails: [] };
    } });
    await f.start();
    await f.advance(200);
    f.q.circuitOpen = true;
    f.q.circuitOpenTime = Date.now();
    f.q.start();
    await f.advance(1000);
    assert.equal(f.q.getStatus().pauseReason, 'circuit');
    f.stop();
    await f.advance(63000);
    assert.equal(f.q.getStatus().pauseReason, 'user');
    assert.equal((await f.start()).status, 'paused');
    assert.equal(n, 1);
    assert.equal(f.ends().length, 0);
    await f.q.resume();
    await f.advance();
    assert.equal(f.q.getStatus().pauseReason, null);
    assert.equal(n, 2);
    assert.equal(f.ends().length, 1);
});

test('two consecutive empty batches each publish their own no_targets event', async t => {
    const f = fixture(t, []);
    const first = await f.start();
    const second = await f.start();
    assert.notEqual(first.batchId, second.batchId);
    assert.deepEqual(f.ends().map(p => [p.batchId, p.status]), [
        [first.batchId, 'no_targets'], [second.batchId, 'no_targets']
    ]);
});

test('Start cannot replace the first batch between its last result and its finish event', async t => {
    const rows = [row(1)];
    const f = fixture(t, rows);
    const first = await f.start();
    await flush();
    assert.equal(f.q.getStatus().active, 0);
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.equal(f.ends().length, 0);
    rows[0] = row(2);
    const duplicate = await f.start();
    await f.advance();
    assert.equal(duplicate.status, 'already_running');
    assert.equal(duplicate.batchId, first.batchId);
    assert.deepEqual(f.ends().map(p => p.batchId), [first.batchId]);

    const next = await f.start();
    await f.advance();
    assert.equal(next.status, 'started');
    assert.notEqual(next.batchId, first.batchId);
    assert.deepEqual(f.calls, [row(1).googleMapsUrl, row(2).googleMapsUrl]);
    assert.deepEqual(f.ends().map(p => p.batchId), [first.batchId, next.batchId]);
});

test('Start during a live dispatch delay keeps the original batch and cadence', async t => {
    const rows = [row(1), row(2)];
    const f = fixture(t, rows);
    f.q.testMode = false;
    f.q.meanDelayMs = 30000;
    f.q.jitterStdDev = 0;
    const first = await f.start();
    await f.advance(1000);
    const duplicate = await f.start();
    assert.equal(duplicate.status, 'already_running');
    assert.equal(duplicate.batchId, first.batchId);
    await f.advance(28900);
    assert.deepEqual(f.calls, [rows[0].googleMapsUrl]);
    await f.advance(200);
    assert.deepEqual(f.calls, rows.map(r => r.googleMapsUrl));
    assert.deepEqual(f.ends().map(p => [p.batchId, p.processed]), [[first.batchId, 2]]);
});

test('Start recovers pending work when isProcessing is stale and no worker owns dispatch', async t => {
    const f = fixture(t, [row(2)]);
    f.q.isProcessing = true;
    f.q.addTypedJob('email_scrape', { canonicalUrl: row(1).googleMapsUrl });
    const recovery = await f.start();
    await f.advance();
    assert.equal(recovery.status, 'resumed');
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.deepEqual(f.ends().map(p => [p.processed, p.total]), [[1, 1]]);
});

test('the last permanent failure holds new batches only until the idle circuit expires', async t => {
    const rows = Array.from({ length: 10 }, (_, i) => row(i));
    const next = row(11);
    const f = fixture(t, rows, { run(key) {
        if (key !== next.googleMapsUrl) throw new Error('permanent');
        return { emails: [] };
    } });
    const first = await f.start();
    for (let i = 0; i < 90 && !f.ends().length; i++) await f.advance(1000);
    assert.deepEqual(f.ends().map(p => [p.batchId, p.failed]), [[first.batchId, 10]]);
    assert.equal(f.q.getStatus().isPaused, false);
    rows.splice(0, rows.length, next);
    assert.equal((await f.start()).status, 'circuit_open');
    await f.advance(180000);
    assert.equal(f.ends().length, 1);
    const second = await f.start();
    assert.equal(second.status, 'started');
    await f.advance();
    assert.equal(f.calls.filter(key => key === next.googleMapsUrl).length, 1);
    assert.deepEqual(f.ends().map(p => [p.batchId, p.failed]), [[first.batchId, 10], [second.batchId, 0]]);
});

test('empty Stop before and after no_targets leaves the next Start available', async t => {
    const rows = [];
    const f = fixture(t, rows);
    f.stop();
    assert.equal((await f.start()).status, 'no_targets');
    f.stop();
    rows.push(row(1));
    assert.equal((await f.start()).status, 'started');
    await f.advance();
    assert.deepEqual(f.ends().map(p => p.status), ['no_targets', 'completed']);
});

test('Retry admits only committed physical rows and keeps a partial batch open', async t => {
    const key = 'https://www.google.com/maps/place/Legacy?cid=0xab:0x1';
    const rows = [{ ...row(1), googleMapsUrl: key }, row(2), row(3)];
    rows.forEach(r => Object.assign(r, { emailScraped: true, scrapeError: 'failure' }));
    const gate = Promise.withResolvers();
    const f = fixture(t, rows, { async save(id, patch) {
        if (id === rows[1].googleMapsUrl) {
            await gate.promise;
            throw new DOMException('fixture failure', 'QuotaExceededError');
        }
        const current = rows.find(r => r.googleMapsUrl === id);
        const change = typeof patch === 'function' ? patch(current) : patch;
        if (!change) return null;
        Object.assign(current, change);
        return id;
    } });
    const retry = f.retry();
    await f.advance();
    const premature = f.ends().length;
    gate.resolve();
    const result = await retry;
    await f.advance();
    assert.deepEqual(f.calls, [key, rows[2].googleMapsUrl]);
    assert.equal(premature, 0);
    assert.deepEqual([result.success, result.partial, result.count, result.failed], [true, true, 2, 1]);
    assert.equal(rows[1].scrapeError, 'failure');
    assert.equal(rows[1].emailScraped, true);
    assert.deepEqual(f.ends().map(p => [p.processed, p.total]), [[2, 2]]);
});

test('Retry respects Stop and does not clear a single flag', async t => {
    let writes = 0;
    const f = fixture(t, [row(1)], { save: () => { writes++; } });
    f.q.pause();
    const result = await f.retry();
    await f.advance();
    assert.equal(result.success, false);
    assert.equal(f.status().pauseReason, 'user');
    assert.equal(writes, 0);
    assert.deepEqual(f.calls, []);
});

test('only Stop for the current batch can pause it and legacy Retry cannot resume it', async t => {
    const rows = [];
    const gate = Promise.withResolvers();
    const f = fixture(t, rows, { run: () => gate.promise });
    const previous = await f.start();
    rows.push(row(1));
    const current = await f.start();
    await flush();
    const stale = f.stop(previous.batchId);
    const afterStale = [f.status().isPaused, f.heartbeat()];
    const stopped = f.stop(current.batchId);
    gate.resolve({ emails: [] });
    await f.advance();
    assert.equal(stale.status, 'batch_mismatch');
    assert.deepEqual(afterStale, [false, true]);
    assert.equal(stopped.status, 'paused');
    f.retryJobs();
    assert.equal(f.status().pauseReason, 'user');
    await f.q.resume();
    await f.advance();
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.deepEqual(f.ends().map(p => p.status), ['no_targets', 'completed']);
});

for (const stage of ['read', 'update']) {
    test('clear cancels Retry during ' + stage + ' even when the same key and site return', async t => {
        const gate = Promise.withResolvers();
        const entered = Promise.withResolvers();
        async function hold(point) {
            if (point !== stage) return;
            entered.resolve();
            await gate.promise;
        }
        let current = { ...row(1), title: 'old', emailScraped: true, scrapeError: 'failure' };
        const f = fixture(t, [], {
            async readFailed() {
                const before = { ...current };
                await hold('read');
                return [before];
            },
            async save(key, patch) {
                await hold('update');
                const change = patch(current);
                if (!change) return null;
                Object.assign(current, change);
                return key;
            }
        });
        const pending = f.retry();
        await entered.promise;
        assert.equal((await f.clear()).status, 'cleared');
        current = { ...current, title: 'new' };
        gate.resolve();
        const stale = await pending;
        await f.advance();
        assert.equal(current.scrapeError, 'failure');
        assert.equal(current.emailScraped, true);
        assert.equal(stale.success, false);
        assert.deepEqual(f.calls, []);
        assert.deepEqual(f.ends(), []);
        assert.equal(f.status().batchId, undefined);

        assert.equal((await f.retry()).count, 1);
        await f.advance();
        assert.deepEqual(f.calls, [current.googleMapsUrl]);
        assert.equal(f.ends().length, 1);
    });
}

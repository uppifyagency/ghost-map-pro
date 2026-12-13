// BH07 / R9. Recreate the worker with a copy of the storage left by its predecessor.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { decideStartAction } from '../background/emailStartDecision.js';
import { buildInvalidUrlSkipUpdate, CIRCUIT_OPEN_ERROR } from '../lib/businessUpdates.js';
import { validateMessageSender } from '../background/message-validator.js';
import { createSessionState } from '../lib/swState.js';

const noop = () => {};
const snapshot = 'ghost_map_job_queue';
const ledger = snapshot + '.active_jobs';
const area = (data = {}) => ({
    get: async k => structuredClone(k ? { [k]: data[k] } : data),
    set: async obj => Object.assign(data, structuredClone(obj)),
    remove: async k => { delete data[k]; },
    clear: async () => { data = {}; }
});
globalThis.chrome = {
    storage: { local: area(), session: area(), sync: area() },
    runtime: { id: 'fixture', getManifest: () => ({ version: 'test' }), sendMessage: async () => {} },
    alarms: { create: noop, clear: noop, onAlarm: { addListener: noop } }
};
const { JobQueue } = await import('../background/jobQueue.js');
const src = readFileSync(new URL('../background/index.js', import.meta.url), 'utf8');
const section = (start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const worker = [
    section("jobQueue.registerJobType('email_scrape'", '// BG-5 FIX'),
    section('function setupQueueCallbacks()', '/**'),
    section('chrome.runtime.onMessage.addListener((message, sender, sendResponse)', '/**'),
    src.match(/async function handleMessage\(message, sender\)[\s\S]*?\n}/)[0],
    section('let _emailStartInFlight', 'async function scrapeEmailForBusiness('),
    section('async function clearAllData()', '/**'),
    src.match(/async function factoryReset\(.*?\)[\s\S]*?\n}/)[0]
].join('\n');
const boot = section('const _restoredJobCount =', "logger.info('JobQueue persistence enabled')");
const row = i => ({ googleMapsUrl: 'import://legacy:0x' + i, website: 'https://site' + i + '.example' });
const excluded = { ...row(99), website: 'https://x.com' };

function fixture(t, rows, { run = () => ({ emails: ['one@example.it'] }), skip = key => key, dispatchDelay = 0 } = {}) {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
    chrome.storage.local = area();
    chrome.storage.session = area();
    const calls = [], ends = [], skips = [], writes = [];
    function save(input) {
        writes.push(input);
        return { status: 'saved', success: true, saved: 1 };
    }
    async function advance(ms = 500) {
        await flush();
        for (let n = 0; n < ms; n += 100) {
            t.mock.timers.tick(100);
            await flush();
        }
    }
    function create() {
        const jobQueue = new JobQueue({ testMode: true });
        jobQueue._nextDispatchAt = Date.now() + dispatchDelay;
        t.after(() => jobQueue.shutdown());
        let receive;
        const deps = {
            chrome: { ...chrome, runtime: { ...chrome.runtime, onMessage: { addListener: fn => { receive = fn; } } } },
            send: (action, payload) => new Promise(resolve => receive({ action, payload }, { id: 'fixture' }, resolve)),
            validateMessageSender, _initialized: true, withWebsiteExtractionReset: reset => reset(),
            businessFoundTelemetry: { recordReceived: noop, recordWrite: noop },
            handleBusinessFound: save, handleBusinessBatch: save, handleUrlImport: save,
            jobQueue, createSessionState, decideStartAction, buildInvalidUrlSkipUpdate, CIRCUIT_OPEN_ERROR,
            logger: { debug: noop, info: noop, warn: noop, error: noop },
            getBusiness: async key => rows.find(r => r.googleMapsUrl === key),
            getBusinessesForEmailScraping: async () => rows,
            isValidScrapableUrl: url => url !== excluded.website,
            scrapeEmailForBusiness: async r => { calls.push(r.googleMapsUrl); return run(r); },
            updateExistingBusiness: async key => { skips.push(key); return skip(key); },
            broadcastMessage: m => { if (m.action === 'email_scraping_finished') ends.push(m.payload); },
            _currentBusinessNamesDisplay: noop, _startPhase2Heartbeat: noop, _stopPhase2Heartbeat: noop,
            startKeepAlive: noop, stopKeepAlive: noop, stopKeepAliveAll: noop, setupOffscreenDocument: noop,
            performanceMonitor: { recordJob: noop, recordError: noop },
            getStatistics: () => ({ recordRetrySuccess: noop }), clearAllBusinesses: noop, clearDetailTargets: async () => {},
            deleteIndexedDB: async () => ({ ok: true }), initDB: noop, resetStatistics: noop,
            resetSessionPool: noop, getSystemMonitor: noop
        };
        return Function(...Object.keys(deps), `
            let currentBusinessName;
            ${worker}
            return {
                send, q: jobQueue, boot: async () => { ${boot} }, start: startEmailScraping, stop: stopEmailScraping,
                clear: clearAllData, reset: factoryReset, status: getEmailQueueStatus
            };
        `)(...Object.values(deps));
    }
    async function restart(old, cold = false) {
        const disk = await chrome.storage.local.get();
        const session = cold ? {} : await chrome.storage.session.get();
        await old.q.shutdown();
        chrome.storage.local = area(disk);
        chrome.storage.session = area(session);
        const next = create();
        await next.boot();
        return next;
    }
    return { create, restart, calls, ends, skips, writes, advance };
}

test('R9: old local snapshot ignores unrelated progress and exposes 1 remaining before the first result', async t => {
    const f = fixture(t, [row(1)]);
    const old = f.create();
    old.q.pause();
    old.q.addTypedJob('email_scrape', { canonicalUrl: row(1).googleMapsUrl, url: row(1).website });
    await old.q.saveQueue();
    await chrome.storage.session.set({ 'email_progress.v1': { total: 99, completed: 8 } });
    const next = await f.restart(old);
    const initial = next.status();
    await f.advance();
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.deepEqual(f.ends.map(e => [e.processed, e.total, e.found]), [[1, 1, 1]]);
    assert.equal(initial.total, 1);
    assert.ok(initial.batchId && f.ends[0].batchId === initial.batchId);
    const again = await f.restart(next, true);
    await f.advance();
    assert.equal(again.status().pending, 0);
    assert.equal(f.calls.length, 1);
});

for (const cold of [false, true]) {
    test('Stop at 10/11 restores only remaining work including an exclusion, cold=' + cold, async t => {
        const rows = [...Array.from({ length: 11 }, (_, i) => row(i)), excluded];
        const f = fixture(t, rows);
        const old = f.create();
        await old.boot();
        const start = await old.start();
        await flush();
        old.stop();
        await f.advance();
        const done = f.calls.length;
        assert.ok(done > 0 && done < 11);
        assert.equal(done + old.status().pending, 10);
        await old.q.saveQueue();
        const saved = (await chrome.storage.local.get(snapshot))[snapshot];
        console.log('snapshot', { done, bytes: Buffer.byteLength(JSON.stringify(saved)) });
        const next = await f.restart(old, cold);
        await f.advance(1800);
        const count = cold ? 11 - done : 11;
        assert.deepEqual(f.calls.sort(), rows.slice(0, 11).map(r => r.googleMapsUrl).sort());
        assert.deepEqual(f.skips, [excluded.googleMapsUrl]);
        assert.deepEqual(f.ends.map(e => [e.total, e.processed, e.found, e.skipped]), [[count, count, count, 1]]);
        assert.equal(next.status().batchId === start.batchId, !cold);
    });
}

test('a cold restart honors the retry deadline without blocking another site', async t => {
    const rows = [row(1)];
    const attempts = [];
    const f = fixture(t, rows, { run(r) {
        attempts.push([r.googleMapsUrl, Date.now()]);
        if (attempts.length === 1) {
            throw Object.assign(new Error(CIRCUIT_OPEN_ERROR), { circuitOpen: true, retryAfterMs: 60000 });
        }
        return { emails: [] };
    } });
    const old = f.create();
    await old.boot();
    await old.start();
    await f.advance();
    assert.equal(old.status().backoff, 1);
    old.stop();
    rows.push(row(2));
    old.q.addTypedJob('email_scrape', { canonicalUrl: row(2).googleMapsUrl, url: row(2).website });
    await old.q.saveQueue();
    const next = await f.restart(old, true);
    await f.advance(59400);
    assert.deepEqual(f.calls, [row(1).googleMapsUrl, row(2).googleMapsUrl]);
    assert.equal(next.status().backoff, 1);
    assert.equal(f.ends.length, 0);
    await f.advance(600);
    assert.deepEqual(attempts[2], [row(1).googleMapsUrl, attempts[0][1] + 60000]);
    assert.equal(attempts.length, 3);
    assert.deepEqual(f.ends.map(e => [e.total, e.processed]), [[2, 2]]);
});

for (const clear of [false, true]) {
    test('501 paused jobs survive two restarts with a 500-job snapshot limit, clear=' + clear, async t => {
        const rows = Array.from({ length: 501 }, (_, i) => row(i));
        const f = fixture(t, rows, { dispatchDelay: 60000 });
        let worker = f.create();
        await worker.boot();
        await worker.start();
        await f.advance(5400);
        for (const cold of [true, false]) {
            worker.stop();
            await flush();
            assert.equal(worker.status().producerClosed, true);
            assert.equal(worker.status().pending, 501);
            await worker.q.saveQueue();
            const saved = (await chrome.storage.local.get(snapshot))[snapshot];
            assert.equal(saved.jobs.length, 500);
            worker = await f.restart(worker, cold);
            await f.advance();
            assert.equal(worker.status().total, 501);
            assert.equal(worker.status().remaining, 501);
        }
        assert.equal(f.calls.length, 0);
        if (clear) {
            assert.equal((await worker.clear()).status, 'cleared');
            worker = await f.restart(worker, true);
            await f.advance(61000);
            assert.equal(worker.status().pending, 0);
            assert.deepEqual(f.calls, []);
            assert.deepEqual(f.ends, []);
        } else {
            await f.advance(600000);
            assert.deepEqual(f.calls.sort(), rows.map(r => r.googleMapsUrl).sort());
            assert.deepEqual(f.ends.map(e => [e.total, e.processed, e.found]), [[501, 501, 501]]);
        }
    });
}

for (const command of ['clear', 'reset']) {
    test('BH07: ' + command + ' waits for a pending snapshot and invalidates suspended admission', async t => {
        const f = fixture(t, Array.from({ length: 11 }, (_, i) => row(i)));
        const old = f.create();
        await old.boot();
        await old.start();
        await flush();
        old.stop();
        await f.advance();
        const done = f.calls.length;
        const gate = Promise.withResolvers();
        const set = chrome.storage.local.set;
        chrome.storage.local.set = async data => {
            if (data[snapshot]?.jobs.length) await gate.promise;
            await set(data);
        };
        const saving = old.q.saveQueue();
        await flush();
        let replied = false;
        const clearing = old[command]().then(r => { replied = true; return r; });
        await flush();
        const early = replied;
        gate.resolve();
        await saving;
        assert.equal((await clearing).status, command === 'clear' ? 'cleared' : 'success');
        await old.q.resume();
        await f.advance();
        await f.restart(old);
        await f.advance(1800);
        assert.equal(f.calls.length, done);
        assert.equal(f.ends.length, 0);
        assert.equal(early, false);
        assert.deepEqual((await chrome.storage.session.get(ledger))[ledger]?.entries ?? {}, {});
    });
}

test('clear failure on disk cannot be acknowledged as cleared', async t => {
    const f = fixture(t, [row(1)]);
    const old = f.create();
    await old.boot();
    chrome.storage.local.remove = async () => { throw new Error('disk'); };
    await assert.rejects(old.clear(), /disk/);
});

test('only an uncommitted exclusion remains, then a failed write reports incomplete', async t => {
    const gate = Promise.withResolvers();
    let attempts = 0;
    const f = fixture(t, [row(1), excluded], { skip() {
        if (++attempts === 1) return gate.promise;
        throw new Error('quota');
    } });
    const old = f.create();
    await old.boot();
    const start = await old.start();
    await f.advance();
    assert.equal(f.ends.length, 0);
    await old.q.saveQueue();
    await f.restart(old);
    await f.advance();
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.deepEqual(f.ends.map(e => [e.batchId, e.status, e.processed, e.found, e.skipErrors]),
        [[start.batchId, 'incomplete', 1, 1, 1]]);
});

test('clear drains the active ledger and prevents a retry after reimport', async t => {
    const f = fixture(t, [row(1)], { run() { throw Object.assign(new Error('retry'), { retryAfterMs: 2000 }); } });
    const old = f.create();
    await old.boot();
    await old.start();
    await f.advance();
    assert.equal(old.status().backoff, 1);
    const gate = Promise.withResolvers();
    const session = chrome.storage.session;
    for (const op of ['remove', 'set']) {
        const original = session[op];
        session[op] = async arg => {
            if (arg === ledger || arg[ledger]) await gate.promise;
            return original(arg);
        };
    }
    let replied = false;
    const clearing = old.clear().then(() => { replied = true; });
    await flush();
    const early = replied;
    gate.resolve();
    await clearing;
    await f.restart(old);
    await f.advance(3000);
    assert.deepEqual(f.calls, [row(1).googleMapsUrl]);
    assert.equal(early, false);
});

for (const action of ['clear_data', 'factory_reset']) {
    test(action + ' rejects writes and another reset even after the channel times out', async t => {
        const gate = Promise.withResolvers();
        const f = fixture(t, [row(1)], { run: () => gate.promise });
        const worker = f.create();
        await worker.boot();
        await worker.start();
        await flush();
        assert.equal(worker.status().active, 1);
        const first = worker.send(action);
        await f.advance(25000);
        const writes = [
            ['business_found', row(2)],
            ['save_business_batch', { businesses: [row(3)] }],
            ['import_url_batch', { urls: [row(4).website] }]
        ];
        const concurrent = [...writes, ['clear_data'], ['factory_reset']].map(args => worker.send(...args));
        await flush();
        gate.resolve({ emails: [] });
        await f.advance();
        assert.equal((await first).status, 'timeout');
        const responses = await Promise.all(concurrent);
        assert.deepEqual(responses.map(r => r.status), Array(5).fill('rejected'));
        assert.deepEqual(f.writes, []);
        for (const args of writes) assert.equal((await worker.send(...args)).status, 'saved');
        assert.equal(f.writes.length, 3);
    });
}

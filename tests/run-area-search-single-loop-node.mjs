// One synthetic cell. Hold the first DB read to count loops before any popup.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import db from '../lib/db.js';

// Load the circuit breaker only after Chrome storage has been installed.
after(async () => {
    const { stopCleanupTimer } = await import('../lib/CircuitBreaker.js');
    stopCleanupTimer();
});

const config = { radiusKm: 5, spacingKm: 8, keywords: ['fixture'], parallelTabs: 1 };
const center = { ok: true, json: async () => [{ lat: '45', lon: '12', addresstype: 'city', class: 'place' }] };

async function fixture(t, restore = {}) {
    const geocodes = [];
    const storage = {
        get: async key => key === 'area_search.turbo_state' ? restore : {},
        set: async () => {}
    };
    globalThis.chrome = {
        storage: { session: storage, local: storage },
        runtime: { sendMessage: async () => {} },
        windows: { create() { throw new Error('Offline popup failure'); } }
    };
    globalThis.fetch = () => new Promise(resolve => geocodes.push(resolve));
    const count = t.mock.method(db, 'countBusinesses', () => new Promise(() => {}));
    t.mock.method(db, 'getAllBusinesses', async () => []);
    const area = await import('../background/area-search.js?' + encodeURIComponent(t.name));
    const start = (city = '45,12') => area.startTurboV3({ ...config, city });
    return { area, start, geocodes, entries: () => count.mock.callCount(), storage };
}

test('overlapping starts share one geocode and enter the first batch once', async t => {
    const { start, geocodes, entries } = await fixture(t);
    const both = [start('Fixture A'), start('Fixture B')];
    await tick();
    for (const resolve of geocodes) resolve(center);
    const [a, b] = await Promise.all(both);
    const observed = { first: a.status, second: b.status, geocodes: geocodes.length, loops: entries() };
    console.log(JSON.stringify(observed));
    assert.deepEqual(observed, { first: 'started', second: 'already_running', geocodes: 1, loops: 1 });
    assert.equal((await start()).status, 'already_running');
});

test('a failed lookup releases the next start', async t => {
    const { start, geocodes, entries } = await fixture(t);
    const failed = start('Missing');
    await tick();
    geocodes[0]({ ok: false, status: 503 });
    assert.equal((await failed).status, 'error');
    assert.equal(entries(), 0);
    assert.equal((await start()).status, 'started');
    assert.equal(entries(), 1);
});

test('an unexpected exception escaping the geocoder releases the next start', async t => {
    const { start, entries } = await fixture(t);
    // A non-Error rejection escapes the geocoder's error.message handler.
    globalThis.fetch = () => Promise.reject(null);
    const failed = await start('Unavailable').catch(() => ({ status: 'error' }));
    assert.equal(failed.status, 'error');
    assert.equal(entries(), 0);
    assert.equal((await start()).status, 'started');
    assert.equal(entries(), 1);
});

test('a stopped lookup cannot launch or release its replacement', async t => {
    const { area, start, geocodes, entries } = await fixture(t);
    const old = start('Old city');
    await tick();
    assert.equal((await area.stopTurbo()).status, 'stopped');
    const next = start('New city');
    await tick();
    geocodes[0](center);
    assert.equal((await old).status, 'stopped');
    assert.equal(entries(), 0);
    assert.equal((await start()).status, 'already_running');
    geocodes[1](center);
    assert.equal((await next).status, 'started');
    assert.equal(entries(), 1);
});

test('a cancelled result cannot seed the next lookup for the same city', async t => {
    const { area, start, geocodes } = await fixture(t);
    const old = start('Repeat');
    await tick();
    await area.stopTurbo();
    geocodes[0](center);
    await old;
    const retry = start('Repeat');
    await tick();
    assert.equal(geocodes.length, 2);
    geocodes[1](center);
    assert.equal((await retry).status, 'started');
});

test('a late Stop cannot cancel a lookup while the previous outcome is still visible', async t => {
    const { area, start, geocodes } = await fixture(t);
    const finished = Promise.withResolvers();
    area.setOnRunFinished(finished.resolve);
    db.countBusinesses.mock.mockImplementationOnce(async () => 0);
    const first = await start();
    await finished.promise;
    await tick();
    const next = start('New city');
    await tick();
    const stale = await area.stopTurbo(first.runId);
    geocodes[0](center);
    const result = await next;
    assert.deepEqual([stale.status, result.status], ['run_mismatch', 'started']);
    assert.notEqual(result.runId, first.runId);
});

test('a finishing loop owns the search until cleanup completes', async t => {
    const { area, start, entries } = await fixture(t);
    const closing = Promise.withResolvers();
    const finished = Promise.withResolvers();
    area.setOnRunFinished(finished.resolve);
    db.countBusinesses.mock.mockImplementationOnce(async () => 0);
    db.getAllBusinesses.mock.mockImplementationOnce(() => closing.promise);
    assert.equal((await start()).status, 'started');
    await tick();
    assert.equal(db.getAllBusinesses.mock.callCount(), 1);
    assert.equal(area.getTurboStatus().isRunning, false);
    assert.equal(area.getTurboStatus().finishing, true);
    assert.equal((await start()).status, 'already_running');
    closing.resolve([]);
    await finished.promise;
    await tick();
    assert.equal((await start()).status, 'started');
    assert.equal(entries(), 2);
});

test('Stop owns its final orphan sweep even when no loop is running', async t => {
    const { area, start, storage } = await fixture(t);
    const sweep = Promise.withResolvers();
    storage.get = () => sweep.promise;
    const stop = area.stopTurbo();
    await tick();
    assert.equal((await start()).status, 'already_running');
    sweep.resolve({});
    await stop;
    assert.equal((await start()).status, 'started');
});

async function respawn(t) {
    const restore = Promise.withResolvers();
    const context = await fixture(t, restore.promise);
    const sweep = Promise.withResolvers();
    chrome.tabs = { remove: () => sweep.promise };
    const wake = () => restore.resolve({ 'area_search.turbo_state': {
        version: 1, isRunning: true, searches: [{ keyword: 'fixture' }], openTabs: [42],
        totalBatches: 1, totalSearches: 1, config: { parallelTabs: 1 }
    } });
    return { ...context, sweep, wake };
}

test('a cold start cannot replace a restored loop or race its orphan sweep', async t => {
    const { area, start, entries, sweep, wake } = await respawn(t);
    const cold = start();
    await tick();
    wake();
    await tick();
    assert.equal(entries(), 0);
    assert.equal((await cold).status, 'already_running');
    assert.equal(area.getTurboStatus().isRunning, true);
    sweep.resolve();
    await tick();
    assert.equal(entries(), 1);
});

test('Stop during respawn drains the orphan sweep without opening a batch', async t => {
    const { area, start, entries, sweep, wake } = await respawn(t);
    const finished = [];
    area.setOnRunFinished(reason => finished.push(reason));
    wake();
    await tick();
    const stopping = area.stopTurbo();
    await tick();
    sweep.resolve();
    await stopping;
    assert.deepEqual(finished, ['stopped']);
    assert.equal(entries(), 0);
    assert.equal((await start()).status, 'started');
    assert.equal(entries(), 1);
});

test('Stop survives cleanup and worker restart until a different run starts', async t => {
    const { area, start, storage } = await fixture(t);
    const store = {};
    storage.get = async key => ({ [key]: store[key] });
    storage.set = async value => Object.assign(store, structuredClone(value));
    const batch = Promise.withResolvers();
    db.countBusinesses.mock.mockImplementationOnce(() => batch.promise);
    const first = await start();
    const stopping = area.stopTurbo();
    await tick();
    batch.resolve(0);
    await stopping;
    assert.ok(first.runId);
    const outcome = area.getTurboStatus().outcome;
    assert.equal(outcome.runId, first.runId);
    assert.equal(outcome.reason, 'stopped');
    const restored = await import('../background/area-search.js?after-stop');
    await tick();
    assert.deepEqual(restored.getTurboStatus().outcome, outcome);
    const next = await restored.startTurboV3({ ...config, city: '45,12' });
    assert.ok(next.runId);
    assert.notEqual(next.runId, first.runId);
    assert.equal(restored.getTurboStatus().outcome?.reason, undefined);
});

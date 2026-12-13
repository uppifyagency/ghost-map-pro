import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { installMockChromeStorage } from '../lib/swState.js';

const url = new URL('../background/website-extractor.js', import.meta.url).href;
const rows = n => Array.from({ length: n }, (_, i) => ({
    title: 'Row ' + i, googleMapsUrl: 'https://fixture.invalid/' + i
}));
const messages = [];
const popups = [];
// Reload only the worker. A fresh worker has no dependency overrides.
registerHooks({
    resolve(spec, ctx, next) {
        if (ctx.parentURL?.startsWith(url) && spec === '../lib/db.js') {
            const db = `export async function getBusinessesWithoutWebsite() { return ${JSON.stringify(rows(4))}; }
                export function updateExistingBusiness() { throw Error('unexpected write'); }`;
            return { url: 'data:text/javascript,' + encodeURIComponent(db), shortCircuit: true };
        }
        return next(spec, ctx);
    }
});
let generation = 0;
async function wake() {
    const mod = await import(url + '?' + ++generation);
    await tick();
    return mod;
}

test.beforeEach(() => {
    installMockChromeStorage();
    messages.length = popups.length = 0;
    chrome.runtime = { id: 'test', sendMessage: async m => messages.push(structuredClone(m)) };
    chrome.windows = { create: async ({ url }) => { popups.push(url); throw Error('offline'); } };
});
const events = suffix => messages.filter(m => m.action === 'website_extraction_' + suffix).map(m => m.payload);

test('BH24: first session write fails once, retry can finish an empty batch', async () => {
    const mod = await wake();
    const session = chrome.storage.session;
    const set = session.set;
    session.set = async () => { session.set = set; throw Error('unavailable'); };
    const empty = { getBusinessesWithoutWebsite: async () => [] };
    await assert.rejects(mod.extractMissingWebsites({ ...empty, runId: 'failed' }), /unavailable/);
    const failed = await mod.getWebsiteExtractionStatus();
    const retry = await mod.extractMissingWebsites({ ...empty, runId: 'retry' });
    assert.notEqual(retry.status, 'already_running');
    assert.deepEqual([failed.runId, failed.outcome, failed.isRunning], ['failed', 'error', false]);
    const status = await (await wake()).getWebsiteExtractionStatus();
    assert.deepEqual([status.runId, status.outcome, status.total], ['retry', 'empty', 0]);
    assert.deepEqual(events('finished').map(m => m.outcome), ['error', 'empty']);
});

test('BH22: progress waits for the lookup and the database, double start has one pool', async () => {
    const mod = await wake();
    const lookup = Promise.withResolvers();
    const commit = Promise.withResolvers();
    let calls = 0;
    const options = {
        getBusinessesWithoutWebsite: async () => rows(3),
        extractWebsiteFromGMB: () => { calls++; return lookup.promise; },
        updateBusinessMerge: () => commit.promise
    };
    const run = mod.extractMissingWebsites({ ...options, runId: 'first' });
    assert.equal((await mod.extractMissingWebsites(options)).status, 'already_running');
    await tick();
    assert.equal(calls, 3);
    const held = events('progress').at(-1);
    lookup.resolve('https://new.example');
    await tick();
    const writing = events('progress').at(-1);
    commit.resolve(true);
    await run;
    assert.deepEqual([held.current, held.total, writing.current], [0, 3, 0]);
    assert.deepEqual(events('progress').map(m => m.current), [0, 1, 2, 3]);
    const status = await mod.getWebsiteExtractionStatus();
    assert.deepEqual([status.runId, status.outcome, status.found], ['first', 'completed', 3]);
    assert.equal(events('finished').length, 1);
});

test('BH23: abort counts failed attempts and leaves unstarted rows visible', async () => {
    const mod = await wake();
    let calls = 0;
    await mod.extractMissingWebsites({
        getBusinessesWithoutWebsite: async () => rows(25),
        extractWebsiteFromGMB: async () => { calls++; throw Error('offline'); }
    });
    const status = await mod.getWebsiteExtractionStatus();
    console.log('abort', { calls, status });
    assert.equal(calls, 15);
    assert.deepEqual([status.outcome, status.errors, status.current, status.remaining], ['partial', 15, 15, 10]);
    assert.equal(events('finished').length, 1);
    assert.equal(events('finished')[0].remaining, 10);
});

for (const pause of [true, false]) {
    test('wake keeps the batch and skips settled rows, paused = ' + pause, async () => {
        const first = await wake();
        const never = new Promise(() => {});
        void first.extractMissingWebsites({
            runId: 'recover', getBusinessesWithoutWebsite: async () => rows(4),
            extractWebsiteFromGMB: async key => {
                if (key.endsWith('/1')) throw Error('already attempted');
                return never;
            }
        });
        await tick();
        if (pause) assert.equal((await first.pauseWebsiteExtraction()).status, 'paused');
        const next = await wake();
        console.log('wake', { pause, popups });
        if (pause) {
            assert.equal(popups.length, 0);
            assert.equal((await next.getWebsiteExtractionStatus()).isPaused, true);
            assert.equal((await next.extractMissingWebsites()).status, 'already_running');
            assert.equal((await next.resumeWebsiteExtraction()).status, 'resumed');
            await tick();
        }
        assert.deepEqual(popups.sort(), [0, 2, 3].map(i => rows(4)[i].googleMapsUrl));
        const status = await next.getWebsiteExtractionStatus();
        assert.deepEqual([status.runId, status.outcome, status.errors, status.remaining], ['recover', 'partial', 4, 0]);
        assert.equal(events('finished').length, 1);
    });
}

test('stop drains only the active attempts', async () => {
    const mod = await wake();
    const held = Promise.withResolvers();
    const run = mod.extractMissingWebsites({
        getBusinessesWithoutWebsite: async () => rows(4), extractWebsiteFromGMB: () => held.promise
    });
    await tick();
    await mod.stopWebsiteExtraction();
    held.resolve(null);
    await run;
    const status = await mod.getWebsiteExtractionStatus();
    assert.deepEqual([status.outcome, status.current, status.remaining], ['stopped', 3, 1]);
});

test('a transient restore read failure does not permanently reject commands', async () => {
    const session = chrome.storage.session;
    const get = session.get;
    session.get = async () => { session.get = get; throw Error('read unavailable'); };
    const mod = await wake();
    await mod.extractMissingWebsites({ runId: 'after-read', getBusinessesWithoutWebsite: async () => [] });
    assert.equal((await mod.getWebsiteExtractionStatus()).outcome, 'empty');
});

test('failure during candidate lookup replaces an earlier confirmation', async () => {
    const mod = await wake();
    await mod.extractMissingWebsites({ runId: 'previous', getBusinessesWithoutWebsite: async () => [] });
    await assert.rejects(mod.extractMissingWebsites({
        runId: 'current', getBusinessesWithoutWebsite: async () => { throw Error('lookup unavailable'); }
    }), /lookup unavailable/);
    const status = await (await wake()).getWebsiteExtractionStatus();
    assert.deepEqual([status.runId, status.outcome, status.isRunning], ['current', 'error', false]);
});

test('Resume dispatches nothing until the session write commits', async () => {
    const mod = await wake();
    const lookup = Promise.withResolvers();
    let attempts = 0;
    const run = mod.extractMissingWebsites({
        getBusinessesWithoutWebsite: async () => rows(4),
        extractWebsiteFromGMB: async () => { attempts++; await lookup.promise; throw Error('offline'); }
    });
    await tick();
    await mod.pauseWebsiteExtraction();
    lookup.resolve();
    await tick();
    assert.equal(attempts, 3);

    const commit = Promise.withResolvers();
    const session = chrome.storage.session;
    const set = session.set;
    session.set = async record => {
        session.set = set;
        await commit.promise;
        await set(record);
    };
    const resume = mod.resumeWebsiteExtraction();
    await tick();
    const pending = attempts;
    commit.resolve();
    await resume;
    await run;
    assert.equal(pending, 3);
    assert.equal(attempts, 4);
});

test('a late database callback cannot write to a new row or release a newer batch', async () => {
    const mod = await wake();
    const commit = Promise.withResolvers();
    let patch;
    const old = mod.extractMissingWebsites({
        runId: 'old', getBusinessesWithoutWebsite: async () => rows(1),
        extractWebsiteFromGMB: async () => 'https://stale.example',
        updateBusinessMerge: async (key, update) => {
            await commit.promise;
            patch = update({ googleMapsUrl: key });
            return !!patch;
        }
    });
    await tick();
    const fresh = Promise.withResolvers();
    const options = {
        runId: 'fresh', getBusinessesWithoutWebsite: async () => rows(1),
        extractWebsiteFromGMB: () => fresh.promise
    };
    await mod.withWebsiteExtractionReset(async () => {
        assert.equal((await mod.extractMissingWebsites(options)).status, 'reset');
    });
    const next = mod.extractMissingWebsites(options);
    await tick();
    commit.resolve();
    await old;
    assert.equal(patch, null);
    assert.deepEqual(events('finished'), []);
    const current = await mod.getWebsiteExtractionStatus();
    assert.deepEqual([current.runId, current.isRunning, current.current], ['fresh', true, 0]);
    assert.equal((await mod.extractMissingWebsites()).status, 'already_running');
    fresh.resolve(null);
    await next;
    assert.deepEqual(events('finished').map(m => m.runId), ['fresh']);
});

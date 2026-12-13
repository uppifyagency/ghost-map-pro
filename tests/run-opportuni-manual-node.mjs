import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { syncToOpportuni } from '../lib/opportuni-auth.js';

const source = readFileSync(new URL('../ui/sidepanel.js', import.meta.url), 'utf8');
const tab = source.slice(source.indexOf('(function wireOpportuniTab()')).split('\n})();')[0] + '\n})();';
const endpoint = 'https://a.example/api/sync';
const other = 'https://b.example/api/sync';
const business = {
    title: 'Synthetic', googleMapsUrl: 'https://example.test/maps/place/A',
    email: 'private@example.test', emails: ['private@example.test'],
    phone: 'private-phone', social: { fb: 'private-social' }
};

function storage(data) {
    return {
        async get(keys) {
            return structuredClone(Object.fromEntries([].concat(keys).map(k => [k, data[k]])));
        },
        async set(values) { Object.assign(data, structuredClone(values)); },
        async remove(key) { delete data[key]; }
    };
}

async function setup(t) {
    const saved = { opportuni_settings: { enabled: true, endpoint }, opportuni_auth: { token: 'fixture' } };
    const calls = [];
    const confirmations = [];
    const controls = { approve: true, offline: false };
    const chrome = { storage: { local: storage(saved), session: storage({}) }, runtime: {} };
    const previous = globalThis.chrome;
    globalThis.chrome = chrome;
    t.after(() => { globalThis.chrome = previous; });

    async function fetcher(url, options) {
        calls.push({ url, ...options });
        if (controls.offline) throw new TypeError('simulated outage');
        return Response.json({ accepted: 1 });
    }
    chrome.runtime.sendMessage = async ({ action, payload }) => {
        assert.equal(action, 'sync_to_opportuni');
        controls.duringBatch?.();
        const result = await syncToOpportuni({
            snapshotId: payload.snapshotId, coverageComplete: payload.coverageComplete, businesses: [business]
        }, { fetcher });
        return { success: true, ...result };
    };

    const fields = {};
    const document = {
        querySelector: () => document.getElementById('tab'),
        getElementById: id => fields[id] ??= { addEventListener(event, fn) { this[event] = fn; } },
        addEventListener(event, fn) { if (event === 'DOMContentLoaded') fn(); }
    };
    const confirm = message => { confirmations.push(message); return controls.approve; };
    runInNewContext(tab, {
        document, chrome, crypto, TextEncoder, URL, confirm, window: { confirm },
        navigator: { locks: { request: (_name, fn) => fn() } },
        sendMessageWithTimeout: chrome.runtime.sendMessage
    });
    await new Promise(resolve => setImmediate(resolve));
    const sync = async () => {
        await fields.opportuniSyncNowBtn.click();
        return fields.opportuniSyncStatus.textContent;
    };
    return { saved, calls, controls, confirmations, fields, sync };
}

test('manual confirmation sends only metadata once to the displayed destination', async t => {
    const { fields, calls, controls, confirmations, sync } = await setup(t);
    assert.equal(calls.length, 0);
    controls.approve = false;
    assert.doesNotMatch(await sync(), /Sync OK/);
    assert.equal(calls.length, 0);
    controls.approve = true;
    fields.opportuniToken.value = 'rotated';
    await fields.opportuniToken.change();
    const status = await sync();
    assert.equal(calls.length, 1, status);
    assert.match(status, /Sync OK/);
    assert.ok(confirmations.at(-1).includes(endpoint));
    const [post] = calls;
    assert.equal(post.url, endpoint);
    assert.equal(post.method, 'POST');
    assert.equal(post.redirect, 'error');
    assert.ok(post.headers.Authorization === 'Bearer rotated');
    assert.doesNotMatch(post.body, /private|rotated/);
    assert.equal(JSON.parse(post.body).businesses[0].name, 'Synthetic');
});

for (const [label, change] of [
    ['consent revoked', s => { s.opportuni_settings.enabled = false; }],
    ['token removed', s => { delete s.opportuni_auth; }],
    ['token replaced', s => { s.opportuni_auth.token = 'rotated'; }],
    ['destination changed', s => { s.opportuni_settings.endpoint = other; }]
]) {
    for (const timing of ['before click', 'during batch']) {
        test(`${label} ${timing} prevents sending and survives a stale click`, async t => {
            const { saved, calls, controls, sync } = await setup(t);
            const expected = structuredClone(saved);
            change(expected);
            if (timing === 'before click') change(saved);
            else controls.duringBatch = () => change(saved);
            assert.doesNotMatch(await sync(), /Sync OK/);
            assert.deepEqual(saved.opportuni_settings, expected.opportuni_settings);
            assert.ok(saved.opportuni_auth?.token === expected.opportuni_auth?.token);
            assert.equal(calls.length, 0);
        });
    }
}

test('editing one field cannot restore consent or a removed token', async t => {
    const { saved, fields, calls } = await setup(t);
    saved.opportuni_settings.enabled = false;
    delete saved.opportuni_auth;
    fields.opportuniEndpoint.value = other;
    await fields.opportuniEndpoint.change();
    assert.deepEqual(saved, { opportuni_settings: { enabled: false, endpoint: other } });
    fields.opportuniToken.value = 'new';
    await fields.opportuniToken.change();
    assert.equal(saved.opportuni_settings.enabled, false);
    assert.equal(calls.length, 0);
});

test('a network failure is one attempt without a success message', async t => {
    const { controls, calls, sync } = await setup(t);
    controls.offline = true;
    const status = await sync();
    assert.equal(calls.length, 1, status);
    assert.match(status, /simulated outage/);
    assert.doesNotMatch(status, /Sync OK/);
});

test('no manual confirmation means no upload, even with a token and consent', async t => {
    const { calls } = await setup(t);
    const result = await chrome.runtime.sendMessage({
        action: 'sync_to_opportuni', payload: { snapshotId: 'unconfirmed' }
    });
    assert.equal(result.skipped, true);
    assert.equal(calls.length, 0);
});

test('a remote plain HTTP endpoint cannot receive the bearer token', async t => {
    const { saved, fields, sync, calls } = await setup(t);
    saved.opportuni_settings.endpoint = fields.opportuniEndpoint.value = 'http://remote.example/api/sync';
    assert.doesNotMatch(await sync(), /Sync OK/);
    assert.equal(calls.length, 0);
});

test('a later endpoint save cannot hide a failed token write, even on a second click', async t => {
    const { fields, calls, sync, confirmations } = await setup(t);
    const local = chrome.storage.local;
    const set = local.set;
    local.set = async values => {
        if (values.opportuni_auth) throw new Error('simulated write failure');
        return set(values);
    };
    fields.opportuniToken.value = 'replacement';
    await fields.opportuniToken.change().catch(() => {});
    fields.opportuniEndpoint.value = other;
    await fields.opportuniEndpoint.change();
    for (let i = 0; i < 2; i++) {
        const status = await sync();
        assert.equal(calls.length, 0);
        assert.equal(confirmations.length, 0);
        assert.doesNotMatch(status, /Sync OK|replacement|fixture/);
    }

    local.set = set;
    await fields.opportuniToken.change();
    assert.match(await sync(), /Sync OK/);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, other);
    assert.ok(calls[0].headers.Authorization === 'Bearer replacement');
});

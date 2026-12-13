import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../ui/sidepanel.html', import.meta.url), 'utf8');
const controller = readFileSync(new URL('../ui/sidepanel.js', import.meta.url), 'utf8');
const initial = { rateLimit: 12, maxConcurrent: 1, timeout: 30 };

const background = readFileSync(new URL('../background/index.js', import.meta.url), 'utf8');
const limits = background.slice(background.indexOf('const SETTINGS_LIMITS ='), background.indexOf('async function loadSettings()'));
const handler = background.match(/^async function handleMessage\([\s\S]*?^}/m)[0];

function worker(storage = {}, beforeWrite = () => {}) {
    const writes = [];
    const local = {
        async get(keys) { return Object.fromEntries(keys.map(key => [key, storage[key]])); },
        async set(data) {
            await beforeWrite(data);
            writes.push(structuredClone(data));
            Object.assign(storage, data);
        }
    };
    const jobQueue = { maxConcurrent: 3, meanDelayMs: 1200 };
    const context = {
        chrome: { runtime: {}, storage: { local } }, jobQueue,
        CONFIG: { rateLimits: { emailScraping: { timeout: 30000 } } },
        getAutoScaler: () => ({ setConcurrency() {}, reconfigure() {} }),
        logger: { info() {}, warn() {}, error() {} },
        _initialized: true, emailClearing: false, validateMessageSender: () => ({ allowed: true })
    };
    runInNewContext(limits + handler, context);
    return { local, writes, storage, jobQueue, send: context.handleMessage };
}

async function panel(sw = worker(), send = sw.send) {
    const updates = [], notices = [];
    const nodes = {};
    function element(id) {
        return nodes[id] ??= {
            style: {},
            addEventListener(event, handler) { this[event] = handler; }
        };
    }
    const fields = ['settingRateLimit', 'settingMaxConcurrent', 'settingTimeout'].map(id => {
        const tag = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))[0];
        const attr = name => tag.match(new RegExp(`${name}="([^"]*)"`))[1];
        const input = element(id);
        Object.assign(input, {
            value: attr('value'), defaultValue: attr('value'), min: attr('min'), max: attr('max'),
            reportValidity() {
                if (this.value === '') return !tag.includes('required');
                const n = this.valueAsNumber;
                return Number.isInteger(n) && n >= this.min && n <= this.max;
            }
        });
        Object.defineProperty(input, 'valueAsNumber', { get() { return this.value === '' ? NaN : Number(this.value); } });
        return input;
    });
    const context = {
        document: { getElementById: element, querySelectorAll: () => [], addEventListener() {} },
        crypto: globalThis.crypto, setInterval() {},
        window: { addEventListener() {}, async sendMessageWithTimeout(message) {
            assert.equal(message.action, 'update_settings');
            updates.push(structuredClone(message.settings));
            return send(structuredClone(message));
        } },
        chrome: { runtime: { onMessage: { addListener() {} } }, storage: { local: sw.local } }
    };
    runInNewContext(controller, context);
    context.showToast = (_, type) => notices.push(type);
    context.loadStats = context.resyncEmailRunState = async () => {};
    await context.initialize();
    await nodes.settingsBtn.click();
    return { ...nodes, writes: sw.writes, updates, notices, values: () => fields.map(input => input.valueAsNumber) };
}

test('valid saved preferences survive opening and saving unchanged', async () => {
    const ui = await panel(worker({ ghostMapSettings: initial }));
    assert.deepEqual(ui.values(), [12, 1, 30]);
    assert.equal(ui.writes.length, 0);
    await ui.saveSettingsBtn.click();
    assert.deepEqual(ui.writes, [{ ghostMapSettings: initial }]);
    assert.deepEqual(ui.updates, [initial]);
    assert.deepEqual(ui.notices, ['success']);
});

test('Cancel discards 4 and a timeout-only save keeps concurrency at 1', async () => {
    const ui = await panel();
    ui.settingRateLimit.value = '12';
    ui.settingMaxConcurrent.value = '1';
    await ui.saveSettingsBtn.click();
    assert.deepEqual(ui.writes, [{ ghostMapSettings: initial }]);
    await ui.settingsBtn.click();
    ui.settingMaxConcurrent.value = '4';
    await ui.cancelSettingsBtn.click();
    await ui.settingsBtn.click();
    const reopened = ui.values();
    assert.equal(ui.writes.length, 1);
    ui.settingTimeout.value = '45';
    await ui.saveSettingsBtn.click();
    const expected = { ...initial, timeout: 45 };
    assert.deepEqual(reopened, [12, 1, 30]);
    assert.deepEqual(ui.writes, [{ ghostMapSettings: initial }, { ghostMapSettings: expected }]);
    assert.deepEqual(ui.updates, [initial, expected]);
    assert.equal(ui.settingsModal.style.display, 'none');
});

test('out-of-range, empty and fractional inputs never reach storage or the worker', async () => {
    for (const [id, value] of [['settingMaxConcurrent', '8'], ['settingMaxConcurrent', '1.5'],
        ['settingRateLimit', '1'], ['settingRateLimit', '61'], ['settingTimeout', ''], ['settingTimeout', '121']]) {
        const ui = await panel();
        ui[id].value = value;
        await ui.saveSettingsBtn.click();
        assert.equal(ui.writes.length, 0, id + '=' + value);
        assert.equal(ui.updates.length, 0);
        assert.equal(ui.settingsModal.style.display, 'flex');
    }
});

test('a fresh profile keeps the 1200 ms mean delay when only the timeout changes', async () => {
    const ui = await panel();
    assert.deepEqual(ui.values(), [50, 5, 30]);
    ui.settingTimeout.value = '120';
    await ui.saveSettingsBtn.click();
    assert.deepEqual(ui.writes, [{ ghostMapSettings: { rateLimit: 50, maxConcurrent: 5, timeout: 120 } }]);
});

test('legacy values follow worker limits without a write on open, newer settings win on reopen', async () => {
    const storage = { userSettings: { rateLimit: '37', maxConcurrent: 8, timeout: 93 } };
    const ui = await panel(worker(storage));
    assert.deepEqual(ui.values(), [37, 5, 93]);
    await ui.closeSettingsBtn.click();
    storage.ghostMapSettings = { rateLimit: 1, maxConcurrent: 2, timeout: 150 };
    await ui.settingsBtn.click();
    assert.deepEqual(ui.values(), [2, 2, 120]);
    assert.equal(ui.writes.length, 0);
});

test('a negative or missing worker acknowledgement keeps the editor open without saving', async () => {
    for (const reply of [
        { status: 'updated', applied: false, persisted: true },
        { status: 'error', applied: true, persisted: true },
        { status: 'updated', applied: true },
        null
    ]) {
        const ui = await panel(worker(), () => reply);
        await ui.saveSettingsBtn.click();
        assert.equal(ui.updates.length, 1);
        assert.equal(ui.writes.length, 0);
        assert.deepEqual(ui.notices, ['error']);
        assert.equal(ui.settingsModal.style.display, 'flex');
    }
});

test('a late reply to panel A cannot overwrite a newer save from panel B', async () => {
    const sw = worker();
    const held = Promise.withResolvers();
    const release = Promise.withResolvers();
    const a = await panel(sw, async message => {
        const reply = await sw.send(message);
        held.resolve();
        await release.promise;
        return reply;
    });
    const b = await panel(sw);
    a.settingMaxConcurrent.value = '1';
    const pending = a.saveSettingsBtn.click();
    await held.promise;
    b.settingMaxConcurrent.value = '4';
    await b.saveSettingsBtn.click();
    release.resolve();
    await pending;
    await a.settingsBtn.click();
    assert.deepEqual(sw.writes.map(w => w.ghostMapSettings.maxConcurrent), [1, 4]);
    assert.deepEqual([a.values()[1], sw.storage.ghostMapSettings.maxConcurrent, sw.jobQueue.maxConcurrent], [4, 4, 4]);
});

test('overlapping saves wait for storage before applying in order', async () => {
    const release = Promise.withResolvers();
    const attempts = [];
    const sw = worker({}, async ({ ghostMapSettings }) => {
        attempts.push(ghostMapSettings.maxConcurrent);
        if (ghostMapSettings.maxConcurrent === 1) await release.promise;
    });
    const save = maxConcurrent => sw.send({ action: 'update_settings', persist: true, settings: { ...initial, maxConcurrent } });
    const pending = Promise.all([save(1), save(4)]);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(attempts, [1]);
    assert.equal(sw.jobQueue.maxConcurrent, 3);
    release.resolve();
    const replies = await pending;
    assert.deepEqual(replies.map(r => r.persisted), [true, true]);
    assert.deepEqual(attempts, [1, 4]);
    assert.deepEqual([sw.storage.ghostMapSettings.maxConcurrent, sw.jobQueue.maxConcurrent], [4, 4]);
});

test('a failed write leaves the live values unchanged and permits retry', async () => {
    let fail = true;
    const sw = worker({}, () => { if (fail) throw Error('storage unavailable'); });
    const ui = await panel(sw);
    ui.settingMaxConcurrent.value = '2';
    ui.settingRateLimit.value = '12';
    await ui.saveSettingsBtn.click();
    assert.deepEqual([sw.jobQueue.maxConcurrent, sw.jobQueue.meanDelayMs], [3, 1200]);
    assert.equal(sw.writes.length, 0);
    assert.deepEqual(ui.notices, ['error']);
    assert.equal(ui.settingsModal.style.display, 'flex');
    assert.equal(ui.saveSettingsBtn.disabled, false);
    fail = false;
    await ui.saveSettingsBtn.click();
    assert.deepEqual(ui.notices, ['error', 'success']);
    assert.equal(sw.writes.length, 1);
    assert.deepEqual([sw.storage.ghostMapSettings.maxConcurrent, sw.jobQueue.maxConcurrent], [2, 2]);
});

test('only explicit complete valid saves persist, temporary updates still clamp', async () => {
    const sw = worker();
    for (const settings of [{ ...initial, maxConcurrent: 8 }, { ...initial, rateLimit: 2.5 }, { timeout: 30 }]) {
        const reply = await sw.send({ action: 'update_settings', persist: true, settings });
        assert.notEqual(reply.status, 'updated');
    }
    assert.equal(sw.jobQueue.maxConcurrent, 3);
    const reply = await sw.send({ action: 'update_settings', settings: { maxConcurrent: 8 } });
    assert.equal(reply.applied, true);
    assert.equal(sw.jobQueue.maxConcurrent, 5);
    assert.equal(sw.writes.length, 0);
});

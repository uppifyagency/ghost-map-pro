import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../ui/sidepanel.html', import.meta.url), 'utf8');
const controller = readFileSync(new URL('../ui/sidepanel.js', import.meta.url), 'utf8');
const initial = { rateLimit: 12, maxConcurrent: 1, timeout: 30 };

async function panel(storage = {}, reply = { status: 'updated', applied: true }) {
    const writes = [], updates = [], notices = [];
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
        setInterval() {},
        window: { addEventListener() {}, async sendMessageWithTimeout(message) {
            assert.equal(message.action, 'update_settings');
            updates.push(structuredClone(message.settings));
            return reply;
        } },
        chrome: { runtime: { onMessage: { addListener() {} } }, storage: { local: {
            async get(keys) { return Object.fromEntries(keys.map(key => [key, storage[key]])); },
            async set(data) { writes.push(structuredClone(data)); Object.assign(storage, data); }
        } } }
    };
    runInNewContext(controller, context);
    context.showToast = (_, type) => notices.push(type);
    context.loadStats = context.resyncEmailRunState = async () => {};
    await context.initialize();
    await nodes.settingsBtn.click();
    return { ...nodes, writes, updates, notices, values: () => fields.map(input => input.valueAsNumber) };
}

test('valid saved preferences survive opening and saving unchanged', async () => {
    const ui = await panel({ ghostMapSettings: initial });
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
    const ui = await panel(storage);
    assert.deepEqual(ui.values(), [37, 5, 93]);
    await ui.closeSettingsBtn.click();
    storage.ghostMapSettings = { rateLimit: 1, maxConcurrent: 2, timeout: 150 };
    await ui.settingsBtn.click();
    assert.deepEqual(ui.values(), [2, 2, 120]);
    assert.equal(ui.writes.length, 0);
});

test('a negative or missing worker acknowledgement keeps the editor open without saving', async () => {
    for (const reply of [{ status: 'updated', applied: false }, { status: 'error', applied: true }, null]) {
        const ui = await panel({}, reply);
        await ui.saveSettingsBtn.click();
        assert.equal(ui.updates.length, 1);
        assert.equal(ui.writes.length, 0);
        assert.deepEqual(ui.notices, ['error']);
        assert.equal(ui.settingsModal.style.display, 'flex');
    }
});

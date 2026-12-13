import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Load the real handlers without starting the extension or its service worker.
function load(file, names, context = {}) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    const functions = names.map(name => {
        const match = source.match(new RegExp('^(?:async )?function ' + name + '\\([^]*?^}', 'm'));
        assert.ok(match, name);
        return match[0];
    });
    return new Function(...Object.keys(context), functions.join('\n') + '\nreturn ' + names[0])(...Object.values(context));
}

const parse = load('ui/sidepanel.js', ['parseUrlFile']);

test('bare hosts containing header names survive CSV import', () => {
    assert.deepEqual(parse('website,url\nwebsite-lab.example\ncurl.example\nplain.example', 'sites.csv'),
        ['https://website-lab.example', 'https://curl.example', 'https://plain.example']);
});

test('filter platform hosts and subdomains, deduplicate paths', () => {
    assert.deepEqual(parse('https://google.com https://maps.Google.com https://plain.example/a https://plain.example/b', 'sites.txt'),
        ['https://plain.example']);
});

test('a platform name inside another host is allowed', () => {
    assert.deepEqual(parse('[link](https://google.com.example/a) https://notgoogle.com', 'sites.md'),
        ['https://google.com.example', 'https://notgoogle.com']);
});

for (const [sites, saved, duplicates, errors] of [
    [['full'], 0, 0, 1],
    [['ok', 'existing', 'full'], 1, 1, 1],
    [['existing'], 0, 1, 0],
    [['ok'], 1, 0, 0]
]) {
    test('import result for ' + sites.join(', '), async () => {
        const importUrls = load('background/index.js', ['handleUrlImport', 'handleBusinessBatch'], {
            logger: { info() {}, error() {} },
            async handleBusinessFound({ website }) {
                if (website === 'https://full.example') throw new DOMException('Full', 'QuotaExceededError');
                return { status: website === 'https://existing.example' ? 'duplicate' : 'saved' };
            }
        });
        const result = await importUrls(sites.map(site => 'https://' + site + '.example'));
        assert.equal(result.saved, saved);
        assert.equal(result.duplicates, duplicates);
        assert.equal(result.errors, errors);
        assert.equal(result.success, errors === 0);
        if (errors) assert.equal(result.quotaFailures, errors);
    });
}

test('discovery activity reads the content script payload and retains older messages', () => {
    const activities = [];
    const receive = load('ui/sidepanel.js', ['handleBackgroundMessage'], {
        addActivity: item => activities.push(item), loadStats() {}
    });
    receive({ action: 'business_found', payload: { title: 'Signal', website: 'https://signal.example' } });
    receive({ action: 'business_found', payload: { title: 'Offline' } });
    receive({ action: 'business_found', business: { title: 'Legacy', website: 'https://legacy.example' } });
    assert.deepEqual(activities, [
        { name: 'Signal', status: 'success', detail: '+website' },
        { name: 'Offline', status: 'warning', detail: 'no website' },
        { name: 'Legacy', status: 'success', detail: '+website' }
    ]);
});

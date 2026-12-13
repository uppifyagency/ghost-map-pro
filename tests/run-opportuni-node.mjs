#!/usr/bin/env node
/**
 * Node test for lib/opportuni-auth.js (additive GMP module).
 * Runs without Chrome APIs by stubbing globals.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

// Stub chrome.* APIs (lib expects optional chaining; null is fine).
global.chrome = undefined;

const mod = await import('../lib/opportuni-auth.js');

test('extractPlaceId pulls hex CID from canonical Maps URL', () => {
    const url = 'https://www.google.com/maps/place/Foo/@45.46,9.18,17z/data=!4m6!3m5!1s0x4786c6f4f4f4f4f4:0x1234567890abcdef!8m2!3d45.46!4d9.18';
    assert.equal(mod.extractPlaceId(url), '0x4786c6f4f4f4f4f4:0x1234567890abcdef');
});

test('extractPlaceId returns null for empty input', () => {
    assert.equal(mod.extractPlaceId(null), null);
    assert.equal(mod.extractPlaceId(''), null);
    assert.equal(mod.extractPlaceId(123), null);
});

test('extractPlaceId falls back to encoded place identifier', () => {
    const url = 'https://www.google.com/maps/place/Pizzeria+Da+Mario';
    assert.equal(mod.extractPlaceId(url), 'Pizzeria Da Mario');
});

test('deidentifyBusiness drops PII keys', () => {
    const input = {
        title: 'Pizzeria',
        category: 'Pizza',
        rating: 4.5,
        email: 'spam@example.com',
        phone: '+39 02 1234567',
        social: { fb: 'fb.com/x' }
    };
    const out = mod.deidentifyBusiness(input);
    assert.equal(out.title, 'Pizzeria');
    assert.equal(out.rating, 4.5);
    assert.equal(out.email, undefined, 'email leaked');
    assert.equal(out.phone, undefined, 'phone leaked');
    assert.equal(out.social, undefined, 'social leaked');
    // Non-mutating
    assert.equal(input.email, 'spam@example.com');
});

test('buildSyncPayload de-identifies + drops entries without place_id', () => {
    const businesses = [
        {
            googleMapsUrl: 'https://www.google.com/maps/place/X/data=!1s0xdead:0xbeef!8m2',
            title: 'Bar Centro',
            category: 'Bar',
            rating: 4.2,
            reviews: 50,
            email: 'leak@bar.it',
            location: { lat: 45.46, lng: 9.18 }
        },
        {
            // No googleMapsUrl, no place_id → must be dropped
            title: 'Ghost',
            email: 'ghost@x.it'
        }
    ];
    const payload = mod.buildSyncPayload({
        snapshotId: 'snap-1',
        coverageComplete: true,
        businesses
    });
    assert.equal(payload.snapshot_id, 'snap-1');
    assert.equal(payload.coverage_complete, true);
    assert.equal(payload.businesses.length, 1, 'ghost row not filtered');
    const b = payload.businesses[0];
    assert.equal(b.place_id, '0xdead:0xbeef');
    assert.equal(b.name, 'Bar Centro');
    assert.equal(b.rating, 4.2);
    // PII NOT present in serialized JSON
    const serialized = JSON.stringify(payload);
    assert.ok(!serialized.includes('leak@bar.it'), 'email PII serialized');
    assert.ok(!serialized.includes('+39'), 'phone PII serialized');
});

test('syncToOpportuni skips when CONFIG.opportuni.enabled is false (default)', async () => {
    const { CONFIG } = await import('../lib/config.js');
    assert.equal(CONFIG.opportuni.enabled, false, 'default must be OFF');
    const fakeFetch = async () => { throw new Error('fetch should not be called'); };
    const result = await mod.syncToOpportuni(
        { snapshotId: 's1', coverageComplete: false, businesses: [] },
        { fetcher: fakeFetch }
    );
    assert.equal(result.skipped, true);
    assert.equal(result.reason, 'opportuni_disabled');
});

test('syncToOpportuni POSTs payload when enabled + token set', async () => {
    const { CONFIG } = await import('../lib/config.js');
    const original = CONFIG.opportuni.enabled;
    CONFIG.opportuni.enabled = true;
    CONFIG.opportuni.userToken = 'test-token-abc';
    try {
        let captured = null;
        const fakeFetch = async (url, opts) => {
            captured = { url, opts };
            return {
                ok: true,
                status: 200,
                json: async () => ({ accepted: 1 })
            };
        };
        const result = await mod.syncToOpportuni({
            snapshotId: 'snap-2',
            coverageComplete: true,
            businesses: [{
                googleMapsUrl: 'https://www.google.com/maps/place/Z/data=!1s0xa:0xb',
                title: 'Z',
                rating: 5.0
            }]
        }, { fetcher: fakeFetch });
        assert.equal(result.accepted, 1);
        assert.ok(captured.url.includes('/api/sync'));
        const body = JSON.parse(captured.opts.body);
        assert.equal(body.snapshot_id, 'snap-2');
        assert.equal(body.businesses.length, 1);
        assert.equal(captured.opts.headers.Authorization, 'Bearer test-token-abc');
    } finally {
        CONFIG.opportuni.enabled = original;
        CONFIG.opportuni.userToken = null;
    }
});

test('syncToOpportuni throws on HTTP error', async () => {
    const { CONFIG } = await import('../lib/config.js');
    CONFIG.opportuni.enabled = true;
    CONFIG.opportuni.userToken = 'tok';
    try {
        const fakeFetch = async () => ({
            ok: false,
            status: 500,
            text: async () => 'boom'
        });
        await assert.rejects(
            mod.syncToOpportuni(
                {
                    snapshotId: 's',
                    coverageComplete: false,
                    businesses: [{ googleMapsUrl: 'https://x/maps/place/Y/data=!1s0xa:0xb' }]
                },
                { fetcher: fakeFetch }
            ),
            /HTTP 500/
        );
    } finally {
        CONFIG.opportuni.enabled = false;
        CONFIG.opportuni.userToken = null;
    }
});


test('canonical Maps rows with the same slug keep distinct CIDs and original keys', () => {
    const base = 'https://www.google.com/maps/place/Synthetic';
    const keys = [base + '?cid=0xa%3A0xb', base + '?cid=0xa%3a0xc&hl=it'];
    const businesses = keys.map(googleMapsUrl => Object.freeze({ googleMapsUrl }));
    const payload = mod.buildSyncPayload({ snapshotId: 'distinct', businesses });
    assert.deepEqual(payload.businesses.map(b => b.place_id), ['0xa:0xb', '0xa:0xc']);
    assert.deepEqual(payload.businesses.map(b => b.google_url), keys);
    assert.equal(mod.extractPlaceId(base + '?cid=0xa:0xb'), '0xa:0xb');
});

test('a malformed CID never becomes the valid hex prefix', () => {
    const base = 'https://www.google.com/maps/place/Synthetic';
    for (const suffix of ['/data=!1s0xa:0xbzzz!8m2', '?cid=0xa%3A0xbzzz', '?cid=0xa:0xbxt']) {
        assert.equal(mod.extractPlaceId(base + suffix), 'Synthetic');
    }
});

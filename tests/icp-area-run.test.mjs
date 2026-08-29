/**
 * scripts/icp-area-run.mjs — the service-worker script-cache purge.
 * Run: node --test tests/icp-area-run.test.mjs
 *
 * ─── WHY THIS SUITE EXISTS ────────────────────────────────────────────────
 * MV3 stores the extension service worker's script body in
 * `<profile>/Default/Service Worker/ScriptCache`, and `Extensions.loadUnpacked`
 * does not invalidate it. On 2026-08-27 two runs on a persistent profile
 * executed a stale compilation of `background/area-search.js` — the YIELD-01b
 * fix was on disk and absent from the parsed source — and the runs were read as
 * evidence about a fix that had never been in the binary.
 *
 * The purge is one `rmSync`, so what needs guarding is not the deletion but its
 * BLAST RADIUS: it must take the script cache and leave `Default/IndexedDB`,
 * which holds every sourced business, completely alone. A purge that also ate
 * the DB would turn a silent-wrong-code bug into a silent-data-loss bug.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { purgeServiceWorkerScriptCache } from '../scripts/icp-area-run.mjs';

/** A profile with the directories that matter, each holding a recognisable file. */
function fixtureProfile() {
    const root = mkdtempSync(path.join(tmpdir(), 'gmp-purge-test-'));
    const put = (rel, body) => {
        const full = path.join(root, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, body, 'utf8');
        return full;
    };
    return {
        root,
        scriptCache: put('Default/Service Worker/ScriptCache/index', 'stale area-search.js body'),
        swDatabase: put('Default/Service Worker/Database/000003.log', 'registration'),
        indexedDb: put('Default/IndexedDB/chrome-extension_abc_0.indexeddb.leveldb/CURRENT', '1139 businesses'),
        codeCache: put('Default/Code Cache/js/aaa', 'compiled'),
        prefs: put('Default/Preferences', '{}')
    };
}

test('the script cache is gone after a purge', () => {
    const f = fixtureProfile();
    assert.equal(purgeServiceWorkerScriptCache(f.root), true);
    assert.equal(existsSync(f.scriptCache), false);
    assert.equal(existsSync(f.swDatabase), false);
    assert.equal(existsSync(path.join(f.root, 'Default', 'Service Worker')), false);
});

test('IndexedDB survives — the purge must never cost sourced businesses', () => {
    const f = fixtureProfile();
    purgeServiceWorkerScriptCache(f.root);
    assert.equal(existsSync(f.indexedDb), true);
    assert.equal(readFileSync(f.indexedDb, 'utf8'), '1139 businesses');
});

test('the rest of the profile is untouched', () => {
    const f = fixtureProfile();
    purgeServiceWorkerScriptCache(f.root);
    assert.equal(existsSync(f.codeCache), true, 'Code Cache is not the culprit and is not collateral');
    assert.equal(existsSync(f.prefs), true);
});

test('a profile with no script cache reports false rather than throwing', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'gmp-purge-empty-'));
    assert.equal(purgeServiceWorkerScriptCache(root), false);
});

test('a profile directory that does not exist at all is not an error', () => {
    const missing = path.join(tmpdir(), 'gmp-purge-absent-does-not-exist-12345');
    assert.equal(existsSync(missing), false);
    assert.equal(purgeServiceWorkerScriptCache(missing), false);
});

test('purging twice is idempotent', () => {
    const f = fixtureProfile();
    assert.equal(purgeServiceWorkerScriptCache(f.root), true);
    assert.equal(purgeServiceWorkerScriptCache(f.root), false);
    assert.equal(existsSync(f.indexedDb), true);
});

test('it targets Default, not the profile root — a sibling copy is left alone', () => {
    // Chrome writes per-profile-directory; only `Default` is the one the driver
    // launches. A purge that globbed the whole root would hit other profiles.
    const f = fixtureProfile();
    const other = path.join(f.root, 'Profile 2', 'Service Worker', 'ScriptCache', 'index');
    mkdirSync(path.dirname(other), { recursive: true });
    writeFileSync(other, 'other profile', 'utf8');
    purgeServiceWorkerScriptCache(f.root);
    assert.equal(existsSync(other), true);
});

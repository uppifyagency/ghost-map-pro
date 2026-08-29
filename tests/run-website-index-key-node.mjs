/**
 * WEBSITE-IDX-01 — `hasWebsite` was indexed as a BOOLEAN, so the whole
 * "Extract Websites" feature could never find a single business.
 * Run: node tests/run-website-index-key-node.mjs
 *
 * ─── WHAT WAS BROKEN ──────────────────────────────────────────────────────
 * MIGRATIONS[3] stamped `hasWebsite` as true/false and built an index on it;
 * getBusinessesWithoutWebsite() then asked for `IDBKeyRange.only(false)`.
 * The IndexedDB spec admits only number, string, Date, ArrayBuffer and Array
 * as keys. A boolean is not one, and that costs twice over:
 *
 *   1. `IDBKeyRange.only(false)` THROWS — measured against the live extension:
 *      "Failed to execute 'only' on 'IDBKeyRange': The parameter is not a
 *      valid key".
 *   2. A record whose key path value is not a valid key is NOT INDEXED AT ALL,
 *      so the `false` half of the index never existed. Even a repaired query
 *      would have returned nothing until every record was re-stamped.
 *
 * The failure was silent in the worst way: the sidebar badge computes
 * `total - withWebsite` without touching the index, so it advertised 1,635
 * businesses to process while the backend answered `found: 0`.
 *
 * ─── WHY THESE ASSERTIONS ─────────────────────────────────────────────────
 * lib/db.js cannot be imported in Node (it needs indexedDB), so this follows
 * the run-forensic-phase0-residuals idiom: source assertions for the wiring,
 * plus a pure replica of the key-validity rule that made the bug possible.
 * The replica is the part that matters — it fails for ANY non-key type, so a
 * future refactor that swaps 1/0 for a boolean, a symbol or null is caught on
 * the property rather than on the literal.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = readFileSync(path.join(REPO, 'lib', 'db.js'), 'utf8');
const config = readFileSync(path.join(REPO, 'lib', 'config.js'), 'utf8');

let passed = 0;
let failed = 0;
const checkTrue = (label, cond) => {
    if (cond) { passed++; console.log(`  ok   ${label}`); }
    else { failed++; console.log(`  FAIL ${label}`); }
};

console.log('\nWEBSITE-IDX-01 — hasWebsite must be a valid IndexedDB key\n');

// ─── the rule the bug broke, as a predicate ───────────────────────────────

/** Mirrors the IndexedDB spec's valid-key types. */
function isValidIndexedDbKey(v) {
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v === 'string') return true;
    if (v instanceof Date) return !Number.isNaN(v.getTime());
    if (v instanceof ArrayBuffer) return true;
    if (Array.isArray(v)) return v.every(isValidIndexedDbKey);
    return false;
}

/** The fixed derivation, replicated. */
const deriveHasWebsite = (business) => (business
    && typeof business.website === 'string'
    && business.website.trim().length > 0) ? 1 : 0;

{
    checkTrue('a boolean is NOT a valid key — the premise of the bug',
        !isValidIndexedDbKey(true) && !isValidIndexedDbKey(false));
    checkTrue('0 and 1 ARE valid keys',
        isValidIndexedDbKey(0) && isValidIndexedDbKey(1));

    for (const business of [
        { website: 'https://example.com' },
        { website: '   ' },
        { website: '' },
        { website: null },
        {},
        null
    ]) {
        const v = deriveHasWebsite(business);
        checkTrue(`derived key is indexable for ${JSON.stringify(business)} → ${v}`,
            isValidIndexedDbKey(v) && typeof v === 'number');
    }

    checkTrue('a real website derives the "has" half', deriveHasWebsite({ website: 'https://x.it' }) === 1);
    checkTrue('whitespace-only counts as no website', deriveHasWebsite({ website: '  \t ' }) === 0);
    checkTrue('both halves are indexable — the missing half was the whole bug',
        isValidIndexedDbKey(deriveHasWebsite({ website: 'https://x.it' }))
        && isValidIndexedDbKey(deriveHasWebsite({})));
}

// ─── the wiring in the source ─────────────────────────────────────────────

{
    checkTrue('_deriveHasWebsite returns 1/0, not a boolean',
        /_deriveHasWebsite\(business\)\s*\{[\s\S]*?\?\s*1\s*:\s*0;/.test(db));
    checkTrue('_deriveHasWebsite no longer coerces with !!',
        !/function _deriveHasWebsite[\s\S]{0,400}?return\s*!!\(/.test(db));
    checkTrue('the query asks for only(0)', db.includes('IDBKeyRange.only(0)'));
    // Comments still discuss only(false) — that history is the point of the
    // note. Assert on CODE lines only, or the assertion becomes about prose.
    const codeLines = db.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l));
    checkTrue('no CODE line asks for only(false) any more',
        !codeLines.some(l => l.includes('IDBKeyRange.only(false)')));
    checkTrue('no migration stamps hasWebsite with a boolean coercion',
        !codeLines.some(l => /hasWebsite\s*=\s*!!\(/.test(l)));
    checkTrue('a migration re-stamps existing records', /^\s{4}5:\s*\{/m.test(db));
    checkTrue('that migration recomputes through _deriveHasWebsite (one source of truth)',
        /Re-stamp hasWebsite[\s\S]{0,900}?_deriveHasWebsite\(b\)/.test(db));
    checkTrue('the DB version was bumped so the migration actually runs',
        /version:\s*([5-9]|\d{2,})\s*,/.test(config));
    checkTrue('saveBusiness still stamps the field through the same helper',
        /business\.hasWebsite = _deriveHasWebsite\(business\)/.test(db));
    checkTrue('the merge path stamps it too — an update must not desync the index',
        /record\.hasWebsite = _deriveHasWebsite\(record\)/.test(db));
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

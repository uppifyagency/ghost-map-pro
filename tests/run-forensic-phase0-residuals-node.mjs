/**
 * FORENSIC-2026-06-10 Fase 0 residuals — regression runner for the two
 * out-of-numbering bugs left after the 18 numbered findings were closed
 * (HANDOFF §3.B):
 *
 *   RES-1  lib/db.js — transaction.onabort missing in _transaction and
 *          _saveBusinessOnce. A commit-time abort (quota at flush is the
 *          canonical case, or explicit abort()) fires ONLY the "abort"
 *          event — no request/transaction "error" event — so the wrapping
 *          promise never settled and the save-DLQ pipeline hung forever.
 *
 *   RES-2  lib/businessUpdates.js — buildBusinessUpdates set scrapeError
 *          only on failure but never cleared it on success. updateBusiness
 *          is a full put ({...business, ...updates}), so a stale
 *          scrapeError from a previous failed run survived a successful
 *          re-scrape and getFailedBusinesses (truthiness filter,
 *          db.js ~:1000) re-listed the business in "Retry Failed" forever.
 *
 *   NOTE (adversarial review 2026-06-11): in _transaction the promise
 *   used to resolve at request.onsuccess BEFORE commit, so no hang existed
 *   there. The review surfaced the real residual instead:
 *
 *   RES-3  lib/db.js — _transaction readwrite false-success. Resolving at
 *          request.onsuccess reported success for deleteBusiness/clear whose
 *          commit then aborted (false-positive durability). FIXED in the
 *          same session: readwrite ops now resolve only on
 *          transaction.oncomplete (result captured at onsuccess); readonly
 *          ops keep the fast early resolve.
 *
 * Scope:
 *   • Static source assertions on lib/db.js (not importable in Node —
 *     depends on indexedDB; same idiom as run-batchsave-preventdefault).
 *   • Pure-logic replica of the _saveBusinessOnce promise semantics:
 *     pre-fix replica HANGS on commit-time abort, fixed replica rejects
 *     with the original error name preserved.
 *   • Direct import of buildBusinessUpdates (pure module) + a replica of
 *     the getFailedBusinesses filter to pin the end-to-end effect.
 *
 * Run: node tests/run-forensic-phase0-residuals-node.mjs
 *
 * LAST-SYNCED: 2026-06-11 with lib/db.js _transaction (~:548) /
 *   _saveBusinessOnce (~:656) and lib/businessUpdates.js.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { buildBusinessUpdates } from '../lib/businessUpdates.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

// ─── RES-1 STATIC: lib/db.js has onabort in both transaction sites ────────
console.log('\n━━━ RES-1 static: lib/db.js transaction.onabort ━━━');
const dbSrc = readFileSync(resolve(root, 'lib/db.js'), 'utf8');

// _transaction: locate the generic wrapper block.
const txWrapper = dbSrc.match(
    /async _transaction\(storeName, mode, operation\)[\s\S]*?\n    \}/
);
checkTrue('_transaction block located', !!txWrapper);
if (txWrapper) {
    checkTrue('_transaction registers transaction.onabort',
        /transaction\.onabort\s*=/.test(txWrapper[0]),
        'commit-time abort fires only "abort" — without this the promise never settles');
    checkTrue('_transaction onabort rejects',
        /transaction\.onabort\s*=\s*\(\)\s*=>\s*\{[\s\S]*?reject\(/.test(txWrapper[0]));
    checkTrue('_transaction onabort falls back to AbortError name when transaction.error is null',
        /transaction\.error \|\|[\s\S]*?name:\s*'AbortError'/.test(txWrapper[0]),
        'explicit abort() leaves transaction.error null');
}

// _saveBusinessOnce: locate the single-save block.
const saveOnce = dbSrc.match(
    /async _saveBusinessOnce\(business\)[\s\S]*?\n    \}/
);
checkTrue('_saveBusinessOnce block located', !!saveOnce);
if (saveOnce) {
    checkTrue('_saveBusinessOnce registers transaction.onabort',
        /transaction\.onabort\s*=/.test(saveOnce[0]));
    checkTrue('_saveBusinessOnce onabort logs QUOTA_EXCEEDED for quota aborts',
        /onabort[\s\S]*?QuotaExceededError[\s\S]*?QUOTA_EXCEEDED/.test(saveOnce[0]),
        'commit-time quota arrives via abort, NOT error — the onerror quota log never fires for it');
    checkTrue('_saveBusinessOnce still resolves only on transaction.oncomplete',
        /transaction\.oncomplete\s*=\s*\(\)\s*=>\s*\{[\s\S]*?resolve\(business\.googleMapsUrl\)/.test(saveOnce[0]),
        'AUDIT FIX #3 must be preserved');
}

// Retry classification context: AbortError transient, quota never retried.
checkTrue('AbortError is in TRANSIENT_DB_ERRORS (abort rejection → retried, put is idempotent)',
    /TRANSIENT_DB_ERRORS = new Set\(\[[\s\S]*?'AbortError'/.test(dbSrc));
checkTrue('QuotaExceededError never retried (fast-fail to dead-letter path)',
    /QuotaExceededError'\) return false/.test(dbSrc));

// ─── RES-1 PURE LOGIC: commit-time abort settles the promise ──────────────
console.log('\n━━━ RES-1 pure logic: commit-time abort semantics ━━━');

// Replica of the _saveBusinessOnce promise wiring. handlers = which event
// handlers the implementation registers. The fake transaction reproduces the
// IDB commit-time-abort sequence: put request SUCCEEDS, then the transaction
// aborts at flush (quota) — only "abort" fires, never "error".
function saveOnceReplica({ withOnabort }) {
    return new Promise((resolve, reject) => {
        const transaction = { onerror: null, onabort: null, oncomplete: null, error: null };
        const request = { onsuccess: null, onerror: null };

        request.onsuccess = () => { /* logs only, like production */ };
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => resolve('https://maps.google.com/?cid=1');
        transaction.onerror = () => reject(transaction.error);
        if (withOnabort) {
            transaction.onabort = () => {
                const err = transaction.error || Object.assign(
                    new Error('[DB] Transaction aborted'), { name: 'AbortError' });
                reject(err);
            };
        }

        // Simulate: put succeeds, then commit fails on quota.
        queueMicrotask(() => {
            request.onsuccess();
            transaction.error = Object.assign(
                new Error('quota'), { name: 'QuotaExceededError' });
            if (transaction.onabort) transaction.onabort();
            // NOTE: transaction.onerror is deliberately NOT invoked — per the
            // IDB spec a commit-time failure fires "abort" only.
        });
    });
}

function settleOrHang(promise, ms = 50) {
    return Promise.race([
        promise.then(v => ({ outcome: 'resolved', v }), e => ({ outcome: 'rejected', name: e?.name })),
        new Promise(r => setTimeout(() => r({ outcome: 'hang' }), ms)),
    ]);
}

{
    const broken = await settleOrHang(saveOnceReplica({ withOnabort: false }));
    check('PRE-FIX replica: promise never settles on commit-time abort (the DLQ hang)',
        broken.outcome, 'hang');

    const fixed = await settleOrHang(saveOnceReplica({ withOnabort: true }));
    check('FIXED replica: promise rejects', fixed.outcome, 'rejected');
    check('FIXED replica: original error name preserved (QuotaExceededError → dead-letter)',
        fixed.name, 'QuotaExceededError');
}

{
    // Explicit abort() — transaction.error stays null; rejection must still
    // settle, with a synthetic AbortError (transient → retried by saveBusiness).
    const p = new Promise((resolve, reject) => {
        const transaction = { error: null };
        const onabort = () => {
            const err = transaction.error || Object.assign(
                new Error('[DB] Transaction aborted'), { name: 'AbortError' });
            reject(err);
        };
        queueMicrotask(onabort);
    });
    const r = await settleOrHang(p);
    check('FIXED replica: explicit abort (error=null) → synthetic AbortError', r.name, 'AbortError');
}

// ─── RES-3: _transaction readwrite durability ─────────────────────────────
console.log('\n━━━ RES-3: _transaction readwrite resolves only after commit ━━━');

if (txWrapper) {
    // Re-match the block AFTER the RES-3 fix landed (txWrapper was captured
    // from the same source string, so it already reflects the current code).
    checkTrue('_transaction has a readwrite branch gating the resolve',
        /if \(mode === 'readwrite'\) \{/.test(txWrapper[0]));
    checkTrue('readwrite: resolve happens on transaction.oncomplete (commit confirmed)',
        /transaction\.oncomplete = \(\) => resolve\(result\);/.test(txWrapper[0]));
    checkTrue('readwrite: request.onsuccess only captures the result (no resolve)',
        /request\.onsuccess = \(\) => \{ result = request\.result; \};/.test(txWrapper[0]));
    checkTrue('readonly: early resolve on request.onsuccess preserved',
        /request\.onsuccess = \(\) => resolve\(request\.result\);/.test(txWrapper[0]));
}

// Pure-logic replica: readwrite op whose put/delete succeeds but whose commit
// aborts must REJECT (pre-fix it resolved at onsuccess = false durability).
function transactionReplica({ mode, commitOutcome }) {
    return new Promise((resolve, reject) => {
        const transaction = { onerror: null, onabort: null, oncomplete: null, error: null };
        const request = { onsuccess: null, onerror: null, result: 'req-result' };

        if (mode === 'readwrite') {
            let result;
            request.onsuccess = () => { result = request.result; };
            transaction.oncomplete = () => resolve(result);
        } else {
            request.onsuccess = () => resolve(request.result);
        }
        request.onerror = () => reject(request.error);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => {
            const err = transaction.error || Object.assign(
                new Error('[DB] Transaction aborted'), { name: 'AbortError' });
            reject(err);
        };

        queueMicrotask(() => {
            request.onsuccess();                       // op succeeded in-memory
            if (commitOutcome === 'abort') {           // ...but commit failed
                transaction.error = Object.assign(
                    new Error('quota'), { name: 'QuotaExceededError' });
                transaction.onabort();
            } else if (transaction.oncomplete) {
                transaction.oncomplete();
            }
        });
    });
}

{
    const r1 = await settleOrHang(transactionReplica({ mode: 'readwrite', commitOutcome: 'abort' }));
    check('FIXED: readwrite commit-abort → REJECTED (no more false success)', r1.outcome, 'rejected');
    check('FIXED: rejection carries the commit error name', r1.name, 'QuotaExceededError');

    const r2 = await settleOrHang(transactionReplica({ mode: 'readwrite', commitOutcome: 'complete' }));
    check('FIXED: readwrite happy path resolves with the request result', r2.outcome, 'resolved');
    check('FIXED: request result delivered after commit', r2.v, 'req-result');

    const r3 = await settleOrHang(transactionReplica({ mode: 'readonly', commitOutcome: 'complete' }));
    check('readonly: still resolves early at request.onsuccess', r3.outcome, 'resolved');
}

// ─── RES-2: buildBusinessUpdates clears stale scrapeError on success ──────
console.log('\n━━━ RES-2: scrapeError cleared on successful re-scrape ━━━');

// A business whose previous run failed (scrapeError recorded), now re-scraped
// successfully via "Retry Failed".
const stored = {
    googleMapsUrl: 'https://maps.google.com/?cid=42',
    title: 'Bar Roma', website: 'https://barroma.it',
    email: '', emailScraped: true,
    scrapeError: 'HTTP 503 (Cloudflare)',
};

// Replica of the getFailedBusinesses filter (db.js ~:998-1003).
function isListedAsFailed(b) {
    const hasWebsite = b.website && b.website.trim() !== '';
    const hasScrapeError = b.scrapeError;
    const scrapedButNoEmail = b.emailScraped && !b.email;
    return !!(hasWebsite && (hasScrapeError || scrapedButNoEmail));
}

checkTrue('precondition: stored failed business IS listed in Retry Failed',
    isListedAsFailed(stored));

{
    // Successful re-scrape.
    const updates = buildBusinessUpdates({
        emailList: ['info@barroma.it'],
        scrapedFrom: 'https://barroma.it/contatti',
    });
    check('success run emits scrapeError: null (must overwrite stale value in full put)',
        updates.scrapeError, null);

    const merged = { ...stored, ...updates };
    check('merged record has scrapeError cleared', merged.scrapeError, null);
    checkTrue('PRE-FIX symptom gone: business NO LONGER re-listed in Retry Failed',
        !isListedAsFailed(merged),
        'stale scrapeError used to survive the full put and re-list forever');
}

{
    // Failed re-scrape: error semantics unchanged.
    const updates = buildBusinessUpdates({
        emailList: [], lastError: new Error('fetch failed'),
    });
    check('failed run still records scrapeError', updates.scrapeError, 'fetch failed');
    const merged = { ...stored, ...updates };
    checkTrue('failed business still listed in Retry Failed', isListedAsFailed(merged));
}

{
    // Failed re-scrape with NO lastError: stale error intentionally survives —
    // the business is still failed, keeping the old diagnosis is correct.
    const updates = buildBusinessUpdates({ emailList: [] });
    checkTrue('failed run without lastError does not touch scrapeError',
        !('scrapeError' in updates));
    const merged = { ...stored, ...updates };
    checkTrue('still listed in Retry Failed (emailScraped && !email)', isListedAsFailed(merged));
}

{
    // PIVA-01 interplay: clearing scrapeError must not regress enrichment
    // preservation — null is emitted ONLY on success, never on failure.
    const updates = buildBusinessUpdates({
        emailList: [], socialLinks: {},
        italianTaxCodes: { partitaIva: null, codiceFiscale: null },
        lastError: new Error('Cloudflare'),
    });
    checkTrue('failure path: no scrapeError:null emitted (would mask the new error)',
        updates.scrapeError === 'Cloudflare');
    checkTrue('failure path: enrichment keys still omitted (PIVA-01 intact)',
        !('partitaIva' in updates) && !('codiceFiscale' in updates) && !('social' in updates));
}

// ─── Summary ──────────────────────────────────────────────────────────────
console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

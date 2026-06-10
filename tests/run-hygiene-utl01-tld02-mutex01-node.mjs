/**
 * UTL-01 + TLD-02 + MUTEX-01 regression — low-blast-radius hygiene fixes.
 *
 * UTL-01: lib/utils.js must NOT export a normalizePhone (the US-centric +1
 *         twin was a one-import-slip away from rewriting Italian numbers;
 *         lib/phone-normalizer.js is the single owner).
 * TLD-02: EmailExtractor.cleanTLD must skip candidates >320 chars (quadratic
 *         backtracking insurance) while cleaning normal emails unchanged.
 * MUTEX-01: Mutex.acquire(timeoutMs) rejects with MUTEX_TIMEOUT instead of
 *         hanging; default no-timeout semantics unchanged; the orphan
 *         TurboStateMachine.js (sole dangerous raw-acquire consumer) is gone.
 *
 * All assertions run against the REAL modules.
 *
 * Run: node tests/run-hygiene-utl01-tld02-mutex01-node.mjs
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond) => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}`); }
};

console.log('\n=== UTL-01: utils.js no longer exports the US-centric normalizePhone ===');
const utils = await import('../lib/utils.js');
ok('named export gone', typeof utils.normalizePhone === 'undefined');
ok('default-object entry gone', typeof utils.default.normalizePhone === 'undefined');
ok('isValidPhone still exported (observer dependency intact)', typeof utils.isValidPhone === 'function');
const pn = await import('../lib/phone-normalizer.js');
ok('phone-normalizer remains the single owner', typeof pn.normalizePhone === 'function');

console.log('\n=== TLD-02: cleanTLD length guard (real EmailExtractor) ===');
const { EmailExtractor } = await import('../lib/EmailExtractor.js');
const ex = new EmailExtractor();
const oversized = 'a@' + 'b.c'.repeat(200) + '.com.tatsu'; // > 320 chars
const t0 = process.hrtime.bigint();
const outOversized = ex.cleanTLD(oversized);
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
ok(`oversized candidate returned unchanged in ${ms.toFixed(2)}ms`, outOversized === oversized && ms < 20);
ok('normal multi-ext garbage still cleaned', ex.cleanTLD('info@example.com.tatsu') === 'info@example.com');
ok('legit subdomain email untouched', ex.cleanTLD('info@app.dev.example.com') === 'info@app.dev.example.com');
ok('non-string input returned as-is (defensive)', ex.cleanTLD(null) === null);

console.log('\n=== TLD-02 follow-through: isValidEmail rejects oversized addresses ===');
// Found by the adversarial double pass: cleanTLD's >320 guard returns garbage
// UNCLEANED and isValidEmail had no upper bound — the bypass could reach
// DB/export. Now Filter 0 rejects > 254 (RFC 5321 practical max).
const hugeButValidShape = 'info@' + 'sub.'.repeat(80) + 'example.com'; // > 254, ends in valid TLD
ok(`isValidEmail rejects ${hugeButValidShape.length}-char address`, ex.isValidEmail(hugeButValidShape) === false);
ok('isValidEmail rejects the >320 cleanTLD-bypass shape', ex.isValidEmail(oversized) === false);
ok('isValidEmail still accepts a normal address', ex.isValidEmail('info@realbar.it') === true);

console.log('\n=== MUTEX-01: acquire(timeoutMs) on the real Mutex ===');
const { Mutex } = await import('../lib/mutex.js');
const m = new Mutex();
const releaseHold = await m.acquire();           // hold the lock
const timedOut = await m.acquire(150).then(() => 'acquired', e => e.message);
ok(`waiter with timeout rejects: ${JSON.stringify(timedOut)}`, String(timedOut).startsWith('MUTEX_TIMEOUT'));
ok('timed-out waiter removed from queue', m.getQueueLength() === 0);
// After release, a fresh timed acquire succeeds (timer cleared when served).
releaseHold();
const granted = await m.acquire(150).then(r => { r(); return 'acquired'; }, e => e.message);
ok('timed acquire succeeds when lock is free (timer cleaned)', granted === 'acquired');
// runExclusive remains crash-safe.
const m2 = new Mutex();
await m2.runExclusive(async () => { throw new Error('boom'); }).catch(() => {});
const rex = await m2.runExclusive(async () => 'ok');
ok('runExclusive recovers after holder throw', rex === 'ok');

console.log('\n=== MUTEX-01: orphan TurboStateMachine removed ===');
ok('lib/TurboStateMachine.js gone', !existsSync(join(ROOT, 'lib/TurboStateMachine.js')));
ok('its codebase-map doc gone too', !existsSync(join(ROOT, 'docs/codebase-map/functions/lib/TurboStateMachine.md')));

console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

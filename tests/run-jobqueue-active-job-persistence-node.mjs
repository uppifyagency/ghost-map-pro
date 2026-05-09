/**
 * background/jobQueue.js — active-job persistence + orphan recovery tests.
 *
 * Run: node tests/run-jobqueue-active-job-persistence-node.mjs
 *
 * Scope (B6-1 fix invariants):
 *   • Persist on dispatch: activeJobs.add → storage entry written
 *   • Unpersist on done: activeJobs.delete → storage entry removed
 *   • Orphan recovery: post-eviction, in-flight jobs re-enqueued with retry+1
 *   • Schema version validation (NSA hardening)
 *   • Type validation: malformed entries rejected
 *   • Stale-job filtering: jobs older than 1h dropped
 *   • Retry budget: jobs at maxRetries dropped
 *   • Closure jobs (no type) NOT persisted
 *   • Dedup: orphan + queue-restored same id → no double enqueue
 *   • Storage scrubbed after recovery
 *
 * NOT in scope:
 *   • Importing background/jobQueue.js directly (it has chrome API
 *     dependencies + complex import chain). We replicate the persistence
 *     pattern inline so the test runs under bare Node.
 *
 * LAST-SYNCED: 2026-05-10 with background/jobQueue.js:_persistActiveJob,
 *              _unpersistActiveJob, _recoverOrphanedActiveJobs
 *              (B6-1 fix: HANDOFF_ULTRAREVIEW_BLOCKS.md).
 */

import { installMockChromeStorage } from '../lib/swState.js';

let passed = 0, failed = 0;

function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition) {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected truthy, got ${JSON.stringify(condition)}`); }
}

// ─── REPLICATE jobQueue.js B6-1 logic inline ──────────────────────────────────

const ACTIVE_KEY = 'ghost_map_job_queue.active_jobs';
const SCHEMA_VERSION = 1;
const DEFAULT_MAX_RETRIES = 3;

function makeJobQueue() {
    /** @type {Array<any>} */
    const queue = [];
    /** @type {Set<string>} */
    const activeJobs = new Set();
    /** @type {Map<string, (params: any) => Function>} */
    const jobRegistry = new Map();

    async function _persistActiveJob(job) {
        if (!job?.persistable || !job?.type) return;
        const r = await chrome.storage.session.get(ACTIVE_KEY);
        const cur = r[ACTIVE_KEY];
        const entries = (cur && cur.version === SCHEMA_VERSION && cur.entries) ? cur.entries : {};
        entries[job.id] = {
            id: job.id,
            type: job.type,
            params: job.params,
            retries: job.retries || 0,
            maxRetries: job.maxRetries || DEFAULT_MAX_RETRIES,
            addedAt: job.addedAt,
            domain: job.domain,
            startedAt: Date.now(),
            persistable: true
        };
        await chrome.storage.session.set({ [ACTIVE_KEY]: { version: SCHEMA_VERSION, entries } });
    }

    async function _unpersistActiveJob(jobId) {
        const r = await chrome.storage.session.get(ACTIVE_KEY);
        const cur = r[ACTIVE_KEY];
        if (!cur || cur.version !== SCHEMA_VERSION || !cur.entries) return;
        if (!(jobId in cur.entries)) return;
        delete cur.entries[jobId];
        await chrome.storage.session.set({ [ACTIVE_KEY]: cur });
    }

    async function _recoverOrphanedActiveJobs() {
        const r = await chrome.storage.session.get(ACTIVE_KEY);
        const cur = r[ACTIVE_KEY];
        if (!cur || typeof cur !== 'object') return 0;
        if (cur.version !== SCHEMA_VERSION || !cur.entries) {
            await chrome.storage.session.remove(ACTIVE_KEY);
            return 0;
        }

        const maxAge = 60 * 60 * 1000;
        const now = Date.now();
        let recovered = 0;

        for (const jobData of Object.values(cur.entries)) {
            const j = jobData;
            if (!j || typeof j !== 'object') continue;
            if (typeof j.id !== 'string' || typeof j.type !== 'string') continue;
            if (typeof j.startedAt !== 'number' || !Number.isFinite(j.startedAt)) continue;
            if (now - j.startedAt > maxAge) continue;

            const factory = jobRegistry.get(j.type);
            if (!factory) continue;

            const newRetries = (j.retries || 0) + 1;
            if (newRetries > (j.maxRetries || DEFAULT_MAX_RETRIES)) continue;

            const existing = queue.find(qj => qj.id === j.id);
            if (existing) continue;

            queue.push({
                id: j.id,
                type: j.type,
                params: j.params,
                fn: factory(j.params),
                priority: 10,
                retries: newRetries,
                maxRetries: j.maxRetries || DEFAULT_MAX_RETRIES,
                addedAt: j.addedAt || Date.now(),
                domain: j.domain || null,
                persistable: true
            });
            recovered++;
        }

        if (recovered > 0) {
            queue.sort((a, b) => b.priority - a.priority);
        }
        await chrome.storage.session.remove(ACTIVE_KEY);
        return recovered;
    }

    return {
        queue, activeJobs, jobRegistry,
        _persistActiveJob, _unpersistActiveJob, _recoverOrphanedActiveJobs
    };
}

// ─── TEST GROUPS ──────────────────────────────────────────────────────────────

console.log('\n📦 jobQueue.js — active-job persistence (B6-1 fix)\n');

// Group 1: Persist on dispatch + unpersist on done
console.log('Group 1: Persist on dispatch / unpersist on done');
{
    installMockChromeStorage();
    const q = makeJobQueue();

    const job1 = { id: 'j1', type: 'email_scrape', params: { url: 'a.com' }, persistable: true, retries: 0, addedAt: Date.now() };
    q.activeJobs.add('j1');
    await q._persistActiveJob(job1);

    const r1 = await chrome.storage.session.get(ACTIVE_KEY);
    checkTrue('storage entry created', r1[ACTIVE_KEY]?.entries?.j1 != null);
    check('schema version=1', r1[ACTIVE_KEY].version, SCHEMA_VERSION);

    q.activeJobs.delete('j1');
    await q._unpersistActiveJob('j1');

    const r2 = await chrome.storage.session.get(ACTIVE_KEY);
    checkTrue('storage entry removed', r2[ACTIVE_KEY]?.entries?.j1 === undefined);
}

// Group 2: Closure jobs (no type) NOT persisted
console.log('\nGroup 2: Closure jobs not persisted');
{
    installMockChromeStorage();
    const q = makeJobQueue();
    const closureJob = { id: 'c1', persistable: undefined, fn: () => {} };
    await q._persistActiveJob(closureJob);
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    checkTrue('closure job not persisted', r[ACTIVE_KEY] === undefined);
}

// Group 3: Orphan recovery — eviction simulation
console.log('\nGroup 3: Orphan recovery (CORE INVARIANT)');
{
    installMockChromeStorage();
    const q1 = makeJobQueue();
    q1.jobRegistry.set('email_scrape', (params) => () => `processed:${params.url}`);

    // Pre-eviction: 3 jobs in flight
    for (let i = 1; i <= 3; i++) {
        const job = { id: `j${i}`, type: 'email_scrape', params: { url: `${i}.com` }, persistable: true, retries: 0, addedAt: Date.now() };
        q1.activeJobs.add(job.id);
        await q1._persistActiveJob(job);
    }

    // Simulate SW eviction: fresh queue instance, but storage retains entries.
    const q2 = makeJobQueue();
    q2.jobRegistry.set('email_scrape', (params) => () => `processed:${params.url}`);
    check('queue empty pre-recovery', q2.queue.length, 0);

    const recovered = await q2._recoverOrphanedActiveJobs();
    check('3 jobs recovered', recovered, 3);
    check('queue has 3 jobs after recovery', q2.queue.length, 3);
    check('recovered job has retries=1 (was 0+1)', q2.queue[0].retries, 1);
    check('recovered job has priority=10 (high)', q2.queue[0].priority, 10);
    checkTrue('recovered job has reconstructed fn', typeof q2.queue[0].fn === 'function');

    // Storage scrubbed after recovery
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    checkTrue('storage scrubbed post-recovery', r[ACTIVE_KEY] === undefined);
}

// Group 4: Schema version mismatch → discard
console.log('\nGroup 4: Schema version mismatch (NSA hardening)');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [ACTIVE_KEY]: { version: 0, entries: { jX: { id: 'jX', type: 'email_scrape', startedAt: Date.now() } } }
    });
    const q = makeJobQueue();
    const recovered = await q._recoverOrphanedActiveJobs();
    check('schema mismatch returns 0', recovered, 0);
    const r = await chrome.storage.session.get(ACTIVE_KEY);
    checkTrue('storage scrubbed after schema mismatch', r[ACTIVE_KEY] === undefined);
}

// Group 5: Type validation rejects malformed
console.log('\nGroup 5: Type validation (NSA threat model)');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [ACTIVE_KEY]: {
            version: SCHEMA_VERSION,
            entries: {
                bad1: { id: 123, type: 'email_scrape' },               // id not string
                bad2: { id: 'b2', type: null },                        // type not string
                bad3: { id: 'b3', type: 'email_scrape', startedAt: 'now' },  // startedAt not number
                bad4: 'not_an_object',                                  // not an object
                good: { id: 'good', type: 'email_scrape', startedAt: Date.now(), retries: 0, maxRetries: 3, addedAt: Date.now() }
            }
        }
    });
    const q = makeJobQueue();
    q.jobRegistry.set('email_scrape', (params) => () => 'ok');
    const recovered = await q._recoverOrphanedActiveJobs();
    check('only good entry recovered (1)', recovered, 1);
    check('queue has only "good" job', q.queue[0].id, 'good');
}

// Group 6: Stale jobs (>1h) dropped
console.log('\nGroup 6: Stale jobs filtered');
{
    installMockChromeStorage();
    const oneHourAgo = Date.now() - (61 * 60 * 1000);
    await chrome.storage.session.set({
        [ACTIVE_KEY]: {
            version: SCHEMA_VERSION,
            entries: {
                stale: { id: 'stale', type: 'email_scrape', startedAt: oneHourAgo, retries: 0 },
                fresh: { id: 'fresh', type: 'email_scrape', startedAt: Date.now() - 10000, retries: 0 }
            }
        }
    });
    const q = makeJobQueue();
    q.jobRegistry.set('email_scrape', (params) => () => 'ok');
    const recovered = await q._recoverOrphanedActiveJobs();
    check('only fresh recovered', recovered, 1);
    check('fresh job in queue', q.queue[0].id, 'fresh');
}

// Group 7: Retry budget exhausted
console.log('\nGroup 7: Retry budget enforcement');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [ACTIVE_KEY]: {
            version: SCHEMA_VERSION,
            entries: {
                exhausted: { id: 'exhausted', type: 'email_scrape', startedAt: Date.now(), retries: 3, maxRetries: 3 },
                ok: { id: 'ok', type: 'email_scrape', startedAt: Date.now(), retries: 1, maxRetries: 3 }
            }
        }
    });
    const q = makeJobQueue();
    q.jobRegistry.set('email_scrape', (params) => () => 'ok');
    const recovered = await q._recoverOrphanedActiveJobs();
    check('only ok recovered (exhausted dropped)', recovered, 1);
    check('ok has retries=2 after recovery', q.queue[0].retries, 2);
}

// Group 8: Unknown job type dropped
console.log('\nGroup 8: Unknown type dropped');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [ACTIVE_KEY]: {
            version: SCHEMA_VERSION,
            entries: {
                unknown: { id: 'u', type: 'never_registered', startedAt: Date.now(), retries: 0, maxRetries: 3 },
                known: { id: 'k', type: 'email_scrape', startedAt: Date.now(), retries: 0, maxRetries: 3 }
            }
        }
    });
    const q = makeJobQueue();
    q.jobRegistry.set('email_scrape', (params) => () => 'ok');
    const recovered = await q._recoverOrphanedActiveJobs();
    check('only known type recovered', recovered, 1);
    check('queue has known job', q.queue[0].id, 'k');
}

// Group 9: Dedup — orphan + queue-loaded same id
console.log('\nGroup 9: Dedup orphan vs queue-restored');
{
    installMockChromeStorage();
    await chrome.storage.session.set({
        [ACTIVE_KEY]: {
            version: SCHEMA_VERSION,
            entries: {
                dup: { id: 'dup', type: 'email_scrape', startedAt: Date.now(), retries: 0, maxRetries: 3 }
            }
        }
    });
    const q = makeJobQueue();
    q.jobRegistry.set('email_scrape', (params) => () => 'ok');
    // Pretend loadQueue already loaded a job with the same id
    q.queue.push({ id: 'dup', type: 'email_scrape', priority: 0, retries: 0, fn: () => 'pre-loaded' });

    const recovered = await q._recoverOrphanedActiveJobs();
    check('no double enqueue (recovered=0)', recovered, 0);
    check('queue still has 1 entry', q.queue.length, 1);
    check('original entry preserved', q.queue[0].fn(), 'pre-loaded');
}

// ─── SUMMARY ──────────────────────────────────────────────────────────────────

console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
if (failed > 0) process.exit(1);

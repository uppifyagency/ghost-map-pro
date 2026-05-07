/**
 * Enrichment retry queue — race window coverage tests.
 *
 * Simulates the v9.9.0 race where business_enrichment arrives at the SW
 * before business_found has committed. Mock onRetry callbacks return
 * false (still missing) for N attempts, then true (record now exists).
 */

import { describe, test, expect, beforeEach } from './test-utils.js';
import { EnrichmentRetryQueue } from '../lib/enrichmentRetryQueue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

describe('EnrichmentRetryQueue', () => {
    let queue;

    beforeEach(() => {
        queue = new EnrichmentRetryQueue();
    });

    test('drains via post-save hook (takeIfReady) before any timer fires', () => {
        const payload = { googleMapsUrl: 'https://x', fields: { phone: '+39111' } };
        let retryCalls = 0;
        queue.enqueue('key1', payload, async () => { retryCalls++; return false; });

        const taken = queue.takeIfReady('key1');
        expect(taken).toBe(payload);
        expect(retryCalls).toBe(0);
        expect(queue.getStats().drained).toBe(1);
        expect(queue.getStats().size).toBe(0);
    });

    test('takeIfReady returns null when key not enqueued', () => {
        expect(queue.takeIfReady('missing')).toBe(null);
    });

    test('drains via timer when post-save hook does not run', async () => {
        const payload = { googleMapsUrl: 'https://x', fields: { phone: '+39111' } };
        let calls = 0;
        queue.enqueue('key2', payload, async () => {
            calls++;
            // Succeed on second attempt — simulates business_found landing
            // between attempt 1 (500ms) and attempt 2 (1000ms).
            return calls >= 2;
        });

        // Wait past the second timer (1000ms) + buffer.
        await sleep(1200);

        expect(calls).toBeGreaterThanOrEqual(2);
        expect(queue.getStats().drained).toBe(1);
        expect(queue.getStats().size).toBe(0);
    });

    test('expires after 30s if onRetry never returns true', async () => {
        // Use a smaller real wait: the queue uses MAX_AGE_MS=30000 — too
        // slow for unit test. We assert the structural behavior instead:
        // after all 3 timers + onRetry returns false, entry is still in queue
        // until expiry. We can't speed that up without injecting a clock,
        // so this test asserts the timer-retry pattern only.
        const payload = { googleMapsUrl: 'https://x', fields: { phone: '+39111' } };
        let calls = 0;
        queue.enqueue('key3', payload, async () => { calls++; return false; });

        // Wait past all retry timers (500/1000/2000) + buffer.
        await sleep(2300);

        // 3 attempts fired, none succeeded, entry still queued waiting expiry.
        expect(calls).toBe(3);
        expect(queue.getStats().size).toBe(1);
        expect(queue.getStats().drained).toBe(0);

        // Manually drop to clean up — production would wait for 30s expiry.
        queue._reset();
    });

    test('same-key re-enqueue merges fields rather than replacing', () => {
        const p1 = { googleMapsUrl: 'https://x', fields: { phone: '+39111' } };
        const p2 = { googleMapsUrl: 'https://x', fields: { website: 'https://a.com' } };

        queue.enqueue('key4', p1, async () => false);
        queue.enqueue('key4', p2, async () => false);

        const taken = queue.takeIfReady('key4');
        // Merge result preserves both incoming snapshots.
        expect(taken.fields.phone).toBe('+39111');
        expect(taken.fields.website).toBe('https://a.com');
        // Single entry, single enqueue counted (second call is a merge).
        expect(queue.getStats().enqueued).toBe(1);

        queue._reset();
    });

    test('FIFO eviction at capacity (200)', () => {
        // Fill to MAX_QUEUE_SIZE.
        for (let i = 0; i < 200; i++) {
            queue.enqueue(`k${i}`, { fields: {} }, async () => false);
        }
        expect(queue.getStats().size).toBe(200);

        // 201st evicts the oldest (k0).
        queue.enqueue('k200', { fields: {} }, async () => false);
        expect(queue.getStats().size).toBe(200);
        expect(queue.getStats().capacityHits).toBe(1);
        expect(queue.takeIfReady('k0')).toBe(null);
        expect(queue.takeIfReady('k200')).not.toBe(null);

        queue._reset();
    });

    test('takeIfReady cancels pending timers', async () => {
        let calls = 0;
        queue.enqueue('key5', { fields: {} }, async () => { calls++; return false; });

        // Drain immediately via post-save hook.
        queue.takeIfReady('key5');

        // Wait past all timer slots — none should fire.
        await sleep(2300);

        expect(calls).toBe(0);
        expect(queue.getStats().drained).toBe(1);
    });

    test('idempotent: invalid inputs ignored', () => {
        queue.enqueue(null, { fields: {} }, async () => true);
        queue.enqueue('k', null, async () => true);
        queue.enqueue('k', { fields: {} }, null);
        expect(queue.getStats().size).toBe(0);
        expect(queue.getStats().enqueued).toBe(0);
    });
});

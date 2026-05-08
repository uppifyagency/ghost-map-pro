/**
 * Area Search detail-fetch mirror — helper unit tests.
 *
 * Covers the 3 internal helpers that bridge manual-mode v9.10 phone
 * enrichment into Area Search popup tabs:
 *   - _wakeObserversInTabs        → sends start_scraping, retries 3×
 *   - _collectDetailFetcherStats  → reads __ghostMapDetailFetcherStats per tab
 *   - _waitForDetailFetcherIdle   → polls until inflight=queued=0 or timeout
 *
 * Mocks chrome.tabs.sendMessage and chrome.scripting.executeScript. NOT
 * a Maps integration test — that's the manual real-Chrome QA in
 * docs/AREA_SEARCH_v9.11_DETAIL_FETCH.md.
 */

import { describe, test, expect, beforeEach } from './test-utils.js';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Helpers are duplicated here (rather than imported from area-search.js)
// because area-search.js has top-level side effects (sessionPool init,
// chrome.alarms listeners) that crash in node test runner. The helpers
// themselves are pure — they only call chrome.* APIs — so testing the
// inlined copy is equivalent. If they drift, the LAST-SYNCED comment
// below is the pointer to re-sync.
//
// LAST-SYNCED: 2026-05-08 with background/area-search.js (F-02 dead-tab signal)
async function _wakeObserversInTabs(tabs) {
    let woken = 0;
    let failed = 0;
    await Promise.allSettled(tabs.map(async ({ tab }) => {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const r = await chrome.tabs.sendMessage(tab.id, { action: 'start_scraping' });
                if (r && (r.status === 'started' || r.status === 'already_running')) {
                    woken++;
                    return;
                }
            } catch (e) {
                if (attempt < 3) {
                    await sleep(10);
                    continue;
                }
            }
        }
        failed++;
    }));
    return { woken, failed };
}

async function _collectDetailFetcherStats(tabs) {
    const out = [];
    for (const { tab } of tabs) {
        try {
            const [r] = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'MAIN',
                func: () => {
                    if (typeof window.__ghostMapDetailFetcherStats !== 'function') {
                        return { idle: true, missing: true };
                    }
                    const s = window.__ghostMapDetailFetcherStats();
                    return {
                        idle: (s.inflight || 0) === 0 && (s.queued || 0) === 0,
                        inflight: s.inflight || 0,
                        queued: s.queued || 0,
                        requested: s.requested || 0,
                        succeeded: s.succeeded || 0,
                        failed: s.failed || 0,
                        killSwitch: !!s.killSwitch
                    };
                }
            });
            out.push({ tabId: tab.id, ...(r?.result || { idle: true }) });
        } catch (e) {
            // F-02: dead is NOT idle. drainedFully flips false in the caller.
            out.push({ tabId: tab.id, idle: false, dead: true, error: e?.message });
        }
    }
    return out;
}

async function _waitForDetailFetcherIdle(tabs, timeoutMs, pollMs = 500) {
    const start = Date.now();
    const lastKnown = new Map();
    while (Date.now() - start < timeoutMs) {
        const stats = await _collectDetailFetcherStats(tabs);
        for (const s of stats) {
            if (!s.dead) lastKnown.set(s.tabId, s);
        }
        const allTerminal = stats.every(s => s.idle || s.dead);
        if (allTerminal) {
            const deadTabs = stats.filter(s => s.dead).length;
            const lostInflight = stats
                .filter(s => s.dead)
                .reduce((sum, s) => sum + (lastKnown.get(s.tabId)?.inflight || 0), 0);
            return {
                drainedFully: deadTabs === 0,
                elapsedMs: Date.now() - start,
                stats,
                deadTabs,
                lostInflight
            };
        }
        await sleep(pollMs);
    }
    const finalStats = await _collectDetailFetcherStats(tabs);
    for (const s of finalStats) {
        if (!s.dead) lastKnown.set(s.tabId, s);
    }
    const deadTabs = finalStats.filter(s => s.dead).length;
    const lostInflight = finalStats
        .filter(s => s.dead)
        .reduce((sum, s) => sum + (lastKnown.get(s.tabId)?.inflight || 0), 0);
    return {
        drainedFully: false,
        elapsedMs: Date.now() - start,
        stats: finalStats,
        deadTabs,
        lostInflight
    };
}

// ============================================================================
// Mock chrome.* APIs. Replaced before each test.
// ============================================================================
function installChromeMock(opts = {}) {
    const sendMessageImpl = opts.sendMessage || (async () => ({ status: 'started' }));
    const executeScriptImpl = opts.executeScript || (async () => [{ result: { idle: true } }]);
    globalThis.chrome = {
        tabs: { sendMessage: sendMessageImpl },
        scripting: { executeScript: executeScriptImpl }
    };
}

describe('_wakeObserversInTabs', () => {
    beforeEach(() => installChromeMock());

    test('all tabs ack on first attempt → woken=N, failed=0', async () => {
        installChromeMock({ sendMessage: async () => ({ status: 'started' }) });
        const tabs = [{ tab: { id: 1 } }, { tab: { id: 2 } }, { tab: { id: 3 } }];
        const r = await _wakeObserversInTabs(tabs);
        expect(r.woken).toBe(3);
        expect(r.failed).toBe(0);
    });

    test('content-script not ready first call → retries until success', async () => {
        let callCount = 0;
        installChromeMock({
            sendMessage: async () => {
                callCount++;
                if (callCount === 1) throw new Error('Could not establish connection');
                return { status: 'started' };
            }
        });
        const r = await _wakeObserversInTabs([{ tab: { id: 1 } }]);
        expect(r.woken).toBe(1);
        expect(callCount).toBe(2);
    });

    test('all 3 attempts fail → woken=0, failed=1, no throw', async () => {
        installChromeMock({ sendMessage: async () => { throw new Error('Tab dead'); } });
        const r = await _wakeObserversInTabs([{ tab: { id: 1 } }]);
        expect(r.woken).toBe(0);
        expect(r.failed).toBe(1);
    });

    test('already_running counted as ack', async () => {
        installChromeMock({ sendMessage: async () => ({ status: 'already_running' }) });
        const r = await _wakeObserversInTabs([{ tab: { id: 1 } }]);
        expect(r.woken).toBe(1);
    });

    test('partial: some tabs woken, some failed, no throw', async () => {
        installChromeMock({
            sendMessage: async (tabId) => {
                if (tabId === 2) throw new Error('Dead');
                return { status: 'started' };
            }
        });
        const r = await _wakeObserversInTabs([{ tab: { id: 1 } }, { tab: { id: 2 } }, { tab: { id: 3 } }]);
        expect(r.woken).toBe(2);
        expect(r.failed).toBe(1);
    });
});

describe('_collectDetailFetcherStats', () => {
    test('detail-fetcher missing → idle:true, missing:true', async () => {
        installChromeMock({
            executeScript: async () => [{ result: { idle: true, missing: true } }]
        });
        const stats = await _collectDetailFetcherStats([{ tab: { id: 1 } }]);
        expect(stats[0].idle).toBe(true);
        expect(stats[0].missing).toBe(true);
    });

    test('busy: inflight + queued', async () => {
        installChromeMock({
            executeScript: async () => [{
                result: { idle: false, inflight: 2, queued: 5, requested: 30, succeeded: 23, failed: 0, killSwitch: false }
            }]
        });
        const stats = await _collectDetailFetcherStats([{ tab: { id: 1 } }]);
        expect(stats[0].idle).toBe(false);
        expect(stats[0].inflight).toBe(2);
        expect(stats[0].queued).toBe(5);
    });

    test('killSwitch true is reported, not hidden', async () => {
        installChromeMock({
            executeScript: async () => [{
                result: { idle: true, inflight: 0, queued: 0, requested: 5, succeeded: 1, failed: 4, killSwitch: true }
            }]
        });
        const stats = await _collectDetailFetcherStats([{ tab: { id: 1 } }]);
        expect(stats[0].killSwitch).toBe(true);
    });

    test('chrome.scripting throws (tab closed) → dead:true, idle:false (F-02)', async () => {
        installChromeMock({
            executeScript: async () => { throw new Error('No tab with id'); }
        });
        const stats = await _collectDetailFetcherStats([{ tab: { id: 1 } }]);
        expect(stats[0].idle).toBe(false);
        expect(stats[0].dead).toBe(true);
        expect(stats[0].error).toBeTruthy();
    });

    test('multi-tab: aligned output array', async () => {
        let callIdx = 0;
        installChromeMock({
            executeScript: async () => {
                callIdx++;
                return [{ result: { idle: callIdx > 1, inflight: callIdx === 1 ? 1 : 0, queued: 0 } }];
            }
        });
        const stats = await _collectDetailFetcherStats([{ tab: { id: 10 } }, { tab: { id: 20 } }]);
        expect(stats.length).toBe(2);
        expect(stats[0].tabId).toBe(10);
        expect(stats[1].tabId).toBe(20);
    });
});

describe('_waitForDetailFetcherIdle', () => {
    test('all idle on first poll → drainedFully:true, elapsedMs ≈ 0', async () => {
        installChromeMock({
            executeScript: async () => [{ result: { idle: true, inflight: 0, queued: 0 } }]
        });
        const r = await _waitForDetailFetcherIdle([{ tab: { id: 1 } }], 1000, 50);
        expect(r.drainedFully).toBe(true);
        expect(r.elapsedMs).toBeLessThan(100);
    });

    test('busy then idle → drainedFully:true after a few polls', async () => {
        let polls = 0;
        installChromeMock({
            executeScript: async () => {
                polls++;
                return [{ result: { idle: polls >= 3, inflight: polls < 3 ? 1 : 0, queued: 0 } }];
            }
        });
        const r = await _waitForDetailFetcherIdle([{ tab: { id: 1 } }], 5000, 50);
        expect(r.drainedFully).toBe(true);
        expect(polls).toBeGreaterThanOrEqual(3);
    });

    test('never idle → drainedFully:false, elapsedMs ≥ timeout', async () => {
        installChromeMock({
            executeScript: async () => [{ result: { idle: false, inflight: 1, queued: 2 } }]
        });
        const r = await _waitForDetailFetcherIdle([{ tab: { id: 1 } }], 200, 50);
        expect(r.drainedFully).toBe(false);
        expect(r.elapsedMs).toBeGreaterThanOrEqual(200);
        // Final stats still reported
        expect(r.stats[0].inflight).toBe(1);
    });

    test('mixed tabs: only ALL idle counts', async () => {
        let polls = 0;
        installChromeMock({
            executeScript: async ({ target }) => {
                polls++;
                // tab 1 idle from start, tab 2 idle only on 3rd poll
                if (target.tabId === 1) return [{ result: { idle: true, inflight: 0, queued: 0 } }];
                return [{ result: { idle: polls >= 6, inflight: polls < 6 ? 1 : 0, queued: 0 } }];
            }
        });
        const r = await _waitForDetailFetcherIdle([{ tab: { id: 1 } }, { tab: { id: 2 } }], 5000, 50);
        expect(r.drainedFully).toBe(true);
    });
});

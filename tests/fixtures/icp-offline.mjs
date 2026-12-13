// Preloaded in the campaign's child processes. Run both CLI entry points intact.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
import { runInNewContext } from 'node:vm';

if (basename(process.argv[1]) === 'icp-area-run.mjs') {
    childProcess.spawn = () => ({ on() {}, kill() {} });
    syncBuiltinESMExports();
    const scenario = process.env.AREA_CASE;
    const saveCase = ['quotaFailures', 'dlqDropped', 'saved'].includes(scenario);
    const rows = saveCase ? [{ title: 'Prior' }] : [];
    const phase = JSON.parse(process.env.ICP_PHASE || 'null');
    const calls = {};
    let runId;
    const store = {};
    const session = {
        get: async key => ({ [key]: store[key] }),
        set: async value => Object.assign(store, structuredClone(value)),
        remove: async key => delete store[key]
    };
    const finished = Promise.withResolvers();
    let area, scans = 0, attempts = 0, polls = 0;
    async function sendMessage({ action, payload }) {
        if (phase) {
            calls[action] = (calls[action] || 0) + 1;
            if (action.startsWith('stop_') || action.startsWith('pause_')) {
                console.log('OFFLINE CONTROL', JSON.stringify({ action, payload }));
            }
            if (action === 'export_data') console.log('OFFLINE EXPORT', JSON.stringify({ now, calls, runId }));
            if (action === 'extract_missing_websites') runId = payload?.runId;
            const replies = (now < phase.until && phase.during[action]) || phase[action];
            if (replies) {
                const reply = replies.length > 1 ? replies.shift() : replies[0];
                if (reply === 'unanswered') return new Promise(() => {});
                if (reply.runId === 'caller') return { ...reply, runId };
                return reply;
            }
        }
        switch (action) {
            case 'ping': return {};
            case 'start_area_search':
                console.log('OFFLINE START', payload.keywords[0]);
                if ((!saveCase && scenario !== 'miss') || payload.keywords[0] !== 'fotovoltaico') {
                    return { status: 'started', runId: 'current' };
                }
                // Run one cell with the real cursor, save accounting and terminal snapshot.
                area = await import('../../background/area-search.js');
                area.setOnRunFinished(finished.resolve);
                if (saveCase) area.setSaveHandler(async records => {
                    if (scenario === 'saved') rows.push(...records);
                    return { saved: 0, duplicates: 0, errors: scenario === 'saved' ? 0 : records.length,
                        quotaFailures: 0, dlqDropped: 0, [scenario]: records.length };
                });
                return area.startTurboV3({ city: '45,12', radiusKm: 5, spacingKm: 8,
                    parallelTabs: 1, keywords: ['fixture'] });
            case 'get_area_search_status': {
                if (area) {
                    await finished.promise;
                    for (let i = 0; i < 10; i++) area.getTurboStatus();
                    const st = area.getTurboStatus();
                    console.log('OFFLINE CELL', JSON.stringify({ attempts, scans, st, stored: store['area_search.turbo_state']?.outcome }));
                    return st;
                }
                if (scenario === 'completed' && polls++ === 0) return { isRunning: false, finishing: true };
                if (scenario === 'timeout') return { isRunning: true };
                if (scenario === 'missing') return { isRunning: false };
                if (scenario === 'saturatedWithLoss') {
                    return { isRunning: false, outcome: { runId: 'current', reason: 'saturated', cellsNotSearched: 1 } };
                }
                if (scenario === 'unknownCoverage') {
                    return { isRunning: false, outcome: { runId: 'current', reason: 'completed' } };
                }
                return { isRunning: false, outcome: {
                    runId: scenario === 'stale' ? 'previous' : 'current',
                    reason: ['miss', 'stale'].includes(scenario) ? 'completed' : scenario,
                    cellsNotSearched: 0
                } };
            }
            case 'stop_area_search': return { status: 'stopped' };
            case 'get_queue_status': return { pending: 0, active: 0, backoff: 0, isPaused: false, circuitOpen: false };
            case 'get_stats': return { total: 1, pending: 0 };
            case 'export_data': return { status: 'success', csv: 'Title\nFixture\n', count: 1 };
            case 'area_search_complete': console.log('OFFLINE END', JSON.stringify(payload)); return;
            case 'area_search_progress': return;
            default: throw Error(action);
        }
    }
    globalThis.chrome = {
        storage: { local: session, session },
        runtime: { id: 'fixture', sendMessage },
        windows: {
            async create() {
                attempts++;
                if (!saveCase) throw Error('offline popup failure');
                return { id: 21, tabs: [{ id: 31 }] };
            },
            async remove() {}
        },
        tabs: { async sendMessage() { return { status: 'started' }; } },
        scripting: {
            async executeScript({ world, func }) {
                if (world === 'MAIN') return [{ result: { idle: true } }];
                const card = { querySelector: () => null, querySelectorAll: () => [] };
                const link = { href: 'https://www.google.com/maps/place/New', closest: () => card, getAttribute: () => 'New' };
                const result = runInNewContext(`(${func})()`, {
                    window: { __GHOST_SCROLL_COMPLETE__: true, __GHOST_SCROLL_COUNT__: 1 },
                    document: { title: '', querySelector: () => null, querySelectorAll: () => [link] },
                    setTimeout() {}
                });
                return [{ result }];
            }
        }
    };

    let now = 0;
    Date.now = () => now;
    globalThis.setTimeout = (fn, ms) => {
        if (phase) now += ms;
        else if (scenario === 'timeout') now += 5000;
        return setImmediate(fn);
    };
    globalThis.fetch = async url => Response.json(url.endsWith('/list')
        ? [{ url: 'chrome-extension://fixture/ui/sidepanel.html' }] : {});
    globalThis.WebSocket = class extends EventTarget {
        constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
        async send(json) {
            const { id, method, params } = JSON.parse(json);
            let result = { id: 'fixture' };
            if (method === 'Runtime.evaluate') {
                const value = await runInNewContext(params.expression, { chrome, location: { href: '/maps' } });
                result = { result: { value } };
            }
            this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ id, result }) }));
        }
        close() {}
    };
    if (scenario === 'miss' || saveCase) {
        const db = (await import('../../lib/db.js')).default;
        db.countBusinesses = async () => 0;
        db.getAllBusinesses = async () => { scans++; return rows; };

        const { stopCleanupTimer } = await import('../../lib/CircuitBreaker.js');
        stopCleanupTimer();
    }
}

/**
 * R10: Selector telemetry + content-script ↔ SW wire-up.
 * Browser-harness port of tests/run-r10-node.mjs and run-r10-wireup-node.mjs.
 */
import { describe, test, expect } from './test-utils.js';
import { SelectorEngine } from '../lib/SelectorEngine.js';
import { CrawlerStatistics } from '../lib/Statistics.js';

// ─────────────────────────────────────────────────────────────────────────────
describe('R10: SelectorEngine telemetry', () => {

    test('extractField with field arg returns { value, strategy } and records hit', () => {
        const engine = new SelectorEngine();
        const card = document.createElement('div');
        card.setAttribute('aria-label', 'Acme Corp');
        const result = engine.extractField(card, engine.strategies.title, 'title');
        expect(result.value).toBe('Acme Corp');
        expect(result.strategy.toString().startsWith('title|attribute:aria-label')).toBeTruthy();

        const tel = engine.getTelemetry();
        const aria = tel.find(t => t.signature === 'title|attribute:aria-label');
        expect(aria.hits).toBe(1);
        expect(aria.attempts).toBe(1);
    });

    test('falls through to .DUwDvf when aria-label missing; class hit recorded', () => {
        const engine = new SelectorEngine();
        const card = document.createElement('div');
        card.innerHTML = '<h1 class="DUwDvf">Pizzeria Roma</h1>';
        const result = engine.extractField(card, engine.strategies.title, 'title');
        expect(result.value).toBe('Pizzeria Roma');
        expect(result.strategy).toBe('title|selector:h1.DUwDvf');

        const tel = engine.getTelemetry();
        expect(tel.find(t => t.signature === 'title|attribute:aria-label').hits).toBe(0);
        expect(tel.find(t => t.signature === 'title|selector:h1.DUwDvf').hits).toBe(1);
    });

    test('extractAll exposes non-enumerable _strategies meta', () => {
        const engine = new SelectorEngine();
        const card = document.createElement('div');
        card.setAttribute('aria-label', 'Test');
        card.innerHTML = '<h1 class="DUwDvf">Test</h1>';
        const all = engine.extractAll(card);
        expect(all.title).toBe('Test');
        const desc = Object.getOwnPropertyDescriptor(all, '_strategies');
        expect(desc.enumerable).toBe(false);
        expect(!!all._strategies.title).toBeTruthy();
    });

    test('legacy 2-arg form returns plain string and records no telemetry', () => {
        const engine = new SelectorEngine();
        const card = document.createElement('div');
        card.setAttribute('aria-label', 'Legacy');
        const result = engine.extractField(card, engine.strategies.title);
        expect(result).toBe('Legacy');
        expect(engine.getTelemetry()).toHaveLength(0);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('R10: Statistics.recordSelectorTelemetry aggregation', () => {

    test('aggregates hits + classHitsByField for class strategies', () => {
        const engine = new SelectorEngine();

        const c1 = document.createElement('div');
        c1.setAttribute('aria-label', 'Biz 1');

        const c2 = document.createElement('div');
        c2.innerHTML = '<h1 class="DUwDvf">Biz 2</h1>';

        engine.extractField(c1, engine.strategies.title, 'title');
        engine.extractField(c2, engine.strategies.title, 'title');

        const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
        stats.recordSelectorTelemetry(engine.getTelemetry());

        expect(stats.stats.selectorTotalHits).toBe(2);
        expect(stats.stats.selectorClassHitsByField.get('title')).toBe(1);
    });

    test('deltaMode=true (default) prevents double-count when re-sampling same engine', () => {
        const engine = new SelectorEngine();
        const card = document.createElement('div');
        card.setAttribute('aria-label', 'X');
        engine.extractField(card, engine.strategies.title, 'title');

        const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
        stats.recordSelectorTelemetry(engine.getTelemetry());
        stats.recordSelectorTelemetry(engine.getTelemetry());
        expect(stats.stats.selectorTotalHits).toBe(1);
    });

    test('decay report computes class share', () => {
        const engine = new SelectorEngine();

        const a1 = document.createElement('div');
        a1.setAttribute('aria-label', 'A');
        const a2 = document.createElement('div');
        a2.setAttribute('aria-label', 'B');
        const k1 = document.createElement('div');
        k1.innerHTML = '<h1 class="DUwDvf">C</h1>';
        const k2 = document.createElement('div');
        k2.innerHTML = '<h1 class="DUwDvf">D</h1>';

        [a1, a2, k1, k2].forEach(c =>
            engine.extractField(c, engine.strategies.title, 'title'));

        const stats = new CrawlerStatistics({ logIntervalSecs: 0 });
        stats.recordSelectorTelemetry(engine.getTelemetry());

        const report = stats.getSelectorDecayReport();
        expect(report.totalHits).toBe(4);
        expect(report.classHits).toBe(2);
        expect(report.classShare).toBe(0.5);
    });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('R10: wire-up — content-script flush + reset round-trips', () => {

    test('3 simulated round-trips with deltaMode=false accumulate correctly', () => {
        const engine = new SelectorEngine();
        const stats = new CrawlerStatistics({ logIntervalSecs: 0 });

        // Round 1: 5 aria hits
        for (let i = 0; i < 5; i++) {
            const c = document.createElement('div');
            c.setAttribute('aria-label', `B${i}`);
            engine.extractField(c, engine.strategies.title, 'title');
        }
        stats.recordSelectorTelemetry(engine.getTelemetry(), { deltaMode: false });
        engine.resetTelemetry();
        expect(engine.getTelemetry()).toHaveLength(0);

        // Round 2: 3 more hits + 2 misses
        for (let i = 0; i < 3; i++) {
            const c = document.createElement('div');
            c.setAttribute('aria-label', `B${i + 5}`);
            engine.extractField(c, engine.strategies.title, 'title');
        }
        for (let i = 0; i < 2; i++) {
            const c = document.createElement('div');
            engine.extractField(c, engine.strategies.title, 'title');
        }
        stats.recordSelectorTelemetry(engine.getTelemetry(), { deltaMode: false });
        engine.resetTelemetry();

        const swEntry = stats.stats.selectorHits.get('title|attribute:aria-label');
        expect(swEntry.hits).toBe(8);
        expect(swEntry.attempts).toBe(10);
    });
});

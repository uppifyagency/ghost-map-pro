/**
 * R16: Per-strategy circuit breaker in SelectorEngine.
 * Browser-harness port of tests/run-r16-node.mjs.
 */
import { describe, test, expect } from './test-utils.js';
import { SelectorEngine } from '../lib/SelectorEngine.js';

const empty = () => document.createElement('div');
const ariaCard = (label) => {
    const d = document.createElement('div');
    d.setAttribute('aria-label', label);
    return d;
};

describe('R16: circuit opens after threshold', () => {
    test('5 consecutive misses open aria-label circuit (skipCount=3)', () => {
        const engine = new SelectorEngine({ breakerThreshold: 5, breakerSkipCount: 3 });
        for (let i = 0; i < 5; i++) {
            engine.extractField(empty(), engine.strategies.title, 'title');
        }
        const aria = engine.getCircuitState().find(s => s.signature === 'title|attribute:aria-label');
        expect(aria.consecutiveMisses).toBe(5);
        expect(aria.isOpen).toBe(true);
        expect(aria.openSkipsLeft).toBe(3);
    });
});

describe('R16: open circuit skips strategy execution', () => {
    test('skips decrement openSkipsLeft and breaker auto-closes', () => {
        const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 2 });
        for (let i = 0; i < 3; i++) engine.extractField(empty(), engine.strategies.title, 'title');

        let s = engine.getCircuitState().find(x => x.signature === 'title|attribute:aria-label');
        expect(s.isOpen).toBe(true);

        engine.extractField(empty(), engine.strategies.title, 'title');
        s = engine.getCircuitState().find(x => x.signature === 'title|attribute:aria-label');
        expect(s.openSkipsLeft).toBe(1);

        engine.extractField(empty(), engine.strategies.title, 'title');
        s = engine.getCircuitState().find(x => x.signature === 'title|attribute:aria-label');
        expect(s.openSkipsLeft).toBe(0);
        expect(s.isOpen).toBe(false);
    });
});

describe('R16: hit closes circuit', () => {
    test('successful hit zeroes consecutiveMisses + closes', () => {
        const engine = new SelectorEngine({ breakerThreshold: 3, breakerSkipCount: 2 });
        for (let i = 0; i < 3; i++) engine.extractField(empty(), engine.strategies.title, 'title');

        // Exhaust skip budget
        engine.extractField(empty(), engine.strategies.title, 'title');
        engine.extractField(empty(), engine.strategies.title, 'title');

        const result = engine.extractField(ariaCard('Success'), engine.strategies.title, 'title');
        expect(result.value).toBe('Success');

        const s = engine.getCircuitState().find(x => x.signature === 'title|attribute:aria-label');
        expect(s.consecutiveMisses).toBe(0);
        expect(s.isOpen).toBe(false);
    });
});

describe('R16: breakerEnabled=false disables the feature', () => {
    test('attempts continue past threshold when disabled', () => {
        const engine = new SelectorEngine({
            breakerThreshold: 2, breakerSkipCount: 5, breakerEnabled: false
        });
        for (let i = 0; i < 10; i++) engine.extractField(empty(), engine.strategies.title, 'title');
        const tel = engine.getTelemetry().find(t => t.signature === 'title|attribute:aria-label');
        expect(tel.attempts).toBe(10);
    });
});

describe('R16: per-strategy isolation', () => {
    test('one open breaker does not affect other strategies', () => {
        const engine = new SelectorEngine({ breakerThreshold: 2, breakerSkipCount: 5 });
        for (let i = 0; i < 2; i++) engine.extractField(empty(), engine.strategies.title, 'title');
        engine.extractField(empty(), engine.strategies.title, 'title');

        const all = engine.getCircuitState();
        const aria = all.find(s => s.signature === 'title|attribute:aria-label');
        const klass = all.find(s => s.signature === 'title|selector:h1.DUwDvf');
        expect(aria.isOpen).toBe(true);
        expect(!!klass).toBeTruthy();
        expect(klass.consecutiveMisses).toBeGreaterThan(0);
    });
});

describe('R16: resetCircuits + back-compat', () => {
    test('resetCircuits clears all state', () => {
        const engine = new SelectorEngine({ breakerThreshold: 1, breakerSkipCount: 5 });
        engine.extractField(empty(), engine.strategies.title, 'title');
        expect(engine.getCircuitState().length).toBeGreaterThan(0);
        engine.resetCircuits();
        expect(engine.getCircuitState()).toHaveLength(0);
    });

    test('legacy 2-arg form does not engage circuit', () => {
        const engine = new SelectorEngine({ breakerThreshold: 1, breakerSkipCount: 100 });
        for (let i = 0; i < 5; i++) engine.extractField(empty(), engine.strategies.title);
        expect(engine.getCircuitState()).toHaveLength(0);
        expect(engine.getTelemetry()).toHaveLength(0);
    });
});

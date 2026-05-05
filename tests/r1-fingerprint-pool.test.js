/**
 * R1: fingerprint pool expansion (10 → 98 profiles) + auto-update.
 * Browser-harness port of tests/run-r1-node.mjs.
 */
import { describe, test, expect } from './test-utils.js';
import { FingerprintGenerator } from '../lib/FingerprintGenerator.js';
import { BROWSER_VERSIONS } from '../lib/data/browser-versions.js';

describe('R1: pool size & uniqueness', () => {
    test('Pool size ≥ 50', () => {
        expect(FingerprintGenerator.getProfileCount()).toBeGreaterThanOrEqual(50);
    });

    test('Anchor count == 10 legacy profiles', () => {
        expect(FingerprintGenerator.getAnchorProfileCount()).toBe(10);
    });

    test('Generated profiles ≥ 40', () => {
        const total = FingerprintGenerator.getProfileCount();
        const anchor = FingerprintGenerator.getAnchorProfileCount();
        expect(total - anchor).toBeGreaterThanOrEqual(40);
    });

    test('All IDs are unique', () => {
        const ids = FingerprintGenerator.listProfileIds();
        expect(ids.length).toBe(new Set(ids).size);
    });
});

describe('R1: coverage matrix', () => {
    const gen = new FingerprintGenerator({
        browsers: ['Chrome', 'Firefox', 'Edge', 'Safari'],
        operatingSystems: ['Windows', 'macOS', 'Linux'],
        locales: ['it-IT', 'en-US', 'en-GB'],
        devices: ['desktop', 'mobile']
    });
    const eligible = gen.eligibleProfiles;

    test('At least 4 distinct browsers', () => {
        const set = new Set(eligible.map(p => p.browser));
        expect(set.size).toBeGreaterThanOrEqual(4);
    });

    test('At least 3 locales', () => {
        const set = new Set(eligible.map(p => p.locale));
        expect(set.size).toBeGreaterThanOrEqual(3);
    });

    test('At least 3 OS families', () => {
        const set = new Set(eligible.map(p => p.os));
        expect(set.size).toBeGreaterThanOrEqual(3);
    });
});

describe('R1: internal consistency (validate over full pool)', () => {
    const gen = new FingerprintGenerator({
        browsers: ['Chrome', 'Firefox', 'Edge', 'Safari'],
        operatingSystems: ['Windows', 'macOS', 'Linux'],
        locales: ['it-IT', 'en-US', 'en-GB'],
        devices: ['desktop', 'mobile']
    });

    test('All profiles pass validate()', () => {
        let invalid = 0;
        for (const p of gen.eligibleProfiles) {
            const fp = {
                browser: p.browser,
                userAgent: p.userAgent,
                mobile: p.mobile,
                os: p.os,
                headers: { 'User-Agent': p.userAgent, ...p.headers }
            };
            if (!gen.validate(fp).valid) invalid++;
        }
        expect(invalid).toBe(0);
    });
});

describe('R1: generate() randomness', () => {
    test('200 calls produce ≥ 10 distinct profile IDs', () => {
        const g = new FingerprintGenerator();
        const ids = new Set();
        for (let i = 0; i < 200; i++) ids.add(g.generate().profileId);
        expect(ids.size).toBeGreaterThanOrEqual(10);
    });
});

describe('R1: BROWSER_VERSIONS metadata', () => {
    test('lastUpdated is YYYY-MM-DD', () => {
        const meta = FingerprintGenerator.getBrowserVersionsMeta();
        expect(/^\d{4}-\d{2}-\d{2}$/.test(meta.lastUpdated)).toBeTruthy();
    });

    test('chromeMajors length 4', () => {
        const meta = FingerprintGenerator.getBrowserVersionsMeta();
        expect(meta.chromeMajors).toHaveLength(4);
    });

    test('chromeMajors descending', () => {
        const meta = FingerprintGenerator.getBrowserVersionsMeta();
        const sorted = [...meta.chromeMajors].sort((a, b) => b - a);
        expect(meta.chromeMajors).toEqual(sorted);
    });
});

describe('R1: Sec-CH-UA Chrome version coherence', () => {
    test('Chrome UA major matches Sec-CH-UA Chrome major across pool', () => {
        const gen = new FingerprintGenerator({
            browsers: ['Chrome', 'Firefox', 'Edge', 'Safari'],
            operatingSystems: ['Windows', 'macOS', 'Linux'],
            locales: ['it-IT', 'en-US', 'en-GB'],
            devices: ['desktop', 'mobile']
        });
        let mismatch = 0;
        for (const p of gen.eligibleProfiles) {
            if (p.browser !== 'Chrome') continue;
            const ua = (p.userAgent.match(/Chrome\/(\d+)/) || [])[1];
            const ch = (p.headers['Sec-CH-UA'] || '').match(/Chrome";v="(\d+)/)?.[1];
            if (ua && ch && ua !== ch) mismatch++;
        }
        expect(mismatch).toBe(0);
    });
});

describe('R1: Italian locale support', () => {
    const gen = new FingerprintGenerator({
        browsers: ['Chrome', 'Firefox', 'Edge'],
        operatingSystems: ['Windows', 'macOS', 'Linux'],
        locales: ['it-IT'],
        devices: ['desktop']
    });
    const italian = gen.eligibleProfiles.filter(p => p.locale === 'it-IT');

    test('At least 8 Italian profiles', () => {
        expect(italian.length).toBeGreaterThanOrEqual(8);
    });

    test('All it-IT profiles have it-IT in Accept-Language', () => {
        const correct = italian.filter(p =>
            (p.headers['Accept-Language'] || '').startsWith('it-IT')
        );
        expect(correct.length).toBe(italian.length);
    });
});

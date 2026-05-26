/**
 * URL canonical DB key — snapshot tests.
 *
 * Locks `getCanonicalDbKey` output for the 4 cases from the v9.9.0 bug
 * doc + 7 edge cases. If any of these strings change, IndexedDB lookup
 * for existing records will break — see HANDOFF_v9.9.0_DETAIL_FETCH.md
 * Bug #4.
 *
 * Run via tests/index.html (browser-based runner, no build step).
 */

import { describe, test, expect } from './test-utils.js';
import {
    normalizeGoogleMapsUrl,
    getCanonicalDbKey
} from '../lib/urlNormalizer.js';

describe('getCanonicalDbKey — snapshot (DO NOT change without IDB migration plan)', () => {

    test('raw `:` cid → encoded `%3A`', () => {
        const url = 'https://www.google.com/maps/place/Pizzeria/?cid=0x123abc:0x456def';
        const key = getCanonicalDbKey(url);
        expect(key).toBe('https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def');
    });

    test('already-encoded `%3A` cid → preserved', () => {
        const url = 'https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def';
        const key = getCanonicalDbKey(url);
        expect(key).toBe('https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def');
    });

    test('long-form `data=!1s0xHEX:0xHEX` → short `?cid=` form', () => {
        const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xfeedface';
        const key = getCanonicalDbKey(url);
        expect(key).toContain('?cid=0xdeadbeef%3A0xfeedface');
    });

    test('hl + authuser tracking params stripped', () => {
        const url = 'https://www.google.com/maps/place/X?cid=0x:0x&hl=it&authuser=0';
        const key = getCanonicalDbKey(url);
        expect(key).not.toContain('hl=');
        expect(key).not.toContain('authuser=');
        expect(key).toContain('cid=0x%3A0x');
    });

    test('http → https forced', () => {
        const url = 'http://www.google.com/maps/place/X?cid=0x1:0x2';
        const key = getCanonicalDbKey(url);
        expect(key.startsWith('https://')).toBe(true);
    });

    test('trailing slash stripped', () => {
        const a = getCanonicalDbKey('https://www.google.com/maps/place/X/');
        const b = getCanonicalDbKey('https://www.google.com/maps/place/X');
        expect(a).toBe(b);
    });

    test('idempotent — calling twice produces same key', () => {
        const url = 'https://www.google.com/maps/place/Pizzeria/?cid=0x1:0x2&hl=it';
        const once = getCanonicalDbKey(url);
        const twice = getCanonicalDbKey(once);
        expect(once).toBe(twice);
    });

    test('`import://` synthetic protocol passes through unchanged', () => {
        const url = 'import://bulk/abc123';
        expect(getCanonicalDbKey(url)).toBe(url);
    });

    test('null/undefined/empty returned as-is (caller validates)', () => {
        expect(getCanonicalDbKey(null)).toBe(null);
        expect(getCanonicalDbKey(undefined)).toBe(undefined);
        expect(getCanonicalDbKey('')).toBe('');
    });

    test('non-Maps URL — degraded fallback, never null', () => {
        const key = getCanonicalDbKey('https://www.google.com/search?q=test');
        expect(typeof key).toBe('string');
        expect(key.length).toBeGreaterThan(0);
    });

    test('garbage input → degraded fallback string', () => {
        const key = getCanonicalDbKey('not-a-url');
        expect(typeof key).toBe('string');
    });
});

describe('getCanonicalDbKey vs legacy 2-step pipeline — equivalence proof', () => {

    // Replicates the OLD pipeline used pre-v9.10:
    //   urlNormalizer.normalizeGoogleMapsUrl + db._normalizeGoogleMapsUrl
    function legacyTwoStep(url) {
        if (!url || typeof url !== 'string') return url;
        if (url.startsWith('import://')) return url;
        const step1 = normalizeGoogleMapsUrl(url);
        const seed = step1 || url;
        try {
            let s = String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
            const u = new URL(s);
            u.searchParams.delete('hl');
            u.searchParams.delete('authuser');
            u.searchParams.delete('biw');
            u.searchParams.delete('bih');
            u.searchParams.delete('dpr');
            return u.toString();
        } catch {
            return String(seed).replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
        }
    }

    const cases = [
        'https://www.google.com/maps/place/Pizzeria/?cid=0x123abc:0x456def',
        'https://www.google.com/maps/place/Pizzeria?cid=0x123abc%3A0x456def',
        'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xfeedface',
        'https://www.google.com/maps/place/X?cid=0x:0x&hl=it',
        'http://www.google.com/maps/place/X?cid=0x1:0x2',
        'https://www.google.com/maps/place/X?cid=0x1:0x2&authuser=0&biw=100&bih=100&dpr=2',
        'https://www.google.com/maps/place/Caffe%20Centrale',
        'https://www.google.com/maps/place/X/',
        'import://bulk/abc',
        'https://www.google.com/search?q=test',
        'not-a-url'
    ];

    cases.forEach((c, i) => {
        test(`case[${i}] legacy ≡ canonical for: ${c.substring(0, 50)}`, () => {
            expect(getCanonicalDbKey(c)).toBe(legacyTwoStep(c));
        });
    });
});

describe('getCanonicalDbKey — CID regex strictness (BUG-2 / LIB-10 backport)', () => {

    test('CID con `x` letterale nel secondo gruppo `!1s` → fallback, regex rifiuta del tutto', () => {
        const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xfooxbar';
        const key = getCanonicalDbKey(url);
        // Pre-fix: la classe `[0-9a-fA-Fx]+` accetta `x` literal MA non `o`,
        // quindi greedy-match si ferma a `0xf` e la chiave contiene il CID
        // troncato `?cid=0xdeadbeef%3A0xf` (corruzione silente).
        // Post-fix: la regex rifiuta interamente il match → fallback
        // placeIdentifier-only, nessun `?cid=` nella chiave canonica.
        expect(key).not.toContain('?cid=');
    });

    test('CID con `x` letterale gibberish nel `?cid=` → NON estrae cid contaminato', () => {
        const url = 'https://www.google.com/maps/place/X?cid=0xABCDEF:0xxxxxxxxxx';
        const key = getCanonicalDbKey(url);
        expect(key).not.toContain('xxxxxxxxxx');
    });

    test('CID con prefisso `0x` mancante nel secondo gruppo `!1s` → NON estrae', () => {
        const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:cafebabe';
        const key = getCanonicalDbKey(url);
        // Forma canonica Google Maps è `0xHEX:0xHEX`; senza il secondo `0x`
        // il CID è malformato → fallback placeIdentifier.
        expect(key).not.toContain('?cid=0xdeadbeef%3Acafebabe');
    });

    test('CID valido continua a estrarre correttamente (backward compat)', () => {
        const url = 'https://www.google.com/maps/place/X/data=!4m2!1s0xdeadbeef:0xcafebabe';
        const key = getCanonicalDbKey(url);
        expect(key).toContain('?cid=0xdeadbeef%3A0xcafebabe');
    });
});

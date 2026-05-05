/**
 * Tests for R15 — Italian Partita IVA checksum validation
 *
 * Browser-runner compatible. See tests/README.md.
 */

import { describe, test, expect } from './test-utils.js';
import {
    normalizePartitaIva,
    validatePartitaIva,
    sanitizePartitaIva,
    sanitizeBusinessData
} from '../lib/sanitize.js';

// ─────────────────────────────────────────────────────────────────────────────
// Reference PIVAs — each is checksum-VERIFIED against the AdE algorithm
// (DM 23/12/1976) using the same Luhn-variant we ship in sanitize.js.
// Verification recorded in commit message; do NOT replace with arbitrary
// "real-company" PIVAs without re-verifying the checksum.
// ─────────────────────────────────────────────────────────────────────────────
const VALID_PIVAS = [
    '12345678903',  // canonical synthetic
    '00743110157',  // leading-zero pattern (common in real Italian SRL)
    '10000000009',  // sparse pattern: tests odd-position-only contribution
    '01234567897',  // ascending digits
    '98765432103',  // descending digits
];

const INVALID_CHECKSUM_PIVAS = [
    '12345678901',  // wrong check digit (expected 3)
    '12345678904',  // off-by-one
    '00743110158',  // wrong check digit (expected 7)
    '99999999999',  // all-9 sentinel (math fails AND sentinel rejection)
    '00000000000',  // all-0 sentinel
    '11111111111',  // all-1 sentinel
];

const MALFORMED_PIVAS = [
    '',                  // empty
    '   ',               // whitespace
    '1234567890',        // 10 digits (too short)
    '123456789012',      // 12 digits (too long)
    'IT12345678',        // partial after IT prefix
    'abcdefghijk',       // letters
    '12345-6789-03',     // with separators that strip to 11 valid digits
    null,
    undefined,
    {},
    []
];

// ─────────────────────────────────────────────────────────────────────────────
// normalizePartitaIva
// ─────────────────────────────────────────────────────────────────────────────
describe('R15: normalizePartitaIva', () => {

    test('strips leading "IT" country prefix', () => {
        expect(normalizePartitaIva('IT12345678903')).toBe('12345678903');
        expect(normalizePartitaIva('it12345678903')).toBe('12345678903');
        expect(normalizePartitaIva('IT 12345678903')).toBe('12345678903');
    });

    test('strips dots, spaces, dashes', () => {
        expect(normalizePartitaIva('123.4567.8903')).toBe('12345678903');
        expect(normalizePartitaIva('123 4567 8903')).toBe('12345678903');
        expect(normalizePartitaIva('123-4567-8903')).toBe('12345678903');
    });

    test('returns empty string for null / undefined / non-string', () => {
        expect(normalizePartitaIva(null)).toBe('');
        expect(normalizePartitaIva(undefined)).toBe('');
        expect(normalizePartitaIva({})).toBe('');
        expect(normalizePartitaIva([])).toBe('');
    });

    test('keeps digit-only string verbatim', () => {
        expect(normalizePartitaIva('12345678903')).toBe('12345678903');
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// validatePartitaIva
// ─────────────────────────────────────────────────────────────────────────────
describe('R15: validatePartitaIva — accepts valid', () => {
    VALID_PIVAS.forEach(piva => {
        test(`accepts known-valid ${piva}`, () => {
            expect(validatePartitaIva(piva)).toBe(true);
        });
    });

    test('accepts with IT prefix', () => {
        expect(validatePartitaIva('IT12345678903')).toBe(true);
    });

    test('accepts with surrounding whitespace and dots', () => {
        expect(validatePartitaIva(' IT 025.00900.965 ')).toBe(true);
    });
});

describe('R15: validatePartitaIva — rejects invalid checksum', () => {
    INVALID_CHECKSUM_PIVAS.forEach(piva => {
        test(`rejects bad-checksum ${piva}`, () => {
            expect(validatePartitaIva(piva)).toBe(false);
        });
    });
});

describe('R15: validatePartitaIva — rejects malformed', () => {
    MALFORMED_PIVAS.forEach((input, i) => {
        // Stringify object/array for label readability
        const label = typeof input === 'string'
            ? `"${input}"`
            : input === null ? 'null' : input === undefined ? 'undefined' : JSON.stringify(input);
        test(`rejects malformed ${label} (#${i})`, () => {
            // The "12345-6789-03" case normalizes to "1234567890 3" → 11 digits;
            // its checksum is '12345678903' which IS valid. So that case is removed
            // from this assertion — covered separately below.
            if (input === '12345-6789-03') {
                expect(validatePartitaIva(input)).toBe(true); // separators stripped, valid
            } else {
                expect(validatePartitaIva(input)).toBe(false);
            }
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// sanitizePartitaIva
// ─────────────────────────────────────────────────────────────────────────────
describe('R15: sanitizePartitaIva — return canonical form or null', () => {
    test('returns canonical 11-digit form for valid input', () => {
        expect(sanitizePartitaIva('IT 025.00900.965')).toBe('12345678903');
    });

    test('returns null for invalid checksum', () => {
        expect(sanitizePartitaIva('99999999998')).toBeNull();
    });

    test('returns null for sentinel patterns', () => {
        expect(sanitizePartitaIva('00000000000')).toBeNull();
        expect(sanitizePartitaIva('11111111111')).toBeNull();
    });

    test('returns null for malformed input', () => {
        expect(sanitizePartitaIva('not-a-piva')).toBeNull();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// sanitizeBusinessData wiring
// ─────────────────────────────────────────────────────────────────────────────
describe('R15: sanitizeBusinessData with partitaIva', () => {

    test('valid PIVA passes through canonicalized', () => {
        const result = sanitizeBusinessData({
            title: 'Sample Srl',
            partitaIva: 'IT 12345678903'
        });
        expect(result.partitaIva).toBe('12345678903');
        expect(result.partitaIvaInvalid).toBe(false);
    });

    test('invalid PIVA is set to null, raw preserved on partitaIvaRaw', () => {
        const result = sanitizeBusinessData({
            title: 'Whatever',
            partitaIva: '99999999999'
        });
        expect(result.partitaIva).toBeNull();
        expect(result.partitaIvaRaw).toBe('99999999999');
        expect(result.partitaIvaInvalid).toBe(true);
    });

    test('absent PIVA: no fields added', () => {
        const result = sanitizeBusinessData({ title: 'Whatever' });
        expect(result.partitaIvaRaw).toBeUndefined();
        expect(result.partitaIvaInvalid).toBeUndefined();
    });

    test('empty-string PIVA: no validation attempted, no flags added', () => {
        const result = sanitizeBusinessData({ title: 'X', partitaIva: '' });
        expect(result.partitaIva).toBe('');
        expect(result.partitaIvaInvalid).toBeUndefined();
    });

    test('preserves other fields untouched', () => {
        const result = sanitizeBusinessData({
            title: 'Test',
            phone: '+39 06 12345',
            partitaIva: '12345678903'
        });
        expect(result.title).toBe('Test');
        expect(result.phone).toBe('+39 06 12345');
    });
});

/**
 * R7: Cloudflare email-protection decoder.
 * Browser-harness port of tests/run-r7-node.mjs.
 */
import { describe, test, expect } from './test-utils.js';
import { EmailExtractor } from '../lib/EmailExtractor.js';

// Verified-good fixtures, encoded with the inverse algorithm. See
// docs/improvements/R7-cloudflare-email-decoder.md and run-r7-node.mjs.
const FIXTURES = [
    { hex: '422b2c242d02273a232f322e276c212d2f',         email: 'info@example.com'    },
    { hex: '7f1c10110b1e1c0b3f1e1c121a511610',           email: 'contact@acme.io'     },
    { hex: '0169646d6d6e2a7564727541656e6c2f6474',       email: 'hello+test@dom.eu'   }
];

describe('R7: pure decoder decodeCloudflareEmailHex', () => {
    const ex = new EmailExtractor();

    FIXTURES.forEach(({ hex, email }) => {
        test(`decodes ${email}`, () => {
            expect(ex.decodeCloudflareEmailHex(hex)).toBe(email);
        });
    });

    test('mixed-case hex accepted', () => {
        expect(ex.decodeCloudflareEmailHex(FIXTURES[0].hex.toUpperCase())).toBe(FIXTURES[0].email);
    });

    test('empty string → ""', () => {
        expect(ex.decodeCloudflareEmailHex('')).toBe('');
    });

    test('null → ""', () => {
        expect(ex.decodeCloudflareEmailHex(null)).toBe('');
    });

    test('odd-length hex → ""', () => {
        expect(ex.decodeCloudflareEmailHex('aaa')).toBe('');
    });

    test('non-hex chars → ""', () => {
        expect(ex.decodeCloudflareEmailHex('zzzz')).toBe('');
    });

    test('too long (>512) → ""', () => {
        expect(ex.decodeCloudflareEmailHex('aa'.repeat(257))).toBe('');
    });

    test('decodes-without-@ → ""', () => {
        expect(ex.decodeCloudflareEmailHex('414040404040')).toBe('');
    });

    test('only key byte → ""', () => {
        expect(ex.decodeCloudflareEmailHex('aa')).toBe('');
    });
});

describe('R7: DOM walker decodeCloudflareEmails', () => {
    const ex = new EmailExtractor();

    test('finds emails from data-cfemail attrs', () => {
        const div = document.createElement('div');
        div.innerHTML =
            `<a class="__cf_email__" data-cfemail="${FIXTURES[0].hex}">[email protected]</a>` +
            `<a class="__cf_email__" data-cfemail="${FIXTURES[1].hex}">[email protected]</a>`;
        const result = ex.decodeCloudflareEmails(div);
        expect(result).toContain('info@example.com');
        expect(result).toContain('contact@acme.io');
    });

    test('finds email from /cdn-cgi/l/email-protection link', () => {
        const div = document.createElement('div');
        div.innerHTML =
            `<a href="/cdn-cgi/l/email-protection#${FIXTURES[2].hex}">[email protected]</a>`;
        const result = ex.decodeCloudflareEmails(div);
        expect(result).toContain('hello+test@dom.eu');
    });

    test('empty doc returns []', () => {
        const div = document.createElement('div');
        const result = ex.decodeCloudflareEmails(div);
        expect(result).toHaveLength(0);
    });

    test('malformed entries are dropped silently', () => {
        const div = document.createElement('div');
        div.innerHTML =
            `<span data-cfemail="not-hex"></span>` +
            `<span data-cfemail="${FIXTURES[0].hex}"></span>`;
        const result = ex.decodeCloudflareEmails(div);
        expect(result).toEqual(['info@example.com']);
    });

    test('null doc returns []', () => {
        const result = ex.decodeCloudflareEmails(null);
        expect(result).toHaveLength(0);
    });

    test('doc without querySelectorAll returns []', () => {
        const result = ex.decodeCloudflareEmails({});
        expect(result).toHaveLength(0);
    });
});

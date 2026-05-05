/**
 * Tests for TIER A R12 (UA alignment) + R3 (strictMode configurable)
 *
 * Browser-runner compatible (no node test runner). See tests/README.md.
 */

import { describe, test, expect } from './test-utils.js';
import { RobotsCompliance } from '../lib/RobotsCompliance.js';

// ─────────────────────────────────────────────────────────────────────────────
// Test fixture: a programmable fetch mock. Each test installs its own behavior.
// ─────────────────────────────────────────────────────────────────────────────
function installFetchMock(behavior) {
    const calls = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
        calls.push({ url, opts });
        return await behavior(url, opts);
    };
    return {
        calls,
        restore: () => { globalThis.fetch = original; }
    };
}

function textResponse(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => body
    };
}

function networkError(message = 'network failure') {
    return Promise.reject(new TypeError(message));
}

// ─────────────────────────────────────────────────────────────────────────────
// R12: User-Agent alignment
// ─────────────────────────────────────────────────────────────────────────────
describe('R12: RobotsCompliance UA alignment', () => {

    test('uses caller session User-Agent when fetching robots.txt', async () => {
        const sentinel = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Ghost/9.0';
        const mock = installFetchMock(() => textResponse('User-agent: *\nAllow: /\n'));

        const robots = new RobotsCompliance({ strictMode: false });
        await robots.isAllowed('https://example.com/path', {
            headers: { 'User-Agent': sentinel }
        });

        expect(mock.calls.length).toBe(1);
        expect(mock.calls[0].opts.headers['User-Agent']).toBe(sentinel);
        mock.restore();
    });

    test('falls back to fallbackUserAgent when no headers passed', async () => {
        const mock = installFetchMock(() => textResponse(''));
        const robots = new RobotsCompliance({ fallbackUserAgent: 'TestBot/1.0' });
        await robots.isAllowed('https://example.com/x');
        expect(mock.calls[0].opts.headers['User-Agent']).toBe('TestBot/1.0');
        mock.restore();
    });

    test('case-insensitive header lookup (user-agent / User-Agent / USER-AGENT)', async () => {
        const mock = installFetchMock(() => textResponse(''));
        const robots = new RobotsCompliance();
        await robots.isAllowed('https://example.com/x', {
            headers: { 'user-agent': 'lowercase/1.0' }
        });
        expect(mock.calls[0].opts.headers['User-Agent']).toBe('lowercase/1.0');
        mock.restore();
    });

    test('matches UA-specific section by case-insensitive substring (RFC 9309)', async () => {
        const robotsTxt =
            'User-agent: *\nDisallow: /private/\n\n' +
            'User-agent: Googlebot\nDisallow: /\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        // UA contains "googlebot" (lowercased) → matches Googlebot section → all disallowed
        const allowed1 = await robots.isAllowed('https://example.com/public', {
            headers: { 'User-Agent': 'Mozilla/5.0 compatible; Googlebot/2.1' }
        });
        expect(allowed1).toBe(false);

        // Different domain → fresh fetch → UA without googlebot → falls back to wildcard
        robots.clearCache();
        const allowed2 = await robots.isAllowed('https://example.com/public', {
            headers: { 'User-Agent': 'Mozilla/5.0 (Chrome/134)' }
        });
        expect(allowed2).toBe(true);
        mock.restore();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// R3: strictMode
// ─────────────────────────────────────────────────────────────────────────────
describe('R3: RobotsCompliance strictMode', () => {

    test('default (strictMode=false): network error → fail-OPEN (allowed)', async () => {
        const mock = installFetchMock(() => networkError('ECONNREFUSED'));
        const robots = new RobotsCompliance({ strictMode: false });
        const allowed = await robots.isAllowed('https://example.com/x');
        expect(allowed).toBe(true);
        mock.restore();
    });

    test('strictMode=true: network error → fail-CLOSED (blocked)', async () => {
        const mock = installFetchMock(() => networkError('ETIMEDOUT'));
        const robots = new RobotsCompliance({ strictMode: true });
        const allowed = await robots.isAllowed('https://example.com/x');
        expect(allowed).toBe(false);
        mock.restore();
    });

    test('strictMode=true: 5xx response → fail-CLOSED', async () => {
        const mock = installFetchMock(() => textResponse('', 503));
        const robots = new RobotsCompliance({ strictMode: true });
        const allowed = await robots.isAllowed('https://example.com/x');
        expect(allowed).toBe(false);
        mock.restore();
    });

    test('strictMode=true BUT 404 (no robots.txt) → ALLOWED (RFC 9309 absence-of-rules)', async () => {
        const mock = installFetchMock(() => textResponse('', 404));
        const robots = new RobotsCompliance({ strictMode: true });
        const allowed = await robots.isAllowed('https://example.com/x');
        expect(allowed).toBe(true);
        mock.restore();
    });

    test('per-call strict override beats instance default', async () => {
        const mock = installFetchMock(() => networkError());
        const robots = new RobotsCompliance({ strictMode: false });
        const allowed = await robots.isAllowed('https://example.com/x', { strict: true });
        expect(allowed).toBe(false);
        mock.restore();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// RFC 9309 longest-match path resolution
// ─────────────────────────────────────────────────────────────────────────────
describe('RobotsCompliance: RFC 9309 longest-match path resolution', () => {

    test('Allow with longer prefix beats shorter Disallow', async () => {
        const robotsTxt = 'User-agent: *\nDisallow: /admin/\nAllow: /admin/public/\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        const blocked = await robots.isAllowed('https://example.com/admin/secret');
        expect(blocked).toBe(false);

        robots.clearCache();
        const allowed = await robots.isAllowed('https://example.com/admin/public/index.html');
        expect(allowed).toBe(true);
        mock.restore();
    });

    test('wildcard pattern matches arbitrary segments', async () => {
        const robotsTxt = 'User-agent: *\nDisallow: /*.pdf$\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        const blocked = await robots.isAllowed('https://example.com/docs/manual.pdf');
        expect(blocked).toBe(false);

        robots.clearCache();
        const allowed = await robots.isAllowed('https://example.com/docs/manual.html');
        expect(allowed).toBe(true);
        mock.restore();
    });

    test('end-anchor "$" prevents prefix-overmatch', async () => {
        const robotsTxt = 'User-agent: *\nDisallow: /file$\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        const blockedExact = await robots.isAllowed('https://example.com/file');
        expect(blockedExact).toBe(false);

        robots.clearCache();
        const allowedDeeper = await robots.isAllowed('https://example.com/file/inner');
        expect(allowedDeeper).toBe(true);
        mock.restore();
    });

    test('ReDoS guard: catastrophic patterns do not hang', async () => {
        // Pathological pattern that would cause catastrophic backtracking if unescaped
        const robotsTxt = 'User-agent: *\nDisallow: /(((a+)+)+)+/\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        const t0 = Date.now();
        await robots.isAllowed('https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaab');
        const elapsed = Date.now() - t0;
        // M8-SEC1 escapes regex metacharacters; should complete in <100ms
        expect(elapsed).toBeLessThan(100);
        mock.restore();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Crawl-delay extraction
// ─────────────────────────────────────────────────────────────────────────────
describe('RobotsCompliance: Crawl-delay parsing', () => {

    test('extracts numeric Crawl-delay for matching UA', async () => {
        const robotsTxt = 'User-agent: *\nCrawl-delay: 5\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();

        const delay = await robots.getCrawlDelay('https://example.com/x');
        expect(delay).toBe(5);
        mock.restore();
    });

    test('returns 0 when robots.txt has no Crawl-delay', async () => {
        const robotsTxt = 'User-agent: *\nDisallow: /admin/\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();
        const delay = await robots.getCrawlDelay('https://example.com/x');
        expect(delay).toBe(0);
        mock.restore();
    });

    test('parses fractional Crawl-delay (e.g., 0.5)', async () => {
        const robotsTxt = 'User-agent: *\nCrawl-delay: 0.5\n';
        const mock = installFetchMock(() => textResponse(robotsTxt));
        const robots = new RobotsCompliance();
        const delay = await robots.getCrawlDelay('https://example.com/x');
        expect(delay).toBe(0.5);
        mock.restore();
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// Cache behavior
// ─────────────────────────────────────────────────────────────────────────────
describe('RobotsCompliance: cache', () => {

    test('caches the parsed rules per domain (one fetch for repeated checks)', async () => {
        const mock = installFetchMock(() => textResponse('User-agent: *\nDisallow: /\n'));
        const robots = new RobotsCompliance();

        await robots.isAllowed('https://example.com/a');
        await robots.isAllowed('https://example.com/b');
        await robots.isAllowed('https://example.com/c');

        expect(mock.calls.length).toBe(1);
        mock.restore();
    });

    test('separate cache slots for different domains', async () => {
        const mock = installFetchMock(() => textResponse(''));
        const robots = new RobotsCompliance();

        await robots.isAllowed('https://a.example.com/x');
        await robots.isAllowed('https://b.example.com/x');

        expect(mock.calls.length).toBe(2);
        mock.restore();
    });
});

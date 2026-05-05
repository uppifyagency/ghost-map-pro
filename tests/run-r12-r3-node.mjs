/**
 * Node-runnable smoke harness for R12+R3 tests.
 *
 * The browser test runner (tests/bugfix_test.html) is the canonical CI path.
 * This file exists to give Node-side feedback during development without
 * needing a browser. It mocks the chrome.* globals enough for config.js to
 * load.
 *
 * Run: node tests/run-r12-r3-node.mjs
 */

// Mock chrome.runtime so lib/config.js can import without throwing
globalThis.chrome = {
    runtime: {
        getManifest: () => ({ version: '9.0.1', name: 'Ghost Map Pro' }),
        id: 'test-id'
    }
};

// Keep `window` undefined — we are not in a browser
// (some files guard with `typeof window !== 'undefined'`)

const { RobotsCompliance } = await import('../lib/RobotsCompliance.js');

let passed = 0;
let failed = 0;
const failures = [];

function assertEqual(label, actual, expected) {
    if (actual === expected) {
        passed++;
        console.log(`  ✅ ${label}`);
    } else {
        failed++;
        failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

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

function txt(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => body
    };
}

console.log('\n=== R12: UA alignment ===\n');

{
    const sentinel = 'Mozilla/5.0 Ghost/9.0';
    const m = installFetchMock(() => txt(''));
    const r = new RobotsCompliance();
    await r.isAllowed('https://example.com/x', { headers: { 'User-Agent': sentinel } });
    assertEqual('UA passes through to fetch headers',
        m.calls[0].opts.headers['User-Agent'], sentinel);
    m.restore();
}

{
    const m = installFetchMock(() => txt(''));
    const r = new RobotsCompliance({ fallbackUserAgent: 'Fallback/1.0' });
    await r.isAllowed('https://example.com/x');
    assertEqual('Fallback UA used when no headers',
        m.calls[0].opts.headers['User-Agent'], 'Fallback/1.0');
    m.restore();
}

{
    const m = installFetchMock(() => txt(''));
    const r = new RobotsCompliance();
    await r.isAllowed('https://example.com/x', { headers: { 'user-agent': 'lower/1' } });
    assertEqual('Case-insensitive header lookup',
        m.calls[0].opts.headers['User-Agent'], 'lower/1');
    m.restore();
}

console.log('\n=== R3: strictMode ===\n');

{
    const m = installFetchMock(() => Promise.reject(new TypeError('net')));
    const r = new RobotsCompliance({ strictMode: false });
    const ok = await r.isAllowed('https://example.com/x');
    assertEqual('strictMode=false + network error → allow', ok, true);
    m.restore();
}

{
    const m = installFetchMock(() => Promise.reject(new TypeError('net')));
    const r = new RobotsCompliance({ strictMode: true });
    const ok = await r.isAllowed('https://example.com/x');
    assertEqual('strictMode=true + network error → block', ok, false);
    m.restore();
}

{
    const m = installFetchMock(() => txt('', 503));
    const r = new RobotsCompliance({ strictMode: true });
    const ok = await r.isAllowed('https://example.com/x');
    assertEqual('strictMode=true + 503 → block', ok, false);
    m.restore();
}

{
    const m = installFetchMock(() => txt('', 404));
    const r = new RobotsCompliance({ strictMode: true });
    const ok = await r.isAllowed('https://example.com/x');
    assertEqual('strictMode=true + 404 (no robots.txt) → allow (RFC)', ok, true);
    m.restore();
}

{
    const m = installFetchMock(() => Promise.reject(new TypeError('net')));
    const r = new RobotsCompliance({ strictMode: false });
    const ok = await r.isAllowed('https://example.com/x', { strict: true });
    assertEqual('per-call strict override beats instance default', ok, false);
    m.restore();
}

console.log('\n=== Path resolution ===\n');

{
    const m = installFetchMock(() => txt('User-agent: *\nDisallow: /admin/\nAllow: /admin/public/\n'));
    const r = new RobotsCompliance();
    const blocked = await r.isAllowed('https://example.com/admin/secret');
    assertEqual('shorter Disallow blocks /admin/secret', blocked, false);
    r.clearCache();
    const allowed = await r.isAllowed('https://example.com/admin/public/x');
    assertEqual('longer Allow wins on /admin/public/x', allowed, true);
    m.restore();
}

{
    const m = installFetchMock(() => txt('User-agent: *\nDisallow: /file$\n'));
    const r = new RobotsCompliance();
    const exact = await r.isAllowed('https://example.com/file');
    assertEqual('end-anchor blocks exact', exact, false);
    r.clearCache();
    const deeper = await r.isAllowed('https://example.com/file/inner');
    assertEqual('end-anchor permits deeper paths', deeper, true);
    m.restore();
}

{
    const m = installFetchMock(() => txt('User-agent: *\nDisallow: /(((a+)+)+)+/\n'));
    const r = new RobotsCompliance();
    const t0 = Date.now();
    await r.isAllowed('https://example.com/aaaaaaaaaaaaaaaaaaaaaaaaaaaab');
    const elapsed = Date.now() - t0;
    assertEqual('ReDoS guard: catastrophic pattern returns fast', elapsed < 100, true);
    m.restore();
}

console.log('\n=== UA section matching ===\n');

{
    const robotsTxt = 'User-agent: *\nDisallow: /private/\n\nUser-agent: Googlebot\nDisallow: /\n';
    const m = installFetchMock(() => txt(robotsTxt));
    const r = new RobotsCompliance();
    const blockedG = await r.isAllowed('https://example.com/public', {
        headers: { 'User-Agent': 'Mozilla compatible; Googlebot/2.1' }
    });
    assertEqual('UA contains Googlebot → matches Googlebot section → blocked', blockedG, false);
    r.clearCache();
    const allowedC = await r.isAllowed('https://example.com/public', {
        headers: { 'User-Agent': 'Mozilla/5.0 Chrome/134' }
    });
    assertEqual('UA without Googlebot → wildcard → allowed (path not in /private/)', allowedC, true);
    m.restore();
}

console.log('\n=== Crawl-delay ===\n');

{
    const m = installFetchMock(() => txt('User-agent: *\nCrawl-delay: 5\n'));
    const r = new RobotsCompliance();
    const d = await r.getCrawlDelay('https://example.com/x');
    assertEqual('Crawl-delay 5s parsed', d, 5);
    m.restore();
}

{
    const m = installFetchMock(() => txt('User-agent: *\nCrawl-delay: 0.5\n'));
    const r = new RobotsCompliance();
    const d = await r.getCrawlDelay('https://example.com/x');
    assertEqual('Fractional Crawl-delay 0.5s parsed', d, 0.5);
    m.restore();
}

console.log('\n=== Cache ===\n');

{
    const m = installFetchMock(() => txt('User-agent: *\nDisallow: /\n'));
    const r = new RobotsCompliance();
    await r.isAllowed('https://example.com/a');
    await r.isAllowed('https://example.com/b');
    await r.isAllowed('https://example.com/c');
    assertEqual('Per-domain cache: 3 calls → 1 fetch', m.calls.length, 1);
    m.restore();
}

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}
process.exit(0);

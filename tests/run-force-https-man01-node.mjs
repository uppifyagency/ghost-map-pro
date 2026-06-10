/**
 * MAN-01 follow-through regression — toHttpsUrl must coerce a leading http
 * scheme to https so removing the http host_permissions wildcard does NOT
 * silently break scraping of http-only-website businesses.
 *
 * The double-pass adversarial verification (2026-06-10) found that removing the
 * http grant, on its own, blocked fetches of business websites stored as
 * http:// (isValidScrapableUrl rewrote http→https only on a throwaway copy).
 * This pins the real fetch-boundary coercion that closes that regression.
 *
 * Imports the REAL toHttpsUrl from background/email-scraper-v2.js.
 *
 * Run: node tests/run-force-https-man01-node.mjs
 */
import { toHttpsUrl } from '../background/email-scraper-v2.js';

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    if (actual === expected) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`); }
};

console.log('\n=== MAN-01: http:// is coerced to https:// at the fetch boundary ===');
eq('plain http upgraded', toHttpsUrl('http://example.com'), 'https://example.com');
eq('http with path/port/query upgraded', toHttpsUrl('http://sub.example.com:8080/x?a=1'), 'https://sub.example.com:8080/x?a=1');
eq('scheme match is case-insensitive', toHttpsUrl('HTTP://Example.com/Path'), 'https://Example.com/Path');

console.log('\n=== MAN-01: already-safe / non-applicable inputs unchanged ===');
eq('https left unchanged', toHttpsUrl('https://example.com'), 'https://example.com');
eq('no-scheme left unchanged (not this helper\'s job)', toHttpsUrl('example.com'), 'example.com');
eq('embedded http in query NOT rewritten (^ anchored)',
    toHttpsUrl('https://example.com/redirect?u=http://x.com'),
    'https://example.com/redirect?u=http://x.com');

console.log('\n=== MAN-01: null-safe ===');
eq('empty string', toHttpsUrl(''), '');
eq('null', toHttpsUrl(null), null);
eq('undefined', toHttpsUrl(undefined), undefined);
eq('non-string', toHttpsUrl(42), 42);

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

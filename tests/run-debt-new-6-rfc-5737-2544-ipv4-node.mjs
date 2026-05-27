/**
 * DEBT-NEW-6 — RFC 5737 documentation + RFC 2544 benchmarking IPv4 ranges
 * missing from isBannedIPv4.
 *
 * Run: node tests/run-debt-new-6-rfc-5737-2544-ipv4-node.mjs
 *
 * Pre-fix gap: isBannedIPv4 (lib/ExportAPI.js ~L953) enumerated 8 banned
 * categories but missed two RFC blocks documented in security-audit.md
 * Appendix A §1 as "complete this enumeration":
 *
 *   • RFC 5737 (Documentation): 192.0.2/24, 198.51.100/24, 203.0.113/24
 *     — IANA-reserved for documentation; should never appear as a real
 *     destination. Public DNS does not resolve these ranges so the
 *     attack vector is bounded, but a webhook URL using a literal IP
 *     in one of these ranges should be rejected on principle (defense
 *     in depth + RFC enumeration completeness for the BUG-1 SSRF guard).
 *
 *   • RFC 2544 (Benchmarking): 198.18/15 (198.18.0.0 – 198.19.255.255)
 *     — reserved for inter-network device benchmarking. Same rationale
 *     as RFC 5737: should never be a legitimate webhook destination.
 *
 * Effort: ~20min. Risk: ZERO (pure additive — existing valid IPs are
 * still allowed; only adds 4 deny rules).
 *
 * Coverage:
 *   T1–T3 — STATIC: 3 RFC 5737 prefix checks present in isBannedIPv4 body.
 *   T4    — STATIC: RFC 2544 198.18/15 range check present.
 *   T5    — BEHAVIOUR: literal IPs in each new range rejected by
 *           isPrivateOrSpecialAddr (which delegates to isBannedIPv4 via
 *           the v4 branch + via v4-mapped IPv6).
 *   T6    — BEHAVIOUR: edge cases — first / last IP of each range, plus
 *           neighbour IPs just outside the range (must still pass).
 *
 * LAST-SYNCED: 2026-05-27 with lib/ExportAPI.js (isBannedIPv4 ~L953,
 *   _isPrivateOrSpecialAddr_for_tests test export ~L1155).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

// chrome global stub (config.js touches chrome.runtime in init IIFE).
globalThis.chrome = globalThis.chrome || {
    runtime: {
        getManifest: () => ({ version: '1.0.0-test', update_url: 'https://test' })
    }
};

const { _isPrivateOrSpecialAddr_for_tests: isPrivateOrSpecialAddr } =
    await import('../lib/ExportAPI.js');

if (typeof isPrivateOrSpecialAddr !== 'function') {
    console.error('❌ FATAL: _isPrivateOrSpecialAddr_for_tests export missing');
    process.exit(2);
}

let passed = 0, failed = 0;
function checkTrue(label, cond, hint = '') {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}
function checkEq(label, a, b) {
    if (a === b) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${b}, got ${a}`); }
}

// ─── STATIC: isBannedIPv4 includes the new RFC ranges ─────────────────
console.log('\n━━━ STATIC: isBannedIPv4 has RFC 5737 + RFC 2544 ranges ━━━');
const src = readFileSync(resolve(root, 'lib/ExportAPI.js'), 'utf8');
const fnBody = src.match(/function isBannedIPv4\([^)]*\) \{[\s\S]*?\n\}/);
checkTrue('isBannedIPv4 body extracted', !!fnBody);
if (fnBody) {
    const body = fnBody[0];
    // T1: 192.0.2.0/24 TEST-NET-1
    checkTrue('192.0.2.0/24 (RFC 5737 TEST-NET-1) check present',
        /a === 192 && b === 0 && c === 2/.test(body),
        'DEBT-NEW-6: RFC 5737 §3 documentation range');
    // T2: 198.51.100.0/24 TEST-NET-2
    checkTrue('198.51.100.0/24 (RFC 5737 TEST-NET-2) check present',
        /a === 198 && b === 51 && c === 100/.test(body),
        'DEBT-NEW-6: RFC 5737 §3 documentation range');
    // T3: 203.0.113.0/24 TEST-NET-3
    checkTrue('203.0.113.0/24 (RFC 5737 TEST-NET-3) check present',
        /a === 203 && b === 0 && c === 113/.test(body),
        'DEBT-NEW-6: RFC 5737 §3 documentation range');
    // T4: 198.18.0.0/15 RFC 2544 benchmarking
    checkTrue('198.18.0.0/15 (RFC 2544 benchmarking) check present',
        /a === 198 && \(b === 18 \|\| b === 19\)/.test(body),
        'DEBT-NEW-6: RFC 2544 §2.1 inter-network device benchmarking range');
}

// ─── BEHAVIOUR: literal IPs in each new range are rejected ────────────
console.log('\n━━━ BEHAVIOUR: new ranges rejected by isPrivateOrSpecialAddr ━━━');

// RFC 5737 TEST-NET-1: 192.0.2.0 – 192.0.2.255
checkEq('192.0.2.0 banned',   isPrivateOrSpecialAddr('192.0.2.0'),   true);
checkEq('192.0.2.42 banned',  isPrivateOrSpecialAddr('192.0.2.42'),  true);
checkEq('192.0.2.255 banned', isPrivateOrSpecialAddr('192.0.2.255'), true);

// RFC 5737 TEST-NET-2: 198.51.100.0 – 198.51.100.255
checkEq('198.51.100.0 banned',   isPrivateOrSpecialAddr('198.51.100.0'),   true);
checkEq('198.51.100.42 banned',  isPrivateOrSpecialAddr('198.51.100.42'),  true);
checkEq('198.51.100.255 banned', isPrivateOrSpecialAddr('198.51.100.255'), true);

// RFC 5737 TEST-NET-3: 203.0.113.0 – 203.0.113.255
checkEq('203.0.113.0 banned',   isPrivateOrSpecialAddr('203.0.113.0'),   true);
checkEq('203.0.113.42 banned',  isPrivateOrSpecialAddr('203.0.113.42'),  true);
checkEq('203.0.113.255 banned', isPrivateOrSpecialAddr('203.0.113.255'), true);

// RFC 2544 Benchmarking: 198.18.0.0 – 198.19.255.255
checkEq('198.18.0.0 banned',     isPrivateOrSpecialAddr('198.18.0.0'),     true);
checkEq('198.18.255.255 banned', isPrivateOrSpecialAddr('198.18.255.255'), true);
checkEq('198.19.0.0 banned',     isPrivateOrSpecialAddr('198.19.0.0'),     true);
checkEq('198.19.255.255 banned', isPrivateOrSpecialAddr('198.19.255.255'), true);

// ─── NEIGHBOUR IPs: must still pass (no over-banning) ─────────────────
console.log('\n━━━ NEIGHBOUR: IPs just outside the new ranges still pass ━━━');

// Just below / above 192.0.2.0/24
checkEq('192.0.1.255 NOT banned',   isPrivateOrSpecialAddr('192.0.1.255'), false);
checkEq('192.0.3.0   NOT banned',   isPrivateOrSpecialAddr('192.0.3.0'),   false);
// Just below / above 198.51.100.0/24
checkEq('198.51.99.255 NOT banned', isPrivateOrSpecialAddr('198.51.99.255'), false);
checkEq('198.51.101.0  NOT banned', isPrivateOrSpecialAddr('198.51.101.0'),  false);
// Just below / above 203.0.113.0/24
checkEq('203.0.112.255 NOT banned', isPrivateOrSpecialAddr('203.0.112.255'), false);
checkEq('203.0.114.0   NOT banned', isPrivateOrSpecialAddr('203.0.114.0'),   false);
// Just below / above 198.18.0.0/15
checkEq('198.17.255.255 NOT banned', isPrivateOrSpecialAddr('198.17.255.255'), false);
checkEq('198.20.0.0     NOT banned', isPrivateOrSpecialAddr('198.20.0.0'),     false);

// ─── COMPOSITION: v4-mapped IPv6 also rejected via recursion ──────────
console.log('\n━━━ COMPOSITION: v4-mapped IPv6 + NAT64 still rejected ━━━');
checkEq('::ffff:192.0.2.1 (v4-mapped TEST-NET-1) banned',
    isPrivateOrSpecialAddr('::ffff:192.0.2.1'), true);
checkEq('::ffff:198.51.100.42 (v4-mapped TEST-NET-2) banned',
    isPrivateOrSpecialAddr('::ffff:198.51.100.42'), true);
checkEq('::ffff:203.0.113.7 (v4-mapped TEST-NET-3) banned',
    isPrivateOrSpecialAddr('::ffff:203.0.113.7'), true);
checkEq('::ffff:198.18.1.1 (v4-mapped RFC 2544) banned',
    isPrivateOrSpecialAddr('::ffff:198.18.1.1'), true);

console.log(`\n━━━ Summary: ${passed} passed, ${failed} failed ━━━\n`);
process.exit(failed > 0 ? 1 : 0);

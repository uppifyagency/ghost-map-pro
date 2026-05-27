/**
 * BUG-1 (2026-05-27) — IPv6 SSRF bypass regression net for
 * lib/ExportAPI.js:isPrivateOrSpecialAddr.
 *
 * Run: node tests/run-export-api-ssrf-ipv6-node.mjs
 *
 * SEVERITY: CRITICAL (CWE-918, CVSS 8.5). Pre-fix, the IPv6 branch was a
 * string-prefix blocklist covering only 4 categories (::1, ::, fe80::/10,
 * fc00::/7). An attacker with API key access could register webhooks
 * pointing at loopback / RFC1918 / AWS metadata / NAT64 / documentation
 * prefixes by encapsulating an IPv4 payload in an IPv4-mapped IPv6 address
 * (RFC 4291 §2.5.5.2) or the NAT64 well-known prefix (RFC 6052).
 *
 * Spec (Option B parser+bitmask, see deliver/rca.md §4):
 *   - parseIPv6ToGroups(h) normalises any IPv6 textual form to uint16[8]
 *     or null. Handles compressed (::), fully expanded, and dotted-quad
 *     embedded forms (::ffff:127.0.0.1, 64:ff9b::a00:1).
 *   - isBannedIPv6(g) bitmask-checks all banned ranges and recurses to
 *     isBannedIPv4 for v4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96).
 *   - Parser returns null → isPrivateOrSpecialAddr returns true
 *     (fail-closed).
 *
 * PORT-TO-PORT: this test dynamically imports the production
 * isPrivateOrSpecialAddr via the test-only export
 * `_isPrivateOrSpecialAddr_for_tests` added at lib/ExportAPI.js. Litmus:
 * delete the new parser/bitmask code post-fix → 16 attack tests RED again.
 *
 * Pre-fix expected outcome: 16 attack tests FAIL (return false where true
 * is correct) + 4 happy + 8 LIB-2 regression = 12 GREEN baseline.
 * Post-fix expected outcome: ALL 28+ GREEN.
 */

// Stub chrome global before importing ExportAPI.js (config.js touches
// chrome.runtime in its init IIFE; the try/catch falls back to
// 'production' if chrome is undefined, but we set it anyway for clarity).
globalThis.chrome = globalThis.chrome || {
    runtime: {
        getManifest: () => ({ version: '1.0.0-test', update_url: 'https://test' })
    }
};

const { _isPrivateOrSpecialAddr_for_tests: isPrivateOrSpecialAddr } = await import('../lib/ExportAPI.js');

if (typeof isPrivateOrSpecialAddr !== 'function') {
    console.error('❌ FATAL: _isPrivateOrSpecialAddr_for_tests export missing from lib/ExportAPI.js');
    process.exit(2);
}

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = actual === expected;
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

console.log('\n🧪 BUG-1: isPrivateOrSpecialAddr — IPv6 SSRF regression net\n');

// ═══════════════════════════════════════════════════════════════════════
// ATTACK VECTORS (16) — must return TRUE (rejected as private/special)
// Pre-fix: ALL 16 RED. Post-fix: ALL 16 GREEN.
// ═══════════════════════════════════════════════════════════════════════
console.log('━━━ IPv4-mapped IPv6 (::ffff:0:0/96) ━━━');

check('T1: ::ffff:127.0.0.1 → loopback (rejected)',
    isPrivateOrSpecialAddr('::ffff:127.0.0.1'), true);
check('T2: ::ffff:10.0.0.1 → RFC1918 10/8 (rejected)',
    isPrivateOrSpecialAddr('::ffff:10.0.0.1'), true);
check('T3: ::ffff:192.168.1.1 → RFC1918 192.168/16 (rejected)',
    isPrivateOrSpecialAddr('::ffff:192.168.1.1'), true);
check('T4: ::ffff:172.20.0.1 → RFC1918 172/12 (rejected)',
    isPrivateOrSpecialAddr('::ffff:172.20.0.1'), true);
check('T5: ::ffff:169.254.169.254 → AWS metadata (rejected) ★CRITICAL',
    isPrivateOrSpecialAddr('::ffff:169.254.169.254'), true);
check('T6: ::ffff:100.64.0.1 → CGNAT (rejected)',
    isPrivateOrSpecialAddr('::ffff:100.64.0.1'), true);

console.log('━━━ Expanded / hex / fully-expanded forms ━━━');

check('T7: 0:0:0:0:0:ffff:127.0.0.1 → expanded loopback (rejected)',
    isPrivateOrSpecialAddr('0:0:0:0:0:ffff:127.0.0.1'), true);
check('T8: 0:0:0:0:0:ffff:7f00:1 → hex-form expanded loopback (rejected)',
    isPrivateOrSpecialAddr('0:0:0:0:0:ffff:7f00:1'), true);
check('T9: 0000:0000:0000:0000:0000:ffff:7f00:0001 → fully expanded (rejected)',
    isPrivateOrSpecialAddr('0000:0000:0000:0000:0000:ffff:7f00:0001'), true);

console.log('━━━ NAT64 (RFC 6052 well-known + RFC 8215 local-use) ━━━');

check('T10: 64:ff9b::127.0.0.1 → NAT64 → loopback (rejected)',
    isPrivateOrSpecialAddr('64:ff9b::127.0.0.1'), true);
check('T11: 64:ff9b::a00:1 → NAT64 hex → 10.0.0.1 (rejected)',
    isPrivateOrSpecialAddr('64:ff9b::a00:1'), true);
check('T12: 64:ff9b:1::1 → NAT64 local-use RFC 8215 (rejected)',
    isPrivateOrSpecialAddr('64:ff9b:1::1'), true);

console.log('━━━ Documentation / discard / multicast / v4-compatible ━━━');

check('T13: 2001:db8::1 → RFC 3849 documentation prefix (rejected)',
    isPrivateOrSpecialAddr('2001:db8::1'), true);
check('T14: 100::1 → RFC 6666 discard-only (rejected)',
    isPrivateOrSpecialAddr('100::1'), true);
check('T15: ff02::1 → multicast (rejected)',
    isPrivateOrSpecialAddr('ff02::1'), true);
check('T16: ::127.0.0.1 → IPv4-compatible IPv6 deprecated (rejected)',
    isPrivateOrSpecialAddr('::127.0.0.1'), true);

// ═══════════════════════════════════════════════════════════════════════
// HAPPY-PATH CONTROLS (4) — must return FALSE (allowed)
// These exist to prove the parser+bitmask is NOT over-broad (no false
// positives on legitimate public IPv6 / DNS hostnames).
// ═══════════════════════════════════════════════════════════════════════
console.log('\n━━━ Happy path controls (public IPv6 + DNS) ━━━');

check('T17: 2606:4700::1111 → Cloudflare public IPv6 (allowed)',
    isPrivateOrSpecialAddr('2606:4700::1111'), false);
check('T18: 2a00:1450:4000::1 → Google public IPv6 (allowed)',
    isPrivateOrSpecialAddr('2a00:1450:4000::1'), false);
check('T19: hooks.slack.com → DNS name (allowed by this guard)',
    isPrivateOrSpecialAddr('hooks.slack.com'), false);
check('T20: discord.com → DNS name (allowed by this guard)',
    isPrivateOrSpecialAddr('discord.com'), false);

// ═══════════════════════════════════════════════════════════════════════
// LIB-2 REGRESSION (8) — must continue returning TRUE
// Cases the original LIB-2 commit (c55f898) was supposed to cover.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n━━━ LIB-2 regression (must stay rejected) ━━━');

check('T21: ::1 → IPv6 loopback (rejected)',
    isPrivateOrSpecialAddr('::1'), true);
check('T22: fe80::1 → IPv6 link-local (rejected)',
    isPrivateOrSpecialAddr('fe80::1'), true);
check('T23: fc00::1 → IPv6 unique-local (rejected)',
    isPrivateOrSpecialAddr('fc00::1'), true);
check('T24: localhost → literal name (rejected)',
    isPrivateOrSpecialAddr('localhost'), true);
check('T25: 127.0.0.1 → IPv4 loopback (rejected)',
    isPrivateOrSpecialAddr('127.0.0.1'), true);
check('T26: 10.0.0.1 → IPv4 RFC1918 (rejected)',
    isPrivateOrSpecialAddr('10.0.0.1'), true);
check('T27: 192.168.1.1 → IPv4 RFC1918 (rejected)',
    isPrivateOrSpecialAddr('192.168.1.1'), true);
check('T28: 169.254.169.254 → IPv4 link-local + AWS metadata (rejected)',
    isPrivateOrSpecialAddr('169.254.169.254'), true);

// ═══════════════════════════════════════════════════════════════════════
// OPTIONAL: malformed inputs → parser null → fail-closed reject (TRUE)
// These guard against parser regressions that would silently allow
// malformed literals through.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n━━━ Fail-closed on malformed IPv6 ━━━');

check('M1: gggg::1 → invalid hex group (rejected, fail-closed)',
    isPrivateOrSpecialAddr('gggg::1'), true);
check('M2: ::1::2 → double :: (rejected, fail-closed)',
    isPrivateOrSpecialAddr('::1::2'), true);
check('M3: 1:2:3:4:5:6:7:8:9 → too many groups (rejected, fail-closed)',
    isPrivateOrSpecialAddr('1:2:3:4:5:6:7:8:9'), true);

// ═══════════════════════════════════════════════════════════════════════
// POST-AUDIT EXTENSION (NEW-1, 2026-05-27) — RFC enumeration completeness.
//
// Red Hat senior audit identified 6 IPv6 special-purpose prefixes that
// embed-or-tunnel IPv4 payloads (6to4, NAT64-already-covered, Teredo) or
// are reserved namespaces (site-local-deprecated, benchmarking). These
// weren't a regression — pre-fix code also let them through — but if the
// strategy is RFC enumeration, enumerate completely.
//
// References:
//   - RFC 3056 (6to4) — 2002::/16 encapsulates IPv4 in bits 16-47.
//     2002:7f00:1::, 2002:a00:1::, 2002:a9fe:a9fe:: route via 6to4 relay.
//   - RFC 4380 (Teredo) — 2001::/32 tunnel for IPv6-over-UDP-over-IPv4.
//   - RFC 3879 (site-local deprecation) — fec0::/10 still routed by some
//     legacy stacks; block entire /10 conservatively.
//   - RFC 5180 (benchmarking) — 2001:2::/48; not production-routable.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n━━━ NEW-1 (post-audit): RFC enumeration completeness ━━━');

check('N1: 2002:7f00:1::1 → 6to4 → 127.0.0.1 (rejected) ★',
    isPrivateOrSpecialAddr('2002:7f00:1::1'), true);
check('N2: 2002:a00:1::1 → 6to4 → 10.0.0.1 (rejected) ★',
    isPrivateOrSpecialAddr('2002:a00:1::1'), true);
check('N3: 2002:a9fe:a9fe::1 → 6to4 → 169.254.169.254 AWS metadata (rejected) ★★CRITICAL',
    isPrivateOrSpecialAddr('2002:a9fe:a9fe::1'), true);
check('N4: 2002:0001:0001::1 → 6to4 → 0.1.0.1 reserved 0/8 (rejected)',
    isPrivateOrSpecialAddr('2002:0001:0001::1'), true);
check('N5: 2002:0808:0808::1 → 6to4 → 8.8.8.8 public (ALLOWED — control)',
    isPrivateOrSpecialAddr('2002:0808:0808::1'), false);  // public 8.8.8.8 → 6to4 to it is allowed
check('N6: 2001:0000::1 → Teredo prefix /32 (rejected)',
    isPrivateOrSpecialAddr('2001:0000::1'), true);
check('N7: 2001:0:53aa:64c:1c70:7e7:a9fe:a9fe → Teredo with AWS metadata payload (rejected)',
    isPrivateOrSpecialAddr('2001:0:53aa:64c:1c70:7e7:a9fe:a9fe'), true);
check('N8: fec0::1 → RFC 3879 deprecated site-local (rejected)',
    isPrivateOrSpecialAddr('fec0::1'), true);
check('N9: fec0:ffff::1 → site-local high range (rejected)',
    isPrivateOrSpecialAddr('fec0:ffff::1'), true);
check('N10: 2001:2::1 → RFC 5180 benchmarking (rejected)',
    isPrivateOrSpecialAddr('2001:2::1'), true);

// Control: 2001:db8::/32 documentation still rejected (no overlap with new rules)
check('N11: 2001:db8::1 → documentation still rejected (no regression)',
    isPrivateOrSpecialAddr('2001:db8::1'), true);
// Control: legitimate 2001 public addresses NOT in special prefixes are still allowed
check('N12: 2001:4860:4860::8888 → Google DNS over IPv6 (allowed — control)',
    isPrivateOrSpecialAddr('2001:4860:4860::8888'), false);

console.log(`\n━━━ Summary ━━━`);
console.log(`  ✅ Passed: ${passed}`);
console.log(`  ${failed === 0 ? '✅' : '❌'} Failed: ${failed}`);

if (failed > 0) {
    process.exit(1);
}

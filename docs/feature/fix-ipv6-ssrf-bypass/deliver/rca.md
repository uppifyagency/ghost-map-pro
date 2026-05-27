# RCA — BUG-1: IPv6 SSRF bypass in webhook URL validator

> **Severity:** CRITICAL (CWE-918, CVSS 8.5)
> **Phase 1 output** (input for /nw-deliver Phase 3)
> **Date:** 2026-05-27
> **Workflow:** nw-bugfix (formal) → /nw-deliver (canonical)

## Problem statement

`lib/ExportAPI.js:935-969` defines `isPrivateOrSpecialAddr(hostname)` — the SSRF gatekeeper for webhook URLs registered via `API_REGISTER_WEBHOOK` (`background/index.js:1198`). The IPv6 branch (lines 960-966) is a string-prefix blocklist that covers ONLY 4 categories: `::1`, `::`/`0::`, `fe80::/10` (link-local), `fc00::/7` (unique-local). Everything else returns `false` (= not private = allowed).

**Missing categories** (RFC enumeration):
- `::ffff:0:0/96` — IPv4-mapped IPv6 (RFC 4291 §2.5.5.2)
- `64:ff9b::/96` — NAT64 well-known prefix (RFC 6052)
- `64:ff9b:1::/48` — NAT64 local-use (RFC 8215)
- `2001:db8::/32` — documentation prefix (RFC 3849)
- `100::/64` — discard-only (RFC 6666)
- `ff00::/8` — multicast
- `::a.b.c.d` — IPv4-compatible IPv6 (RFC 4291 §2.5.5.1, deprecated)
- Forme espanse zero-uncompressed equivalenti (`0:0:0:0:0:ffff:7f00:1`)

## Attack vectors (16 PoC reali)

Pre-fix, un attacker con possesso di API key può registrare un webhook a:

| # | URL | Equivale a | Target |
|---|---|---|---|
| 1 | `https://[::ffff:127.0.0.1]/admin` | `127.0.0.1` | Loopback (Redis, DB, debug panels) |
| 2 | `https://[::ffff:10.0.0.1]/api` | `10.0.0.1` | RFC1918 LAN |
| 3 | `https://[::ffff:192.168.1.1]/admin` | `192.168.1.1` | Router admin |
| 4 | `https://[::ffff:172.20.0.1]/internal` | `172.20.0.1` | RFC1918 172/12 |
| 5 | `https://[::ffff:169.254.169.254]/latest/meta-data/iam/security-credentials/` | `169.254.169.254` | **AWS metadata exfiltration** |
| 6 | `https://[::ffff:100.64.0.1]/` | `100.64.0.1` | CGNAT |
| 7 | `https://[0:0:0:0:0:ffff:127.0.0.1]/x` | Expanded loopback | Loopback |
| 8 | `https://[0:0:0:0:0:ffff:7f00:1]/x` | Hex-form loopback | Loopback |
| 9 | `https://[0000:0000:0000:0000:0000:ffff:7f00:0001]/x` | Fully expanded | Loopback |
| 10 | `https://[64:ff9b::127.0.0.1]/x` | NAT64 → loopback | Loopback |
| 11 | `https://[64:ff9b::a00:1]/x` | NAT64 hex → 10.0.0.1 | RFC1918 |
| 12 | `https://[64:ff9b:1::1]/x` | NAT64 local-use | Private |
| 13 | `https://[2001:db8::1]/x` | Documentation prefix | Should reject |
| 14 | `https://[100::1]/x` | Discard-only | Should reject |
| 15 | `https://[ff02::1]/x` | Multicast | Should reject |
| 16 | `https://[::127.0.0.1]/x` | IPv4-compatible (deprecated) | Loopback |

## Root causes (multi-causal)

### Root Cause A (technical, P0) — String-match design strutturalmente incompleto

Blocklist regex sulla forma testuale dell'IPv6 è impossibile da rendere completa: IPv6 ammette multiple rappresentazioni equivalenti (compressed `::`, expanded `0:0:0:0:`, mixed v4/v6, dotted-quad embedded). RFC 5952 ne canonicalizza l'output ma l'input dell'utente non è vincolato a forma canonica.

**Solution:** parser IPv6 → array uint16[8] → bitmask matching (Opzione B).

### Root Cause B (test, P0) — Zero unit test sul security guard

Grep `tests/ | grep -E "isPrivate|webhook|ssrf|export-api"` → 0 hit. Il commit LIB-2 originale (`c55f898`) ha verificato 19 vettori "live in DevTools" — non riproducibile, no CI regression net.

**Solution:** `tests/run-export-api-ssrf-ipv6-node.mjs` con 28 test (16 attack + 4 happy + 8 LIB-2 regression).

### Root Cause C (process, P2) — No RFC enumeration review per security boundaries

Workflow bug-fix segue "fix the reported vector" senza RFC checklist review. LIB-2 ha testato la lista del bug-hunter scan (incompleta).

**Solution (DEBT-4):** `docs/security-audit.md` checklist + PR template marker per modifiche a guard SSRF.

## Proposed fix — Option B (parser + bitmask)

### Helper functions (~80 LOC)

```javascript
/**
 * Parse IPv6 literal to normalized array of 8 uint16 groups, or null if invalid.
 * Handles: compressed (::), expanded, dotted-quad embedded (::ffff:127.0.0.1).
 */
function parseIPv6ToGroups(h) { /* see implementation below */ }

/**
 * Check if a parsed IPv6 falls in any banned range (bitmask comparison).
 */
function isBannedIPv6(g) { /* delegates to isBannedIPv4 for v4-mapped */ }

/**
 * Extracted IPv4 reject logic (DRY with v4-mapped IPv6).
 */
function isBannedIPv4(a, b, c, d) { /* same as inline today */ }
```

### Rewrite `isPrivateOrSpecialAddr`

```javascript
function isPrivateOrSpecialAddr(hostname) {
    if (!hostname) return true;
    const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (h === 'localhost') return true;

    const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4) return isBannedIPv4(+v4[1], +v4[2], +v4[3], +v4[4]);

    if (h.includes(':')) {
        const g = parseIPv6ToGroups(h);
        if (g === null) return true;  // fail-closed
        return isBannedIPv6(g);
    }

    return false;
}
```

## Test plan (28 cases)

### Attack vectors (must return `true`)
T1–T6: IPv4-mapped IPv6 (`::ffff:` compressed forms)
T7–T9: Expanded forms equivalenti
T10–T12: NAT64 (well-known + local-use)
T13: Documentation prefix
T14: Discard-only
T15: Multicast
T16: IPv4-compatible deprecated

### Happy path (must return `false`)
T17: `2606:4700::1111` (Cloudflare public IPv6)
T18: `2a00:1450:4000::1` (Google public IPv6)
T19: `hooks.slack.com` (DNS name)
T20: `discord.com` (DNS name)

### LIB-2 regression (must continue returning `true`)
T21–T28: `::1`, `fe80::1`, `fc00::1`, `localhost`, `127.0.0.1`, `10.0.0.1`, `192.168.1.1`, `169.254.169.254`

### Parser malformed inputs (must `null` → fail-closed reject)
T29+ optional: `gggg::1`, `::1::2`, `1:2:3:4:5:6:7:8:9`

## Files affected

| File | Action |
|---|---|
| `lib/ExportAPI.js` | EDIT lines 935-969 (rewrite isPrivateOrSpecialAddr) + add ~80 LOC helpers |
| `tests/run-export-api-ssrf-ipv6-node.mjs` | NEW (28+ tests, pure Node) |
| `docs/feature/fix-ipv6-ssrf-bypass/deliver/rca.md` | This file (RCA context) |
| `docs/security-audit.md` | OPTIONAL: append "BUG-1 closed" section |

## Risk assessment

| Dimensione | Valutazione |
|---|---|
| **Severity** | CRITICAL — CWE-918, CVSS 8.5 (High). Mitigato a P2 da pre-cond "requires API key compromise" ma impact resta High (lateral movement) |
| **Fix risk** | Low-Medium — parser custom è nuova superficie di bug, mitigato da 28 test |
| **Backward compat** | NESSUNA regressione — URL webhook legittimi (Slack, Discord, SaaS) usano DNS hostname, non IPv6 literal |
| **Defense-in-depth MV3** | LIMITATA — `host_permissions: ["https://*/*"]` wildcard, no CSP connect-src su SW, no network policy. **L'unica difesa è il guard in-process.** |

## Other SSRF guards verified

- `lib/SitemapDiscovery.js:147-167` (LIB-16): usa **whitelist host-pin** (`sub === rootHost || sub.endsWith('.'+rootHost)`) → strutturalmente immune al bypass IPv4-mapped. **No fix needed.**

## Mitigation immediata (raccomandata pre-deploy)

Revocare/rigenerare API key in produzione (`chrome.storage.local['ghost_map_api_key']`) — riduce surface attack fino al deploy del fix.

## DEBT tracking

- **DEBT-4 (P2 next sprint):** aggiungere "RFC enumeration review" checklist a `docs/security-audit.md` come gate per future modifiche a security boundaries (Root Cause C).
- **DEBT-5 (P3):** valutare aggiungere `triggerWebhooks` (`lib/ExportAPI.js:1264`) log strutturato `webhook.host` su success/fail per anomaly detection.

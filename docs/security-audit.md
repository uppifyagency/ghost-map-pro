# 🔐 SECURITY AUDIT REPORT

## Extension: Ghost Map Pro
## Date: 2025-12-16
## Auditor: Colonel Michael Torres (NSA IAD)

---

## EXECUTIVE SUMMARY

| Category | Count | Status |
|----------|-------|--------|
| CRITICAL | 0 | ✅ PASS |
| HIGH | 0 | ✅ PASS |
| MEDIUM | 2 | ⚠️ REVIEW |
| LOW | 2 | ✅ ACCEPTABLE |

**Overall Score: 88/100**
**Recommendation: CONDITIONAL APPROVE - Minor fixes recommended**

---

## CRITICAL FINDINGS

> [!TIP]
> **No critical vulnerabilities detected!**

| Check | Result |
|-------|--------|
| `eval()` | ✅ Not found |
| `new Function()` | ✅ Not found |
| `setTimeout("string")` | ✅ Not found |
| `setInterval("string")` | ✅ Not found |
| `document.write()` | ✅ Not found |

---

## HIGH FINDINGS

> [!TIP]
> **All HIGH issues have been addressed!**

### Previously Fixed: XSS in Activity Feed (M1)
- **Status**: ✅ FIXED
- **File**: `ui/sidepanel.js` lines 1064-1065
- **Fix Applied**: `escapeHtml()` now wraps `a.name` and `a.detail`

### innerHTML Usage Analysis
Found 14 instances of `innerHTML =` in UI files:
- **12 instances**: Static HTML templates (buttons, icons) - ✅ SAFE
- **2 instances**: User data with `escapeHtml()` - ✅ SAFE

### CSP Compliance
- **Inline handlers** (`onclick=`, `onload=`, `onerror=`): ✅ None found
- **Inline scripts**: ✅ None found (all external via `<script src="">`)

---

## MEDIUM FINDINGS

### M1: Broad Host Permissions
- **Severity**: MEDIUM
- **File**: `manifest.json`
- **Issue**: `host_permissions` includes `http://*/*` and `https://*/*`
- **Justification**: Required for email scraping from arbitrary websites
- **Risk**: Users may be concerned about broad access
- **Recommendation**: Add clear privacy policy explaining data usage
- **Status**: ⚠️ ACCEPTABLE (functional requirement)

### M2: insertAdjacentHTML Usage
- **Severity**: MEDIUM
- **Files**: `ui/storage-modal.js`, `ui/failed-modal.js`, `ui/area-search-modal.js`
- **Instances**: 4
- **Analysis**: All instances use static HTML templates, no user data interpolated
- **Status**: ✅ SAFE (no XSS risk)

---

## LOW FINDINGS

### L1: Console Statements in Production
- **Severity**: LOW
- **Count**: 165 instances across background/, lib/, ui/
- **Risk**: Information disclosure during debugging
- **Recommendation**: Use logger abstraction with production flag
- **Status**: ⚠️ ACCEPTABLE (useful for debugging, routed through custom logger)

### L2: Broad Error Logging
- **Severity**: LOW
- **Issue**: Some error messages may expose internal paths/states
- **Status**: ⚠️ ACCEPTABLE (only visible in DevTools)

---

## POSITIVE SECURITY FEATURES

| Feature | Status |
|---------|--------|
| ES6 Modules | ✅ Used throughout |
| `const`/`let` only | ✅ No `var` usage |
| `escapeHtml()` function | ✅ Implemented and used |
| Content Security Policy | ✅ No inline code |
| Error boundaries | ✅ try-catch in async functions |
| Input validation | ✅ URL/email validation present |
| Session management | ✅ SessionPool with rotation |
| Rate limiting | ✅ JobQueue with delays |

---

## SCORE CALCULATION

```
Base Score:         100
CRITICAL × 25:       -0
HIGH × 15:           -0
MEDIUM × 5:         -10 (2 findings)
LOW × 1:             -2 (2 findings)
─────────────────────────
FINAL SCORE:         88
```

---

## RECOMMENDATIONS

1. **Privacy Policy** (M1): Document why broad host_permissions are needed
2. **Logger Flag** (L1): Add `PRODUCTION_MODE` flag to disable verbose logging
3. **Error Sanitization** (L2): Redact file paths from user-visible errors

---

## FILES AUDITED

| Category | Files | Status |
|----------|-------|--------|
| Background | 8 files | ✅ Audited |
| Content Scripts | 4 files | ✅ Audited |
| UI | 7 files | ✅ Audited |
| Libraries | 20 files | ✅ Audited |
| Offscreen | 2 files | ✅ Audited |
| Manifest | 1 file | ✅ Audited |

---

## NEXT STEPS

- [x] All CRITICAL issues addressed
- [x] All HIGH issues addressed
- [ ] Consider privacy policy for M1
- [ ] Optional: Add production logging flag

✅ **Extension is SAFE for Chrome Web Store submission**

➡️ Next: Run `/nsa-compliance` for Chrome Web Store validation

---

# APPENDIX A — RFC Enumeration Checklist for SSRF Guards (DEBT-4, 2026-05-27)

> Procedural gate added after the BUG-1 CRITICAL incident (CWE-918, CVSS 8.5, PR #73, commit `c34c93c`). The pre-fix IPv6 guard covered only 4 RFC categories (`::1`, `::`, `fe80::/10`, `fc00::/7`); 12 attack vectors slipped through (IPv4-mapped IPv6, NAT64, documentation prefix, multicast, v4-compatible). Post-audit, NEW-1 (PR #74 commit `bbc5eab`) added 4 more (`2002::/16` 6to4, `2001::/32` Teredo, `fec0::/10` site-local, `2001:2::/48` benchmarking). Total: 28 attack vectors closed, 4 happy-path + 8 LIB-2 regression + 3 fail-closed = **43-case regression net** in `tests/run-export-api-ssrf-ipv6-node.mjs`.
>
> **Root Cause C** of the BUG-1 RCA was *"no RFC enumeration review gate for security boundaries"* — this checklist closes it.

## When this checklist applies

Use BEFORE merging ANY change that touches one of these SSRF guard functions or files:

- `lib/ExportAPI.js::isPrivateOrSpecialAddr` (webhook target validator)
- `lib/ExportAPI.js::isBannedIPv4`, `isBannedIPv6`, `parseIPv6ToGroups`
- `lib/SitemapDiscovery.js::isPrivateOrSpecialAddrForSitemap` (sitemap host whitelist gate)
- Any new code path that calls `fetch()` with a hostname derived from user/external input

It also applies when **removing** any entry from these guards — never narrow the rejection set without an explicit threat-model justification recorded in the commit body.

## Mandatory checks before merge

### 1. IPv4 special-purpose registry (IANA / RFC 6890)

For any IPv4 dotted-quad input, the guard MUST reject:

- [ ] `0.0.0.0/8` — "this network" (RFC 1122 §3.2.1.3)
- [ ] `10.0.0.0/8` — RFC 1918 private
- [ ] `100.64.0.0/10` — CGNAT / shared address space (RFC 6598)
- [ ] `127.0.0.0/8` — loopback (RFC 1122)
- [ ] `169.254.0.0/16` — link-local + AWS / GCP / Azure metadata (RFC 3927)
- [ ] `172.16.0.0/12` — RFC 1918 private
- [ ] `192.0.0.0/24` — IETF protocol assignments (RFC 6890)
- [ ] `192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24` — documentation (RFC 5737)
- [ ] `192.168.0.0/16` — RFC 1918 private
- [ ] `198.18.0.0/15` — network device benchmark (RFC 2544)
- [ ] `224.0.0.0/4` — multicast + reserved (RFC 5771)
- [ ] `240.0.0.0/4` — reserved (RFC 1112)
- [ ] `255.255.255.255/32` — broadcast

Current coverage: `lib/ExportAPI.js::isBannedIPv4` — accepts 127, 10, 172.16-31, 192.168, 169.254, 0, 100.64-127, 224+. **Gap:** RFC 5737 documentation, RFC 2544 benchmark not enumerated. Filed as `DEBT-NEW-6` (P3) for future hardening — webhook to documentation IPs is misconfiguration, not attack, and most public DNS won't resolve to them.

### 2. IPv6 special-purpose registry (IANA / RFC 4291 + 5156 + 6890)

For any IPv6 literal input (with brackets stripped), the guard MUST reject:

- [ ] `::/128` — unspecified
- [ ] `::1/128` — loopback (RFC 4291 §2.5.3)
- [ ] `::/96` — IPv4-compatible IPv6 (DEPRECATED RFC 4291 §2.5.5.1; reject defensively because the form embeds IPv4)
- [ ] `::ffff:0:0/96` — IPv4-mapped IPv6 (RFC 4291 §2.5.5.2; **recurse into IPv4 rules** — embedded payload must satisfy IPv4 set)
- [ ] `64:ff9b::/96` — NAT64 well-known (RFC 6052; recurse into IPv4 rules — same reason)
- [ ] `64:ff9b:1::/48` — NAT64 local-use (RFC 8215; reject whole /48, local namespace by definition)
- [ ] `100::/64` — discard-only (RFC 6666)
- [ ] `2001::/32` — Teredo tunnel (RFC 4380; embedded IPv4 is XOR-obfuscated, reject whole /32)
- [ ] `2001:2::/48` — benchmarking (RFC 5180)
- [ ] `2001:db8::/32` — documentation (RFC 3849)
- [ ] `2002::/16` — 6to4 (RFC 3056; **recurse into IPv4 rules** — encapsulates IPv4 in `groups[1]:groups[2]`)
- [ ] `fc00::/7` — unique local (RFC 4193)
- [ ] `fe80::/10` — link-local (RFC 4291 §2.5.6)
- [ ] `fec0::/10` — DEPRECATED site-local (RFC 3879; legacy stacks still route, reject conservatively)
- [ ] `ff00::/8` — multicast (RFC 4291 §2.7)

Current coverage: `lib/ExportAPI.js::isBannedIPv6` — all 15 above are enumerated post-NEW-1. Verified by `tests/run-export-api-ssrf-ipv6-node.mjs` (43-case regression net).

### 3. Parser correctness (the bypass-by-syntax trap)

The string-prefix approach used pre-BUG-1 was structurally broken because IPv6 has multiple equivalent representations. The current parser at `lib/ExportAPI.js::parseIPv6ToGroups` MUST handle:

- [ ] Compressed form with `::` (exactly one occurrence; reject if more)
- [ ] Fully expanded 8-group form
- [ ] Mixed / dotted-quad embedded tail (`::ffff:127.0.0.1`, `64:ff9b::a.b.c.d`)
- [ ] Uppercase / lowercase normalization
- [ ] Reject on any malformed input → **fail-closed** (caller treats `null` as "private")

### 4. Validation discipline

- [ ] Any new prefix MUST come with:
  - A reproducer test that BLOCKS the attack vector (e.g. `2002:a9fe:a9fe::1` for 6to4 → AWS metadata)
  - A happy-path control that the rule does NOT over-reject (e.g. `2002:0808:0808::` for 6to4 → 8.8.8.8 stays allowed)
  - An RFC citation in the inline comment next to the bitmask check
- [ ] Any removal of a rule MUST be justified in the commit body with the threat model that makes it safe

### 5. Defense-in-depth caveats

Two known limitations are documented inline at `lib/ExportAPI.js`:

- [ ] **DNS rebinding** — a hostname that passes `isPrivateOrSpecialAddr` and later resolves to a private IP would slip through. A full fix requires pre-resolving DNS and pinning the resolved IP, out of scope for an extension. Defenders rely on Chrome's built-in DNS rebinding protection for the renderer; the SW path has none.
- [ ] **Validation point** — `isValidWebhookUrl` runs at REGISTRATION time. After deploy of a new rule, persisted webhooks registered under the older (weaker) guard remain armed until `cleanupInvalidWebhooks()` runs at SW init (NEW-2, PR #73). Fire-time defense via `_filterValidWebhooks` in `triggerWebhooks` adds a second layer.

### 6. Mandatory test invocation

Before merge, run:

```bash
node tests/run-export-api-ssrf-ipv6-node.mjs              # 43 SSRF cases
node tests/run-export-api-webhook-revalidation-node.mjs   # 19 NEW-2 layer cases
node tests/run-export-api-webhook-host-structured-log-node.mjs  # 23 DEBT-5 cases
```

All three MUST be GREEN. Any new attack vector added to the catalog above should be added as a new `Nxx` case in the SSRF test before the corresponding bitmask change lands.

---

## Cross-references

- BUG-1 (CRITICAL CWE-918): PR #73, commit `c34c93c`, RCA at `docs/feature/fix-ipv6-ssrf-bypass/deliver/rca.md`
- NEW-1 (RFC enumeration completeness): PR #74, commit `bbc5eab`
- NEW-2 (two-layer webhook revalidation): PR #73, commit `bd38ae3`
- DEBT-5 (structured per-delivery logging): PR #75, commit `3e9d7d8`
- This checklist (DEBT-4): PR #77, this commit


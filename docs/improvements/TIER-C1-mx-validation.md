# TIER C-1 — MX validation as an opt-in enrichment service

**Tier**: C (decision-gated) · **Status**: design only — DO NOT BUILD without sign-off

---

## TL;DR

Building MX-record validation **inside the MV3 service worker is impossible**
(no UDP DNS, no socket access). Building it server-side is technically
trivial but introduces **GDPR data-controller obligations** and **IP
reputation costs** that change the product's risk surface materially.
This doc lays out the architecture, the costs, the failure modes, and
the four open questions the user must answer before code is written.

---

## 1. Why this is a TIER C decision (not a TIER A/B implementation)

The fix is technically small: ~200 lines of Cloudflare Worker + ~50
lines of extension client. But:

1. **GDPR scope expansion**. Today the extension keeps all data on the
   user's machine — the user is the data controller. A backend service
   that processes email addresses (even just to validate them) makes
   *us* a data processor, requiring DPA, DPIA, sub-processor disclosure,
   and DSAR plumbing. This is a non-trivial compliance lift.
2. **Unit economics**. DoH MX queries are nominally free; in practice,
   Cloudflare Workers cost $5/10M requests, but **DNS providers
   rate-limit aggressive lookups** and resolution takes 50–200ms per
   email. Costs scale linearly with volume; SLA is fragile.
3. **Reputation risk**. SMTP banner-check (the deeper validation)
   from a Cloudflare Worker IP may get our infrastructure listed in
   DNSBLs (Spamhaus, SORBS) within days of high-volume use.
4. **Customer expectation drift**. Once validation is "real-time
   deliverability," users expect 100% accuracy. We will get blamed
   for catch-all domains (250 OK on bad addresses), greylisting, and
   tarpit responses.

These are product-level decisions, not engineering ones.

---

## 2. The "right" architecture (if we build it)

```
  ┌─────────────────┐     POST /validate     ┌──────────────────────┐
  │ Ghost Map Pro   │ ───────────────────▶  │ Cloudflare Worker     │
  │ (MV3 SW)        │ ◀───────────────────  │  – batch of ≤100      │
  │                 │       json result      │  – DoH MX lookup      │
  └─────────────────┘                       │  – TLD blacklist      │
                                            │  – disposable detect  │
                                            │  – cache 24h          │
                                            └──────────────────────┘
                                                       │
                                                       ▼
                                            ┌──────────────────────┐
                                            │ Cloudflare KV        │
                                            │  – per-domain MX cache│
                                            └──────────────────────┘
```

### Validation tiers (cheapest first)

1. **Syntax** (current, in extension) — zero cost.
2. **TLD validity** (current, in extension) — zero cost.
3. **Disposable-domain blacklist** — `disposable-email-domains` list,
   refreshed weekly. Adds ~1 KB to KV.
4. **MX records exist** — DoH lookup at Cloudflare 1.1.1.1. ~50 ms
   first-time, cached after.
5. **Catch-all detection** — SMTP probe with random local-part. **NOT
   in this design.** This is what gets your IP blacklisted.

### Tier 4 only

Strong recommendation: **stop at Tier 4 (MX exists)**. Catch-all and
SMTP banner-check are responsibility-multiplying without a proportionate
data-quality lift in the Italian B2B segment (most legitimate Italian
businesses have valid MX; the catch-all problem is North-American B2B).

---

## 3. Privacy / GDPR analysis

### What changes legally

| Today                                | With MX validation                  |
|--------------------------------------|-------------------------------------|
| User extracts data to their browser  | User extracts data; we see emails  |
| User is data controller              | User remains controller; we are processor |
| No DPA needed                        | DPA required between us and user   |
| No sub-processors                    | Cloudflare Workers + DoH provider  |
| No data-retention policy needed      | Need policy + UI exposure          |
| No DSAR mechanism needed             | Need to honor erase/export requests |

### What we'd need to ship for compliance

1. **DPA template** (5–10 pages legalese)
2. **Privacy policy update** disclosing Cloudflare as processor
3. **Sub-processor notice mechanism** (email or in-app)
4. **DSAR endpoint** (delete-by-email)
5. **Data-retention default** (24h cache → wipe)
6. **Geographic restriction**? Workers are global; some EU customers
   require strict EU-only processing.

### Estimated lift

- 1 week eng for the worker + cache + extension client
- 2–3 weeks for the legal/compliance side
- ~$100/month sub-processor fees + small Workers usage
- Ongoing: DSAR support burden (probably 1–2/month)

---

## 4. Failure modes (steel-manned)

### F1: DoH provider rate-limit

Cloudflare 1.1.1.1 will rate-limit aggressive DNS lookup. Hard to
quantify without traffic volume but reported >1000 MX/sec triggers
throttling. Mitigation: cache aggressively (24h TTL). Fallback: rotate
to Google Public DNS or Quad9 on rate-limit errors.

### F2: Cache poisoning

If Cloudflare KV is compromised or if we mis-write a "no MX" entry, we
silently mark valid emails as invalid. Mitigation: per-domain cache,
not per-email; recompute on cache miss; expose a `?force` query
parameter for support cases.

### F3: GDPR DSAR burden grows

If a customer pulls 10,000 emails through us and a few of those
recipients DSAR us, we have to find and delete cache entries
worth-emails for them. The cache is keyed by **domain**, not email,
which side-steps this — but if we ever add SMTP probe (Tier 5), we
DO need per-email purge.

### F4: Greylisting / tarpit on the SMTP path

Out of scope here because we're stopping at Tier 4, but: if Tier 5 is
ever added, expect 5–15% of probes to time out, which inflates
"deliverability unknown" rate. Real DPV (deliverability validation)
companies (Hunter, NeverBounce) charge $X/email precisely because this
is hard.

### F5: Extension performance

A round-trip per validated email adds latency. Mitigation: batch
validation in groups of ≤100, kick off async after extraction, never
gate the UI on it.

### F6: Worker outage

If the Worker is down, the extension must degrade gracefully (skip
validation, fall back to syntax-only) rather than block lead extraction.
Failure mode is `validation: 'unknown'`, not a hard error.

---

## 5. Concrete implementation sketch (if approved)

### Worker (`workers/email-mx-validate/index.ts`)

```ts
export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return new Response('POST only', { status: 405 });
    const { emails } = await req.json();
    if (!Array.isArray(emails) || emails.length > 100) {
      return new Response('emails: array<=100 required', { status: 400 });
    }
    const results = await Promise.all(emails.map(async (email) => {
      const domain = String(email).split('@')[1]?.toLowerCase();
      if (!domain) return { email, valid: false, reason: 'malformed' };

      // 24h KV cache, keyed by domain
      const cached = await env.MX_CACHE.get(domain);
      if (cached === 'valid')   return { email, valid: true,  cached: true };
      if (cached === 'invalid') return { email, valid: false, reason: 'no_mx', cached: true };

      // DoH MX lookup
      try {
        const r = await fetch(
          `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`,
          { headers: { Accept: 'application/dns-json' } }
        );
        const j = await r.json();
        const hasMx = Array.isArray(j.Answer) && j.Answer.length > 0;
        await env.MX_CACHE.put(domain, hasMx ? 'valid' : 'invalid', { expirationTtl: 86400 });
        return { email, valid: hasMx, reason: hasMx ? null : 'no_mx', cached: false };
      } catch {
        return { email, valid: null, reason: 'lookup_failed' };
      }
    }));
    return Response.json({ results });
  }
};
```

### Extension client (`lib/MxValidator.js`)

```js
import { CONFIG } from './config.js';
const ENDPOINT = CONFIG.mx?.endpoint;     // null when feature off

export async function validateBatch(emails) {
  if (!ENDPOINT || !emails.length) return emails.map(e => ({ email: e, valid: null }));
  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails: emails.slice(0, 100) })
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const { results } = await r.json();
    return results;
  } catch {
    return emails.map(e => ({ email: e, valid: null, reason: 'service_unavailable' }));
  }
}
```

`CONFIG.mx.endpoint` defaults to `null`. Operators flip it on per
deployment, or per-user if a billing tier is built around it.

---

## 6. Open questions for product owner

Before code is written, the user must answer:

**Q1.** Are we willing to assume GDPR data-processor responsibilities
(DPA, sub-processor list, DSAR endpoint, privacy policy update)?

**Q2.** What's the budget? At 1M emails/month volume:
   - Worker: ~$10/month
   - Cloudflare KV: ~$5/month
   - Compliance lift: 2–3 weeks of legal/eng (~$15K one-time)
   - Ongoing: ~$200/month support burden

**Q3.** Is this an extension feature (free for all users) or a paid tier?
   - Free: simpler, but we eat the costs.
   - Paid: requires billing infra (Stripe? Lemon Squeezy?). New surface.

**Q4.** Are we OK with the marketing claim "MX-validated emails" knowing
that:
   - It does not catch catch-all domains
   - It does not catch typo'd-but-syntactically-valid addresses
   - It does not catch greylisted or tarpit-protected mailboxes
   The number of *additional* invalid emails caught is bounded — maybe
   5–10% over the current TLD+disposable check. Is the marketing lift
   worth the operational complexity?

If any of Q1-Q4 is a "no" or "unsure," the recommendation is to **buy
this feature instead of build it**: Hunter.io / NeverBounce / ZeroBounce
all have JS SDKs we could integrate with at 1/10th the operational cost
and zero compliance lift on our side.

---

## 7. Recommendation (engineer's, not decision-maker's)

**Don't build this in-house unless we have committed product investment
in the email-quality space.** The engineering is small; the GDPR &
operational cost is not. If the user is unsure about Q1-Q4, the
correct path is to:

1. Add a **strategy hook** in `lib/EmailValidator.js` so a future
   provider (in-house or third-party) can be swapped in.
2. Document the hook (this doc).
3. Defer the build until we have a customer asking for it AND
   willingness to pay (paid tier).

This treats MX validation as a build-vs-buy decision rather than a
"we obviously need this" engineering task.

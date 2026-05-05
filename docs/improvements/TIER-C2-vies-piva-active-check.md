# TIER C-2 — VIES Partita IVA active-check (registry verification)

**Tier**: C (decision-gated) · **Status**: design only — DO NOT BUILD without sign-off

---

## TL;DR

R15 (TIER A, shipped) validates the **checksum** of a Partita IVA — the
math is correct. It does NOT verify the PIVA is **currently active** at
the Italian Tax Agency / EU VIES registry. Adding "is-it-real" requires
calling the EU VIES SOAP service, which has a draconian rate limit
(~1–3 req/sec) and inconsistent uptime. This doc designs a
build-once-cache-forever Worker that wraps VIES, and lays out the four
decision points before code is written.

---

## 1. What VIES is and why we'd want it

The **VAT Information Exchange System** (`https://ec.europa.eu/taxation_customs/vies/`)
is the EU's free public service to verify a VAT number is registered
and active in any member state. Verification depth:

- ✅ Format check (we already do this — R15)
- ✅ **Registered** at the issuing authority
- ✅ **Active** as of the lookup time
- ✅ Returns the registered company name + address

The "active" + name+address fields are *what makes this valuable*: an
algorithmically-valid PIVA can still be **cessata** (deregistered) for
years. Customers buying "validated leads" want active companies, not
historical artifacts.

For Italian B2B specifically, this would catch ~5–15% of leads that
look correct but aren't worth pursuing.

---

## 2. Why this is a TIER C decision

The build is moderately small (~150 lines worker + ~30 lines client).
The hard parts are:

1. **Rate limit**: 1–3 req/sec from a single IP. We need aggressive
   caching and request coalescing.
2. **Reliability**: VIES has historically had outages of hours. The
   official ones; unofficial maintenance windows during EU business
   hours are also common. We must degrade gracefully.
3. **Compliance scope**: VIES lookups return *company name + registered
   address*. That's PII (technically corporate data, but in Italy SOLE
   PROPRIETORS' PIVA = personal CF). GDPR scrutiny applies.
4. **The ToU** of VIES forbids "mass-lookup" use; high volume risks
   IP block by EU Commission. Their definition of mass is fuzzy.

---

## 3. Architecture (if we build it)

```
┌─────────────────┐  POST /vies   ┌────────────────────┐  SOAP    ┌─────┐
│ Ghost Map Pro   │ ───────────▶  │ Cloudflare Worker  │ ───────▶ │VIES │
│                 │ ◀───────────  │  – cache 30d       │          └─────┘
└─────────────────┘                │  – throttle 2/sec │
                                  │  – batch coalesce  │
                                  └────────────────────┘
                                             │
                                             ▼
                                  ┌────────────────────┐
                                  │ Cloudflare KV      │
                                  │  cache:piva→{      │
                                  │    valid, name,    │
                                  │    address, asOf}  │
                                  └────────────────────┘
```

### Throttling design

VIES's per-IP rate limit is the critical constraint. Our worker:

1. Maintains a **token bucket** (2 tokens/sec, burst 5) keyed on
   *Cloudflare colo* (each Worker isolate handles its own bucket).
2. Coalesces **identical PIVA requests** within a 1-second window so
   spikes don't multiply lookups.
3. Returns 503 with `Retry-After: <seconds>` when the bucket is empty,
   so the extension can back off.

### Cache TTL

PIVA registration changes are rare. **30-day cache** is reasonable; we
miss recent cessations, but the false-positive rate is low and the
quota savings are huge. KV entries: ~200 bytes per PIVA → 1M PIVAs ≈
200MB ≈ $0.50/month KV cost.

### Failure modes

- **VIES timeout**: return `{ active: null, reason: 'timeout' }`. Client
  treats null as "unknown, do not block".
- **VIES says invalid**: return `{ active: false, reason: 'not_registered' }`.
- **Worker quota exceeded**: extension falls back to R15 syntax-only.

---

## 4. Failure modes (steel-manned)

### F1: VIES "valid: false" doesn't always mean what you think

A "false" from VIES can mean:
- The PIVA was never issued
- The PIVA is currently cessata
- The Italian member-state system was DOWN at lookup time (returns
  `MS_UNAVAILABLE`)
- The request was malformed
- VIES is under maintenance

The SOAP response distinguishes these cases via the `requestId` and
`memberStateCode` fields. **The Worker MUST surface the SOAP fault code
to the client**, not collapse everything to `valid: false`.

### F2: VIES is down 5–10% of business hours

Empirically. We need health-check telemetry on the Worker side
(`getCachedAt` per response so the client can tell stale-cache from
fresh).

### F3: We get IP-blocked by the EU Commission for "mass lookup"

The Commission has historically blocked IPs they consider abusive
(definition: undocumented but probably >10K req/day from one IP).
Mitigation: aggressive cache + use a dedicated Worker subdomain so
that even if it's blocked, the rest of our infrastructure stays clean.

### F4: GDPR — the lookup result includes name + address

VIES responses include the registered company name + registered
business address. We must NOT log these on the worker side; only
return them to the originating client. This is the strict reading.

The looser reading: "registered company name + address is public B2B
data, equivalent to a Camera di Commercio search." In Italy this is
generally accepted, but the *purpose* of our processing matters: if
we're enriching B2B leads, that's legitimate interest under GDPR
recital 47. Document this in our DPIA.

### F5: A PIVA was active at lookup but is cessata now

30-day cache means we'll be wrong for up to 30 days after cessation.
For lead-quality purposes this is acceptable; for legal/financial
contexts it isn't. Document the limitation prominently in any UI
exposure.

### F6: SOAP envelope changes silently

VIES has historically updated their SOAP schema without versioning.
Our parser must be tolerant of new optional fields. **No XML schema
validation**; just regex-extract `<valid>true</valid>`,
`<name>...</name>`, `<address>...</address>` from the response.

---

## 5. Concrete implementation sketch (if approved)

### Worker (`workers/vies-piva/index.ts`)

```ts
const VIES_ENDPOINT = 'https://ec.europa.eu/taxation_customs/vies/services/checkVatService';
const SOAP_TEMPLATE = (cc: string, vat: string) => `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"
                  xmlns:urn="urn:ec.europa.eu:taxud:vies:services:checkVat:types">
   <soapenv:Header/>
   <soapenv:Body>
      <urn:checkVat>
         <urn:countryCode>${cc}</urn:countryCode>
         <urn:vatNumber>${vat}</urn:vatNumber>
      </urn:checkVat>
   </soapenv:Body>
</soapenv:Envelope>`;

export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return new Response('POST only', { status: 405 });
    const { piva } = await req.json();
    if (!piva || !/^\d{11}$/.test(piva)) {
      return Response.json({ valid: false, reason: 'malformed' }, { status: 400 });
    }

    // 30-day cache
    const cacheKey = `vies:IT:${piva}`;
    const cached = await env.VIES_CACHE.get(cacheKey, 'json');
    if (cached) return Response.json({ ...cached, cached: true });

    // Token bucket
    if (!await acquireToken(env)) {
      return new Response(null, { status: 503, headers: { 'Retry-After': '2' }});
    }

    let result;
    try {
      const r = await fetch(VIES_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8' },
        body: SOAP_TEMPLATE('IT', piva),
        signal: AbortSignal.timeout(8000)
      });
      const xml = await r.text();
      // Tolerant regex parse — VIES adds optional fields without versioning
      const valid = /<valid>true<\/valid>/.test(xml);
      const name = (xml.match(/<name>([^<]*)<\/name>/) || [])[1] || null;
      const address = (xml.match(/<address>([^<]*)<\/address>/) || [])[1] || null;
      result = { piva, valid, name, address, asOf: new Date().toISOString() };
    } catch (e) {
      return Response.json({ piva, valid: null, reason: 'lookup_failed' });
    }

    await env.VIES_CACHE.put(cacheKey, JSON.stringify(result), { expirationTtl: 30*24*60*60 });
    return Response.json(result);
  }
};

async function acquireToken(env): Promise<boolean> {
  // Token-bucket impl using KV with atomic compare-and-swap
  // Simplified: on per-Worker-instance bucket via Durable Object would be cleaner,
  // but a 2-token KV-backed bucket is sufficient given our volume estimate.
  const bucket = parseInt(await env.VIES_BUCKET.get('tokens') || '0', 10);
  if (bucket > 0) {
    await env.VIES_BUCKET.put('tokens', String(bucket - 1));
    return true;
  }
  return false;
}
// (Refill loop runs on a Cron Trigger every second.)
```

### Extension client (`lib/ViesValidator.js`)

```js
import { CONFIG } from './config.js';
const ENDPOINT = CONFIG.vies?.endpoint;

export async function validateActive(piva) {
  if (!ENDPOINT || !piva || !/^\d{11}$/.test(piva)) {
    return { valid: null };
  }
  try {
    const r = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ piva })
    });
    if (r.status === 503) {
      const retry = parseInt(r.headers.get('Retry-After') || '5', 10);
      return { valid: null, reason: 'rate_limited', retryAfter: retry };
    }
    return await r.json();
  } catch {
    return { valid: null, reason: 'service_unavailable' };
  }
}
```

`CONFIG.vies.endpoint` defaults to `null`. Operators flip it on.

---

## 6. Open questions for product owner

**Q1.** Are we willing to take on processor-of-PII status when the
VIES response includes registered company name + address? (Same
question as TIER C-1 but with sharper teeth — sole proprietors'
PIVAs map to natural persons.)

**Q2.** What's the acceptable false-negative rate from cache staleness?
A 30-day cache means up to 30 days of "this PIVA is active" reports
after a real-world cessation. For most marketing use this is fine; for
contract due-diligence use it isn't. Are users in the latter category?

**Q3.** Are we OK marketing this as "VIES-verified active PIVA" knowing
that VIES uptime is ~90–95%? The "valid: null, reason: 'lookup_failed'"
case will be 5–10% of requests. Will users tolerate uncertainty, or do
they expect 100% binary?

**Q4.** What's the fallback architecture if EU Commission blocks our
Worker IP? Options:
- Multiple Worker subdomains, rotate on block (catfight with EU)
- Buy a paid VIES proxy (Vatify, vatcheckapi.com — ~$50–200/month)
- Accept periodic outages

---

## 7. Recommendation (engineer's, not decision-maker's)

**Build the Worker, gate behind an opt-in feature flag, never
auto-enable.** VIES validation is high-value but operationally fragile.
Specifically:

1. Ship the Worker as a "if we have a customer asking" feature.
2. Land `lib/ViesValidator.js` with an internal flag default-off.
3. Surface in UI as "Verify business is active (slower, opt-in)" and
   let users self-trigger the check on saved leads, not auto on
   extraction.
4. Write the DPIA before turning it on for any deployment.

Like TIER C-1, this is a build-vs-buy decision: vatify.io and
vatcheckapi.com both wrap VIES with better SLAs. Building in-house is
defensible only if we're committed to a paid B2B tier where this is the
selling feature.

## 8. What this is NOT

- Not a replacement for R15 syntax validation. R15 stays in the data
  ingest path; VIES is enrichment after persistence.
- Not a fraud-detection layer. Active PIVA ≠ legitimate business.
- Not a real-time check. The 30-day cache means it's enrichment, not
  liveness.

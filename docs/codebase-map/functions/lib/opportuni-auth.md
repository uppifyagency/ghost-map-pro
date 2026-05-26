# lib/opportuni-auth.js (172 LOC)

> **Role:** Optional, opt-in "Opportuni" cloud-sync helper. Holds a user-pasted bearer token in `chrome.storage.local`, deidentifies a business record by stripping PII fields BEFORE building the network payload, extracts a stable Google Place ID from a Maps URL, builds the `/api/sync` POST body, and (optionally) POSTs it. De-identification is a HARD guarantee — when the consent toggle is "place metadata only", `email/emails/phone/social` are stripped on the client before the request leaves the machine.
> **Hotspot:** small file (172 LOC), but on the privacy-critical path. LIB-10 (place-id regex) prevents malformed CIDs from being upserted into the cloud DB.

## Module-level
### Imports (line 12)
- `CONFIG` from `./config.js` — reads `CONFIG.opportuni.{deidentify, enabled, endpoint, userToken}`.

### Constants
- **`STORAGE_KEY = 'opportuni_auth'`** (line 14) — chrome.storage.local key holding `{token, savedAt}`.

## Class or function-based?
**Function-based.** 5 exported free functions. No module-level mutable state (token lives in chrome.storage.local, not in module scope).

## Functions

#### `getOpportuniToken()` — line 20
- Exported, async, returns `Promise<string | null>`.
- **Side-effects:** reads `chrome.storage.local[STORAGE_KEY]`.
- **Test/Node fallback** (line 21): if `chrome === undefined` or no `chrome.storage.local`, returns `CONFIG.opportuni?.userToken ?? null`.
- Swallows storage read errors → returns `null`.

#### `setOpportuniToken(token)` — line 36
- Exported, async, returns `Promise<void>`.
- **Side-effects:** writes `{token, savedAt: Date.now()}` to chrome.storage.local under `STORAGE_KEY`.
- `token === null` → `chrome.storage.local.remove(STORAGE_KEY)` (sign-out path).
- **Test/Node fallback** (lines 37–40): mutates `CONFIG.opportuni.userToken` directly when chrome is unavailable.
- PoC implementation — production replaces this with a Clerk OAuth flow (header comment).

#### `deidentifyBusiness(business)` — line 55
- Exported, sync, returns a NEW shallow copy with PII keys deleted.
- **Deidentification rules:** drops keys listed in `CONFIG.opportuni?.deidentify ?? ['email', 'emails', 'phone', 'social']` (line 56).
- All other fields are preserved (title/name/category/address/location/rating/reviews/googleMapsUrl flow through).
- **Important:** uses `{ ...business }` shallow clone, then `delete out[k]` per key — original `business` object is untouched.

#### `extractPlaceId(url)` — line 70 — **LIB-10 fix anchor**
- Exported, sync, returns `string | null`.
- **Primary pattern (line 83):** `/!1s(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)/` — matches the Maps CID `0x<hex>:0x<hex>` form embedded in the `!1s` data param of Place URLs.
- **Fallback (lines 86–92):** `/\/maps\/place\/([^/?]+)/` then URI-decode (Maps uses `+` for spaces, not `%20`; line 89 converts `+ → space` before `decodeURIComponent`). On decode throw, returns the raw `m2[1]`.
- Returns `null` on neither match (or non-string input on line 71).

**LIB-10 FIX (2026-05-10, comment lines 72–82):** pre-fix the SECOND hex group was `[0-9a-fA-Fx]+` — the literal `x` was inside the character class. This accepted malformed CIDs like `0xdeadbeef:0xfooxbar` where the trailing part is not actual hex. Bad place_id keys flowed into the de-identified payload and into `opportuni-poc /api/sync`. The DB schema has `place_id TEXT PRIMARY KEY` so the insert SUCCEEDS, but the value can no longer be parsed back into the Maps CID format — breaks any reverse lookup. The fix is one character: remove the stray `x` from the second character class. Final correct pattern: `0x[0-9a-fA-F]+:0x[0-9a-fA-F]+`.

#### `buildSyncPayload({snapshotId, coverageComplete, businesses})` — line 103
- Exported, sync, returns `{snapshot_id, coverage_complete, businesses}` payload.
- For each input business: calls `deidentifyBusiness(b)` → maps to `{place_id, name, raw_category, address, location, rating, reviews, google_url}`.
- `place_id` resolves to `extractPlaceId(b.googleMapsUrl) || safe.googleMapsUrl` (falls back to the raw URL if no CID extracted).
- `.filter(b => b.place_id)` (line 116) — drops entries without ANY stable id (empty/null after fallback).
- `name` resolves from `safe.title || safe.name || null`.
- Booleans coerced: `coverage_complete: !!coverageComplete`.

#### `syncToOpportuni(params, options)` — line 137
- Exported, async, returns `Promise<object>`.
- **Short-circuits:**
  - `!CONFIG.opportuni.enabled` → `{skipped: true, reason: 'opportuni_disabled'}` (line 140).
  - No token → `{skipped: true, reason: 'not_authenticated'}` (line 144).
  - `payload.businesses.length === 0` → `{skipped: true, reason: 'empty_batch'}` (line 149).
- **fetcher injection:** `options.fetcher || fetch` — testable.
- **POST shape:**
  - URL: `CONFIG.opportuni.endpoint` (default `http://localhost:8787/api/sync`).
  - Method: `POST`.
  - Headers: `Content-Type: application/json`, `Authorization: Bearer <token>`.
  - Body: `JSON.stringify(buildSyncPayload(params))`.
- **Error handling:** `!resp.ok` throws `Error('Opportuni sync HTTP <status>: <first 200 chars of body>')` (lines 166–169). Caller decides retry policy.
- Success path returns `resp.json()`.

## SW eviction
SAFE. No module-scope state. Token lives in `chrome.storage.local` (persisted across eviction). `CONFIG.opportuni.userToken` is only used in the Node/test fallback.

## Caveats / observations
- **HTTP endpoint default** (`http://localhost:8787/api/sync`, config.js:423): plaintext loopback for PoC dev. Production must override to HTTPS. This module does NOT enforce HTTPS at runtime (`syncToOpportuni` will happily POST to `http://`).
- The "Bearer" header includes the raw user-pasted token (PoC). No HMAC/signature.
- `deidentifyBusiness` is shallow — if `business.contactDetails = {email: 'x'}`, the nested email would NOT be stripped. Current callers don't use nested PII, but a future field extension would need to extend `deidentify`.

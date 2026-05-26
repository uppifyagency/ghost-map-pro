# lib/ExportAPI.js (1482 LOC)

> **Role:** IO6 framework — unified, programmatic, authenticated read/export/webhook layer over the IndexedDB business store. Owns API key lifecycle (generate / get / validate / regenerate), query+filter+sort+paginate pipeline, format exporters (JSON / CSV / Markdown), and the webhook subsystem (register / unregister / list / trigger with HMAC-SHA256 signing). Exposes a single `handleApiMessage(message, sender)` router consumed by `chrome.runtime.onMessage` in the SW.
> **Hotspot:** largest external attack surface in the codebase (an attacker holding the API key reaches DB read + outbound HTTPS POST). Defended by: LIB-3 constant-time API-key compare, LIB-2 SSRF defense, LIB-4 webhook-mutation mutex, M6-SEC1 CSV-injection escaping (delegated to `utils.escapeCsv`).

## Module-level
### Imports (lines 17–20)
- `getBusinesses, getStats, getBusiness as getBusinessFromDB` from `./db.js` — DB facade.
- `logger, escapeCsv` from `./utils.js` — CSV escaping is delegated upstream (M6-SEC1).
- `CONFIG` from `./config.js` — used only for `CONFIG.version` and `CONFIG.db.version` in `getVersionInfo`.
- `Mutex` from `./mutex.js` — guards webhook read-modify-write (LIB-4).

### Constants
- **`API_VERSION = '1.0.0'`** (line 30, exported).
- **`PAGINATION_DEFAULTS`** (lines 36–40): `{ limit: 100, maxLimit: 1000, offset: 0 }`. `limit` is hard-clamped to `maxLimit` in `normalizeQueryParams`.
- **`API_MESSAGE_TYPES`** (lines 46–65, exported): 11 dispatcher actions (see below).
- **`API_ERRORS`** (lines 71–79, exported): seven error envelopes E001–E099.
- **`API_KEY_STORAGE = 'ghost_map_api_key'`** (line 89) — chrome.storage.local key.
- **`WEBHOOK_STORAGE_KEY = 'ghost_map_webhooks'`** (line 839).
- **`MAX_WEBHOOKS = 10`** (line 874) — per-user (per-extension-instance) cap.
- **`WEBHOOK_TIMEOUT = 10000`** (line 880) — 10s fetch timeout per webhook delivery.
- **`WEBHOOK_EVENTS`** (lines 861–868, exported): `business.added / business.updated / email.scraped / export.completed / scraping.started / scraping.completed`.
- **`_webhookMutex = new Mutex()`** (line 855) — module-level singleton; LIB-4.

### 11 dispatcher actions (`API_MESSAGE_TYPES`)
1. `api_get_businesses` — `queryBusinesses` (protected).
2. `api_get_business` — `getBusiness` by `googleMapsUrl` (protected).
3. `api_get_stats` — `getStatistics` (protected).
4. `api_export_json` — `exportAsJSON` (protected).
5. `api_export_csv` — `exportAsCSV` (protected).
6. `api_export_markdown` — `exportAsMarkdown` (protected).
7. `api_register_webhook` — `registerWebhook` (NOT in `protectedActions` list at lines 1365–1372 — unauthenticated! See "Security caveats" below).
8. `api_unregister_webhook` — `unregisterWebhook` (unauthenticated).
9. `api_list_webhooks` — `listWebhooks` (unauthenticated).
10. `api_get_version` — `getVersionInfo` (unauthenticated).
11. `api_health_check` — `healthCheck` (unauthenticated).

The `protectedActions` array at lines 1365–1372 lists only the six data/export actions. Webhook actions are dispatched without `validateApiKey`. This is structural, not a bug per se (chrome.runtime messages are origin-controlled by `externally_connectable`), but worth flagging — anyone who can `sendMessage` to the extension can register a webhook URL without producing the API key.

## Class or function-based?
**Function-based.** Free functions, no class. A `const ExportAPI = { ... }` namespace object at lines 1433–1478 re-aggregates 24 named exports for callers that prefer dot-notation; `export default ExportAPI` at line 1480. The webhook subsystem keeps a single module-level `_webhookMutex` instance (line 855).

## Functions / methods

### API key management

#### `generateApiKey()` — line 96
- Exported, sync, no params, returns `string`.
- **Side-effects:** none (pure crypto.getRandomValues).
- Generates **16 bytes via `crypto.getRandomValues(new Uint8Array(16))`** → 32-char lowercase hex. Length-invariant for all keys; assumed by `constantTimeEqual`.

#### `getOrCreateApiKey()` — line 106
- Exported, async, returns `Promise<string>`.
- **Side-effects:** reads `chrome.storage.local[API_KEY_STORAGE]`; on miss, generates + persists.
- Logs `[ExportAPI] Generated new API key` (info) on first run.

#### `validateApiKey(providedKey)` — line 131
- Exported, async, returns `Promise<boolean>`.
- Fast-reject on `!providedKey || typeof providedKey !== 'string'` (line 132).
- Loads stored key from chrome.storage.local; on missing or non-string stored value → `false`.
- **LIB-3 (2026-05-11):** delegates to `constantTimeEqual` (lines 167–174). Pre-fix used `===` which short-circuits on first diverging char. Block comment (lines 142–150) documents the threat as theoretical (chrome.runtime.sendMessage variance dwarfs the ns-per-char compare leak) but the constant-time compare is industry standard, ~32 cycles, and length is invariant for the fixed 32-char hex format.

#### `constantTimeEqual(a, b)` — line 167
- Private, sync, returns `boolean`.
- Length-mismatch fast-fail (length is non-secret for fixed-format keys).
- XOR-accumulator scans full string; runtime depends only on `a.length`, not on first divergence position. Returns `diff === 0`.

#### `regenerateApiKey()` — line 180
- Exported, async, returns `Promise<string>`.
- **Side-effects:** writes new key to chrome.storage.local. Old key immediately invalid (no grace window).

### Query / filter / sort / paginate

#### `normalizeQueryParams(params)` — line 196
- Exported, sync, returns normalized `{ limit, offset, filters, sort }`.
- **Pagination defaults:** `limit=100`, `offset=0`, hard cap `maxLimit=1000` (line 208).
- **Filter passthroughs** (parsed from params): `hasEmail`, `hasPhone`, `hasWebsite` (boolean coerce), `category` (string, trimmed), `emailScraped` (boolean), `since`/`until` (Date.parse → ms).
- **Sort:** field whitelist `['timestamp', 'title', 'category', 'scrapedAt']` (line 249); order whitelist `['asc', 'desc']`. Defaults to `timestamp desc`.

#### `applyFilters(businesses, filters)` — line 267
- Exported, sync, returns filtered `Array`. Pure function; uses `Array.prototype.filter`.
- Case-insensitive substring match for `category`.
- `hasEmail/Phone/Website` discriminate on both presence AND non-empty-trim.
- Date range uses `business.timestamp || business.scrapedAt || 0`.

#### `applySorting(businesses, sort)` — line 330
- Exported, sync, returns sorted `Array` (clone via `[...businesses].sort`).
- Numeric path for `typeof === 'number'` pairs; otherwise `String(...).localeCompare`.

#### `applyPagination(businesses, limit, offset)` — line 357
- Exported, sync, returns `{ data, pagination: {total, limit, offset, count, hasMore, nextOffset} }`.

#### `queryBusinesses(params)` — line 404
- Exported, async, returns API response envelope.
- Calls `getBusinesses()` (full table scan), then filter → sort → paginate.
- Adds `meta.executionTimeMs` (via `performance.now`).
- Logs `[ExportAPI] Query completed: count/total in Xms` (debug).
- Error path returns `API_ERRORS.DATABASE_ERROR` envelope (does not throw).

#### `getBusiness(googleMapsUrl)` — line 453
- Exported, async. Validates non-empty string (returns `INVALID_PARAMS` otherwise).
- Delegates to `getBusinessFromDB`; returns `NOT_FOUND` when null.

#### `getStatistics()` — line 493
- Exported, async. Wraps `getStats()` with API envelope. Annotates `webhooksEnabled: false` (line 506) — left over from Step 2 of the rollout; webhooks ARE actually enabled at Step 3 (the boot log at line 1482 says so). Cosmetic inconsistency only — actual webhook code is active.

### Export formats

#### `escapeCsvValue(value)` — line 537
- Private, sync. **M6-SEC1:** delegates to `escapeCsv` (`utils.js`). Pre-fix had a local implementation lacking formula-injection prevention; now centralized.

#### `cleanEmails(rawEmails)` — line 546
- Private, sync, returns comma-joined string of cleaned emails.
- **Blocked patterns** (lines 549–554): `sentry.io, wixpress.com, sentry.wixpress, mailchimp.com, sendgrid.net, example.com, test.com, temp.com, placeholder.com, noreply, no-reply, donotreply`.
- Heuristics: skip blocked domain/local-part substring, skip UUID-like local parts (length ≥ 20, all hex), skip local part < 2 chars, skip if no `@` or missing local/domain.

#### `exportAsCSV(params)` — line 588
- Exported, async. Internally raises limit to 10000 (line 593) — bypasses the 1000 cap for export operations.
- **CSV headers (13 cols, line 614):** Title, Category, Phone, Website, Email, Status, Partita IVA, Codice Fiscale, Rating, Reviews, Address, Google Maps URL, Scraped At.
- **CSV escape rules (M6-SEC1, in `utils.escapeCsv`):** every cell wrapped by `escapeCsvValue`. Dangerous prefixes neutralized by single-quote prefix: `=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, `|`, `%`, `!`, `^`. DDE patterns rejected: `^cmd|`, `^powershell|`, `^MSEXCEL|`, `^+ cmd`, `^= cmd`. Null bytes (`\0`) stripped. Cells with `,` `"` `\n` `\r` wrapped in double-quotes with internal `"` doubled.
- **Filename:** `ghost_map_export_${Date.now()}.csv`.

#### `exportAsMarkdown(params)` — line 674
- Exported, async. Two modes via `params.emailsOnly`:
  - **emailsOnly=true** (lines 700–725): dedupe via `Set`, sort alphabetically, render as `# Email Export\n\n**Total:** N unique emails\n\n<email1>\n<email2>...`. Filename `ghost_map_emails_${ts}.md`.
  - **table mode** (lines 727–749): `| Title | Category | Email | Website | Phone |`. Pipes in title/category replaced with `/` to avoid breaking the table. Filename `ghost_map_export_${ts}.md`.

#### `exportAsJSON(params)` — line 786
- Exported, async. Wraps `queryBusinesses({limit: 10000})`, runs `cleanEmails` on each row, returns `JSON.stringify({exportedAt, count, businesses}, null, 2)`. Filename `ghost_map_export_${ts}.json`.

### Webhook infrastructure

#### `getWebhooks()` — line 886
- Exported, async, returns `Promise<Array>`. Reads `chrome.storage.local[WEBHOOK_STORAGE_KEY]`. On read error returns `[]`.

#### `saveWebhooks(webhooks)` — line 901
- Private, async. Writes array to chrome.storage.local. No mutex inside — must be called from inside `_webhookMutex.runExclusive` (which `registerWebhook`/`unregisterWebhook` enforce; `triggerWebhooks` deliberately does NOT lock — see "LIB-4 caveat" below).

#### `generateWebhookId()` — line 909
- Private, sync. 4 bytes from `crypto.getRandomValues` → 8-char hex. Used for both the webhook id AND the `X-GhostMap-Delivery` header (per-delivery unique).

#### `isPrivateOrSpecialAddr(hostname)` — line 935 — **LIB-2 SSRF defense**
- Private, sync, returns `true` when hostname must be rejected.
- **Strips IPv6 brackets** (line 938), lowercases.
- **Rejects (LIB-2 list):**
  - Literal `localhost` (line 941).
  - **IPv4** (lines 944–957): malformed octets > 255; `127.0.0.0/8` (loopback); `10.0.0.0/8`, `192.168.0.0/16`, `172.16.0.0/12` (RFC 1918); `169.254.0.0/16` (link-local + AWS metadata at 169.254.169.254); `0.0.0.0/8`; `100.64.0.0/10` (CGNAT); `224+` (multicast/reserved).
  - **IPv6** (lines 960–966): `::1` (loopback); `::` / `0::` (unspecified); `fe80::/10` link-local (regex `^fe[89ab][0-9a-f]?:`); `fc00::/7` ULA (regex `^f[cd][0-9a-f]{2}:`).
- **Known limitation (documented at lines 928–931):** DNS rebinding is NOT defended — a hostname that passes this check and later resolves to a private IP would slip through. A full fix requires pre-resolving and pinning the IP, out of scope for an extension.

#### `isValidWebhookUrl(url)` — line 976
- Private, sync. Composes the LIB-2 defense + protocol pin:
  - `parsed.protocol !== 'https:'` → reject.
  - `isPrivateOrSpecialAddr(hostname)` → reject.
  - `!hostname.includes('.')` → reject (single-label / intranet shorthand).
  - `hostname.includes('xn--')` → reject (IDN punycode homograph defense).
  - Any `new URL` throw → reject.

#### `registerWebhook(params)` — line 1004 — **LIB-4 mutex-protected**
- Exported, async. Whole body runs inside `_webhookMutex.runExclusive` (lines 1006, 1099).
- **Validations in order:** valid HTTPS+SSRF-safe URL → at-least-one event from `WEBHOOK_EVENTS` → invalid events flagged → `existingWebhooks.length < MAX_WEBHOOKS` (cap 10) → no duplicate URL.
- **Webhook record** (lines 1060–1071): `{ id, url, events, secret|null, name, createdAt, lastTriggered: null, successCount: 0, failureCount: 0, enabled: true }`.
- **LIB-4 (2026-05-10, comment lines 841–854):** pre-fix two concurrent register calls in the same tick would each `getWebhooks() → push → save`; the second writer's save overwrote the first writer's added webhook (last-writer-wins; webhook D silently lost while caller D got success). Wrapping the entire validate-read-modify-write in a mutex serializes correctly.

#### `unregisterWebhook(webhookId)` — line 1107
- Exported, async. Also runs under `_webhookMutex.runExclusive`. `findIndex → splice → save`. Returns `NOT_FOUND` envelope if id not in list.

#### `listWebhooks()` — line 1156
- Exported, async. NOT mutex-wrapped (read-only). Returns sanitized array excluding `secret` (line 1165 spread does NOT include `w.secret` — confirmed by enumeration of explicit fields).

#### `createWebhookSignature(payload, secret)` — line 1194
- Private, async, returns hex string.
- **HMAC-SHA256:** imports `secret` via `crypto.subtle.importKey(raw, ..., {name:'HMAC', hash:'SHA-256'}, false, ['sign'])`, then `crypto.subtle.sign('HMAC', key, encoder.encode(payload))`. Result rendered as lowercase hex.

#### `triggerWebhooks(event, data)` — line 1213
- Exported, async, returns `{triggered, success, failed, details}`.
- **Webhook contract / payload shape:**
  - Body (JSON): `{event, timestamp: ISO8601, apiVersion: '1.0.0', data}`.
  - Headers always set: `Content-Type: application/json`, `X-GhostMap-Event: <event>`, `X-GhostMap-Delivery: <8-char hex>`.
  - If `webhook.secret` present: `X-GhostMap-Signature: <hex hmac-sha256>` over the JSON body string.
- **Timeout:** `AbortController` with `setTimeout(10000ms)` (line 1247). OBS-1 (2026-05-17): the abort reason is an explicit `DOMException('webhook fetch timeout 10000ms host=<hostname>', 'AbortError')` (line 1248); the `err.name === 'AbortError'` check at line 1293 maps it to UI string `'Timeout'`; the webhook URL path/query is deliberately omitted from the reason (user-controlled, may contain secrets) — only hostname is included.
- **Parallel fan-out:** `Promise.allSettled` over all matching enabled webhooks.
- Updates `webhook.lastTriggered = Date.now()` + `successCount`/`failureCount` per delivery.
- **LIB-4 caveat (lines 850–854):** `triggerWebhooks` is INTENTIONALLY NOT wrapped in `_webhookMutex` — wrapping would serialize concurrent webhook deliveries, undesirable. The race is loss-of-telemetry-stats only (success/failure counts may drift on concurrent triggers), not security-critical. Left for follow-up scoped fix.

#### `healthCheck()` — line 1317 (sync), `getVersionInfo()` — line 1337 (sync).
- Cheap dispatch leaves; unauthenticated.

### Message handler

#### `handleApiMessage(message, sender)` — line 1361
- Exported, async. Central router for all 11 actions.
- **Authentication gate** (lines 1365–1383): protectedActions list (6 actions: get_businesses, get_business, get_stats, export_json, export_csv, export_markdown). For these, `validateApiKey` must return true; otherwise responds `UNAUTHORIZED` and logs `[ExportAPI] Unauthorized access attempt` (warn).
- **Switch** (lines 1386–1426): one case per action; default returns `INVALID_REQUEST` with `Unknown action: <action>`.

## Module boot
Line 1482: `logger.info('[ExportAPI] Module loaded - Step 3/3 Complete (Webhooks Enabled)')`. Confirms webhook subsystem is active despite the `webhooksEnabled: false` cosmetic flag in `getStatistics`.

## SW eviction
No persisted-state custom mirror in this module. API key and webhooks list live exclusively in `chrome.storage.local` (eviction-safe by definition). The `_webhookMutex` lives in module scope and resets on SW wake (acceptable — no in-flight critical section can survive eviction because all mutex-acquire callers are async chrome.runtime message handlers).

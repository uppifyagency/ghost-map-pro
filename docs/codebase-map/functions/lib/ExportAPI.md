# lib/ExportAPI.js (1482 LOC)

> **Role:** IO6 framework — unified, programmatic, authenticated read/export/webhook layer over the IndexedDB business store. Owns API key lifecycle (generate / get / validate / regenerate), query+filter+sort+paginate pipeline, format exporters (JSON / CSV / Markdown), and the webhook subsystem (register / unregister / list / trigger with HMAC-SHA256 signing). Exposes a single `handleApiMessage(message, sender)` router consumed by `chrome.runtime.onMessage` in the SW.
> **Hotspot:** largest external attack surface in the codebase (an attacker holding the API key reaches DB read + outbound HTTPS POST). Defended by: LIB-3 constant-time API-key compare, LIB-2 SSRF defense, LIB-4 webhook-mutation mutex, M6-SEC1 CSV-injection escaping (delegated to `utils.escapeCsv`).

## Module-level
### Imports (lines 17–35)
- `getBusinesses, getStats, getBusiness as getBusinessFromDB` from `./db.js` — DB facade.
- `logger` from `./utils.js` (S12 2026-08-18: `escapeCsv` no longer imported — the CSV path delegates wholesale, see below).
- `CONFIG` from `./config.js` — used only for `CONFIG.version` and `CONFIG.db.version` in `getVersionInfo`.
- `Mutex` from `./mutex.js` — guards webhook read-modify-write (LIB-4).
- `cleanEmailsForCsv, deriveScrapeStatus, escapeMarkdownCell` from `./exportSanitize.js` (BUG-5 #5.1 / C2-csv-cell E5) — SSOT email filter, honest status derivation, and Markdown cell escaping. Post-S12, used only by the JSON/Markdown paths.
- `generateCSV, selectExportRows` from `../background/data-exporter.js` (**S12 2026-08-18**) — the SINGLE CSV generator shared with the UI export. Deliberate, cycle-free lib → background import (data-exporter imports only lib/ modules). Replaced the local `formatPhoneForCsv`/`formatPartitaIvaForCsv` import from `./phone-normalizer.js` (E3) — those formatters now reach the API CSV through `generateCSV` itself.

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

_(S12 2026-08-18: the local `escapeCsvValue` wrapper and the divergent 13-column row builder are GONE — the CSV path delegates to `background/data-exporter.js`. The earlier local `cleanEmails` had already been removed by BUG-5 #5.1 in favor of `exportSanitize.cleanEmailsForCsv`.)_

#### `exportAsCSV(params)` — **S12 (2026-08-18): delegates to the UI CSV generator**
- Exported, async. Query features stay API-only: `queryBusinesses` applies filters/sort first, with the Forensic-#4 `maxLimit: Number.MAX_SAFE_INTEGER` override (full filtered set unless the caller passed an explicit limit).
- **Single CSV truth:** `data = '﻿' + generateCSV(filteredBusinesses)` — same 57 columns, same out-of-radius discard (`selectExportRows` inside `generateCSV`), same BUG-5 email/status sanitization, same F8-b/BR-1/M6-SEC1 escaping and E3 Excel formatters as the UI export. The BOM is the same byte the UI download prepends (ui/sidepanel.js `downloadFile`, EXP-03; its `startsWith` guard prevents double-prepending).
- **BREAKING CHANGE for `api_export_csv` consumers:** 13 → 57 columns, `'Status'` → `'Scrape Status'`, provably out-of-radius rows discarded, BOM prefix. Compat assessed low: no `externally_connectable`/`onMessageExternal` surface; endpoint reachable only from extension pages/console with the API key; 2026-05-07 dead-code census found no consumers.
- **Honest count (BUG-6 semantics):** `count` = POST-filter emitted rows via `selectExportRows`; additive `discarded` field reports the out-of-radius drop count.
- **Filename:** `ghost_map_export_${Date.now()}.csv`.
- Tests: `tests/run-s12-export-api-csv-parity-node.mjs` (byte-parity with `exportData().csv`, BOM, 57 cols, radius discard, filters preserved, JSON/MD invariance); `tests/run-export-api-cell-safety-e1-e3-e5-node.mjs` (delegation pin + delegated-generator cell safety).

#### `exportAsMarkdown(params)` — line 674
- Exported, async. Two modes via `params.emailsOnly`:
  - **emailsOnly=true** (lines 700–725): dedupe via `Set`, sort alphabetically, render as `# Email Export\n\n**Total:** N unique emails\n\n<email1>\n<email2>...`. Filename `ghost_map_emails_${ts}.md`.
  - **table mode** (lines 727–749): `| Title | Category | Email | Website | Phone |`. Pipes in title/category replaced with `/` to avoid breaking the table. Filename `ghost_map_export_${ts}.md`.

#### `exportAsJSON(params)` — line 786
- Exported, async. Wraps `queryBusinesses({limit: 10000})`, runs `cleanEmails` on each row, returns `JSON.stringify({exportedAt, count, businesses}, null, 2)`. Filename `ghost_map_export_${ts}.json`.
- **E4 (ATP 2026-07-17):** each record now carries `scrapeStatus: deriveScrapeStatus(b, cleanedEmail)` (same SSOT as the CSV) — `emailScraped:true` + empty email was ambiguous; the derived status makes each JSON record self-describing.
- **X3 (ATP 2026-07-17):** the `{...b}` spread is FULL-FIDELITY by design (keeps DB-side lead attributes like `reviewCount`/`hoursRaw` the curated CSV omits) — reconciled per the tracker note ("outside the CSV UI; present in JSON"), documented as intentional rather than a leak. Test: `tests/run-atp-low-lc3-x3-x4-e4-e6-node.mjs`.

### Webhook infrastructure

#### `getWebhooks()` — line 886
- Exported, async, returns `Promise<Array>`. Reads `chrome.storage.local[WEBHOOK_STORAGE_KEY]`. On read error returns `[]`.

#### `saveWebhooks(webhooks)` — line 901
- Private, async. Writes array to chrome.storage.local. No mutex inside — must be called from inside `_webhookMutex.runExclusive` (which `registerWebhook`/`unregisterWebhook` enforce; `triggerWebhooks` deliberately does NOT lock — see "LIB-4 caveat" below).

#### `generateWebhookId()` — line 909
- Private, sync. 4 bytes from `crypto.getRandomValues` → 8-char hex. Used for both the webhook id AND the `X-GhostMap-Delivery` header (per-delivery unique).

#### `isPrivateOrSpecialAddr(hostname)` — line 935 — **LIB-2 SSRF defense + BUG-1 IPv6 hardening (CRITICAL CWE-918)**

> **⚠️ Before modifying this function — read `docs/security-audit.md` Appendix A (DEBT-4 procedural gate).** The RFC enumeration checklist there codifies the discipline that catches gaps like the original BUG-1 (4 RFC categories → 28 attack vectors enumerated). Any new prefix needs a reproducer test + happy-path control + RFC citation; any removal needs an explicit threat model in the commit body.

- Private, sync, returns `true` when hostname must be rejected.
- **BUG-1 fix (PR #73, commit `c34c93c`, 2026-05-27):** rewritten from string-prefix blocklist to **parser+bitmask flow** (Option B of RCA). String-match was structurally incomplete for IPv6 (multiple equivalent representations: compressed, expanded, mixed v4/v6, dotted-quad embedded). New flow:
  1. Strip IPv6 brackets, lowercase.
  2. Literal `localhost` → reject.
  3. IPv4 dotted-quad regex → delegate to extracted `isBannedIPv4(a,b,c,d)` helper.
  4. IPv6 (colon-bearing) → `parseIPv6ToGroups(h)` → if null (malformed) → reject (**fail-closed**); else `isBannedIPv6(g)`.
- **NEW helpers (BUG-1):**
  - `parseIPv6ToGroups(h)` — normalizes any IPv6 form (compressed `::`, expanded `0:0:0:0:`, dotted-quad embedded `::ffff:127.0.0.1`) to `uint16[8]`. Returns `null` on invalid input (caller fail-closes).
  - `isBannedIPv6(g)` — bitmask matching for ALL banned ranges: `::1`, `::`, `fe80::/10`, `fc00::/7`, `ff00::/8` multicast, `::ffff:0:0/96` IPv4-mapped (recurses to `isBannedIPv4` — closes the LIB-2 bypass), `::/96` v4-compat (deprecated, reject defensively), `64:ff9b::/96` NAT64 (recurses), `64:ff9b:1::/48` NAT64 local-use (RFC 8215), `100::/64` discard-only (RFC 6666), `2001:db8::/32` documentation (RFC 3849). **NEW-1 post-audit extension (commit `bbc5eab`, 2026-05-27):** added `2002::/16` 6to4 (RFC 3056 — recurses to `isBannedIPv4` on embedded octets; closes a SECOND bypass to AWS metadata via `2002:a9fe:a9fe::1` analogous to `::ffff:` but different syntax), `2001::/32` Teredo (RFC 4380 — entire /32 blocked, embedded IPv4 is XOR-obfuscated), `fec0::/10` site-local deprecated (RFC 3879), `2001:2::/48` benchmarking (RFC 5180).
  - `isBannedIPv4(a,b,c,d)` — extracted DRY helper, same logic that was inline before (127/8, 10/8, 192.168/16, 172.16-31/12, 169.254/16, 0/8, 100.64-127/10, 224+).
- **Pre-fix bypass closed:** `https://[::ffff:127.0.0.1]/admin` was accepted (IPv4-mapped IPv6 bypassed the LIB-2 IPv4 list); now `parseIPv6ToGroups` decodes to `[0,0,0,0,0,0xffff,0x7f00,0x0001]`, `isBannedIPv6` recurses to `isBannedIPv4(127,0,0,1)` → rejected.
- **Known limitation (documented at lines 928–931):** DNS rebinding is NOT defended — a hostname that passes this check and later resolves to a private IP would slip through. A full fix requires pre-resolving and pinning the IP, out of scope for an extension.
- **Exported for testing (BUG-1):** `export { isPrivateOrSpecialAddr };` added near line 970 to enable `tests/run-export-api-ssrf-ipv6-node.mjs` direct testing of the guard.
- **Test coverage post-fix:** **43/43 + 19/19 GREEN** = 62 total assertions. 43 in `tests/run-export-api-ssrf-ipv6-node.mjs` (31 BUG-1 + 12 NEW-1) + 19 in `tests/run-export-api-webhook-revalidation-node.mjs` (NEW-2 two-layer defense). Pre-BUG-1 fix the guard had **zero unit tests** (Root Cause B of RCA).

#### `_filterValidWebhooks(webhooks)` — line 1182 (NEW-2, post-audit) — pure partition helper
- Private (exported as `_filterValidWebhooks_for_tests`). Takes an array of webhook records, returns `{valid: Array, removed: Array}` partitioned by current `isValidWebhookUrl`. No I/O, no logging — safe in hot path.
- Defensive: non-array input → `{valid: [], removed: []}`.

#### `cleanupInvalidWebhooks()` — line 1208 (NEW-2, post-audit) — Layer 1 retroactive cleanup
- Exported, async. Called once at SW init from `background/index.js:312` (initialize()).
- **Why needed:** webhooks registered under the pre-BUG-1 weaker `isPrivateOrSpecialAddr` (that accepted `::ffff:127.0.0.1`, NAT64, 6to4, Teredo, etc.) remain armed in `chrome.storage.local` across SW evictions and survive the fix deploy. Without this, the BUG-1 fix only protects NEW registrations.
- Reads webhooks → `_filterValidWebhooks` → if removed.length > 0, persists `valid` back via `saveWebhooks` and structured-logs each removal at WARN (`removed id=X host=Y (failed isValidWebhookUrl post-guard-update)`).
- Idempotent: second call after cleanup returns `{removed: 0, kept: N}`.
- Returns `{removed: number, kept: number}` for caller observability.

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

#### `triggerWebhooks(event, data)` — line 1471 (renumbered after NEW-2 insertion; was 1213)
- Exported, async, returns `{triggered, success, failed, details}`.
- **NEW-2 Layer 2 fire-time guard (line 1487, post-audit 2026-05-27):** before fetch, filters relevant webhooks through `_filterValidWebhooks` and skips any that no longer pass `isValidWebhookUrl`. Defense-in-depth complement to `cleanupInvalidWebhooks()` at SW init: handles the race window between cleanup tick and registerWebhook overlap, and webhooks that mutated post-registration. Hot path cost ~1µs per webhook × MAX_WEBHOOKS=10 = ~10µs worst case per event. Skipped webhooks logged at WARN with structured `host=` field.
- **Webhook contract / payload shape:**
  - Body (JSON): `{event, timestamp: ISO8601, apiVersion: '1.0.0', data}`.
  - Headers always set: `Content-Type: application/json`, `X-GhostMap-Event: <event>`, `X-GhostMap-Delivery: <8-char hex>`.
  - If `webhook.secret` present: `X-GhostMap-Signature: <hex hmac-sha256>` over the JSON body string.
- **Timeout:** `AbortController` with `setTimeout(10000ms)` (line 1247). OBS-1 (2026-05-17): the abort reason is an explicit `DOMException('webhook fetch timeout 10000ms host=<hostname>', 'AbortError')` (line 1248); the `err.name === 'AbortError'` check at line 1293 maps it to UI string `'Timeout'`; the webhook URL path/query is deliberately omitted from the reason (user-controlled, may contain secrets) — only hostname is included.
- **Parallel fan-out:** `Promise.allSettled` over all matching enabled webhooks.
- Updates `webhook.lastTriggered = Date.now()` + `successCount`/`failureCount` per delivery.
- **DEBT-5 structured per-delivery logging (PR #75, 2026-05-27):** three token-stable log lines complement the aggregate counters. Each delivery emits exactly one of:
  - **Success (HTTP 2xx)** → `logger.info('[ExportAPI] webhook delivered host=<hostname> event=<event> id=<id> status=<httpStatus> ms=<latency>')`
  - **HTTP failure (non-2xx)** → `logger.warn('[ExportAPI] webhook delivery FAILED host=<hostname> event=<event> id=<id> status=<httpStatus> ms=<latency>')`
  - **Network / abort / TLS error** → `logger.warn('[ExportAPI] webhook delivery ERROR host=<hostname> event=<event> id=<id> reason=<err.message or "Timeout"> ms=<latency>')`
  Privacy invariant (matches OBS-1 abort reason): **only hostname is emitted**, never path/query — user-controlled and may contain secrets. Field order is stable so log parsers can split on whitespace. Enables retroactive anomaly detection: a SOC dev can grep `host=` patterns to find malicious destinations that fired between attacker registration and `cleanupInvalidWebhooks()` running.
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

## Bug-Hunter supplementary pass (2026-05-27) — LIB-4

`triggerWebhooks` (L1473+) ora applica gli stat-update under
`_webhookMutex`. Pre-fix il commento a L849–854 documentava esplicitamente
il debt: "trigger-side race is loss-of-telemetry-stat only … left for a
follow-up scoped fix." Questo IS quel follow-up. Pattern:
- HTTP fetches restano paralleli via Promise.allSettled (no serializzazione
  della latency utente)
- Ogni callback aggrega deltas in `statDeltas: Map<id, {succ, fail, lastTriggered}>`
  invece di mutare direttamente il snapshot condiviso
- Post-batch: `_webhookMutex.runExclusive` apre la sezione critica, fa
  re-read del ledger, applica i deltas, salva. Atomico vs altre
  triggerWebhooks/register/unregister concorrenti.

Test: `tests/run-lib4-webhook-stats-race-node.mjs` (9/9). Test pre-esistenti
`run-export-api-webhook-host-structured-log-node.mjs` (23/23) e
`run-export-api-webhook-revalidation-node.mjs` (19/19) verdi.

Vedi `docs/codebase-map/FINDINGS.md` Appendix C.

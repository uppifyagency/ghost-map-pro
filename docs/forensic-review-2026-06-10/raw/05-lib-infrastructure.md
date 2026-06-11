# RAW AGENT REPORT — LIB INFRASTRUCTURE + DATA/EXPORT LAYER (agent 5/7, completed 2026-06-10)

> Forensic review subsystem report. Every claim grep/read-verified against current working tree (HEAD 5c59407, 2026-06-10). Items already closed in FINDINGS.md Appendix B/C/D are not re-proposed; where an Appendix item is *still open* it is said explicitly.

---

# FORENSIC REVIEW — LIB INFRASTRUCTURE + DATA/EXPORT LAYER
Ghost Map Pro (Chrome MV3). Paths relative to repo root.

---

## A. MACRO — how the subsystem hangs together

**Layering is clean: zero violations.** Grep of `lib/` for imports from `background/|ui/|content/|offscreen/` returns nothing (VERIFIED). Dependency direction is strictly `background → lib`, `content → lib`, `offscreen → lib(config only)`. The UI layer imports **no** lib module at all — `ui/dev-bootstrap.js:5` explicitly inlines devLogger logic instead of importing it (VERIFIED).

**Real lib-internal dependency graph (VERIFIED, all 32 import statements):**
```
config.js  ←  utils, db, EmailExtractor/Validator, ExportAPI, RobotsCompliance,
              SitemapDiscovery, opportuni-auth  (and circularly: utils→config, config→sanitize dynamic)
utils.js (logger)  ←  13 lib modules (AutoScaler, ExportAPI, db, infrastructure, mutex-clients,
              RequestContext, Statistics, SystemMonitor, TimerRegistry, urlNormalizer, …)
db.js  ←  ExportAPI (only lib-internal consumer)
urlNormalizer.js  ←  db.js (getCanonicalDbKey = SSOT for IDB keys)
mutex.js  ←  ExportAPI (lib-internal); jobQueue/email-scraper-v2/area-search (background)
sanitize.js  ←  partitaIva.js, config.js (dynamic import at config.js:446)
swState.js  ←  CircuitBreaker (lib-internal) + 5 background modules
```
Note the **soft cycle** `config.js ↔ utils.js ↔ sanitize.js`: `utils.js:12` imports CONFIG; `config.js:446` dynamically imports sanitize; sanitize imports nothing. Benign (dynamic import breaks the static cycle) but it means `loadConfig` mutates a live shared CONFIG object.

**Persistence stack (three tiers, by design):**
1. IndexedDB (`lib/db.js`) — business records, keyed by `getCanonicalDbKey` (urlNormalizer.js:219). DB name is `AppDataStore_<8-char id>` persisted in `chrome.storage.local.dbId` (db.js:383-398); `CONFIG.db.name` is a documented placeholder (config.js:50-57).
2. `chrome.storage.local` — webhooks (ExportAPI.js:839), API key (ExportAPI.js:89), opportuni token (opportuni-auth.js:14), SessionPool, dead-letter queue (saveDeadLetter).
3. `chrome.storage.session` via `swState.createSessionState` (swState.js:91) — eviction-safe run-state for 6 consumers (5 background + CircuitBreaker).

**DI:** `ServiceContainer` (lib/ServiceContainer.js:99 eager singleton `container`) is used as a **service locator**, not real DI — see B. **Monitoring:** Statistics/SystemMonitor/AutoScaler form a live triangle wired by `background/jobQueue.js:792-793` (`autoScaler.evaluate(getSystemMonitor().getStatus())`) and surfaced to the UI via `get_live_stats` / `get_autoscaler_stats` (background/index.js:961-978, consumed at ui/sidepanel.js:1340,1389). **Shutdown:** `lib/infrastructure.js:111 shutdownInfrastructure` has exactly one production caller (background/index.js:2823).

**Two parallel export pipelines (important for triage):** the user-facing CSV export is `background/data-exporter.js` (51 columns, action `export_data`, ui/sidepanel.js:1108). `lib/ExportAPI.js` is a *second, programmatic* surface reachable only through `api_*` messages with API-key auth (background/index.js:1230-1241). They share `escapeCsv` but duplicate email-cleaning logic (see D).

---

## B. MICRO — per-file responsibility, API, consumers

| File | Responsibility | Public API actually consumed | Status |
|---|---|---|---|
| **db.js** (1533) | IndexedDB singleton, migrations v1→v3, mutexed batch save, stats scan | `initDB/saveBusiness/getBusiness(es)/updateBusiness/getStats/clearAllBusinesses/deleteBusiness/getOld*Ids/getFailedBusinesses/getBusinessesForEmailScraping/getBusinessesWithoutWebsite` ← background/index.js:14-30, area-search, email-scraper-v2, website-extractor, data-exporter | LIVE, but `batchSave` + entire `BatchSaveMutex` are **production-dead** (D1) |
| **swState.js** (190) | `chrome.storage.session` wrapper + Node test mock | `createSessionState` ← 6 modules (VERIFIED grep) | LIVE, exemplary |
| **businessUpdates.js** (58) | PIVA-01 accumulative-enrichment patch builder | `buildBusinessUpdates` ← email-scraper-v2.js:1500,1933 | LIVE; one logic gap (D14) |
| **config.js** (476) | Env detection + frozen-by-convention CONFIG tree + (dead) loadConfig | `CONFIG` ← everywhere; `getElements` ← observer.js:926 | LIVE but ~4 dead subtrees + dead `loadConfig`/`getElement` (D6, D7) |
| **infrastructure.js** (199) | Ordered 5-phase shutdown + miswire telemetry | `shutdownInfrastructure` ← index.js:2823 only | LIVE, single-purpose. **Not** a grab-bag — 199 LOC, one export + one telemetry getter. The grab-bag in this layer is `utils.js`. |
| **mutex.js** (110) | Promise-queue mutex, optional timeout (MUTEX-01, 2026-06-10) | `Mutex` ← ExportAPI, jobQueue, email-scraper-v2, area-search; everyone uses `runExclusive` | LIVE; `acquire(timeoutMs)` has zero callers passing a timeout yet (dormant by design per mutex.js:22-29) |
| **TimerRegistry.js** (398) | Managed timers w/ auto-clear after 5 errors, leak detection | Only consumer: area-search.js:3458 calls `clearByOwner('area-search')` | **EFFECTIVELY DEAD**: no production code ever *creates* a timer through the registry (`managedSetTimeout/Interval`, `timerRegistry.setTimeout/Interval`: 0 hits — VERIFIED). `clearByOwner` always clears 0. 398 LOC of machinery guarding an empty Map. |
| **ServiceContainer.js** (100) | DI registry w/ factory + circular-dep detection | `container.register` ×8 (index.js:358-442, email-scraper-v2.js:71-77), `container.get/has` (email-scraper-v2.js:87-104,1068) | **HALF-VESTIGIAL**: used as a plain service-locator Map. `registerFactory` has **zero** production callers → factory path, circular-dep detection, and the FINDINGS §6.2 "single-flight async factory" concern are all moot/dead code. The SW-eviction comment (ServiceContainer.js:91-98) claims "instances re-resolve from factories on wake" — **inaccurate**: there are no factories; re-registration happens because `index.js initialize()` re-runs `register()` on wake. |
| **RequestContext.js** (574) | Crawlee-style request context + pool | **ZERO importers anywhere** (VERIFIED; email-scraper-v2.js:33 comment confirms imports removed in M3-MISS1) | **DEAD MODULE** — 574 LOC. Top removal candidate. |
| **devLogger.js** (169) | Dev-only log bridge to 127.0.0.1:9876 | `installDevLogger` ← index.js:118-120 gated on `CONFIG.isDevelopment` | LIVE (dev only). `devLog` export unused; its JSDoc (devLogger.js:102-103) claims utils.js uses it — **stale doc**, utils.js imports only config (VERIFIED). |
| **sanitize.js** (258) | XSS-strip, prototype-pollution-safe merges, P.IVA checksum | `sanitizeBusinessData` ← observer.js:21; `safeMerge`,`fillHolesMerge` ← index.js:101; `validatePartitaIva` ← partitaIva.js:25 | LIVE, well-factored |
| **utils.js** (754) | logger + 22 misc helpers | logger (everywhere), `sleep`, `randomDelay`, `serializeError`, `escapeCsv`, `debounce`, `isInViewport`, `isValidPhone`, `getDomain` | LIVE core, but **13 of 23 exports have zero production consumers** (D5). This is the grab-bag. |
| **urlNormalizer.js** (272) | SSOT for IDB canonical key | `getCanonicalDbKey` ← db.js:14, index.js:33; `normalizeGoogleMapsUrl` ← index.js:33 | LIVE, critical-path; excellent do-not-refactor warning at 241-253 |
| **Statistics.js** (1117) | Crawlee-style telemetry singleton | `getStatistics/resetStatistics/setSessionPoolForStats` ← index.js:79, email-scraper-v2, TabScraperFallback, area-search; `.getStats()` surfaced to UI | LIVE core; **~30% dead surface**: `recordWebsiteExtracted`, `recordSessionEvent`, `logRetryHistogram`, `logPercentiles`, `logDomainHealth`, `getDomainStats`, `getCrawleeStats`, `getDomainHealth`, `getUnhealthyDomains` (direct), `getSelectorDecayReport` (test-only — the R10 decay report is computed but no production reader): 0 production call sites each (VERIFIED loop-grep) |
| **SystemMonitor.js** (521) | 5s snapshots, normal/warning/critical state machine | `getSystemMonitor/initializeSystemMonitor/stopSystemMonitor` ← index.js:95,370,2446; `getStatus()` ← jobQueue.js:792 | LIVE telemetry (not dead) |
| **AutoScaler.js** (444) | Rolling-window concurrency scaler | `getAutoScaler` ← jobQueue.js:64, email-scraper-v2.js:61, index.js:96; `recordResult/evaluate/getConcurrency/setConcurrency` all live | LIVE; dead surface: `pause()/resume()` (LIB-6 fix made evaluate honor `_paused`, but **nobody calls pause()** — VERIFIED 0 callers), `hasCapacity`, `getAvailableSlots`, `getCurrentConcurrency` |
| **ExportAPI.js** (1827) | API-key CRUD, query/filter/sort/paginate, CSV/MD/JSON export, webhook CRUD+delivery, message router | `handleApiMessage`, `getOrCreateApiKey`, `regenerateApiKey`, `cleanupInvalidWebhooks` ← index.js:73,331,1241-1251 | LIVE router; **webhook delivery dead** (D2); export limit bug (C6) |
| **opportuni-auth.js** (171) | Token store, de-identification, sync POST | `syncToOpportuni` ← index.js:38,1271 | LIVE (feature default-off, config.js:421-429) |
| **lib/data/browser-versions.js** (43) | Fingerprint version table | ← FingerprintGenerator.js:22 | LIVE; `lastUpdated: '2026-05-03'` (line 19) is >30 days stale, within its own 120-day tolerance |

**Verdict on the three baseline questions:** ServiceContainer = working but degenerate service-locator; factory/DI half is vestigial. AutoScaler/SystemMonitor/Statistics = genuinely live (jobQueue feedback loop + UI panels), with a dead long-tail of reporting methods in Statistics. infrastructure.js = NOT a grab-bag; utils.js is.

---

## C. NANO — most complex/risky functions

1. **`Database._saveBusinessOnce` — lib/db.js:642-692 (51 LOC).** Risk: registers `request.onerror`, `transaction.oncomplete`, `transaction.onerror` but **no `transaction.onabort`**. Per IDB spec, commit-time failures (quota detected at flush, internal abort) fire `abort` without a preceding `error` on the transaction → the Promise **never settles** → `saveBusiness`'s retry loop (622-633) and the DLQ pipeline above it hang on an await forever. `_batchSaveInternal` *does* handle onabort (db.js:1419-1422) — the asymmetry is the tell. VERIFIED (code asymmetry); runtime trigger SUSPECTED.
2. **`Database._transaction` — lib/db.js:548-571 (24 LOC).** Same missing-`onabort` hazard for every get/put/delete/clear routed through it. VERIFIED asymmetry.
3. **`Database.getStats` — lib/db.js:1137-1283 (147 LOC, nesting depth 5).** Full-store cursor scan per call, then chains `_getStorageInfo().then()` *inside* the cursor-completion callback (1266-1274) — mixed callback/promise style; one thrown error in the `.then` would surface as unhandled rejection, not via `reject`. O(N) per `get_stats`; called from sidepanel refresh (ui/sidepanel.js:844) and storage modal. On a 10k-record DB this is a repeated 0.5-2s readonly lock. SUSPECTED perf, VERIFIED structure.
4. **`MIGRATIONS[3].up` — lib/db.js:271-307 (37 LOC).** Async cursor backfill inside `onupgradeneeded`. Correct, but `c.update()` failures are only logged via the cursor's own `onerror` (303-305) — an update-level error would abort the *whole* upgrade and brick init until reload; the comment doesn't say that. SUSPECTED edge.
5. **`BatchSaveMutex.acquire` — lib/db.js:99-134 (36 LOC).** Re-entrant while-loop + timeout queue surgery. Subtle: `release()` (140-151) sets `locked=false` *before* waking the waiter, so a fresh `acquire()` in the same tick can steal the lock; the woken waiter just re-queues (no bug, but defeats the "fairness" claim at line 62). Mostly academic since the only caller is dead `batchSave` (D1). VERIFIED.
6. **`exportAsCSV` — lib/ExportAPI.js:588-664 (77 LOC).** **Functional bug:** passes `limit: 10000` (line 593, comment "Higher limit for exports") into `queryBusinesses` → `normalizeQueryParams` clamps to `PAGINATION_DEFAULTS.maxLimit = 1000` (ExportAPI.js:38, 208) → **all API exports silently truncate at 1000 records** with `success:true`. Same for `exportAsMarkdown` (679) and `exportAsJSON` (790). VERIFIED logic, HIGH for any api_* consumer (the user-facing path uses data-exporter.js, unaffected).
7. **`triggerWebhooks` — lib/ExportAPI.js:1485-1656 (172 LOC, the file's most complex function).** Parallel fetch with AbortController timeout, fire-time SSRF re-filter, delta-map + post-batch mutex merge (LIB-4). Internally sound — but **zero production call sites** (VERIFIED: only the comment at index.js:328 mentions it). See D2.
8. **`queryBusinesses` — lib/ExportAPI.js:404-446 (43 LOC).** Loads the **entire** store via `getBusinesses()` (= `store.getAll()`, db.js:728-731) then filters/sorts/paginates in memory on every API call. SUSPECTED perf (acceptable at current scale, hostile at 50k+).
9. **`parseIPv6ToGroups` — lib/ExportAPI.js:990-1045 (56 LOC).** Hand-rolled IPv6 parser feeding the SSRF guard; fail-closed and heavily tested (BUG-1 sprint). Do not touch without `tests/run-export-api-ssrf-ipv6-node.mjs`.
10. **`handleApiMessage` — lib/ExportAPI.js:1706-1772 (67 LOC).** Auth boundary: `protectedActions` (1710-1717) covers only read/export. `API_REGISTER_WEBHOOK`/`UNREGISTER`/`LIST` bypass API-key validation — FINDINGS §2.6 / QW-15 **still open in current code** (VERIFIED). Mitigated today by (a) M2-SEC1 sender validation at index.js:766-771, (b) no `onMessageExternal`/`externally_connectable` (VERIFIED grep), (c) delivery never fires (D2). Latent, not exploitable now.
11. **`getCanonicalDbKey` — lib/urlNormalizer.js:219-265 (47 LOC).** Every saved record's primary key flows through this 3-step normalization whose canonical byte-shape depends on `URL.toString()` implicit re-serialization (240-258). Risk concentrated and well-documented; the lookahead-hardened CID regex (79-80) is the part most likely to silently mis-bucket on a Maps URL format change. VERIFIED critical-path.
12. **`Database.init` — lib/db.js:369-455 (87 LOC).** Promise-cached singleton init + migration-failure surfacing to `chrome.storage.session` (427-447). Correct caching (clears promise only on error, 416-417); complexity is in the error-surfacing side path. VERIFIED sound.
13. **`buildSyncPayload`/`extractPlaceId` — lib/opportuni-auth.js:70-123.** `extractPlaceId` duplicates the CID regex family from urlNormalizer (only the `!1s` form, not `?cid=`), so an already-canonicalized DB key (`?cid=0x..%3A0x..`) falls through to the place-name fallback → opportuni `place_id` differs depending on which URL shape reached it. SUSPECTED data-quality drift in the PoC sync.
14. **`Statistics.recordSelectorTelemetry` — lib/Statistics.js:324-374 (51 LOC).** Max-vs-sum delta accounting with regex signature parsing per entry; `deltaMode:false` used by the only caller (index.js:820), making the elaborate max-merge path effectively untraveled in production. VERIFIED.
15. **`saveBusiness` retry loop — lib/db.js:587-634 (48 LOC)** combined with the **legacy wrapper db.js:1447-1449**: wrapper signature is `saveBusiness(business)` — it **drops the `{retry:false}` options** that `background/index.js:880` passes for the dead-letter drain. The documented contract (db.js:618-619) is silently violated; each DLQ-drained record gets up to 3 attempts × backoff. `area-search.js:3096` uses `dbInstance.saveBusiness(b, {retry:false})` directly and is correct. **VERIFIED BUG (medium: budget/latency, not corruption).**

---

## D. ATOMIC

**Dead code / unused exports (all grep-VERIFIED, production scope = background+ui+content+offscreen+lib):**
1. `lib/db.js:1328-1424` `batchSave`/`_batchSaveInternal` + `BatchSaveMutex` (65-152) + export (1528-1530): callers only in `tests/{db.test.js,bugfix_test.js,security-tests.js}`. Production batching is per-record `saveBusiness` loops in `background/index.js:1619-1666 handleBusinessBatch`. The B8-1 `preventDefault` fix and B8-5 mutex tuning protect a path nobody runs.
2. `lib/ExportAPI.js:1485-1656` `triggerWebhooks` + `WEBHOOK_EVENTS` (861-868): zero call sites → webhooks can be registered/listed but **never fire**. ~600 LOC (HMAC signing 1466-1477, delivery, stats merge) is dead-on-arrival feature weight; the closing log "Step 3/3 Complete (Webhooks Enabled)" (1827) is misleading.
3. `lib/RequestContext.js` — whole module (574 LOC), zero importers.
4. `lib/TimerRegistry.js` — zero timer creations anywhere; single consumer clears an always-empty owner bucket (area-search.js:3458-3459). The H-002 "29 scattered setTimeout" problem it was built for was never migrated onto it.
5. `lib/utils.js` exports with 0 production references: `randomInt` (:162), `retry` (:209), `safeJsonParse` (:300), `normalizeUrl` (:318), `formatPhoneForDisplay` (:542), `deepClone` (:494), `isServiceWorker` (:506), `isContentScript` (:519), `generateId` (:631), `formatTimestamp` (:643), `percentage` (:655), `truncate` (:668), `waitForElement` (:702). (`randomGaussian` used only internally by `randomDelay`.) The default-export object (:729-754) re-exports all of them, masking deadness from naive grep.
6. `lib/config.js` dead subtrees (0 references outside config.js): `CONFIG.statistics` (:343-346 — index.js:364 hardcodes `logIntervalSecs: 120` instead of reading it), `CONFIG.sessionPool` (:333-340), `CONFIG.ui` (:278-282), `CONFIG.features` (:349-353).
7. **Broken feature:** `loadConfig()` (config.js:436-456) is **never invoked** anywhere, yet `ui/sidepanel.js:1503-1505` saves `userConfig.selectors` for it → **user selector overrides in the settings UI are silently ignored**. VERIFIED. Also `getElement` (config.js:459) unused (plural `getElements` is used at observer.js:926).
8. `lib/devLogger.js:107-109` `devLog` export: 0 callers; JSDoc claims utils.js mirrors through it — false (utils.js:12 imports only config).
9. `lib/Statistics.js` dead method tail (0 production calls each): `recordWebsiteExtracted` :427, `recordSessionEvent` :446, `logRetryHistogram` :495, `logPercentiles` :551, `logDomainHealth` :620, `getDomainStats` :757, `getCrawleeStats` :868, `getDomainHealth` :570, `getSelectorDecayReport` :384 (test-only).
10. `lib/db.js` dead instance methods: `getAllBusinessesPaginated` :786 (the CRIT-007 streaming generator — never adopted), `resetFailedForRetry` :1062 (index.js:888-905 re-implements it inline), `close` :1429 (test-only).
11. `lib/AutoScaler.js` dead surface: `pause` :292 / `resume` :300, `hasCapacity` :310, `getAvailableSlots` :319, `getCurrentConcurrency` :268.
12. `lib/swState.js:148 installMockChromeStorage` — test-only by design (documented), fine.

**Duplication:**
13. Email blocklists ×3: `lib/ExportAPI.js:549-554 blockedPatterns` vs `background/data-exporter.js:63 cleanEmailsForCsv` vs `CONFIG.extraction.email.blacklist` (config.js:135-158) — three divergent lists deciding "which emails reach an export". Same class as the closed offscreen/parser duplication (FINDINGS §2.8), still open for the export layer. Also trivial alias `escapeCsvValue` (ExportAPI.js:537-539).
14. **`buildBusinessUpdates` stale-error gap** (lib/businessUpdates.js:50-53): `scrapeError` is written only when this run found no email and **never cleared on success** — `{...business, ...updates}` (email-scraper-v2.js:1504,1938) preserves the stale error. Consequences: `getFailedBusinesses` (db.js:957-962) re-lists now-successful businesses for "Retry Failed", and `getStats.cloudflareBlocks` (db.js:1238-1240) counts stale blocks. Fix: emit `scrapeError: null` when `emailList.length > 0`. VERIFIED logic, LOW-MED.
15. ID generation ×4: `db.js:457 _generateRandomId` (Math.random), `utils.js:631 generateId` (Math.random, dead), `ExportAPI.js:96 generateApiKey` + `:909 generateWebhookId` (crypto). Only the crypto pair matters; consolidate or delete the rest.
16. CID-extraction regex duplicated: `urlNormalizer.js:79-80` (lookahead-hardened, both `!1s` and `cid=` forms) vs `opportuni-auth.js:83` (only `!1s`, no lookahead hardening — BUG-2's truncation fix was applied to urlNormalizer but the lookahead was **not** backported here; the stray-`x` LIB-10 fix was). SUSPECTED residual of BUG-2 class.
17. Mutex ×2: `lib/mutex.js` vs `db.js BatchSaveMutex`. FINDINGS §4.6 ruled "don't unify unless mutex.js gains timeout" — **MUTEX-01 (2026-06-10) added exactly that** (mutex.js:41-67), so the unification precondition is now met; and since `batchSave` is production-dead the whole BatchSaveMutex can go with it.
18. URL normalization ×3: `utils.normalizeUrl` :318 (dead), `urlNormalizer.normalizeWebsiteUrl` :126 (live SSOT), `RequestContext._normalizeUrl` :363 (dead module). Deleting dead copies resolves it.

**Magic numbers (selected, file:line):** db.js:99 `60000` mutex default; db.js:333 `MAX_SAVE_ATTEMPTS=3` + :628 `50*(2**n)` backoff (constants local, OK but not in CONFIG); ExportAPI.js:38 `maxLimit:1000` vs :593/:679/:790 `limit:10000` (the contradiction in C6); ExportAPI.js:874 `MAX_WEBHOOKS=10`, :880 `WEBHOOK_TIMEOUT=10000`; Statistics.js:902-903 `MAX_TRACKED_DOMAINS=500` / `30*60*1000` (intentional, documented SL-010); SystemMonitor.js:46-47 tab thresholds 75/150; rolling-window `100` (Statistics.js:268).

**Inconsistent error handling:** ExportAPI returns `{success:false,error:{code}}` envelopes (never throws to caller); db.js throws raw `DOMException`/Error; opportuni-auth mixes `{skipped:true}` returns with thrown HTTP errors (opportuni-auth.js:139-169); `getWebhooks` swallows storage errors → `[]` (ExportAPI.js:886-894) so a transient storage failure during `cleanupInvalidWebhooks` would be indistinguishable from "no webhooks" (benign only because the subsequent save is guarded by `removed.length>0`, ExportAPI.js:1227-1234). Logger throttling (utils.js:39-44) **silently drops** UI broadcasts above 10 info/s — drops, not queues (accepted B11-5 design; worth a doc note).

**Singleton inventory (mixed idioms, all SW-ephemeral-documented):** module-`let` lazies: Statistics.js:1088, SystemMonitor.js:485, AutoScaler.js:387+`_authoritativeConfig`:394, RequestContext.js:563 (dead); eager consts: db.js:1440 `dbInstance`, ServiceContainer.js:99 `container`, ExportAPI.js:855 `_webhookMutex`; class-static: TimerRegistry.js:39. Three different lazy-singleton idioms in one layer — cosmetic; a single `makeSingleton` helper would cut ~60 LOC.

**Async hazards in IndexedDB usage:** missing `onabort` (C1/C2); `getStats` promise-in-callback (C3); `updateBusiness` read-then-write without transaction (db.js:1090-1105: `getBusiness` then `saveBusiness` in two separate transactions — lost-update window if two scrapers update the same record concurrently; today serialized de-facto by job flow, SUSPECTED low); dual-signature `updateBusiness` (instance `(url, updates)` db.js:1090 vs module export `(business)` db.js:1479) — same name, different contracts, classic footgun (all production callers use the module form; instance form used only by dead `resetFailedForRetry`).

---

## E. REFACTORING — ranked

1. **Fix the ExportAPI export clamp (bug, 15 min).** Either raise `maxLimit` for export paths or bypass `normalizeQueryParams` pagination for `exportAs*` (ExportAPI.js:38,208,593,679,790) + regression test asserting >1000-record export. Do this before any decomposition.
2. **Fix the `saveBusiness` wrapper options drop (bug, 5 min).** `lib/db.js:1447-1449` → `export async function saveBusiness(business, options) { return dbInstance.saveBusiness(business, options); }`. One-line, restores the DLQ single-attempt contract at index.js:880.
3. **Dead-module purge (½ day, zero risk, grep evidence above):** delete `lib/RequestContext.js` (574 LOC, 0 importers); delete `lib/TimerRegistry.js` + the vestigial call at area-search.js:3458-3459; strip the 13 dead utils.js exports; strip dead Statistics/AutoScaler method tails; remove `CONFIG.statistics/sessionPool/ui/features`, `getElement`. Net ≈ −1300 LOC. Per memory rule, include `docs/codebase-map/` updates in the same PR.
4. **ExportAPI.js decomposition (1827 → 4 modules, 1-1.5 days).** Natural seams already exist as banner comments: `lib/export/apiKeys.js` (89-185), `lib/export/query.js` (196-380, pure, test-friendly), `lib/export/formats.js` (532-829), `lib/export/webhooks.js` (839-1656), keeping `ExportAPI.js` as router+facade (1706-1825). **Precondition:** decide webhook fate first — if the feature stays unwired, archive delivery (D2) instead of carrying 600 LOC + an SSRF parser for a dead path; if it ships, add the missing `triggerWebhooks(WEBHOOK_EVENTS.…)` calls in `handleBusinessBatch`/scrape completion and close QW-15 (add webhook actions to `protectedActions`, ExportAPI.js:1710-1717) in the same change.
5. **db.js cleanup (½ day).** Delete `batchSave`/`BatchSaveMutex` (or wire `handleBusinessBatch` to it — strictly better than N single transactions; then replace `BatchSaveMutex` with `lib/mutex.js` `Mutex.acquire(timeoutMs)` now that MUTEX-01 exists). Add `transaction.onabort` to `_transaction` and `_saveBusinessOnce` (C1/C2). Remove `resetFailedForRetry`, `getAllBusinessesPaginated`, rename instance `updateBusiness(url,updates)` → `patchBusiness` to kill the dual-signature trap. Migrations registry itself is clean — keep as is.
6. **Config consolidation (½ day).** Delete dead subtrees; make index.js:364 read `CONFIG.statistics.logIntervalSecs` (or delete the key); either wire `loadConfig()` into SW boot (one call in `initialize()`) to honor the sidepanel's `userConfig.selectors`, or remove the sidepanel write path — current state is a silently broken user feature (D7).
7. **Unify export email-cleaning (½ day).** Single `cleanEmailsForExport` consumed by both data-exporter.js:63 and ExportAPI.js:546; one blocklist sourced from `CONFIG.extraction.email.blacklist`.
8. **Backport the BUG-2 lookahead to `opportuni-auth.extractPlaceId`** (opportuni-auth.js:83) or have it call `urlNormalizer` (15 min + reuse existing BUG-2 test corpus).

---

## F. IMPROVEMENTS

**Data integrity.**
- `onabort` handlers (E5) are the single highest-value integrity fix: today a commit-time abort = silent hang, and the SAVE-DLQ pipeline can't capture what it never sees.
- Quota: the only proactive check is `saveDeadLetter.isStorageActuallyFull` re-verification; `db.getStats._getStorageInfo` (db.js:1290-1312) already computes used%, but nothing warns *before* writes start failing. Cheap win: when `storageUsedPercent > 80` in `getStats`, broadcast a pre-emptive `storage_warning`.
- `updateBusiness` read-merge-write race: if concurrent enrichment ever becomes real, move the merge inside a single readwrite transaction (~20 LOC).
- Wire `buildBusinessUpdates` to clear `scrapeError` on success (D14).

**Export performance/streaming.**
- `queryBusinesses` materializes the full store per call (C8). For the API path, push `since/until` filtering down to the `timestamp` index (exists since migration v1, db.js:211) via `IDBKeyRange.bound`, and `hasWebsite` filtering to the v3 index.
- For genuinely large exports, the dead `getAllBusinessesPaginated` generator (db.js:786) is exactly the right primitive — adopt it in `data-exporter.js` to build CSV in chunks instead of whole-DB materialization (whole-DB *scope* is BY DESIGN per project memory; chunked *construction* doesn't change scope, only peak memory).
- CSV assembly via array-join (ExportAPI.js:636-639) doubles peak memory; chunked string building or a Blob-stream in the UI would halve it. Low priority below 50k rows.

**Logging hygiene.**
- `Statistics.logProgress` box art (Statistics.js:779-799) goes through `logger.info` → UI broadcast every 120s; ~20 broadcast-throttler slots of noise. Demote to `logger.debug` or gate on `CONFIG.isDevelopment`.
- `ExportAPI.js:1827` top-level `logger.info('[ExportAPI] Module loaded …')` fires on every SW wake — demote to debug.
- devLogger stale JSDoc (D8) + unused `devLog` — fix doc or wire it as intended.
- The per-level throttle map (utils.js:39-44) drops rather than coalesces; add a "+N suppressed" coalescing counter instead of silent drops (~15 LOC in `broadcastLog`).
- `validateApiKey` logs nothing on failure while `handleApiMessage` logs "Unauthorized access attempt" without sender identity (ExportAPI.js:1722) — include `sender.id`/origin for forensics.

**Docs drift to sync (per codebase-map rule):** `layers/lib.md:9` says db.js 1479 LOC (now 1533); lib.md:133 says ExportAPI 1483 LOC (now 1827); lib.md:182 claims ServiceContainer is "usato dal SW per late-binding" via factories (no factories exist); FINDINGS §6.2 (ServiceContainer single-flight) can be closed as moot (zero async factories — VERIFIED); FINDINGS §2.6/QW-15 (webhook actions unprotected) remains **open and confirmed** at ExportAPI.js:1710-1717.

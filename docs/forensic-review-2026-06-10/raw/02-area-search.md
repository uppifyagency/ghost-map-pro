# RAW AGENT REPORT — AREA SEARCH PIPELINE (agent 2/7, completed 2026-06-10)

> Forensic review subsystem report. Scope read in full: `background/area-search.js` (3,504 LOC), `lib/geo-grid.js` (57 LOC), `ui/area-search-modal.js` (protocol only), message contracts in `background/index.js`, `content/gmb/*`, `lib/config.js`. Note: the codebase-map for this file is NOT stale — it already includes the 2026-06-10 AS-01/AS-02/AS-03 fixes.

---

# FORENSIC REVIEW — AREA SEARCH PIPELINE (Ghost Map Pro)

## A. MACRO — state machine and lifecycle

**Phases (all SW-driven; content scripts are passive):**

1. **IDLE → START.** Modal (`ui/area-search-modal.js:630`) sends `start_area_search` → dispatcher `background/index.js:1112` calls `startKeepAlive()` (30s alarm, `index.js:2756`) then `AreaSearch.start` = `startTurboV3` (`area-search.js:932`).
2. **VALIDATE** — `validateAreaSearchConfig` (`:815-926`): caps (12 tabs, 200 km, 20 keywords, 1000 grid points, 5000 searches), regex on city name, keyword sanitization.
3. **GEOCODE** — `getCoords` (`:3198-3278`): 13-city hardcoded `CITIES` → ephemeral `GEOCODE_CACHE` → direct `"lat,lon"` parse → Nominatim with rank-preserving settlement selection `selectGeocodeResult` (`:799`, the 2026-05-28 centroid fix — pure + tested).
4. **PLAN** — `generateGrid` (`:3280-3326`): hex-packed grid, spacing floored at 6.9 km, strict outer bound (`dist + 4km tile <= radius`, `:3304`), origin failsafe, shuffled. Search list = grid × keywords (`:972-982`). `lib/geo-grid.js` is NOT part of this pipeline anymore — GRID-01 (2026-06-10) reduced it to a single `haversineDistance` consumed only by `background/data-exporter.js` (`lib/geo-grid.js:4-19`). FINDINGS §2.10 ("65+ città" header) is obsolete — the cities list no longer exists.
5. **RUN LOOP** — `runTurboV3` (`:1652-2012`), per batch of `parallelTabs` searches:
   - `createTabsWithRecovery` (`:1022`): one **popup window per search** (`chrome.windows.create type:'popup'`, `:1098` — active tab per window defeats Chrome throttling), URL coordinate jitter (`:1084`), CAPTCHA circuit-breaker gate, B3-3 window-marker ledger in `chrome.storage.session` (`:580-648`).
   - wait `pageLoadWait` 3s → **wake observers**: `chrome.tabs.sendMessage(start_scraping)` ×3 retries (`:1463-1484`) → handled by `content/gmb/index.js:302` `startMonitoring()` returning `{status:'started'|'already_running'}` (verified contract).
   - **scroll**: `injectHumanScroll` (`:2375-3010`) injects a self-contained in-page state machine (INITIALIZING→SCROLLING→WAITING_CONTENT→VERIFYING→COMPLETE) that sets `window.__GHOST_SCROLL_COMPLETE__`; SW polls it every 2s up to 180s (`:1725-1781`).
   - **extract**: `extractEnhanced` (`:2018-2369`) page-context DOM scrape; **save** via DI handler `saveHandler` = `handleBusinessBatch` (`background/index.js:558,1619`), message-passing fallback `save_business_batch` (`:1317`, handled at `index.js:829`).
   - **early termination**: 3 consecutive batches with <2 new saves → `isRunning=false` (`:1863-1874`); 3 consecutive batch errors → abort + reset (`:1885-1890`).
   - `finally`: **v9.11 drain** — poll `window.__ghostMapDetailFetcherStats()` in MAIN world until every tab idle/dead or 15s (`CONFIG.areaSearch.drainTimeoutMs`, `lib/config.js:397-400`), then mutex-serialized `cleanupTabs`, progress increment, memory compaction every 5 batches (`:1980-1989`), `broadcastProgress`.
6. **FINISH** — `finishTurbo` (`:3043-3196`): DLQ drain (≤100 rec/3s), DB-truth stats reconciliation (OBS-4), final progress broadcast + 150ms race sleep, `area_search_complete`, AS-01 orphan-window sweep, `resetTurboState`.

**Who drives whom.** The SW is the only driver. Content side: the observer (ISOLATED) and detail-fetcher (MAIN, injected by manifest at `document_start`) run autonomously once woken; enrichment data does NOT flow through the area-search loop — observer fires `business_enrichment` directly to the SW (`content/gmb/observer.js:518,744` → `index.js:798`). The drain only keeps tabs alive long enough for in-flight `/maps/preview/place` fetches to land. An explicit area-search→watcher lock signal was considered and deferred (`maps-state-watcher.js:715-720`).

**Persistence across SW eviction (B3-1).** `TURBO_STATE` is a Proxy over `_turboInMemory` (`:472-478`); top-level writes trigger debounced persist to `chrome.storage.session` (`:363-379`); nested mutations require manual clone-replace or `_schedulePersist()` (footgun, see D). At module load, fire-and-forget `_restoreTurboState()` (`:489-509`) re-attaches the run loop if `isRunning`, sweeping orphan popups first (AS-01). The interrupted batch is **redone, not skipped** — documented deliberate trade-off (`:3382-3387`). Completion criteria: `currentBatch >= totalBatches` ∨ saturation ∨ 3 batch errors ∨ stop.

---

## B. MICRO — internal structure of area-search.js

| Lines | Section |
|---|---|
| 1-69 | Imports; `sessionPool`/`statistics` singletons instantiated at load |
| 75-207 | `HumanBehavior` (module-level) + `CaptchaDetector` (delegates to unified CircuitBreaker, C8) |
| 214-269 | Constant blocks: `SECURITY_LIMITS`, `GRID_OPTIMIZER`, `MESSAGE_LIMITS`, `TURBO_CONFIG` |
| 271-514 | TURBO_STATE machinery: `_TURBO_DEFAULTS`, `_doPersist`/`_schedulePersist`, `_isValidRestoreValue`, `_restoreTurboState`, Proxy, eviction-respawn block, `tabCleanupMutex` |
| 516-648 | B3-3 window-marker ledger |
| 650-694 | Run-loop sentinel (F-03) + `resetTurboState` |
| 696-802 | Geocode data + pure selection (`CITIES`, `GEOCODE_CACHE`, `SETTLEMENT_TYPES`, `bboxSpanDeg`, `isUsableCenter`, `selectGeocodeResult`) |
| 815-926 | `validateAreaSearchConfig` |
| 932-1010 | `startTurboV3` |
| 1022-1233 | Tab ops: `createTabsWithRecovery`, `cleanupTabs` |
| 1247-1426 | Save pipeline: `setSaveHandler` DI, `saveBatch`, `saveBatchViaMessages`, `splitIntoSafeBatches`, size estimators |
| 1428-1650 | v9.11 drain helpers: `_wakeObserversInTabs`, `_collectDetailFetcherStats`, `_waitForDetailFetcherIdle`, `_applyBatchStatsToTurbo`, `_recordWakeOutcome` |
| 1652-2012 | `runTurboV3` — the god loop |
| 2018-2369 | `extractEnhanced` (in-page closure incl. inline `normalizePhone` copy) |
| 2375-3010 | `injectHumanScroll` (in-page "NSA scroll engine": 6 sub-objects + nested async state machine) |
| 3012-3196 | `broadcastProgress`, `finishTurbo` |
| 3198-3351 | `getCoords`, `generateGrid`, `destPoint`, `formatDuration`, `sleep` |
| 3353-3465 | Controls: `pauseTurbo`/`resumeTurbo` (AS-02 idle guards), `_closeOrphanWindows` (AS-01), `stopTurbo`, `getTurboStatus` |
| 3467-3504 | Dispatcher doc comment + exports (public + 5 test-only) |

**Message actions.** Inbound (via `index.js` dispatcher): `start/pause/resume/stop_area_search`, `get_area_search_status`. Outbound runtime: `area_search_progress` (`:3026`), `area_search_complete` (`:3175`), `area_search_warning` (`:1051`, `:1639`), `area_search_captcha_detected` (`:165`), fallback `save_business_batch` (`:1317`). Tab messages: `start_scraping` (`:1469`). MAIN-world reads via executeScript: `__ghostMapDetailFetcherStats` (`:1506`), `__GHOST_SCROLL_COMPLETE__/COUNT/DEBUG` (`:1741-1744`).

**Timers/alarms.** No `chrome.alarms` in this file (keepalive alarm lives in `index.js:2760`). All waits are raw `setTimeout` sleeps; persist debounce 100ms. **VERIFIED theater:** `stopTurbo` calls `timerRegistry.clearByOwner('area-search')` (`:3458-3459`) but nothing in this file ever registers a timer with the registry — it always clears 0.

---

## C. NANO — riskiest functions

| # | Function | Location / LOC | Why risky |
|---|---|---|---|
| 1 | `runTurboV3` | `:1652-2012`, ~360 LOC | God loop: 7 responsibilities in one try/catch/finally; 4-level nesting; `finally` mutates global state conditioned on a snapshot flag (`isStillRunning`, `:1898`) — correctness depends on F-03/B3-1/AS-01 comments scattered across 100 lines. Highest cyclomatic complexity in repo. |
| 2 | `injectHumanScroll` | `:2375-3010`, ~635 LOC | Single in-page closure containing a 6-layer engine and an async state machine loop; untestable as-is (only observable via window globals); duplicate `HumanBehavior` name shadowing the module-level one (`:75` vs `:2631`) with different semantics. |
| 3 | `extractEnhanced` | `:2018-2369`, ~350 LOC | Page-context closure with inline `normalizePhone` copy (sync requirement BGW-C1, `:2110-2120`), 7 regex strategies, returns `[]` on ANY failure (`:2366-2368`) — a crashed tab is indistinguishable from an empty cell. |
| 4 | `createTabsWithRecovery` | `:1022-1174`, ~150 LOC | Loop-var mutation retry (`i--`, `:1062`), three distinct exit paths with different bookkeeping; two `break` paths silently discard the un-attempted tail of the batch (D-2). Session objects fetched but never used (D-7). |
| 5 | `finishTurbo` | `:3043-3196`, ~155 LOC | Mixes DLQ drain, O(N) DB scan, stats overwrite, UI race-sleep, orphan sweep, reset; `duration = Date.now() - startTime` unguarded against `startTime === null` (D-3). Runs on EVERY loop exit including user stop (D-4). |
| 6 | `_restoreTurboState` + `_schedulePersist` + Proxy | `:334-478` | The eviction-safety core. Shallow type validation only (`searches` element shape unvalidated, `:439-453`); the nested-mutation rule is enforced by convention at ≥6 call sites — one missed clone-replace silently loses cross-eviction state. |
| 7 | Eviction respawn block | `:488-509` | `_runLoopActive` guard protects only this entry point; `startTurboV3:1003` launches `runTurboV3()` without setting it and `runTurboV3` has no internal reentrancy guard → two concurrent loops possible (SUSPECTED race, D-5). |
| 8 | `stopTurbo` + sentinel + `_closeOrphanWindows` | `:3440-3464`, `:650-660`, `:3392-3438` | Three-way coupling (sentinel, mutex, ledger). Stop blocks for the entire in-flight batch — up to ~3.5 min (D-6). |
| 9 | `_waitForDetailFetcherIdle` / `_collectDetailFetcherStats` | `:1549-1591` / `:1498-1532` | Serial per-tab `executeScript` inside a 500ms poll — collection time can exceed poll interval at 12 tabs; dead-tab semantics (F-02) correct but subtle. |
| 10 | `getCoords` | `:3198-3278` | Network call with **no timeout/AbortController** (`:3232-3245`) — a hung Nominatim response stalls `startTurboV3` forever (modal button stuck on "Starting…"). VERIFIED. |
| 11 | `generateGrid` | `:3280-3326` | Float-accumulation loop stepping; silent spacing floor to 6.9 km diverges from UI promises (D-19); correctness covered by source-extraction test (line-fragile). |
| 12 | `validateAreaSearchConfig` | `:815-926` | Estimates grid via circle formula with RAW spacing while the generator floors spacing — can reject configs the generator would satisfy (minor false-negative gate). |
| 13 | `saveBatchViaMessages` + `splitIntoSafeBatches` | `:1294-1426` | Fallback path that production never exercises (DI handler always wired at `index.js:558`) — ~130 LOC of rarely-run code with its own counting semantics. |
| 14 | `cleanupTabs` | `:1184-1233` | Promise.race against timeout but losers keep running detached; never removes ids from `TURBO_STATE.openTabs` (D-1). |
| 15 | `broadcastProgress` | `:3012-3041` | Emits raw `currentBatch/totalBatches` that the H-002 compaction resets mid-run → UI batch counter jumps backwards (D-20). |

---

## D. ATOMIC — defects, dead code, races (file:line in `background/area-search.js` unless noted)

**Inconsistent state / integrity**
1. **VERIFIED — `openTabs` never pruned per-batch.** Only `.add` (`:1125`) and wholesale `.clear()` (`:3404`, `:687`); `cleanupTabs` closes windows but leaves tab ids in the Set. Over a long run it accumulates up to `totalSearches` stale ids, is re-persisted on every write, and `_closeOrphanWindows` STEP 1 (`:3397-3403`) then issues hundreds of doomed `chrome.tabs.remove` calls with silently swallowed errors.
2. **VERIFIED — silent cell loss on degraded batches.** `createTabsWithRecovery` `break` at `:1058` (circuit max-wait) and `:1159` (2 consecutive failures) abandons every not-yet-attempted search in the batch without adding it to `failedSearches`; `failedSearches` themselves are only logged (`:1684-1686`), never retried; `finally` still does `completedSearches += batch.length` (`:1973`). Grid cells are marked done that were never visited — invisible in all stats.
3. **VERIFIED — epoch duration on abort path.** 3 consecutive batch errors → `resetTurboState()` (`:1889`, sets `startTime=null`) → `break` → `finishTurbo()` (`:2005`) computes `Date.now() - null` (`:3045`) → completion dialog shows a ~56-year duration. AS-02 guarded `broadcastProgress` (`:3017`) but not `finishTurbo`.
4. **VERIFIED — user Stop produces a "Complete!" celebration.** Loop exit always falls through to `finishTurbo()` (`:2005`): DLQ drain + DB reconciliation + `area_search_complete` → modal alert "Area Search Complete!" (`ui/area-search-modal.js:759`) even when the user aborted. No `reason` field in the payload (`:3174-3180`).
5. **SUSPECTED race — double run loop.** `startTurboV3` neither checks nor sets `_runLoopActive` (`:1003`); if a start message is handled while `_restoreTurboState()` is still pending, the respawn `.then` (`:491-507`) sees the NEW run's `isRunning=true` and spawns a second concurrent `runTurboV3` (no reentrancy guard; `_runLoopSentinel` at `:1655` gets overwritten so `stopTurbo` would await only the latest). Low probability but the single-loop invariant is enforced at only one of two entry points.
6. **VERIFIED — Stop latency up to ~3.5 min.** Neither the scroll poll (`:1729-1781`, 180s), nor the drain (`:1549-1591`, 15s), nor `createTabsWithRecovery` checks `isRunning`; `stopTurbo` awaits the sentinel (`:3448-3451`). Modal's `await sendMessage('stop_area_search')` blocks minutes (modal uses raw sendMessage — FINDINGS §2.9 / QW-8 still open, `ui/area-search-modal.js:677`).
7. **VERIFIED — SessionPool is theater here.** `sessionPool.getSession()` (`:1076`) and `session` stored in `createdTabs` (`:1120`) are never consumed — no fingerprint is ever applied to the popup. Sessions get use-counted/retired for nothing.
8. **VERIFIED — keepalive leak on natural completion.** `startKeepAlive()` fires on start (`index.js:1114`); `stopKeepAlive()` only on the `stop_area_search` message (`index.js:1125`). `finishTurbo`/abort never stop it (zero keepalive references in area-search.js) → after a run finishes by itself, the 30s alarm keeps the SW alive indefinitely until a manual Stop or an email-scraping cycle. Not covered by FINDINGS Appendix B/C or the 2026-06-09 audit doc (grep verified).

**Dead code / dead config**
9. **VERIFIED:** `CaptchaDetector.checkForCaptcha` (`:124-146`) is never called — the "CAPTCHA detection" subsystem only counts window-creation failures; actual page content is never inspected. The circuit can only trip on tab-create errors, not real CAPTCHAs.
10. **VERIFIED:** `duplicateRate` computed `:1861`, never used; `GRID_OPTIMIZER.HIGH_DUPLICATE_THRESHOLD` (`:241`) never referenced.
11. **VERIFIED:** `MESSAGE_LIMITS.MAX_PENDING_MESSAGES` (`:255`) never enforced.
12. **VERIFIED:** `TURBO_CONFIG.scrollDuration`/`extractionWait` (`:266-267`) destructured at `:1657` then unused — real values hardcoded (`scrollMaxWait=180000` `:1725`, `pollInterval=2000` `:1726`).
13. **VERIFIED:** `statistics` singleton (`:64`) initialized, never referenced again.
14. **VERIFIED:** `stats.withEmail` (`:306,:323,:684`) never incremented; `startTurboV3` re-init at `:996` drops the key entirely (shape drift vs `_TURBO_DEFAULTS:306`).
15. **VERIFIED:** TimerRegistry clear of never-registered timers (`:3458-3459`).

**Duplication / magic numbers**
16. **VERIFIED:** inline `normalizePhone` (`:2121-2167`) duplicates `lib/phone-normalizer.js` (architecturally forced — page context; sync burden documented, last synced 2026-06-09).
17. **VERIFIED:** two unrelated `HumanBehavior` objects share one name (`:75` module vs `:2631` in-page) — refactor hazard.
18. **VERIFIED magic numbers (uncommented):** 3×200ms wake retries (`:1467-1477`), `sleep(remaining + 1000)` (`:1061`), jitter 0.0003 (`:1084`), popup 600×400 (`:1101-1102`), `sleep(100)` between saves (`:1827`), pause poll 500ms (`:1667`), in-page stability 800/2500ms (`:2908`), verify confidence 0.4 / 2 attempts (`:2954`), min 10 scrolls (`:2594`), maxScrolls 200 (`:2822`).
19. **VERIFIED — UI/engine divergence (modal):** estimate uses circle formula (`ui/area-search-modal.js:569`) vs hex generator with strict bound → "Grid Points" overestimates ~2-3×; "~12s per batch" (`modal:575`) vs real worst case >200s; spacing option "5 km (Dense)" (`modal:84`) silently floored to 6.9 km (`:3288`).
20. **VERIFIED — UI counter jump:** H-002 compaction (`:1980-1989`) resets `currentBatch=0`/shrinks `totalBatches`; `broadcastProgress` sends them raw (`:3033-3034`) → "Batch 12/40" → "Batch 0/35" mid-run.

**Swallowed errors (beyond intentional best-effort)**
21. **VERIFIED:** `extractEnhanced` outer catch → `[]` (`:2366-2368`); scroll-poll catch counts a dead tab as "complete" (`:1766-1769`); per-card catch `/* Skip */` (`:2356-2358`); `_closeOrphanWindows` per-tab empty catch (`:3400-3402`). The first two convert crashes into silent zero-yield, feeding the early-termination counter with false "saturation" signals (a crashed batch looks like a saturated area).
22. **VERIFIED trivial:** captcha payload calls `getRemainingCooldown` twice (`:168-169`) → `cooldownMs`/`resumeAt` skew.
23. **VERIFIED inconsistency:** `runTurboV3()` fire-and-forget without `.catch` at `:1003` while the respawn path attaches `.catch` (`:503`) — an escape from `finishTurbo` becomes an unhandled rejection.

**Performance-shaped**
24. **VERIFIED:** scroll poll + drain are serial per tab (`:1737` `for…of` with await; `:1500` same) — at 12 tabs each poll cycle is 12 sequential executeScript round-trips; worst case ~1,080 injections per batch.
25. **VERIFIED:** full `searches` array (≤5,000 × ~150B) + `openTabs` re-serialized to `chrome.storage.session` on every debounced persist (`:336-341`) — write amplification on every progress tick.

---

## E. REFACTORING — decomposing the 3,504-LOC file

**Evaluation of the archived proposal (`docs/archive/proposta/`, dated 2025-12-16):** the *seams* it identified are still the right ones; the *code* is obsolete and must not be resurrected:
- `TurboStateMachine.js` (418 LOC): predates and contradicts the load-bearing B3-1 design (Proxy + `chrome.storage.session` persistence + eviction respawn). Adopting it would regress eviction safety. The *idea* (no naked field mutation, encapsulated transitions) survives as the API of the new state module.
- `TabManager.js` (TabPool/reuse): predates the multi-WINDOW popup strategy, the B3-3 marker ledger, the mutex-serialized cleanup and the v9.11 drain ordering. Boundary valid; implementation dead.
- `GridGenerator.js`: lacks the strict outer-bound filter and origin failsafe — current `generateGrid` is the only correct source.
- `GracefulDegradation.js`/`SafeSingleton.js`: never adopted; `TimerRegistry.js` WAS adopted into `lib/` (and is, ironically, unused by area-search — D-15). PATCHES.md's migration table is unusable today.

**Proposed split** (new dir `background/area-search/`, façade kept at `background/area-search.js` re-exporting the exact current surface incl. the 5 test-only exports `:3494-3504`):

| Module | Contents (current lines) | Notes |
|---|---|---|
| `state.js` | `_TURBO_DEFAULTS`, persist/restore/Proxy, `resetTurboState`, sentinel, respawn (271-694) | Fixes the convention-footgun by exposing `updateStats(fn)`/`trackTab(id)`/`untrackTab(id)` mutators that persist internally; add the missing reentrancy guard here |
| `window-ledger.js` | marker + tracked windows + `_closeOrphanWindows` (516-648, 3392-3438) | |
| `geocode.js` | CITIES, caches, selection helpers, `getCoords` (696-802, 3198-3278) | add fetch timeout while moving |
| `grid.js` | `GRID_OPTIMIZER`, `generateGrid`, `destPoint` (229-242, 3280-3339) | |
| `tabs.js` | `HumanBehavior`(module), `CaptchaDetector`, `createTabsWithRecovery`, `cleanupTabs` (75-207, 1022-1233) | |
| `page-scripts.js` | the two injected closures `extractEnhancedPageFn`, `nsaScrollPageFn` (2022-2362, 2379-2992) | `executeScript({func})` accepts exported function refs as long as they stay closure-free — they already are; makes the inner logic unit-testable for the first time |
| `drain.js` | `_wakeObserversInTabs`, `_collectDetailFetcherStats`, `_waitForDetailFetcherIdle`, `_recordWakeOutcome` (1428-1650) | side-effect-free module lets `tests/area_search_detail_drain.test.js` import for real instead of maintaining LAST-SYNCED inline copies (`tests/area_search_detail_drain.test.js:19-26`) |
| `save.js` | DI handler + `saveBatch*` + splitters (1247-1426) | |
| `run-loop.js` | `startTurboV3`, `validateAreaSearchConfig`, `runTurboV3`, `finishTurbo`, `broadcastProgress`, `_applyBatchStatsToTurbo`, controls (804-1010, 1652-2012, 3012-3196, 3353-3465) | still the biggest piece (~800 LOC) but now only orchestration |

**Migration order (tests stay green at each step):**
1. **geocode.js + grid.js** (pure leaves). `tests/run-area-search-geocode-node.mjs:19` imports `selectGeocodeResult` from `background/area-search.js` — keep façade re-export. `tests/run-area-search-tiling-strict-bounds-node.mjs:31` extracts source via `readFileSync` — must repoint its path (line-anchored, already drifted). ~0.5 day.
2. **save.js + drain.js**; rewrite the drain test to import real helpers (removes a drift hazard). ~1 day.
3. **state.js + window-ledger.js**; `run-area-search-turbo-state-persistence-node.mjs:38` and `run-area-search-window-marker-node.mjs:38` REPLICATE logic inline — a side-effect-free state.js makes them direct-import tests; AS-01/AS-02/AS-03 runners read the source file — repoint. ~1.5 days (most delicate: Proxy/persist semantics).
4. **page-scripts.js + tabs.js**. `run-h01-area-search-payload-node.mjs` is LAST-SYNCED to extractEnhanced lines — repoint. ~1 day.
5. **run-loop.js + façade slimming**; final adversarial pass against the regression gate (suite 95/95 + probe 28/28 per the 2026-06-10 audit baseline). ~1 day.

**Total: ~5-6 dev days.** Hard rule from project memory: every step must update `docs/codebase-map/` for touched production files. Major hidden cost: 4+ tests are line-number-anchored or source-extracting — budget test-harness updates per step, not at the end.

---

## F. IMPROVEMENTS

**Robustness / partial-result integrity**
1. **Retry queue for lost cells** (fixes D-2): collect `failedSearches` + the un-attempted tail of broken batches and append to `TURBO_STATE.searches` (bounded, e.g. 1 retry per search); count `completedSearches` from actually-attempted searches only (`:1973`).
2. **Tab-crash awareness**: subscribe to `chrome.windows.onRemoved`/`tabs.onRemoved` for ledger-tracked ids → mark that search failed immediately, exit its scroll-poll slot early instead of waiting up to 180s, and stop counting crashed tabs as "scroll complete" (`:1766-1769`) — also stops crashes from feeding the early-termination "saturation" counter (D-21).
3. **Responsive Stop**: check `TURBO_STATE.isRunning` inside the scroll poll (`:1729`), drain loop (`:1552`), and tab-creation loop (`:1035`) — Stop drops from ~3.5 min to <2s.
4. **Honest completion signal**: add `reason: 'completed'|'stopped'|'aborted'|'saturated'` to `area_search_complete` (`:3174`) and guard `finishTurbo` duration against `startTime===null` (D-3); modal renders accordingly (`ui/area-search-modal.js:710`).
5. **Stop keepalive at all exits** (D-8) and add the Nominatim `AbortSignal.timeout(10_000)` (`:3232`).
6. **Restore-time deep validation** of `searches[]` entries (`:439-453`) before feeding `chrome.windows.create`.

**Performance (drain parallelism and beyond)**
7. Parallelize per-tab polling: `Promise.allSettled` in `_collectDetailFetcherStats` (`:1500`) and the scroll poll (`:1737`) — cuts poll wall time ~12× at max tabs.
8. Event-driven completion instead of polling: in-page engine already computes completion — have observer forward a `scroll_complete` runtime message; keep polling only as fallback. Eliminates ~1,000 executeScript calls per batch (D-24).
9. Persistence diet: write the immutable `searches` array once under its own key at start; per-tick persists carry only cursor/stats/openTabs (D-25).
10. Window reuse across batches (`tabs.update` vs create/destroy) — FINDINGS QW-18 already proposes profiling this; combine with the popup-throttling constraint (one window per *slot*, reused per batch).

**Observability**
11. Per-batch structured summary (attempted/created/failed/skipped/extracted/saved/drained) in one log line + into `area_search_progress` payload — makes D-2's silent skips and D-21's crash-as-empty visible.
12. Harvest the in-page scroll telemetry (`window.__GHOST_SCROLL_TELEMETRY__`, set at `:2983`, currently never read by the SW) before `cleanupTabs`.
13. Counters for: tabs counted complete via error path, circuit-open batch aborts, searches skipped by break paths — all currently invisible.
14. Either wire real CAPTCHA page detection (call the orphaned `checkForCaptcha` post-load, `:124`) or delete it; today the breaker reacts only to window-creation failures, which Google blocking does not typically cause (blocked pages still load).

**Cross-checked against closed work:** none of the above re-proposes items closed in FINDINGS Appendix B/C (UI-2, CT-1, BUG-1..5, DEBT-3), the 2026-05-28 geocode/centroid fix, the SAVE-DLQ work, or the 2026-06-10 AS-01/02/03 fixes — all verified present in current code. Still-open known items confirmed: QW-8 (modal raw sendMessage), QW-18 (tab reuse profiling), FINDINGS §1.2 extraction recommendation (superseded by section E here).

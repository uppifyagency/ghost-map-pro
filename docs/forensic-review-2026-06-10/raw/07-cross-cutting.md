# RAW AGENT REPORT — CROSS-CUTTING REPO FORENSICS (agent 7/7, completed 2026-06-10)

> Forensic review subsystem report. Every claim with file:line or grep evidence, VERIFIED vs SUSPECTED. Suite re-run during this audit: **95/95 PASS** (`npm test`, VERIFIED by execution).

---

# CROSS-CUTTING REPO FORENSICS — Ghost Map Pro (HEAD `5c59407`, 2026-06-10)

---

## 1. DEAD WEIGHT INVENTORY

| Dir | Size | Files | Git-tracked | Imported by live extension? | Verdict |
|---|---|---|---|---|---|
| `Trend_ghost/` | 260 KB, 4,447 LOC (js/json/html/css), 24 files | yes (17 files) | NO — grep for `Trend_ghost` across `background/ lib/ ui/ content/ offscreen/ manifest.json` = 0 hits (VERIFIED) | **SAFE TO ARCHIVE.** Already flagged: FINDINGS.md §3.8 + AUDIT_REPORT_2026-06-09.md:58 residual "valutare rimozione". Has own `manifest.json` (standalone PoC fork). |
| `docs/archive/proposta/` | 100 KB, 2,838 LOC, 8 files (SafeSingleton.js, GracefulDegradation.js, TimerRegistry.js, TurboStateMachine.js, GridGenerator.js, TabManager.js, PATCHES.md) | yes | NO production refs (VERIFIED). Note: live `lib/TimerRegistry.js` is a *different* file, independently maintained. | **SAFE — already archived** under docs/archive; zero risk. Only caveat: name collision with live TimerRegistry could confuse greps. |
| `proposta/` (root) | 12 KB | `.DS_Store` only — **tracked .DS_Store, nothing else** | n/a | **DELETE.** Empty husk; the tracked `proposta/.DS_Store` is pure noise (VERIFIED `git ls-files`). |
| `tests/runtime/.generated/` | 48 KB, 1 file (`watcher-live-probe.js`, 936 LOC) | NO — gitignored with rationale (regenerable via `tests/runtime/build-live-probe.mjs`) | n/a | **CORRECTLY HANDLED.** Nothing to do. |
| `opportuni-poc/` | 1.8 MB, 188 files | NO — gitignored, own `.git` (VERIFIED) | Comment-only refs: `lib/SelectorEngine.js:124,557`, `lib/opportuni-auth.js:77`. No code import. | **KEEP** — live sibling project (memory: PoC stays in project subfolder by design). |
| `autoresearch-poc/` | 1.2 MB, 40 files | NO — gitignored, own `.git` | none | KEEP (sibling, self-contained). |
| `scrapling-poc/` | 6.7 MB, 266 files | NO — gitignored, **no own .git** (VERIFIED) | none | **ARCHIVE/DELETE candidate** — memory records the PoC as concluded/refuted (DataDome 403); 6.7 MB of unversioned weight, no history to lose anywhere. SUSPECTED safe; confirm with user. |
| `memlog/` | 92 KB, 14 files | yes (13) | none | SUSPECTED stale agent-workflow infra (shell migration scripts dated May 10). Archive candidate. |
| `.bug-hunter/` | 952 KB, 36 files | NO (gitignored) | none | Stale per memory ("artefatti obsoleti, non riusare"). Local-only; deletable. |
| `.agent/` | 308 KB, 34 files | **YES — tracked despite `.agent/` being in .gitignore** (.gitignore only affects untracked files) | none | Inconsistent state: either `git rm -r --cached .agent` to honor the ignore, or remove the ignore line. VERIFIED. |
| Root orphans | `email_scraping_deep_dive.md.resolved`, `implementation_plan.md.resolved`, `log_analysis_report.md.resolved` (3 tracked), `file_inventory.txt` (dated Dec 15), `.merge-train-log` | tracked (.resolved ×3) | none | Committed scratch. Archive candidates. |

Also: **7 tracked `.DS_Store` files** (VERIFIED `git ls-files | grep -c DS_Store` = 7) even though `.DS_Store` is gitignored — same committed-before-ignored problem as `.agent/`.

---

## 2. DUPLICATION SWEEP (clone groups, file:line)

Cross-checked against FINDINGS.md §4 / Appendix B-C so closed items are not re-proposed. Open DEBT-1 (EmailExtractor unification) and QW-8/QW-10 are still unexecuted at HEAD — confirmed by direct grep.

**Group A — email extraction pipeline (KNOWN, DEBT-1 open, VERIFIED still present):**
- `background/index.js:2087` and `offscreen/parser.js:333` — byte-identical `emailRegex` `/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g` plus identical `[at]/[dot]` deobfuscation block (index.js:2090-2095 ≡ parser.js:336-341).
- `lib/EmailExtractor.js:21` has a third, *more robust* regex (boundary-guarded, 64-char local cap) — and **EmailExtractor has ZERO production importers** (see §3): the "SSOT" is the only copy not running. The 4 `_stripIdentifierPrefix` copies are guarded by `tests/run-strip-identifier-parity-ci.mjs` (exists, in suite).
- NEW divergence not in FINDINGS: `background/index.js:2077-2084` carries its own inline `validTLDs` array while the SSOT is `lib/config.js:187` (`CONFIG.extraction.email.validTLDs`) — `offscreen/parser.js:26` correctly reads from config; `lib/EmailExtractor.js:535` uses config-with-fallback; index.js does not. Membership already diverges (`museum/agency/studio/cloud` in index.js's list only). VERIFIED.

**Group B — escapeHtml (NEW, not in FINDINGS):** `ui/sidepanel.js:2140-2145` ≡ `ui/failed-modal.js:539-544`, byte-identical bodies, both loaded as plain scripts *into the same page* (`ui/sidepanel.html:712-721`) — two identical globals where the later definition shadows the earlier. SSOT does not exist (lib/sanitize.js has no escapeHtml; UI is non-module so lib import needs `type="module"` conversion). Natural home: `ui/messaging.js`-style shared script. VERIFIED.

**Group C — sleep(ms):** SSOT `lib/utils.js:190`. Clones: `background/website-extractor.js:645` (KNOWN QW-10, still unexecuted — VERIFIED) and `background/area-search.js:3349-3351` (**NEW, not in FINDINGS §4.2**, module scope, file already imports 7 lib modules so the import is free). Justified copies: `content/gmb/detail-fetcher.js:292` (MAIN-world standalone, cannot import — justified).

**Group D — Box-Muller gaussian (NEW group):** SSOT `lib/utils.js:146` `randomGaussian` (+ `gaussianDelay` :179). Clones: `background/area-search.js:76-84` `HumanBehavior.gaussianDelay` (module scope, NOT injected page context — verified at :60-80; can import) and `background/jobQueue.js:442-456` `_getGaussianDelay` (module scope; adds clamp logic but the transform itself is identical). 3 independent Box-Muller implementations in background alone.

**Group E — URL normalization:** SSOT `lib/urlNormalizer.js` (`normalizeWebsiteUrl:126`, getCanonicalDbKey), used by db.js/index.js/observer.js. Dead siblings: `lib/utils.js:318` `normalizeUrl` — exported, **zero importers anywhere** (VERIFIED grep) — dead export; `lib/RequestContext.js:363` `_normalizeUrl` — inside a module with zero importers (dead wholesale, §3).

**Group F — phone normalization: CLEAN.** SSOT `lib/phone-normalizer.js:22`; the US-centric `utils.js` copy was removed (UTL-01 comment `lib/utils.js:411-414`, 2026-06-10). The inline copy at `background/area-search.js:2121` is explicitly documented "PAGE CONTEXT REQUIRED (CANNOT IMPORT) / CANONICAL SOURCE: lib/phone-normalizer.js" (:2109-2117) — justified clone with doc. VERIFIED.

**Group G — sendMessage wrappers (KNOWN §2.9/§4.3, QW-8 still open at HEAD):** SSOT `ui/messaging.js:31` `sendMessageWithTimeout`. `ui/failed-modal.js:266` still has its own `sendMessageWithRetry`; `ui/area-search-modal.js:498,630,663,666` still raw `chrome.runtime.sendMessage`. VERIFIED unexecuted.

**Group H — chrome.storage wrappers (KNOWN §8):** SSOT pattern `lib/swState.js` (`createSessionState`); 17 files still call `chrome.storage.*` directly (top offenders: `background/area-search.js` 22 calls, `background/index.js` 20, `background/jobQueue.js` 15). Confirmed unchanged.

---

## 3. DEPENDENCY GRAPH (production, static `from '...'` + dynamic imports)

122 unique edges extracted (multiline-import-safe pass).

- **Layering: CLEAN.** No `lib/ → background|ui|content` edge exists; lib imports only `./` siblings. content/gmb and offscreen import lib only. UI imports nothing (plain non-module scripts; `ui/sidepanel.html:712-721` script order is its dependency mechanism). VERIFIED.
- **Circular import (exactly one): `background/email-scraper-v2.js:36` ⇄ `background/TabScraperFallback.js:31`.** TabScraperFallback imports `emailScraper` default (for the circuit breaker, per its HIGH-003 comment :30; counterpart export at email-scraper-v2.js:2058), email-scraper-v2 imports `{scrapeWithTab, shouldRetryWithTab}`. Works under ESM hoisting today but is a fragile knot in the two highest-risk files (2,034 + 1,334 LOC). VERIFIED.
- **God modules:** `lib/utils.js` — 28 importers; `lib/config.js` — 18 importers (+1 dynamic from `lib/config.js:446` → sanitize.js, and `background/index.js:2437,2479` dynamic → AutoScaler/utils). No cycle through them (utils→config is one-way).
- **Zero-importer (dead) modules, VERIFIED by exhaustive incoming-edge count:**
  - `lib/RequestContext.js` — zero references anywhere in production (not even comments).
  - `lib/EmailValidator.js` — zero production references; only tests (`tests/run-email-validator-tier1-node.mjs`).
  - `lib/EmailExtractor.js` — zero production *imports*; referenced only in comments as the DEBT-1 canonical source and imported by 6 test files. The documented SSOT never executes in the shipped extension.
  - `background/email-scraping-controller.js` — only consumer is `tests/email-scraper.test.js` (KNOWN §3.2, QW-3 never executed).
  - Also still present though flagged DEAD in the map: `content/gmb/scroller.js` (zero references — VERIFIED), `ui/sidepanel-reset.js` (not in any HTML; only tests import it — VERIFIED).
- Entry points (legitimately zero importers): `background/sw.js` (manifest SW), `content/gmb/loader.js` (manifest content script; dynamic `import(chrome.runtime.getURL(...))` at loader.js:18 — this is why WAR-01 keeps `lib/*.js` web-accessible).

---

## 4. MANIFEST + SECURITY POSTURE (`manifest.json`, v9.12.13)

- **host_permissions `https://*/*`** (manifest.json:22): justified by the product itself — email/P.IVA scraping `fetch()`es arbitrary business websites from the SW (`background/website-extractor.js`, `email-scraper-v2.js`). HTTPS-only (no `http://*/*`), consistent with the force-https fix (test `tests/run-force-https-man01-node.mjs`). Cannot be narrowed without killing the core feature. VERIFIED justified.
- **WAR surface:** single block, `content/gmb/*.js` + `lib/*.js`, matches restricted to 8 Google origins (CO-8 fix). The inline `_comment_war_01` documents why globs are deliberately NOT enumerated (loader.js transitive ES-module graph; narrowing deferred pending runtime trace). Matches the audit residual list — do not re-propose. Residual exposure: any page *on google.com* can probe `chrome-extension://ID/lib/*.js` — accepted trade-off per WAR-01 comment.
- **CSP:** no `content_security_policy` key → MV3 platform default (`script-src 'self'`). Fine.
- **MAIN-world exposure:** `content/gmb/maps-state-watcher.js` + `detail-fetcher.js` injected `world: MAIN` at `document_start` on Maps only (manifest.json:50-58). MAIN↔ISOLATED bridge is `window.postMessage`; receiver guard `content/gmb/observer.js:190` `if (event.origin !== location.origin) return;` — the falsy-origin bypass was already closed (CT-4, Appendix C). All senders use `location.origin` as targetOrigin (detail-fetcher.js:434 etc.). VERIFIED hardened.
- **Message-passing trust:** there is **no `externally_connectable` key and zero `onMessageExternal` listeners** (grep across all production = 0 hits — VERIFIED), so the external attack path doesn't exist. Background has exactly ONE `chrome.runtime.onMessage` listener (`background/index.js:685`) and `validateMessageSender` (`background/message-validator.js:21`) is invoked unconditionally at the top of `handleMessage` (`index.js:767`) before the init gate and the switch — every action passes through it. Destructive actions (`factory_reset`, `clear_data`) additionally require non-tab sender. Offscreen (`offscreen/parser.js:78-87`) checks foreign `sender.id` — minor gap: its guard is `if (sender?.id && sender.id !== ourId)`, so a *missing* sender.id passes (background's validator rejects missing id; offscreen does not). Practical exploitability ~zero under MV3 (only own extension can reach offscreen), defense-in-depth nit only. `content/gmb/index.js:285` does no sender check (web pages cannot message it without externally_connectable; acceptable). SUSPECTED-low-value hardening: align offscreen's check with message-validator semantics.

---

## 5. TEST SUITE HEALTH

- **Inventory:** 138 entries in `tests/`; 99 `.mjs` (95 are `run-*.mjs` Node runners discovered by `tests/run-all-node.mjs` — incl. 2 under `tests/runtime/`; plus `run-all-node.mjs` itself, `probe_audit.mjs` [28 audit probes, regression gate], `tests/e2e/walking-skeleton-e2e.mjs` [puppeteer-core], `tests/runtime/build-live-probe.mjs` [generator]). 23 browser `.test.js` files (need `tests/index.html` harness), 4 HTML harnesses, 2 repro scripts.
- **Suite result at HEAD: 95/95 PASS** (executed during this review).
- **STALE/BROKEN browser harness (VERIFIED):** `tests/index.html` statically imports all 23 `.test.js`; two of them import production files that **no longer exist**:
  - `tests/email-scraper.test.js:2` → `../background/email-scraper.js` (removed; v2 is the live file). Also stale: `tests/repro_priority.js`.
  - `tests/sidepanel.test.js:28` → `../ui/sidepanel-debounce.js` (deleted in wave-4 cleanup; `tests/run-wave4-cleanup-node.mjs:151` *asserts the file does not exist* while a sibling test still imports it).
  One failed static import rejects the whole module graph → **the entire index.html browser harness cannot run at HEAD**. The Node suite masks this because run-all-node.mjs deliberately excludes `.test.js`.
- **Zero-coverage production modules (no mention anywhere under tests/, VERIFIED basename grep):** `background/PerformanceMonitor.js`, `lib/EmailValidator.js` *(dead anyway)*, `lib/NavigationHooks.js`, `lib/SitemapDiscovery.js` (carries the UA-drift smell §2.7), `lib/TimerRegistry.js`, `lib/devLogger.js`, `ui/welcome.js`, `ui/dev-bootstrap.js`, `content/gmb/loader.js`, `background/sw.js` (2-line wrapper, fine). FINDINGS §7's old gap list is outdated in the good direction: TabScraperFallback/ExportAPI/email-scraper-v2 all have dedicated runners now.
- Runner quality is genuinely good: recursive discovery, 60s per-runner timeout, honest exit codes, fixture dirs excluded.

---

## 6. TOOLING / HYGIENE

- **package.json:** scripts `test`, `test:runtime`, `test:e2e(:headful)`, `dev` (dev-log-server), `bh:*`. devDeps pinned (`puppeteer-core 24.43.1`, bug-hunter pinned to commit SHA) — consistent with project-local-tooling memory rule. **No lint or format config exists anywhere** (`.eslintrc*`, `eslint.config.*`, `.prettierrc*`, `biome.json` — all absent, VERIFIED). For ~38k LOC of hand-rolled JS with security-sensitive string handling, this is the single biggest tooling gap (e.g., no-unused-vars alone would have caught FINDINGS §3.6).
- **.gitignore:** well-commented and mostly excellent (PII rationale on fixtures, regenerable-probe rationale), but **two rules are dead letters against already-tracked files:** `.agent/` (34 tracked files) and `.DS_Store` (7 tracked). `package-lock.json` is ignored *but committed* too (35 KB; same pattern). VERIFIED.
- **`file_inventory.txt`** root snapshot is dated Dec 15 and predates the entire lib/ reorganization — stale; `scripts/regen-inventory.sh` exists but was not re-run.
- **docs/codebase-map staleness vs HEAD (map self-dates 2026-05-29; commit 5c59407 DID update 19 `functions/*.md` files, so it is fresher than its own header claims, but these specific sections are now wrong — VERIFIED):**
  1. **`CODEBASE_MAP.md:108` links `functions/lib/TurboStateMachine.md` — broken link**: both `lib/TurboStateMachine.js` (426 LOC) and its map md were *deleted* in 5c59407 (MUTEX-01 "orphan TurboStateMachine.js deleted").
  2. **`layers/lib.md:123, 176, 187, 197, 200`** still document `lib/TurboStateMachine.js (~427 LOC)` and its mutex/Statistics edges — module no longer exists.
  3. **Inventory table `CODEBASE_MAP.md:46-57`**: lib "31 file / 15.841 LOC" → now 33 .js / 15,905 LOC; background "12.553 LOC" → 13,071; tests "92 file" → 138; ui "14 file / 9.296 LOC" vs 9 js / 4,972 LOC + html/css; sidepanel.js "2.220" → 2,244.
  4. `CODEBASE_MAP.md` header timeline (lines 3-6) ends at 2026-05-29 — the 2026-06-09/10 audit wave (23 production files touched, incl. manifest version bump to 9.12.13 and TurboStateMachine removal) has no entry, violating the project's own codebase-map sync rule (functions/*.md were synced; the master index and layers/lib.md were not).
  5. `FINDINGS.md §7` coverage table now materially wrong (see §5 above).
  6. Already-known doc drift (audit residual, don't re-flag): README/architecture/deep-dive HTML docs cite TurboStateMachine/geo-grid pre-slim.

---

## Top actionable synthesis (new findings only, deduped against FINDINGS/Appendix B + audit residuals)

1. (P1, 5 min) Fix broken browser harness: `tests/email-scraper.test.js` + `tests/sidepanel.test.js` import deleted production files; harness is dead at HEAD.
2. (P1 doc) `CODEBASE_MAP.md:108` broken link + `layers/lib.md` TurboStateMachine ghost section + inventory table refresh.
3. (P2) `background/index.js:2077` inline `validTLDs` → use `CONFIG.extraction.email.validTLDs` (divergence already real).
4. (P2) Decide fate of never-imported `lib/RequestContext.js`, `lib/EmailValidator.js`, and the paradox of un-imported SSOT `lib/EmailExtractor.js` (strengthens the case for executing DEBT-1 rather than keeping 4 synced copies).
5. (P2 hygiene) `git rm --cached` the 7 `.DS_Store`, `.agent/` (34 files), `package-lock.json`; delete empty `proposta/`; decide `scrapling-poc/` (6.7 MB, no git history to lose).
6. (P3) Consolidate Box-Muller (3 copies), `sleep` in area-search.js, and `escapeHtml` (2 identical globals in the same page).
7. (Strategic) Introduce ESLint flat config as devDependency — only systemic guard currently missing; circular pair `email-scraper-v2 ⇄ TabScraperFallback` would be caught by `import/no-cycle`.

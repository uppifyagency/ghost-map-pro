# RCA — Area-Search Turbo Save Path Swallows Save Errors

- **Analyst:** Rex (Toyota 5 Whys, multi-causal, evidence-required, depth 5)
- **Date:** 2026-05-28
- **Project:** Ghost Map Pro (Chrome MV3 extension)
- **Defect class:** Silent data loss + observability blind spot (latent)
- **Severity verdict:** **HIGH design defect, but LATENT** (not an active incident at current scale). See §6.

---

## Scope

- **In scope:** area-search turbo save path `runTurboV3 → saveBatch → handleBusinessBatch → handleBusinessFound → db.saveBusiness`, plus `finishTurbo()` reconciliation and the `area_search_complete` completion dialog.
- **Out of scope:** the message-passing fallback `saveBatchViaMessages` (not exercised — see WHY 1, refutation R2); `_batchSaveInternal` (NOT on this path — see R3); enrichment merge path; geocoding.

---

## Pre-verified evidence — confirmed / refined / refuted

| # | Premise | Verdict | Evidence |
|---|---------|---------|----------|
| 1 | `runTurboV3` accumulates only `saved`+`duplicates`; `errors` never read | **CONFIRMED** | `background/area-search.js:1803-1805`, `1818-1820` — only `saveResult.saved` and `saveResult.duplicates` added to `batchStats`; `saveResult.errors` never referenced. |
| 2 | Direct in-process `saveHandler` used; message fallback NOT exercised | **CONFIRMED** | `saveBatch` prefers `saveHandler` at `area-search.js:1263-1267`; `saveHandler = handleBusinessBatch` wired at `background/index.js:554`. `saveBatchViaMessages` (`area-search.js:1285`) is dead for this path. |
| 3 | `handleBusinessBatch` does `results.errors++` per-business and continues | **CONFIRMED** | `background/index.js:1602-1615` — per-business `try/catch`, `results.errors++` at `:1612`, loop continues, returns `{saved,duplicates,errors}` at `:1618`. |
| 4 | `db.saveBusiness` rejects on put/transaction error incl. Quota; logs bare `QUOTA_EXCEEDED`; comment promises a UI broadcast that does not exist; NO retry | **CONFIRMED** | `lib/db.js:608-616` (`request.onerror` → `reject`), `:624-631` (`transaction.onerror` → `reject`). Comment "Broadcast specific error for UI to handle" at `:611` followed only by `logger.error('QUOTA_EXCEEDED')` at `:612` — no `chrome.runtime.sendMessage`. No retry anywhere in the function. |
| 5 | `_batchSaveInternal` uses `event.preventDefault()` (B8-1) | **CONFIRMED for that function, but REFUTED as relevant to area-search** | `lib/db.js:1330-1347` confirmed. **BUT** area-search does NOT route through it — see R3 below. Blast-radius implication is the opposite of the premise's worry. |
| 6 | `finishTurbo()` overwrites `businessesFound` with DB-truth, masking shortfall | **CONFIRMED** | `area-search.js:3057` `getAllBusinesses()`, `:3078-3085` overwrites `businessesFound`/`withWebsite`/`withPhone` with DB counts. No "extracted vs saved" delta exists; `batchStats.found` (DOM-extracted) is discarded. |

### Refutations / refinements (do NOT take premises on faith)

- **R2 (premise 2 refinement):** Correct that the fallback is not used. Consequence: the "whole-10-chunk-as-errors" overcount the premise worried about does NOT happen here. Good — but irrelevant, because the real path still loses the *count* (premise 1).
- **R3 (premise 5 REFUTED for this path):** Area-search saves **per-business** via `saveBusiness` (`db.js:602`), reached through `handleBusinessFound` (`index.js:1412` for merge, `:1421` for new). It does **NOT** use `_batchSaveInternal`. Therefore each business is its **own transaction**. The B8-1 `preventDefault` protection (`db.js:1344`) does **not** apply, but neither does the "one bad put rolls back the whole batch" risk. **Blast radius of a single failure = 1 business, not 10.** This materially lowers severity vs. the premise's implied 10-at-a-time loss.

---

## Root Cause Analysis — Multi-Causal 5 Whys

**PROBLEM:** A transient or quota `store.put` failure during area-search loses business records with no retry, no dead-letter, and no UI signal; `finishTurbo()` DB-truth reconciliation hides the shortfall.

### Branch A — The error COUNT is lost (observability gap)

```
WHY 1A: A failed save is never surfaced to the user.
  [Evidence: handleComplete dialog (ui/area-search-modal.js:735-742) renders only
   businessesFound/withWebsite/withPhone — no error/failure field.]

  WHY 2A: The completion stats object carries no failure count.
    [Evidence: TURBO_STATE.stats has no `failedToSave` key; finishTurbo (area-search.js:3078-3085)
     only writes businessesFound/withWebsite/withPhone/newBusinessesThisRun/duplicatesFound.]

    WHY 3A: runTurboV3 discards saveResult.errors at the accumulation site.
      [Evidence: area-search.js:1804-1805 and 1819-1820 read only .saved and .duplicates;
       .errors is returned by handleBusinessBatch (index.js:1618) but never assigned anywhere.]

      WHY 4A: finishTurbo replaces session-counters with DB-truth, which by definition
              cannot show a delta between "extracted" and "saved".
        [Evidence: area-search.js:3057 getAllBusinesses().length becomes businessesFound;
         the DOM-extracted counter batchStats.found (area-search.js:1797) is never compared
         to saved, so a shortfall is structurally invisible. Commit a1c1fd3 / OBS-4 introduced
         this to fix the "Businesses found: 0" UX bug (area-search.js:3015-3034) — it traded
         one observability bug for another.]

        WHY 5A (ROOT CAUSE A): The save path treats `errors` as a debug-log artifact, not as
              a first-class outcome that must propagate to state and UI. The error channel
              terminates at logger.error (db.js:614, index.js:1613) and is never threaded
              through the return-value chain into TURBO_STATE.stats.
        -> The DB-truth reconciliation (a legitimate fix for stat overcounting) doubles as an
           accidental mask because it has no notion of "intended to save N, saved M".
```

### Branch B — A failed save is NOT recoverable (no retry / no dead-letter)

```
WHY 1B: A transient store.put failure permanently loses that business.
  [Evidence: db.saveBusiness rejects (db.js:615 / :630) with no catch-and-retry;
   handleBusinessFound re-throws (index.js:1450-1452); handleBusinessBatch swallows into
   errors++ (index.js:1611-1614) and moves on. The business object is then garbage-collected
   — businessBatch is reset to [] at area-search.js:1806.]

  WHY 2B: There is no persistence of failed records for later re-attempt.
    [Evidence: grep across background/ + lib/ for retry|backoff|dead.?letter|requeue finds
     ONLY: jobQueue email retries, enrichmentRetryQueue (race-window only, lib/enrichmentRetryQueue.js),
     and init-alarm retry (index.js:463). NONE wrap the business-save path. Confirmed: no
     dead-letter exists.]

    WHY 3B: The save path was designed as fire-and-forget upsert (store.put is idempotent),
            under the assumption that IndexedDB writes "don't fail" in practice.
      [Evidence: db.saveBusiness comment block treats QuotaExceededError as the only named
       failure (db.js:609-612) and even there only logs; no design accommodation for
       TransactionInactiveError / AbortError / connection-closed on SW eviction.]

      WHY 4B: MV3 service-worker lifecycle (eviction ~30s idle, db connection can close mid-run)
              was not modeled as a save-time failure source for area-search.
        [Evidence: TURBO_STATE is explicitly persisted to chrome.storage.session against
         eviction (area-search.js:277-333), proving the team KNOWS the SW gets evicted — yet
         in-flight saves at the moment of eviction have no equivalent durability. The db
         connection (lib/db.js) is a per-SW-instance handle; on wake it re-initializes, but
         records lost during the eviction window are gone.]

        WHY 5B (ROOT CAUSE B): No durability boundary for in-flight saves. The system persists
              orchestration STATE (chrome.storage.session) but not the PAYLOAD of a failed
              write, so any failure between extraction and committed DB row is unrecoverable.
        -> No transient-vs-permanent error classification exists, so even retriable failures
           (TransactionInactiveError, AbortError, transient connection-closed) are treated as
           terminal.
```

### Branch C — Whole-batch loss is possible but bounded (the outer catch)

```
WHY 1C: saveBatch has an outer catch (area-search.js:1272-1275) that returns
        errors: businesses.length — dropping the WHOLE batch (up to 10) as errors.
  [Evidence: area-search.js:1272 catch → return {saved:0, duplicates:0, errors: businesses.length}.]

  WHY 2C: This fires ONLY if saveHandler (handleBusinessBatch) itself THROWS, not when it
          returns an errors count.
    [Evidence: handleBusinessBatch wraps every business in try/catch (index.js:1603-1614) and
     ALWAYS returns a results object (index.js:1618). It can throw only BEFORE the loop —
     the only throwing statements before the loop are none; the Array guard returns early
     (index.js:1595-1598). So under normal save failures it returns, it does not throw.]

    WHY 3C: handleBusinessBatch could still reject if an `await` in the loop body throws a
            non-catchable rejection — but handleBusinessFound's own try/catch + rethrow
            (index.js:1450-1452) is caught by the per-business catch at index.js:1611.
      [Evidence: the only await in the loop is `await handleBusinessFound(business)` at
       index.js:1604, fully inside the try. No unguarded await exists.]

      WHY 4C: Therefore the outer whole-batch catch is effectively DEAD for save failures;
              it can only trigger on a programming error (e.g. saveHandler undefined → but it's
              wired at index.js:554, and the `if (saveHandler)` guard at area-search.js:1263
              would then fall through to messages, not throw).
        [Evidence: area-search.js:1261-1271 — try body either calls saveHandler or
         saveBatchViaMessages; neither throws synchronously under normal operation.]

        WHY 5C (ROOT CAUSE C — minor): The whole-batch-as-error path exists but is unreachable
              for the documented failure modes. It is a latent correctness hazard (if a future
              refactor makes handleBusinessBatch throw, 10 records vanish AND the count is also
              lost per Root Cause A), not an active loss vector today.
        -> ANSWER to Question B: handleBusinessBatch does NOT throw on save failures; the
           whole-batch drop is NOT the realistic loss vector. The realistic loss is the
           per-business errors count silently discarded (Branch A) + no recovery (Branch B).
```

---

## Backwards-chain validation

- **Root Cause A → symptom:** If `errors` is discarded at `area-search.js:1804`, then after a partial-fail batch `businessesFound` (post-reconciliation) equals only the DB row count, the dialog shows that number, and no failure is mentioned. ✔ Reproduces "no UI signal."
- **Root Cause B → symptom:** If a `store.put` rejects (`db.js:615`) and nothing retries or persists the payload, the record is GC'd at `area-search.js:1806`. ✔ Reproduces "loses up to N businesses."
- **Root Cause C → symptom:** Only reproduces whole-batch loss IF `handleBusinessBatch` throws — validation shows it cannot under documented modes. ✔ Correctly explains why the worst-case-10 scenario is NOT observed.
- **Cross-validation:** A and B are complementary, not contradictory (A = can't see it; B = can't recover it). C bounds the blast radius to 1/business and marks the 10-at-once path dead. All three consistent. **All observed symptoms explained.**

---

## Answers to the key questions

- **A — Realistic triggers & probability for `store.put` rejecting in-process:** Named modes: (1) `QuotaExceededError` — origin storage full; (2) `TransactionInactiveError` / `AbortError` — SW evicted or task starved mid-transaction (`db.js:624,1364`); (3) connection-closed after `db.close()` (`db.js:1374-1378`) or SW teardown; (4) structured-clone failure on a malformed business object. **Probability at current footprint: LOW.** Per commit a1c1fd3 the DB holds **<2k records** against a **5000** app cap, ~1–2 KB/record → ~2–4 MB vs Chrome's GB-scale per-origin quota. QuotaExceededError is effectively impossible at this scale. The transient SW-eviction modes are the only credible triggers and are rare (single-digit % during long runs at most). **Risk is LATENT, not active.**
- **B — Can `handleBusinessBatch` throw and trigger the whole-batch drop?** **No**, not under documented save failures (Branch C). The realistic vector is the discarded per-business `errors` count (Branch A), blast radius 1 record each.
- **C — Other callers of saveBatch/saveBusiness on the area-search path?** `saveBatch` callers: only `area-search.js:1803` and `:1818`. `handleBusinessBatch` callers: `area-search.js` (via handler), `index.js:827` (message route), `index.js:1366` (URL-list import — shares the same gap but is out of scope). `saveBusiness` direct callers: `index.js:1412,1421,1582`. No hidden area-search caller.
- **D — Existing retry/backoff/dead-letter on the save path?** **None.** Only unrelated retries exist (email jobQueue, enrichmentRetryQueue race-window, init alarm). Confirmed by grep.
- **E — MV3 storage constraint:** **Confirmed SW context** — `manifest.json:25-27` (`service_worker: background/sw.js`, `type: module`). No `localStorage`/`window` in SW. The `window.*` references in `area-search.js:1497+` are inside `chrome.scripting.executeScript`-injected functions (page context), not SW. Already-used SW storage APIs: `chrome.storage.session` (`area-search.js:333,415,426`) and `chrome.storage.local` (`index.js:561`) and IndexedDB (`lib/db.js`). **Dead-letter MUST use `chrome.storage.local`** (survives SW eviction; `session` is cleared on browser restart and would lose the dead-letter across sessions).

---

## Contributing factors

1. **Error channel terminates at the logger** (`db.js:614`, `index.js:1613`) instead of propagating structured outcomes.
2. **Stale comment debt** — `db.js:611` promises a UI broadcast that was never implemented, giving false assurance during review.
3. **OBS-4 reconciliation side-effect** — the legitimate DB-truth fix (commit a1c1fd3) removed the only counter that could have exposed a shortfall.
4. **No transient/permanent error taxonomy** anywhere in the save path.
5. **Asymmetric durability** — orchestration state is eviction-safe; payloads in flight are not.

---

## Proposed fix (the full fix the user approved)

### (i) Retry-with-backoff on TRANSIENT put failures (exclude QuotaExceededError)

**File:** `lib/db.js` — add a classifier + retry wrapper around `saveBusiness`'s promise body.

```js
// lib/db.js — new helper near top of class / module scope
const TRANSIENT_DB_ERRORS = new Set([
    'TransactionInactiveError', 'AbortError', 'UnknownError', 'InvalidStateError'
]);
function _isTransientDbError(err) {
    if (!err) return false;
    if (err.name === 'QuotaExceededError') return false; // NEVER retry quota
    return TRANSIENT_DB_ERRORS.has(err.name) ||
           /connection.*clos|database.*clos/i.test(err.message || '');
}

// Wrap the existing single-put logic (current body of saveBusiness) as _saveBusinessOnce(business),
// then:
async saveBusiness(business) {
    const MAX_ATTEMPTS = 3;
    let lastErr;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            return await this._saveBusinessOnce(business);
        } catch (err) {
            lastErr = err;
            if (!_isTransientDbError(err) || attempt === MAX_ATTEMPTS) break;
            const backoffMs = 50 * (2 ** (attempt - 1)); // 50,100,200ms
            logger.warn(`[DB RETRY] attempt ${attempt} for ${business.googleMapsUrl}: ${err.name}; retry in ${backoffMs}ms`);
            await new Promise(r => setTimeout(r, backoffMs));
        }
    }
    throw lastErr; // exhausted or non-transient → propagate so dead-letter captures it
}
```

- QuotaExceededError is excluded (retry is futile) and propagates immediately to the dead-letter + a distinct UI signal.
- Keep the existing `db.js:609-612` quota log; remove/replace the dead `db.js:611` comment.

### (ii) Dead-letter queue in `chrome.storage.local`, re-drainable

**New file:** `lib/saveDeadLetter.js` (SW-safe; uses `chrome.storage.local`).

```js
// lib/saveDeadLetter.js
const DLQ_KEY = 'gmp_save_dead_letter_v1';
const DLQ_CAP = 2000; // bounded; oldest dropped with a logged warning

export async function enqueueDeadLetter(business, reason) {
    const { [DLQ_KEY]: q = [] } = await chrome.storage.local.get(DLQ_KEY);
    q.push({ business, reason, ts: Date.now() });
    if (q.length > DLQ_CAP) q.splice(0, q.length - DLQ_CAP);
    await chrome.storage.local.set({ [DLQ_KEY]: q });
}

export async function getDeadLetterCount() {
    const { [DLQ_KEY]: q = [] } = await chrome.storage.local.get(DLQ_KEY);
    return q.length;
}

// Re-drainable: re-attempts each entry via the same saveBusiness path; on success removes it.
export async function drainDeadLetter(saveFn) {
    const { [DLQ_KEY]: q = [] } = await chrome.storage.local.get(DLQ_KEY);
    if (!q.length) return { drained: 0, remaining: 0 };
    const remaining = [];
    let drained = 0;
    for (const entry of q) {
        try { await saveFn(entry.business); drained++; }
        catch { remaining.push(entry); } // still failing → keep for next drain
    }
    await chrome.storage.local.set({ [DLQ_KEY]: remaining });
    return { drained, remaining: remaining.length };
}
```

**Wire-up in `background/index.js`** — in `handleBusinessBatch`'s per-business catch (`index.js:1611-1614`), enqueue the failed business before counting the error:

```js
} catch (error) {
    results.errors++;
    await enqueueDeadLetter(business, error?.name || error?.message || 'unknown');
    logger.error('[BATCH] Save failed (dead-lettered) for:', business.title, error.message);
}
```

Add a message handler `drain_save_dead_letter` (mirrors existing `retry_failed_businesses` at `index.js:873`) that calls `drainDeadLetter(saveBusiness)`. Optionally auto-drain once at the start of `runTurboV3` (cheap; `chrome.storage.local.get` of an empty key is sub-ms).

### (iii) Propagate `saveResult.errors` into `TURBO_STATE.stats` + surface in completion dialog

**File:** `background/area-search.js`

```js
// area-search.js ~1803-1805 and ~1818-1820 — accumulate errors too
const saveResult = await saveBatch(businessBatch);
batchStats.saved      += saveResult.saved || 0;
batchStats.duplicates += saveResult.duplicates || 0;
batchStats.errors     += saveResult.errors || 0;   // NEW
```

```js
// _applyBatchStatsToTurbo (area-search.js:1593) — thread errors into state
function _applyBatchStatsToTurbo(stats, batch) {
    stats.businessesFound += batch.saved;
    stats.duplicatesFound  = (stats.duplicatesFound || 0) + (batch.duplicates || 0);
    stats.withWebsite     += batch.websites;
    stats.withPhone       += batch.phones;
    stats.failedToSave     = (stats.failedToSave || 0) + (batch.errors || 0); // NEW
}
```

In `finishTurbo()` (`area-search.js:3078-3085`), **preserve** `failedToSave` through the DB-truth overwrite (it is a per-run accumulator like `newBusinessesThisRun`, so it survives the spread `...TURBO_STATE.stats`; just do not zero it). Also include the live dead-letter count for honesty:

```js
TURBO_STATE.stats = {
    ...TURBO_STATE.stats,
    businessesFound: totalCount,
    withWebsite: withWebsiteCount,
    withPhone: withPhoneCount,
    newBusinessesThisRun: newThisRun,
    duplicatesFound: duplicatesThisRun,
    failedToSave: TURBO_STATE.stats.failedToSave || 0, // explicit, survives overwrite
};
```

**File:** `ui/area-search-modal.js` — `handleComplete` (`:735-742`):

```js
const failed = s.failedToSave || 0;
const statsText = result.stats ?
    `\n\nBusinesses found: ${s.businessesFound || 0} ` +
    `(${newThisRun} new, ${duplicatesThisRun} already in DB)\n` +
    `With website: ${s.withWebsite || 0}\n` +
    `With phone: ${s.withPhone || 0}` +
    (failed > 0 ? `\n⚠️ ${failed} failed to save (queued for retry — use "Retry failed saves")` : '') :
    '';
```

---

## Files affected (exact paths)

| File | Change |
|------|--------|
| `lib/db.js` | Add `_isTransientDbError`, split `saveBusiness` → `_saveBusinessOnce` + retry/backoff wrapper; remove dead comment at `:611`. |
| `lib/saveDeadLetter.js` | **NEW** — `chrome.storage.local` dead-letter queue (enqueue/count/drain). |
| `background/index.js` | Import dead-letter; enqueue in `handleBusinessBatch` catch (`:1611`); add `drain_save_dead_letter` message handler. |
| `background/area-search.js` | Accumulate `saveResult.errors` (`:1804`,`:1819`); thread `failedToSave` through `_applyBatchStatsToTurbo` (`:1593`) and preserve it in `finishTurbo` (`:3078`); optional auto-drain at `runTurboV3` start. |
| `ui/area-search-modal.js` | Surface "N failed to save" in `handleComplete` (`:735-742`). |

### Codebase-map files that MUST be updated (project rule)

| Production file touched | Map entry to update |
|---|---|
| `lib/db.js` | `docs/codebase-map/functions/lib/db.md` |
| `lib/saveDeadLetter.js` (NEW) | `docs/codebase-map/functions/lib/saveDeadLetter.md` (NEW) + add to `docs/codebase-map/layers/lib.md` / `lib.json` |
| `background/index.js` | `docs/codebase-map/functions/background/index.md` |
| `background/area-search.js` | `docs/codebase-map/functions/background/area-search.md` |
| `ui/area-search-modal.js` | `docs/codebase-map/functions/ui/area-search-modal.md` |
| flow | `docs/codebase-map/diagrams/flow-area-search.mmd` (add retry+DLQ node) |

---

## Risk assessment of the fix

**Regression surface**
- `saveBusiness` is called from 3 sites (`index.js:1412,1421,1582`) beyond area-search (enrichment, URL-import). Wrapping it with retry changes timing (adds up to 50+100+200=350 ms worst case per failing record) and now retries transient errors that previously surfaced immediately. **Mitigation:** retry only on the transient allow-list; cap attempts at 3; QuotaExceededError still fast-fails. Idempotent `store.put` upsert (`db.js:602`) means a retry after a partially-applied write is safe (same key overwrites).
- `_applyBatchStatsToTurbo` is shared; adding `failedToSave` is additive (no existing reader breaks).
- The dead `saveBatchViaMessages` path is untouched (still counts whole chunks as errors) — out of scope and not exercised.

**MV3 constraints**
- Dead-letter MUST use `chrome.storage.local` (NOT `localStorage`, NOT `session`): confirmed SW context (`manifest.json:25-27`), and `local` survives both SW eviction and browser restart so dead-lettered records are not lost — addresses Root Cause B's durability gap directly. `chrome.storage.local` default quota (~10 MB, or `unlimitedStorage` if requested) easily holds 2000 × ~2 KB = ~4 MB; DLQ is capped at 2000 with oldest-dropped-and-logged.
- `setTimeout` for backoff is valid in MV3 SW for short delays during an active task; the SW stays alive while the turbo run holds it. Avoid long idle waits (>30 s) — 350 ms max is safe.
- Drain operation is bounded and async; safe to run at `runTurboV3` start.

**Residual risk:** if the SW is evicted *during* a retry backoff, that single in-flight record is still lost (it has not yet reached the DLQ). Acceptable — blast radius 1, and the next run's auto-drain plus the count delta makes it observable. A future improvement: enqueue to DLQ *before* the first attempt and remove on success (write-ahead), at the cost of an extra storage write per record.

---

## Severity verdict (honest)

**HIGH-severity design defect, but LATENT — not an active incident.**

- The premise is **directionally correct on the design flaw** (no retry, no dead-letter, no UI signal, reconciliation masks loss — all confirmed) but **overstates current impact in two ways**, which I refute:
  1. **Blast radius is 1 record per failure, not N=10** (R3): area-search saves per-business, not via `_batchSaveInternal`; the whole-batch outer catch (`area-search.js:1272`) is effectively dead for save failures (Branch C / Question B).
  2. **QuotaExceededError is not a realistic trigger at current scale** (Question A): <2 MB used vs GB-scale quota. The only credible trigger is rare transient SW-eviction-window failures.
- **Net:** at <2k records the probability of any silent loss today is low and the per-event magnitude is small. The defect is worth fixing because (a) it is a true correctness/observability hole that will scale up with DB size and run length, and (b) the masking effect means we would never *know* if it started happening. Prioritize **P2** (prevention, next sprint) — not P0/P1, since there is no evidence of active loss.

---

## Revision v2 — post peer-review (2026-05-28)

Peer review (`nw-troubleshooter-reviewer`) returned **REVISIONS_REQUIRED** (overall 7.67/10; evidence 9, causality 8). All evidence/causality claims **CONFIRMED** against current code. Five issues raised; resolutions below **supersede** the corresponding parts of §"Proposed fix" above.

### BLOCKING-1 [CRITICAL] — Dead-letter enqueue must not write to a full storage, and must never throw

**Problem:** Original design enqueued ANY failed business (including `QuotaExceededError`) to `chrome.storage.local`. If storage is full, the enqueue's own `chrome.storage.local.set` rejects with `QuotaExceededError`; the un-guarded `await` in `handleBusinessBatch`'s catch then escapes, making `handleBusinessBatch` reject → triggers the outer whole-batch catch (`area-search.js:1272`) → drops the entire batch count. **The fix would cause the exact loss it set out to prevent.**

**Resolution — two changes:**

1. **Quota failures are NEVER dead-lettered.** `QuotaExceededError` (and any storage-full signal) takes a separate fast-fail path: increment a distinct `quotaFailures` counter and set a one-shot `gmp_storage_full` flag; do **not** call `enqueueDeadLetter`. Writing more to a full store is self-defeating.
2. **Enqueue is exception-safe and best-effort.** Wrap it so a failed enqueue degrades gracefully (log + count, never escape):

```js
// background/index.js — handleBusinessBatch per-business catch (replaces §(ii) wire-up)
} catch (error) {
    results.errors++;
    if (error?.name === 'QuotaExceededError') {
        results.quotaFailures = (results.quotaFailures || 0) + 1;   // separate path, NO enqueue
        await flagStorageFull().catch(() => {});                    // best-effort one-shot UI flag
        logger.error('[BATCH] Save failed (QUOTA — not dead-lettered):', business.title);
    } else {
        try {
            await enqueueDeadLetter(business, error?.name || error?.message || 'unknown');
            logger.error('[BATCH] Save failed (dead-lettered):', business.title, error.message);
        } catch (dlqErr) {
            // DLQ itself failed (e.g. storage full from another origin write) — degrade, never escape
            results.dlqDropped = (results.dlqDropped || 0) + 1;
            logger.error('[BATCH] Dead-letter enqueue failed; record lost:', business.title, dlqErr?.name);
        }
    }
}
```

`enqueueDeadLetter` also guards its own write internally and re-throws only so the caller's catch can count `dlqDropped`.

### BLOCKING-2 [HIGH] — "Lost" count must be DB-truth-style, not a fragile accumulator

**Problem:** Threading `failedToSave` through `_applyBatchStatsToTurbo` risks the same per-grid-cell inflation that bug H (commit a1c1fd3) fixed for `withPhone`/`withWebsite`: a business failing in 2 adjacent tiles would count as 2, overstating distinct lost records.

**Resolution:** Mirror the DB-truth pattern. The **authoritative "still lost" number is the live DLQ size**, read at `finishTurbo()` — not an in-run accumulator. Surface two clearly-labelled numbers:
- `failedSaveEvents` — raw failure-event counter (diagnostic; may exceed distinct records — labelled as "tentativi falliti").
- `pendingInQueue` — `await getDeadLetterCount()` at finalize = distinct records actually awaiting retry (authoritative "non salvati", cannot double-count because it is the real queue length).

```js
// finishTurbo() — alongside the getAllBusinesses() DB-truth read:
const pendingInQueue = await getDeadLetterCount().catch(() => 0);
TURBO_STATE.stats = {
    ...TURBO_STATE.stats,
    businessesFound: totalCount, withWebsite: withWebsiteCount, withPhone: withPhoneCount,
    newBusinessesThisRun: newThisRun, duplicatesFound: duplicatesThisRun,
    failedSaveEvents: TURBO_STATE.stats.failedSaveEvents || 0,  // diagnostic
    pendingInQueue,                                             // authoritative, DLQ-truth
    quotaFailures: TURBO_STATE.stats.quotaFailures || 0,
};
```
The dialog shows `pendingInQueue` as the "⚠️ N non salvati (in coda per retry)" line; `quotaFailures>0` shows a distinct "🛑 storage pieno — esporta o pulisci i dati" alert (resolves the dead `db.js:611` comment with a real signal).

### BLOCKING-3 [HIGH] — Auto-drain wiring (exact, non-blocking, self-guarded)

**Resolution:** Drain once at `runTurboV3` start, fully guarded, never blocking the run; report recovered count.

```js
// area-search.js runTurboV3() — immediately after grid is built, BEFORE the tile loop:
let drainedFromPriorRuns = 0;
try {
    const { drained } = await drainDeadLetter(saveHandlerSingle); // saveHandlerSingle = saveBusiness-per-record
    drainedFromPriorRuns = drained;
    if (drained) logger.info(`[TURBO] Recovered ${drained} dead-lettered records from prior runs`);
} catch (e) {
    logger.warn('[TURBO] Dead-letter drain skipped:', e?.name); // never abort the run on drain failure
}
TURBO_STATE.stats.recoveredFromQueue = drainedFromPriorRuns;
```
`drainDeadLetter` re-attempts via the retry-wrapped `saveBusiness`; records that still fail stay queued (no infinite loop — one pass per run). Surfaced as "♻️ N recuperati da run precedenti" when >0.

### NON-BLOCKING resolutions

- **[MEDIUM] Quota headroom:** Do **NOT** add `"unlimitedStorage"` (it forces a new install-time permission prompt / re-review for existing users — a UX cost disproportionate to a latent risk; **flag for user decision**). Instead lower `DLQ_CAP` 2000 → **1000** (~2 MB worst case, comfortable margin under the ~10 MB default) with FIFO drop **logged** (`logger.warn('[DLQ] cap reached, dropped oldest N')`) so silent eviction is itself observable. Add age-out (drop entries older than 14 days) on each drain.
- **[MEDIUM] Transient taxonomy:** Conservative allow-list only (`TransactionInactiveError`, `AbortError`, `UnknownError`, connection-closed regex). **Unknown error names are treated as NON-transient → routed straight to DLQ, no wasted retry attempts.** `QuotaExceededError`, `DataError`, `NotFoundError`, `NotAllowedError` explicitly excluded from retry. Source: MDN IndexedDB exception reference (cite in code comment).
- **[MEDIUM] Drain integration test:** Roadmap adds a pure-Node test (`tests/run-save-dead-letter-node.mjs`) with a `chrome.storage.local` mock: populate DLQ → simulate restart → drain → assert recovered count + remaining; plus a quota-full mock asserting (a) no enqueue on quota, (b) enqueue failure never escapes `handleBusinessBatch`.

### Revised files-affected delta
- `manifest.json` — **unchanged** (no `unlimitedStorage`; decision flagged to user).
- `background/index.js` — also add `quotaFailures`/`dlqDropped` to `handleBusinessBatch` result + `flagStorageFull` helper.
- `ui/area-search-modal.js` — three distinct lines (pending-in-queue / quota-full / recovered), not one.

### Severity verdict — unchanged
HIGH design defect, LATENT (P2). Peer review concurred. Revisions harden the fix against the storage-full edge case and the double-count trap; they do **not** change the diagnosis.

---

## Revision v3 — post peer-review iteration 2 (2026-05-28)

Iteration-2 review returned REJECT, but its headline rationale ("Revision v2 is text-only / code not implemented / no test suite → REJECT") is a **category error**: this is a Phase-2 design-review gate, *before* Phase-3 implementation. "Implement the code + write `tests/run-save-dead-letter-node.mjs`" is the *next workflow step* (nw-deliver TDD), not a design defect — that demand is satisfied BY proceeding, not before. The "unimplemented / no tests" blockers are therefore **dismissed at this stage**. However iteration-2 surfaced **5 genuine design refinements**, folded in below. The CRITICAL/HIGH safety properties of Revision v2 hold (the inner try/catch guarantees no exception escapes `handleBusinessBatch`, so even a *misclassified* quota error degrades to a counter rather than dropping the batch — the reviewer conceded this).

**User decision applied:** NO `unlimitedStorage`. DLQ_CAP = 1000.

### R3-D3 [was CRITICAL-latency] — Drain must be budgeted and must not use backoff
Drain re-attempts must be **single-attempt, no backoff** (the retry-with-backoff wrapper is for live saves, not bulk recovery), plus a **budget**: max `DRAIN_MAX_RECORDS = 100` and `DRAIN_MAX_MS = 3000` per run; remaining records stay queued for the next run. Drain runs **after** the tile loop / at finalize, not blocking extraction start; it is `await`ed only within `finishTurbo` housekeeping where a ≤3s bound is acceptable. `drainDeadLetter(saveFn, {maxRecords, maxMs, useRetry:false})`. This caps worst-case drain at ~3s instead of ~350s.

### R3-D4 [was MEDIUM] — Per-run vs global DLQ semantics, explicitly labelled
DLQ is global (prior runs + URL-import path `index.js:1366`). Snapshot at run start: `dlqSizeAtStart = await getDeadLetterCount().catch(()=>0)` stored on `TURBO_STATE.stats`. At finalize compute both:
- `failedSaveEvents` — this-run failure-event accumulator (diagnostic).
- `pendingInQueueTotal = await getDeadLetterCount()` — global queue length.
Dialog labels them **distinctly**: `⚠️ ${failedSaveEvents} non salvati in questo run` and, only if `pendingInQueueTotal > failedSaveEvents`, a secondary `(${pendingInQueueTotal} in coda in totale, incl. run precedenti)`. No conflation.

### R3-D1 [was HIGH] — `storageFull` flag must self-clear / re-verify
`flagStorageFull()` stores `{ flag:true, ts }`. The flag is **never trusted blindly**: before showing the alert, re-verify with `navigator.storage.estimate()` (`usedPercent >= 99`); and clear the flag on the **first successful save** after it was set (in `_saveBusinessOnce` success path, best-effort `clearStorageFull().catch(()=>{})`). No permanent stale alert.

### R3-D2 [was HIGH→downgraded LOW/robustness] — Broaden quota detection
Quota classification checks name **or** message: `isQuota = err?.name === 'QuotaExceededError' || /quota/i.test(err?.message||'')`. Used both to exclude from retry and to route to the quota fast-fail path. Even if a variant slips through, Revision-v2's inner try/catch keeps it safe (degrades to `dlqDropped`); this just upgrades it to the correct storage-full UI signal.

### R3-D5 [nit] — Prose clarified
`_isTransientDbError` returns `false` for unknown names ⇒ caller breaks the retry loop immediately ⇒ record routed straight to DLQ with **zero wasted retries**. (Conservative allow-list: only confirmed-safe error types retry; everything else fast-fails to DLQ.)

### Net
All iteration-2 *legitimate* findings resolved at design level. The invalid "must be implemented first" verdict is the trigger to **proceed to Phase 3**, where the code and `tests/run-save-dead-letter-node.mjs` (DLQ success, quota-no-enqueue, enqueue-failure-no-escape, drain budget/partial-recovery, stale-flag re-verify) are written under TDD. Design is frozen; no further pre-implementation review iterations (workflow cap = 2 reached).

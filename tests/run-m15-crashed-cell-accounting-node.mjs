/**
 * M15 (ATOMIC_DATAFLOW_MAP §4, review 2026-08-18): a cell whose tab CRASHED
 * (or whose extraction flow threw) must be accounted as NOT SEARCHED, not as
 * a completed cell with 0 results.
 *
 * FINDING: extractEnhanced() swallows every failure — the outer
 * `catch (e) { return []; }` makes a crashed/closed tab (executeScript
 * rejects with "No tab with id") indistinguishable from a legitimately
 * empty rural cell. The extraction loop then routes the fake `[]` through
 * the S10 zero-result audit: checkForCaptcha's own try/catch returns false
 * on a dead tab, so the cell falls through as "legitimately empty" and is
 * counted in completedSearches. The per-cell `catch` in the loop only logs.
 * Net effect: the run finishes "clean" with invisible coverage holes —
 * never in cellsNotSearched, no user signal.
 *
 * FIX (M15): three distinct cell outcomes.
 *   (1) extracted with results            -> completed (unchanged)
 *   (2) legit empty (tab alive, extraction ran, 0 biz, no captcha)
 *                                         -> completed (unchanged, S10 guard)
 *   (3) NOT searched: executeScript rejected / injected result missing
 *       (frame destroyed) / per-cell flow threw / captcha (S10)
 *                                         -> cellsNotSearched (Forensic #18,
 *                                            reporting-only, surfaced by
 *                                            finishTurbo) + area_search_warning
 * Mechanics:
 *   - extractEnhanced returns NULL on failure ([] stays "extraction ran,
 *     zero businesses"); its only caller is the extraction loop.
 *   - loop: `businesses === null` -> crashedCells++ BEFORE the S10 audit
 *     (a crashed cell is never captcha-audited -> no double count);
 *     per-cell catch -> crashedCells++ (extraction-flow exception).
 *   - after loop: crashedCells accumulate into cellsNotSearched via the
 *     same B3-1 replacement-style write S10 uses, + one area_search_warning
 *     ({type:'crashed_cells', message} — generic {message} shape already
 *     handled by sidepanel.js and area-search-modal.js).
 *   - completedSearches += batch.length is UNCHANGED (same convention as
 *     S10 captcha cells: progress totals stay intact, cellsNotSearched is
 *     the honesty overlay).
 *
 * RED (pre-fix): behavioral B1/B3 fail (crashed tab -> [] instead of null),
 * export missing, static wiring checks 1-4 fail.
 * GREEN (post-fix): all pass.
 *
 * Run: node tests/run-m15-crashed-cell-accounting-node.mjs
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { installMockChromeStorage } from '../lib/swState.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

const srcRaw = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
// Strip comment lines so prose can't satisfy a code assertion (same helper
// convention as run-s10-area-search-captcha-cell-audit-node.mjs).
const src = srcRaw.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*'))
    .join('\n');

console.log('━━━ M15 static: crashed cells wired into cellsNotSearched ━━━');

// 1. THE FINDING: the loop must distinguish "extraction never ran" (null)
//    from "extraction ran, zero businesses" ([]) — and it must do so BEFORE
//    the S10 zero-result captcha audit, so a crashed cell is counted exactly
//    once (never double-counted as captcha AND crashed).
const nullGuardIdx = src.search(/businesses === null[\s\S]{0,200}crashedCells\+\+/);
const zeroAuditIdx = src.search(/businesses\.length === 0[\s\S]{0,400}_auditZeroResultCell\(/);
ok('loop guards businesses === null -> crashedCells++', nullGuardIdx !== -1);
ok('null guard runs BEFORE the S10 zero-result audit (no captcha double count)',
    nullGuardIdx !== -1 && zeroAuditIdx !== -1 && nullGuardIdx < zeroAuditIdx);

// 2. A per-cell extraction-flow exception is no longer swallowed as
//    "completed with whatever was extracted": the loop catch counts it.
ok('per-cell catch counts the cell as crashed (not silently completed)',
    /\[EXTRACTION ERROR\][\s\S]{0,200}crashedCells\+\+/.test(src));

// 3. Crashed cells feed the EXISTING cellsNotSearched counter (Forensic #18
//    replacement-pattern write, surfaced by finishTurbo) — same mechanism
//    as S10 captcha cells and tab-creation failures.
ok('crashed cells accumulate into cellsNotSearched (existing mechanism)',
    /cellsNotSearched: \(TURBO_STATE\.stats\.cellsNotSearched \|\| 0\) \+ crashedCells/.test(src));

// 4. UI warned once per batch on the existing area_search_warning channel
//    with a {message} payload (generic shape handled by sidepanel + modal).
ok('crashed cells emit area_search_warning with crashed_cells type',
    /crashedCells > 0[\s\S]{0,700}area_search_warning/.test(src)
    && /'crashed_cells'/.test(src));

// 5. NON-REGRESSION (S10): captcha accounting untouched — captcha cells
//    still accumulate separately and still `continue` out of the cell.
ok('S10 captcha cells still accumulate into cellsNotSearched',
    /cellsNotSearched: \(TURBO_STATE\.stats\.cellsNotSearched \|\| 0\) \+ captchaCells/.test(src));

console.log('━━━ M15 behavioral: extractEnhanced failure sentinel ━━━');

// Chrome shim: mock storage + scripted executeScript keyed by tabId, same
// harness as run-s10-area-search-captcha-cell-audit-node.mjs.
installMockChromeStorage();
globalThis.chrome.runtime = { id: 'test', sendMessage: async () => { } };
globalThis.chrome.tabs = { remove: async () => { } };
globalThis.chrome.windows = { remove: async () => { } };

// Per-tab script results: value = thrower | chrome-shaped resolve payload.
const scriptedTabs = new Map();
globalThis.chrome.scripting = {
    executeScript: async ({ target }) => {
        const entry = scriptedTabs.get(target.tabId);
        if (!entry) throw new Error(`No tab with id ${target.tabId}`); // crashed/closed tab
        if (entry.throws) throw new Error(entry.throws);
        return entry.resolves;
    }
};

const mod = await import('../background/area-search.js');
const extract = mod.extractEnhanced;
ok('extractEnhanced is exported for tests', typeof extract === 'function');

if (typeof extract === 'function') {
    // B1 — THE BUG: tab crashed/closed -> executeScript rejects. Pre-fix this
    // returned [] (cell "legitimately empty", counted completed). Post-fix it
    // must return null: "extraction never ran".
    const dead = await extract(999);
    ok('crashed tab (executeScript rejects) -> null, NOT [] (RED pre-fix)',
        dead === null, `got ${JSON.stringify(dead)}`);

    // B2 — NON-REGRESSION (S10 rural guard): tab alive, injected extractor
    // ran and found nothing -> [] (a legit empty cell must NOT become
    // not-searched).
    scriptedTabs.set(2, { resolves: [{ result: [] }] });
    const empty = await extract(2);
    ok('legit empty cell (extractor ran, 0 biz) -> [] (stays completed)',
        Array.isArray(empty) && empty.length === 0);

    // B3 — frame destroyed mid-execution: executeScript resolves but the
    // injected result is missing. The injected func always returns an array,
    // so a non-array result means the extraction did not complete -> null.
    scriptedTabs.set(3, { resolves: [{ result: undefined }] });
    const gone = await extract(3);
    ok('missing injected result (frame destroyed) -> null, NOT []',
        gone === null, `got ${JSON.stringify(gone)}`);

    // B4 — happy path passthrough unchanged.
    const two = [{ title: 'A' }, { title: 'B' }];
    scriptedTabs.set(4, { resolves: [{ result: two }] });
    const got = await extract(4);
    ok('cells with results pass through unchanged',
        Array.isArray(got) && got.length === 2 && got[0].title === 'A');
} else {
    // Export missing pre-fix: behavioral coverage cannot run — count it.
    failed += 4;
    console.log('  ❌ behavioral checks skipped: extractEnhanced not exported (RED)');
}

console.log(`\n=== M15 SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

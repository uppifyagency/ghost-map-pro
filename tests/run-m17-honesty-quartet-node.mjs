/**
 * M17 (ATOMIC_DATAFLOW_MAP §4.17, review 2026-08-19) — "honesty quartet":
 * four small lies the pipeline told the user. One runner, four sections.
 *
 * M17-1 — background/index.js broadcastMessage (~3003): payloads over the
 *   64KB safe limit had payload.businesses HALVED ONCE, silently — no flag,
 *   no real count in the payload, and a single halving was not even
 *   guaranteed to fit. FIX: halve until it fits AND annotate the payload
 *   (`truncated: true`, `totalCount: <pre-truncation length>`) so the UI can
 *   react; logger.warn kept. Small payloads keep the exact same shape.
 *
 * M17-2 — background/area-search.js: validateAreaSearchConfig accepts
 *   spacing >= MIN_SPACING_KM (5), but generateGrid (~3583) silently raised
 *   anything below GRID_OPTIMIZER.MIN_OPTIMAL_SPACING (6.9 = Maps effective
 *   radius 4km × √3) — a user asking 5 km got 6.9 km cells with zero signal.
 *   FIX: clamp visibly in startTurboV3 (console.warn + area_search_warning
 *   broadcast {type:'spacing_clamped', requestedKm, effectiveKm, message} —
 *   generic {message} shape already rendered by modal banner + sidepanel);
 *   generateGrid keeps its internal Math.max as defense-in-depth.
 *
 * M17-3 — background/area-search.js H-002 cleanup (~2205): currentBatch is
 *   BOTH the run-loop cursor into TURBO_STATE.searches and the progress
 *   display value. The every-5-batches memory cleanup slices the searches
 *   array and resets the cursor to 0 → the UI batch counter jumped backwards
 *   (e.g. 5/20 → 0/15). FIX: accumulate trimmed batches in a monotonic
 *   TURBO_STATE.batchesTrimmed (persisted like the rest of the state);
 *   broadcastProgress reports cursor+trimmed / totalBatches+trimmed. The
 *   cleanup itself is untouched (fix the counting, not the cleanup).
 *
 * M17-4 — ui/area-search-modal.js handleComplete (~716): sent
 *   {action:'get_stats'} to the SW and threw the response away — a ghost
 *   round-trip that refreshed NOTHING (get_stats is request/response to the
 *   SENDER; the sidepanel never saw it), justified by a comment claiming the
 *   sidepanel "auto-refreshes stats every 5 seconds" (it polls every 3s,
 *   sidepanel.js statsRefreshInterval). FIX: call the real refresh —
 *   window.GhostMapUI.loadStats() (modal shares the page with sidepanel.js,
 *   which exports it) — and correct the comment.
 *
 * Behavioral sections use the extract-balanced-source + data:URI-module
 * convention (run-m12-m13-canonical-dedup-recovery-skip-node.mjs) because
 * background/index.js is the SW entrypoint (top-level side effects).
 *
 * RED (pre-fix): M17-1 T2/T3, M17-2 B1/B2/S1, M17-3 B1/S1-S4, M17-4 B1/S1-S2
 * fail. GREEN (post-fix): all pass.
 *
 * Run: node tests/run-m17-honesty-quartet-node.mjs
 * LAST-SYNCED: 2026-08-19 with background/index.js broadcastMessage,
 *   background/area-search.js startTurboV3/broadcastProgress/H-002 block,
 *   ui/area-search-modal.js handleComplete.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0, failed = 0;
const ok = (label, cond, hint = '') => {
    if (cond) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

/** Extract `marker ... { balanced }` source slice (m12-m13 convention). */
function extractBalanced(src, marker) {
    const start = src.indexOf(marker);
    if (start === -1) return null;
    const open = src.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
    }
    return null;
}

const evalModule = async (moduleSrc) => import(
    'data:text/javascript;base64,' + Buffer.from(moduleSrc).toString('base64')
);

/** Strip comment lines so prose can't satisfy a code assertion (M15 convention). */
const stripComments = (raw) => raw.split('\n')
    .filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*'))
    .join('\n');

const idxRaw = readFileSync(resolve(root, 'background/index.js'), 'utf8');
const areaRaw = readFileSync(resolve(root, 'background/area-search.js'), 'utf8');
const modalRaw = readFileSync(resolve(root, 'ui/area-search-modal.js'), 'utf8');
const areaSrc = stripComments(areaRaw);

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M17-1: >64KB broadcast truncation is signaled, not silent ━━━');
// ════════════════════════════════════════════════════════════════════════════

const broadcastFnSrc = extractBalanced(idxRaw, 'function broadcastMessage(message)');
ok('broadcastMessage source extracted from background/index.js', broadcastFnSrc !== null);

const H1 = { sent: [], warns: [], errors: [] };
globalThis.__M17H1 = H1;
const { broadcastMessage } = await evalModule(`
const H = globalThis.__M17H1;
const logger = {
    debug: () => {}, info: () => {},
    warn: (...a) => H.warns.push(a.join(' ')),
    error: (...a) => H.errors.push(a.join(' ')),
};
const BROADCAST_LIMITER = {
    shouldSend: () => true, recordSuccess: () => {}, recordFailure: () => {},
};
const chrome = { runtime: { sendMessage: (m) => { H.sent.push(m); return Promise.resolve(); } } };
${broadcastFnSrc}
export { broadcastMessage };
`);

const MAX = 64 * 1024;

// T1 — NON-REGRESSION: small payloads keep the exact same shape (the fix must
// not touch the happy path used by every other flow).
{
    H1.sent.length = 0;
    broadcastMessage({ action: 'x', payload: { businesses: [{ title: 'A' }] } });
    const m = H1.sent[0];
    ok('T1 small payload: sent unmodified (no truncated flag, no totalCount)',
        m && m.payload.businesses.length === 1
        && m.payload.truncated === undefined && m.payload.totalCount === undefined);
}

// T2 — THE FINDING: oversized businesses payload must (a) actually fit after
// truncation (single halving did NOT guarantee this), (b) carry
// truncated:true + the REAL pre-truncation count so the UI can react.
{
    H1.sent.length = 0; H1.warns.length = 0;
    const businesses = Array.from({ length: 2000 }, (_, i) => ({ name: 'x'.repeat(100) + i }));
    broadcastMessage({ action: 'business_batch', payload: { businesses } });
    const m = H1.sent[0];
    const size = m ? JSON.stringify(m).length : Infinity;
    ok('T2a oversized payload is truncated until it actually fits (<= 64KB)',
        size <= MAX, `sent ${size} bytes (single halving is not enough)`);
    ok('T2b payload carries truncated:true (loss is signaled in-band)',
        m && m.payload.truncated === true);
    ok('T2c payload carries totalCount = real pre-truncation count (2000)',
        m && m.payload.totalCount === 2000, `got ${m && m.payload.totalCount}`);
    ok('T2d some businesses still delivered (truncate, not drop-all)',
        m && Array.isArray(m.payload.businesses) && m.payload.businesses.length > 0);
    ok('T2e truncation logged as warn', H1.warns.some(w => w.includes('Truncated')));
}

// T3 — oversized NON-businesses payload: nothing truncatable — message still
// goes out (existing behavior) and the size problem is logged as error.
{
    H1.sent.length = 0; H1.errors.length = 0;
    broadcastMessage({ action: 'y', payload: { blob: 'z'.repeat(MAX + 1000) } });
    ok('T3 oversized non-businesses payload still sent + error logged',
        H1.sent.length === 1 && H1.errors.some(e => e.includes('too large')));
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M17-2: spacing in [5, 6.9) clamped VISIBLY, not silently ━━━');
// ════════════════════════════════════════════════════════════════════════════

const securityLimitsSrc = extractBalanced(areaRaw, 'const SECURITY_LIMITS =');
const gridOptimizerSrc = extractBalanced(areaRaw, 'const GRID_OPTIMIZER =');
const startFnSrc = extractBalanced(areaRaw, 'async function startTurboV3(config)');
ok('SECURITY_LIMITS / GRID_OPTIMIZER / startTurboV3 sources extracted',
    !!securityLimitsSrc && !!gridOptimizerSrc && !!startFnSrc);

const H2 = { sent: [], gridCalls: [] };
globalThis.__M17H2 = H2;
const mod2 = await evalModule(`
const H = globalThis.__M17H2;
${securityLimitsSrc};
${gridOptimizerSrc};
const TURBO_CONFIG = { parallelTabs: 6, pageLoadWait: 0, scrollDuration: 0, extractionWait: 0, batchDelay: 0 };
const TURBO_STATE = { isRunning: false };
const _restoreReady = Promise.resolve();
let _pendingStart = null, _runLoopSentinel = null, _stopPromise = null;
let _finishReason = null;
const chrome = { runtime: { sendMessage: (m) => { H.sent.push(m); return Promise.resolve(); } } };
const resetTurboState = () => {};
const validateAreaSearchConfig = (c) => ({ ...c });
const getCoords = async () => ({ lat: 44.6, lon: 10.9 });
const generateGrid = (lat, lon, radiusKm, spacingKm) => { H.gridCalls.push({ radiusKm, spacingKm }); return [{ lat, lon }]; };
const runTurboV3 = () => {};
${startFnSrc}
export { startTurboV3, TURBO_STATE, GRID_OPTIMIZER, SECURITY_LIMITS };
`);

ok('real constants: MIN_SPACING_KM=5 accepted by validation, grid minimum 6.9',
    mod2.SECURITY_LIMITS.MIN_SPACING_KM === 5
    && mod2.GRID_OPTIMIZER.MIN_OPTIMAL_SPACING === 6.9);

// B1 — THE FINDING: user asks 5 km. The grid must be built with the REAL
// effective spacing (6.9), decided VISIBLY in startTurboV3 — pre-fix the raw
// 5 reached generateGrid and was raised there in silence.
{
    H2.sent.length = 0; H2.gridCalls.length = 0;
    mod2.TURBO_STATE.isRunning = false; // stub state: allow a fresh run
    await mod2.startTurboV3({ city: 'Modena', radiusKm: 50, keywords: ['bar'], spacingKm: 5, parallelTabs: 6 });
    ok('B1a spacing 5 → generateGrid receives the effective 6.9 (clamped upstream)',
        H2.gridCalls.length === 1 && H2.gridCalls[0].spacingKm === mod2.GRID_OPTIMIZER.MIN_OPTIMAL_SPACING,
        `generateGrid got ${H2.gridCalls[0] && H2.gridCalls[0].spacingKm}`);
    const warn = H2.sent.find(m => m.action === 'area_search_warning' && m.payload?.type === 'spacing_clamped');
    ok('B1b area_search_warning {type:spacing_clamped} broadcast to the UI', !!warn);
    ok('B1c warning carries requestedKm=5 and effectiveKm=6.9 + human message',
        !!warn && warn.payload.requestedKm === 5
        && warn.payload.effectiveKm === mod2.GRID_OPTIMIZER.MIN_OPTIMAL_SPACING
        && typeof warn.payload.message === 'string' && warn.payload.message.length > 0);
}

// B2 — NON-REGRESSION: spacing >= 6.9 is honored verbatim, no warning.
{
    H2.sent.length = 0; H2.gridCalls.length = 0;
    mod2.TURBO_STATE.isRunning = false; // stub state: allow a fresh run
    await mod2.startTurboV3({ city: 'Modena', radiusKm: 50, keywords: ['bar'], spacingKm: 8, parallelTabs: 6 });
    ok('B2 spacing 8 → honored verbatim, no spacing_clamped warning',
        H2.gridCalls.length === 1 && H2.gridCalls[0].spacingKm === 8
        && !H2.sent.some(m => m.action === 'area_search_warning' && m.payload?.type === 'spacing_clamped'));
}

// S1 — generateGrid keeps its internal Math.max (defense-in-depth for any
// other caller), i.e. the fix moved the DECISION up, not the safety net out.
{
    const gridFn = extractBalanced(areaSrc, 'function generateGrid(lat, lon, radiusKm, spacingKm)');
    ok('S1 generateGrid keeps internal Math.max(spacing, MIN_OPTIMAL_SPACING) safety net',
        !!gridFn && /Math\.max\(spacingKm,\s*GRID_OPTIMIZER\.MIN_OPTIMAL_SPACING\)/.test(gridFn));
}

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M17-3: progress currentBatch is monotonic across H-002 cleanup ━━━');
// ════════════════════════════════════════════════════════════════════════════

// B1 — broadcastProgress must report cursor + batches trimmed by the memory
// cleanup. State below mimics "just after the 5-batch cleanup": cursor reset
// to 0, 5 batches trimmed, 15 batches left of an original 20. Pre-fix the UI
// saw 0/15 (backwards jump from 5/20).
{
    const bpSrc = extractBalanced(areaRaw, 'function broadcastProgress()');
    const fdSrc = extractBalanced(areaRaw, 'function formatDuration(ms)');
    ok('broadcastProgress/formatDuration sources extracted', !!bpSrc && !!fdSrc);
    const H3 = { sent: [] };
    globalThis.__M17H3 = H3;
    const mod3 = await evalModule(`
const H = globalThis.__M17H3;
const chrome = { runtime: { sendMessage: (m) => { H.sent.push(m); return Promise.resolve(); } } };
const TURBO_STATE = {
    isRunning: true, isPaused: false,
    startTime: Date.now() - 60000,
    completedSearches: 30, totalSearches: 120,
    currentBatch: 0, totalBatches: 15, batchesTrimmed: 5,
    stats: {},
};
${fdSrc}
${bpSrc}
export { broadcastProgress, TURBO_STATE };
`);
    mod3.broadcastProgress();
    const p = H3.sent[0]?.payload;
    ok('B1a display currentBatch = cursor + batchesTrimmed (0+5 → 5, no backwards jump)',
        p && p.currentBatch === 5, `got ${p && p.currentBatch}`);
    ok('B1b display totalBatches = remaining + batchesTrimmed (15+5 → original 20)',
        p && p.totalBatches === 20, `got ${p && p.totalBatches}`);
}

// S1 — the H-002 cleanup accumulates the cursor into batchesTrimmed BEFORE
// resetting it (fix the counting, not the cleanup — slice/reset untouched).
ok('S1 cleanup accumulates batchesTrimmed before resetting the cursor',
    /batchesTrimmed[^\n]*\+\s*TURBO_STATE\.currentBatch[\s\S]{0,300}TURBO_STATE\.currentBatch\s*=\s*0/.test(areaSrc));

// S2 — batchesTrimmed is part of the eviction-safe state (defaults in BOTH
// _TURBO_DEFAULTS and _turboInMemory, or restore drops it on SW eviction).
{
    const defaultsSrc = extractBalanced(areaRaw, 'const _TURBO_DEFAULTS =');
    const inMemSrc = extractBalanced(areaRaw, 'const _turboInMemory =');
    ok('S2 batchesTrimmed: 0 in _TURBO_DEFAULTS and _turboInMemory (eviction-safe)',
        !!defaultsSrc && /batchesTrimmed:\s*0/.test(defaultsSrc)
        && !!inMemSrc && /batchesTrimmed:\s*0/.test(inMemSrc));
}

// S3 — resetTurboState clears it (no carry-over between runs).
{
    const resetSrc = extractBalanced(areaSrc, 'function resetTurboState()');
    ok('S3 resetTurboState resets batchesTrimmed',
        !!resetSrc && /batchesTrimmed\s*=\s*0/.test(resetSrc));
}

// S4 — startTurboV3 initializes it fresh for every run.
ok('S4 startTurboV3 initializes batchesTrimmed: 0',
    !!startFnSrc && /batchesTrimmed:\s*0/.test(startFnSrc));

// ════════════════════════════════════════════════════════════════════════════
console.log('\n━━━ M17-4: post-search refresh is real, not a ghost round-trip ━━━');
// ════════════════════════════════════════════════════════════════════════════

const handleCompleteSrc = extractBalanced(modalRaw, 'function handleComplete(result)');
ok('handleComplete source extracted from ui/area-search-modal.js', !!handleCompleteSrc);

// B1 — behavioral: handleComplete must invoke the REAL page-local refresh
// (window.GhostMapUI.loadStats) and must NOT fire the get_stats ghost
// round-trip to the SW (whose response it always discarded).
{
    const H4 = { sent: [], loadStatsCalls: 0, closed: 0 };
    globalThis.__M17H4 = H4;
    const mod4 = await evalModule(`
const H = globalThis.__M17H4;
const chrome = { runtime: { sendMessage: (m) => { H.sent.push(m); return Promise.resolve(); } } };
const window = { GhostMapUI: { loadStats: () => { H.loadStatsCalls++; return Promise.resolve(); } } };
const closeAreaSearchModal = () => { H.closed++; };
const alert = () => {};
const document = { getElementById: () => ({ disabled: false, innerHTML: '' }) };
${handleCompleteSrc}
export { handleComplete };
`);
    mod4.handleComplete({ stats: { businessesFound: 3 }, duration: '1m 0s', reason: 'completed' });
    ok('B1a handleComplete calls window.GhostMapUI.loadStats (real refresh)',
        H4.loadStatsCalls === 1, `calls: ${H4.loadStatsCalls}`);
    ok('B1b handleComplete no longer sends the get_stats ghost message',
        !H4.sent.some(m => m && m.action === 'get_stats'));
    ok('B1c modal still closed first (unchanged flow)', H4.closed === 1);
}

// S1 — the wrong "every 5 seconds" comment (§5 census) is gone — the
// sidepanel fallback poll is setInterval(loadStats, 3000).
ok('S1 wrong "every 5 seconds" comment removed from area-search-modal.js',
    !modalRaw.includes('every 5 seconds'));

// S2 — non-regression anchor: sidepanel.js still exports loadStats on
// window.GhostMapUI (the hook B1 relies on) and still polls every 3000ms.
{
    const spRaw = readFileSync(resolve(root, 'ui/sidepanel.js'), 'utf8');
    ok('S2 sidepanel exports loadStats on window.GhostMapUI + 3s fallback poll',
        /window\.GhostMapUI\s*=\s*\{[\s\S]{0,300}loadStats/.test(spRaw)
        && /setInterval\(loadStats,\s*3000\)/.test(spRaw));
}

console.log(`\n=== M17 SUMMARY: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);

/**
 * Census dead-code removal — anti-resurrection pins + non-regression net.
 *
 * Source: docs/codebase-map/ATOMIC_DATAFLOW_MAP.md §5 (census 2026-08-17),
 * RE-VERIFIED item-by-item via repo-wide grep on 2026-08-19 before removal
 * (the tree moved a lot between census and execution: waves S1-S12, M1-M17,
 * R1-R5 — one census entry, CaptchaDetector.checkForCaptcha, turned out to
 * be ALIVE post-S10 and is pinned here as such).
 *
 * Two families of checks:
 *
 *   ABSENT pins (RED before the removal commit, GREEN after): each removed
 *   artifact must stay removed — a merge/revert that resurrects it fails CI.
 *
 *   ALIVE pins (GREEN before and after): the live siblings sharing switch
 *   bodies / files with the removed code must survive the excision, and the
 *   census entries deliberately KEPT (API surface, DEBT-1 baseline, W1
 *   dormant fallback) must not be "cleaned up" by a future overzealous pass
 *   without tripping this runner.
 *
 * Run: node tests/run-census-dead-code-node.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const exists = (p) => existsSync(join(ROOT, p));

let pass = 0, fail = 0;
const ok = (label, cond) => {
    if (cond) { pass++; console.log(`  PASS: ${label}`); }
    else { fail++; console.log(`  FAIL: ${label}`); }
};

// ═══════════════════════════════════════════════════════════════════════
// §5.1 — ui/sidepanel-reset.js (runtime-dead duplicate of resetAll's inline
// website-state reset; its only importer was its own dedicated browser test)
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.1: ui/sidepanel-reset.js removed (with its test-only suite) ===');
ok('ui/sidepanel-reset.js DOES NOT exist', !exists('ui/sidepanel-reset.js'));
ok('tests/sidepanel.test.js DOES NOT exist (tested only the dead module)', !exists('tests/sidepanel.test.js'));
const indexHtml = read('tests/index.html');
ok('tests/index.html no longer imports sidepanel.test.js (browser module graph stays loadable)',
    !indexHtml.includes('sidepanel.test.js'));

const sidepanel = read('ui/sidepanel.js');
// The native reset test in website-batch-e2e.mjs checks both buttons and the next start.
ok('NON-REGRESSION: a confirmed reset clears the website run through its renderer',
    /function applyResetResult\([^)]*\) \{[\s\S]*?resetVersion\+\+;[\s\S]*?renderWebsiteRun\(\{\}\);/.test(sidepanel)
    && sidepanel.includes('state.isExtractingWebsites = !!run.isRunning')
    && sidepanel.includes('const { current = 0, total = 0 } = run'));

// ═══════════════════════════════════════════════════════════════════════
// §5.2 — parseXssiJson in content/gmb/detail-fetcher.js (zero call sites;
// the detail flow parses via regex on the raw body, never via XSSI-JSON)
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.2: parseXssiJson removed from detail-fetcher.js ===');
const detailFetcher = read('content/gmb/detail-fetcher.js');
// Code forms only (declaration or call) — the tombstone comment left in place
// names the function once, which is allowed; re-adding code is not.
ok('detail-fetcher.js has NO parseXssiJson declaration/call',
    !/parseXssiJson\s*\(/.test(detailFetcher));
ok('NON-REGRESSION: extractFieldsFromBody (the real parser) still present',
    detailFetcher.includes('function extractFieldsFromBody'));

// ═══════════════════════════════════════════════════════════════════════
// §5.3 — SUPERSEDED: CaptchaDetector.checkForCaptcha is ALIVE since S10
// (f00d3d8). The census predates the wiring. Pin the call site so no future
// census pass re-classifies it as dead. (Deep pins: run-s10-*.mjs)
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.3: checkForCaptcha ALIVE (census entry superseded by S10) ===');
const areaSearch = read('background/area-search.js');
ok('area-search.js still CALLS CaptchaDetector.checkForCaptcha(',
    areaSearch.includes('CaptchaDetector.checkForCaptcha('));

// ═══════════════════════════════════════════════════════════════════════
// §5.4 — orphan dispatcher cases in ui/sidepanel.js. Re-verified 2026-08-19:
// no sender anywhere in the repo (runtime dirs, manifest, HTML, tests) for
// any of these action names — including the camelCase twins the census
// grouped with them. Removed labels must stay removed; the live siblings
// that shared their switch bodies must stay.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.4: orphan sidepanel dispatcher cases removed ===');
const ORPHAN_CASES = [
    'newBusiness',                 // alias of live business_found
    'emailFound',                  // alias of live email_found
    'emailScrapeProgress',         // alias of live scraping_progress
    'email_scrape_progress',       // alias of live scraping_progress
    'websiteProgress', 'website_progress',                      // whole group dead
    'websiteExtractionComplete', 'website_extraction_complete', // whole group dead
    'scrapingFailed', 'scraping_failed',                        // whole group dead
    'statsUpdate', 'stats_update',                              // whole group dead
];
for (const c of ORPHAN_CASES) {
    ok(`sidepanel.js has NO case '${c}'`, !sidepanel.includes(`case '${c}'`));
}

// Live siblings: every one of these has a demonstrable sender
// (background/index.js, background/website-extractor.js, content/gmb/index.js).
const LIVE_CASES = [
    'business_found', 'email_found', 'scraping_progress', 'phase2_heartbeat',
    'email_scraping_finished', 'website_extraction_progress',
    'website_extraction_finished', 'queue_progress', 'queue_ready', 'reset_complete',
];
for (const c of LIVE_CASES) {
    ok(`NON-REGRESSION: sidepanel.js still handles case '${c}'`, sidepanel.includes(`case '${c}'`));
}
const bgIndex = read('background/index.js');
const websiteExtractor = read('background/website-extractor.js');
ok("NON-REGRESSION: SW still sends action: 'email_found'", bgIndex.includes("action: 'email_found'"));
ok("NON-REGRESSION: SW still sends action: 'scraping_progress'", bgIndex.includes("action: 'scraping_progress'"));
ok("NON-REGRESSION: website-extractor still sends action: 'website_extraction_progress'",
    websiteExtractor.includes("action: 'website_extraction_progress'"));

// ═══════════════════════════════════════════════════════════════════════
// §5.5 — the 12 SW handlers WITHOUT a UI sender are KEPT (deliberate
// API/console surface; update_config freshly fixed by M10/R2). Pin their
// existence so a future dead-code pass can't silently drop them before the
// pending product decision, and pin the @deprecated/@api-surface annotations.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.5: no-UI-sender SW handlers KEPT (product decision pending) ===');
const KEPT_HANDLERS = [
    'update_config', 'export_urls', 'get_failed_jobs', 'retry_failed_jobs',
    'get_failed_businesses_count', 'stop_website_extraction',
    'get_businesses_without_website',
    'get_performance_stats',                                   // the 8 @deprecated (2026-05-07)
    'drain_save_dead_letter', 'api_get_key', 'api_regenerate_key',
    'get_all_businesses',                                      // the 4 annotated by this census
];
for (const h of KEPT_HANDLERS) {
    ok(`background/index.js still handles case '${h}'`, bgIndex.includes(`case '${h}'`));
}
ok('website extraction status is now used to restore the panel',
    sidepanel.includes("action: 'get_website_extraction_status'")
    && bgIndex.includes("case 'get_website_extraction_status'"));
const deprecatedCount = (bgIndex.match(/@deprecated 2026-05-07/g) || []).length;
ok(`the 8 audit @deprecated annotations survive (got ${deprecatedCount})`, deprecatedCount >= 8);
const censusAnnotations = (bgIndex.match(/@api-surface \(census 2026-08-19\)|@deprecated 2026-08-19 \(census\)/g) || []).length;
ok(`the 4 census annotations present (got ${censusAnnotations})`, censusAnnotations >= 4);

// ═══════════════════════════════════════════════════════════════════════
// §5.6 — offscreenCreating in background/index.js: dead shadow of the real
// single-flight lock that lives in background/offscreen-manager.js.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.6: offscreenCreating shadow removed from background/index.js ===');
// Code forms only (declaration/assignment/read-in-expression) — the tombstone
// comment may name the identifier; re-declaring or using it may not.
ok('background/index.js has NO offscreenCreating declaration/use',
    !/(?:let|var|const)\s+offscreenCreating|offscreenCreating\s*=|offscreenCreating\s*[).;,]/.test(bgIndex));
const offscreenManager = read('background/offscreen-manager.js');
ok('NON-REGRESSION: the REAL lock still lives in offscreen-manager.js',
    offscreenManager.includes('offscreenCreating'));

// ═══════════════════════════════════════════════════════════════════════
// §5.7 — Cloudflare-on-homepage branch in email-scraper-v2.js: unreachable.
// homepageHtml comes exclusively from fetchWebsiteHTML(), whose single
// `return html` is preceded by the same isCloudflareChallenge(html) check
// that THROWS the accounted CLOUDFLARE_PROTECTED error — a challenge page
// can never reach the caller.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.7: unreachable Cloudflare homepage branch removed from esv2 ===');
const esv2 = read('background/email-scraper-v2.js');
ok('esv2 has NO isCloudflareChallenge(homepageHtml) re-check',
    !esv2.includes('isCloudflareChallenge(homepageHtml)'));
ok('NON-REGRESSION: fetchWebsiteHTML still guards with isCloudflareChallenge(html)',
    esv2.includes('isCloudflareChallenge(html)'));
ok('NON-REGRESSION: fetchWebsiteHTML still throws the accounted CLOUDFLARE_PROTECTED',
    esv2.includes("_accountedFetchError('CLOUDFLARE_PROTECTED')"));
ok('NON-REGRESSION: isCloudflareChallenge still exported (browser suite imports it)',
    esv2.includes('export function isCloudflareChallenge'));

// ═══════════════════════════════════════════════════════════════════════
// §5.8 — duplicate exported parseHTMLInOffscreen in esv2 (10s timeout) vs
// the one actually used, local to background/index.js (15s timeout).
// The esv2 export had exactly one importer — an alias in background/index.js
// that was never called. Drift risk removed with the duplicate.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.8: duplicate parseHTMLInOffscreen removed from esv2 ===');
ok('esv2 does NOT export parseHTMLInOffscreen', !/export\s+async\s+function\s+parseHTMLInOffscreen\b/.test(esv2));
ok('background/index.js no longer imports parseHTMLInOffscreenModule',
    !bgIndex.includes('parseHTMLInOffscreenModule'));
ok('NON-REGRESSION: the LIVE parser (local to index.js, 15s) still defined',
    /async function parseHTMLInOffscreen\(/.test(bgIndex));

// ═══════════════════════════════════════════════════════════════════════
// §5.9 — lib/EmailExtractor.js KEPT: zero runtime importers, but it is the
// canonical DEBT-1 parity baseline (run-strip-identifier-parity-ci.mjs) and
// is exercised by r7/r20/tld browser+node suites.
// §5.10 — maps-state-watcher getFirstValid fallback KEPT: dormant BY DESIGN (W1).
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.9 / §5.10: deliberate keeps ===');
ok('lib/EmailExtractor.js still exists (DEBT-1 canonical baseline)', exists('lib/EmailExtractor.js'));
const watcher = read('content/gmb/maps-state-watcher.js');
ok('maps-state-watcher.js still defines getFirstValid (W1 dormant fallback intact)',
    watcher.includes('function getFirstValid'));

// ═══════════════════════════════════════════════════════════════════════
// §5.11 — TURBO_STATE stats.withEmail in area-search.js: initialized and
// reset but never incremented (_applyBatchStatsToTurbo omits it) and never
// read (area-search-modal reads only withWebsite/withPhone; the sidepanel's
// stats.withEmail is the separate DB aggregate). Honest minimum: removed.
// ═══════════════════════════════════════════════════════════════════════
console.log('\n=== §5.11: phantom stats.withEmail removed from area-search.js ===');
ok('area-search.js has NO withEmail', !areaSearch.includes('withEmail'));
ok('NON-REGRESSION: withWebsite accumulator still applied',
    areaSearch.includes('stats.withWebsite'));
ok('NON-REGRESSION: withPhone accumulator still applied',
    areaSearch.includes('stats.withPhone'));

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

/**
 * §3.D.3 regression — email-scraper-v2 ⇄ TabScraperFallback import cycle
 * broken via circuit-hook injection (2026-06-11).
 *
 * Pre-fix: TabScraperFallback imported the orchestrator back
 * (`import emailScraper from './email-scraper-v2.js'`) just to call
 * isCircuitOpen / recordCircuitFailure (HIGH-003) — the only import cycle
 * in the codebase (eslint import/no-cycle, raised warn → error with this
 * fix). Post-fix: TabScraperFallback holds injectable `_circuit` hooks with
 * fail-open defaults; email-scraper-v2 (its only importer) calls
 * setCircuitHooks({isCircuitOpen, recordCircuitFailure}) at module-eval
 * time, so hooks are always live before any scrapeWithTab call.
 *
 * Scope (TabScraperFallback is MV3-bound; email-scraper-v2 IS importable in
 * Node — run-force-https-man01-node.mjs already imports it, so the
 * setCircuitHooks wiring line is exercised for real on every `npm test`.
 * Here: static assertions plus a pure-logic replica of the injection
 * contract):
 *   • Static: TabScraperFallback no longer imports email-scraper-v2;
 *     defines setCircuitHooks + fail-open defaults; call sites use _circuit.
 *   • Static: email-scraper-v2 imports setCircuitHooks and wires it with
 *     both functions; circuit functions still defined (hoisting makes the
 *     top-level wiring safe).
 *   • Pure logic: injection contract — default hooks fail open (no skip,
 *     no throw), injected hooks observed by both call sites.
 *
 * Run: node tests/run-cycle-break-circuit-hooks-node.mjs
 *
 * LAST-SYNCED: 2026-06-11 with background/TabScraperFallback.js (~:29-49,
 *   :596, :686) and background/email-scraper-v2.js (~:36-47).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');

let passed = 0, failed = 0;
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
}
function checkTrue(label, condition, hint = '') {
    if (condition) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
}

const tsfSrc = readFileSync(resolve(root, 'background/TabScraperFallback.js'), 'utf8');
const esv2Src = readFileSync(resolve(root, 'background/email-scraper-v2.js'), 'utf8');

console.log('\n━━━ Static: cycle is gone ━━━');
checkTrue('TabScraperFallback does NOT import email-scraper-v2 (cycle broken)',
    !/import[\s\S]{0,80}from\s+['"]\.\/email-scraper-v2\.js['"]/.test(tsfSrc),
    'the back-import would recreate the only cycle in the codebase');
checkTrue('email-scraper-v2 still imports TabScraperFallback (forward edge intact)',
    /import \{[^}]*scrapeWithTab[^}]*\} from '\.\/TabScraperFallback\.js'/.test(esv2Src));

console.log('\n━━━ Static: injection seam in TabScraperFallback ━━━');
checkTrue('defines injectable _circuit with fail-open defaults',
    /let _circuit = \{\s*isCircuitOpen: async \(\) => false,\s*recordCircuitFailure: async \(\) => \{\},?\s*\};/.test(tsfSrc));
checkTrue('exports setCircuitHooks (merge semantics)',
    /export function setCircuitHooks\(hooks = \{\}\) \{\s*_circuit = \{ \.\.\._circuit, \.\.\.hooks \};\s*\}/.test(tsfSrc));
checkTrue('HIGH-003 pre-tab circuit check now goes through the hook',
    /if \(await _circuit\.isCircuitOpen\(domain\)\)/.test(tsfSrc));
checkTrue('CONNECTION_ERROR recording now goes through the hook',
    /await _circuit\.recordCircuitFailure\(domain, 'CONNECTION_ERROR'\)/.test(tsfSrc));
checkTrue('no stale emailScraper.* call sites remain',
    !/emailScraper\./.test(tsfSrc));

console.log('\n━━━ Static: wiring in email-scraper-v2 ━━━');
checkTrue('imports setCircuitHooks from TabScraperFallback',
    /import \{[^}]*setCircuitHooks[^}]*\} from '\.\/TabScraperFallback\.js'/.test(esv2Src));
checkTrue('wires BOTH hooks at module-eval time',
    /setCircuitHooks\(\{ isCircuitOpen, recordCircuitFailure \}\);/.test(esv2Src));
checkTrue('isCircuitOpen still a hoisted function declaration (top-level wiring safe)',
    /export async function isCircuitOpen\(domain\)/.test(esv2Src));
checkTrue('recordCircuitFailure still a hoisted function declaration',
    // LC-2 (ATP 2026-07-17): exported as a test seam — `export async function`
    // hoists identically, so top-level setCircuitHooks wiring stays safe.
    /\n(?:export )?async function recordCircuitFailure\(domain, errorType = 'DEFAULT'\)/.test(esv2Src));

console.log('\n━━━ Pure logic: injection contract replica ━━━');
{
    // Replica of the seam exactly as shipped.
    let _circuit = {
        isCircuitOpen: async () => false,
        recordCircuitFailure: async () => {},
    };
    const setCircuitHooks = (hooks = {}) => { _circuit = { ..._circuit, ...hooks }; };

    // 1) Standalone (no injection): fail-open — tab scrape NOT skipped, no throw.
    const skippedBefore = await _circuit.isCircuitOpen('example.com');
    check('default hooks: isCircuitOpen fails open (false → no skip)', skippedBefore, false);
    await _circuit.recordCircuitFailure('example.com', 'CONNECTION_ERROR'); // must not throw
    checkTrue('default hooks: recordCircuitFailure is a safe no-op', true);

    // 2) Injected (production path): both call sites observe the real circuit.
    const calls = [];
    setCircuitHooks({
        isCircuitOpen: async (d) => { calls.push(['open?', d]); return d === 'blocked.it'; },
        recordCircuitFailure: async (d, t) => { calls.push(['fail', d, t]); },
    });
    check('injected: open domain detected', await _circuit.isCircuitOpen('blocked.it'), true);
    check('injected: healthy domain passes', await _circuit.isCircuitOpen('ok.it'), false);
    await _circuit.recordCircuitFailure('ok.it', 'CONNECTION_ERROR');
    check('injected: both hooks observed with right args',
        calls, [['open?', 'blocked.it'], ['open?', 'ok.it'], ['fail', 'ok.it', 'CONNECTION_ERROR']]);

    // 3) Partial injection merges over defaults (no hole punched).
    let _c2 = { isCircuitOpen: async () => false, recordCircuitFailure: async () => {} };
    const set2 = (h = {}) => { _c2 = { ..._c2, ...h }; };
    set2({ isCircuitOpen: async () => true });
    check('partial injection keeps the other default alive',
        typeof _c2.recordCircuitFailure, 'function');
}

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

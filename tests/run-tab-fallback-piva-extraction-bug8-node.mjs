/**
 * BUG-8 #8.1 (A1, 2026-07-07) — node runner: the Tab-Fallback path must extract
 * P.IVA / C.F. / raw candidate in the SERVICE-WORKER context, not inside the
 * page-injected function.
 *
 * Adversarial-review finding (Opus 4.8, A1): background/TabScraperFallback.js
 * called extractPartitaIva()/extractPartitaIvaWithRaw() INSIDE extractEmailsFromDOM,
 * which chrome.scripting.executeScript({func}) serializes and runs in the PAGE
 * realm. Module imports are not in scope there → the call throws ReferenceError,
 * is swallowed by the surrounding try/catch, and italianTaxCodes comes back
 * all-null. This was pre-existing (the SSOT migration inherited it) and silently
 * killed the whole tab-path P.IVA/C.F. feature — AND meant BUG-8's raw candidate
 * never surfaced for JS-rendered / failed-static-fetch sites (exactly the sites
 * the Tab Fallback exists to handle).
 *
 * Fix: the injected function returns the page TEXT; extraction runs in the SW via
 * extractTaxCodesFromText(), where the SSOT import resolves. This test pins the
 * SW-side helper AND source-pins that the injected function no longer references
 * the module import.
 *
 * Run: node tests/run-tab-fallback-piva-extraction-bug8-node.mjs
 */

globalThis.chrome = {
    runtime: { getManifest: () => ({ version: '9.0.1', name: 'Test' }), id: 'test', sendMessage: () => {}, lastError: null },
    storage: { local: { get: async () => ({}), set: async () => {} }, session: { get: async () => ({}), set: async () => {} } },
};

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const { extractTaxCodesFromText } = await import('../background/TabScraperFallback.js');

let pass = 0, fail = 0;
const eq = (label, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) { pass++; console.log(`  ✅ ${label}`); }
    else { fail++; console.log(`  ❌ ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); }
};
const ok = (label, cond, hint = '') => {
    if (cond) { pass++; console.log(`  ✅ ${label}`); }
    else { fail++; console.log(`  ❌ ${label}${hint ? ' — ' + hint : ''}`); }
};

const INVALID_PIVA = '12345678901';
const VALID_PIVA = '12345678903';

console.log('\n=== BUG-8 A1: Tab-Fallback extracts tax codes in the SW context ===\n');

console.log('SW-side helper: valid / invalid / codice fiscale');
{
    ok('extractTaxCodesFromText is exported', typeof extractTaxCodesFromText === 'function');

    const invalid = extractTaxCodesFromText(`Contatti — P.IVA ${INVALID_PIVA} — Milano`);
    eq('invalid P.IVA → partitaIva null', invalid.partitaIva, null);
    eq('invalid P.IVA → raw surfaced (BUG-8 col 54)', invalid.partitaIvaRaw, INVALID_PIVA);

    const valid = extractTaxCodesFromText(`P.IVA ${VALID_PIVA}`);
    eq('valid P.IVA → returned', valid.partitaIva, VALID_PIVA);
    eq('valid P.IVA → raw null', valid.partitaIvaRaw, null);

    const cf = extractTaxCodesFromText('Codice Fiscale: RSSMRA80A01H501U');
    eq('codice fiscale extracted', cf.codiceFiscale, 'RSSMRA80A01H501U');

    eq('non-string input is null-safe', extractTaxCodesFromText(null),
        { partitaIva: null, partitaIvaRaw: null, codiceFiscale: null });
}

console.log('\nSource-pin: the page-injected function must NOT reference the module import');
{
    const src = readFileSync(resolve(repoRoot, 'background/TabScraperFallback.js'), 'utf-8');
    // Slice the body of the injected extractEmailsFromDOM via brace matching.
    const start = src.indexOf('function extractEmailsFromDOM');
    ok('extractEmailsFromDOM present', start !== -1);
    let depth = 0, i = src.indexOf('{', start), end = -1;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
    }
    const injected = src.slice(start, end + 1);
    ok('injected function does NOT call the module import extractPartitaIvaWithRaw (dead in page realm)',
        !injected.includes('extractPartitaIvaWithRaw'),
        'P.IVA extraction must run in the SW, not in-page');
    ok('injected function returns pageText for SW-side extraction',
        /pageText/.test(injected),
        'must hand the page text back to the SW');
}

console.log(`\n=== SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);

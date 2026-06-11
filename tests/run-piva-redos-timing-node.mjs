/**
 * Regression lock for the P.IVA regex ReDoS fix (2026-06-11, forensic #1).
 *
 * Bug: the strict pattern had two ADJACENT unbounded gap quantifiers
 * (`[:\s]*(?:IT)?[:\s]*`) — an ambiguous split that backtracks quadratically on
 * 'P.IVA' + N spaces. Measured pre-fix: 10k=157ms, 50k=3.9s, 100k=15.7s. The
 * input is arbitrary page content, and on offscreen timeout the SAME pattern
 * re-ran in the service-worker thread with no timeout → a single adversarial or
 * pathological page could stall the whole SW for minutes.
 *
 * Fix: every gap quantifier bounded to {0,20} (ambiguity ≤ 21×21 splits per
 * position → linear). This test runs the REAL exported extractPartitaIva on the
 * measured adversarial inputs and fails if any of them exceeds a generous
 * wall-clock budget (pre-fix timings were 40-300× over these budgets, so the
 * test is robust to slow CI machines yet catches any return to quadratic).
 *
 * Run: node tests/run-piva-redos-timing-node.mjs
 */
import { extractPartitaIva } from '../lib/partitaIva.js';

let passed = 0, failed = 0;
function check(label, ok, detail) {
    if (ok) { passed++; console.log(`  ✅ ${label}${detail ? ` (${detail})` : ''}`); }
    else { failed++; console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`); }
}

console.log('\n━━━ adversarial timing — must stay linear ━━━');
// Budgets: pre-fix these took 157ms / 3.9s / 15.7s; post-fix all <2ms.
const CASES = [
    { name: "'P.IVA' + 10k spaces", input: 'P.IVA' + ' '.repeat(10_000), budgetMs: 50 },
    { name: "'P.IVA' + 50k spaces", input: 'P.IVA' + ' '.repeat(50_000), budgetMs: 100 },
    { name: "'P.IVA' + 100k spaces", input: 'P.IVA' + ' '.repeat(100_000), budgetMs: 200 },
    // Other label families and the IT pattern, same shape.
    { name: "'VAT' + 100k spaces", input: 'VAT' + ' '.repeat(100_000), budgetMs: 200 },
    { name: "'IT' + 100k spaces", input: 'IT' + ' '.repeat(100_000), budgetMs: 200 },
    // Repeated-label flood (many anchor positions, each with a gap to scan).
    { name: "'P.IVA ' × 20k flood", input: 'P.IVA '.repeat(20_000), budgetMs: 300 },
    // Colon/space mix defeats naive single-class fixes.
    { name: "'P.IVA' + 100k ' :' mix", input: 'P.IVA' + ' :'.repeat(50_000), budgetMs: 200 },
];
for (const { name, input, budgetMs } of CASES) {
    const t0 = performance.now();
    const result = extractPartitaIva(input);
    const elapsed = performance.now() - t0;
    check(name, elapsed < budgetMs && result === null,
          `${elapsed.toFixed(1)}ms, budget ${budgetMs}ms, result ${JSON.stringify(result)}`);
}

console.log('\n━━━ extraction still works after bounding (no regression) ━━━');
function eq(label, got, want) { check(label, got === want, got === want ? '' : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
eq('plain "P.IVA NNN"', extractPartitaIva('P.IVA 05563010650'), '05563010650');
eq('"P.IVA: IT NNN" (both gaps used)', extractPartitaIva('P.IVA: IT 05563010650'), '05563010650');
eq('label + 20-char gap still matches (boundary)',
   extractPartitaIva('P.IVA' + ' '.repeat(20) + '05563010650'), '05563010650');
eq('label + 25-char gap recovered by composite fallback',
   extractPartitaIva('P.IVA' + ' '.repeat(25) + '05563010650'), '05563010650');
// Adversarial-review follow-up (W1): raw textContent can put >40 chars of
// whitespace between label and digits (sibling elements, deep indentation).
// The horizontal-whitespace collapse pre-pass must recover these — the old
// UNBOUNDED regex matched them, so this is regression-parity, not new scope.
eq('label + 100 spaces (horizontal run) still extracts after collapse',
   extractPartitaIva('P.IVA' + ' '.repeat(100) + '05563010650'), '05563010650');
eq('label + newline + 60-space indentation (sibling-element textContent)',
   extractPartitaIva('P.IVA\n' + ' '.repeat(60) + '05563010650'), '05563010650');
eq('tabs+spaces mix gap', extractPartitaIva('P.IVA\t\t   \t  IT \t 05563010650'), '05563010650');
eq('collapse must NOT join digit runs split by whitespace into a false P.IVA',
   extractPartitaIva('P.IVA 05563  010650'), null);
eq('"VAT IT NNN"', extractPartitaIva('VAT IT04878790650'), '04878790650');
eq('"PI NNN"', extractPartitaIva('PI 04878790650'), '04878790650');
eq('"Numero IVA: NNN"', extractPartitaIva('Numero IVA: 02979600356'), '02979600356');

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

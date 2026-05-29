/**
 * Regression lock for the P.IVA composite-label extraction fix (2026-05-29).
 *
 * Bug (empirically diagnosed, docs/runtime-verification/diagnose-piva-misses.mjs):
 * the strict regexes required the 11 digits to follow the "P.IVA" label with only
 * spaces/colons in between, so the very common Italian footer formats
 *   "P.IVA/C.F. 05467830658"  (Coa)
 *   "Cod.Fisc./Part.IVA/R.I. di Modena 03324170368"  (Daga)
 * were silently missed. Fix: a checksum-guarded composite-label fallback in the
 * shared SSOT lib/partitaIva.js (previously triplicated regex, now one source).
 *
 * Port-to-port: this enters through the REAL exported extractPartitaIva (no copy),
 * the same function the offscreen parser, parseHTMLDirect, and TabScraperFallback
 * all now call. Editing the regex/checksum updates this test with no manual sync.
 *
 * Run: node tests/run-piva-composite-label-node.mjs
 */
import { extractPartitaIva } from '../lib/partitaIva.js';

let passed = 0, failed = 0;
function eq(label, got, want) {
    if (got === want) { passed++; console.log(`  ✅ ${label}`); }
    else { failed++; console.log(`  ❌ ${label} — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
}

console.log('\n━━━ extractPartitaIva — composite labels (recovered) ━━━');
// Real strings observed live on the sites (2026-05-29).
eq('Coa "P.IVA/C.F. NNN"',
   extractPartitaIva('Salerno | REA SA 448389 | P.IVA/C.F. 05467830658 Designed by'), '05467830658');
eq('Daga "Cod.Fisc./Part.IVA/R.I. di Modena NNN"',
   extractPartitaIva('Cod.Fisc./Part.IVA/R.I. di Modena 03324170368'), '03324170368');
eq('"P.IVA e C.F.: NNN"',
   extractPartitaIva('Sede legale. P.IVA e C.F.: 02891040657. Tutti i diritti'), '02891040657');
eq('company "Codice Fiscale NNN" (CF==P.IVA, 11 digits)',
   extractPartitaIva('Codice Fiscale 03324170368'), '03324170368');

console.log('\n━━━ unchanged strict formats (no regression) ━━━');
eq('"P.IVA IT05563010650" (Capo, IT prefix)',
   extractPartitaIva('Capo Serramenti P.IVA IT05563010650 di Valentino'), '05563010650');
eq('"Partita IVA: NNN"', extractPartitaIva('Partita IVA: 02979600356'), '02979600356');
eq('"PI NNN" footer short form', extractPartitaIva('PI 04878790650'), '04878790650');
eq('"IT" + 11 digits (EU VAT)', extractPartitaIva('VAT IT04878790650'), '04878790650');
eq('strict wins over later composite',
   extractPartitaIva('P.IVA 05563010650 — C.F. 03324170368'), '05563010650');

console.log('\n━━━ negatives — must NOT extract garbage ━━━');
eq('REA / capitale sociale (no 11-digit P.IVA)',
   extractPartitaIva('REA SA 448389 — capitale sociale 10000 euro'), null);
eq('phone numbers, no P.IVA label',
   extractPartitaIva('Chiamaci al 02 1234567 oppure 333 1234567'), null);
eq('composite label but checksum-INVALID 11-digit',
   extractPartitaIva('P.IVA/C.F. 12345678901 Designed by'), null);
eq('all-same-digit sentinel after label',
   extractPartitaIva('P.IVA: 11111111111'), null);
eq('personal C.F. (16 alphanum) is not an 11-digit P.IVA',
   extractPartitaIva('C.F. RSSMRA80A01H501U'), null);
eq('prose with no tax code', extractPartitaIva('Azienda leader dal 1994 nel settore serramenti'), null);
eq('empty / non-string', extractPartitaIva(''), null);
eq('null input', extractPartitaIva(null), null);

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total:  ${passed + failed}`);
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
process.exit(failed === 0 ? 0 : 1);

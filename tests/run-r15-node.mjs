/**
 * Node smoke runner for R15 (PIVA validation)
 * Run: node tests/run-r15-node.mjs
 */

const {
    normalizePartitaIva,
    validatePartitaIva,
    sanitizePartitaIva,
    sanitizeBusinessData
} = await import('../lib/sanitize.js');

let passed = 0, failed = 0;
const failures = [];
function check(label, actual, expected) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected);
    if (eq) { passed++; console.log(`  ✅ ${label}`); }
    else {
        failed++;
        const msg = `${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
        failures.push(msg);
        console.log(`  ❌ ${msg}`);
    }
}

console.log('\n=== normalizePartitaIva ===\n');
check('strips IT prefix', normalizePartitaIva('IT12345678903'), '12345678903');
check('strips lowercase it', normalizePartitaIva('it12345678903'), '12345678903');
check('strips dots', normalizePartitaIva('123.4567.8903'), '12345678903');
check('strips spaces', normalizePartitaIva('123 4567 8903'), '12345678903');
check('strips dashes', normalizePartitaIva('123-4567-8903'), '12345678903');
check('null → empty', normalizePartitaIva(null), '');
check('undefined → empty', normalizePartitaIva(undefined), '');
check('object → empty', normalizePartitaIva({}), '');

console.log('\n=== validatePartitaIva — accepts valid ===\n');
['12345678903', '00743110157', '10000000009', '01234567897', '98765432103'].forEach(p =>
    check(`valid ${p}`, validatePartitaIva(p), true));
check('valid with IT prefix', validatePartitaIva('IT12345678903'), true);
check('valid with whitespace+dots', validatePartitaIva(' IT 123.4567.8903 '), true);

console.log('\n=== validatePartitaIva — rejects invalid checksum ===\n');
['12345678901', '12345678904', '00743110158', '99999999999', '00000000000', '11111111111'].forEach(p =>
    check(`invalid ${p}`, validatePartitaIva(p), false));

console.log('\n=== validatePartitaIva — rejects malformed ===\n');
check('empty string', validatePartitaIva(''), false);
check('whitespace only', validatePartitaIva('   '), false);
check('10 digits (short)', validatePartitaIva('1234567890'), false);
check('12 digits (long)', validatePartitaIva('123456789012'), false);
check('letters', validatePartitaIva('abcdefghijk'), false);
check('null', validatePartitaIva(null), false);
check('undefined', validatePartitaIva(undefined), false);

console.log('\n=== sanitizePartitaIva ===\n');
check('valid → canonical', sanitizePartitaIva('IT 123.4567.8903'), '12345678903');
check('invalid checksum → null', sanitizePartitaIva('99999999998'), null);
check('sentinel all zeros → null', sanitizePartitaIva('00000000000'), null);
check('sentinel all ones → null', sanitizePartitaIva('11111111111'), null);
check('non-piva → null', sanitizePartitaIva('not-a-piva'), null);

console.log('\n=== sanitizeBusinessData ===\n');
const valid = sanitizeBusinessData({ title: 'Test', partitaIva: 'IT 12345678903' });
check('valid PIVA passes through canonicalized', valid.partitaIva, '12345678903');
check('valid PIVA: invalid flag false', valid.partitaIvaInvalid, false);

const invalid = sanitizeBusinessData({ title: 'Test', partitaIva: '99999999999' });
check('invalid PIVA → null', invalid.partitaIva, null);
check('invalid PIVA → raw preserved', invalid.partitaIvaRaw, '99999999999');
check('invalid PIVA: invalid flag true', invalid.partitaIvaInvalid, true);

const noPiva = sanitizeBusinessData({ title: 'Test' });
check('no PIVA: no flags added', noPiva.partitaIvaInvalid, undefined);

const emptyPiva = sanitizeBusinessData({ title: 'Test', partitaIva: '' });
check('empty PIVA: no validation, no flags', emptyPiva.partitaIvaInvalid, undefined);

const preservedFields = sanitizeBusinessData({
    title: 'Test', phone: '+39 06 12345', partitaIva: '12345678903'
});
check('preserves title', preservedFields.title, 'Test');
check('preserves phone', preservedFields.phone, '+39 06 12345');

console.log(`\n────────────────────────────────`);
console.log(`Passed: ${passed}  Failed: ${failed}`);
console.log(`────────────────────────────────`);
if (failed > 0) {
    console.log('\nFailures:');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
}

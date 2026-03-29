// TEST SCRIPT - Run this in browser console to verify phone normalization

import { normalizePhone, formatPhoneForCsv } from './lib/phone-normalizer.js';

console.log('=== PHONE NORMALIZATION TESTS ===');

// Test 1: Landline with leading 0
const landline = '0583464632';
console.log('Input:', landline);
console.log('normalizePhone():', normalizePhone(landline));
console.log('formatPhoneForCsv():', formatPhoneForCsv(landline));
console.log('For CSV:', JSON.stringify(formatPhoneForCsv(landline))); // Show hidden chars

// Test 2: Mobile number
const mobile = '3939896577';
console.log('\nInput:', mobile);
console.log('normalizePhone():', normalizePhone(mobile));
console.log('formatPhoneForCsv():', formatPhoneForCsv(mobile));
console.log('For CSV:', JSON.stringify(formatPhoneForCsv(mobile))); // Show hidden chars

// Test 3: Already formatted mobile
const formattedMobile = '+393939896577';
console.log('\nInput:', formattedMobile);
console.log('normalizePhone():', normalizePhone(formattedMobile));
console.log('formatPhoneForCsv():', formatPhoneForCsv(formattedMobile));
console.log('For CSV:', JSON.stringify(formatPhoneForCsv(formattedMobile))); // Show hidden chars

// Test CSV generation
const testBusiness = {
    title: 'Test',
    phone: '0583464632'
};

const csvRow = [
    testBusiness.title,
    formatPhoneForCsv(testBusiness.phone)
].join(',');

console.log('\n=== CSV ROW ===');
console.log('Raw:', JSON.stringify(csvRow));
console.log('Display:', csvRow);

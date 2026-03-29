## Root Cause Analysis: Phone Number Formatting Loss

### Issue
Phone numbers in CSV export lose:
- Leading `0` for landlines (e.g., `0583464632` → `583464632`)
- `+` symbol for mobiles (e.g., `+393939896577` → `393939896577`)

### Data Flow Audit

#### Step 1: Extraction (area-search.js:1072-1100)
```
extractPhone() → normalizePhone() → Database
```
**Result:** ✅ Correct
- Landlines: `"0583464632"` 
- Mobiles: `"+393939896577"`

#### Step 2: Database Storage (area-search.js:1193)
```javascript
phone,  // Stored as-is
```
**Result:** ✅ Should be correct

#### Step 3: CSV Export (data-exporter.js:73)
```javascript
formatPhoneForCsv(b.phone),  // Adds \t prefix
```
**Result:** ⚠️ Adds tab character
- Landlines: `"\t0583464632"`
- Mobiles: `"\t+393939896577"`

#### Step 4: CSV Row Join (data-exporter.js:89)
```javascript
...rows.map(r => r.join(','))
```
**Potential Issue:** Tab character `\t` in CSV might be:
1. Stripped by `.join(',')` method
2. Interpreted by Excel as whitespace
3. Not working as text-forcing method

### The Real Problem

**Tab character method doesn't work reliably in CSV!**

Excel treats `\t` as:
- A literal tab character (creates extra column)
- OR strips it entirely
- NOT as a text-forcing mechanism

### Correct Solution

Use one of these Excel-safe methods:

**Option A: Formula Format** (Most Reliable)
```csv
Title,Phone
Business Name,="0583464632"
```
The `="value"` formula tells Excel: "treat this as text"

**Option B: Explicit Apostrophe** (Simple but visible)
```csv
Title,Phone
Business Name,'0583464632
```
Single quote prefix forces text mode (but visible in cell)

**Option C: Unicode Zero-Width Character**
```javascript
'\u200B' + phone  // Invisible but forces text
```

### Recommended Fix

Replace in `formatPhoneForCsv()`:
```javascript
// OLD:
return '\t' + normalized;

// NEW:
return '="' + normalized + '"';
```

This generates: `="0583464632"` which Excel interprets as a formula that returns the string.
